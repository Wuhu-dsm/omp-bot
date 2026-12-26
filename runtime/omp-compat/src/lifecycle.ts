import {
	createAgentSession,
	SessionManager,
	type CreateAgentSessionOptions,
	type CreateAgentSessionResult,
} from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async";
import {
	createCompatScope,
	disposeCompatScope,
	installGlobalCompatFacades,
	runInCompatScope,
	type ApprovalRouterHooks,
	type CompatSessionScope,
} from "./scope";
import { createIsolatedSessionStorage } from "./storage-leases";

export type SessionTemperature = "hot" | "warm" | "cold_mtp";

const HEAVY_SESSION_OPTION_KEYS = new Set<string>([
	"sessionManager",
	"settings",
	"settingsManager",
	"authStorage",
	"modelRegistry",
	"mcpManager",
	"agentRegistry",
	"asyncJobManager",
	"localProtocolOptions",
	"eventBus",
	"subagentEventBus",
	"customTools",
	"extensions",
	"topLevelExtensions",
	"preloadedExtensions",
	"preloadedPreparedExtensions",
	"skills",
	"rules",
	"contextFiles",
	"workspaceTree",
	"promptTemplates",
	"slashCommands",
	"mcpTools",
	"model",
	"scopedModels",
	"costGate",
	"getApiKey",
	"extensionRoots",
	"parentHindsightSessionState",
	"parentMnemopiSessionState",
	"persistentThinkingSource",
	"jobWidgetAuthor",
	"jobCaptionWriter",
	"telemetry",
	"promptCacheMember",
	"oauthAccountPools",
	"prewalk",
	"planYolo",
	"resolveServiceTierByFamily",
	"assertDispatchModel",
	"onFirstChatDispatch",
	"onPrewalkWarning",
	"syncMCPTools",
	"hydrateStartupModelCaches",
	"promptFiles",
	"inheritedSessionAgents",
	"inheritedNamedSecrets",
]);

/**
 * Strip heavy runtime objects (`sessionManager`, `settings`, `authStorage`, `modelRegistry`,
 * `mcpManager`, `agentRegistry`, `asyncJobManager`, `localProtocolOptions`, etc.) from
 * `lastOptions` after Cold-MTP eviction while preserving scalar configuration and path/mode metadata.
 */
export function stripHeavySessionOptions<T extends CreateAgentSessionOptions>(opts: T): T {
	const stripped: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(opts as Record<string, unknown>)) {
		if (HEAVY_SESSION_OPTION_KEYS.has(key)) continue;
		if (
			value === undefined ||
			value === null ||
			typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean"
		) {
			stripped[key] = value;
		} else if (Array.isArray(value) && value.every(item => typeof item === "string")) {
			stripped[key] = [...value];
		}
	}
	return stripped as T;
}

export interface ManagedSessionHandle {
	readonly sessionId: string;
	readonly scope: CompatSessionScope;
	temperature: SessionTemperature;
	result: CreateAgentSessionResult | null;
	lastOptions: CreateAgentSessionOptions;
	warmTrimCount: number;
	disposeCount: number;
	rehydrateCount: number;
}

export interface HotColdManagerOptions {
	gcDebounceMs?: number;
	approvalHooks?: ApprovalRouterHooks;
}

/**
 * Manages Hot <-> Warm <-> Cold-MTP transitions without calling irreversible
 * `EditStore.close()` during warm shrink, and always instantiating a fresh
 * `AgentSession` via `createAgentSession(...)` on Cold-MTP -> Hot rehydration.
 */
