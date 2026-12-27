mod widgets;
mod queue;
mod completion;
mod attachments;
mod aside;
mod panels;
mod projection;
mod runtime;
mod bootstrap;
mod history;
pub(crate) mod reader;
mod rich;
mod connection;
pub mod approval_card;
pub mod assets;
pub mod composer;
mod gallery;
mod scenery;
mod scenery_ui;
mod scenery_controls;
pub mod notifications;
pub mod status_bar;
pub mod tokens;
pub mod transcript;
pub mod ui_state;
pub mod welcome;

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, atomic::AtomicU64, mpsc};
use std::time::{SystemTime, UNIX_EPOCH};

use omp_protocol::{
    AuthStatus, RenderBlockCategory, SessionListItem, SupervisorCommand, SupervisorNotification,
    SwitchGate, TurnProjection, UsageSnapshot,
};
use omp_supervisor::{SqliteError, SupervisorFrontendBoundary};
use rune::{App, AppSpec, ColorScheme, Cursor, Cx, El, KeyEvent, Titlebar, Tx, Waker};
use rune_edit::TextEdit;
use rune_url::Url;

use crate::WindowMap;
use crate::webview::Preview;
use approval_card::PendingApprovalCard;
use assets::{APP_FAMILIES, APP_FONTS, BrandAssets};
use composer::{ShellShortcut, match_shell_shortcut};
use notifications::{
    apply_session_view_snapshot, dispatch_abort_turn, dispatch_active_prompt,
    dispatch_auth_configuration, dispatch_reconcile,
    drain_notifications, restore_from_read_view,
};
use status_bar::{SIDEBAR_AUTOCOLLAPSE_WIDTH, TOPBAR_HEIGHT};
use tokens::{LandscapeId, ShellIcons, ShellTokens};
use ui_state::UiStateStore;
use welcome::{WelcomeViewState, WorkspaceTarget};

pub type SharedBoundary = Arc<dyn SupervisorFrontendBoundary>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellScreen {
    Welcome,
    Conversation,
}

pub struct OmpAppShell {
    pub(crate) boundary: SharedBoundary,
    pub(crate) notification_rx: mpsc::Receiver<SupervisorNotification>,
    pub(crate) windows: WindowMap,
    webview: Preview,
    assets: BrandAssets,
    icons: ShellIcons,
    pub(crate) ui_state: UiStateStore,
    dark: bool,
    landscape: LandscapeId,
    scenery: scenery::Scenery,
    landscape_picker_open: bool,
    high_contrast: Cell<bool>,
    reduced_transparency: Cell<bool>,
    reduced_motion: Cell<bool>,
    sidebar_open: bool,
    sidebar_narrow_open: bool,
    last_viewport_width: Cell<f32>,
    expanded_thinking: HashSet<String>,
    pub(crate) screen: ShellScreen,
    pub(crate) active_window_id: String,
    pub(crate) active_root_id: String,
    pub(crate) active_session_id: String,
    pub(crate) read_only: bool,
    pub(crate) is_streaming: bool,
    pub(crate) is_hydrating: bool,
    pub(crate) abort_requested: bool,
    pub(crate) transcript_far_from_bottom: bool,
    pub(crate) pending_user_prompt: Option<String>,
    pub(crate) needs_reconcile: bool,
    pub(crate) disconnect_reason: Option<String>,
    pub(crate) session_items: Vec<SessionListItem>,
    pub(crate) welcome_sessions: HashMap<String, String>,
    pub(crate) active_turns: Vec<TurnProjection>,
    pub(crate) block_bodies: HashMap<String, String>,
    pub(crate) turn_version: u64,
    history: history::History,
    reader: reader::Reader,
    rich: rich::Rich,
    queue: queue::QueueUi,
    completion: completion::Completion,
    preferences: completion::Preferences,
    attachments: attachments::Attachments,
    aside: aside::Aside,
    connection: connection::Monitor,
    conversation: omp_protocol::ConversationView,
    panels: panels::Panels,
    editing: HashMap<String, composer::edit::Editing>,
    viewport_height: Cell<f32>,
    pub(crate) drafts: HashMap<String, TextEdit>,
    pub(crate) pending_approval: Option<PendingApprovalCard>,
    pub(crate) usage: UsageSnapshot,
    client_rss_bytes: u64,
    next_memory_sample_ms: u64,
    pub(crate) host_rss_bytes: u64,
    pub(crate) active_workers: usize,
    pub(crate) welcome: WelcomeViewState,
    pub(crate) targets: Vec<WorkspaceTarget>,
    pub(crate) selected_target_idx: usize,
    base_epoch_ms: u64,
    frame_time_ms: u64,
    pub(crate) waker: Option<Waker>,
    pub(crate) approval_wake_gen: Arc<AtomicU64>,
    pub(crate) approval_guard_rendered_ready: bool,
    pub(crate) last_error: Option<String>,
}

