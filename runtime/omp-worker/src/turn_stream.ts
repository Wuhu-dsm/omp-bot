import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import type {
	AgentSession,
	AgentSessionEvent,
	SessionEntry,
} from "@oh-my-pi/pi-coding-agent";
import { projectToolToRenderBlock, type BlockStatus, type RenderBlock } from "@omp-bot/omp-compat";
import {
	createSessionUIContext,
	type PendingApprovalEntry,
	type WorkerEventEmitter,
	type WorkerPushEvent,
} from "./session_ui";

export { createSessionUIContext, type PendingApprovalEntry, type WorkerEventEmitter, type WorkerPushEvent };

export const MAX_BLOB_CHUNK_BYTES = 512 * 1024;
export interface WorkerUsageSnapshot {
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	costUsdMicros: number;
	contextPercentTenths: number;
	hostRssBytes: number;
}
export interface ActiveTurnState {
	readonly turnSeq: number;
	readonly requestId: string;
	readonly clientTurnId: string;
	entryId: string;
	userEntryId?: string;
	assistantEntryId?: string;
	userText?: string;
	abortRequested: boolean;
	aborted: boolean;
	error?: string;
	lastAssistant?: AssistantMessage;
	completed: boolean;
}
export interface HistoryEntryRecord {
	entryId: string;
	parentId: string | null;
	type: string;
	timestamp: string;
	role?: string;
	textPreview?: string;
	blocks?: RenderBlock[];
	stopReason?: string;
	errorMessage?: string;
}

export function splitTextIntoBlobChunks(
	blobId: string,
	text: string,
	mimeType = "text/plain; charset=utf-8",
	maxChunkBytes = MAX_BLOB_CHUNK_BYTES,
) {
	const raw = Buffer.from(text, "utf8");
	const totalBytes = raw.byteLength;
	if (totalBytes === 0) {
		return [{ blob_id: blobId, chunk_index: 0, total_chunks: 1, total_bytes: 0, mime_type: mimeType, data_base64: "" }];
	}
	const totalChunks = Math.ceil(totalBytes / maxChunkBytes);
	const chunks = [];
	for (let idx = 0; idx < totalChunks; idx++) {
		const slice = raw.subarray(idx * maxChunkBytes, (idx + 1) * maxChunkBytes);
		chunks.push({
			blob_id: blobId,
			chunk_index: idx,
			total_chunks: totalChunks,
			total_bytes: totalBytes,
			mime_type: mimeType,
			data_base64: slice.toString("base64"),
		});
	}
	return chunks;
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
			.filter((x): x is { type: string; text: unknown } =>
				Boolean(x && typeof x === "object" && "type" in x && x.type === "text" && "text" in x),
			)
			.map(x => String(x.text));
		if (parts.length > 0) return parts.join("\n");
	}
	if (value === undefined || value === null) return "";
	try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function extractAction(args: unknown): string | null {
	return args && typeof args === "object" && "action" in args && typeof args.action === "string"
		? args.action
		: null;
}

function clipSummary(text: string, maxLen = 160): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= maxLen ? single : `${single.slice(0, maxLen - 1)}…`;
}

export class SessionTurnTracker {
	readonly #sessionId: string;
	readonly #emit: WorkerEventEmitter;
	readonly toolNamesByCallId = new Map<string, string>();
	readonly #emittedEntryIds = new Set<string>();
	#unsubscribe: (() => void) | undefined;
	#subscribedSession: AgentSession | undefined;
	#turnSeq = 0;
	#epoch = 0;
	#blobSeq = 0;
	#commitQueue: Promise<void> = Promise.resolve();
	activeTurn: ActiveTurnState | undefined;

	constructor(sessionId: string, emit: WorkerEventEmitter) {
		this.#sessionId = sessionId;
		this.#emit = emit;
	}

	beginTurn(requestId: string): ActiveTurnState {
		const turn: ActiveTurnState = {
			turnSeq: ++this.#turnSeq,
			requestId,
			clientTurnId: requestId,
			entryId: requestId,
			abortRequested: false,
			aborted: false,
			completed: false,
		};
		this.activeTurn = turn;
		return turn;
	}

