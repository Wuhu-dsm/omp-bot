import {
	AuthStorage,
	type CreateAgentSessionOptions,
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

export type WorkerMode = "full_repo" | "batch_worktree";

export interface SessionStartMeta {
	source?: string;
	channel_id?: string;
	thread_id?: string;
	requester?: string;
	policy_profile?: string;
}

export interface OpenWorkerSessionParams {
	sessionId: string;
	cwd: string;
	agentDir: string;
	sessionDir: string;
	sessionFile?: string;
	mode: WorkerMode;
	spawns?: string;
	enableMCP?: boolean;
	enableLsp?: boolean;
	hasUI?: boolean;
	worktree?: SessionWorktree;
	startMeta?: SessionStartMeta;
}

export interface QueuedTurn {
	prompt: string;
	kind: "prompt" | "steer" | "follow_up";
	enqueuedAtMs: number;
}

export interface WorkerSessionRecord {
	readonly sessionId: string;
	readonly mode: WorkerMode;
	readonly cwd: string;
	readonly agentDir: string;
	readonly sessionDir: string;
	sessionFile?: string;
	readonly agentId: string;
	readonly bindProcessState: boolean;
	readonly spawns: string;
	readonly enableMCP: boolean;
	readonly enableLsp: boolean;
	readonly hasUI: boolean;
	paused: boolean;
	readonly queuedTurns: QueuedTurn[];
	worktree?: SessionWorktree;
	startMeta?: SessionStartMeta;
	handle: ManagedSessionHandle;
}

export interface DualModeWorkerConfig {
	maxConcurrentLsp?: number;
	gcDebounceMs?: number;
	approvalHooks?: ApprovalRouterHooks;
}

/**
 * Dual-mode Bun Worker supporting:
 * 1. `full_repo`: 1 dedicated worker process per active repo / exclusive session needing process globals.
 * 2. `batch_worktree`: Shared repo worker (`spawns: ""`) hosting 10+ parallel worktree sessions cleanly.
 */
export class DualModeWorkerHost {
	readonly lifecycle: HotColdLifecycleManager;
	readonly lspCap: LspConcurrencyManager;
	readonly #sessions = new Map<string, WorkerSessionRecord>();

	constructor(config: DualModeWorkerConfig = {}) {
		installGlobalCompatFacades(config.approvalHooks);
		this.lifecycle = new HotColdLifecycleManager({ gcDebounceMs: config.gcDebounceMs ?? 150 });
		this.lspCap = new LspConcurrencyManager(config.maxConcurrentLsp ?? 3);
	}

	async openSession(params: OpenWorkerSessionParams): Promise<WorkerSessionRecord> {
		const isBatch = params.mode === "batch_worktree";
		const spawns = isBatch ? "" : (params.spawns ?? "*");
		const bindProcessState = !isBatch;
		const agentId = `root:${params.sessionId}`;

		const storage = createIsolatedSessionStorage(params.sessionDir);
		const sessionManager = params.sessionFile
			? await SessionManager.open(params.sessionFile, params.sessionDir, storage)
			: SessionManager.create(params.cwd, params.sessionDir, storage, {
					sessionId: params.sessionId,
				});

		const baseSettings = await Settings.loadIsolated({
			cwd: params.cwd,
			agentDir: params.agentDir,
		});
		const settings = await baseSettings.cloneForCwd(params.cwd);
		const authStorage = await AuthStorage.create(":memory:");
		const modelRegistry = new ModelRegistry(authStorage);

		// Note: Shared BatchWorktree workers MUST NOT pass `localProtocolOptions` so
		// sdk.ts:3355 does not call global `LocalProtocolHandler.setOverride(...)`.
		// Upstream LSP is kept disabled (`enableLsp: false`) because `LspConcurrencyManager`
		// enforces the machine-wide 2–3 server cap externally.
		const options: CreateAgentSessionOptions = {
			cwd: params.cwd,
			agentDir: params.agentDir,
			spawns,
			bindProcessState,
			agentId,
			settings,
			authStorage,
			modelRegistry,
			sessionManager,
			hasUI: params.hasUI ?? false,
			enableMCP: params.enableMCP ?? false,
			enableLsp: false,
			skipPythonPreflight: true,
			disableExtensionDiscovery: isBatch,
			noContextFiles: isBatch,
			cacheWarming: "off",
		};

		const handle = await this.lifecycle.openHot(params.sessionId, options);
		const record: WorkerSessionRecord = {
			sessionId: params.sessionId,
			mode: params.mode,
			cwd: params.cwd,
			agentDir: params.agentDir,
			sessionDir: params.sessionDir,
			sessionFile: params.sessionFile ?? sessionManager.getSessionFile() ?? undefined,
			agentId,
			bindProcessState,
			spawns,
			enableMCP: params.enableMCP ?? false,
			enableLsp: params.enableLsp ?? false,
			hasUI: params.hasUI ?? false,
			paused: false,
			queuedTurns: [],
			worktree: params.worktree,
			startMeta: params.startMeta,
			handle,
		};
		this.#sessions.set(params.sessionId, record);
		return record;
	}

	getSession(sessionId: string): WorkerSessionRecord | undefined {
		return this.#sessions.get(sessionId);
	}

	listSessions(): Array<{
		sessionId: string;
		mode: WorkerMode;
		cwd: string;
		agentId: string;
		temperature: string;
		paused: boolean;
		queuedTurns: number;
		spawns: string;
		bindProcessState: boolean;
		startMeta?: SessionStartMeta;
	}> {
		return [...this.#sessions.values()].map(rec => ({
			sessionId: rec.sessionId,
			mode: rec.mode,
			cwd: rec.cwd,
			agentId: rec.agentId,
			temperature: rec.handle.temperature,
			paused: rec.paused,
			queuedTurns: rec.queuedTurns.length,
			spawns: rec.spawns,
			bindProcessState: rec.bindProcessState,
			startMeta: rec.startMeta,
		}));
	}

	runScoped<T>(sessionId: string, fn: () => T): T {
		return runInSessionScope(sessionId, fn);
	}

	/**
	 * Per-session pause gating (mitigates global `agentPauseGate` collision in `pause.ts:138`).
	 */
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

	enqueueTurn(sessionId: string, prompt: string, kind: QueuedTurn["kind"] = "prompt"): {
		deferred: boolean;
		queuedCount: number;
	} {
		const rec = this.#sessions.get(sessionId);
		if (!rec) {
			throw new Error(`Unknown session "${sessionId}"`);
		}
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

	async evictCold(sessionId: string): Promise<boolean> {
		return await this.lifecycle.evictToColdMtp(sessionId);
	}

	async rehydrateHot(sessionId: string): Promise<WorkerSessionRecord> {
		const rec = this.#sessions.get(sessionId);
		if (!rec) {
			throw new Error(`Unknown session "${sessionId}"`);
		}
		const isBatch = rec.mode === "batch_worktree";
		const storage = createIsolatedSessionStorage(rec.sessionDir);
		const sessionFile = rec.sessionFile;
		const nextSessionManager = sessionFile
			? await SessionManager.open(sessionFile, rec.sessionDir, storage)
			: SessionManager.create(rec.cwd, rec.sessionDir, storage, {
					sessionId: rec.sessionId,
				});
		const baseSettings = await Settings.loadIsolated({
			cwd: rec.cwd,
			agentDir: rec.agentDir,
		});
		const settings = await baseSettings.cloneForCwd(rec.cwd);
		const authStorage = await AuthStorage.create(":memory:");
		const modelRegistry = new ModelRegistry(authStorage);

		rec.handle = await this.lifecycle.rehydrateHot(sessionId, {
			cwd: rec.cwd,
			agentDir: rec.agentDir,
			spawns: rec.spawns,
			bindProcessState: rec.bindProcessState,
			agentId: rec.agentId,
			settings,
			authStorage,
			modelRegistry,
			sessionManager: nextSessionManager,
			hasUI: rec.hasUI,
			enableMCP: rec.enableMCP,
			enableLsp: rec.enableLsp,
			skipPythonPreflight: true,
			disableExtensionDiscovery: isBatch,
			noContextFiles: isBatch,
			cacheWarming: "off",
		});
		rec.sessionFile = rec.sessionFile ?? nextSessionManager.getSessionFile() ?? undefined;
		return rec;
	}

	async cleanupWorktree(sessionId: string, moved = false): Promise<boolean> {
		const rec = this.#sessions.get(sessionId);
		if (!rec?.worktree) return false;
		const wt = rec.worktree;
		rec.worktree = undefined;
		await removeSessionWorktree(wt, moved);
		return true;
	}

	async acquireLsp(params: LspAcquireParams) {
		return await this.lspCap.acquire(params);
	}

	releaseLsp(key: string): void {
		this.lspCap.releaseLease(key);
	}

	async probeLeasesAsync(ids: readonly string[], profileDir?: string) {
		return await probeSessionLeasesAsync(ids, profileDir);
	}

	projectBlock(input: Parameters<typeof projectToolToRenderBlock>[0]): RenderBlock {
		return projectToolToRenderBlock(input);
	}

	async shutdown(): Promise<void> {
		await this.lspCap.shutdownAll();
		await this.lifecycle.disposeAll();
		await shutdownAllCompatScopes();
		this.#sessions.clear();
	}
}
