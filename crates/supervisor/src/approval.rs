use std::collections::HashMap;
use omp_protocol::{ApprovalDecision, ApprovalRequest, ApprovalScope, SwitchGate};
use thiserror::Error;

/// Minimum duration (in milliseconds) an approval card must remain visible before user
/// acceptance is honored, preventing accidental click-through during UI transitions.
pub const APPROVAL_VISIBLE_GUARD_MS: u64 = 500;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ApprovalError {
    #[error("unknown approval request: {0}")]
    UnknownRequest(String),
    #[error("stale SwitchGate for approval request {request_id}")]
    StaleGate { request_id: String },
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

#[derive(Debug, Clone)]
struct PendingApproval {
    request: ApprovalRequest,
    shown_at_ms: u64,
}

/// Default fail-closed approval router with 500 ms visible guard and SwitchGate verification.
#[derive(Debug, Default)]
pub struct ArbiterRouter {
    pending: HashMap<String, PendingApproval>,
}

impl ArbiterRouter {
    pub fn new() -> Self {
        Self {
            pending: HashMap::new(),
        }
    }

    pub fn get_pending(&self, request_id: &str) -> Option<&ApprovalRequest> {
        self.pending.get(request_id).map(|p| &p.request)
    }

    /// Force-close any request (e.g., disconnect/timeout) with fail-closed `Deny`.
    pub fn fail_close_request(&mut self, request_id: &str, reason: &str) -> Option<ApprovalDecision> {
        let entry = self.pending.remove(request_id)?;
        Some(ApprovalDecision {
            gate: entry.request.gate,
            request_id: entry.request.request_id,
            approved: false,
            scope: ApprovalScope::Deny,
            reason: Some(reason.to_string()),
        })
    }
}

impl ApprovalArbiter for ArbiterRouter {
    fn submit_request(&mut self, request: ApprovalRequest, shown_at_ms: u64) {
        self.pending.insert(
            request.request_id.clone(),
            PendingApproval {
                request,
                shown_at_ms,
            },
        );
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
            // Fail closed on stale gate and remove the obsolete prompt.
            self.pending.remove(&decision.request_id);
            return Err(ApprovalError::StaleGate {
                request_id: decision.request_id,
            });
        }

        // Deny is always permitted immediately (fail-closed safety); approvals must satisfy the
        // 500 ms visible guard.
        if decision.approved {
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
        let stale_ids: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, entry)| !gate.accepts(&entry.request.gate))
            .map(|(id, _)| id.clone())
            .collect();

        let mut closed = Vec::with_capacity(stale_ids.len());
        for id in stale_ids {
            if let Some(entry) = self.pending.remove(&id) {
                closed.push(ApprovalDecision {
                    gate: entry.request.gate,
                    request_id: entry.request.request_id,
                    approved: false,
                    scope: ApprovalScope::Deny,
                    reason: Some(reason.to_string()),
                });
            }
        }
        closed
    }

    fn fail_close_window_gate(&mut self, gate: &SwitchGate, reason: &str) -> Vec<ApprovalDecision> {
        let stale_ids: Vec<String> = self
            .pending
            .iter()
            .filter(|(_, entry)| {
                entry.request.gate.window_id == gate.window_id && !gate.accepts(&entry.request.gate)
            })
            .map(|(id, _)| id.clone())
            .collect();

        let mut closed = Vec::with_capacity(stale_ids.len());
        for id in stale_ids {
            if let Some(entry) = self.pending.remove(&id) {
                closed.push(ApprovalDecision {
                    gate: entry.request.gate,
                    request_id: entry.request.request_id,
                    approved: false,
                    scope: ApprovalScope::Deny,
                    reason: Some(reason.to_string()),
                });
            }
        }
        closed
    }

    fn pending_count(&self) -> usize {
        self.pending.len()
    }
}
