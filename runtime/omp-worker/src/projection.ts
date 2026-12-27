import type { AgentSession, SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { projectToolToRenderBlock, type BlockStatus, type RenderBlock } from "@omp-bot/omp-compat";
import { ASIDE_TYPE } from "./aside";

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

export function extractText(value: unknown): string {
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
		if (parts.length > 0 || items.some(p => p?.type === "image")) return parts.join("\n");
	}
	if (value === undefined || value === null) return "";
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

export function extractAction(args: unknown): string | null {
	return args && typeof args === "object" && "action" in args && typeof args.action === "string" ? args.action : null;
}

export function clipSummary(text: string, maxLen = 160): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= maxLen ? single : `${single.slice(0, maxLen - 1)}…`;
}

interface StreamProjection {
	chunk: (text: string) => { inlineBody: string | null; blobId: string | null };
	nextEpoch: () => number;
	toolNames: Map<string, string>;
}

export function projectMessage(
	entryId: string,
	msg: Extract<SessionEntry, { type: "message" }>["message"],
	stream?: StreamProjection,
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
		const { inlineBody, blobId } = stream?.chunk(bodyText) ?? { inlineBody: null, blobId: null };
		const block = projectToolToRenderBlock({
			blockId: `${entryId}:${segmentId}`,
			entryId,
			segmentId,
			contentEpoch: stream?.nextEpoch() ?? 1,
			toolName,
			action,
			title,
			status,
			summary: segmentId.startsWith("image-") ? "图片" : clipSummary(bodyText),
			bodyBlobId: blobId,
		});
		blocks.push(block);
		if (inlineBody !== null && inlineBody.length > 0) {
			blockBodies[block.block_id] = inlineBody;
		}
	};

	const image = (part: unknown, index: number) => {
		if (!part || typeof part !== "object" || !("type" in part) || part.type !== "image") return;
		if (!("mimeType" in part) || !("data" in part) || typeof part.data !== "string" || !part.data) return;
		if (typeof part.mimeType !== "string" || !part.mimeType.startsWith("image/")) return;
		pushBlock(
			"image-" + index,
			"assistant",
			"图片",
			"done",
			stream ? "data:" + part.mimeType + ";base64," + part.data : "",
		);
	};
	if (msg.role === "fileMention") {
		// OMP resolved the paths and read the contents. Only disclose file names
		// and read status to the transcript, never a second copy of the file.
		msg.files.forEach((file, i) => {
			const summary =
				file.skippedReason === "tooLarge"
					? "已跳过 · 文件过大"
					: file.skippedReason
						? "已跳过 · 不支持的格式"
						: file.image
							? "已读取 · 图片"
							: file.lineCount == null
								? "已读取"
								: "已读取 · " + file.lineCount + " 行";
			if (!previewText) previewText = clipSummary(file.path + " · " + summary);
			pushBlock("mention-" + i, "read", file.path, "done", summary);
			image(file.image, i);
		});
		return { previewText, blocks, blockBodies };
	}
	if (msg.role === "user") {
		const text = "content" in msg ? extractText(msg.content) : "";
		previewText = clipSummary(text);
		pushBlock("text-0", "user", "User", "done", text);
		if (Array.isArray(msg.content)) msg.content.forEach(image);
		if (!previewText && blocks.length > 1) previewText = "图片";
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
				stream?.toolNames.set(part.id, part.name);
				const argsText = extractText(part.arguments);
				if (!previewText) previewText = clipSummary(`${part.name} ${argsText}`);
				const toolStatus: BlockStatus = msg.stopReason === "error" ? "error" : stream ? "streaming" : "done";
				pushBlock(`tool-${part.id}`, part.name, part.name, toolStatus, argsText, extractAction(part.arguments));
			} else image(part, idx);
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
		if (Array.isArray(msg.content)) msg.content.forEach(image);
		if (!previewText && blocks.length > 1) previewText = "图片";
		return { previewText, blocks, blockBodies };
	}

	if ("command" in msg && typeof msg.command === "string") {
		previewText = clipSummary(msg.command);
		pushBlock("bash-0", "bash", "bash", "done", msg.command);
	}
	return { previewText, blocks, blockBodies };
}

export function readSessionHistory(
	session: AgentSession,
	limit?: number,
): {
	sessionId: string;
	sessionFile: string | null;
	entries: HistoryEntryRecord[];
	totalEntries: number;
} {
	const branch: SessionEntry[] = session.sessionManager.getBranch();
	const entries: HistoryEntryRecord[] = (limit && limit > 0 ? branch.slice(-limit) : branch).map(entry => {
		const base = { entryId: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp };
		const msg =
			entry.type === "message"
				? entry.message
				: entry.type === "custom_message" && entry.customType === ASIDE_TYPE
					? { role: "user" as const, content: extractText(entry.content), timestamp: Date.parse(entry.timestamp) }
					: undefined;
		if (!msg) return base;
		const { previewText: textPreview, blocks } = projectMessage(entry.id, msg);
		const asst = msg.role === "assistant" ? msg : undefined;
		return { ...base, role: msg.role, textPreview, blocks, stopReason: asst?.stopReason, errorMessage: asst?.errorMessage };
	});
	return { sessionId: session.sessionId, sessionFile: session.sessionFile ?? null, entries, totalEntries: branch.length };
}
