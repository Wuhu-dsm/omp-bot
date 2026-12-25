pub mod approval;
pub mod mtp;
mod mtp_codec;
pub mod mtp_ops;
pub mod pool;
pub mod winsqlite;
pub mod worker_client;

#[cfg(test)]
mod tests;

pub use approval::{APPROVAL_VISIBLE_GUARD_MS, ApprovalArbiter, ApprovalError, ArbiterRouter};
pub use mtp::{MtpBenchStats, MtpStore};
pub use mtp_codec::BlobStore;
pub use pool::{
    DEFAULT_MAX_CONCURRENT_LSP, LspAcquireOutcome, LspCapTracker, LspServerSlot, PoolError,
    SessionPlacement, WorkerDescriptor, WorkerPoolManager,
};
pub use winsqlite::SqliteError;
pub use worker_client::{FrontendWaker, WorkerRuntimeConfig};

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use mtp_codec::{
    WorkerInbound, build_open_params, spec_from_summary, summary_from_spec,
};
use mtp_ops::SessionTurnState;
use omp_protocol::{
    ApprovalDecision, ApprovalRequest, AuthConfigInput, AuthStatus, OpenSessionSpec,
    PromptSubmission, SessionSummary, SupervisorEvent, SwitchGate, TurnAbortRequest,
    TurnProjection, WorkerConnectionState, WorkerMode,
};
use serde_json::{Value, json};
use worker_client::{WorkerClient, WorkerRegistry};

/// Decoupled boundary between `crates/app` (Rune UI) and `crates/supervisor` (process/MTP engine).
/// `crates/supervisor` has strictly zero dependency on `rune`, `rune-*`, or `procwatch`.
pub trait SupervisorFrontendBoundary: Send {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError>;
    fn switch_session(
        &mut self, gate: &SwitchGate, session_id: &str, tail_turns: usize,
    ) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError>;
    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64);
    fn resolve_approval(
        &mut self, active_gate: &SwitchGate, decision: ApprovalDecision, now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError>;

    fn set_waker(&mut self, waker: Option<FrontendWaker>);
    fn last_active_session_id(&mut self) -> Result<Option<String>, SqliteError>;
    fn session_file_for(&mut self, session_id: &str) -> Result<Option<String>, SqliteError>;
    fn open_or_attach_session(&mut self, gate: &SwitchGate, spec: OpenSessionSpec) -> Result<SessionSummary, String>;
    fn check_auth(&mut self, session_id: &str) -> Result<(), String>;
    fn configure_auth(&mut self, session_id: &str, auth: AuthConfigInput) -> Result<(), String>;
    fn send_prompt(&mut self, req: PromptSubmission) -> Result<(), String>;
    fn abort_turn(&mut self, req: TurnAbortRequest) -> Result<(), String>;
    fn reconcile_after_reconnect(&mut self, session_id: &str) -> Result<Vec<TurnProjection>, String>;
    fn poll_events(&mut self) -> Vec<SupervisorEvent>;
    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>>;
    fn shutdown(&mut self) -> Result<(), String>;
}

pub(crate) struct SessionRuntimeState {
    pub(crate) summary: SessionSummary,
    pub(crate) gate: SwitchGate,
    pub(crate) worker_id: Option<String>,
    pub(crate) read_only: bool,
    pub(crate) session_file: Option<String>,
    pub(crate) connection_state: WorkerConnectionState,
    pub(crate) needs_reconcile: bool,
    pub(crate) auth: AuthStatus,
    pub(crate) auth_checked: bool,
    pub(crate) turns: SessionTurnState,
}

/// Unified supervisor state coordinating worker pool, LSP cap, approval arbiter, and MTP store.
pub struct SupervisorEngine {
    pub pool: WorkerPoolManager,
    pub lsp: LspCapTracker,
    pub arbiter: ArbiterRouter,
    pub mtp: MtpStore,
    runtime_config: Option<WorkerRuntimeConfig>,
    max_lsp: usize,
    pub(crate) workers: WorkerRegistry,
    pub(crate) sessions: HashMap<String, SessionRuntimeState>,
    pub(crate) pending_events: VecDeque<SupervisorEvent>,
    pub(crate) last_auth: Option<AuthStatus>,
    blobs: Arc<Mutex<BlobStore>>,
    waker: Option<FrontendWaker>,
}

