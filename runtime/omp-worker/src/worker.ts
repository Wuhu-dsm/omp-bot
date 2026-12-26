import * as path from "node:path";
import {
	type AuthStorage,
	type CreateAgentSessionOptions,
	type ExtensionApprovalAnswer,
	ModelRegistry,
	SessionManager,
	Settings,
} from "@oh-my-pi/pi-coding-agent";
import { removeSessionWorktree } from "@oh-my-pi/pi-coding-agent/session/session-worktree";
import type { SessionWorktree } from "@oh-my-pi/pi-coding-agent/worktree/backend";
import {
	createIsolatedSessionStorage,
	HotColdLifecycleManager,
	installGlobalCompatFacades,
	LspConcurrencyManager,
	probeSessionLeasesAsync,
	projectToolToRenderBlock,
	runInSessionScope,
	shutdownAllCompatScopes,
	type ApprovalRouterHooks,
	type LspAcquireParams,
	type ManagedSessionHandle,
	type RenderBlock,
} from "@omp-bot/omp-compat";
import {
	applyAuthCredentials,
	applyPreferredDefaultModel,
	AuthRequiredError,
	checkSessionAuth,
	configureSessionAuth,
	openIsolatedAuthStorage,
	resolveModelOverride,
	resolvePreferredDefaultModel,
	type AuthCheckResult,
	type AuthConfigInput,
} from "./auth_bridge";
import {
	installSessionExtensionUI,
	type PendingApprovalEntry,
	type WorkerEventEmitter,
} from "./session_ui";
import { readSessionHistory, SessionTurnTracker } from "./turn_stream";

const MAX_RECENT_REQUEST_IDS = 64;

export type WorkerMode = "full_repo" | "batch_worktree";
export interface SessionStartMeta {
	source?: string; channel_id?: string; thread_id?: string; requester?: string; policy_profile?: string;
}
export interface OpenWorkerSessionParams {
	sessionId: string; cwd: string; agentDir: string; sessionDir: string; sessionFile?: string;
	mode: WorkerMode; spawns?: string; enableMCP?: boolean; enableLsp?: boolean; hasUI?: boolean;
	worktree?: SessionWorktree; startMeta?: SessionStartMeta; authFile?: string;
	authConfig?: AuthConfigInput; readOnly?: boolean;
}
export interface QueuedTurn { prompt: string; kind: "prompt" | "steer" | "follow_up"; enqueuedAtMs: number; }
export interface WorkerSessionRecord {
	readonly sessionId: string; readonly mode: WorkerMode; readonly cwd: string;
	readonly agentDir: string; readonly sessionDir: string; sessionFile?: string;
	readonly agentId: string; readonly bindProcessState: boolean; readonly spawns: string;
	readonly enableMCP: boolean; readonly enableLsp: boolean; readonly hasUI: boolean;
	readonly authFile?: string; readonly readOnly: boolean; paused: boolean;
	readonly queuedTurns: QueuedTurn[]; worktree?: SessionWorktree; startMeta?: SessionStartMeta;
	authStorage: AuthStorage; readonly turnTracker: SessionTurnTracker;
	readonly pendingApprovals: Map<string, PendingApprovalEntry>;
	readonly recentRequestIds: Set<string>; activeTurnPromise?: Promise<void>; handle: ManagedSessionHandle;
}
export interface DualModeWorkerConfig {
	maxConcurrentLsp?: number; gcDebounceMs?: number;
	approvalHooks?: ApprovalRouterHooks; onEvent?: WorkerEventEmitter;
}

/**
 * Dual-mode Bun Worker supporting `full_repo` and shared `batch_worktree` (`spawns: ""`) modes.
 */
export class DualModeWorkerHost {
	readonly lifecycle: HotColdLifecycleManager;
	readonly lspCap: LspConcurrencyManager;
	readonly #sessions = new Map<string, WorkerSessionRecord>();
	readonly #emit: WorkerEventEmitter;
	#approvalSeq = 0;
	#turnSeq = 0;

	constructor(config: DualModeWorkerConfig = {}) {
		installGlobalCompatFacades(config.approvalHooks);
		this.lifecycle = new HotColdLifecycleManager({ gcDebounceMs: config.gcDebounceMs ?? 150 });
		this.lspCap = new LspConcurrencyManager(config.maxConcurrentLsp ?? 3);
		this.#emit = config.onEvent ?? (() => {});
	}

