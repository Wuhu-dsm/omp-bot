use std::collections::HashMap;
use std::sync::Mutex;

use omp_protocol::{
    ApprovalScope, AuthStatus, BlockStatus, CommittedEntry, MAX_BLOB_CHUNK_BYTES,
    OpenSessionSpec, RenderBlock, RenderBlockCategory, SessionTemperature, UsageSnapshot,
    WorkerMode,
};
use serde_json::{Value, json};

use crate::worker_client::WorkerRuntimeConfig;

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

pub use crate::blob_store::BlobStore;

#[derive(Debug, Clone)]
pub(crate) struct FencedInbound {
    pub(crate) worker_id: String,
    pub(crate) incarnation: u64,
    pub(crate) seq: u64,
    pub(crate) payload: WorkerInbound,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub(crate) enum WorkerInbound {
    Aside {
        session_id: String,
        frame: Value,
    },
    RpcCompleted {
        request_id: Option<String>,
        method: String,
        session_id: String,
        result: Result<Value, String>,
    },
    TurnStarted {
        session_id: String,
        request_id: String,
        turn_seq: u32,
        entry_id: String,
        user_text: String,
    },
    LiveDelta {
        session_id: String,
        request_id: String,
        turn_seq: u32,
        block: RenderBlock,
        body_text: Option<String>,
        blob: Option<Vec<u8>>,
    },
    EntryCommitted {
        session_id: String,
        request_id: Option<String>,
        entry: CommittedEntry,
        block_bodies: HashMap<String, String>,
    },
    TurnCompleted {
        session_id: String,
        request_id: Option<String>,
        turn_seq: u32,
        entry_id: Option<String>,
        aborted: bool,
        error: Option<String>,
        usage: Option<UsageSnapshot>,
    },
    ApprovalCancelled {
        session_id: String,
        request_id: String,
        tool_call_id: String,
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
    Disconnected {
        reason: String,
    },
    Error {
        session_id: String,
        message: String,
    },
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
    let mode = match spec.mode {
        WorkerMode::FullRepo => "full_repo",
        WorkerMode::BatchWorktree => "batch_worktree",
    };
    let mut p = json!({
        "sessionId": spec.session_id,
        "cwd": spec.cwd,
        "agentDir": cfg.agent_dir,
        "sessionDir": cfg.session_dir,
        "mode": mode,
        "readOnly": read_only,
        "hasUI": true,
    });
    if let Some(sf) = &spec.session_file {
        p["sessionFile"] = json!(sf);
    }
    if let Some(meta) = &spec.start_meta {
        p["startMeta"] = json!(meta);
    }
    if cfg.persistent_auth {
        p["authFile"] = json!(cfg.agent_dir.join("auth.db"));
    }
    p
}

pub(crate) fn approval_scope_str(scope: ApprovalScope) -> &'static str {
    match scope {
        ApprovalScope::AllowOnce => "once",
        ApprovalScope::AllowSession => "session",
        ApprovalScope::Deny => "deny",
    }
}

pub(crate) fn parse_push_event(val: &Value, blobs: &Mutex<BlobStore>) -> Option<WorkerInbound> {
    let event = val.get("event")?.as_str()?;
    let session_id = val.get("sessionId").and_then(Value::as_str).unwrap_or("").to_string();
    let p = val.get("payload").unwrap_or(&Value::Null);
    match event {
        "aside" => Some(WorkerInbound::Aside { session_id, frame: p.clone() }),
        "turn_started" => {
            let request_id = p.get("requestId").or_else(|| p.get("clientTurnId")).and_then(Value::as_str).unwrap_or("").into();
            Some(WorkerInbound::TurnStarted {
                session_id,
                request_id,
                turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
                entry_id: p["entryId"].as_str().unwrap_or("").into(),
                user_text: p["userText"].as_str().unwrap_or("").into(),
            })
        }
        "blob_chunk" => blobs.lock().ok().and_then(|mut s| s.ingest_chunk_json(p).err())
            .map(|message| WorkerInbound::Error { session_id, message }),
        "live_delta" | "block_updated" => {
            let block = serde_json::from_value::<RenderBlock>(p["block"].clone()).ok()?;
            let body_text = p.get("bodyText").and_then(Value::as_str).map(ToString::to_string);
            if body_text.as_ref().is_some_and(|t| t.len() > MAX_BLOB_CHUNK_BYTES) {
                return Some(WorkerInbound::Error { session_id, message: "inline block body exceeds 512 KiB".into() });
            }
            let request_id = p.get("requestId").or_else(|| p.get("clientTurnId")).and_then(Value::as_str).unwrap_or("").into();
            let blob=if let Some(id)=&block.body_blob_id {
                let bytes=blobs.lock().ok()?.take(id);
                if bytes.is_none() || body_text.is_some(){
                    return Some(WorkerInbound::Error{session_id,message:"invalid live blob reference".into()})
                }
                bytes
            } else {
                None
            };
            Some(WorkerInbound::LiveDelta {
                session_id,
                request_id,
                turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
                block,
                body_text,
                blob,
            })
        }
        "entry_committed" => {
            let entry_id = p.get("entryId").and_then(Value::as_str)?.to_string();
            let role = p.get("role").and_then(Value::as_str).unwrap_or("assistant").to_string();
            let parent_id = p.get("parentId").and_then(Value::as_str).map(ToString::to_string);
            let preview_text = p.get("previewText").and_then(Value::as_str).unwrap_or("").to_string();
            let blocks: Vec<RenderBlock> = p.get("blocks").and_then(|b| serde_json::from_value(b.clone()).ok()).unwrap_or_default();
            let mut block_bodies = HashMap::new();
            if let Some(map) = p.get("blockBodies").and_then(Value::as_object) {
                for (k, v) in map {
                    if let Some(text) = v.as_str() {
                        if text.len() > MAX_BLOB_CHUNK_BYTES {
                            return Some(WorkerInbound::Error { session_id, message: "inline committed body exceeds 512 KiB".into() });
                        }
                        block_bodies.insert(k.clone(), text.to_string());
                    }
                }
            }
            // Committed data moves straight to the MTP writer, never into the
            // shared live projection. Each reference consumes exactly one blob.
            for block in &blocks {
                let Some(id) = &block.body_blob_id else { continue };
                let bytes = blobs.lock().ok()?.take(id);
                let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                    return Some(WorkerInbound::Error {
                        session_id,
                        message: "invalid committed blob reference".into(),
                    });
                };
                block_bodies.insert(block.block_id.clone(), text);
            }
            let seq = p.get("seq").and_then(Value::as_u64).unwrap_or(0);
            let created_at_ms = p.get("createdAtMs").and_then(Value::as_i64).unwrap_or(0);
            let request_id = p.get("requestId").and_then(Value::as_str).map(ToString::to_string);
            Some(WorkerInbound::EntryCommitted {
                session_id: session_id.clone(),
                request_id,
                entry: CommittedEntry { session_id, seq, entry_id, parent_id, role, preview_text, blocks, created_at_ms },
                block_bodies,
            })
        }
        "approval_cancelled" => Some(WorkerInbound::ApprovalCancelled {
            session_id,
            request_id: p["requestId"].as_str()?.into(),
            tool_call_id: p["toolCallId"].as_str()?.into(),
        }),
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
                cache_write_tokens: u["cacheWriteTokens"].as_u64().unwrap_or(0),
                output_rate_tenths: u["outputRateTenths"].as_u64().unwrap_or(0).min(u32::MAX as u64) as u32,
                cache_read_tokens: u["cacheReadTokens"].as_u64().unwrap_or(0),
                cost_usd_micros: u["costUsdMicros"].as_u64().unwrap_or(0),
                context_percent_tenths: u["contextPercentTenths"].as_u64().unwrap_or(0) as u16,
                host_rss_bytes: u["hostRssBytes"].as_u64().unwrap_or(0),
            });
            Some(WorkerInbound::TurnCompleted {
                session_id,
                request_id: p.get("requestId").or_else(|| p.get("clientTurnId")).and_then(Value::as_str).map(ToString::to_string),
                turn_seq: p["turnSeq"].as_u64().unwrap_or(0) as u32,
                entry_id: p.get("entryId").and_then(Value::as_str).map(ToString::to_string),
                aborted: p["aborted"].as_bool().unwrap_or(false),
                error: p.get("error").and_then(Value::as_str).map(ToString::to_string),
                usage,
            })
        }
        _ => None,
    }
}
