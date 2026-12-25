use serde::{Deserialize, Serialize};

use crate::{BlobChunk, RenderBlock, SwitchGate};

/// Zero-cost Bot seam: optional session-start metadata (omitted/null for local desktop sessions).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionStartMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requester: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy_profile: Option<String>,
}

impl SessionStartMeta {
    pub fn is_local_desktop(&self) -> bool {
        self.source.is_none()
            && self.channel_id.is_none()
            && self.thread_id.is_none()
            && self.requester.is_none()
            && self.policy_profile.is_none()
    }
}

/// Worker hosting mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkerMode {
    /// Dedicated worker process per active repo / exclusive session needing process globals.
    FullRepo,
    /// Shared worker hosting multiple `spawns: ""` worktree sessions safely in 1 process.
    BatchWorktree,
}

/// Session memory lifecycle tier.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionTemperature {
    Hot,
    Warm,
    ColdMtp,
}

/// Plane A fast UI read projection for a single session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionSummary {
    pub session_id: String,
    pub root_id: String,
    pub repo_root: String,
    pub cwd: String,
    pub title: String,
    pub temperature: SessionTemperature,
    pub worker_mode: WorkerMode,
    pub turn_count: u32,
    pub last_activity_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_meta: Option<SessionStartMeta>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnProjection {
    pub session_id: String,
    pub turn_seq: u32,
    pub role: String,
    pub entry_id: String,
    pub preview_text: String,
    pub blocks: Vec<RenderBlock>,
    pub updated_at_ms: i64,
}

impl TurnProjection {
    /// Insert or update a `RenderBlock` by `(entry_id, segment_id)` or `block_id`,
    /// rejecting stale updates with a lower `content_epoch`.
    pub fn upsert_block(&mut self, block: RenderBlock) -> bool {
        if let Some(existing) = self.blocks.iter_mut().find(|b| {
            (b.entry_id == block.entry_id && b.segment_id == block.segment_id)
                || b.block_id == block.block_id
        }) {
            if block.content_epoch < existing.content_epoch {
                return false;
            }
            *existing = block;
            return true;
        }
        self.blocks.push(block);
        true
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalScope {
    Deny,
    AllowOnce,
    AllowSession,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalRequest {
    pub gate: SwitchGate,
    pub request_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub summary: String,
    pub requested_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalDecision {
    pub gate: SwitchGate,
    pub request_id: String,
    pub approved: bool,
    pub scope: ApprovalScope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl ApprovalDecision {
    pub fn deny(
        gate: SwitchGate,
        request_id: impl Into<String>,
        reason: Option<String>,
    ) -> Self {
        Self {
            gate,
            request_id: request_id.into(),
            approved: false,
            scope: ApprovalScope::Deny,
            reason,
        }
    }
}

/// Plane A control/UI fast-path messages (never carries multi-megabyte raw blobs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PlaneAMessage {
    SwitchWindow {
        gate: SwitchGate,
    },
    SessionList {
        gate: SwitchGate,
        sessions: Vec<SessionSummary>,
    },
    SessionTail {
        gate: SwitchGate,
        session: SessionSummary,
        tail_turns: Vec<TurnProjection>,
    },
    BlockDelta {
        gate: SwitchGate,
        session_id: String,
        turn_seq: u32,
        block: RenderBlock,
    },
    ApprovalPrompt {
        request: ApprovalRequest,
    },
    ApprovalResolve {
        decision: ApprovalDecision,
    },
}

impl PlaneAMessage {
    pub fn gate(&self) -> &SwitchGate {
        match self {
            Self::SwitchWindow { gate }
            | Self::SessionList { gate, .. }
            | Self::SessionTail { gate, .. }
            | Self::BlockDelta { gate, .. } => gate,
            Self::ApprovalPrompt { request } => &request.gate,
            Self::ApprovalResolve { decision } => &decision.gate,
        }
    }
}

/// Plane B async heavy/bulk transfer messages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PlaneBMessage {
    BlobChunk(BlobChunk),
    RehydrateRequest {
        session_id: String,
        target_temperature: SessionTemperature,
    },
    TranscriptSyncComplete {
        session_id: String,
        turn_count: u32,
    },
}