impl OmpAppShell {
    pub fn probe_initial_auth(&mut self) {
        if self.session_items.is_empty() || !self.welcome.auth_status.configured {
            let _ = self.boundary.send_command(SupervisorCommand::ProbeAuth {
                session_id: self.active_session_id.clone(),
            });
            self.poll_supervisor();
        }
    }

    pub fn supervisor_handle(&self) -> SharedBoundary { Arc::clone(&self.boundary) }
    pub fn set_test_waker(&mut self, waker: Waker) { self.waker = Some(waker); }
    pub fn flush_ui_state(&mut self) { self.ui_state.flush_now(); }
    pub fn restore_last_session_from_mtp(&mut self) -> Result<(), SqliteError> { restore_from_read_view(self) }

    /// 100% read-only sidebar switch: 0 SQLite writes, 0 locks, 0 bun.exe spawns.
    pub fn select_sidebar_session(&mut self, root_id: &str, session_id: &str) {
        if self.screen == ShellScreen::Conversation && self.active_session_id == session_id {
            return;
        }
        let wid = self.active_window_id.clone();
        match self.switch_window_session(&wid, root_id, session_id, 50) {
            Ok(_) => {
                self.screen = ShellScreen::Conversation;
                self.ui_state.mark_last_active(session_id, self.now_ms());
                self.poll_supervisor();
            }
            Err(err) => self.last_error = Some(err.to_string()),
        }
    }

    pub fn refresh_sessions(&mut self, limit: usize) -> Result<(), SqliteError> {
        self.session_items = self.boundary.list_session_items(limit)?;
        Ok(())
    }

    pub fn switch_window_session(
        &mut self,
        window_id: &str,
        root_id: &str,
        session_id: &str,
        tail_entries: usize,
    ) -> Result<SwitchGate, SqliteError> {
        // A failed read must leave the previous surface and its gate intact.
        let snap = self.boundary.get_session_view(session_id, tail_entries)?;
        let root_id = snap.summary.as_ref().map_or(root_id, |s| s.root_id.as_str());
        let gate = self.windows.switch_root(window_id, root_id);
        self.active_window_id = window_id.to_string();
        self.active_root_id = root_id.to_string();
        self.active_session_id = session_id.to_string();
        self.expanded_thinking.clear();
        self.transcript_far_from_bottom = false;
        self.pending_user_prompt = None;
        self.is_hydrating = false;
        self.history = Default::default();
        self.dismiss_aside();
        self.discard_reader();
        self.rich = Default::default();
        self.conversation = Default::default();
        self.reset_input_state();
        apply_session_view_snapshot(self, snap, true);
        self.leave_scenery_if_blocked();
        Ok(gate)
    }

    pub fn register_workspace_target(&mut self, target: WorkspaceTarget) {
        if let Some(pos) = self.targets.iter().position(|t| t.root_id == target.root_id) { self.targets[pos] = target; }
        else { self.targets.push(target); }
    }

