#![allow(dead_code)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex, mpsc};

use omp_app::OmpAppShell;
use omp_protocol::{
    AbortTurnCmd, ApprovalScope, AuthConfigInput, AuthStatus, CommittedEntry, LiveTailSnapshot,
    PendingApprovalView, RenderBlock, ResolveApprovalCmd, SendPromptCmd, SessionActivityState,
    SessionListItem, SessionSummary, SessionTemperature, SessionViewSnapshot, SupervisorCommand,
    SupervisorNotification, SwitchGate, UsageSnapshot, WorkerMode,
};
use omp_supervisor::{
    ApprovalError, ApprovalStore, FrontendWaker, SessionPendingApproval, SqliteError,
    SupervisorFrontendBoundary,
};
use rune::{Env, Runtime};

/// Exercise the same native adapter and entry point as the desktop package.
pub fn worker_paths() -> (std::path::PathBuf, std::path::PathBuf) {
    use std::path::PathBuf;
    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("canonicalize repo root");
    // Only take binaries from the bundle. The profile, model and workspaces stay isolated.
    if let Some(path) = std::env::var_os("OMP_TEST_PORTABLE_ROOT") {
        let pkg = PathBuf::from(path);
        assert!(pkg.is_absolute() && omp_supervisor::worker_client::portable_worker_entry(&pkg).is_some());
        assert!(std::env::var_os("OMP_WORKER_CLI").is_none(), "worker override would invalidate the package test");
        (pkg.clone(), pkg.join("runtime/native"))
    } else {
        let native = repo_root.join("vendor/oh-my-pi/packages/natives/native");
        assert!(native.join("pi_natives.win32-x64.node").is_file(), "missing native addon at {}", native.display());
        (repo_root, native)
    }
}

#[derive(Default)]
pub struct MockBackendState {
    pub conversation: HashMap<String, omp_protocol::ConversationView>,
    pub sessions: Vec<SessionListItem>,
    pub committed: HashMap<String, Vec<CommittedEntry>>,
    pub block_bodies: HashMap<String, String>,
    pub live_tails: HashMap<String, LiveTailSnapshot>,
    pub approvals: HashMap<String, ApprovalStore>,
    pub external_read_only: HashMap<String, bool>,
    pub needs_reconcile: HashMap<String, bool>,
    pub disconnect_reason: HashMap<String, Option<String>>,
    pub last_error: HashMap<String, Option<String>>,
    pub usage: HashMap<String, UsageSnapshot>,
    pub last_active_session_id: Option<String>,
    pub session_files: HashMap<String, String>,
    pub auth: AuthStatus,
    pub host_rss_bytes: u64,
    pub active_workers: usize,
    pub disconnected: HashMap<String, bool>,
    pub fail_auth_once: Option<String>,
    pub commands: Vec<SupervisorCommand>,
    pub prompt_calls: Vec<SendPromptCmd>,
    pub defer_admission: bool,
    pub abort_calls: Vec<AbortTurnCmd>,
    pub auth_configs: Vec<AuthConfigInput>,
    pub approval_resolutions: Vec<ResolveApprovalCmd>,
    pub reconcile_calls: Vec<String>,
    pub defer_reconcile: bool,
    pub read_view_calls: Vec<String>,
    pub shutdown_count: usize,
    pub active_gates: HashMap<String, SwitchGate>,
    pub subscribers: Vec<mpsc::Sender<SupervisorNotification>>,
    pub wakers: Vec<FrontendWaker>,
}

impl MockBackendState {
    pub fn notify(&mut self, note: SupervisorNotification) {
        self.subscribers.retain(|tx| tx.send(note.clone()).is_ok());
        for w in &self.wakers {
            w();
        }
    }

    pub fn upsert_summary(&mut self, summary: SessionSummary, activity: SessionActivityState, is_hot: bool) {
        if let Some(item) = self.sessions.iter_mut().find(|s| s.summary.session_id == summary.session_id) {
            item.summary = summary;
            item.activity = activity;
            item.is_hot = is_hot;
        } else {
            self.sessions.insert(0, SessionListItem { summary, activity, is_hot });
        }
    }