impl SupervisorEngine {
    pub fn open(db_path: &std::path::Path, max_lsp: usize) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_inner(db_path, max_lsp, None)
    }

    pub fn open_with_config(
        db_path: &std::path::Path,
        max_lsp: usize,
        runtime_config: WorkerRuntimeConfig,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_inner(db_path, max_lsp, Some(runtime_config))
    }

    fn open_inner(
        db_path: &std::path::Path,
        max_lsp: usize,
        runtime_config: Option<WorkerRuntimeConfig>,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        Ok(Self {
            pool: WorkerPoolManager::new(),
            lsp: LspCapTracker::new(max_lsp)?,
            arbiter: ArbiterRouter::new(),
            mtp: MtpStore::open(db_path)?,
            runtime_config,
            max_lsp,
            workers: WorkerRegistry::default(),
            sessions: HashMap::new(),
            pending_events: VecDeque::new(),
            last_auth: None,
            blobs: Arc::new(Mutex::new(BlobStore::default())),
            waker: None,
        })
    }

    pub(crate) fn connected_worker(&self, session_id: &str) -> Result<&WorkerClient, String> {
        let st = self.sessions.get(session_id).ok_or_else(|| format!("未找到会话「{session_id}」"))?;
        let wid = st.worker_id.as_deref().ok_or_else(|| format!("会话「{session_id}」尚未连接 Worker"))?;
        self.workers.get_connected(wid)
    }

    fn auth_probe_params(&self, session_id: &str, cfg: &WorkerRuntimeConfig) -> Value {
        let mut params = json!({
            "sessionId": session_id,
            "agentDir": cfg.agent_dir,
        });
        if cfg.persistent_auth {
            params["authFile"] = json!(cfg.agent_dir.join("auth.db"));
        }
        params
    }

    fn ensure_auth_probe_worker(&mut self, cfg: &WorkerRuntimeConfig) -> Result<String, String> {
        let now = now_ms_u64();
        let repo_root = cfg.repo_root.to_string_lossy();
        let placement = self.pool.place_session(&repo_root, "__auth_probe__", true, now);
        self.pool.release_session(&placement.worker_id, "__auth_probe__", now);
        self.ensure_worker_spawned(&placement.worker_id, cfg)?;
        Ok(placement.worker_id)
    }

    fn ensure_worker_spawned(&mut self, worker_id: &str, cfg: &WorkerRuntimeConfig) -> Result<(), String> {
        if let Some(pid) = self.workers.ensure_spawned(worker_id, cfg, self.max_lsp, self.waker.clone(), Arc::clone(&self.blobs))? {
            let _ = self.pool.set_worker_pid(worker_id, pid);
        }
        Ok(())
    }

    pub(crate) fn handle_inbound(&mut self, worker_id: &str, msg: WorkerInbound) {
        match msg {
            WorkerInbound::RpcCompleted { method, session_id, result } => {
                self.handle_rpc_completed(worker_id, &method, &session_id, result, now_ms_i64());
            }
            WorkerInbound::TurnStarted { session_id, turn_seq, entry_id, user_text } => {
                let Some(st) = self.sessions.get_mut(&session_id) else { return; };
                let mtp_seq = st.turns.on_turn_started(&mut self.mtp, &session_id, turn_seq, &entry_id, &user_text, now_ms_i64());
                self.pending_events.push_back(SupervisorEvent::TurnStarted {
                    gate: st.gate.clone(), session_id, turn_seq: mtp_seq, entry_id, user_text,
                });
            }
            WorkerInbound::TurnUserEntry { session_id, turn_seq, entry_id, user_text } => {
                let Some(st) = self.sessions.get_mut(&session_id) else { return; };
                st.turns.on_user_entry(&mut self.mtp, turn_seq, &entry_id, &user_text, now_ms_i64());
            }
            WorkerInbound::BlockUpdated { session_id, turn_seq, block, body_text } => {
                let Some(st) = self.sessions.get_mut(&session_id) else { return; };
                let mtp_seq = st.turns.on_block_updated(&mut self.mtp, &session_id, turn_seq, &block, now_ms_i64());
                self.pending_events.push_back(SupervisorEvent::BlockUpdated {
                    gate: st.gate.clone(), session_id, turn_seq: mtp_seq, block, body_text,
                });
            }
            WorkerInbound::TurnCompleted { session_id, turn_seq, entry_id, aborted, error, usage } => {
                let Some(st) = self.sessions.get_mut(&session_id) else { return; };
                let mtp_seq = st.turns.on_turn_completed(&mut self.mtp, turn_seq, entry_id, now_ms_i64());
                self.pending_events.push_back(SupervisorEvent::TurnCompleted {
                    gate: st.gate.clone(), session_id, turn_seq: mtp_seq, aborted, error, usage,
                });
            }
            WorkerInbound::ApprovalRequested {
                session_id, request_id, tool_call_id, tool_name, summary,
                shell_command, allows_session_grant, requested_at_ms,
            } => {
                let Some(st) = self.sessions.get(&session_id) else { return; };
                let req = ApprovalRequest {
                    gate: st.gate.clone(), request_id, tool_call_id,
                    tool_name, summary: summary.clone(), requested_at_ms,
                };
                self.arbiter.submit_for_session(&session_id, req.clone(), now_ms_u64());
                self.pending_events.push_back(SupervisorEvent::approval_prompted(
                    req, summary, shell_command, allows_session_grant,
                ));
            }
            WorkerInbound::Disconnected { reason } => self.handle_worker_disconnect(worker_id, &reason),
            WorkerInbound::Error { session_id, message } => {
                self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                    session_id, state: WorkerConnectionState::Error { message },
                });
            }
        }
    }
}