    pub fn now_ms(&self) -> u64 { wall_now_ms().max(self.base_epoch_ms.saturating_add(self.frame_time_ms)) }
    pub fn screen(&self) -> ShellScreen { self.screen }
    pub fn enter_conversation(&mut self) { self.screen = ShellScreen::Conversation; }
    pub fn sidebar_open(&self) -> bool { self.sidebar_open }
    pub fn is_thinking_collapsed(&self) -> bool {
        self.active_turns.iter().flat_map(|t| &t.blocks)
            .filter(|b| b.category == RenderBlockCategory::Thinking)
            .all(|b| !self.expanded_thinking.contains(&b.block_id))
    }
    pub fn is_thinking_expanded(&self, block_id: &str) -> bool { self.expanded_thinking.contains(block_id) }
    pub fn expanded_thinking(&self) -> &HashSet<String> { &self.expanded_thinking }
    pub fn transcript_scroll_key(&self) -> String { "transcript-scroll".into() }
    pub fn transcript_rows_key(&self) -> String { "transcript-rows".into() }
    pub fn is_active_read_only(&self) -> bool { self.read_only }
    pub fn is_active_streaming(&self) -> bool { self.is_streaming }
    pub fn is_active_hydrating(&self) -> bool { self.is_hydrating }
    pub fn is_abort_requested(&self) -> bool { self.abort_requested }
    pub fn is_transcript_far_from_bottom(&self) -> bool { self.transcript_far_from_bottom }
    pub fn set_transcript_far_from_bottom(&mut self, far: bool) -> bool {
        let changed = self.transcript_far_from_bottom != far;
        self.transcript_far_from_bottom = far;
        if far && changed {
            self.fetch_history()
        }
        changed
    }
    pub fn active_root_id(&self) -> &str { &self.active_root_id }
    pub fn active_session_id(&self) -> &str { &self.active_session_id }
    pub fn active_turns(&self) -> &[TurnProjection] { &self.active_turns }
    pub fn session_items(&self) -> &[SessionListItem] { &self.session_items }
    pub fn active_workers(&self) -> usize { self.active_workers }
    pub fn block_bodies(&self) -> &HashMap<String, String> { &self.block_bodies }
    pub fn auth_status(&self) -> &AuthStatus { &self.welcome.auth_status }
    pub fn auth_prompt_open(&self) -> bool { self.welcome.auth_prompt_open }
    pub fn pending_approval(&self) -> Option<&PendingApprovalCard> { self.pending_approval.as_ref() }
    pub fn last_error(&self) -> Option<&str> { self.last_error.as_deref() }
    pub fn windows(&self) -> &WindowMap { &self.windows }
    pub fn composer(&self) -> &TextEdit { self.active_composer() }
    pub fn composer_mut(&mut self) -> &mut TextEdit { self.active_composer_mut() }
    pub fn auth_key_edit_mut(&mut self) -> &mut TextEdit { &mut self.welcome.auth_key_edit }
    pub fn validate_external_url(raw: &str) -> Result<Url, rune_url::ParseError> { Url::parse(raw) }
    pub fn memory_rss_bytes() -> u64 { procwatch::memory_usage().resident.unwrap_or(0) }
    pub fn icons(&self) -> &ShellIcons { &self.icons }
    pub fn is_sidebar_visible(&self, viewport_width: f32) -> bool {
        if viewport_width < SIDEBAR_AUTOCOLLAPSE_WIDTH { self.sidebar_narrow_open } else { self.sidebar_open }
    }
    pub fn return_to_welcome(&mut self) {
        if self.screen != ShellScreen::Welcome { self.start_new_session(); }
    }
    pub fn toggle_sidebar(&mut self) {
        if self.scenery.drawer && self.last_viewport_width.get() < 1000.0 {
            self.scenery.slide(self.landscape, false);
            self.sidebar_open = true;
            self.sidebar_narrow_open = self.last_viewport_width.get() < SIDEBAR_AUTOCOLLAPSE_WIDTH;
            return;
        }
        if self.last_viewport_width.get() < SIDEBAR_AUTOCOLLAPSE_WIDTH { self.sidebar_narrow_open = !self.sidebar_narrow_open; }
        else { self.sidebar_open = !self.sidebar_open; }
    }
    pub fn open_auth_prompt(&mut self) { self.welcome.auth_prompt_open = true; self.leave_scenery_if_blocked(); }
    pub fn cancel_auth_prompt(&mut self) { self.welcome.auth_prompt_open = false; self.last_error = None; }
    pub fn clear_last_error(&mut self) {
        self.last_error = None;
        if self.screen == ShellScreen::Conversation {
            let _ = self.boundary.send_command(SupervisorCommand::ClearSessionError {
                session_id: self.active_session_id.clone(),
            });
        }
    }
    pub fn set_catboy_hovered(&mut self, hovered: bool) {
        self.welcome.catboy_hovered = hovered;
        if !hovered { self.welcome.catboy_pointer_uv = [0.5, 0.45]; }
    }
    pub fn set_catboy_pointer_uv(&mut self, x: f32, y: f32, w: f32, h: f32) {
        if w > 1.0 && h > 1.0 {
            self.welcome.catboy_pointer_uv = [(x / w).clamp(0.0, 1.0), (y / h).clamp(0.0, 1.0)];
        }
    }
    pub fn catboy_pointer_uv(&self) -> [f32; 2] { self.welcome.catboy_pointer_uv }

    pub(crate) fn has_session_id(&self, sid: &str) -> bool {
        self.session_items.iter().any(|s| s.summary.session_id == sid)
    }

    // Two windows can be created within one wall-clock tick. Never reset the
    // sequence when a surface is rebuilt while its Supervisor is still live.
    fn next_sequence() -> u64 {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }

