use omp_protocol::{BlockStatus, RenderBlockCategory, SessionTemperature, WorkerMode};

pub(crate) const SCHEMA_SQL: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16384;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    repo_root TEXT NOT NULL,
    cwd TEXT NOT NULL,
    title TEXT NOT NULL,
    temperature TEXT NOT NULL,
    worker_mode TEXT NOT NULL,
    turn_count INTEGER NOT NULL,
    last_activity_ms INTEGER NOT NULL,
    start_meta_json TEXT
);

CREATE TABLE IF NOT EXISTS turns (
    session_id TEXT NOT NULL,
    turn_seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    preview_text TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, turn_seq)
);

CREATE TABLE IF NOT EXISTS render_blocks (
    session_id TEXT NOT NULL,
    turn_seq INTEGER NOT NULL,
    block_idx INTEGER NOT NULL,
    block_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    content_epoch INTEGER NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    tool_name TEXT,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    body_blob_id TEXT,
    PRIMARY KEY (session_id, turn_seq, block_idx)
);

CREATE INDEX IF NOT EXISTS idx_sessions_activity ON sessions (last_activity_ms DESC);
CREATE INDEX IF NOT EXISTS idx_turns_session_seq ON turns (session_id, turn_seq DESC);
CREATE INDEX IF NOT EXISTS idx_blocks_session_seq ON render_blocks (session_id, turn_seq DESC, block_idx ASC);
"#;

pub(crate) fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * p).ceil() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

pub(crate) fn temp_to_str(t: SessionTemperature) -> &'static str {
    match t {
        SessionTemperature::Hot => "hot",
        SessionTemperature::Warm => "warm",
        SessionTemperature::ColdMtp => "cold_mtp",
    }
}

pub(crate) fn str_to_temp(s: &str) -> SessionTemperature {
    match s {
        "warm" => SessionTemperature::Warm,
        "cold_mtp" => SessionTemperature::ColdMtp,
        _ => SessionTemperature::Hot,
    }
}

pub(crate) fn mode_to_str(m: WorkerMode) -> &'static str {
    match m {
        WorkerMode::FullRepo => "full_repo",
        WorkerMode::BatchWorktree => "batch_worktree",
    }
}

pub(crate) fn str_to_mode(s: &str) -> WorkerMode {
    match s {
        "batch_worktree" => WorkerMode::BatchWorktree,
        _ => WorkerMode::FullRepo,
    }
}

pub(crate) fn status_to_str(s: BlockStatus) -> &'static str {
    match s {
        BlockStatus::Streaming => "streaming",
        BlockStatus::Done => "done",
        BlockStatus::Error => "error",
        BlockStatus::AwaitingApproval => "awaiting_approval",
    }
}

pub(crate) fn str_to_status(s: &str) -> BlockStatus {
    match s {
        "streaming" => BlockStatus::Streaming,
        "error" => BlockStatus::Error,
        "awaiting_approval" => BlockStatus::AwaitingApproval,
        _ => BlockStatus::Done,
    }
}

pub(crate) fn category_to_str(c: RenderBlockCategory) -> &'static str {
    match c {
        RenderBlockCategory::MarkdownText => "MarkdownText",
        RenderBlockCategory::Thinking => "Thinking",
        RenderBlockCategory::FileRead => "FileRead",
        RenderBlockCategory::FileEdit => "FileEdit",
        RenderBlockCategory::ShellExec => "ShellExec",
        RenderBlockCategory::WebAndSearch => "WebAndSearch",
        RenderBlockCategory::AgentAndPlan => "AgentAndPlan",
        RenderBlockCategory::MemoryAndMeta => "MemoryAndMeta",
    }
}

pub(crate) fn str_to_category(s: &str) -> RenderBlockCategory {
    match s {
        "MarkdownText" => RenderBlockCategory::MarkdownText,
        "Thinking" => RenderBlockCategory::Thinking,
        "FileRead" => RenderBlockCategory::FileRead,
        "FileEdit" => RenderBlockCategory::FileEdit,
        "ShellExec" => RenderBlockCategory::ShellExec,
        "WebAndSearch" => RenderBlockCategory::WebAndSearch,
        "AgentAndPlan" => RenderBlockCategory::AgentAndPlan,
        _ => RenderBlockCategory::MemoryAndMeta,
    }
}
