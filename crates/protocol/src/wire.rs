use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::{BlobChunk, RenderBlock, SwitchGate, UsageSnapshot};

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

/// Host-assigned monotonic worker fencing metadata attached by the supervisor stdout reader.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct WorkerFence {
    pub worker_id: String,
    pub worker_incarnation: u64,
    pub seq: u64,
}

impl WorkerFence {
    pub fn new(worker_id: impl Into<String>, worker_incarnation: u64, seq: u64) -> Self {
        Self {
            worker_id: worker_id.into(),
            worker_incarnation,
            seq,
        }
    }

    pub fn matches(&self, worker_id: &str, worker_incarnation: u64) -> bool {
        self.worker_id == worker_id && self.worker_incarnation == worker_incarnation
    }
}

/// Host-fenced inbound/wire envelope ensuring stale events from retired worker incarnations are dropped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FencedEnvelope<T> {
    pub worker_id: String,
    pub worker_incarnation: u64,
    pub seq: u64,
    pub payload: T,
}

impl<T> FencedEnvelope<T> {
    pub fn new(
        worker_id: impl Into<String>,
        worker_incarnation: u64,
        seq: u64,
        payload: T,
    ) -> Self {
        Self {
            worker_id: worker_id.into(),
            worker_incarnation,
            seq,
            payload,
        }
    }

    pub fn fence(&self) -> WorkerFence {
        WorkerFence::new(&self.worker_id, self.worker_incarnation, self.seq)
    }

    pub fn matches_incarnation(&self, worker_id: &str, worker_incarnation: u64) -> bool {
        self.worker_id == worker_id && self.worker_incarnation == worker_incarnation
    }
}

/// Read Plane activity state for sidebar badges and session snapshots.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum SessionActivityState {
    #[default]
    Idle,
    Hydrating,
    Streaming,
    AwaitingApproval {
        count: u32,
    },
    Disconnected {
        reason: String,
    },
    Error {
        message: String,
    },
}

impl SessionActivityState {
    pub fn is_busy(&self) -> bool {
        matches!(
            self,
            Self::Hydrating | Self::Streaming | Self::AwaitingApproval { .. }
        )
    }
}

/// Read Plane sidebar item combining persisted summary with live activity state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionListItem {
    pub summary: SessionSummary,
    pub activity: SessionActivityState,
    pub is_hot: bool,
}

/// Committed entry persisted atomically at `message_end` with deterministic `(entry_id, parent_id)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommittedEntry {
    pub session_id: String,
    pub seq: u64,
    pub entry_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub role: String,
    pub preview_text: String,
    pub blocks: Vec<RenderBlock>,
    pub created_at_ms: i64,
}

/// In-memory transient streaming tail (never persisted as placeholder `asst-N` rows in SQLite).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiveTailSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_flight_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_user_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub streaming_role: Option<String>,
    #[serde(default)]
    pub blocks: Vec<RenderBlock>,
    #[serde(default)]
    pub block_bodies: HashMap<String, String>,
    #[serde(default)]
    pub abort_requested: bool,
}

impl LiveTailSnapshot {
    /// Insert or update a live streaming block, rejecting stale lower `content_epoch` updates.
    pub fn upsert_block(&mut self, block: RenderBlock, body_text: Option<String>) -> bool {
        if let Some(existing) = self.blocks.iter_mut().find(|b| {
            (b.entry_id == block.entry_id && b.segment_id == block.segment_id)
                || b.block_id == block.block_id
        }) {
            if block.content_epoch < existing.content_epoch {
                return false;
            }
            let block_id = block.block_id.clone();
            // A growing block can cross the inline limit between two deltas.
            // Do not let the previous inline prefix hide the newer blob.
            if existing.block_id != block_id || block.body_blob_id.is_some() {
                self.block_bodies.remove(&existing.block_id);
            }
            *existing = block;
            if let Some(body) = body_text {
                self.block_bodies.insert(block_id, body);
            }
            return true;
        }
        let block_id = block.block_id.clone();
        self.blocks.push(block);
        if let Some(body) = body_text {
            self.block_bodies.insert(block_id, body);
        }
        true
    }
}

/// Session-owned pending approval projected onto the Read Plane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingApprovalView {
    pub session_id: String,
    pub worker_incarnation: u64,
    pub request_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub compact_summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shell_command: Option<String>,
    #[serde(default)]
    pub allows_session_grant: bool,
    pub requested_at_ms: u64,
}

