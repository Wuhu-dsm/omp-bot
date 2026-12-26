use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use omp_protocol::{
    ApprovalScope, AuthConfigInput, AuthStatus, ResolveApprovalCmd, SendPromptCmd,
    SessionSummary, SessionTemperature, SupervisorCommand, SupervisorNotification, WorkerMode,
};
use serde_json::{Value, json};

use crate::approval::SessionPendingApproval;
use crate::jsonl_sync;
use crate::mtp::MtpWriter;
use crate::mtp_codec::{
    BlobStore, FencedInbound, WorkerInbound, approval_scope_str, build_open_params,
    parse_auth_status,
};
use crate::pool::{FullRepoPlan, LspCapTracker, WorkerPoolManager};
use crate::read_view::{ActorSignal, IdleReaperConfig, LiveStateCache, NotificationHub};
use crate::session_actor::{
    DesiredState, ObservedState, SessionActor, SessionOp, is_lease_lock_error_msg,
    probe_external_session_lease,
};
use crate::worker_client::{WorkerRegistry, WorkerRuntimeConfig};

pub(crate) struct SupervisorActor {
    mtp: MtpWriter, pool: WorkerPoolManager, _lsp: LspCapTracker, workers: WorkerRegistry,
    sessions: HashMap<String, SessionActor>, runtime_config: Option<WorkerRuntimeConfig>, max_lsp: usize,
    blobs: Arc<Mutex<BlobStore>>, cache: Arc<RwLock<LiveStateCache>>, hub: Arc<NotificationHub>,
    sig_tx: mpsc::Sender<ActorSignal>, sig_rx: mpsc::Receiver<ActorSignal>,
    inbound_tx: mpsc::Sender<FencedInbound>, reaper: IdleReaperConfig, crash_timestamps: VecDeque<u64>,
    circuit_breaker_tripped: bool, last_auth: AuthStatus, drain_handles: Vec<JoinHandle<()>>, running: bool,
}

impl SupervisorActor {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(
        mtp: MtpWriter, max_lsp: usize, runtime_config: Option<WorkerRuntimeConfig>, reaper: IdleReaperConfig,
        blobs: Arc<Mutex<BlobStore>>, cache: Arc<RwLock<LiveStateCache>>, hub: Arc<NotificationHub>,
        sig_tx: mpsc::Sender<ActorSignal>, sig_rx: mpsc::Receiver<ActorSignal>, inbound_tx: mpsc::Sender<FencedInbound>,
    ) -> Self {
        let lsp = LspCapTracker::new(max_lsp).unwrap_or_default();
        let last_auth = cache.read().map(|c| c.auth.clone()).unwrap_or_default();
        Self {
            mtp, pool: WorkerPoolManager::new(), _lsp: lsp, workers: WorkerRegistry::default(),
            sessions: HashMap::new(), runtime_config, max_lsp, blobs, cache, hub, sig_tx, sig_rx,
            inbound_tx, reaper, crash_timestamps: VecDeque::new(), circuit_breaker_tripped: false,
            last_auth, drain_handles: Vec::new(), running: true,
        }
    }

