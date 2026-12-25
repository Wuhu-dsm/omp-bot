use std::collections::HashMap;
use omp_protocol::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, SupervisorEvent, SwitchGate,
    WorkerConnectionState,
};
use serde_json::{Value, json};
use thiserror::Error;

use crate::SupervisorEngine;
use crate::mtp_codec::{approval_scope_str, parse_auth_status};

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
    sessions: HashMap<String, String>,
}

impl ArbiterRouter {
    pub fn new() -> Self {
        Self {
            pending: HashMap::new(),
            sessions: HashMap::new(),
        }
    }

    pub fn submit_for_session(
        &mut self,
        session_id: impl Into<String>,
        request: ApprovalRequest,
        shown_at_ms: u64,
    ) {
        self.sessions.insert(request.request_id.clone(), session_id.into());
        self.submit_request(request, shown_at_ms);
    }

    pub fn take_session(&mut self, request_id: &str) -> Option<String> {
        self.sessions.remove(request_id)
    }

    pub fn fail_close_session(&mut self, session_id: &str, reason: &str) -> Vec<ApprovalDecision> {
        let rids: Vec<String> = self
            .sessions
            .iter()
            .filter(|(_, s)| s.as_str() == session_id)
            .map(|(r, _)| r.clone())
            .collect();
        let mut closed = Vec::with_capacity(rids.len());
        for rid in rids {
            self.sessions.remove(&rid);
            if let Some(dec) = self.fail_close_request(&rid, reason) {
                closed.push(dec);
            }
        }
        closed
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

    /// Force-close every pending approval (e.g., during supervisor shutdown).
    pub fn fail_close_all(&mut self, reason: &str) -> Vec<ApprovalDecision> {
        self.sessions.clear();
        self.pending
            .drain()
            .map(|(_, entry)| ApprovalDecision {
                gate: entry.request.gate,
                request_id: entry.request.request_id,
                approved: false,
                scope: ApprovalScope::Deny,
                reason: Some(reason.to_string()),
            })
            .collect()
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

impl SupervisorEngine {
    pub(crate) fn forward_approval_to_worker(
        &self,
        sid: &str,
        request_id: &str,
        approved: bool,
        scope: &str,
    ) {
        if let Ok(client) = self.connected_worker(sid) {
            let _ = client.send_async_rpc("resolve_approval", sid, json!({
                "sessionId": sid, "requestId": request_id, "approved": approved, "scope": scope
            }));
        }
    }

    pub(crate) fn resolve_approval_and_forward(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError> {
        match self.arbiter.resolve(active_gate, decision, now_ms) {
            Ok(resolved) => {
                if let Some(sid) = self.arbiter.take_session(&resolved.request_id) {
                    self.forward_approval_to_worker(
                        &sid, &resolved.request_id, resolved.approved, approval_scope_str(resolved.scope),
                    );
                }
                self.pending_events.push_back(SupervisorEvent::ApprovalCleared {
                    gate: active_gate.clone(),
                    request_id: resolved.request_id.clone(),
                    decision: resolved.clone(),
                });
                Ok(resolved)
            }
            Err(ApprovalError::StaleGate { request_id }) => {
                if let Some(sid) = self.arbiter.take_session(&request_id) {
                    self.forward_approval_to_worker(&sid, &request_id, false, "deny");
                }
                Err(ApprovalError::StaleGate { request_id })
            }
            Err(other) => Err(other),
        }
    }

    pub(crate) fn handle_worker_disconnect(&mut self, worker_id: &str, reason: &str) {
        let affected: Vec<String> = self.sessions.iter()
            .filter(|(_, st)| st.worker_id.as_deref() == Some(worker_id))
            .map(|(id, _)| id.clone()).collect();
        for sid in affected {
            if let Some(st) = self.sessions.get_mut(&sid) {
                st.needs_reconcile = true;
                st.connection_state = WorkerConnectionState::Disconnected { reason: reason.into() };
            }
            for dec in self.arbiter.fail_close_session(&sid, reason) {
                self.pending_events.push_back(SupervisorEvent::ApprovalCleared {
                    gate: dec.gate.clone(), request_id: dec.request_id.clone(), decision: dec,
                });
            }
            self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                session_id: sid, state: WorkerConnectionState::Disconnected { reason: reason.into() },
            });
        }
    }

    pub(crate) fn handle_rpc_completed(
        &mut self, worker_id: &str, method: &str, session_id: &str, res: Result<Value, String>, now_ms: i64,
    ) {
        match (method, res) {
            ("open_session", Ok(val)) => {
                let pid = self.workers.pid_of(worker_id);
                if let Some(sf) = val.get("sessionFile").and_then(Value::as_str) {
                    let _ = self.mtp.set_session_file(session_id, sf);
                    if let Some(st) = self.sessions.get_mut(session_id) { st.session_file = Some(sf.into()); }
                }
                let rpc_auth = val.get("auth").filter(|v| v.is_object()).map(parse_auth_status);
                if let Some(ref auth) = rpc_auth { self.last_auth = Some(auth.clone()); }
                if let Some(st) = self.sessions.get_mut(session_id) {
                    st.connection_state = WorkerConnectionState::Connected;
                    if let Some(auth) = rpc_auth {
                        st.auth = auth;
                        st.auth_checked = true;
                    } else if !st.auth_checked {
                        if let Some(ref known) = self.last_auth {
                            st.auth = known.clone();
                            st.auth_checked = true;
                        }
                    }
                    if st.auth_checked {
                        self.pending_events.push_back(SupervisorEvent::WorkerReady {
                            session_id: session_id.into(), worker_id: worker_id.into(), pid, epoch: st.gate.epoch, auth: st.auth.clone(),
                        });
                    }
                }
            }
            ("probe_auth" | "check_auth" | "configure_auth", Ok(val)) => {
                let auth = parse_auth_status(&val);
                self.last_auth = Some(auth.clone());
                if let Some(st) = self.sessions.get_mut(session_id) {
                    st.auth = auth.clone();
                    st.auth_checked = true;
                }
                self.pending_events.push_back(SupervisorEvent::AuthChecked { session_id: session_id.into(), auth });
            }
            ("get_session_history", Ok(hist)) => match self.mtp.reconcile_history_entries(session_id, &hist, now_ms) {
                Ok(next_seq) => {
                    if let Some(st) = self.sessions.get_mut(session_id) {
                        st.turns.next_turn_seq = st.turns.next_turn_seq.max(next_seq);
                        st.needs_reconcile = false;
                        st.connection_state = WorkerConnectionState::Reconnected;
                        let (gate, read_only) = (st.gate.clone(), st.read_only);
                        if let Ok(Some((summary, turns))) = self.mtp.query_session_switch(session_id, 30) {
                            self.pending_events.push_back(SupervisorEvent::SessionOpened { gate, summary, turns, read_only });
                        }
                    }
                    self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                        session_id: session_id.into(), state: WorkerConnectionState::Reconnected,
                    });
                }
                Err(message) => self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                    session_id: session_id.into(), state: WorkerConnectionState::Error { message },
                }),
            },
            ("send_prompt", Err(err)) => {
                if let Some(st) = self.sessions.get(session_id) {
                    self.pending_events.push_back(SupervisorEvent::TurnCompleted {
                        gate: st.gate.clone(), session_id: session_id.into(), turn_seq: 0, aborted: false, error: Some(err.clone()), usage: None,
                    });
                }
                self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                    session_id: session_id.into(), state: WorkerConnectionState::Error { message: err },
                });
            }
            (_, Err(err)) => self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                session_id: session_id.into(), state: WorkerConnectionState::Error { message: err },
            }),
            _ => {}
        }
    }
}
