use serde::{Deserialize, Serialize};

/// Stable 8-category RenderBlock taxonomy mapping all upstream omp tools & blocks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub enum RenderBlockCategory {
    MarkdownText,
    Thinking,
    FileRead,
    FileEdit,
    ShellExec,
    WebAndSearch,
    AgentAndPlan,
    MemoryAndMeta,
}

impl RenderBlockCategory {
    pub const ALL: [Self; 8] = [
        Self::MarkdownText,
        Self::Thinking,
        Self::FileRead,
        Self::FileEdit,
        Self::ShellExec,
        Self::WebAndSearch,
        Self::AgentAndPlan,
        Self::MemoryAndMeta,
    ];
}

/// Complete list of upstream `lsp` actions considered write/refactor actions.
const LSP_WRITE_ACTIONS: &[&str] = &[
    "rename",
    "code_action",
    "codeaction",
    "apply_edit",
    "applyedit",
    "format",
    "formatting",
    "refactor",
];

/// Deterministically classify any upstream tool name (and optional action) into one of the
/// 8 stable `RenderBlockCategory` variants.
pub fn classify_tool_category(tool_name: &str, action: Option<&str>) -> RenderBlockCategory {
    let normalized = tool_name.trim().to_ascii_lowercase();
    let normalized = match normalized.as_str() {
        "search" => "grep",
        other => other,
    };

    if normalized == "lsp" {
        if let Some(act) = action {
            let act_norm = act.trim().to_ascii_lowercase();
            if LSP_WRITE_ACTIONS.iter().any(|w| *w == act_norm) {
                return RenderBlockCategory::FileEdit;
            }
        }
        return RenderBlockCategory::FileRead;
    }

    match normalized {
        // 1. MarkdownText (prose/content blocks)
        "assistant" | "user" | "markdown" => RenderBlockCategory::MarkdownText,

        // 2. Thinking
        "think" | "thinking" => RenderBlockCategory::Thinking,

        // 3. FileRead
        "read" | "glob" | "grep" | "find" | "ast_grep" | "context_notes" => {
            RenderBlockCategory::FileRead
        }

        // 4. FileEdit
        "edit" | "write" | "ast_edit" | "checkpoint" | "rewind" => RenderBlockCategory::FileEdit,

        // 5. ShellExec (plus eval preludes)
        "bash" | "eval" | "debug" | "security_scan" | "browser" | "computer" | "archive"
        | "commit" | "dsm" | "ratchet" => RenderBlockCategory::ShellExec,

        // 6. WebAndSearch
        "web_search" | "github" | "gitlab" | "video_read" => RenderBlockCategory::WebAndSearch,

        // 7. AgentAndPlan
        "task" | "wait" | "todo" | "ask" | "goal" | "yield" | "resolve" | "reject" | "propose"
        | "new_context" | "vibe_spawn" | "vibe_send" | "vibe_wait" | "vibe_kill"
        | "vibe_list" => RenderBlockCategory::AgentAndPlan,

        // 8. MemoryAndMeta (and dynamic mcp__* / unknown extensions)
        "retain" | "recall" | "reflect" | "memory_edit" | "learn" | "manage_skill"
        | "report_tool_issue" | "image_gen" | "tts" => RenderBlockCategory::MemoryAndMeta,

        _ => RenderBlockCategory::MemoryAndMeta,
    }
}

/// Stable Plane A / UI render block projection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderBlock {
    pub block_id: String,
    pub entry_id: String,
    pub segment_id: String,
    pub content_epoch: u64,
    pub category: RenderBlockCategory,
    pub title: String,
    pub tool_name: Option<String>,
    pub status: BlockStatus,
    pub summary: String,
    pub body_blob_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockStatus {
    Streaming,
    Done,
    Error,
    AwaitingApproval,
}
