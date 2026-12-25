import type {
	AgentSession,
	AgentSessionEvent,
	ExtensionApprovalAnswer,
	ExtensionApprovalPrompt,
	ExtensionUIDialogOptions,
	ExtensionUIContext,
	SessionEntry,
} from "@oh-my-pi/pi-coding-agent";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/utils";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { projectToolToRenderBlock, type BlockStatus, type RenderBlock } from "@omp-bot/omp-compat";

export const MAX_BLOB_CHUNK_BYTES = 512 * 1024;
export interface WorkerPushEvent { event: string; sessionId: string; payload: Record<string, unknown>; }
export type WorkerEventEmitter = (event: WorkerPushEvent) => void;
export interface WorkerUsageSnapshot {
	inputTokens: number; outputTokens: number; cacheReadTokens: number;
	costUsdMicros: number; contextPercentTenths: number; hostRssBytes: number;
}
export interface PendingApprovalEntry {
	readonly requestId: string; readonly sessionId: string; readonly allowsSessionGrant: boolean;
	resolve: (answer: ExtensionApprovalAnswer) => void; settled: boolean;
}
export interface ActiveTurnState {
	readonly turnSeq: number; readonly clientTurnId: string; entryId: string;
	userEntryId?: string; assistantEntryId?: string; userText?: string;
	abortRequested: boolean; aborted: boolean; error?: string;
	lastAssistant?: AssistantMessage; completed: boolean;
}
export interface HistoryEntryRecord {
	entryId: string; parentId: string | null; type: string; timestamp: string;
	role?: string; textPreview?: string; blocks?: RenderBlock[];
	stopReason?: string; errorMessage?: string;
}

export function splitTextIntoBlobChunks(blobId: string, text: string, mimeType = "text/plain; charset=utf-8", maxChunkBytes = MAX_BLOB_CHUNK_BYTES) {
	const raw = Buffer.from(text, "utf8");
	const totalBytes = raw.byteLength;
	if (totalBytes === 0) {
		return [{ blob_id: blobId, chunk_index: 0, total_chunks: 1, total_bytes: 0, mime_type: mimeType, data_base64: "" }];
	}
	const totalChunks = Math.ceil(totalBytes / maxChunkBytes);
	const chunks = [];
	for (let idx = 0; idx < totalChunks; idx++) {
		const slice = raw.subarray(idx * maxChunkBytes, (idx + 1) * maxChunkBytes);
		chunks.push({ blob_id: blobId, chunk_index: idx, total_chunks: totalChunks, total_bytes: totalBytes, mime_type: mimeType, data_base64: slice.toString("base64") });
	}
	return chunks;
}

function inferToolName(prompt: ExtensionApprovalPrompt): string {
	if (prompt.shellCommand) return "bash";
	const firstLine = prompt.compact.split("\n")[0] ?? "";
	return /^([a-zA-Z0-9_-]+)/.exec(firstLine.trim())?.[1] ?? "tool";
}

function extractText(value: unknown): string {
	if (typeof value === "string") return value;
	const items = Array.isArray(value)
		? value
		: value && typeof value === "object" && "content" in value && Array.isArray(value.content)
			? value.content
			: null;
	if (items) {
		const parts = items
			.filter((x): x is { type: string; text: unknown } => Boolean(x && typeof x === "object" && "type" in x && x.type === "text" && "text" in x))
			.map(x => String(x.text));
		if (parts.length > 0) return parts.join("\n");
	}
	if (value === undefined || value === null) return "";
	try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function extractAction(args: unknown): string | null {
	return args && typeof args === "object" && "action" in args && typeof args.action === "string" ? args.action : null;
}

function clipSummary(text: string, maxLen = 160): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= maxLen ? single : `${single.slice(0, maxLen - 1)}…`;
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
					requestId, sessionId: opts.sessionId, allowsSessionGrant, settled: false,
					resolve: answer => {
						if (entry.settled) return;
						entry.settled = true;
						opts.pendingApprovals.delete(requestId);
						dialogOptions?.signal?.removeEventListener("abort", onAbort);
						resolve(answer);
					},
				};
				const onAbort = () => entry.resolve("deny");
				opts.pendingApprovals.set(requestId, entry);
				dialogOptions?.signal?.addEventListener("abort", onAbort, { once: true });
				opts.emit({
					event: "approval_requested",
					sessionId: opts.sessionId,
					payload: { requestId, toolCallId, toolName, summary: prompt.compact, fullPrompt: prompt.full, shellCommand: prompt.shellCommand ?? null, allowsSessionGrant, requestedAtMs: Date.now() },
				});
			});
		},
	};
}