impl SupervisorFrontendBoundary for SupervisorEngine {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> {
        self.mtp.list_sessions(limit)
    }

    fn switch_session(&mut self, gate: &SwitchGate, session_id: &str, tail_turns: usize) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError> {
        for dec in self.arbiter.fail_close_window_gate(gate, "window switched before approval") {
            if let Some(sid) = self.arbiter.take_session(&dec.request_id) {
                self.forward_approval_to_worker(&sid, &dec.request_id, false, "deny");
            }
        }
        if self.pool.writable_owner(&gate.root_id, session_id) != Some(gate.window_id.as_str()) {
            self.pool.release_writable_for_owner(&gate.window_id);
        }
        if let Some(st) = self.sessions.get_mut(session_id) {
            if st.gate.window_id == gate.window_id { st.gate = gate.clone(); }
        }
        self.mtp.query_session_switch(session_id, tail_turns)
    }

    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64) {
        self.arbiter.submit_request(request, shown_at_ms);
    }

    fn resolve_approval(&mut self, active_gate: &SwitchGate, decision: ApprovalDecision, now_ms: u64) -> Result<ApprovalDecision, ApprovalError> {
        self.resolve_approval_and_forward(active_gate, decision, now_ms)
    }

    fn set_waker(&mut self, waker: Option<FrontendWaker>) {
        self.waker = waker.clone();
        self.workers.set_waker_all(waker);
    }

    fn last_active_session_id(&mut self) -> Result<Option<String>, SqliteError> {
        self.mtp.get_setting("last_active_session_id")
    }

    fn session_file_for(&mut self, session_id: &str) -> Result<Option<String>, SqliteError> {
        self.mtp.get_session_file(session_id)
    }

    fn open_or_attach_session(&mut self, gate: &SwitchGate, spec: OpenSessionSpec) -> Result<SessionSummary, String> {
        let existing = self.mtp.query_session_switch(&spec.session_id, 30).map_err(|e| e.to_string())?;
        let read_only = spec.read_only || !self.pool.claim_writable_session(&spec.root_id, &spec.session_id, &gate.window_id);
        let (summary, turns) = match existing {
            Some((s, t)) => (s, t),
            None => {
                let s = summary_from_spec(&spec, now_ms_i64());
                self.mtp.upsert_session_summary(&s).map_err(|e| e.to_string())?;
                (s, Vec::new())
            }
        };
        let next_turn_seq = turns.last().map_or(0, |t| t.turn_seq.saturating_add(1));
        let placement = self.pool.place_session(&spec.repo_root, &spec.session_id, spec.mode == WorkerMode::FullRepo, now_ms_u64());
        let mut w_spec = spec.clone();
        if let Some(sf) = &w_spec.session_file {
            let _ = self.mtp.set_session_file(&spec.session_id, sf);
        } else {
            w_spec.session_file = self.sessions.get(&spec.session_id).and_then(|s| s.session_file.clone())
                .or_else(|| self.mtp.get_session_file(&spec.session_id).ok().flatten());
        }
        let mut worker_attached = false;
        if let Some(cfg) = self.runtime_config.clone() {
            self.ensure_worker_spawned(&placement.worker_id, &cfg)?;
            if let Ok(client) = self.workers.get_connected(&placement.worker_id) {
                client.send_async_rpc("open_session", &spec.session_id, build_open_params(&cfg, &w_spec, read_only))?;
                client.send_async_rpc("check_auth", &spec.session_id, json!({ "sessionId": spec.session_id }))?;
                worker_attached = true;
            }
        }
        self.sessions.insert(spec.session_id.clone(), SessionRuntimeState {
            summary: summary.clone(), gate: gate.clone(), worker_id: worker_attached.then_some(placement.worker_id),
            read_only, session_file: w_spec.session_file, connection_state: WorkerConnectionState::Connected,
            needs_reconcile: false, auth: AuthStatus::default(), auth_checked: false, turns: SessionTurnState::new(next_turn_seq),
        });
        let _ = self.mtp.set_setting("last_active_session_id", &spec.session_id);
        self.pending_events.push_back(SupervisorEvent::SessionOpened {
            gate: gate.clone(), summary: summary.clone(), turns, read_only,
        });
        Ok(summary)
    }

    fn check_auth(&mut self, session_id: &str) -> Result<(), String> {
        if self.sessions.contains_key(session_id) {
            self.connected_worker(session_id)?.send_async_rpc("check_auth", session_id, json!({ "sessionId": session_id }))?;
            return Ok(());
        }
        let cfg = self.runtime_config.clone().ok_or_else(|| format!("未找到会话「{session_id}」"))?;
        let worker_id = self.ensure_auth_probe_worker(&cfg)?;
        let params = self.auth_probe_params(session_id, &cfg);
        self.workers.get_connected(&worker_id)?.send_async_rpc("probe_auth", session_id, params)?;
        Ok(())
    }

    fn configure_auth(&mut self, session_id: &str, auth: AuthConfigInput) -> Result<(), String> {
        if !auth.is_valid() { return Err("提供商和 API Key 不能为空".into()); }
        if self.sessions.contains_key(session_id) {
            let mut params = json!({ "sessionId": session_id, "provider": auth.provider, "apiKey": auth.api_key });
            if let Some(m) = auth.model_id { params["modelId"] = json!(m); }
            self.connected_worker(session_id)?.send_async_rpc("configure_auth", session_id, params)?;
            return Ok(());
        }
        let cfg = self.runtime_config.clone().ok_or_else(|| format!("未找到会话「{session_id}」"))?;
        if !cfg.persistent_auth {
            return Err("当前未打开会话且未启用持久化认证文件，无法保存 API Key".into());
        }
        let worker_id = self.ensure_auth_probe_worker(&cfg)?;
        let mut params = self.auth_probe_params(session_id, &cfg);
        params["provider"] = json!(auth.provider);
        params["apiKey"] = json!(auth.api_key);
        if let Some(m) = auth.model_id { params["modelId"] = json!(m); }
        self.workers.get_connected(&worker_id)?.send_async_rpc("configure_auth", session_id, params)?;
        Ok(())
    }

    fn send_prompt(&mut self, req: PromptSubmission) -> Result<(), String> {
        let st = self.sessions.get(&req.session_id).ok_or_else(|| format!("未找到会话「{}」", req.session_id))?;
        if !st.gate.accepts(&req.gate) { return Err("会话已切换（SwitchGate 过期），无法发送消息".into()); }
        if st.read_only { return Err(format!("会话「{}」当前为只读（read-only）", req.session_id)); }
        if st.needs_reconcile || matches!(st.connection_state, WorkerConnectionState::Disconnected { .. }) {
            return Err(format!("会话「{}」已断开连接，请先执行重连同步（reconcile_after_reconnect）", req.session_id));
        }
        let mut params = json!({ "sessionId": req.session_id, "clientTurnId": req.client_turn_id, "text": req.text });
        if let Some(m) = req.model_override { params["modelOverride"] = json!(m); }
        self.connected_worker(&req.session_id)?.send_async_rpc("send_prompt", &req.session_id, params)?;
        Ok(())
    }

    fn abort_turn(&mut self, req: TurnAbortRequest) -> Result<(), String> {
        let st = self.sessions.get(&req.session_id).ok_or_else(|| format!("未找到会话「{}」", req.session_id))?;
        if !st.gate.accepts(&req.gate) { return Err("会话已切换（SwitchGate 过期），无法中止当前轮次".into()); }
        self.connected_worker(&req.session_id)?.send_async_rpc("abort_turn", &req.session_id, json!({
            "sessionId": req.session_id, "reason": req.reason
        }))?;
        Ok(())
    }

    fn reconcile_after_reconnect(&mut self, session_id: &str) -> Result<Vec<TurnProjection>, String> {
        let st = self.sessions.get(session_id).ok_or_else(|| format!("未找到会话「{session_id}」"))?;
        let (summary, read_only, mut session_file, wid) = (st.summary.clone(), st.read_only, st.session_file.clone(), st.worker_id.clone());
        if session_file.is_none() { session_file = self.mtp.get_session_file(session_id).ok().flatten(); }
        if let (Some(cfg), Some(worker_id)) = (self.runtime_config.clone(), wid) {
            if self.workers.get_connected(&worker_id).is_err() {
                self.ensure_worker_spawned(&worker_id, &cfg)?;
                let spec = spec_from_summary(&summary, session_file, read_only);
                self.workers.get_connected(&worker_id)?.send_async_rpc(
                    "open_session", session_id, build_open_params(&cfg, &spec, read_only),
                )?;
            }
            self.workers.get_connected(&worker_id)?.send_async_rpc(
                "get_session_history", session_id, json!({ "sessionId": session_id, "limit": 50 }),
            )?;
        } else {
            if let Some(st) = self.sessions.get_mut(session_id) {
                st.needs_reconcile = false;
                st.connection_state = WorkerConnectionState::Reconnected;
            }
            self.pending_events.push_back(SupervisorEvent::ConnectionStateChanged {
                session_id: session_id.into(), state: WorkerConnectionState::Reconnected,
            });
        }
        Ok(self.mtp.query_session_switch(session_id, 30).map_err(|e| e.to_string())?.map(|(_, t)| t).unwrap_or_default())
    }

    fn poll_events(&mut self) -> Vec<SupervisorEvent> {
        for (wid, items) in self.workers.drain_all() {
            for item in items { self.handle_inbound(&wid, item); }
        }
        let mut out = Vec::new();
        while let Some(ev) = self.pending_events.pop_front() {
            if let Some(ev_gate) = ev.gate() {
                let ok = match ev.session_id() {
                    Some(sid) => self.sessions.get(sid).is_some_and(|st| st.gate.accepts(ev_gate)),
                    None => self.sessions.values().any(|st| st.gate.accepts(ev_gate)),
                };
                if !ok { continue; }
            }
            out.push(ev);
        }
        out
    }

    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.blobs.lock().ok().and_then(|b| b.get(blob_id))
    }

    fn shutdown(&mut self) -> Result<(), String> {
        let _ = self.arbiter.fail_close_all("supervisor shutting down");
        self.workers.shutdown_all()
    }
}

fn now_ms_u64() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
fn now_ms_i64() -> i64 { now_ms_u64() as i64 }
