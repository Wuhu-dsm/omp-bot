export type RenderBlockCategory =
	| "MarkdownText"
	| "Thinking"
	| "FileRead"
	| "FileEdit"
	| "ShellExec"
	| "WebAndSearch"
	| "AgentAndPlan"
	| "MemoryAndMeta";

export type BlockStatus = "streaming" | "done" | "error" | "awaiting_approval";

export interface RenderBlock {
	block_id: string;
	entry_id: string;
	segment_id: string;
	content_epoch: number;
	category: RenderBlockCategory;
	title: string;
	tool_name: string | null;
	status: BlockStatus;
	summary: string;
	body_blob_id: string | null;
}

const LSP_WRITE_ACTIONS = new Set([
	"rename",
	"code_action",
	"codeaction",
	"apply_edit",
	"applyedit",
	"format",
	"formatting",
	"refactor",
]);

export function classifyToolCategory(toolName: string, action?: string | null): RenderBlockCategory {
	const raw = toolName.trim().toLowerCase();
	const normalized = raw === "search" ? "grep" : raw;

	if (normalized === "lsp") {
		if (action && LSP_WRITE_ACTIONS.has(action.trim().toLowerCase())) {
			return "FileEdit";
		}
		return "FileRead";
	}

	switch (normalized) {
		case "assistant":
		case "user":
		case "markdown":
			return "MarkdownText";
		case "think":
		case "thinking":
			return "Thinking";
		case "read":
		case "glob":
		case "grep":
		case "find":
		case "ast_grep":
		case "context_notes":
			return "FileRead";
		case "edit":
		case "write":
		case "ast_edit":
		case "checkpoint":
		case "rewind":
			return "FileEdit";
		case "bash":
		case "eval":
		case "debug":
		case "security_scan":
		case "browser":
		case "computer":
		case "archive":
		case "commit":
		case "dsm":
		case "ratchet":
			return "ShellExec";
		case "web_search":
		case "github":
		case "gitlab":
		case "video_read":
			return "WebAndSearch";
		case "task":
		case "wait":
		case "todo":
		case "ask":
		case "goal":
		case "yield":
		case "resolve":
		case "reject":
		case "propose":
		case "new_context":
		case "vibe_spawn":
		case "vibe_send":
		case "vibe_wait":
		case "vibe_kill":
		case "vibe_list":
			return "AgentAndPlan";
		case "retain":
		case "recall":
		case "reflect":
		case "memory_edit":
		case "learn":
		case "manage_skill":
		case "report_tool_issue":
		case "image_gen":
		case "tts":
		default:
			return "MemoryAndMeta";
	}
}

export function projectToolToRenderBlock(input: {
	blockId: string;
	entryId: string;
	segmentId: string;
	contentEpoch: number;
	toolName: string;
	action?: string | null;
	title?: string;
	status: BlockStatus;
	summary: string;
	bodyBlobId?: string | null;
}): RenderBlock {
	return {
		block_id: input.blockId,
		entry_id: input.entryId,
		segment_id: input.segmentId,
		content_epoch: input.contentEpoch,
		category: classifyToolCategory(input.toolName, input.action),
		title: input.title ?? input.toolName,
		tool_name: input.toolName,
		status: input.status,
		summary: input.summary,
		body_blob_id: input.bodyBlobId ?? null,
	};
}
