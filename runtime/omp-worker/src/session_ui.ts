import type {
	AgentSession,
	CreateAgentSessionResult,
	ExtensionActions,
	ExtensionApprovalAnswer,
	ExtensionApprovalPrompt,
	ExtensionCommandContextActions,
	ExtensionContextActions,
	ExtensionUIContext,
	ExtensionUIDialogOptions,
} from "@oh-my-pi/pi-coding-agent";
import { runExtensionCompact } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/compact-handler";
import { getSessionSlashCommands } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/get-commands-handler";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/utils";
import { computeSessionContextBreakdownWithSavings } from "@oh-my-pi/pi-coding-agent/session/context-usage-runtime";
import { getCompatScope, runInSessionScope } from "@omp-bot/omp-compat";

export interface WorkerPushEvent {
	event: string;
	sessionId: string;
	payload: Record<string, unknown>;
}
export type WorkerEventEmitter = (event: WorkerPushEvent) => void;

export interface PendingApprovalEntry {
	readonly requestId: string;
	readonly sessionId: string;
	readonly allowsSessionGrant: boolean;
	resolve: (answer: ExtensionApprovalAnswer) => void;
	settled: boolean;
}

function inferToolName(prompt: ExtensionApprovalPrompt): string {
	if (prompt.shellCommand) return "bash";
	const firstLine = prompt.compact.split("\n")[0] ?? "";
	return /^([a-zA-Z0-9_-]+)/.exec(firstLine.trim())?.[1] ?? "tool";
}

export function createSessionUIContext(opts: {
	sessionId: string;
	emit: WorkerEventEmitter;
	pendingApprovals: Map<string, PendingApprovalEntry>;
	lookupToolName: (toolCallId: string) => string | undefined;
	nextRequestId: () => string;
}): ExtensionUIContext {
	const noop = () => {};
	const failUndefined = async () => undefined;
	return {
		...createNoOpUIContext(),
		select: failUndefined,
		confirm: async () => false,
		input: failUndefined,
		askDialog: failUndefined,
		formDialog: failUndefined,
		declinableFormDialog: async () => "decline",
		editor: failUndefined,
		custom: async () => undefined as never,
		onTerminalInput: () => noop,
		rerenderMessage: noop,
		refreshTranscript: noop,
		getLinkClicksAvailable: () => false,
		setWorkingMessage: noop,
		setWidget: noop,
		setFooter: noop,
		setHeader: noop,
		setTitle: noop,
		pasteToEditor: noop,
		addAutocompleteProvider: noop,
		getAllThemes: async () => [],
		getTheme: failUndefined,
		setTheme: async () => ({ success: false, error: "Theme switching unsupported" }),
		getToolsExpanded: () => false,
		setToolsExpanded: noop,
		approve: (prompt: ExtensionApprovalPrompt, dialogOptions?: ExtensionUIDialogOptions) => {
			if (dialogOptions?.signal?.aborted) return Promise.resolve("deny");
			const requestId = opts.nextRequestId();
			const toolCallId = dialogOptions?.toolCallId ?? "";
			const toolName = (toolCallId ? opts.lookupToolName(toolCallId) : undefined) ?? inferToolName(prompt);
			const allowsSessionGrant = Boolean(prompt.session);
			return new Promise<ExtensionApprovalAnswer>(resolve => {
				const entry: PendingApprovalEntry = {
					requestId,
					sessionId: opts.sessionId,
					allowsSessionGrant,
					settled: false,
					resolve: answer => {
						if (entry.settled) return;
						entry.settled = true;
						opts.pendingApprovals.delete(requestId);
						dialogOptions?.signal?.removeEventListener("abort", onAbort);
						resolve(answer);
					},
				};
				const onAbort = () => {
					entry.resolve("deny");
					opts.emit({
						event: "approval_cancelled",
						sessionId: opts.sessionId,
						payload: { requestId, toolCallId },
					});
				};
				opts.pendingApprovals.set(requestId, entry);
				dialogOptions?.signal?.addEventListener("abort", onAbort, { once: true });
				opts.emit({
					event: "approval_requested",
					sessionId: opts.sessionId,
					payload: {
						requestId,
						toolCallId,
						toolName,
						summary: prompt.compact,
						fullPrompt: prompt.full,
						shellCommand: prompt.shellCommand ?? null,
						allowsSessionGrant,
						requestedAtMs: Date.now(),
					},
				});
			});
		},
	};
}

function runScopedIfActive<T>(sessionId: string, fn: () => T): T {
	return getCompatScope(sessionId) ? runInSessionScope(sessionId, fn) : fn();
}