export class SessionTurnTracker {
	readonly #sessionId: string;
	readonly #emit: WorkerEventEmitter;
	readonly toolNamesByCallId = new Map<string, string>();
	#unsubscribe: (() => void) | undefined;
	#subscribedSession: AgentSession | undefined;
	#turnSeq = 0;
	#epoch = 0;
	#blobSeq = 0;
	#lastSeenUserEntryId: string | undefined;
	activeTurn: ActiveTurnState | undefined;

	constructor(sessionId: string, emit: WorkerEventEmitter) {
		this.#sessionId = sessionId;
		this.#emit = emit;
	}

	beginTurn(clientTurnId: string): ActiveTurnState {
		const turn: ActiveTurnState = { turnSeq: ++this.#turnSeq, clientTurnId, entryId: clientTurnId, abortRequested: false, aborted: false, completed: false };
		this.activeTurn = turn;
		return turn;
	}

	ensureSubscribed(session: AgentSession): void {
		if (this.#subscribedSession === session && this.#unsubscribe) return;
		this.detach();
		this.#subscribedSession = session;
		if (this.#lastSeenUserEntryId === undefined) {
			const entries = session.sessionManager.getEntries();
			for (let i = entries.length - 1; i >= 0; i--) {
				const e = entries[i]!;
				if (e.type === "message" && e.message.role === "user") {
					this.#lastSeenUserEntryId = e.id;
					break;
				}
			}
		}
		this.#unsubscribe = session.subscribe(event => this.#handleEvent(session, event));
	}

	detach(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		this.#subscribedSession = undefined;
	}

	finalizeTurn(session: AgentSession, turn: ActiveTurnState): void {
		if (turn.completed) return;
		this.#syncUserEntry(session, turn);
		turn.completed = true;
		if (this.activeTurn === turn) this.activeTurn = undefined;
		const latest = session.sessionManager.getEntries().at(-1);
		if (latest?.type === "message" && latest.message.role === "assistant") {
			turn.assistantEntryId = latest.id;
			turn.entryId = latest.id;
		} else if (latest?.id) {
			turn.entryId = latest.id;
		}
		const last = turn.lastAssistant ?? session.getLastAssistantMessage();
		const aborted = turn.aborted || turn.abortRequested || last?.stopReason === "aborted";
		const error = turn.error ?? (last?.stopReason === "error" ? last.errorMessage : undefined);
		const stats = session.getSessionStatsWithoutAiu();
		const ctx = session.getContextUsage();
		const usage: WorkerUsageSnapshot = {
			inputTokens: stats.tokens.input, outputTokens: stats.tokens.output,
			cacheReadTokens: stats.tokens.cacheRead, costUsdMicros: Math.round((stats.cost ?? 0) * 1_000_000),
			contextPercentTenths: Math.round((ctx?.percent ?? 0) * 10), hostRssBytes: process.memoryUsage().rss,
		};
		this.#emit({
			event: "turn_completed", sessionId: this.#sessionId,
			payload: { turnSeq: turn.turnSeq, clientTurnId: turn.clientTurnId, entryId: turn.assistantEntryId ?? turn.entryId, aborted, error: error ?? null, usage },
		});
	}

	#emitBlock(turnSeq: number, entryId: string, segmentId: string, toolName: string, title: string, status: BlockStatus, summary: string, bodyText: string | null, action: string | null = null): void {
		let block = projectToolToRenderBlock({ blockId: `${entryId}:${segmentId}`, entryId, segmentId, contentEpoch: ++this.#epoch, toolName, action, title, status, summary });
		let inlineBody = bodyText;
		if (bodyText !== null && Buffer.byteLength(bodyText, "utf8") > MAX_BLOB_CHUNK_BYTES) {
			const blobId = `blob-${this.#sessionId}-${turnSeq}-${++this.#blobSeq}`;
			for (const chunk of splitTextIntoBlobChunks(blobId, bodyText)) {
				this.#emit({ event: "blob_chunk", sessionId: this.#sessionId, payload: chunk });
			}
			block = { ...block, body_blob_id: blobId };
			inlineBody = null;
		}
		this.#emit({ event: "block_updated", sessionId: this.#sessionId, payload: { turnSeq, block, bodyText: inlineBody } });
	}

	#refreshAssistantEntryId(session: AgentSession, turn: ActiveTurnState | undefined): string {
		const turnSeq = turn?.turnSeq ?? this.#turnSeq;
		const latest = session.sessionManager.getEntries().at(-1);
		if (turn && latest?.type === "message" && latest.message.role === "assistant") {
			turn.assistantEntryId = latest.id;
			turn.entryId = latest.id;
		}
		return turn?.assistantEntryId ?? `asst-${turnSeq}`;
	}