    pub(crate) fn run_loop(&mut self) {
        let tick = Duration::from_millis(self.reaper.tick_interval_ms.max(10));
        let mut last_reap = Instant::now();
        while self.running {
            match self.sig_rx.recv_timeout(tick) {
                Ok(sig) => {
                    self.handle_signal(sig);
                    while self.running { if let Ok(next) = self.sig_rx.try_recv() { self.handle_signal(next); } else { break; } }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            if self.running && last_reap.elapsed() >= tick { self.run_idle_reaper(now_ms_u64()); last_reap = Instant::now(); }
        }
        for (_, s) in &mut self.sessions { let _ = s.approvals.fail_close_all(); }
        let _ = self.workers.shutdown_all();
        for h in self.drain_handles.drain(..) { let _ = h.join(); }
        self.update_telemetry(Some(0));
    }

    fn handle_signal(&mut self, sig: ActorSignal) {
        let now_ms = now_ms_u64();
        match sig {
            ActorSignal::Command(cmd) => self.handle_command(cmd, now_ms),
            ActorSignal::Inbound(env) => self.handle_fenced_inbound(env, now_ms),
            ActorSignal::WorkerSettled { worker_id, incarnation } => {
                if self.pool.settle_draining_worker(&worker_id, incarnation) { self.update_telemetry(None); self.pump_all_sessions(now_ms); }
            }
            #[cfg(test)]
            ActorSignal::MarkDrainingForTest(wid) => { self.pool.mark_draining(&wid); }
            #[cfg(test)]
            ActorSignal::AcquireProbeForTest => { self.pool.acquire_probe_worker(now_ms); self.update_telemetry(None); }
            #[cfg(test)]
            ActorSignal::Barrier(tx) => { let _ = tx.send(()); }
        }
    }

    fn handle_command(&mut self, cmd: SupervisorCommand, now_ms: u64) {
        match cmd {
            SupervisorCommand::SendPrompt(c) => self.on_send_prompt(c, now_ms),
            SupervisorCommand::AbortTurn(c) => self.on_abort_turn(&c.session_id, &c.reason, now_ms),
            SupervisorCommand::ResolveApproval(c) => self.on_resolve_approval(c, now_ms),
            SupervisorCommand::ProbeAuth { session_id } => self.send_auth_rpc(&session_id, "check_auth", "probe_auth", json!({ "sessionId": session_id }), true, now_ms),
            SupervisorCommand::ConfigureAuth { session_id, auth } => self.on_configure_auth(&session_id, auth, now_ms),
            SupervisorCommand::ReconcileSession { session_id } => self.on_reconcile_session(&session_id),
            SupervisorCommand::ClearSessionError { session_id } => {
                self.circuit_breaker_tripped = false;
                if let Some(s) = self.sessions.get_mut(&session_id) { s.last_error = None; s.disconnect_reason = None; }
                self.publish_session(&session_id, false);
            }
            SupervisorCommand::SyncExternalJsonlHint { session_id } => self.on_sync_external_jsonl(&session_id),
            SupervisorCommand::Shutdown => { self.running = false; }
        }
    }

    fn ensure_session_actor(&mut self, cmd: &SendPromptCmd, now_ms: u64) {
        if self.sessions.contains_key(&cmd.session_id) { return; }
        let (summary, sf) = self.mtp.get_session_meta(&cmd.session_id).ok().flatten().map_or_else(|| {
            let s = SessionSummary {
                session_id: cmd.session_id.clone(), root_id: cmd.root_id.clone(), repo_root: cmd.repo_root.clone(),
                cwd: cmd.cwd.clone(), title: cmd.title_hint.clone(), temperature: SessionTemperature::Hot,
                worker_mode: cmd.mode, turn_count: 0, last_activity_ms: now_ms as i64, start_meta: cmd.start_meta.clone(),
            };
            let _ = self.mtp.upsert_session_meta(&s, None);
            (s, None)
        }, |m| (m.summary, m.session_file));
        self.sessions.insert(cmd.session_id.clone(), SessionActor::new(summary, sf, now_ms));
    }

    fn on_send_prompt(&mut self, cmd: SendPromptCmd, now_ms: u64) {
        let sid = cmd.session_id.clone();
        self.ensure_session_actor(&cmd, now_ms);
        let _ = self.mtp.set_setting("last_active_session_id", &sid);
        if let Ok(mut c) = self.cache.write() { c.last_active_session_id = Some(sid.clone()); }
        let Some(sess) = self.sessions.get_mut(&sid) else { return; };
        if !sess.enqueue_prompt(cmd) { return; }
        let ro = sess.external_read_only;
        self.publish_session(&sid, !ro);
        if !ro { self.pump_session(&sid, now_ms); }
    }

    fn on_abort_turn(&mut self, sid: &str, reason: &str, now_ms: u64) {
        let Some(sess) = self.sessions.get_mut(sid) else { return; };
        let _ = sess.ops.cancel_queued_prompts();
        let active = sess.observed.is_hot() && (matches!(sess.ops.in_flight(), Some(SessionOp::SendPrompt(_))) || sess.live_tail.is_some());
        let closed = sess.approvals.fail_close_all();
        sess.last_activity_ms = now_ms;
        if active {
            if let Some(tail) = &mut sess.live_tail { tail.abort_requested = true; }
            if let Some(c) = sess.observed.worker_binding().and_then(|(w, _)| self.workers.get_connected(w).ok()) {
                for item in closed { let _ = c.send_async_rpc("resolve_approval", sid, json!({ "sessionId": sid, "requestId": item.request_id, "approved": false, "scope": "deny" })); }
                let _ = c.send_async_rpc("abort_turn", sid, json!({ "sessionId": sid, "reason": reason }));
            }
            self.publish_session(sid, false);
        } else {
            sess.live_tail = None;
            self.publish_session(sid, true);
        }
    }

    fn on_resolve_approval(&mut self, cmd: ResolveApprovalCmd, now_ms: u64) {
        let sid = cmd.session_id.clone();
        let Some(sess) = self.sessions.get_mut(&sid) else { return; };
        let wid = sess.observed.worker_binding().map(|(w, _)| w.to_string());
        if sess.approvals.resolve(&cmd, None).is_ok() {
            let approved = cmd.approved && cmd.scope != ApprovalScope::Deny;
            if let Some(c) = wid.as_deref().and_then(|w| self.workers.get_connected(w).ok()) {
                let _ = c.send_async_rpc("resolve_approval", &sid, json!({ "sessionId": sid, "requestId": cmd.request_id, "approved": approved, "scope": approval_scope_str(cmd.scope) }));
            }
            sess.last_activity_ms = now_ms;
            self.publish_session(&sid, true);
        }
    }

    fn send_auth_rpc(&mut self, sid: &str, live_method: &str, probe_method: &str, mut params: Value, allow_probe: bool, now_ms: u64) {
        let Some(cfg) = self.runtime_config.clone() else { return; };
        if let Some(c) = self.sessions.get(sid).and_then(|s| s.observed.worker_binding()).and_then(|(w, _)| self.workers.get_connected(w).ok()) {
            let _ = c.send_async_rpc(live_method, sid, params); return;
        }
        if !allow_probe { return; }
        let (wid, inc) = self.pool.acquire_probe_worker(now_ms);
        if self.ensure_worker_spawned(&wid, inc, &cfg).is_ok() {
            if let Ok(c) = self.workers.get_connected(&wid) {
                params["agentDir"] = json!(cfg.agent_dir);
                if cfg.persistent_auth { params["authFile"] = json!(cfg.agent_dir.join("auth.db")); }
                let _ = c.send_async_rpc(probe_method, sid, params);
            }
        }
    }

    fn on_configure_auth(&mut self, sid: &str, auth: AuthConfigInput, now_ms: u64) {
        if !auth.is_valid() {
            self.set_auth_status(AuthStatus { configured: false, provider: None, model_id: None, reason: Some("提供商和 API Key 不能为空".into()) });
            return;
        }
        let mut p = json!({ "sessionId": sid, "provider": auth.provider, "apiKey": auth.api_key });
        if let Some(m) = auth.model_id { p["modelId"] = json!(m); }
        let persistent = self.runtime_config.as_ref().is_some_and(|c| c.persistent_auth);
        self.send_auth_rpc(sid, "configure_auth", "configure_auth", p, persistent, now_ms);
    }

    fn on_reconcile_session(&mut self, sid: &str) {
        self.circuit_breaker_tripped = false; self.crash_timestamps.clear();
        if let Some(sess) = self.sessions.get_mut(sid) {
            sess.needs_reconcile = false; sess.disconnect_reason = None; sess.last_error = None;
            if matches!(sess.observed, ObservedState::Disconnected { .. }) {
                sess.observed = ObservedState::ColdMtp; sess.summary.temperature = SessionTemperature::ColdMtp;
                let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
            }
            self.publish_session(sid, true);
        }
        self.on_sync_external_jsonl(sid);
    }

    fn on_sync_external_jsonl(&mut self, sid: &str) {
        let Ok(Some(meta)) = self.mtp.get_session_meta(sid) else { return; };
        let sf = meta.session_file.or_else(|| self.sessions.get(sid).and_then(|s| s.session_file.clone()));
        let Some(sf) = sf.as_deref() else { return; };
        let Ok(start_seq) = self.mtp.next_entry_seq(sid) else { return; };
        if jsonl_sync::sync_external_jsonl_to_writer(&mut self.mtp, sid, Path::new(sf), meta.synced_bytes, meta.synced_mtime_ms, start_seq).is_ok_and(|n| n > 0) {
            if let Some(s) = self.sessions.get_mut(sid) { if let Ok(Some(u)) = self.mtp.get_session_meta(sid) { s.summary = u.summary; } }
            self.publish_session(sid, true);
        }
    }

    fn pump_all_sessions(&mut self, now_ms: u64) {
        for sid in self.sessions.keys().cloned().collect::<Vec<_>>() { self.pump_session(&sid, now_ms); }
    }

    fn pump_session(&mut self, sid: &str, now_ms: u64) {
        loop {
            let Some(op) = self.sessions.get(sid).and_then(|s| s.ops.in_flight().is_none().then(|| s.ops.peek_next().cloned()).flatten()) else { return; };
            match op {
                SessionOp::Hydrate { root_id, repo_root, cwd, title, mode, start_meta } => {
                    if !self.pump_hydrate(sid, root_id, repo_root, cwd, title, mode, start_meta, now_ms) { return; }
                }
                SessionOp::SendPrompt(cmd) => {
                    let valid_binding = self.sessions.get(sid).and_then(|s| s.observed.worker_binding()).filter(|(w, i)| self.pool.is_current_incarnation(w, *i)).map(|(w, _)| w.to_string());
                    let Some(wid) = valid_binding else {
                        if let Some(s) = self.sessions.get_mut(sid) {
                            s.observed = ObservedState::ColdMtp;
                            if let DesiredState::Hot { root_id, repo_root, cwd, title, mode, start_meta } = s.desired.clone() {
                                s.ops.push_front(SessionOp::Hydrate { root_id, repo_root, cwd, title, mode, start_meta });
                                continue;
                            }
                        }
                        return;
                    };
                    let Some(s) = self.sessions.get_mut(sid) else { return; };
                    if !s.observed.is_hot() { return; }
                    s.ops.start_next(); s.begin_live_turn(&cmd.request_id, &cmd.text, now_ms);
                    if let Some(c) = self.runtime_config.is_some().then(|| self.workers.get_connected(&wid).ok()).flatten() {
                        let mut p = json!({ "sessionId": sid, "requestId": cmd.request_id, "clientTurnId": cmd.request_id, "text": cmd.text });
                        if let Some(m) = cmd.model_override { p["modelOverride"] = json!(m); }
                        let _ = c.send_async_rpc("send_prompt", sid, p);
                    }
                    self.publish_session(sid, true);
                    return;
                }
                SessionOp::EvictCold { force, .. } => {
                    let Some(s) = self.sessions.get_mut(sid) else { return; };
                    let Some((wid, _)) = s.observed.worker_binding().map(|(w, i)| (w.to_string(), i)) else {
                        s.ops.start_next(); s.mark_cold(); let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                        self.publish_session(sid, false); continue;
                    };
                    if self.runtime_config.is_some() {
                        s.ops.start_next();
                        if let Ok(c) = self.workers.get_connected(&wid) { let _ = c.send_async_rpc("evict_cold", sid, json!({ "sessionId": sid, "force": force })); }
                        return;
                    }
                    s.ops.start_next(); s.mark_cold(); self.pool.release_session(&wid, sid, now_ms);
                    let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                    self.publish_session(sid, false);
                }
                SessionOp::Remove => {
                    if let Some(mut s) = self.sessions.remove(sid) {
                        let _ = s.approvals.fail_close_all();
                        if let Some((wid, _)) = s.observed.worker_binding() { self.pool.release_session(wid, sid, now_ms); }
                    }
                    self.publish_session(sid, true); return;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn pump_hydrate(&mut self, sid: &str, root_id: String, repo_root: String, cwd: String, title: String, mode: WorkerMode, start_meta: Option<omp_protocol::SessionStartMeta>, now_ms: u64) -> bool {
        let sf = self.sessions.get(sid).and_then(|s| s.session_file.clone());
        if self.pool.is_session_draining(sid, sf.as_deref()) { return false; }
        if self.circuit_breaker_tripped {
            if let Some(s) = self.sessions.get_mut(sid) { s.ops.clear_all(); s.last_error = Some("Worker 连续异常退出触发熔断（60s 内 ≥ 2 次），请重连恢复".into()); }
            self.publish_session(sid, false); return false;
        }
        if probe_external_session_lease(sf.as_deref(), &self.workers.active_pids()) {
            if let Some(s) = self.sessions.get_mut(sid) {
                s.ops.clear_all(); s.external_read_only = true;
                s.last_error = Some(format!("会话「{sid}」的 .jsonl 租约正被其他 OS 进程持有，已进入只读模式"));
            }
            self.publish_session(sid, false); return false;
        }
        if mode == WorkerMode::FullRepo {
            if let FullRepoPlan::EvictAndReuse { evict_sessions, .. } = self.pool.plan_full_repo_placement(&repo_root, sid, |o| self.sessions.get(o).is_some_and(SessionActor::is_busy_for_eviction)) {
                if let Some(prior_sid) = evict_sessions.into_iter().next() {
                    if let Some(p) = self.sessions.get_mut(&prior_sid) { if !p.ops.has_queued_or_inflight() { p.ops.push(SessionOp::EvictCold { force: false, reason: "same_repo_reuse".into() }); } }
                    self.pump_session(&prior_sid, now_ms);
                    if self.sessions.get(&prior_sid).is_some_and(|p| p.observed.is_hot()) { return false; }
                }
            }
        }
        let placed = self.pool.place_session(&repo_root, sid, mode == WorkerMode::FullRepo, now_ms);
        if let Some(sf_str) = sf.as_deref() { self.pool.note_session_file(&placed.worker_id, sf_str); }
        self.update_telemetry(None);
        if let Some(cfg) = self.runtime_config.clone() {
            if let Err(err) = self.ensure_worker_spawned(&placed.worker_id, placed.incarnation, &cfg) {
                self.pool.release_session(&placed.worker_id, sid, now_ms);
                if let Some(s) = self.sessions.get_mut(sid) { s.ops.clear_all(); s.last_error = Some(err); }
                self.publish_session(sid, false); return false;
            }
            let Some(s) = self.sessions.get_mut(sid) else { return false; };
            s.ops.start_next(); s.observed = ObservedState::Hydrating { worker_id: placed.worker_id.clone(), incarnation: placed.incarnation };
            let spec = omp_protocol::OpenSessionSpec { session_id: sid.to_string(), root_id, repo_root, cwd, session_file: sf, mode, title, read_only: false, start_meta };
            if let Ok(c) = self.workers.get_connected(&placed.worker_id) { let _ = c.send_async_rpc("open_session", sid, build_open_params(&cfg, &spec, false)); }
            self.publish_session(sid, false); return false;
        }
        let Some(s) = self.sessions.get_mut(sid) else { return false; };
        s.ops.start_next(); s.mark_hot(placed.worker_id, placed.incarnation, false);
        let _ = self.mtp.update_temperature(sid, SessionTemperature::Hot);
        self.publish_session(sid, false); true
    }

    fn handle_fenced_inbound(&mut self, env: FencedInbound, now_ms: u64) {
        let is_disc = matches!(env.payload, WorkerInbound::Disconnected { .. });
        if !self.pool.is_current_incarnation(&env.worker_id, env.incarnation) { return; }
        if !is_disc && !self.pool.record_inbound_seq(&env.worker_id, env.incarnation, env.seq, now_ms) { return; }
        match env.payload {
            WorkerInbound::RpcCompleted { method, session_id, result } => self.on_rpc_completed(&env.worker_id, env.incarnation, &method, &session_id, result, now_ms),
            WorkerInbound::TurnStarted { session_id, request_id, user_text, .. } => {
                if let Some(s) = self.sessions.get_mut(&session_id) { s.begin_live_turn(&request_id, &user_text, now_ms); self.publish_session(&session_id, true); }
            }
            WorkerInbound::LiveDelta { session_id, request_id, block, body_text, .. } => {
                if let Some(s) = self.sessions.get_mut(&session_id) { s.apply_live_delta(&request_id, block, body_text, now_ms); self.publish_session(&session_id, false); }
            }
            WorkerInbound::EntryCommitted { session_id, mut entry, block_bodies, .. } => {
                if !self.mtp.has_entry(&session_id, &entry.entry_id).unwrap_or(false) {
                    if let Ok(next_seq) = self.mtp.next_entry_seq(&session_id) { entry.seq = next_seq; }
                }
                let _ = self.mtp.upsert_committed_entry(&entry, &block_bodies, self.blobs.lock().ok().as_deref());
                if let Some(s) = self.sessions.get_mut(&session_id) { s.on_entry_committed(&entry.role, &entry.blocks, entry.created_at_ms, now_ms); self.publish_session(&session_id, true); }
            }
            WorkerInbound::TurnCompleted { session_id, error, usage, .. } => {
                let rss = usage.as_ref().map(|u| u.host_rss_bytes);
                if let Some(s) = self.sessions.get_mut(&session_id) {
                    s.finish_live_turn(error, usage, now_ms);
                    if matches!(s.ops.in_flight(), Some(SessionOp::SendPrompt(_))) { s.ops.complete_in_flight(); }
                    self.publish_session(&session_id, true);
                }
                self.update_telemetry(rss); self.pump_session(&session_id, now_ms);
            }
            WorkerInbound::ApprovalRequested { session_id, request_id, tool_call_id, tool_name, summary, shell_command, allows_session_grant, requested_at_ms } => {
                if let Some(s) = self.sessions.get_mut(&session_id) {
                    s.approvals.insert(SessionPendingApproval {
                        session_id: session_id.clone(), worker_incarnation: env.incarnation, request_id, tool_call_id,
                        tool_name, compact_summary: summary, shell_command, allows_session_grant, requested_at_ms, window_shown_at_ms: HashMap::new(),
                    });
                    s.last_activity_ms = now_ms; self.publish_session(&session_id, true);
                }
            }
            WorkerInbound::Disconnected { reason } => self.on_worker_crash(&env.worker_id, env.incarnation, &reason, now_ms),
            WorkerInbound::Error { session_id, message } => {
                if let Some(s) = self.sessions.get_mut(&session_id) { s.last_error = Some(message); }
                self.publish_session(&session_id, false);
            }
        }
    }

    fn on_rpc_completed(&mut self, worker_id: &str, inc: u64, method: &str, sid: &str, res: Result<Value, String>, now_ms: u64) {
        match (method, res) {
            ("open_session", Ok(val)) => {
                if let Some(sf) = val.get("sessionFile").and_then(Value::as_str) {
                    self.pool.note_session_file(worker_id, sf);
                    if let Some(s) = self.sessions.get_mut(sid) { s.session_file = Some(sf.to_string()); let _ = self.mtp.upsert_session_meta(&s.summary, Some(sf)); }
                }
                if let Some(auth_v) = val.get("auth").filter(|v| v.is_object()) { self.set_auth_status(parse_auth_status(auth_v)); }
                let ro = val.get("readOnly").and_then(Value::as_bool) == Some(true);
                if let Some(s) = self.sessions.get_mut(sid) { s.mark_hot(worker_id.to_string(), inc, ro); }
                let _ = self.mtp.update_temperature(sid, SessionTemperature::Hot);
                self.publish_session(sid, true); self.pump_session(sid, now_ms);
            }
            ("open_session", Err(err)) => {
                self.pool.release_session(worker_id, sid, now_ms);
                if let Some(s) = self.sessions.get_mut(sid) {
                    if is_lease_lock_error_msg(&err) { s.external_read_only = true; }
                    s.observed = ObservedState::ColdMtp; s.ops.clear_all(); s.last_error = Some(err);
                }
                self.publish_session(sid, false);
            }
            ("evict_cold", Ok(val)) if val.get("ok").and_then(Value::as_bool) == Some(true) => {
                self.pool.release_session(worker_id, sid, now_ms);
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.mark_cold(); let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                    if let Some(sf) = s.session_file.as_deref() {
                        if let Ok(m) = std::fs::metadata(sf) {
                            let mt = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
                            let _ = self.mtp.update_session_sync_cursor(sid, Some(sf), m.len(), mt);
                        }
                    }
                }
                self.publish_session(sid, true); self.pump_all_sessions(now_ms);
            }
            ("evict_cold", _) => { if let Some(s) = self.sessions.get_mut(sid) { if matches!(s.ops.in_flight(), Some(SessionOp::EvictCold { .. })) { s.ops.complete_in_flight(); } } }
            ("probe_auth" | "check_auth" | "configure_auth", Ok(val)) => self.set_auth_status(parse_auth_status(&val)),
            ("probe_auth" | "check_auth" | "configure_auth", Err(err)) => self.set_auth_status(AuthStatus { configured: false, provider: None, model_id: None, reason: Some(err) }),
            ("get_session_history", Ok(hist)) if self.mtp.reconcile_history_entries(sid, &hist, now_ms as i64).is_ok() => {
                if let Some(s) = self.sessions.get_mut(sid) { s.needs_reconcile = false; s.disconnect_reason = None; }
                self.publish_session(sid, false);
            }
            ("send_prompt", Err(err)) => {
                if let Some(s) = self.sessions.get_mut(sid) {
                    if is_lease_lock_error_msg(&err) { s.external_read_only = true; }
                    s.finish_live_turn(Some(err), None, now_ms);
                    if matches!(s.ops.in_flight(), Some(SessionOp::SendPrompt(_))) { s.ops.complete_in_flight(); }
                }
                self.publish_session(sid, true); self.pump_session(sid, now_ms);
            }
            (_, Err(err)) => {
                if let Some(s) = self.sessions.get_mut(sid) { s.last_error = Some(err); if s.ops.in_flight().is_some() { s.ops.complete_in_flight(); } }
                self.publish_session(sid, false);
            }
            _ => {}
        }
    }

    fn on_worker_crash(&mut self, worker_id: &str, inc: u64, reason: &str, now_ms: u64) {
        self.pool.retire_worker(worker_id);
        let _ = self.workers.take_client(worker_id);
        self.crash_timestamps.push_back(now_ms);
        while self.crash_timestamps.front().is_some_and(|&t| now_ms.saturating_sub(t) > self.reaper.crash_window_ms) { self.crash_timestamps.pop_front(); }
        if self.crash_timestamps.len() >= 2 { self.circuit_breaker_tripped = true; }
        let affected: Vec<String> = self.sessions.iter().filter(|(_, s)| s.observed.worker_binding() == Some((worker_id, inc))).map(|(id, _)| id.clone()).collect();
        for sid in affected {
            if let Some(s) = self.sessions.get_mut(&sid) { s.mark_disconnected(inc, reason); }
            self.publish_session(&sid, false);
        }
        self.update_telemetry(if self.pool.worker_count() == 0 { Some(0) } else { None });
        self.hub.notify(SupervisorNotification::SessionsListChanged);
    }

    fn run_idle_reaper(&mut self, now_ms: u64) {
        let sids: Vec<String> = self.sessions.keys().cloned().collect();
        for sid in sids {
            let mut changed = false;
            if let Some(s) = self.sessions.get_mut(&sid) {
                let expired = s.approvals.fail_close_expired(now_ms, self.reaper.approval_timeout_ms);
                if !expired.is_empty() {
                    if let Some(c) = s.observed.worker_binding().and_then(|(w, _)| self.workers.get_connected(w).ok()) {
                        for item in expired { let _ = c.send_async_rpc("resolve_approval", &sid, json!({ "sessionId": sid, "requestId": item.request_id, "approved": false, "scope": "deny" })); }
                    }
                    changed = true;
                }
                if s.observed.is_hot() && !s.is_busy_for_eviction() && now_ms.saturating_sub(s.last_activity_ms) >= self.reaper.session_idle_evict_ms {
                    s.ops.push(SessionOp::EvictCold { force: false, reason: "idle_180s".into() }); changed = true;
                }
            }
            if changed { self.publish_session(&sid, false); self.pump_session(&sid, now_ms); }
        }
        let to_drain: Vec<String> = self.pool.active_workers().into_iter().filter(|w| {
            let thresh = if w.is_probe { self.reaper.probe_idle_shutdown_ms } else { self.reaper.worker_idle_shutdown_ms };
            w.active_sessions.is_empty() && now_ms.saturating_sub(w.last_used_ms) >= thresh
        }).map(|w| w.worker_id.clone()).collect();
        for wid in to_drain { self.begin_drain_worker(&wid); }
        self.drain_handles.retain(|h| !h.is_finished());
    }

    fn begin_drain_worker(&mut self, worker_id: &str) {
        let Some((inc, _)) = self.pool.mark_draining(worker_id) else { return; };
        if let Some(mut client) = self.workers.take_client(worker_id) {
            let (sig_tx, wid) = (self.sig_tx.clone(), worker_id.to_string());
            if let Ok(h) = thread::Builder::new().name(format!("omp-drain-{wid}")).spawn(move || {
                let _ = client.shutdown_graceful();
                let _ = sig_tx.send(ActorSignal::WorkerSettled { worker_id: wid, incarnation: inc });
            }) { self.drain_handles.push(h); } else { self.pool.settle_draining_worker(worker_id, inc); }
        } else { self.pool.settle_draining_worker(worker_id, inc); }
        self.update_telemetry(if self.pool.worker_count() == 0 { Some(0) } else { None });
    }

    fn ensure_worker_spawned(&mut self, wid: &str, inc: u64, cfg: &WorkerRuntimeConfig) -> Result<(), String> {
        if let Some(pid) = self.workers.ensure_spawned(wid, inc, cfg, self.max_lsp, Some(self.inbound_tx.clone()), Arc::clone(&self.blobs))? {
            let _ = self.pool.set_worker_pid(wid, pid);
            self.update_telemetry(None);
        }
        Ok(())
    }

    fn publish_session(&self, sid: &str, list_changed: bool) { self.hub.publish_session(&self.cache, sid, self.sessions.get(sid).map(SessionActor::to_cached_state), list_changed); }
    fn set_auth_status(&mut self, auth: AuthStatus) {
        if auth.configured || auth.provider.is_some() {
            if let Ok(j) = serde_json::to_string(&auth) { let _ = self.mtp.set_setting("last_auth_status", &j); }
        }
        self.last_auth = auth.clone(); self.hub.publish_auth(&self.cache, auth);
    }
    fn update_telemetry(&self, rss_override: Option<u64>) { self.hub.publish_telemetry(&self.cache, self.pool.worker_count(), rss_override); }
}

fn now_ms_u64() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
