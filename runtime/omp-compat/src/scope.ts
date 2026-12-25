import { AsyncLocalStorage } from "node:async_hooks";
import { Settings } from "@oh-my-pi/pi-coding-agent";
import type { AsyncJobManagerApi } from "@oh-my-pi/pi-coding-agent/async";
import { IrcBus, type IrcBusApi } from "@oh-my-pi/pi-coding-agent/irc/bus";
import {
	type CfgApproval,
	type CfgApprovalHost,
	type CfgChangeRequest,
	setCfgApprovalHost,
} from "@oh-my-pi/pi-coding-agent/internal-urls/cfg-protocol";
import { MCPManager, type MCPManagerApi, type MCPManagerGlobal } from "@oh-my-pi/pi-coding-agent/mcp/manager";
import { AgentLifecycleManager, type AgentLifecycleApi } from "@oh-my-pi/pi-coding-agent/registry/agent-lifecycle";
import { AgentRegistry, type AgentRegistryApi } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { type AutoQaGrievance, setAutoQaConsentHandler } from "@oh-my-pi/pi-coding-agent/tools/report-tool-issue";

export interface CompatSessionScope {
	readonly sessionId: string;
	readonly registry: AgentRegistryApi;
	readonly lifecycle: AgentLifecycleApi;
	readonly ircBus: IrcBusApi;
	readonly settings: Settings;
	autoQaConsent: boolean | null | undefined;
	mcpManager?: MCPManagerApi;
	asyncJobManager?: AsyncJobManagerApi;
}

export interface ApprovalRouterHooks {
	onCfgApproval?: (request: {
		sessionId: string | null;
		request: CfgChangeRequest;
	}) => Promise<CfgApproval>;
	onAutoQaConsent?: (request: { sessionId: string | null; grievance: AutoQaGrievance }) => Promise<boolean | null>;
}

const scopeStorage = new AsyncLocalStorage<CompatSessionScope>();
const scopes = new Map<string, CompatSessionScope>();
let globalsInstalled = false;
let fallbackScope: CompatSessionScope | undefined;
let approvalHooks: ApprovalRouterHooks = {};

function createScopeObject(sessionId: string, mcpManager?: MCPManagerApi): CompatSessionScope {
	const registry = new AgentRegistry();
	const lifecycle = new AgentLifecycleManager(registry);
	const ircBus = new IrcBus(registry, lifecycle);
	const settings = Settings.isolated();
	return {
		sessionId,
		registry,
		lifecycle,
		ircBus,
		settings,
		autoQaConsent: undefined,
		mcpManager,
		asyncJobManager: undefined,
	};
}

function getFallbackScope(): CompatSessionScope {
	if (!fallbackScope) {
		fallbackScope = createScopeObject("__worker_default__");
	}
	return fallbackScope;
}

function activeScope(): CompatSessionScope {
	return scopeStorage.getStore() ?? getFallbackScope();
}

export function createCompatScope(sessionId: string, mcpManager?: MCPManagerApi): CompatSessionScope {
	const existing = scopes.get(sessionId);
	if (existing) {
		if (mcpManager) existing.mcpManager = mcpManager;
		return existing;
	}
	const created = createScopeObject(sessionId, mcpManager);
	scopes.set(sessionId, created);
	return created;
}

export function getCompatScope(sessionId: string): CompatSessionScope | undefined {
	return scopes.get(sessionId);
}

export function currentCompatScope(): CompatSessionScope | undefined {
	return scopeStorage.getStore();
}

export function runInCompatScope<T>(scope: CompatSessionScope, fn: () => T): T {
	return scopeStorage.run(scope, fn);
}

export function runInSessionScope<T>(sessionId: string, fn: () => T): T {
	const scope = scopes.get(sessionId);
	if (!scope) {
		throw new Error(`No active compat scope for session "${sessionId}"`);
	}
	return scopeStorage.run(scope, fn);
}

