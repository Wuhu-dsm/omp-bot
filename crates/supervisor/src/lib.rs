pub mod actor;
pub mod approval;
pub mod jsonl_sync;
pub mod mtp;
mod mtp_codec;
pub(crate) mod mtp_schema;
pub mod pool;
pub mod read_view;
pub mod session_actor;
pub mod winsqlite;
pub mod worker_client;

#[cfg(test)]
mod tests;

pub use approval::{
    APPROVAL_VISIBLE_GUARD_MS, ApprovalArbiter, ApprovalError, ApprovalStore, ArbiterRouter,
    SessionPendingApproval,
};
pub use mtp::{MtpBenchStats, MtpCommittedTail, MtpReader, MtpSessionMeta, MtpWriter};
pub use mtp_codec::BlobStore;
pub use pool::{
    CurrentWorkerEntry, DEFAULT_MAX_CONCURRENT_LSP, FullRepoPlan, LspAcquireOutcome, LspCapTracker,
    LspServerSlot, PoolError, SessionPlacement, WorkerDescriptor, WorkerLifecycleState,
    WorkerPoolManager,
};
pub use read_view::{
    CachedSessionState, CommandSink, IdleReaperConfig, LiveStateCache, NotificationHub, ReadView,
};
pub use winsqlite::SqliteError;
pub use worker_client::{AMBIENT_PROVIDER_ENV_KEYS, FrontendWaker, WorkerRuntimeConfig};

use std::path::Path;
use std::sync::{Arc, Mutex, RwLock, mpsc};
use std::thread::{self, JoinHandle};

use actor::SupervisorActor;
use omp_protocol::{
    AuthStatus, SessionListItem, SessionViewSnapshot, SupervisorCommand, SupervisorNotification,
};
use read_view::ActorSignal;

/// Decoupled Dual-Plane boundary between `crates/app` (Rune UI) and `crates/supervisor` (process/MTP engine).
/// `crates/supervisor` has strictly zero dependency on `rune`, `rune-*`, or `procwatch`.
pub trait SupervisorFrontendBoundary: Send + Sync {
    fn list_session_items(&self, limit: usize) -> Result<Vec<SessionListItem>, SqliteError>;
    fn get_session_view(&self, session_id: &str, tail_entries: usize) -> Result<SessionViewSnapshot, SqliteError>;
    fn last_active_session_id(&self) -> Result<Option<String>, SqliteError>;
    fn session_file_for(&self, session_id: &str) -> Result<Option<String>, SqliteError>;
    fn auth_status(&self) -> AuthStatus;
    fn host_telemetry(&self) -> (u64, usize);
    fn send_command(&self, cmd: SupervisorCommand) -> Result<(), String>;
    fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification>;
    fn set_waker(&self, waker: Option<FrontendWaker>);
    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>>;
    fn shutdown(&self) -> Result<(), String>;
}

/// Cloneable Dual-Plane handle exposing non-blocking `ReadView`, `CommandSink`, and per-window notifications.
#[derive(Clone)]
pub struct SupervisorHandle {
    read_view: ReadView,
    command_sink: CommandSink,
    hub: Arc<NotificationHub>,
    actor_thread: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl SupervisorHandle {
    pub fn read_view(&self) -> ReadView {
        self.read_view.clone()
    }

    pub fn command_sink(&self) -> CommandSink {
        self.command_sink.clone()
    }

    pub fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        self.hub.subscribe()
    }

    pub fn set_waker(&self, waker: Option<FrontendWaker>) {
        self.hub.set_waker(waker);
    }

    pub fn add_waker(&self, waker: FrontendWaker) {
        self.hub.add_waker(waker);
    }

    pub fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.read_view.get_blob(blob_id)
    }

    pub fn shutdown(&self) -> Result<(), String> {
        let _ = self.command_sink.send(SupervisorCommand::Shutdown);
        if let Ok(mut guard) = self.actor_thread.lock() {
            if let Some(h) = guard.take() {
                let _ = h.join();
            }
        }
        Ok(())
    }
}

impl SupervisorFrontendBoundary for SupervisorHandle {
    fn list_session_items(&self, limit: usize) -> Result<Vec<SessionListItem>, SqliteError> {
        self.read_view.list_sessions(limit)
    }

    fn get_session_view(&self, session_id: &str, tail_entries: usize) -> Result<SessionViewSnapshot, SqliteError> {
        self.read_view.get_session_view(session_id, tail_entries)
    }

    fn last_active_session_id(&self) -> Result<Option<String>, SqliteError> {
        self.read_view.last_active_session_id()
    }

    fn session_file_for(&self, session_id: &str) -> Result<Option<String>, SqliteError> {
        self.read_view.session_file_for(session_id)
    }

    fn auth_status(&self) -> AuthStatus {
        self.read_view.auth_status()
    }

    fn host_telemetry(&self) -> (u64, usize) {
        self.read_view.host_telemetry()
    }

    fn send_command(&self, cmd: SupervisorCommand) -> Result<(), String> {
        self.command_sink.send(cmd)
    }

    fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        self.hub.subscribe()
    }

    fn set_waker(&self, waker: Option<FrontendWaker>) {
        self.hub.set_waker(waker);
    }

    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.read_view.get_blob(blob_id)
    }

    fn shutdown(&self) -> Result<(), String> {
        SupervisorHandle::shutdown(self)
    }
}

