use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock, mpsc};

use omp_protocol::{
    AuthStatus, LiveTailSnapshot, PendingApprovalView, SessionActivityState, SessionListItem,
    SessionSummary, SessionTemperature, SessionViewSnapshot, SupervisorCommand,
    SupervisorNotification, UsageSnapshot,
};

use crate::jsonl_sync;
use crate::mtp::MtpReader;
use crate::mtp_codec::{BlobStore, FencedInbound};
use crate::winsqlite::SqliteError;

#[derive(Debug, Clone)]
pub struct IdleReaperConfig {
    pub session_idle_evict_ms: u64,
    pub worker_idle_shutdown_ms: u64,
    pub probe_idle_shutdown_ms: u64,
    pub crash_window_ms: u64,
    pub approval_timeout_ms: u64,
    pub tick_interval_ms: u64,
}

impl Default for IdleReaperConfig {
    fn default() -> Self {
        Self {
            session_idle_evict_ms: 180_000,
            worker_idle_shutdown_ms: 60_000,
            probe_idle_shutdown_ms: 20_000,
            crash_window_ms: 60_000,
            approval_timeout_ms: 1_800_000,
            tick_interval_ms: 1_000,
        }
    }
}

pub(crate) enum ActorSignal {
    Command(SupervisorCommand),
    Inbound(FencedInbound),
    WorkerSettled { worker_id: String, incarnation: u64 },
    #[cfg(test)]
    MarkDrainingForTest(String),
    #[cfg(test)]
    AcquireProbeForTest,
    #[cfg(test)]
    Barrier(mpsc::Sender<()>),
}

/// Non-blocking Command Plane handle cloning an `mpsc::Sender` to `SupervisorActor`.
#[derive(Clone)]
pub struct CommandSink {
    tx: mpsc::Sender<ActorSignal>,
}

impl CommandSink {
    pub(crate) fn new(tx: mpsc::Sender<ActorSignal>) -> Self {
        Self { tx }
    }

    pub fn send(&self, cmd: SupervisorCommand) -> Result<(), String> {
        if matches!(cmd, SupervisorCommand::ResolveApproval(_)) {
            return Err("请从当前窗口的审批卡答复".into());
        }
        self.post(cmd)
    }

    pub fn submit_approval(&self, shown: &crate::ApprovalPresentation, cmd: omp_protocol::ResolveApprovalCmd) -> Result<(), String> {
        shown.validate(&cmd).map_err(|e| e.to_string())?;
        self.post(SupervisorCommand::ResolveApproval(cmd))
    }

    pub(crate) fn post(&self, cmd: SupervisorCommand) -> Result<(), String> {
        self.tx.send(ActorSignal::Command(cmd)).map_err(|_| "supervisor actor is closed".to_string())
    }

    #[cfg(test)]
    pub(crate) fn send_inbound_for_test(&self, env: FencedInbound) -> Result<(), String> {
        self.tx.send(ActorSignal::Inbound(env)).map_err(|_| "supervisor actor is closed".to_string())
    }

    #[cfg(test)]
    pub(crate) fn mark_draining_for_test(&self, worker_id: &str) {
        let _ = self.tx.send(ActorSignal::MarkDrainingForTest(worker_id.to_string()));
    }

    #[cfg(test)]
    pub(crate) fn settle_draining_for_test(&self, worker_id: &str, incarnation: u64) {
        let _ = self.tx.send(ActorSignal::WorkerSettled { worker_id: worker_id.to_string(), incarnation });
    }

    #[cfg(test)]
    pub(crate) fn acquire_probe_for_test(&self) {
        let _ = self.tx.send(ActorSignal::AcquireProbeForTest);
    }

    #[cfg(test)]
    pub(crate) fn flush_for_test(&self) {
        let (tx, rx) = mpsc::channel();
        if self.tx.send(ActorSignal::Barrier(tx)).is_ok() {
            let _ = rx.recv_timeout(std::time::Duration::from_secs(5));
        }
    }
}

