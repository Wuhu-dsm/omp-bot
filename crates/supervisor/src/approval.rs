use std::collections::HashMap;
use omp_protocol::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, PendingApprovalView, ResolveApprovalCmd,
    SwitchGate,
};
use thiserror::Error;

/// Minimum duration (in milliseconds) an approval card must remain visible before user
/// acceptance is honored, preventing accidental click-through during UI transitions.
pub const APPROVAL_VISIBLE_GUARD_MS: u64 = SwitchGate::APPROVAL_GUARD_MS;

/// Window-local, deliberately neither serializable nor cloneable. Replacing the
/// displayed card discards this clock without ever contacting the session actor.
#[derive(Debug)]
pub struct ApprovalPresentation {
    gate: SwitchGate,
    session_id: String,
    worker_incarnation: u64,
    allows_session_grant: bool,
    started: std::time::Instant,
    arbiter: std::cell::RefCell<ArbiterRouter>,
}

impl ApprovalPresentation {
    pub fn new(gate: SwitchGate, view: &PendingApprovalView) -> Self {
        let mut arbiter = ArbiterRouter::new();
        arbiter.submit_request(ApprovalRequest {
            gate: gate.clone(),
            request_id: view.request_id.clone(),
            tool_call_id: view.tool_call_id.clone(),
            tool_name: view.tool_name.clone(),
            summary: view.compact_summary.clone(),
            requested_at_ms: view.requested_at_ms,
        }, 0);
        Self {
            gate, session_id: view.session_id.clone(), worker_incarnation: view.worker_incarnation,
            allows_session_grant: view.allows_session_grant,
            started: std::time::Instant::now(), arbiter: std::cell::RefCell::new(arbiter),
        }
    }