/// Dual-Plane supervisor owning the background `std::thread` Actor and exposing `SupervisorHandle`.
pub struct SupervisorEngine {
    handle: SupervisorHandle,
}

impl SupervisorEngine {
    pub fn open(db_path: &Path, max_lsp: usize) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_inner(db_path, max_lsp, None, IdleReaperConfig::default())
    }

    pub fn open_with_config(
        db_path: &Path,
        max_lsp: usize,
        runtime_config: WorkerRuntimeConfig,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_inner(db_path, max_lsp, Some(runtime_config), IdleReaperConfig::default())
    }

    pub fn open_with_reaper_config(
        db_path: &Path,
        max_lsp: usize,
        runtime_config: Option<WorkerRuntimeConfig>,
        reaper: IdleReaperConfig,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_inner(db_path, max_lsp, runtime_config, reaper)
    }

    fn open_inner(
        db_path: &Path,
        max_lsp: usize,
        runtime_config: Option<WorkerRuntimeConfig>,
        reaper: IdleReaperConfig,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let _ = pool::LspCapTracker::new(max_lsp)?;
        let mtp = MtpWriter::open(db_path)?;
        let mut reader = MtpReader::open(db_path)?;
        let blobs = Arc::new(Mutex::new(BlobStore::default()));
        let mut initial_cache = LiveStateCache::default();
        initial_cache.last_active_session_id = reader.get_setting("last_active_session_id").ok().flatten();
        if let Some(auth) = reader.get_setting("last_auth_status").ok().flatten().and_then(|s| serde_json::from_str::<AuthStatus>(&s).ok()) {
            initial_cache.auth = auth;
        }
        let cache = Arc::new(RwLock::new(initial_cache));
        let hub = Arc::new(NotificationHub::default());
        let (sig_tx, sig_rx) = mpsc::channel::<ActorSignal>();
        let command_sink = CommandSink::new(sig_tx.clone());
        let read_view = ReadView::new(reader, Arc::clone(&cache), Arc::clone(&blobs), command_sink.clone());

        let (blobs_a, cache_a, hub_a, sig_tx_a) = (
            Arc::clone(&blobs),
            Arc::clone(&cache),
            Arc::clone(&hub),
            sig_tx.clone(),
        );
        let thread = thread::Builder::new()
            .name("omp-supervisor-actor".into())
            .spawn(move || {
                let (inb_tx, inb_rx) = mpsc::channel();
                let fwd = thread::Builder::new()
                    .name("omp-supervisor-inbound-fwd".into())
                    .spawn(move || {
                        while let Ok(msg) = inb_rx.recv() {
                            if sig_tx_a.send(ActorSignal::Inbound(msg)).is_err() {
                                break;
                            }
                        }
                    })
                    .ok();
                let mut actor = SupervisorActor::new(
                    mtp, max_lsp, runtime_config, reaper, blobs_a, cache_a, hub_a, sig_tx, sig_rx, inb_tx,
                );
                actor.run_loop();
                drop(actor);
                if let Some(h) = fwd {
                    let _ = h.join();
                }
            })?;

        Ok(Self {
            handle: SupervisorHandle {
                read_view,
                command_sink,
                hub,
                actor_thread: Arc::new(Mutex::new(Some(thread))),
            },
        })
    }

    pub fn handle(&self) -> SupervisorHandle {
        self.handle.clone()
    }

    pub fn read_view(&self) -> ReadView {
        self.handle.read_view()
    }

    pub fn command_sink(&self) -> CommandSink {
        self.handle.command_sink()
    }

    pub fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        self.handle.subscribe_notifications()
    }

    pub fn set_waker(&self, waker: Option<FrontendWaker>) {
        self.handle.set_waker(waker);
    }

    pub fn add_waker(&self, waker: FrontendWaker) {
        self.handle.add_waker(waker);
    }

    pub fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.handle.get_blob(blob_id)
    }

    pub fn shutdown(&self) -> Result<(), String> {
        self.handle.shutdown()
    }
}

impl Drop for SupervisorEngine {
    fn drop(&mut self) {
        let _ = self.handle.shutdown();
    }
}

impl SupervisorFrontendBoundary for SupervisorEngine {
    fn list_session_items(&self, limit: usize) -> Result<Vec<SessionListItem>, SqliteError> {
        self.handle.list_session_items(limit)
    }
    fn get_session_view(&self, session_id: &str, tail_entries: usize) -> Result<SessionViewSnapshot, SqliteError> {
        self.handle.get_session_view(session_id, tail_entries)
    }
    fn last_active_session_id(&self) -> Result<Option<String>, SqliteError> {
        self.handle.last_active_session_id()
    }
    fn session_file_for(&self, session_id: &str) -> Result<Option<String>, SqliteError> {
        self.handle.session_file_for(session_id)
    }
    fn auth_status(&self) -> AuthStatus {
        self.handle.auth_status()
    }
    fn host_telemetry(&self) -> (u64, usize) {
        self.handle.host_telemetry()
    }
    fn send_command(&self, cmd: SupervisorCommand) -> Result<(), String> {
        self.handle.send_command(cmd)
    }
    fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        self.handle.subscribe_notifications()
    }
    fn set_waker(&self, waker: Option<FrontendWaker>) {
        self.handle.set_waker(waker);
    }
    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.handle.get_blob(blob_id)
    }
    fn shutdown(&self) -> Result<(), String> {
        self.handle.shutdown()
    }
}