/// Complete Read Plane view snapshot returned without SQLite writes or worker spawns.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionViewSnapshot {
    #[serde(default)]
    pub conversation: crate::ConversationView,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<SessionSummary>,
    #[serde(default)]
    pub committed_entries: Vec<CommittedEntry>,
    #[serde(default)]
    pub block_bodies: HashMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_tail: Option<LiveTailSnapshot>,
    #[serde(default)]
    pub pending_approvals: Vec<PendingApprovalView>,
    #[serde(default)]
    pub activity: SessionActivityState,
    #[serde(default)]
    pub external_read_only: bool,
    #[serde(default)]
    pub needs_reconcile: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disconnect_reason: Option<String>,
    #[serde(default)]
    pub usage: UsageSnapshot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{BlockStatus, RenderBlockCategory};

    #[test]
    fn read_plane_dtos_and_fenced_envelope_roundtrip() {
        let summary = SessionSummary {
            session_id: "s-1".into(),
            root_id: "r-1".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title: "Demo".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 2,
            last_activity_ms: 1_700_000_000_123,
            start_meta: Some(SessionStartMeta {
                source: Some("feishu".into()),
                channel_id: Some("ch-1".into()),
                thread_id: Some("th-1".into()),
                requester: Some("u-1".into()),
                policy_profile: Some("strict".into()),
            }),
        };
        let list_item = SessionListItem {
            summary: summary.clone(),
            activity: SessionActivityState::AwaitingApproval { count: 1 },
            is_hot: true,
        };
        assert!(list_item.activity.is_busy());
        assert_eq!(serde_json::from_str::<SessionListItem>(&serde_json::to_string(&list_item).unwrap()).unwrap(), list_item);

        let block = RenderBlock {
            block_id: "blk-1".into(),
            entry_id: "ent-2".into(),
            segment_id: "seg-0".into(),
            content_epoch: 3,
            category: RenderBlockCategory::ShellExec,
            title: "bash".into(),
            tool_name: Some("bash".into()),
            status: BlockStatus::Done,
            summary: "cargo test".into(),
            body_blob_id: Some("blob-9".into()),
        };
        let committed = CommittedEntry {
            session_id: "s-1".into(),
            seq: 2,
            entry_id: "ent-2".into(),
            parent_id: Some("ent-1".into()),
            role: "assistant".into(),
            preview_text: "Running tests".into(),
            blocks: vec![block.clone()],
            created_at_ms: 1_700_000_000_500,
        };
        let mut live_tail = LiveTailSnapshot {
            in_flight_request_id: Some("req-turn-3".into()),
            pending_user_text: Some("next".into()),
            streaming_role: Some("assistant".into()),
            ..Default::default()
        };
        assert!(live_tail.upsert_block(block.clone(), Some("body".into())));
        let mut stale = block;
        stale.content_epoch = 2;
        assert!(!live_tail.upsert_block(stale, Some("stale".into())));
        assert_eq!(live_tail.block_bodies.get("blk-1").map(String::as_str), Some("body"));

        let pending = PendingApprovalView {
            session_id: "s-1".into(),
            worker_incarnation: 7,
            request_id: "apr-1".into(),
            tool_call_id: "call-1".into(),
            tool_name: "bash".into(),
            compact_summary: "Run git status".into(),
            shell_command: Some("git status".into()),
            allows_session_grant: true,
            requested_at_ms: 1_700_000_000_600,
        };
        let snapshot = SessionViewSnapshot {
            summary: Some(summary),
            committed_entries: vec![committed],
            block_bodies: HashMap::from([("blk-1".into(), "ok".into())]),
            live_tail: Some(live_tail),
            pending_approvals: vec![pending],
            activity: SessionActivityState::AwaitingApproval { count: 1 },
            usage: UsageSnapshot { input_tokens: 100, output_tokens: 50, cache_read_tokens: 25, cache_write_tokens: 10, output_rate_tenths: 360, cost_usd_micros: 12, context_percent_tenths: 45, host_rss_bytes: 128 * 1024 * 1024 },
            ..Default::default()
        };
        assert_eq!(serde_json::from_str::<SessionViewSnapshot>(&serde_json::to_string(&snapshot).unwrap()).unwrap(), snapshot);

        let env = FencedEnvelope::new("worker-1", 7, 42, PlaneAMessage::SwitchWindow { gate: SwitchGate::new("win-1", "r-1", 1, 0) });
        assert!(env.matches_incarnation("worker-1", 7));
        assert!(!env.matches_incarnation("worker-1", 6));
        assert_eq!(env.fence(), WorkerFence::new("worker-1", 7, 42));
        assert_eq!(serde_json::from_str::<FencedEnvelope<PlaneAMessage>>(&serde_json::to_string(&env).unwrap()).unwrap(), env);
    }
}