export async function disposeCompatScope(sessionId: string, deadlineAt?: number): Promise<void> {
	const scope = scopes.get(sessionId);
	if (!scope) return;
	scopes.delete(sessionId);
	scope.mcpManager = undefined;
	scope.asyncJobManager = undefined;
	await scope.lifecycle.dispose(deadlineAt);
}

export function setCompatApprovalHooks(hooks: ApprovalRouterHooks): void {
	approvalHooks = hooks;
}

/**
 * Install zero-edit process-global facades for `AgentLifecycleManager`, `AgentRegistry`,
 * `IrcBus`, `MCPManager`, `cfg://` approval, and `autoQa` consent BEFORE any
 * `createAgentSession(...)` runs.
 */
export function installGlobalCompatFacades(hooks?: ApprovalRouterHooks): void {
	if (hooks !== undefined) {
		approvalHooks = hooks;
	}
	if (globalsInstalled) return;
	globalsInstalled = true;

	const registryProxy: AgentRegistryApi = {
		get awaits() {
			return activeScope().registry.awaits;
		},
		register(input) {
			return activeScope().registry.register(input);
		},
		registerIfAvailable(input, expected) {
			return activeScope().registry.registerIfAvailable(input, expected);
		},
		reopen(id, expected) {
			return activeScope().registry.reopen(id, expected);
		},
		reserveLaunch(id, token) {
			return activeScope().registry.reserveLaunch(id, token);
		},
		releaseLaunch(id, token) {
			return activeScope().registry.releaseLaunch(id, token);
		},
		setHistory(id, history, expectedSessionFile) {
			return activeScope().registry.setHistory(id, history, expectedSessionFile);
		},
		adoptProjectPaths(token, paths) {
			activeScope().registry.adoptProjectPaths(token, paths);
		},
		setStatus(id, status, expected) {
			return activeScope().registry.setStatus(id, status, expected);
		},
		markResultAccepted(id, expected, responseAt) {
			return activeScope().registry.markResultAccepted(id, expected, responseAt);
		},
		staleAcceptedRuns() {
			return activeScope().registry.staleAcceptedRuns();
		},
		setActivity(id, activity, expected) {
			activeScope().registry.setActivity(id, activity, expected);
		},
		attachSession(id, session, sessionFile, expected) {
			return activeScope().registry.attachSession(id, session, sessionFile, expected);
		},
		detachSession(id, expected) {
			return activeScope().registry.detachSession(id, expected);
		},
		unregister(id, expected) {
			return activeScope().registry.unregister(id, expected);
		},
		get(id) {
			return activeScope().registry.get(id);
		},
		list() {
			return activeScope().registry.list();
		},
		listVisibleTo(id) {
			return activeScope().registry.listVisibleTo(id);
		},
		isRunning(ref) {
			return activeScope().registry.isRunning(ref);
		},
		syncSessionStatus(id, session) {
			return activeScope().registry.syncSessionStatus(id, session);
		},
		onChange(listener) {
			return activeScope().registry.onChange(listener);
		},
	};
	AgentRegistry.installGlobal(registryProxy);

	const lifecycleProxy: AgentLifecycleApi = {
		setPersistedSubagentReviverFactory(factory, idleTtlMs) {
			activeScope().lifecycle.setPersistedSubagentReviverFactory(factory, idleTtlMs);
		},
		adopt(id, opts, expected) {
			activeScope().lifecycle.adopt(id, opts, expected);
		},
		has(id, expected) {
			return activeScope().lifecycle.has(id, expected);
		},
		reclaimDeadCorpse(id, expected) {
			return activeScope().lifecycle.reclaimDeadCorpse(id, expected);
		},
		manages(registry) {
			return activeScope().lifecycle.manages(registry);
		},
		isParking(id, expected) {
			return activeScope().lifecycle.isParking(id, expected);
		},
		park(id) {
			return activeScope().lifecycle.park(id);
		},
		ensureLive(id) {
			return activeScope().lifecycle.ensureLive(id);
		},
		release(id, expected, options) {
			return activeScope().lifecycle.release(id, expected, options);
		},
		async dispose(deadlineAt) {
			// Mitigates sdk.ts:7014: dispose ONLY the calling session's lifecycle scope!
			const current = scopeStorage.getStore();
			if (current) {
				await current.lifecycle.dispose(deadlineAt);
				return;
			}
			await getFallbackScope().lifecycle.dispose(deadlineAt);
		},
	};
	AgentLifecycleManager.installGlobal(lifecycleProxy);

	const ircProxy: IrcBusApi = {
		send(msg) {
			return activeScope().ircBus.send(msg);
		},
		sentSince(from, to, sinceTs) {
			return activeScope().ircBus.sentSince(from, to, sinceTs);
		},
		unansweredSends(from, sinceTs) {
			return activeScope().ircBus.unansweredSends(from, sinceTs);
		},
		lastMessageAt(from, to) {
			return activeScope().ircBus.lastMessageAt(from, to);
		},
		wait(agentId, filter, timeoutMs, signal, options) {
			return activeScope().ircBus.wait(agentId, filter, timeoutMs, signal, options);
		},
		take(agentId, from) {
			return activeScope().ircBus.take(agentId, from);
		},
		park(msg) {
			return activeScope().ircBus.park(msg);
		},
		unreadCount(agentId) {
			return activeScope().ircBus.unreadCount(agentId);
		},
		recordReply(from, to) {
			activeScope().ircBus.recordReply(from, to);
		},
		attachReceiver(agentId, receive) {
			return activeScope().ircBus.attachReceiver(agentId, receive);
		},
		hasReceiver(agentId) {
			return activeScope().ircBus.hasReceiver(agentId);
		},
		handToReceiver(agentId, message) {
			return activeScope().ircBus.handToReceiver(agentId, message);
		},
	};
	IrcBus.installGlobal(ircProxy);

	const mcpProxy: MCPManagerGlobal = {
		instance() {
			return activeScope().mcpManager;
		},
		async load() {
			return activeScope().mcpManager;
		},
		available() {
			return activeScope().mcpManager !== undefined;
		},
	};
	MCPManager.installGlobal(mcpProxy);

	// Register worker-level approval hosts once; resolve persistentSettings & autoQa per scope!
	const cfgHost: CfgApprovalHost = {
		async approve(request: CfgChangeRequest) {
			const sessionId = scopeStorage.getStore()?.sessionId ?? null;
			if (!approvalHooks.onCfgApproval) return "deny";
			return await approvalHooks.onCfgApproval({ sessionId, request });
		},
		applied() {},
		get persistentSettings() {
			return activeScope().settings;
		},
	};
	setCfgApprovalHost(cfgHost);

	// Pass `null` as global persistentSettings so `report-tool-issue` never shares consent across sessions.
	setAutoQaConsentHandler(async (grievance: AutoQaGrievance) => {
		const scope = scopeStorage.getStore();
		if (scope && scope.autoQaConsent !== undefined) {
			return scope.autoQaConsent;
		}
		const sessionId = scope?.sessionId ?? null;
		if (!approvalHooks.onAutoQaConsent) return false;
		const decision = await approvalHooks.onAutoQaConsent({ sessionId, grievance });
		if (scope && decision !== null) {
			scope.autoQaConsent = decision;
		}
		return decision;
	}, null);
}

export async function shutdownAllCompatScopes(deadlineAt?: number): Promise<void> {
	const all = [...scopes.values()];
	scopes.clear();
	for (const scope of all) {
		scope.mcpManager = undefined;
		scope.asyncJobManager = undefined;
		await scope.lifecycle.dispose(deadlineAt);
	}
	if (fallbackScope) {
		fallbackScope.mcpManager = undefined;
		fallbackScope.asyncJobManager = undefined;
		await fallbackScope.lifecycle.dispose(deadlineAt);
		fallbackScope = undefined;
	}
}