    pub fn set_activity(&mut self, sid: &str, activity: SessionActivityState) {
        if let Some(item) = self.sessions.iter_mut().find(|s| s.summary.session_id == sid) {
            item.activity = activity;
        }
    }

    pub fn emit_turn_started(&mut self, sid: &str, request_id: &str, user_text: &str) {
        self.live_tails.insert(sid.to_string(), LiveTailSnapshot {
            in_flight_request_id: Some(request_id.to_string()),
            pending_user_text: Some(user_text.to_string()),
            streaming_role: Some("assistant".into()),
            blocks: Vec::new(),
            block_bodies: HashMap::new(),
            abort_requested: false,
        });
        self.set_activity(sid, SessionActivityState::Streaming);
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn emit_live_delta(&mut self, sid: &str, request_id: &str, block: RenderBlock, body_text: Option<String>) {
        let tail = self.live_tails.entry(sid.to_string()).or_insert_with(|| LiveTailSnapshot {
            in_flight_request_id: Some(request_id.to_string()),
            pending_user_text: None,
            streaming_role: Some("assistant".into()),
            blocks: Vec::new(),
            block_bodies: HashMap::new(),
            abort_requested: false,
        });
        tail.upsert_block(block, body_text);
        self.set_activity(sid, SessionActivityState::Streaming);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn emit_committed_entry(&mut self, sid: &str, entry: CommittedEntry, bodies: HashMap<String, String>) {
        if let Some(tail) = self.live_tails.get_mut(sid) {
            if entry.role == "user" {
                tail.pending_user_text = None;
            } else if entry.role == "assistant" {
                tail.blocks.clear();
                tail.block_bodies.clear();
            }
        }
        self.block_bodies.extend(bodies);
        self.committed.entry(sid.to_string()).or_default().push(entry);
        if let Some(item) = self.sessions.iter_mut().find(|s| s.summary.session_id == sid) {
            item.summary.turn_count = item.summary.turn_count.saturating_add(1);
        }
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn emit_turn_completed(&mut self, sid: &str, error: Option<String>, usage: Option<UsageSnapshot>) {
        self.live_tails.remove(sid);
        if let Some(u) = usage {
            self.usage.insert(sid.to_string(), u);
        }
        if let Some(err) = error {
            self.last_error.insert(sid.to_string(), Some(err.clone()));
            self.set_activity(sid, SessionActivityState::Error { message: err });
        } else if self.approvals.get(sid).is_some_and(|a| !a.is_empty()) {
            let count = self.approvals.get(sid).map_or(0, ApprovalStore::len) as u32;
            self.set_activity(sid, SessionActivityState::AwaitingApproval { count });
        } else {
            self.set_activity(sid, SessionActivityState::Idle);
        }
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn submit_approval(
        &mut self,
        sid: &str,
        incarnation: u64,
        request_id: &str,
        tool_call_id: &str,
        tool_name: &str,
        summary: &str,
        shell_command: Option<String>,
        shown_window_id: Option<&str>,
        shown_at_ms: u64,
    ) {
        let mut window_shown_at_ms = HashMap::new();
        if let Some(wid) = shown_window_id {
            window_shown_at_ms.insert(wid.to_string(), shown_at_ms);
        }
        let store = self.approvals.entry(sid.to_string()).or_default();
        store.insert(SessionPendingApproval {
            session_id: sid.to_string(),
            worker_incarnation: incarnation,
            request_id: request_id.to_string(),
            tool_call_id: tool_call_id.to_string(),
            tool_name: tool_name.to_string(),
            compact_summary: summary.to_string(),
            shell_command,
            allows_session_grant: false,
            requested_at_ms: shown_at_ms,
            window_shown_at_ms,
        });
        let count = store.len() as u32;
        self.set_activity(sid, SessionActivityState::AwaitingApproval { count });
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn finish_reconcile(&mut self, session_id: String) {
        self.disconnected.insert(session_id.clone(), false);
        self.needs_reconcile.insert(session_id.clone(), false);
        self.disconnect_reason.insert(session_id.clone(), None);
        self.set_activity(&session_id, SessionActivityState::Idle);
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id });
    }

    pub fn emit_disconnected(&mut self, sid: &str, reason: &str) {
        self.disconnected.insert(sid.to_string(), true);
        self.needs_reconcile.insert(sid.to_string(), true);
        self.disconnect_reason.insert(sid.to_string(), Some(reason.to_string()));
        self.live_tails.remove(sid);
        if let Some(a) = self.approvals.get_mut(sid) {
            let _ = a.fail_close_all();
        }
        self.set_activity(sid, SessionActivityState::Disconnected { reason: reason.to_string() });
        self.notify(SupervisorNotification::SessionsListChanged);
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }
}

#[derive(Clone)]
pub struct LoopbackSupervisor {
    pub shared: Arc<Mutex<MockBackendState>>,
}

impl LoopbackSupervisor {
    pub fn new(configured: bool) -> (Self, Arc<Mutex<MockBackendState>>) {
        let mut st = MockBackendState::default();
        st.auth = if configured {
            AuthStatus {
                configured: true,
                provider: Some("anthropic".into()),
                model_id: Some("claude-sonnet-4-5".into()),
                reason: None,
            }
        } else {
            AuthStatus {
                configured: false,
                provider: None,
                model_id: None,
                reason: Some("未检测到可用凭据".into()),
            }
        };
        let shared = Arc::new(Mutex::new(st));
        (Self { shared: Arc::clone(&shared) }, shared)
    }

    fn pending_views_for(st: &MockBackendState, sid: &str) -> Vec<PendingApprovalView> {
        st.approvals.get(sid).map(ApprovalStore::views).unwrap_or_default()
    }
}

impl SupervisorFrontendBoundary for LoopbackSupervisor {
    fn list_session_items(&self, limit: usize) -> Result<Vec<SessionListItem>, SqliteError> {
        let st = self.shared.lock().unwrap();
        Ok(st.sessions.iter().take(limit).cloned().collect())
    }

    fn get_session_view(&self, session_id: &str, tail_entries: usize) -> Result<SessionViewSnapshot, SqliteError> {
        let mut st = self.shared.lock().unwrap();
        st.read_view_calls.push(session_id.to_string());
        let item = st.sessions.iter().find(|s| s.summary.session_id == session_id).cloned();
        let entries = st.committed.get(session_id).cloned().unwrap_or_default();
        let start = entries.len().saturating_sub(tail_entries);
        let tail = entries[start..].to_vec();
        let mut block_bodies = HashMap::new();
        for e in &tail {
            for b in &e.blocks {
                if let Some(body) = st.block_bodies.get(&b.block_id) {
                    block_bodies.insert(b.block_id.clone(), body.clone());
                }
            }
        }
        let pending_approvals = Self::pending_views_for(&st, session_id);
        let activity = item.as_ref().map(|i| i.activity.clone()).unwrap_or(SessionActivityState::Idle);
        Ok(SessionViewSnapshot {
            conversation:st.conversation.get(session_id).cloned().unwrap_or_default(),
            summary: item.map(|i| i.summary),
            committed_entries: tail,
            block_bodies,
            live_tail: st.live_tails.get(session_id).cloned(),
            pending_approvals,
            activity,
            external_read_only: st.external_read_only.get(session_id).copied().unwrap_or(false),
            needs_reconcile: st.needs_reconcile.get(session_id).copied().unwrap_or(false),
            disconnect_reason: st.disconnect_reason.get(session_id).cloned().flatten(),
            usage: st.usage.get(session_id).cloned().unwrap_or_default(),
            last_error: st.last_error.get(session_id).cloned().flatten(),
        })
    }

    fn last_active_session_id(&self) -> Result<Option<String>, SqliteError> {
        Ok(self.shared.lock().unwrap().last_active_session_id.clone())
    }

    fn session_file_for(&self, session_id: &str) -> Result<Option<String>, SqliteError> {
        Ok(self.shared.lock().unwrap().session_files.get(session_id).cloned())
    }

    fn auth_status(&self) -> AuthStatus {
        self.shared.lock().unwrap().auth.clone()
    }

    fn host_telemetry(&self) -> (u64, usize) {
        let st = self.shared.lock().unwrap();
        (st.host_rss_bytes, st.active_workers)
    }

    fn send_command(&self, cmd: SupervisorCommand) -> Result<(), String> {
        let mut st = self.shared.lock().unwrap();
        st.commands.push(cmd.clone());
        match cmd {
            SupervisorCommand::SendPrompt(c) => {
                if st.external_read_only.get(&c.session_id).copied().unwrap_or(false) {
                    return Err("read-only".into());
                }
                if st.disconnected.get(&c.session_id).copied().unwrap_or(false) {
                    return Err("disconnected; reconcile required".into());
                }
                st.last_active_session_id = Some(c.session_id.clone());
                let exists = st.sessions.iter().any(|s| s.summary.session_id == c.session_id);
                if !exists {
                    st.upsert_summary(
                        SessionSummary {
                            session_id: c.session_id.clone(),
                            root_id: c.root_id.clone(),
                            repo_root: c.repo_root.clone(),
                            cwd: c.cwd.clone(),
                            title: c.title_hint.clone(),
                            temperature: SessionTemperature::Hot,
                            worker_mode: c.mode,
                            turn_count: 0,
                            last_activity_ms: 1_700_000_000_000,
                            start_meta: c.start_meta.clone(),
                        },
                        SessionActivityState::Streaming,
                        true,
                    );
                } else {
                    st.set_activity(&c.session_id, SessionActivityState::Streaming);
                }
                st.live_tails.insert(c.session_id.clone(), LiveTailSnapshot {
                    in_flight_request_id: Some(c.request_id.clone()),
                    pending_user_text: Some(c.text.clone()),
                    streaming_role: Some("assistant".into()),
                    blocks: Vec::new(),
                    block_bodies: HashMap::new(),
                    abort_requested: false,
                });
                let sid = c.session_id.clone();
                if !st.defer_admission {
                    st.notify(SupervisorNotification::PromptAdmission {
                        session_id: sid.clone(), request_id: c.request_id.clone(), blocked: false,
                    });
                }
                st.prompt_calls.push(c);
                st.notify(SupervisorNotification::SessionsListChanged);
                st.notify(SupervisorNotification::SessionViewChanged { session_id: sid });
                Ok(())
            }
            SupervisorCommand::AbortTurn(c) => {
                st.abort_calls.push(c.clone());
                st.emit_turn_completed(&c.session_id, None, None);
                Ok(())
            }
            SupervisorCommand::ResolveApproval(c) => {
                let active_gate = st.active_gates.get(&c.session_id).cloned();
                let store = st.approvals.get_mut(&c.session_id).ok_or_else(|| {
                    ApprovalError::UnknownRequest(c.request_id.clone()).to_string()
                })?;
                store.resolve(&c, active_gate.as_ref()).map_err(|e| e.to_string())?;
                let sid = c.session_id.clone();
                let remaining = store.len() as u32;
                st.approval_resolutions.push(c);
                let next_act = if remaining > 0 {
                    SessionActivityState::AwaitingApproval { count: remaining }
                } else if st.live_tails.contains_key(&sid) {
                    SessionActivityState::Streaming
                } else {
                    SessionActivityState::Idle
                };
                st.set_activity(&sid, next_act);
                st.notify(SupervisorNotification::SessionsListChanged);
                st.notify(SupervisorNotification::SessionViewChanged { session_id: sid });
                Ok(())
            }
            SupervisorCommand::ProbeAuth { .. } => {
                let auth = st.auth.clone();
                st.notify(SupervisorNotification::AuthStatusChanged { auth });
                Ok(())
            }
            SupervisorCommand::ConfigureAuth { auth, .. } => {
                if let Some(err) = st.fail_auth_once.take() {
                    return Err(err);
                }
                if !auth.is_valid() {
                    return Err("invalid auth".into());
                }
                st.auth_configs.push(auth.clone());
                st.auth = AuthStatus {
                    configured: true,
                    provider: Some(auth.provider),
                    model_id: auth.model_id,
                    reason: None,
                };
                let updated = st.auth.clone();
                st.notify(SupervisorNotification::AuthStatusChanged { auth: updated });
                Ok(())
            }
            SupervisorCommand::ReconcileSession { session_id } => {
                st.reconcile_calls.push(session_id.clone());
                if !st.defer_reconcile { st.finish_reconcile(session_id); }
                Ok(())
            }
            SupervisorCommand::ClearSessionError { session_id } => {
                st.last_error.insert(session_id.clone(), None);
                st.notify(SupervisorNotification::SessionViewChanged { session_id });
                Ok(())
            }
            SupervisorCommand::ReopenForEdit { .. } | SupervisorCommand::Composer(_) | SupervisorCommand::Queue{..} | SupervisorCommand::SyncExternalJsonlHint { .. } => Ok(()),
            SupervisorCommand::Shutdown => {
                st.shutdown_count += 1;
                Ok(())
            }
        }
    }

    fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        let (tx, rx) = mpsc::channel();
        self.shared.lock().unwrap().subscribers.push(tx);
        rx
    }

    fn set_waker(&self, waker: Option<FrontendWaker>) {
        if let Some(w) = waker {
            self.shared.lock().unwrap().wakers.push(w);
        }
    }

    fn get_blob(&self, _blob_id: &str) -> Option<Vec<u8>> {
        None
    }

    fn shutdown(&self) -> Result<(), String> {
        self.shared.lock().unwrap().shutdown_count += 1;
        Ok(())
    }
}

pub fn launch_headless(shell: OmpAppShell) -> Runtime<OmpAppShell> {
    let mut rt = shell
        .into_app()
        .headless_runtime((1280.0, 820.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

pub fn has_text(rt: &Runtime<OmpAppShell>, needle: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.text.as_deref().is_some_and(|t| t.contains(needle)))
}

pub fn sample_summary(session_id: &str, root_id: &str, title: &str, temp: SessionTemperature, ts: i64) -> SessionSummary {
    SessionSummary {
        session_id: session_id.into(),
        root_id: root_id.into(),
        repo_root: format!("d:/repo-{root_id}"),
        cwd: format!("d:/repo-{root_id}"),
        title: title.into(),
        temperature: temp,
        worker_mode: WorkerMode::FullRepo,
        turn_count: 0,
        last_activity_ms: ts,
        start_meta: None,
    }
}

pub fn sample_item(summary: SessionSummary) -> SessionListItem {
    let is_hot = summary.temperature == SessionTemperature::Hot;
    SessionListItem {
        summary,
        activity: SessionActivityState::Idle,
        is_hot,
    }
}

pub struct IsoTempDir {
    path: std::path::PathBuf,
}

impl IsoTempDir {
    pub fn new(prefix: &str) -> Self {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let id = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("{prefix}{}-{id}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("create isolated temp dir");
        Self { path }
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }
}

impl Drop for IsoTempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

pub fn sample_approval_cmd(
    sid: &str,
    inc: u64,
    gate: SwitchGate,
    request_id: &str,
    tool_call_id: &str,
    approved: bool,
    shown_at_ms: u64,
    decided_at_ms: u64,
) -> ResolveApprovalCmd {
    ResolveApprovalCmd {
        session_id: sid.into(),
        worker_incarnation: inc,
        gate,
        request_id: request_id.into(),
        tool_call_id: tool_call_id.into(),
        approved,
        scope: if approved { ApprovalScope::AllowOnce } else { ApprovalScope::Deny },
        shown_at_ms,
        decided_at_ms,
    }
}