#[derive(Debug, Clone)]
pub struct CachedSessionState {
    pub conversation: omp_protocol::ConversationView,
    pub summary: SessionSummary,
    pub is_hot: bool,
    pub activity: SessionActivityState,
    pub live_tail: Option<LiveTailSnapshot>,
    pub pending_approvals: Vec<PendingApprovalView>,
    pub external_read_only: bool,
    pub needs_reconcile: bool,
    pub disconnect_reason: Option<String>,
    pub usage: UsageSnapshot,
    pub last_error: Option<String>,
}

#[derive(Debug, Default)]
pub struct LiveStateCache {
    pub sessions: HashMap<String, CachedSessionState>,
    pub auth: AuthStatus,
    pub host_rss_bytes: u64,
    pub active_workers: usize,
    pub last_active_session_id: Option<String>,
}

#[derive(Default)]
pub struct NotificationHub {
    subscribers: Mutex<Vec<mpsc::Sender<SupervisorNotification>>>,
    primary_waker: Mutex<Option<crate::worker_client::FrontendWaker>>,
    extra_wakers: Mutex<Vec<crate::worker_client::FrontendWaker>>,
    windows: Mutex<Vec<std::sync::Weak<dyn Fn() + Send + Sync>>>,
}

impl NotificationHub {
    pub fn subscribe(&self) -> mpsc::Receiver<SupervisorNotification> {
        let (tx, rx) = mpsc::channel();
        if let Ok(mut subs) = self.subscribers.lock() {
            subs.push(tx);
        }
        rx
    }

    pub fn set_waker(&self, waker: Option<crate::worker_client::FrontendWaker>) {
        if let Ok(mut g) = self.primary_waker.lock() {
            *g = waker;
        }
    }

    pub fn add_waker(&self, waker: crate::worker_client::FrontendWaker) {
        if let Ok(mut g) = self.extra_wakers.lock() {
            g.push(waker);
        }
    }

    pub fn watch_window(&self, waker: &crate::FrontendWaker) {
        if let Ok(mut windows) = self.windows.lock() {
            let weak = Arc::downgrade(waker);
            windows.retain(|w| w.strong_count() > 0 && !w.ptr_eq(&weak));
            windows.push(weak);
        }
    }

    pub fn notify(&self, note: SupervisorNotification) {
        if let Ok(mut subs) = self.subscribers.lock() {
            subs.retain(|tx| tx.send(note.clone()).is_ok());
        }
        // Wake outside the registry locks. A window may unsubscribe or close
        // synchronously from its callback.
        let mut wake = Vec::new();
        if let Ok(g) = self.primary_waker.lock() {
            wake.extend(g.iter().cloned());
        }
        if let Ok(g) = self.extra_wakers.lock() {
            wake.extend(g.iter().cloned());
        }
        if let Ok(mut windows) = self.windows.lock() {
            windows.retain(|w| match w.upgrade() {
                Some(callback) => { wake.push(callback); true }
                None => false,
            });
        }
        for callback in wake { callback(); }
    }

    pub fn publish_session(&self, cache: &RwLock<LiveStateCache>, sid: &str, state: Option<CachedSessionState>, list_changed: bool) {
        if let Ok(mut c) = cache.write() {
            match state { Some(s) => { c.sessions.insert(sid.to_string(), s); } None => { c.sessions.remove(sid); } }
        }
        if list_changed { self.notify(SupervisorNotification::SessionsListChanged); }
        self.notify(SupervisorNotification::SessionViewChanged { session_id: sid.to_string() });
    }

    pub fn publish_auth(&self, cache: &RwLock<LiveStateCache>, auth: AuthStatus) {
        if let Ok(mut c) = cache.write() { c.auth = auth.clone(); }
        self.notify(SupervisorNotification::AuthStatusChanged { auth });
    }

    pub fn publish_telemetry(&self, cache: &RwLock<LiveStateCache>, active: usize, rss_override: Option<u64>) {
        let rss = if let Ok(mut c) = cache.write() {
            c.active_workers = active;
            if let Some(r) = rss_override { c.host_rss_bytes = r; }
            c.host_rss_bytes
        } else { rss_override.unwrap_or(0) };
        self.notify(SupervisorNotification::HostTelemetryChanged { host_rss_bytes: rss, active_workers: active });
    }
}