	#syncUserEntry(session: AgentSession, turn: ActiveTurnState | undefined): void {
		if (!turn || turn.userEntryId) return;
		const entries = session.sessionManager.getEntries();
		for (let i = entries.length - 1; i >= 0; i--) {
			const e = entries[i]!;
			if (e.type !== "message" || e.message.role !== "user") continue;
			if (e.id === this.#lastSeenUserEntryId) return;
			this.#lastSeenUserEntryId = e.id;
			turn.userEntryId = e.id;
			const userText = turn.userText ?? ("content" in e.message ? extractText(e.message.content) : "");
			this.#emit({ event: "turn_user_entry", sessionId: this.#sessionId, payload: { turnSeq: turn.turnSeq, clientTurnId: turn.clientTurnId, entryId: e.id, userText } });
			return;
		}
	}

	#handleEvent(session: AgentSession, event: AgentSessionEvent): void {
		const turn = this.activeTurn;
		const turnSeq = turn?.turnSeq ?? this.#turnSeq;
		this.#syncUserEntry(session, turn);
		let entryId = this.#refreshAssistantEntryId(session, turn);
		switch (event.type) {
			case "message_start":
				if (turn && event.message.role === "user" && "content" in event.message) {
					turn.userText = extractText(event.message.content);
					this.#syncUserEntry(session, turn);
				}
				break;
			case "message_update": {
				const ev = event.assistantMessageEvent;
				if (ev.type === "text_start" || ev.type === "text_delta" || ev.type === "text_end") {
					const part = ev.partial.content[ev.contentIndex];
					const text = part && part.type === "text" ? part.text : ev.type === "text_end" ? ev.content : "";
					this.#emitBlock(turnSeq, entryId, `text-${ev.contentIndex}`, "assistant", "Assistant", ev.type === "text_end" ? "done" : "streaming", clipSummary(text), text);
				} else if (ev.type === "thinking_start" || ev.type === "thinking_delta" || ev.type === "thinking_end") {
					const part = ev.partial.content[ev.contentIndex];
					const text = part && part.type === "thinking" ? part.thinking : ev.type === "thinking_end" ? ev.content : "";
					this.#emitBlock(turnSeq, entryId, `thinking-${ev.contentIndex}`, "thinking", "Thinking", ev.type === "thinking_end" ? "done" : "streaming", clipSummary(text), text);
				} else if (ev.type === "toolcall_start" || ev.type === "toolcall_delta" || ev.type === "toolcall_end") {
					const part = ev.partial.content[ev.contentIndex];
					if (part && part.type === "toolCall" && part.id && part.name) {
						this.toolNamesByCallId.set(part.id, part.name);
						this.#emitBlock(turnSeq, entryId, `tool-${part.id}`, part.name, part.name, "streaming", clipSummary(extractText(part.arguments)), null, extractAction(part.arguments));
					}
				}
				break;
			}
			case "message_end": {
				if (event.message.role === "user") {
					if (turn && "content" in event.message) turn.userText = extractText(event.message.content);
					this.#syncUserEntry(session, turn);
				} else if (event.message.role === "assistant") {
					entryId = this.#refreshAssistantEntryId(session, turn);
					if (turn) turn.lastAssistant = event.message;
					if (turn && event.message.stopReason === "aborted") turn.aborted = true;
					const status: BlockStatus = event.message.stopReason === "error" ? "error" : "done";
					event.message.content.forEach((part, idx) => {
						if (part.type === "text" || part.type === "thinking") {
							const isThink = part.type === "thinking";
							const text = isThink ? part.thinking : part.text;
							this.#emitBlock(turnSeq, entryId, `${isThink ? "thinking" : "text"}-${idx}`, isThink ? "thinking" : "assistant", isThink ? "Thinking" : "Assistant", status, clipSummary(text), text);
						}
					});
				}
				break;
			}
			case "tool_execution_start": {
				this.toolNamesByCallId.set(event.toolCallId, event.toolName);
				const argsText = extractText(event.args);
				this.#emitBlock(turnSeq, entryId, `tool-${event.toolCallId}`, event.toolName, event.toolName, "streaming", clipSummary(event.intent ?? argsText), argsText || null, extractAction(event.args));
				break;
			}
			case "tool_execution_update": {
				const outText = extractText(event.partialResult);
				this.#emitBlock(turnSeq, entryId, `tool-${event.toolCallId}`, event.toolName, event.toolName, "streaming", clipSummary(outText), outText || null, extractAction(event.args));
				break;
			}
			case "tool_execution_end": {
				const outText = extractText(event.result);
				this.#emitBlock(turnSeq, entryId, `tool-${event.toolCallId}`, event.toolName, event.toolName, event.isError ? "error" : "done", clipSummary(outText), outText || null);
				break;
			}
			case "auto_retry_start":
				this.#emitBlock(turnSeq, entryId, `retry-${event.attempt}`, "auto_retry", `Retry ${event.attempt}/${event.maxAttempts}`, "streaming", clipSummary(event.errorMessage), event.errorMessage);
				break;
			case "notice":
				this.#emitBlock(turnSeq, entryId, `notice-${this.#epoch + 1}`, "notice", event.source ?? "Notice", event.level === "error" ? "error" : "done", clipSummary(event.message), event.message);
				break;
			case "agent_end": {
				const lastAsst = [...event.messages].reverse().find(m => m.role === "assistant") as AssistantMessage | undefined;
				if (turn && lastAsst) { turn.lastAssistant = lastAsst; if (lastAsst.stopReason === "aborted") turn.aborted = true; }
				break;
			}
		}
	}
}