    fn allocate_session_id(&self, root_id: &str) -> String {
        let pid = std::process::id();
        loop {
            let sid = format!("session-{root_id}-{}-{pid}-{}", wall_now_ms(), Self::next_sequence());
            if !self.has_session_id(&sid) {
                return sid;
            }
        }
    }

    pub(crate) fn ensure_welcome_session_id(&mut self, root_id: &str) -> String {
        if let Some(sid) = self.welcome_sessions.get(root_id).cloned()
            && !self.has_session_id(&sid)
        {
            return sid;
        }
        let sid = self.allocate_session_id(root_id);
        self.welcome_sessions.insert(root_id.to_string(), sid.clone());
        sid
    }

    pub fn active_composer(&self) -> &TextEdit {
        static EMPTY: std::sync::LazyLock<TextEdit> = std::sync::LazyLock::new(|| TextEdit::new(""));
        self.drafts.get(&self.active_session_id).unwrap_or(&EMPTY)
    }

    pub(crate) fn input_locked(&self) -> bool {
        self.read_only || self.needs_reconcile
    }

    pub fn active_composer_mut(&mut self) -> &mut TextEdit {
        self.drafts.entry(self.active_session_id.clone()).or_insert_with(|| TextEdit::new("").with_line_home_end(true))
    }

    pub fn start_new_session(&mut self) {
        self.history = Default::default();
        self.dismiss_aside();
        self.discard_reader();
        self.rich = Default::default();
        self.conversation = Default::default();
        self.reset_input_state();
        let target = self.targets[self.selected_target_idx].clone();
        let sid = self.allocate_session_id(&target.root_id);
        self.welcome_sessions.insert(target.root_id.clone(), sid.clone());
        self.windows.switch_root(&self.active_window_id, &target.root_id);
        self.screen = ShellScreen::Welcome;
        self.active_root_id = target.root_id;
        self.active_session_id = sid;
        self.read_only = false;
        self.needs_reconcile = false;
        self.disconnect_reason = None;
        self.last_error = None;
        self.active_turns.clear();
        self.block_bodies.clear();
        self.expanded_thinking.clear();
        self.pending_approval = None;
        self.approval_wake_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        self.pending_user_prompt = None;
        self.usage = UsageSnapshot::default();
        self.is_streaming = false;
        self.is_hydrating = false;
        self.abort_requested = false;
        self.transcript_far_from_bottom = false;
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn cycle_welcome_target(&mut self) {
        self.history = Default::default();
        self.dismiss_aside();
        self.discard_reader();
        self.rich = Default::default();
        self.conversation = Default::default();
        self.reset_input_state();
        if self.targets.is_empty() { return; }
        if self.screen == ShellScreen::Welcome && !self.has_session_id(&self.active_session_id) {
            self.welcome_sessions
                .entry(self.active_root_id.clone())
                .or_insert_with(|| self.active_session_id.clone());
        }
        self.selected_target_idx = (self.selected_target_idx + 1) % self.targets.len();
        let next_root = self.targets[self.selected_target_idx].root_id.clone();
        let next_sid = self.ensure_welcome_session_id(&next_root);
        self.windows.switch_root(&self.active_window_id, &next_root);
        self.active_root_id = next_root;
        self.active_session_id = next_sid;
    }

    pub fn toggle_thinking_block(&mut self, block_id: &str) {
        if !self.expanded_thinking.remove(block_id) { self.expanded_thinking.insert(block_id.to_string()); }
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn toggle_thinking_collapsed(&mut self) {
        let ids: Vec<String> = self.active_turns.iter().flat_map(|t| &t.blocks)
            .filter(|b| b.category == RenderBlockCategory::Thinking)
            .map(|b| b.block_id.clone()).collect();
        if ids.is_empty() { self.expanded_thinking.clear(); }
        else if ids.iter().any(|id| !self.expanded_thinking.contains(id)) { self.expanded_thinking.extend(ids); }
        else { for id in ids { self.expanded_thinking.remove(&id); } }
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn select_auth_provider(&mut self, provider: &str) {
        self.welcome.auth_provider = provider.to_string();
        self.welcome.auth_model = welcome::default_model_for_provider(provider);
    }

    pub fn submit_auth_configuration(&mut self) { dispatch_auth_configuration(self); }
    pub fn submit_active_prompt(&mut self) { dispatch_active_prompt(self); }
    pub fn abort_active_turn(&mut self) { dispatch_abort_turn(self); }
    pub fn reconcile_active_session(&mut self) { dispatch_reconcile(self); }

}

pub(crate) fn wall_now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