export class HotColdLifecycleManager {
	readonly #sessions = new Map<string, ManagedSessionHandle>();
	readonly #gcDebounceMs: number;
	#gcTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(options: HotColdManagerOptions = {}) {
		this.#gcDebounceMs = options.gcDebounceMs ?? 150;
		installGlobalCompatFacades(options.approvalHooks);
	}

	get(sessionId: string): ManagedSessionHandle | undefined {
		return this.#sessions.get(sessionId);
	}

	list(): ManagedSessionHandle[] {
		return [...this.#sessions.values()];
	}

	/**
	 * Instantiate a fresh `AgentSession` inside an isolated `CompatSessionScope`.
	 */
	async openHot(
		sessionId: string,
		options: CreateAgentSessionOptions,
	): Promise<ManagedSessionHandle> {
		const existing = this.#sessions.get(sessionId);
		if (existing?.result && existing.temperature === "hot") {
			return existing;
		}

		const scope = createCompatScope(sessionId, options.mcpManager);
		const scopedOptions: CreateAgentSessionOptions = {
			...options,
			agentId: options.agentId ?? `root:${sessionId}`,
			agentRegistry: options.agentRegistry ?? scope.registry,
		};

		const result = await runInCompatScope(scope, () => createAgentSession(scopedOptions));

		// Populate per-scope MCPManager (when sdk.ts created ownedMcpManager) and AsyncJobManager.
		if (result.mcpManager) {
			scope.mcpManager = result.mcpManager;
		}
		if (result.session.asyncJobManager) {
			scope.asyncJobManager = result.session.asyncJobManager;
		}
		// Prevent shared BatchWorktree workers from exposing a prior session via AsyncJobManager.instance().
		if (scopedOptions.bindProcessState === false && AsyncJobManager.instance() !== undefined) {
			AsyncJobManager.setInstance(undefined);
		}

		// Wrap session.dispose so direct post-init calls always execute within this session's scope.
		const rawDispose = result.session.dispose.bind(result.session);
		result.session.dispose = (disposeOptions?: Parameters<typeof rawDispose>[0]) =>
			runInCompatScope(scope, () => rawDispose(disposeOptions));

		const preservedOptions = { ...scopedOptions } as CreateAgentSessionOptions & {
			sessionFile?: string;
			sessionDir?: string;
		};
		if (!preservedOptions.sessionFile && result.session.sessionFile) {
			preservedOptions.sessionFile = result.session.sessionFile;
		}
		if (!preservedOptions.sessionDir && result.session.sessionManager.getSessionDir) {
			preservedOptions.sessionDir = result.session.sessionManager.getSessionDir();
		}

		if (existing) {
			existing.result = result;
			existing.temperature = "hot";
			existing.lastOptions = preservedOptions;
			existing.rehydrateCount += 1;
			return existing;
		}

		const handle: ManagedSessionHandle = {
			sessionId,
			scope,
			temperature: "hot",
			result,
			lastOptions: preservedOptions,
			warmTrimCount: 0,
			disposeCount: 0,
			rehydrateCount: 0,
		};
		this.#sessions.set(sessionId, handle);
		return handle;
	}

	/**
	 * Warm shrink: trims worker-level transient caches without calling `session.dispose()` or
	 * irreversible `EditStore.close()`.
	 */
	shrinkToWarm(sessionId: string): boolean {
		const handle = this.#sessions.get(sessionId);
		if (!handle || !handle.result) return false;
		handle.temperature = "warm";
		handle.warmTrimCount += 1;
		return true;
	}

	/**
	 * Hot -> Cold-MTP eviction:
	 * 1. `await session.dispose()` inside the session's own scope (sdk.ts:7014 safe)
	 * 2. Drop all `AgentSession` references (`handle.result = null`) and strip heavy refs from `lastOptions`
	 * 3. Dispose only this session's `CompatSessionScope`
	 * 4. Schedule debounced `Bun.gc(true)`
	 */
	async evictToColdMtp(sessionId: string): Promise<boolean> {
		const handle = this.#sessions.get(sessionId);
		if (!handle) return false;

		const liveResult = handle.result;
		handle.result = null;
		handle.lastOptions = stripHeavySessionOptions(handle.lastOptions);
		handle.temperature = "cold_mtp";

		if (liveResult) {
			try {
				await runInCompatScope(handle.scope, () => liveResult.session.dispose());
			} finally {
				handle.disposeCount += 1;
			}
		}
		await disposeCompatScope(sessionId);
		this.#scheduleDebouncedGc();
		return true;
	}

	/**
	 * Cold-MTP -> Hot rehydration:
	 * ALWAYS instantiates a brand-new `AgentSession` via `createAgentSession(...)` so a
	 * fresh `EditStore` is constructed (never reusing a closed `EditStore`).
	 */
	async rehydrateHot(
		sessionId: string,
		overrideOptions?: Partial<CreateAgentSessionOptions>,
	): Promise<ManagedSessionHandle> {
		const handle = this.#sessions.get(sessionId);
		if (!handle) {
			throw new Error(`Cannot rehydrate unknown session "${sessionId}"`);
		}
		if (handle.result && handle.temperature === "hot") {
			return handle;
		}
		const merged = {
			...handle.lastOptions,
			...overrideOptions,
		} as CreateAgentSessionOptions & { sessionFile?: string; sessionDir?: string };
		if (!merged.sessionManager && merged.sessionFile) {
			const storage = merged.sessionDir ? createIsolatedSessionStorage(merged.sessionDir) : undefined;
			merged.sessionManager = await SessionManager.open(merged.sessionFile, merged.sessionDir, storage);
		}
		return await this.openHot(sessionId, merged);
	}

	async disposeAll(): Promise<void> {
		if (this.#gcTimer) {
			clearTimeout(this.#gcTimer);
			this.#gcTimer = undefined;
		}
		for (const id of [...this.#sessions.keys()]) {
			await this.evictToColdMtp(id);
			this.#sessions.delete(id);
		}
	}

	#scheduleDebouncedGc(): void {
		if (this.#gcTimer) clearTimeout(this.#gcTimer);
		this.#gcTimer = setTimeout(() => {
			this.#gcTimer = undefined;
			if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
				Bun.gc(true);
			}
		}, this.#gcDebounceMs);
		if (typeof (this.#gcTimer as { unref?: () => void }).unref === "function") {
			(this.#gcTimer as { unref: () => void }).unref();
		}
	}
}