function buildExtensionActions(sessionId: string, session: AgentSession): ExtensionActions {
	return {
		sendMessage: (message, options) =>
			runScopedIfActive(sessionId, () => {
				void session.sendCustomMessage(message, options).catch(() => {});
			}),
		sendUserMessage: (content, options) =>
			runScopedIfActive(sessionId, () => session.sendUserMessage(content, options)),
		appendEntry: (customType, data) =>
			runScopedIfActive(sessionId, () => {
				session.sessionManager.appendCustomEntry(customType, data);
			}),
		setLabel: (targetId, label) =>
			runScopedIfActive(sessionId, () => {
				session.sessionManager.appendLabelChange(targetId, label);
			}),
		getActiveTools: () => runScopedIfActive(sessionId, () => session.getEnabledToolNames()),
		getAllTools: () => runScopedIfActive(sessionId, () => session.getAllToolInfos()),
		setActiveTools: toolNames =>
			runScopedIfActive(sessionId, () => session.setActiveToolsByName(toolNames)),
		getCommands: () => runScopedIfActive(sessionId, () => getSessionSlashCommands(session)),
		setModel: model =>
			runScopedIfActive(sessionId, async () => {
				const apiKey = await session.modelRegistry.getApiKey(model);
				if (!apiKey) return false;
				await session.setModel(model);
				return true;
			}),
		getThinkingLevel: () => runScopedIfActive(sessionId, () => session.thinkingLevel),
		setThinkingLevel: level =>
			runScopedIfActive(sessionId, () => {
				session.setThinkingLevel(level);
			}),
		getServiceTiers: () => runScopedIfActive(sessionId, () => session.serviceTierByFamily),
		setServiceTier: (family, tier) =>
			runScopedIfActive(sessionId, () => {
				session.setServiceTierFamily(family, tier);
			}),
		getSessionName: () => runScopedIfActive(sessionId, () => session.sessionManager.getSessionName()),
		setSessionName: async name => {
			await runScopedIfActive(sessionId, () => session.sessionManager.setSessionName(name, "user"));
		},
	};
}

function buildExtensionContextActions(sessionId: string, session: AgentSession): ExtensionContextActions {
	return {
		getModel: () => runScopedIfActive(sessionId, () => session.model),
		isIdle: () => runScopedIfActive(sessionId, () => !session.isStreaming),
		abort: () =>
			runScopedIfActive(sessionId, () => {
				void session.abort({ reason: "Interrupted by user" });
			}),
		hasPendingMessages: () => runScopedIfActive(sessionId, () => session.queuedMessageCount > 0),
		shutdown: () => {},
		getContextUsage: () => runScopedIfActive(sessionId, () => session.getContextUsage()),
		getSystemPrompt: () => runScopedIfActive(sessionId, () => session.systemPrompt),
		getSkills: () => runScopedIfActive(sessionId, () => session.skills),
		setSkillHidden: (name, hidden) =>
			runScopedIfActive(sessionId, () => session.setSkillHidden(name, hidden)),
		getContextBreakdown: () =>
			runScopedIfActive(sessionId, () => computeSessionContextBreakdownWithSavings(session)),
		runEphemeralTurn: args => runScopedIfActive(sessionId, () => session.runEphemeralTurn(args)),
		compact: instructionsOrOptions =>
			runScopedIfActive(sessionId, () => runExtensionCompact(session, instructionsOrOptions)),
	};
}

function buildCommandContextActions(sessionId: string, session: AgentSession): ExtensionCommandContextActions {
	return {
		getContextUsage: () => runScopedIfActive(sessionId, () => session.getContextUsage()),
		waitForIdle: () => runScopedIfActive(sessionId, () => session.agent.waitForIdle()),
		newSession: options =>
			runScopedIfActive(sessionId, async () => {
				const success = await session.newSession({ parentSession: options?.parentSession });
				if (success && options?.setup) await options.setup(session.sessionManager);
				return { cancelled: !success };
			}),
		branch: entryId =>
			runScopedIfActive(sessionId, async () => {
				const result = await session.branch(entryId);
				return { cancelled: result.cancelled };
			}),
		navigateTree: (targetId, options) =>
			runScopedIfActive(sessionId, async () => {
				const result = await session.navigateTree(targetId, { summarize: options?.summarize });
				return { cancelled: result.cancelled };
			}),
		switchSession: sessionPath =>
			runScopedIfActive(sessionId, async () => {
				const success = await session.switchSession(sessionPath);
				return { cancelled: !success };
			}),
		reload: () => runScopedIfActive(sessionId, () => session.reload()),
		compact: instructionsOrOptions =>
			runScopedIfActive(sessionId, () => runExtensionCompact(session, instructionsOrOptions)),
	};
}

/**
 * Installs `setToolUIContext` for all sessions and initializes `session.extensionRunner`
 * only when `hasUI === true` so `this.runner.hasUI()` returns `true` for real tool approvals
 * while leaving `hasUI: false` headless callers (e.g. `bench_4_0.py`) completely unaffected.
 */
export function installSessionExtensionUI(opts: {
	sessionId: string;
	hasUI: boolean;
	result: CreateAgentSessionResult;
	emit: WorkerEventEmitter;
	pendingApprovals: Map<string, PendingApprovalEntry>;
	lookupToolName: (toolCallId: string) => string | undefined;
	nextRequestId: () => string;
}): ExtensionUIContext {
	const ui = createSessionUIContext(opts);
	opts.result.setToolUIContext(ui, opts.hasUI);
	if (opts.hasUI) {
		const session = opts.result.session;
		session.extensionRunner?.initialize(
			buildExtensionActions(opts.sessionId, session),
			buildExtensionContextActions(opts.sessionId, session),
			buildCommandContextActions(opts.sessionId, session),
			ui,
			"rpc",
		);
	}
	return ui;
}