/// Non-blocking Read Plane handle (`SQLITE_OPEN_READONLY` + `Arc<RwLock<LiveStateCache>>` + `.jsonl` overlay).
/// Guarantees 0 SQLite writes and 0 Bun worker spawns on read/switch calls.
#[derive(Clone)]
pub struct ReadView {
    reader: Arc<Mutex<MtpReader>>,
    cache: Arc<RwLock<LiveStateCache>>,
    blobs: Arc<Mutex<BlobStore>>,
    db_path: std::path::PathBuf,
    agent: Option<std::path::PathBuf>,
}

impl ReadView {
    pub(crate) fn new(
        reader: MtpReader,
        cache: Arc<RwLock<LiveStateCache>>,
        blobs: Arc<Mutex<BlobStore>>,
        db_path: std::path::PathBuf,
        agent: Option<std::path::PathBuf>,
    ) -> Self {
        Self {
            reader: Arc::new(Mutex::new(reader)),
            cache,
            blobs,
            db_path,
            agent,
        }
    }

    pub fn list_sessions(&self, limit: usize) -> Result<Vec<SessionListItem>, SqliteError> {
        let rows = {
            let mut r = self.reader.lock().map_err(|_| SqliteError::Sqlite {
                code: -1,
                message: "MtpReader lock poisoned".into(),
            })?;
            r.list_sessions(limit)?
        };
        let cache = self.cache.read().ok();
        let mut by_id: HashMap<String, SessionListItem> = HashMap::with_capacity(rows.len());
        for row in rows {
            let live = cache.as_ref().and_then(|c| c.sessions.get(&row.session_id));
            let (summary, activity, is_hot) = match live {
                Some(ov) => (ov.summary.clone(), ov.activity.clone(), ov.is_hot),
                None => (
                    row.clone(),
                    SessionActivityState::Idle,
                    row.temperature == SessionTemperature::Hot,
                ),
            };
            by_id.insert(row.session_id, SessionListItem { summary, activity, is_hot });
        }
        if let Some(c) = cache.as_ref() {
            for (sid, ov) in &c.sessions {
                by_id.entry(sid.clone()).or_insert_with(|| SessionListItem {
                    summary: ov.summary.clone(),
                    activity: ov.activity.clone(),
                    is_hot: ov.is_hot,
                });
            }
        }
        let mut items: Vec<SessionListItem> = by_id.into_values().collect();
        items.sort_by(|a, b| b.summary.last_activity_ms.cmp(&a.summary.last_activity_ms));
        items.truncate(limit);
        Ok(items)
    }

    /// Do not contend with the UI's short tail query or enqueue a write during a read.
    pub fn read_history(&self, sid: &str, count: usize) -> Result<SessionViewSnapshot, SqliteError> {
        let mut view = self.clone();
        view.reader = Arc::new(Mutex::new(MtpReader::open(&self.db_path)?));
        view.get_session_view(sid, count)
    }