    pub(crate) fn validate(&self, cmd: &ResolveApprovalCmd) -> Result<(), ApprovalError> {
        let request_id = &cmd.request_id;
        if cmd.approved != (cmd.scope != ApprovalScope::Deny)
            || cmd.scope == ApprovalScope::AllowSession && !self.allows_session_grant
        {
            return Err(ApprovalError::InvalidScope(request_id.clone()));
        }
        let mut arbiter = self.arbiter.borrow_mut();
        if !self.gate.accepts(&cmd.gate) || self.session_id != cmd.session_id
            || self.worker_incarnation != cmd.worker_incarnation
            || !arbiter.get_pending(request_id).is_some_and(|r| r.tool_call_id == cmd.tool_call_id)
        {
            return Err(ApprovalError::StaleGate { request_id: request_id.clone() });
        }
        // Wall-clock changes or a future client timestamp cannot shorten the guard.
        let elapsed = self.started.elapsed().as_millis() as u64;
        let visible = elapsed.min(cmd.decided_at_ms.saturating_sub(cmd.shown_at_ms));
        arbiter.resolve(&self.gate, ApprovalDecision {
            gate: cmd.gate.clone(), request_id: request_id.clone(), approved: cmd.approved,
            scope: cmd.scope, reason: None,
        }, visible)?;
        Ok(())
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ApprovalError {
    #[error("unknown approval request: {0}")]
    UnknownRequest(String),
    #[error("stale SwitchGate for approval request {request_id}")]
    StaleGate { request_id: String },
    #[error("stale worker incarnation for approval request {request_id}")]
    StaleIncarnation { request_id: String },
    #[error("tool_call_id mismatch for approval request {request_id}")]
    ToolCallMismatch { request_id: String },
    #[error("approval is not the visible request: {0}")]
    NotVisible(String),
    #[error("scope not offered for approval: {0}")]
    InvalidScope(String),
    #[error("visible guard active for {request_id}: {remaining_ms} ms remaining")]
    VisibleGuardActive {
        request_id: String,
        remaining_ms: u64,
    },
}

/// Zero-cost Bot seam: both the local Rune UI and future Bot adapters implement `ApprovalArbiter`.
pub trait ApprovalArbiter: Send + Sync {
    fn submit_request(&mut self, request: ApprovalRequest, shown_at_ms: u64);
    fn resolve(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError>;
    fn fail_close_for_gate(&mut self, gate: &SwitchGate, reason: &str) -> Vec<ApprovalDecision>;
    fn fail_close_window_gate(&mut self, gate: &SwitchGate, reason: &str) -> Vec<ApprovalDecision>;
    fn pending_count(&self) -> usize;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionPendingApproval {
    pub session_id: String,
    pub worker_incarnation: u64,
    pub request_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub compact_summary: String,
    pub shell_command: Option<String>,
    pub allows_session_grant: bool,
    pub requested_at_ms: u64,
    pub window_shown_at_ms: HashMap<String, u64>,
}

impl SessionPendingApproval {
    pub fn to_view(&self) -> PendingApprovalView {
        PendingApprovalView {
            session_id: self.session_id.clone(),
            worker_incarnation: self.worker_incarnation,
            request_id: self.request_id.clone(),
            tool_call_id: self.tool_call_id.clone(),
            tool_name: self.tool_name.clone(),
            compact_summary: self.compact_summary.clone(),
            shell_command: self.shell_command.clone(),
            allows_session_grant: self.allows_session_grant,
            requested_at_ms: self.requested_at_ms,
        }
    }
}

/// Session-owned pending approval store on `SessionActor`.
/// Pending approvals survive session/window switches and fail-close only on
/// disconnect, crash, session close, or timeout.
#[derive(Debug, Default)]
pub struct ApprovalStore {
    pending: HashMap<String, SessionPendingApproval>,
    order: Vec<String>,
}

impl ApprovalStore {
    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }

    pub fn len(&self) -> usize {
        self.pending.len()
    }

    pub fn insert(&mut self, item: SessionPendingApproval) {
        let rid = item.request_id.clone();
        if !self.pending.contains_key(&rid) {
            self.order.push(rid.clone());
        }
        self.pending.insert(rid, item);
    }

    /// Record or reset the visible `shown_at_ms` timestamp for `window_id` on switch-back.
    pub fn note_window_shown(&mut self, window_id: &str, now_ms: u64) {
        for item in self.pending.values_mut() {
            item.window_shown_at_ms.insert(window_id.to_string(), now_ms);
        }
    }

    pub fn views(&self) -> Vec<PendingApprovalView> {
        self.order
            .iter()
            .filter_map(|id| self.pending.get(id))
            .map(SessionPendingApproval::to_view)
            .collect()
    }

    pub fn contains(&self, request_id: &str) -> bool {
        self.pending.contains_key(request_id)
    }

    /// Validate `(session_id, worker_incarnation, request_id, tool_call_id)` + focused `SwitchGate`
    /// + `500 ms` visible guard (`Deny` is immediate).
    pub fn resolve(
        &mut self,
        cmd: &ResolveApprovalCmd,
        focused_gate: Option<&SwitchGate>,
    ) -> Result<SessionPendingApproval, ApprovalError> {
        let Some(entry) = self.pending.get(&cmd.request_id) else {
            return Err(ApprovalError::UnknownRequest(cmd.request_id.clone()));
        };
        if entry.session_id != cmd.session_id || entry.worker_incarnation != cmd.worker_incarnation {
            return Err(ApprovalError::StaleIncarnation {
                request_id: cmd.request_id.clone(),
            });
        }
        if entry.tool_call_id != cmd.tool_call_id {
            return Err(ApprovalError::ToolCallMismatch {
                request_id: cmd.request_id.clone(),
            });
        }
        if cmd.gate.window_id.trim().is_empty()
            || focused_gate.is_some_and(|fg| !fg.accepts(&cmd.gate))
        {
            return Err(ApprovalError::StaleGate {
                request_id: cmd.request_id.clone(),
            });
        }
        if self.order.first() != Some(&cmd.request_id) {
            return Err(ApprovalError::NotVisible(cmd.request_id.clone()));
        }
        if cmd.approved != (cmd.scope != ApprovalScope::Deny)
            || cmd.scope == ApprovalScope::AllowSession && !entry.allows_session_grant
        {
            return Err(ApprovalError::InvalidScope(cmd.request_id.clone()));
        }
        if cmd.approved {
            let shown_at = entry
                .window_shown_at_ms
                .get(&cmd.gate.window_id)
                .copied()
                .unwrap_or(0)
                .max(cmd.shown_at_ms);
            let remaining_ms = SwitchGate::remaining_guard_ms(shown_at, cmd.decided_at_ms);
            if remaining_ms > 0 {
                return Err(ApprovalError::VisibleGuardActive {
                    request_id: cmd.request_id.clone(),
                    remaining_ms,
                });
            }
        }
        self.order.retain(|id| id != &cmd.request_id);
        Ok(self.pending.remove(&cmd.request_id).expect("verified present"))
    }

    pub(crate) fn cancel(&mut self, id: &str, tool: &str, incarnation: u64) -> bool {
        if !self.pending.get(id).is_some_and(|entry| {
            entry.worker_incarnation == incarnation && entry.tool_call_id == tool
        }) {
            return false;
        }
        self.order.retain(|key| key != id);
        self.pending.remove(id).is_some()
    }

    /// Fail-close approvals belonging to a retired/crashed worker incarnation.
    pub fn fail_close_incarnation(&mut self, worker_incarnation: u64) -> Vec<SessionPendingApproval> {
        let ids: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, v)| v.worker_incarnation == worker_incarnation)
            .map(|(k, _)| k.clone())
            .collect();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(item) = self.pending.remove(&id) {
                out.push(item);
            }
        }
        self.order.retain(|id| self.pending.contains_key(id));
        out
    }

