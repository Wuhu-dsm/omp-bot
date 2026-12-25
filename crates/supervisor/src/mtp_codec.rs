use std::collections::HashMap;
use std::sync::Mutex;

use omp_protocol::{
    ApprovalScope, AuthStatus, BlobChunk, BlockStatus, MAX_BLOB_CHUNK_BYTES, OpenSessionSpec,
    RenderBlock, RenderBlockCategory, SessionSummary, SessionTemperature, UsageSnapshot, WorkerMode,
    reassemble_blob,
};
use serde_json::{Value, json};

use crate::worker_client::WorkerRuntimeConfig;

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

CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_activity ON sessions (last_activity_ms DESC);
CREATE INDEX IF NOT EXISTS idx_turns_session_seq ON turns (session_id, turn_seq DESC);
CREATE INDEX IF NOT EXISTS idx_turns_session_entry ON turns (session_id, entry_id);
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

#[derive(Default)]
pub struct BlobStore {
    pending: HashMap<String, Vec<Option<BlobChunk>>>,
    completed: HashMap<String, Vec<u8>>,
}

impl BlobStore {
    pub fn get(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.completed.get(blob_id).cloned()
    }

    pub fn ingest_chunk_json(&mut self, payload: &Value) -> Result<Option<String>, String> {
        let blob_id = payload["blob_id"].as_str().ok_or("missing blob_id")?.to_string();
        let chunk_index = payload["chunk_index"].as_u64().ok_or("missing chunk_index")? as u32;
        let total_chunks = payload["total_chunks"].as_u64().ok_or("missing total_chunks")? as u32;
        let total_bytes = payload["total_bytes"].as_u64().ok_or("missing total_bytes")?;
        let mime_type = payload["mime_type"].as_str().unwrap_or("application/octet-stream").to_string();
        let b64 = payload["data_base64"].as_str().ok_or("missing data_base64")?;
        if total_chunks == 0 || total_chunks > 4096 || chunk_index >= total_chunks {
            return Err(format!("invalid blob chunk metadata {chunk_index}/{total_chunks}"));
        }
        let data = decode_base64(b64)?;
        if data.len() > MAX_BLOB_CHUNK_BYTES {
            return Err(format!("blob chunk {} exceeds 512 KiB ({})", chunk_index, data.len()));
        }
        let chunk = BlobChunk {
            blob_id: blob_id.clone(),
            chunk_index,
            total_chunks,
            total_bytes,
            mime_type,
            data,
        };
        let slots = self
            .pending
            .entry(blob_id.clone())
            .or_insert_with(|| vec![None; total_chunks as usize]);
        if slots.len() != total_chunks as usize {
            self.pending.remove(&blob_id);
            return Err("blob total_chunks mismatch".into());
        }
        slots[chunk_index as usize] = Some(chunk);
        if slots.iter().all(Option::is_some) {
            let ready: Vec<BlobChunk> = self
                .pending
                .remove(&blob_id)
                .unwrap_or_default()
                .into_iter()
                .flatten()
                .collect();
            let bytes = reassemble_blob(&ready).map_err(|e| e.to_string())?;
            self.completed.insert(blob_id.clone(), bytes);
            return Ok(Some(blob_id));
        }
        Ok(None)
    }
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    if bytes.len() % 4 != 0 {
        return Err("invalid base64 length".into());
    }
    let val = |c: u8| -> Result<u8, String> {
        match c {
            b'A'..=b'Z' => Ok(c - b'A'),
            b'a'..=b'z' => Ok(c - b'a' + 26),
            b'0'..=b'9' => Ok(c - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(format!("invalid base64 byte {c}")),
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for (idx, quad) in bytes.chunks_exact(4).enumerate() {
        let is_last = (idx + 1) * 4 == bytes.len();
        let (a, b) = (val(quad[0])?, val(quad[1])?);
        let c_pad = quad[2] == b'=';
        let d_pad = quad[3] == b'=';
        if (c_pad && !d_pad) || ((c_pad || d_pad) && !is_last) {
            return Err("invalid base64 padding".into());
        }
        let c = if c_pad { 0 } else { val(quad[2])? };
        let d = if d_pad { 0 } else { val(quad[3])? };
        let triple = (u32::from(a) << 18) | (u32::from(b) << 12) | (u32::from(c) << 6) | u32::from(d);
        out.push((triple >> 16) as u8);
        if !c_pad {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if !d_pad {
            out.push((triple & 0xff) as u8);
        }
    }
    Ok(out)
}

#[derive(Debug)]
pub(crate) enum WorkerInbound {
    RpcCompleted { method: String, session_id: String, result: Result<Value, String> },
    TurnStarted { session_id: String, turn_seq: u32, entry_id: String, user_text: String },
    TurnUserEntry { session_id: String, turn_seq: u32, entry_id: String, user_text: String },
    BlockUpdated { session_id: String, turn_seq: u32, block: RenderBlock, body_text: Option<String> },
    TurnCompleted {
        session_id: String,
        turn_seq: u32,
        entry_id: Option<String>,
        aborted: bool,
        error: Option<String>,
        usage: Option<UsageSnapshot>,
    },
    ApprovalRequested {
        session_id: String,
        request_id: String,
        tool_call_id: String,
        tool_name: String,
        summary: String,
        shell_command: Option<String>,
        allows_session_grant: bool,
        requested_at_ms: u64,
    },
    Disconnected { reason: String },
    Error { session_id: String, message: String },
}

pub(crate) fn parse_auth_status(val: &Value) -> AuthStatus {
    AuthStatus {
        configured: val["configured"].as_bool().unwrap_or(false),
        provider: val.get("provider").and_then(Value::as_str).map(ToString::to_string),
        model_id: val.get("modelId").and_then(Value::as_str).map(ToString::to_string),
        reason: val.get("reason").and_then(Value::as_str).map(ToString::to_string),
    }
}

pub(crate) fn build_open_params(cfg: &WorkerRuntimeConfig, spec: &OpenSessionSpec, read_only: bool) -> Value {
    let mode = match spec.mode { WorkerMode::FullRepo => "full_repo", WorkerMode::BatchWorktree => "batch_worktree" };
    let mut p = json!({
        "sessionId": spec.session_id, "cwd": spec.cwd,
        "agentDir": cfg.agent_dir, "sessionDir": cfg.session_dir,
        "mode": mode, "readOnly": read_only,
    });
    if let Some(sf) = &spec.session_file { p["sessionFile"] = json!(sf); }
    if let Some(meta) = &spec.start_meta { p["startMeta"] = json!(meta); }
    if cfg.persistent_auth { p["authFile"] = json!(cfg.agent_dir.join("auth.db")); }
    p
}

pub(crate) fn approval_scope_str(scope: ApprovalScope) -> &'static str {
    match scope {
        ApprovalScope::AllowOnce => "once",
        ApprovalScope::AllowSession => "session",
        ApprovalScope::Deny => "deny",
    }
}

pub(crate) fn summary_from_spec(spec: &OpenSessionSpec, now_ms: i64) -> SessionSummary {
    SessionSummary {
        session_id: spec.session_id.clone(),
        root_id: spec.root_id.clone(),
        repo_root: spec.repo_root.clone(),
        cwd: spec.cwd.clone(),
        title: spec.title.clone(),
        temperature: SessionTemperature::Hot,
        worker_mode: spec.mode,
        turn_count: 0,
        last_activity_ms: now_ms,
        start_meta: spec.start_meta.clone(),
    }
}

pub(crate) fn spec_from_summary(s: &SessionSummary, session_file: Option<String>, read_only: bool) -> OpenSessionSpec {
    OpenSessionSpec {
        session_id: s.session_id.clone(),
        root_id: s.root_id.clone(),
        repo_root: s.repo_root.clone(),
        cwd: s.cwd.clone(),
        session_file,
        mode: s.worker_mode,
        title: s.title.clone(),
        read_only,
        start_meta: s.start_meta.clone(),
    }
}

pub(crate) fn parse_push_event(val: &Value, blobs: &Mutex<BlobStore>) -> Option<WorkerInbound> {
    let event = val.get("event")?.as_str()?;
    let session_id = val.get("sessionId").and_then(Value::as_str).unwrap_or("").to_string();
    let p = val.get("payload").unwrap_or(&Value::Null);
    match event {
        "turn_started" => Some(WorkerInbound::TurnStarted {
            session_id, turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
            entry_id: p["entryId"].as_str().unwrap_or("").into(), user_text: p["userText"].as_str().unwrap_or("").into(),
        }),
        "turn_user_entry" => Some(WorkerInbound::TurnUserEntry {
            session_id, turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
            entry_id: p["entryId"].as_str().unwrap_or("").into(), user_text: p["userText"].as_str().unwrap_or("").into(),
        }),
        "blob_chunk" => blobs.lock().ok().and_then(|mut s| s.ingest_chunk_json(p).err())
            .map(|message| WorkerInbound::Error { session_id, message }),
        "block_updated" => {
            let block = serde_json::from_value::<RenderBlock>(p["block"].clone()).ok()?;
            let body_text = p.get("bodyText").and_then(Value::as_str).map(ToString::to_string);
            if body_text.as_ref().is_some_and(|t| t.len() > MAX_BLOB_CHUNK_BYTES) {
                return Some(WorkerInbound::Error { session_id, message: "inline block body exceeds 512 KiB".into() });
            }
            Some(WorkerInbound::BlockUpdated { session_id, turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32, block, body_text })
        }
        "approval_requested" => Some(WorkerInbound::ApprovalRequested {
            session_id,
            request_id: p["requestId"].as_str().unwrap_or("").into(),
            tool_call_id: p["toolCallId"].as_str().unwrap_or("").into(),
            tool_name: p["toolName"].as_str().unwrap_or("tool").into(),
            summary: p["summary"].as_str().unwrap_or("").into(),
            shell_command: p.get("shellCommand").and_then(Value::as_str).map(ToString::to_string),
            allows_session_grant: p["allowsSessionGrant"].as_bool().unwrap_or(false),
            requested_at_ms: p["requestedAtMs"].as_u64().unwrap_or(0),
        }),
        "turn_completed" => {
            let u = &p["usage"];
            let usage = (!u.is_null()).then(|| UsageSnapshot {
                input_tokens: u["inputTokens"].as_u64().unwrap_or(0),
                output_tokens: u["outputTokens"].as_u64().unwrap_or(0),
                cache_read_tokens: u["cacheReadTokens"].as_u64().unwrap_or(0),
                cost_usd_micros: u["costUsdMicros"].as_u64().unwrap_or(0),
                context_percent_tenths: u["contextPercentTenths"].as_u64().unwrap_or(0) as u16,
                host_rss_bytes: u["hostRssBytes"].as_u64().unwrap_or(0),
            });
            Some(WorkerInbound::TurnCompleted {
                session_id, turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
                entry_id: p.get("entryId").and_then(Value::as_str).map(ToString::to_string),
                aborted: p["aborted"].as_bool().unwrap_or(false),
                error: p.get("error").and_then(Value::as_str).map(ToString::to_string), usage,
            })
        }
        _ => None,
    }
}