	async #buildSessionOptions(params: {
		sessionId: string; cwd: string; agentDir: string; sessionDir: string; sessionFile?: string;
		mode: WorkerMode; spawns: string; bindProcessState: boolean; agentId: string;
		hasUI: boolean; enableMCP: boolean; authFile?: string; authConfig?: AuthConfigInput;
	}): Promise<{ options: CreateAgentSessionOptions; authStorage: AuthStorage; sessionFile?: string }> {
		const isBatch = params.mode === "batch_worktree";
		const storage = createIsolatedSessionStorage(params.sessionDir);
		const sessionManager = params.sessionFile
			? await SessionManager.open(params.sessionFile, params.sessionDir, storage)
			: SessionManager.create(params.cwd, params.sessionDir, storage, { sessionId: params.sessionId });
		const baseSettings = await Settings.loadIsolated({ cwd: params.cwd, agentDir: params.agentDir });
		const settings = await baseSettings.cloneForCwd(params.cwd);
		const authStorage = await openIsolatedAuthStorage(params.authFile);
		if (params.authConfig) await applyAuthCredentials(authStorage, params.authFile, params.authConfig);
		const trimmedAgentDir = params.agentDir.trim();
		const modelsPath = trimmedAgentDir ? path.join(trimmedAgentDir, "models.yml") : undefined;
		const modelRegistry = new ModelRegistry(authStorage, modelsPath);
		// Shared BatchWorktree workers omit `localProtocolOptions` to avoid global override collisions.
		const options: CreateAgentSessionOptions = {
			cwd: params.cwd, agentDir: params.agentDir, spawns: params.spawns,
			bindProcessState: params.bindProcessState, agentId: params.agentId, settings,
			authStorage, modelRegistry, sessionManager, hasUI: params.hasUI,
			enableMCP: params.enableMCP, enableLsp: false, skipPythonPreflight: true,
			disableExtensionDiscovery: isBatch, noContextFiles: isBatch, cacheWarming: "off",
		};
		return { options, authStorage, sessionFile: params.sessionFile ?? sessionManager.getSessionFile() ?? undefined };
	}

	async openSession(params: OpenWorkerSessionParams): Promise<WorkerSessionRecord> {
		const isBatch = params.mode === "batch_worktree";
		const spawns = isBatch ? "" : (params.spawns ?? "*");
		const readOnly = params.readOnly ?? false;
		const enableMCP = params.enableMCP ?? false;
		const enableLsp = params.enableLsp ?? false;
		const hasUI = params.hasUI ?? false;
		const existing = this.#sessions.get(params.sessionId);
		if (existing && existing.handle.temperature !== "cold_mtp" && existing.handle.result !== null) {
			const sameConfig =
				existing.cwd === params.cwd &&
				existing.mode === params.mode &&
				existing.agentDir === params.agentDir &&
				existing.sessionDir === params.sessionDir &&
				(existing.authFile ?? undefined) === (params.authFile ?? undefined) &&
				(!params.sessionFile || existing.sessionFile === params.sessionFile) &&
				existing.readOnly === readOnly &&
				existing.spawns === spawns &&
				existing.enableMCP === enableMCP &&
				existing.enableLsp === enableLsp &&
				existing.hasUI === hasUI;
			if (sameConfig) {
				if (params.authConfig) {
					await this.runScoped(params.sessionId, () =>
						configureSessionAuth(existing.handle.result!.session, existing.authFile, params.authConfig!),
					);
				}
				existing.turnTracker.ensureSubscribed(existing.handle.result.session);
				return existing;
			}
			this.#denyAllPendingApprovals(existing);
			existing.turnTracker.detach();
			await this.lifecycle.evictToColdMtp(params.sessionId);
			try { existing.authStorage.close(); } catch { /* ignore */ }
		}
		const bindProcessState = !isBatch;
		const agentId = `root:${params.sessionId}`;
		const built = await this.#buildSessionOptions({
			sessionId: params.sessionId, cwd: params.cwd, agentDir: params.agentDir,
			sessionDir: params.sessionDir, sessionFile: params.sessionFile, mode: params.mode,
			spawns, bindProcessState, agentId, hasUI, enableMCP,
			authFile: params.authFile, authConfig: params.authConfig,
		});
		const handle = await this.lifecycle.openHot(params.sessionId, built.options);
		const record: WorkerSessionRecord = {
			sessionId: params.sessionId, mode: params.mode, cwd: params.cwd, agentDir: params.agentDir,
			sessionDir: params.sessionDir, sessionFile: built.sessionFile, agentId, bindProcessState,
			spawns, enableMCP, enableLsp, hasUI, authFile: params.authFile, readOnly,
			paused: false, queuedTurns: [], worktree: params.worktree, startMeta: params.startMeta,
			authStorage: built.authStorage, turnTracker: new SessionTurnTracker(params.sessionId, this.#emit),
			pendingApprovals: new Map<string, PendingApprovalEntry>(),
			recentRequestIds: existing?.recentRequestIds ?? new Set<string>(), handle,
		};
		this.#sessions.set(params.sessionId, record);
		this.#installSessionUI(record);
		if (params.authConfig && handle.result?.session) {
			await this.runScoped(params.sessionId, () =>
				configureSessionAuth(handle.result!.session, record.authFile, params.authConfig!),
			);
		} else if (handle.result?.session) {
			await this.runScoped(params.sessionId, () =>
				applyPreferredDefaultModel(handle.result!.session),
			);
		}
		return record;
	}

	getSession(sessionId: string): WorkerSessionRecord | undefined {
		return this.#sessions.get(sessionId);
	}

	listSessions() {
		return [...this.#sessions.values()].map(rec => ({
			sessionId: rec.sessionId, mode: rec.mode, cwd: rec.cwd, agentId: rec.agentId,
			temperature: rec.handle.temperature, paused: rec.paused, readOnly: rec.readOnly,
			queuedTurns: rec.queuedTurns.length, spawns: rec.spawns,
			bindProcessState: rec.bindProcessState, startMeta: rec.startMeta,
		}));
	}

	runScoped<T>(sessionId: string, fn: () => T): T {
		return runInSessionScope(sessionId, fn);
	}

	pauseSession(sessionId: string): boolean {
		const rec = this.#sessions.get(sessionId);
		if (!rec) return false;
		rec.paused = true;
		return true;
	}

	resumeSession(sessionId: string): QueuedTurn[] {
		const rec = this.#sessions.get(sessionId);
		if (!rec) return [];
		return this.runScoped(sessionId, () => {
			rec.paused = false;
			return rec.queuedTurns.splice(0, rec.queuedTurns.length);
		});
	}

	enqueueTurn(sessionId: string, prompt: string, kind: QueuedTurn["kind"] = "prompt") {
		const rec = this.#sessions.get(sessionId);
		if (!rec) throw new Error(`Unknown session "${sessionId}"`);
		return this.runScoped(sessionId, () => {
			if (rec.paused) {
				rec.queuedTurns.push({ prompt, kind, enqueuedAtMs: Date.now() });
				return { deferred: true, queuedCount: rec.queuedTurns.length };
			}
			return { deferred: false, queuedCount: rec.queuedTurns.length };
		});
	}

	shrinkWarm(sessionId: string): boolean {
		return this.lifecycle.shrinkToWarm(sessionId);
	}

	async evictColdWithStatus(sessionId: string, force = false): Promise<{ ok: boolean; reason?: string }> {
		const rec = this.#sessions.get(sessionId);
		if (!rec) return { ok: false, reason: "unknown_session" };
		const busy = Boolean(
			rec.turnTracker.activeTurn || rec.handle.result?.session.isStreaming || rec.pendingApprovals.size > 0,
		);
		if (busy && !force) {
			return { ok: false, reason: "session_busy" };
		}
		if (busy && force) {
			this.#denyAllPendingApprovals(rec);
			if (rec.handle.result) {
				await this.abortTurn(sessionId, "Evicted to cold_mtp");
			}
			if (rec.activeTurnPromise) {
				await rec.activeTurnPromise.catch(() => {});
			}
		}
		rec.turnTracker.detach();
		const ok = await this.lifecycle.evictToColdMtp(sessionId);
		try { rec.authStorage.close(); } catch { /* ignore */ }
		return { ok };
	}

	async evictCold(sessionId: string): Promise<boolean> {
		return (await this.evictColdWithStatus(sessionId, true)).ok;
	}

	async rehydrateHot(sessionId: string): Promise<WorkerSessionRecord> {
		const rec = this.#sessions.get(sessionId);
		if (!rec) throw new Error(`Unknown session "${sessionId}"`);
		const built = await this.#buildSessionOptions({
			sessionId: rec.sessionId, cwd: rec.cwd, agentDir: rec.agentDir, sessionDir: rec.sessionDir,
			sessionFile: rec.sessionFile, mode: rec.mode, spawns: rec.spawns,
			bindProcessState: rec.bindProcessState, agentId: rec.agentId, hasUI: rec.hasUI,
			enableMCP: rec.enableMCP, authFile: rec.authFile,
		});
		rec.authStorage = built.authStorage;
		rec.handle = await this.lifecycle.rehydrateHot(sessionId, { ...built.options, enableLsp: rec.enableLsp });
		rec.sessionFile = rec.sessionFile ?? built.sessionFile;
		this.#installSessionUI(rec);
		return rec;
	}

	checkAuth(sessionId: string): AuthCheckResult {
		return checkSessionAuth(this.#requireLiveSession(sessionId).handle.result!.session);
	}

	async configureAuth(sessionId: string, input: AuthConfigInput): Promise<AuthCheckResult> {
		const rec = this.#requireLiveSession(sessionId);
		return await this.runScoped(sessionId, () => configureSessionAuth(rec.handle.result!.session, rec.authFile, input));
	}

	sendPrompt(params: {
		sessionId: string;
		requestId?: string;
		clientTurnId?: string;
		text: string;
		modelOverride?: string;
	}) {
		const rec = this.#requireLiveSession(params.sessionId);
		const explicitRequestId = (params.requestId ?? params.clientTurnId)?.trim();
		if (explicitRequestId && rec.recentRequestIds.has(explicitRequestId)) {
			rec.recentRequestIds.delete(explicitRequestId);
			rec.recentRequestIds.add(explicitRequestId);
			return { accepted: true, deduplicated: true, requestId: explicitRequestId };
		}
		const session = rec.handle.result!.session;
		if (rec.readOnly) throw new Error(`Session "${params.sessionId}" is read-only`);
		if (rec.paused) throw new Error(`Session "${params.sessionId}" is paused`);
		if (rec.turnTracker.activeTurn || session.isStreaming) throw new Error(`Session "${params.sessionId}" is busy`);
		const auth = checkSessionAuth(session);
		if (!auth.configured) throw new AuthRequiredError(auth.reason ?? "AuthRequiredError: 尚未配置可用 API Key");
		const overrideModel = params.modelOverride
			? resolveModelOverride(session, params.modelOverride)
			: (() => {
				const pref = resolvePreferredDefaultModel(session.modelRegistry);
				if (
					pref.kind === "ok" &&
					(session.model?.provider !== pref.model.provider || session.model?.id !== pref.model.id)
				) {
					return pref.model;
				}
				return undefined;
			})();
		rec.turnTracker.ensureSubscribed(session);
		const requestId = explicitRequestId || `turn-${Date.now()}-${++this.#turnSeq}`;
		if (explicitRequestId) {
			if (rec.recentRequestIds.size >= MAX_RECENT_REQUEST_IDS) {
				const oldest = rec.recentRequestIds.values().next().value;
				if (oldest !== undefined) rec.recentRequestIds.delete(oldest);
			}
			rec.recentRequestIds.add(explicitRequestId);
		}
		const turn = rec.turnTracker.beginTurn(requestId);
		this.#emit({
			event: "turn_started",
			sessionId: params.sessionId,
			payload: {
				turnSeq: turn.turnSeq,
				requestId,
				clientTurnId: requestId,
				entryId: turn.entryId,
				userText: params.text,
			},
		});
		const turnPromise = this.runScoped(params.sessionId, async () => {
			try {
				if (overrideModel) await session.setModel(overrideModel);
				await session.prompt(params.text, { throwOnDrop: true });
			} catch (err) {
				if (!turn.completed) turn.error = err instanceof Error ? err.message : String(err);
			} finally {
				await rec.turnTracker.finalizeTurn(session, turn);
				if (rec.activeTurnPromise === turnPromise) rec.activeTurnPromise = undefined;
			}
		});
		rec.activeTurnPromise = turnPromise;
		return { accepted: true, deduplicated: false, turnSeq: turn.turnSeq, requestId, clientTurnId: requestId };
	}

	async abortTurn(sessionId: string, reason?: string): Promise<{ ok: boolean; aborted: boolean }> {
		const rec = this.#requireLiveSession(sessionId);
		const session = rec.handle.result!.session;
		const turn = rec.turnTracker.activeTurn;
		if (!turn && !session.isStreaming && rec.pendingApprovals.size === 0) return { ok: true, aborted: false };
		if (turn) {
			turn.abortRequested = true;
			turn.aborted = true;
		}
		this.#denyAllPendingApprovals(rec);
		await this.runScoped(sessionId, () => session.abort({ reason: reason ?? "Interrupted by user" }));
		return { ok: true, aborted: true };
	}

	resolveApproval(params: {
		sessionId: string;
		requestId: string;
		approved?: boolean;
		scope?: string;
	}): { ok: boolean; answer?: ExtensionApprovalAnswer } {
		const rec = this.#sessions.get(params.sessionId);
		const entry = rec?.pendingApprovals.get(params.requestId);
		if (!entry || entry.settled) return { ok: false };
		let answer: ExtensionApprovalAnswer = "deny";
		if (params.approved !== false && params.scope !== "deny") {
			if (params.scope === "session" || params.scope === "allow_session") {
				answer = entry.allowsSessionGrant ? "session" : "once";
			} else if (params.approved === true || params.scope === "once" || params.scope === "allow_once") {
				answer = "once";
			}
		}
		entry.resolve(answer);
		return { ok: true, answer };
	}

	getSessionHistory(sessionId: string, limit?: number) {
		return readSessionHistory(this.#requireLiveSession(sessionId).handle.result!.session, limit);
	}

	async cleanupWorktree(sessionId: string, moved = false): Promise<boolean> {
		const rec = this.#sessions.get(sessionId);
		if (!rec?.worktree) return false;
		const wt = rec.worktree;
		rec.worktree = undefined;
		await removeSessionWorktree(wt, moved);
		return true;
	}

	async acquireLsp(params: LspAcquireParams) { return await this.lspCap.acquire(params); }
	releaseLsp(key: string): void { this.lspCap.releaseLease(key); }
	async probeLeasesAsync(ids: readonly string[], profileDir?: string) {
		return await probeSessionLeasesAsync(ids, profileDir);
	}
	projectBlock(input: Parameters<typeof projectToolToRenderBlock>[0]): RenderBlock {
		return projectToolToRenderBlock(input);
	}

	async shutdown(): Promise<void> {
		for (const rec of this.#sessions.values()) {
			this.#denyAllPendingApprovals(rec);
			rec.turnTracker.detach();
		}
		await this.lspCap.shutdownAll();
		await this.lifecycle.disposeAll();
		for (const rec of this.#sessions.values()) {
			try { rec.authStorage.close(); } catch { /* ignore */ }
		}
		await shutdownAllCompatScopes();
		this.#sessions.clear();
	}

	#requireLiveSession(sessionId: string): WorkerSessionRecord {
		const rec = this.#sessions.get(sessionId);
		if (!rec) throw new Error(`Unknown session "${sessionId}"`);
		if (rec.handle.temperature === "cold_mtp" || !rec.handle.result) {
			throw new Error(`Session "${sessionId}" is cold_mtp; rehydrate first`);
		}
		return rec;
	}

	#denyAllPendingApprovals(rec: WorkerSessionRecord): void {
		for (const entry of [...rec.pendingApprovals.values()]) entry.resolve("deny");
	}

	#installSessionUI(rec: WorkerSessionRecord): void {
		const res = rec.handle.result;
		if (!res) return;
		installSessionExtensionUI({
			sessionId: rec.sessionId,
			hasUI: rec.hasUI,
			result: res,
			emit: this.#emit,
			pendingApprovals: rec.pendingApprovals,
			lookupToolName: id => rec.turnTracker.toolNamesByCallId.get(id),
			nextRequestId: () => `apr-${rec.sessionId}-${++this.#approvalSeq}`,
		});
	}
}