    /// Fail-close approvals that exceeded `timeout_ms`.
    pub fn fail_close_expired(&mut self, now_ms: u64, timeout_ms: u64) -> Vec<SessionPendingApproval> {
        let ids: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, v)| now_ms.saturating_sub(v.requested_at_ms) >= timeout_ms)
            .map(|(k, _)| k.clone())
            .collect();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(item) = self.pending.remove(&id) {
                out.push(item);
            }
        }
        self.order.retain(|id| self.pending.contains_key(id));
        out
    }

    pub fn fail_close_all(&mut self) -> Vec<SessionPendingApproval> {
        let mut out = Vec::with_capacity(self.pending.len());
        for id in self.order.drain(..) {
            if let Some(item) = self.pending.remove(&id) {
                out.push(item);
            }
        }
        self.pending.clear();
        out
    }
}

#[derive(Debug, Clone)]
struct PendingApproval {
    request: ApprovalRequest,
    shown_at_ms: u64,
}

/// Gate-validated `ApprovalArbiter` implementation (used by Bot adapters and unit harnesses).
#[derive(Debug, Default)]
pub struct ArbiterRouter {
    pending: HashMap<String, PendingApproval>,
}

impl ArbiterRouter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_pending(&self, request_id: &str) -> Option<&ApprovalRequest> {
        self.pending.get(request_id).map(|p| &p.request)
    }

    pub fn fail_close_request(&mut self, request_id: &str, reason: &str) -> Option<ApprovalDecision> {
        let entry = self.pending.remove(request_id)?;
        Some(ApprovalDecision::deny(entry.request.gate, entry.request.request_id, Some(reason.to_string())))
    }

    pub fn fail_close_all(&mut self, reason: &str) -> Vec<ApprovalDecision> {
        self.pending
            .drain()
            .map(|(_, entry)| ApprovalDecision::deny(entry.request.gate, entry.request.request_id, Some(reason.to_string())))
            .collect()
    }
}

impl ApprovalArbiter for ArbiterRouter {
    fn submit_request(&mut self, request: ApprovalRequest, shown_at_ms: u64) {
        self.pending.insert(request.request_id.clone(), PendingApproval { request, shown_at_ms });
    }

    fn resolve(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError> {
        let Some(entry) = self.pending.get(&decision.request_id) else {
            return Err(ApprovalError::UnknownRequest(decision.request_id));
        };
        if !active_gate.accepts(&entry.request.gate) || !active_gate.accepts(&decision.gate) {
            self.pending.remove(&decision.request_id);
            return Err(ApprovalError::StaleGate { request_id: decision.request_id });
        }
        if decision.approved && decision.scope != ApprovalScope::Deny {
            let guard_until = entry.shown_at_ms.saturating_add(APPROVAL_VISIBLE_GUARD_MS);
            if now_ms < guard_until {
                return Err(ApprovalError::VisibleGuardActive {
                    request_id: decision.request_id,
                    remaining_ms: guard_until - now_ms,
                });
            }
        }
        self.pending.remove(&decision.request_id);
        Ok(ApprovalDecision {
            approved: decision.approved && decision.scope != ApprovalScope::Deny,
            ..decision
        })
    }

    fn fail_close_for_gate(&mut self, gate: &SwitchGate, reason: &str) -> Vec<ApprovalDecision> {
        let stale: Vec<String> = self.pending.iter().filter(|(_, e)| !gate.accepts(&e.request.gate)).map(|(k, _)| k.clone()).collect();
        stale.into_iter().filter_map(|id| self.fail_close_request(&id, reason)).collect()
    }

    fn fail_close_window_gate(&mut self, gate: &SwitchGate, reason: &str) -> Vec<ApprovalDecision> {
        let stale: Vec<String> = self.pending.iter()
            .filter(|(_, e)| e.request.gate.window_id == gate.window_id && !gate.accepts(&e.request.gate))
            .map(|(k, _)| k.clone())
            .collect();
        stale.into_iter().filter_map(|id| self.fail_close_request(&id, reason)).collect()
    }

    fn pending_count(&self) -> usize {
        self.pending.len()
    }
}