	ensureSubscribed(session: AgentSession): void {
		if (this.#subscribedSession === session && this.#unsubscribe) return;
		this.detach();
		this.#subscribedSession = session;
		for (const entry of session.sessionManager.getBranch()) {
			this.#emittedEntryIds.add(entry.id);
		}
		this.#unsubscribe = session.subscribe(event => this.#handleEvent(session, event));
	}

	detach(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		this.#subscribedSession = undefined;
	}

	async finalizeTurn(session: AgentSession, turn: ActiveTurnState): Promise<void> {
		if (turn.completed) return;
		await this.#commitQueue;
		await session.settleInFlightMessagePersistence();
		this.#flushCommittedEntries(session, turn.requestId, turn, turn.userText);
		turn.completed = true;
		if (this.activeTurn === turn) this.activeTurn = undefined;
		const last = turn.lastAssistant ?? session.getLastAssistantMessage();
		const aborted = turn.aborted || turn.abortRequested || last?.stopReason === "aborted";
		const error = turn.error ?? (last?.stopReason === "error" ? last.errorMessage : undefined);
		const stats = session.getSessionStatsWithoutAiu();
		const ctx = session.getContextUsage();
		const usage: WorkerUsageSnapshot = {
			inputTokens: stats.tokens.input,
			outputTokens: stats.tokens.output,
			cacheReadTokens: stats.tokens.cacheRead,
			costUsdMicros: Math.round((stats.cost ?? 0) * 1_000_000),
			contextPercentTenths: Math.round((ctx?.percent ?? 0) * 10),
			hostRssBytes: process.memoryUsage().rss,
		};
		this.#emit({
			event: "turn_completed",
			sessionId: this.#sessionId,
			payload: {
				requestId: turn.requestId,
				turnSeq: turn.turnSeq,
				clientTurnId: turn.clientTurnId,
				entryId: turn.assistantEntryId ?? turn.entryId,
				aborted,
				error: error ?? null,
				usage,
			},
		});
	}

	#chunkBodyIfOversized(turnSeq: number, bodyText: string | null): { inlineBody: string | null; blobId: string | null } {
		if (bodyText !== null && Buffer.byteLength(bodyText, "utf8") > MAX_BLOB_CHUNK_BYTES) {
			const blobId = `blob-${this.#sessionId}-${turnSeq}-${++this.#blobSeq}`;
			for (const chunk of splitTextIntoBlobChunks(blobId, bodyText)) {
				this.#emit({ event: "blob_chunk", sessionId: this.#sessionId, payload: chunk });
			}
			return { inlineBody: null, blobId };
		}
		return { inlineBody: bodyText, blobId: null };
	}

	#emitLiveDelta(
		requestId: string,
		turnSeq: number,
		segmentId: string,
		toolName: string,
		title: string,
		status: BlockStatus,
		summary: string,
		bodyText: string | null,
		action: string | null = null,
	): void {
		const liveEntryId = `live:${requestId}`;
		const contentEpoch = ++this.#epoch;
		const { inlineBody, blobId } = this.#chunkBodyIfOversized(turnSeq, bodyText);
		const block = projectToolToRenderBlock({
			blockId: `${liveEntryId}:${segmentId}`,
			entryId: liveEntryId,
			segmentId,
			contentEpoch,
			toolName,
			action,
			title,
			status,
			summary,
			bodyBlobId: blobId,
		});
		this.#emit({
			event: "live_delta",
			sessionId: this.#sessionId,
			payload: {
				requestId,
				turnSeq,
				segmentId,
				contentEpoch,
				block,
				bodyText: inlineBody,
			},
		});
	}

	#projectCommittedEntry(
		entryId: string,
		msg: Extract<SessionEntry, { type: "message" }>["message"],
		turnSeq: number,
	): { previewText: string; blocks: RenderBlock[]; blockBodies: Record<string, string> } {
		const blocks: RenderBlock[] = [];
		const blockBodies: Record<string, string> = {};
		let previewText = "";

		const pushBlock = (
			segmentId: string,
			toolName: string,
			title: string,
			status: BlockStatus,
			bodyText: string,
			action: string | null = null,
		) => {
			const { inlineBody, blobId } = this.#chunkBodyIfOversized(turnSeq, bodyText);
			const block = projectToolToRenderBlock({
				blockId: `${entryId}:${segmentId}`,
				entryId,
				segmentId,
				contentEpoch: ++this.#epoch,
				toolName,
				action,
				title,
				status,
				summary: clipSummary(bodyText),
				bodyBlobId: blobId,
			});
			blocks.push(block);
			if (inlineBody !== null && inlineBody.length > 0) {
				blockBodies[block.block_id] = inlineBody;
			}
		};

		if (msg.role === "user") {
			const text = "content" in msg ? extractText(msg.content) : "";
			previewText = clipSummary(text);
			pushBlock("text-0", "user", "User", "done", text);
			return { previewText, blocks, blockBodies };
		}

		if (msg.role === "assistant") {
			const status: BlockStatus = msg.stopReason === "error" ? "error" : "done";
			msg.content.forEach((part, idx) => {
				if (part.type === "thinking") {
					pushBlock(`thinking-${idx}`, "thinking", "Thinking", status, part.thinking);
				} else if (part.type === "text") {
					if (!previewText) previewText = clipSummary(part.text);
					pushBlock(`text-${idx}`, "assistant", "Assistant", status, part.text);
				} else if (part.type === "toolCall") {
					this.toolNamesByCallId.set(part.id, part.name);
					const argsText = extractText(part.arguments);
					if (!previewText) previewText = clipSummary(`${part.name} ${argsText}`);
					const toolStatus: BlockStatus = msg.stopReason === "error" ? "error" : "streaming";
					pushBlock(`tool-${part.id}`, part.name, part.name, toolStatus, argsText, extractAction(part.arguments));
				}
			});
			if (blocks.length === 0) {
				const fallback = msg.errorMessage ?? (msg.stopReason === "aborted" ? "已中断" : "");
				previewText = clipSummary(fallback);
				pushBlock("text-0", "assistant", "Assistant", status, fallback);
			}
			return { previewText, blocks, blockBodies };
		}

		if (msg.role === "toolResult") {
			const outText = extractText(msg.content);
			previewText = clipSummary(outText);
			pushBlock(`tool-${msg.toolCallId}`, msg.toolName, msg.toolName, msg.isError ? "error" : "done", outText);
			return { previewText, blocks, blockBodies };
		}

		return { previewText, blocks, blockBodies };
	}

	#flushCommittedEntries(
		session: AgentSession,
		requestId: string,
		turn: ActiveTurnState | undefined,
		_fallbackUserText?: string,
	): void {
		const turnSeq = turn?.turnSeq ?? this.#turnSeq;
		const branch = session.sessionManager.getBranch();
		for (const entry of branch) {
			if (this.#emittedEntryIds.has(entry.id)) continue;
			this.#emittedEntryIds.add(entry.id);
			if (entry.type !== "message") continue;
			const msg = entry.message;
			if (msg.role !== "user" && msg.role !== "assistant" && msg.role !== "toolResult") continue;
			if (turn) {
				if (msg.role === "user") turn.userEntryId = entry.id;
				else if (msg.role === "assistant") {
					turn.assistantEntryId = entry.id;
					turn.entryId = entry.id;
				}
			}
			const { previewText, blocks, blockBodies } = this.#projectCommittedEntry(entry.id, msg, turnSeq);
			const parsedTs = Date.parse(entry.timestamp);
			const createdAtMs = Number.isFinite(parsedTs) ? parsedTs : Date.now();
			this.#emit({
				event: "entry_committed",
				sessionId: this.#sessionId,
				payload: {
					requestId,
					entryId: entry.id,
					parentId: entry.parentId ?? null,
					role: msg.role,
					previewText,
					blocks,
					blockBodies,
					createdAtMs,
				},
			});
		}
	}

	#handleEvent(session: AgentSession, event: AgentSessionEvent): void {
		const turn = this.activeTurn;
		const turnSeq = turn?.turnSeq ?? this.#turnSeq;
		const requestId = turn?.requestId ?? `turn-${turnSeq}`;

		switch (event.type) {
			case "message_start":
				if (turn && event.message.role === "user" && "content" in event.message) {
					turn.userText = extractText(event.message.content);
				}
				break;
			case "message_update": {
				const ev = event.assistantMessageEvent;
				if (ev.type === "text_start" || ev.type === "text_delta" || ev.type === "text_end") {
					const part = ev.partial.content[ev.contentIndex];
					const text = part && part.type === "text" ? part.text : ev.type === "text_end" ? ev.content : "";
					this.#emitLiveDelta(requestId, turnSeq, `text-${ev.contentIndex}`, "assistant", "Assistant", ev.type === "text_end" ? "done" : "streaming", clipSummary(text), text);
				} else if (ev.type === "thinking_start" || ev.type === "thinking_delta" || ev.type === "thinking_end") {
					const part = ev.partial.content[ev.contentIndex];
					const text = part && part.type === "thinking" ? part.thinking : ev.type === "thinking_end" ? ev.content : "";
					this.#emitLiveDelta(requestId, turnSeq, `thinking-${ev.contentIndex}`, "thinking", "Thinking", ev.type === "thinking_end" ? "done" : "streaming", clipSummary(text), text);
				} else if (ev.type === "toolcall_start" || ev.type === "toolcall_delta" || ev.type === "toolcall_end") {
					const part = ev.partial.content[ev.contentIndex];
					if (part && part.type === "toolCall" && part.id && part.name) {
						this.toolNamesByCallId.set(part.id, part.name);
						this.#emitLiveDelta(requestId, turnSeq, `tool-${part.id}`, part.name, part.name, "streaming", clipSummary(extractText(part.arguments)), null, extractAction(part.arguments));
					}
				}
				break;
			}
			case "message_end": {
				const role = event.message.role;
				if (role === "user" && turn && "content" in event.message) {
					turn.userText = extractText(event.message.content);
				} else if (role === "assistant") {
					if (turn) {
						turn.lastAssistant = event.message;
						if (event.message.stopReason === "aborted") turn.aborted = true;
					}
				}
				if (role === "user" || role === "assistant" || role === "toolResult") {
					this.#commitQueue = this.#commitQueue
						.then(async () => {
							await session.settleInFlightMessagePersistence();
							this.#flushCommittedEntries(session, requestId, turn);
						})
						.catch(() => {});
				}
				break;
			}
			case "tool_execution_start": {
				this.toolNamesByCallId.set(event.toolCallId, event.toolName);
				const argsText = extractText(event.args);
				this.#emitLiveDelta(requestId, turnSeq, `tool-${event.toolCallId}`, event.toolName, event.toolName, "streaming", clipSummary(event.intent ?? argsText), argsText || null, extractAction(event.args));
				break;
			}
			case "tool_execution_update": {
				const outText = extractText(event.partialResult);
				this.#emitLiveDelta(requestId, turnSeq, `tool-${event.toolCallId}`, event.toolName, event.toolName, "streaming", clipSummary(outText), outText || null, extractAction(event.args));
				break;
			}
			case "tool_execution_end": {
				const outText = extractText(event.result);
				this.#emitLiveDelta(requestId, turnSeq, `tool-${event.toolCallId}`, event.toolName, event.toolName, event.isError ? "error" : "done", clipSummary(outText), outText || null);
				break;
			}
			case "auto_retry_start":
				this.#emitLiveDelta(requestId, turnSeq, `retry-${event.attempt}`, "auto_retry", `Retry ${event.attempt}/${event.maxAttempts}`, "streaming", clipSummary(event.errorMessage), event.errorMessage);
				break;
			case "notice":
				this.#emitLiveDelta(requestId, turnSeq, `notice-${this.#epoch + 1}`, "notice", event.source ?? "Notice", event.level === "error" ? "error" : "done", clipSummary(event.message), event.message);
				break;
			case "agent_end": {
				const lastAsst = [...event.messages].reverse().find(m => m.role === "assistant") as AssistantMessage | undefined;
				if (turn && lastAsst) {
					turn.lastAssistant = lastAsst;
					if (lastAsst.stopReason === "aborted") turn.aborted = true;
				}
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
		if (entry.type !== "message") {
			return { entryId: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp };
		}
		const msg = entry.message;
		const role = msg.role;
		let textPreview = "";
		const blocks: RenderBlock[] = [];
		const mk = (seg: string, tool: string, title: string, text: string, status: BlockStatus = "done", action: string | null = null) =>
			projectToolToRenderBlock({ blockId: `${entry.id}:${seg}`, entryId: entry.id, segmentId: seg, contentEpoch: 1, toolName: tool, action, title, status, summary: clipSummary(text) });
		if (msg.role === "toolResult") {
			const outText = extractText(msg.content);
			textPreview = clipSummary(outText);
			blocks.push(mk(`tool-${msg.toolCallId}`, msg.toolName, msg.toolName, outText, msg.isError ? "error" : "done"));
		} else {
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
						blocks.push(mk(`tool-${part.id}`, part.name, part.name, extractText(part.arguments), "done", extractAction(part.arguments)));
					}
				});
			} else if ("command" in msg && typeof msg.command === "string") {
				textPreview = clipSummary(msg.command);
				blocks.push(mk("bash-0", "bash", "bash", msg.command));
			}
		}
		const asst = msg.role === "assistant" ? (msg as AssistantMessage) : undefined;
		return { entryId: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp, role, textPreview, blocks, stopReason: asst?.stopReason, errorMessage: asst?.errorMessage };
	});
	const capped = limit && limit > 0 ? mapped.slice(-limit) : mapped;
	return { sessionId: session.sessionId, sessionFile: session.sessionFile ?? null, entries: capped, totalEntries: mapped.length };
}
