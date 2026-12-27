use std::collections::{HashSet, VecDeque};
use std::fs::OpenOptions;
use std::path::Path;

use omp_protocol::{
    LiveTailSnapshot, RenderBlock, SendPromptCmd, SessionActivityState, SessionStartMeta,
    SessionSummary, SessionTemperature, UsageSnapshot, WorkerMode,
};

use crate::approval::ApprovalStore;

pub const REQUEST_ID_LRU_CAP: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesiredState {
    Idle,
    Hot {
        root_id: String,
        repo_root: String,
        cwd: String,
        title: String,
        mode: WorkerMode,
        start_meta: Option<SessionStartMeta>,
    },
    Cold,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ObservedState {
    ColdMtp,
    Hydrating { worker_id: String, incarnation: u64 },
    Hot { worker_id: String, incarnation: u64 },
    Disconnected { reason: String },
}

impl ObservedState {
    pub fn worker_binding(&self) -> Option<(&str, u64)> {
        match self {
            Self::Hydrating { worker_id, incarnation } | Self::Hot { worker_id, incarnation } => {
                Some((worker_id.as_str(), *incarnation))
            }
            Self::ColdMtp | Self::Disconnected { .. } => None,
        }
    }

    pub fn is_hot(&self) -> bool {
        matches!(self, Self::Hot { .. })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionOp {
    Hydrate {
        root_id: String,
        repo_root: String,
        cwd: String,
        title: String,
        mode: WorkerMode,
        start_meta: Option<SessionStartMeta>,
    },
    SendPrompt(SendPromptCmd),
    EvictCold {
        force: bool,
        reason: String,
    },
    Remove,
}

#[derive(Debug, Default)]
pub struct SessionOpQueue {
    in_flight: Option<SessionOp>,
    queued: VecDeque<SessionOp>,
}

impl SessionOpQueue {
    pub fn push(&mut self, op: SessionOp) {
        self.queued.push_back(op);
    }

    pub fn push_front(&mut self, op: SessionOp) {
        self.queued.push_front(op);
    }

    pub fn has_hydrate_pending(&self) -> bool {
        matches!(self.in_flight, Some(SessionOp::Hydrate { .. }))
            || self.queued.iter().any(|op| matches!(op, SessionOp::Hydrate { .. }))
    }

    pub fn in_flight(&self) -> Option<&SessionOp> {
        self.in_flight.as_ref()
    }

    pub fn peek_next(&self) -> Option<&SessionOp> {
        self.queued.front()
    }

    pub fn start_next(&mut self) -> Option<SessionOp> {
        if self.in_flight.is_some() {
            return None;
        }
        let op = self.queued.pop_front()?;
        self.in_flight = Some(op.clone());
        Some(op)
    }

    pub fn complete_in_flight(&mut self) -> Option<SessionOp> {
        self.in_flight.take()
    }

    // The history LRU is bounded. A request still waiting for delivery must
    // stay unique even when a second window has submitted 64 newer turns.
    pub(super) fn contains_prompt(&self, id: &str) -> bool {
        self.in_flight.iter().chain(&self.queued).any(|op| {
            matches!(op, SessionOp::SendPrompt(p) if p.request_id.trim() == id.trim())
        })
    }

    pub fn has_pending_prompt(&self) -> bool {
        matches!(self.in_flight, Some(SessionOp::SendPrompt(_)))
            || self.queued.iter().any(|op| matches!(op, SessionOp::SendPrompt(_)))
    }

    pub fn cancel_queued_prompts(&mut self) -> usize {
        let before = self.queued.len();
        self.queued.retain(|op| !matches!(op, SessionOp::SendPrompt(_)));
        before - self.queued.len()
    }

    pub fn has_queued_or_inflight(&self) -> bool {
        self.in_flight.is_some() || !self.queued.is_empty()
    }

    pub fn clear_all(&mut self) -> Vec<SessionOp> {
        let mut drained = Vec::new();
        if let Some(cur) = self.in_flight.take() {
            drained.push(cur);
        }
        drained.extend(self.queued.drain(..));
        drained
    }
}

/// Bounded LRU deduplication set (`cap = 64`) for per-session `request_id` idempotency.
#[derive(Debug, Default)]
pub struct RequestIdLru {
    order: VecDeque<String>,
}

impl RequestIdLru {
    /// Returns `true` if `request_id` is new and recorded, or `false` if duplicate.
    pub fn check_and_record(&mut self, request_id: &str) -> bool {
        let id = request_id.trim();
        if id.is_empty() {
            return true;
        }
        if let Some(pos) = self.order.iter().position(|x| x == id) {
            self.order.remove(pos);
            self.order.push_back(id.to_string());
            return false;
        }
        if self.order.len() >= REQUEST_ID_LRU_CAP {
            self.order.pop_front();
        }
        self.order.push_back(id.to_string());
        true
    }

    pub fn contains(&self, request_id: &str) -> bool {
        self.order.iter().any(|x| x == request_id)
    }
}

/// Per-session state machine owned exclusively by `SupervisorActor`.
pub struct SessionActor {
    pub(crate) conversation: conversation::ConversationState,
    pub summary: SessionSummary,
    pub session_file: Option<String>,
    pub desired: DesiredState,
    pub observed: ObservedState,
    pub live_tail: Option<LiveTailSnapshot>,
    pub ops: SessionOpQueue,
    pub recent_request_ids: RequestIdLru,
    pub approvals: ApprovalStore,
    pub external_read_only: bool,
    pub needs_reconcile: bool,
    pub disconnect_reason: Option<String>,
    pub usage: UsageSnapshot,
    pub last_error: Option<String>,
    pub last_activity_ms: u64,
    pub removed: bool,
}

impl SessionActor {
    pub fn new(summary: SessionSummary, session_file: Option<String>, now_ms: u64) -> Self {
        let observed = match summary.temperature {
            SessionTemperature::Hot | SessionTemperature::Warm => ObservedState::ColdMtp,
            SessionTemperature::ColdMtp => ObservedState::ColdMtp,
        };
        Self {
            summary,
            session_file,
            desired: DesiredState::Idle,
            observed,
            live_tail: None,
            ops: SessionOpQueue::default(),
            conversation: Default::default(),
            recent_request_ids: RequestIdLru::default(),
            approvals: ApprovalStore::default(),
            external_read_only: false,
            needs_reconcile: false,
            disconnect_reason: None,
            usage: UsageSnapshot::default(),
            last_error: None,
            last_activity_ms: now_ms,
            removed: false,
        }
    }

    pub fn is_busy_for_eviction(&self) -> bool {
        self.conversation.busy()
            || !self.approvals.is_empty()
            || self.live_tail.is_some()
            || self.ops.has_queued_or_inflight()
            || matches!(self.observed, ObservedState::Hydrating { .. })
    }

    pub fn activity_state(&self) -> SessionActivityState {
        if !self.approvals.is_empty() {
            return SessionActivityState::AwaitingApproval {
                count: self.approvals.len() as u32,
            };
        }
        if (matches!(self.observed, ObservedState::Hydrating { .. }) || self.ops.has_hydrate_pending())
            && self.ops.has_pending_prompt()
        {
            return SessionActivityState::Hydrating;
        }
        if self.live_tail.is_some() || matches!(self.ops.in_flight(), Some(SessionOp::SendPrompt(_))) {
            return SessionActivityState::Streaming;
        }
        if let ObservedState::Disconnected { reason } = &self.observed {
            return SessionActivityState::Disconnected { reason: reason.clone() };
        }
        if let Some(err) = &self.last_error {
            return SessionActivityState::Error { message: err.clone() };
        }
        SessionActivityState::Idle
    }

    pub fn begin_live_turn(&mut self, request_id: &str, user_text: &str, now_ms: u64) {
        self.last_activity_ms = now_ms;
        self.conversation.view.turn_started_ms = now_ms;
        self.conversation.view.last_progress_ms = now_ms;
        self.last_error = None;
        self.live_tail = Some(LiveTailSnapshot {
            in_flight_request_id: (!request_id.is_empty()).then(|| request_id.to_string()),
            pending_user_text: (!user_text.is_empty()).then(|| user_text.to_string()),
            streaming_role: Some("assistant".into()),
            blocks: Vec::new(),
            block_bodies: Default::default(),
            abort_requested: false,
        });
    }

    pub fn apply_live_delta(&mut self, request_id: &str, block: RenderBlock, body_text: Option<String>, now_ms: u64) {
        self.last_activity_ms = now_ms;
        let tail = self.live_tail.get_or_insert_with(|| LiveTailSnapshot {
            in_flight_request_id: (!request_id.is_empty()).then(|| request_id.to_string()),
            pending_user_text: None,
            streaming_role: Some("assistant".into()),
            blocks: Vec::new(),
            block_bodies: Default::default(),
            abort_requested: false,
        });
        if tail.in_flight_request_id.is_none() && !request_id.is_empty() {
            tail.in_flight_request_id = Some(request_id.to_string());
        }
        tail.upsert_block(block, body_text);
        self.conversation.view.last_progress_ms = now_ms;
    }

    pub fn on_entry_committed(&mut self, role: &str, blocks: &[RenderBlock], created_at_ms: i64, now_ms: u64) {
        self.last_activity_ms = now_ms;
        self.summary.turn_count = self.summary.turn_count.saturating_add(1);
        self.conversation.view.last_progress_ms = now_ms;
        self.summary.last_activity_ms = self.summary.last_activity_ms.max(created_at_ms);
        if let Some(tail) = &mut self.live_tail {
            if role == "user" {
                tail.pending_user_text = None;
            } else if role == "assistant" {
                tail.blocks.clear();
                tail.block_bodies.clear();
            } else if role == "toolResult" {
                tail.blocks.retain(|tb| !blocks.iter().any(|cb| cb.segment_id == tb.segment_id));
            }
        }
    }

    pub fn finish_live_turn(&mut self, error: Option<String>, usage: Option<UsageSnapshot>, now_ms: u64) {
        self.last_activity_ms = now_ms;
        self.live_tail = None;
        if let Some(u) = usage {
            self.usage = u;
        }
        if let Some(err) = error.filter(|s| !s.trim().is_empty()) {
            self.last_error = Some(err);
        }
    }

    pub fn to_cached_state(&self) -> crate::read_view::CachedSessionState {
        crate::read_view::CachedSessionState {
            conversation: self.conversation_view(),
            summary: self.summary.clone(),
            is_hot: self.observed.is_hot(),
            activity: self.activity_state(),
            live_tail: self.live_tail.clone(),
            pending_approvals: self.approvals.views(),
            external_read_only: self.external_read_only,
            needs_reconcile: self.needs_reconcile,
            disconnect_reason: self.disconnect_reason.clone(),
            usage: self.usage.clone(),
            last_error: self.last_error.clone(),
        }
    }

    pub fn enqueue_prompt(&mut self, cmd: SendPromptCmd) -> bool {
        if self.external_read_only || self.needs_reconcile
            || cmd.request_id.trim().is_empty()
            || self.ops.contains_prompt(&cmd.request_id)
            || !self.recent_request_ids.check_and_record(&cmd.request_id)
        {
            return false;
        }
        self.ensure_hot(&cmd);
        // Submitting fresh work explicitly resumes follow-ups after an interrupted turn.
        self.conversation.failed = None;
        self.ops.push(SessionOp::SendPrompt(cmd));
        true
    }

    pub fn mark_hot(&mut self, worker_id: String, incarnation: u64, read_only: bool) {
        self.observed = ObservedState::Hot { worker_id, incarnation };
        self.summary.temperature = SessionTemperature::Hot;
        // ReopenForEdit leaves the lock in place throughout hydration.
        // Only a successful writable open releases it.
        self.external_read_only = read_only;
        if read_only {
            self.ops.cancel_queued_prompts();
        }
        if matches!(self.ops.in_flight(), Some(SessionOp::Hydrate { .. })) {
            self.ops.complete_in_flight();
        }
    }

    pub fn mark_cold(&mut self) {
        self.observed = ObservedState::ColdMtp;
        self.summary.temperature = SessionTemperature::ColdMtp;
        if matches!(self.ops.in_flight(), Some(SessionOp::EvictCold { .. })) {
            self.ops.complete_in_flight();
        }
    }

    pub fn mark_disconnected(&mut self, inc: u64, reason: &str) {
        let _ = self.approvals.fail_close_incarnation(inc);
        self.live_tail = None;
        self.conversation.disconnect();
        self.complete_prompt(true, true);
        self.ops.in_flight = None;
        self.ops.queued.retain(|op| matches!(op, SessionOp::SendPrompt(_)));
        self.needs_reconcile = true;
        self.disconnect_reason = Some(reason.to_string());
        self.observed = ObservedState::Disconnected { reason: reason.to_string() };
    }
}

mod conversation;

/// Detect cross-OS-process `.jsonl` lease/lock conflict without spawning Bun.
/// Called ONLY on `open_session`/hydration — never during read-only session switches.
pub fn probe_external_session_lease(session_file: Option<&str>, owned_worker_pids: &HashSet<u32>) -> bool {
    let Some(raw_path) = session_file.filter(|s| !s.trim().is_empty()) else {
        return false;
    };
    let path = Path::new(raw_path);
    let lock_str = format!("{raw_path}.lock");
    let lock_path = Path::new(&lock_str);
    if lock_path.is_file() {
        if let Ok(content) = std::fs::read_to_string(lock_path) {
            let pid = parse_lock_pid(&content);
            match pid {
                Some(p) if p == std::process::id() || owned_worker_pids.contains(&p) => {}
                Some(_) => return true,
                None if !content.trim().is_empty() => return true,
                None => {}
            }
        } else {
            return true;
        }
    }
    if path.is_file() {
        if let Err(err) = OpenOptions::new().append(true).open(path) {
            if matches!(err.raw_os_error(), Some(32 | 33))
                || err.kind() == std::io::ErrorKind::PermissionDenied
            {
                return true;
            }
        }
    }
    false
}

pub fn is_lease_lock_error_msg(msg: &str) -> bool {
    let low = msg.to_ascii_lowercase();
    low.contains("another writer holds")
        || low.contains("sessionlockerror")
        || low.contains("publish lease")
        || low.contains("session_locked")
        || low.contains("read-only")
        || low.contains("readonly")
}

fn parse_lock_pid(content: &str) -> Option<u32> {
    let trimmed = content.trim();
    if let Ok(pid) = trimmed.parse::<u32>() {
        return Some(pid);
    }
    serde_json::from_str::<serde_json::Value>(trimmed)
        .ok()
        .and_then(|v| v.get("pid").and_then(|p| p.as_u64()))
        .and_then(|p| u32::try_from(p).ok())
}