export function readSessionHistory(session: AgentSession, limit?: number): {
	sessionId: string;
	sessionFile: string | null;
	entries: HistoryEntryRecord[];
	totalEntries: number;
} {
	const branch: SessionEntry[] = session.sessionManager.getBranch();
	const mapped: HistoryEntryRecord[] = branch.map(entry => {
		if (entry.type !== "message") return { entryId: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp };
		const msg = entry.message;
		const role = msg.role;
		let textPreview = "";
		const blocks: RenderBlock[] = [];
		const mk = (seg: string, tool: string, title: string, text: string, action: string | null = null) =>
			projectToolToRenderBlock({ blockId: `${entry.id}:${seg}`, entryId: entry.id, segmentId: seg, contentEpoch: 1, toolName: tool, action, title, status: "done", summary: clipSummary(text) });
		const content = "content" in msg ? msg.content : undefined;
		if (typeof content === "string") {
			textPreview = clipSummary(content);
			blocks.push(mk("text-0", role === "assistant" ? "assistant" : "user", role === "assistant" ? "Assistant" : "User", content));
		} else if (Array.isArray(content)) {
			content.forEach((part, idx) => {
				if (part.type === "text") {
					if (!textPreview) textPreview = clipSummary(part.text);
					blocks.push(mk(`text-${idx}`, role === "assistant" ? "assistant" : "user", role === "assistant" ? "Assistant" : "User", part.text));
				} else if (part.type === "thinking") {
					blocks.push(mk(`thinking-${idx}`, "thinking", "Thinking", part.thinking));
				} else if (part.type === "toolCall") {
					blocks.push(mk(`tool-${part.id}`, part.name, part.name, extractText(part.arguments), extractAction(part.arguments)));
				}
			});
		} else if ("command" in msg && typeof msg.command === "string") {
			textPreview = clipSummary(msg.command);
			blocks.push(mk("bash-0", "bash", "bash", msg.command));
		}
		const asst = msg.role === "assistant" ? (msg as AssistantMessage) : undefined;
		return { entryId: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp, role, textPreview, blocks, stopReason: asst?.stopReason, errorMessage: asst?.errorMessage };
	});
	const capped = limit && limit > 0 ? mapped.slice(-limit) : mapped;
	return { sessionId: session.sessionId, sessionFile: session.sessionFile ?? null, entries: capped, totalEntries: mapped.length };
}