    pub fn get_session_view(&self, session_id: &str, tail_entries: usize) -> Result<SessionViewSnapshot, SqliteError> {
        let tail = {
            let mut r = self.reader.lock().map_err(|_| SqliteError::Sqlite {
                code: -1,
                message: "MtpReader lock poisoned".into(),
            })?;
            r.get_committed_tail(session_id, tail_entries)?
        };
        let overlay = self.cache.read().ok().and_then(|c| c.sessions.get(session_id).cloned());
        let Some(tail) = tail else {
            return Ok(match overlay {
                Some(ov) => SessionViewSnapshot {
                    summary: Some(ov.summary),
                    committed_entries: Vec::new(),
                    block_bodies: HashMap::new(),
                    live_tail: ov.live_tail,
                    pending_approvals: ov.pending_approvals,
                    activity: ov.activity,
                    external_read_only: ov.external_read_only,
                    needs_reconcile: ov.needs_reconcile,
                    disconnect_reason: ov.disconnect_reason,
                    usage: ov.usage,
                    last_error: ov.last_error,
                    conversation: ov.conversation,
                },
                None => SessionViewSnapshot::default(),
            });
        };

        let is_hot = overlay.as_ref().is_some_and(|o| o.is_hot);
        let mut summary = overlay.as_ref().map_or(tail.meta.summary, |o| o.summary.clone());
        let mut entries = tail.entries;
        let mut block_bodies = tail.block_bodies;

        if !is_hot {
            if let Some(sf) = tail.meta.session_file.as_deref() {
                let start_seq = entries.last().map_or(0, |e| e.seq.saturating_add(1));
                if let Ok(Some(delta)) = jsonl_sync::probe_and_parse_tail(
                    session_id,
                    Path::new(sf),
                    tail.meta.synced_bytes,
                    tail.meta.synced_mtime_ms,
                    start_seq,
                ) {
                    if delta.reset_from_start {
                        entries = delta.entries;
                        block_bodies = delta.block_bodies;
                    } else if !delta.entries.is_empty() {
                        let seen: HashSet<String> = entries.iter().map(|e| e.entry_id.clone()).collect();
                        for e in delta.entries {
                            if !seen.contains(&e.entry_id) {
                                summary.turn_count = summary.turn_count.saturating_add(1);
                                summary.last_activity_ms = summary.last_activity_ms.max(e.created_at_ms);
                                entries.push(e);
                            }
                        }
                        // The journal and the committed tail may overlap. In particular,
                        // upstream can truncate large strings during persistence.
                        for (id, body) in delta.block_bodies {
                            block_bodies.entry(id).or_insert(body);
                        }
                    }
                    if tail_entries > 0 && entries.len() > tail_entries {
                        let excess = entries.len() - tail_entries;
                        entries.drain(..excess);
                    }
                }
            }
        }

        let mut ov = overlay.unwrap_or_else(|| CachedSessionState {
            conversation: Default::default(),
            summary: summary.clone(),
            is_hot: summary.temperature == SessionTemperature::Hot,
            activity: SessionActivityState::Idle,
            live_tail: None,
            pending_approvals: Vec::new(),
            external_read_only: false,
            needs_reconcile: false,
            disconnect_reason: None,
            usage: UsageSnapshot::default(),
            last_error: None,
        });

        if ov.conversation.local_root.is_none()
            && let Ok(mut r) = self.reader.lock()
        {
            ov.conversation.local_root = r.get_setting(&format!("local_root:{session_id}"))?;
            if ov.conversation.local_root.is_none() {
                ov.conversation.local_root = tail
                    .meta
                    .session_file
                    .as_deref()
                    .and_then(|s| s.strip_suffix(".jsonl"))
                    .map(|s| Path::new(s).join("local").to_string_lossy().into_owned());
            }
        }
        Ok(SessionViewSnapshot {
            summary: Some(summary),
            committed_entries: entries,
            block_bodies,
            live_tail: ov.live_tail,
            pending_approvals: ov.pending_approvals,
            activity: ov.activity,
            external_read_only: ov.external_read_only,
            needs_reconcile: ov.needs_reconcile,
            disconnect_reason: ov.disconnect_reason,
            usage: ov.usage,
            last_error: ov.last_error,
            conversation: ov.conversation,
        })
    }

    pub fn last_active_session_id(&self) -> Result<Option<String>, SqliteError> {
        if let Ok(c) = self.cache.read() {
            if c.last_active_session_id.is_some() {
                return Ok(c.last_active_session_id.clone());
            }
        }
        let mut r = self.reader.lock().map_err(|_| SqliteError::Sqlite {
            code: -1,
            message: "MtpReader lock poisoned".into(),
        })?;
        r.get_setting("last_active_session_id")
    }

    pub fn session_file_for(&self, session_id: &str) -> Result<Option<String>, SqliteError> {
        let mut r = self.reader.lock().map_err(|_| SqliteError::Sqlite {
            code: -1,
            message: "MtpReader lock poisoned".into(),
        })?;
        Ok(r.get_session_meta(session_id)?.and_then(|m| m.session_file))
    }

    pub fn auth_status(&self) -> AuthStatus {
        self.cache.read().map(|c| c.auth.clone()).unwrap_or_default()
    }

    pub fn host_telemetry(&self) -> (u64, usize) {
        self.cache.read().map(|c| (c.host_rss_bytes, c.active_workers)).unwrap_or((0, 0))
    }

    pub fn read_stored_photo(&self, reference: &str) -> Option<Vec<u8>> {
        crate::blob_store::stored_photo(self.agent.as_deref()?, reference)
    }

    pub fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.blobs.lock().ok().and_then(|b| b.get(blob_id))
    }
}
