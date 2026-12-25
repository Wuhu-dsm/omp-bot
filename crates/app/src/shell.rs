pub mod approval_card;
pub mod assets;
pub mod composer;
pub mod status_bar;
pub mod tokens;
pub mod transcript;
pub mod welcome;

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use omp_protocol::{AuthStatus, OpenSessionSpec, PromptSubmission, RenderBlockCategory, SessionSummary, SwitchGate, TurnAbortRequest, TurnProjection, UsageSnapshot};
use omp_supervisor::{SqliteError, SupervisorFrontendBoundary};
use rune::{App, AppSpec, ColorScheme, Cursor, Cx, El, KeyEvent, Titlebar, Tx, Waker};
use rune_edit::TextEdit;
use rune_url::Url;

use crate::WindowMap;
use crate::webview::{NoopWebViewHost, WebViewHostBoundary};
use approval_card::PendingApprovalCard;
use assets::{APP_FAMILIES, APP_FONTS, BrandAssets};
use composer::{ShellShortcut, match_shell_shortcut};
use status_bar::{SIDEBAR_AUTOCOLLAPSE_WIDTH, TOPBAR_HEIGHT, apply_supervisor_event};
use tokens::{LandscapeId, ShellIcons, ShellTokens};
use welcome::{WelcomeViewState, WorkspaceTarget, build_auth_input, default_model_for_provider};

pub type SharedSupervisor = Arc<Mutex<Box<dyn SupervisorFrontendBoundary>>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellScreen { Welcome, Conversation }

pub struct OmpAppShell {
    pub(crate) supervisor: SharedSupervisor,
    windows: WindowMap,
    webview: Box<dyn WebViewHostBoundary>,
    assets: BrandAssets,
    icons: ShellIcons,
    dark: bool,
    landscape: LandscapeId,
    landscape_picker_open: bool,
    high_contrast: bool,
    sidebar_open: bool,
    sidebar_narrow_open: bool,
    last_viewport_width: Cell<f32>,
    expanded_thinking: HashSet<String>,
    screen: ShellScreen,
    active_window_id: String,
    pub(crate) active_root_id: String,
    pub(crate) active_session_id: String,
    pub(crate) read_only: bool,
    pub(crate) is_streaming: bool,
    pub(crate) transcript_far_from_bottom: bool,
    pub(crate) pending_user_prompt: Option<String>,
    pub(crate) needs_reconcile: bool,
    pub(crate) disconnect_reason: Option<String>,
    pub(crate) active_sessions: Vec<SessionSummary>,
    attached_sessions: HashSet<String>,
    welcome_sessions: HashMap<String, String>,
    pub(crate) active_turns: Vec<TurnProjection>,
    pub(crate) block_bodies: HashMap<String, String>,
    pub(crate) turn_version: u64,
    drafts: HashMap<String, TextEdit>,
    pub(crate) pending_approval: Option<PendingApprovalCard>,
    pub(crate) usage: UsageSnapshot,
    pub(crate) welcome: WelcomeViewState,
    targets: Vec<WorkspaceTarget>,
    selected_target_idx: usize,
    client_turn_counter: u64,
    session_seq: u64,
    base_epoch_ms: u64,
    frame_time_ms: u64,
    pub(crate) last_error: Option<String>,
}

impl OmpAppShell {
    pub fn new(supervisor: Box<dyn SupervisorFrontendBoundary>) -> Self {
        let mut windows = WindowMap::new();
        windows.switch_root("main", "root-default");
        let mut shell = Self {
            supervisor: Arc::new(Mutex::new(supervisor)),
            windows,
            webview: Box::new(NoopWebViewHost),
            assets: BrandAssets::new(Arc::new(|| {})),
            icons: ShellIcons::load(),
            dark: false, landscape: LandscapeId::None, landscape_picker_open: false, high_contrast: false,
            sidebar_open: true, sidebar_narrow_open: false, last_viewport_width: Cell::new(1280.0),
            expanded_thinking: HashSet::new(), screen: ShellScreen::Welcome,
            active_window_id: "main".into(), active_root_id: "root-default".into(), active_session_id: "session-default".into(),
            read_only: false, is_streaming: false, transcript_far_from_bottom: false, pending_user_prompt: None, needs_reconcile: false, disconnect_reason: None,
            active_sessions: Vec::new(), attached_sessions: HashSet::new(),
            welcome_sessions: HashMap::from([("root-default".into(), "session-default".into())]), active_turns: Vec::new(),
            block_bodies: HashMap::new(), turn_version: 1, drafts: HashMap::new(),
            pending_approval: None, usage: UsageSnapshot::default(), welcome: WelcomeViewState::default(),
            targets: vec![WorkspaceTarget::from_current_dir()], selected_target_idx: 0,
            client_turn_counter: 0, session_seq: 0, base_epoch_ms: wall_now_ms(), frame_time_ms: 0, last_error: None,
        };
        let _ = shell.restore_last_session_from_mtp();
        shell
    }

    pub fn build_app_spec() -> AppSpec<Self> {
        let mut spec = AppSpec::without_init("Catboy", (1280.0, 820.0), Self::view_entry);
        spec.min_size = Some((640.0, 480.0));
        spec.fonts = APP_FONTS;
        spec.families = APP_FAMILIES;
        spec.setup = Some(|s: &mut Self, waker: Waker| {
            s.assets.rebind_waker(waker.clone());
            s.supervisor.lock().unwrap_or_else(|e| e.into_inner()).set_waker(Some(waker));
        });
        spec.poll = Some(|s: &mut Self, time_secs: f64, _tx: &mut Tx| {
            let prev_ms = s.now_ms();
            s.frame_time_ms = (time_secs.max(0.0) * 1000.0).round() as u64;
            let now_ms = s.now_ms();
            let mut dirty = s.poll_supervisor();
            if let Some(card) = &s.pending_approval {
                let was_ready = card.allow_ready(prev_ms);
                let now_ready = card.allow_ready(now_ms);
                if was_ready != now_ready || !now_ready { dirty = true; }
            }
            dirty
        });
        spec.on_key = Some(Self::handle_global_key);
        spec
    }

    pub fn into_app(self) -> App<Self> {
        let scheme = self.color_scheme();
        Self::build_app_spec().with_state(self).color_scheme(scheme).titlebar(Titlebar::new(TOPBAR_HEIGHT)).on_key_capture(Self::handle_global_key)
    }

    pub fn color_scheme(&self) -> ColorScheme { if self.dark { ColorScheme::Dark } else { ColorScheme::Light } }

    pub fn probe_initial_auth(&mut self) {
        if self.active_sessions.is_empty() {
            let _ = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).check_auth(&self.active_session_id);
        }
    }
    pub fn supervisor_handle(&self) -> SharedSupervisor { Arc::clone(&self.supervisor) }

    pub fn restore_last_session_from_mtp(&mut self) -> Result<(), SqliteError> {
        let (sessions, preferred) = {
            let mut sup = self.supervisor.lock().unwrap_or_else(|e| e.into_inner());
            (sup.list_sessions(32)?, sup.last_active_session_id().ok().flatten())
        };
        self.active_sessions = sessions;
        let last = preferred
            .and_then(|id| self.active_sessions.iter().find(|s| s.session_id == id).cloned())
            .or_else(|| self.active_sessions.first().cloned());
        if let Some(last) = last {
            let gate = self.switch_window_session("main", &last.root_id, &last.session_id, 50)?;
            let _ = self.attach_session_with_gate(&gate, &last.session_id);
            self.screen = ShellScreen::Conversation;
            self.poll_supervisor();
        }
        Ok(())
    }

    fn attach_session_with_gate(&mut self, gate: &SwitchGate, session_id: &str) -> Result<(), String> {
        if self.attached_sessions.contains(session_id) { return Ok(()); }
        let mut sup = self.supervisor.lock().unwrap_or_else(|e| e.into_inner());
        let session_file = sup.session_file_for(session_id).ok().flatten();
        let mut spec = if let Some(s) = self.active_sessions.iter().find(|s| s.session_id == session_id) {
            OpenSessionSpec {
                session_id: s.session_id.clone(), root_id: s.root_id.clone(), repo_root: s.repo_root.clone(),
                cwd: s.cwd.clone(), session_file: None, mode: s.worker_mode, title: s.title.clone(),
                read_only: false, start_meta: s.start_meta.clone(),
            }
        } else {
            self.targets[self.selected_target_idx].clone().into_open_spec(session_id.to_string(), session_id.to_string())
        };
        spec.session_file = session_file;
        sup.open_or_attach_session(gate, spec)?;
        self.attached_sessions.insert(session_id.to_string());
        Ok(())
    }

    pub fn select_sidebar_session(&mut self, root_id: &str, session_id: &str) {
        let wid = self.active_window_id.clone();
        match self.switch_window_session(&wid, root_id, session_id, 50) {
            Ok(gate) => {
                if let Err(err) = self.attach_session_with_gate(&gate, session_id) { self.last_error = Some(err); }
                self.screen = ShellScreen::Conversation;
                self.poll_supervisor();
            }
            Err(err) => self.last_error = Some(err.to_string()),
        }
    }

    pub fn refresh_sessions(&mut self, limit: usize) -> Result<(), SqliteError> {
        self.active_sessions = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).list_sessions(limit)?;
        Ok(())
    }

    pub fn switch_window_session(&mut self, window_id: &str, root_id: &str, session_id: &str, tail_turns: usize) -> Result<SwitchGate, SqliteError> {
        let gate = self.windows.switch_root(window_id, root_id);
        self.active_window_id = window_id.to_string();
        self.active_root_id = root_id.to_string();
        self.active_session_id = session_id.to_string();
        self.pending_approval = None; self.is_streaming = false; self.transcript_far_from_bottom = false;
        self.pending_user_prompt = None; self.expanded_thinking.clear();
        self.needs_reconcile = false; self.disconnect_reason = None;
        self.webview.close_for_window(window_id);
        let sup = Arc::clone(&self.supervisor);
        let switched = sup.lock().unwrap_or_else(|e| e.into_inner()).switch_session(&gate, session_id, tail_turns)?;
        match switched {
            Some((_summary, turns)) => self.active_turns = turns,
            None => self.active_turns.clear(),
        }
        self.turn_version = self.turn_version.wrapping_add(1);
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
    pub fn is_thinking_collapsed(&self) -> bool { self.active_turns.iter().flat_map(|t| &t.blocks).filter(|b| b.category == RenderBlockCategory::Thinking).all(|b| !self.expanded_thinking.contains(&b.block_id)) }
    pub fn is_thinking_expanded(&self, block_id: &str) -> bool { self.expanded_thinking.contains(block_id) }
    pub fn expanded_thinking(&self) -> &HashSet<String> { &self.expanded_thinking }
    pub fn transcript_scroll_key(&self) -> String { format!("transcript-scroll-{}", self.active_session_id) }
    pub fn is_active_read_only(&self) -> bool { self.read_only }
    pub fn is_active_streaming(&self) -> bool { self.is_streaming }
    pub fn is_transcript_far_from_bottom(&self) -> bool { self.transcript_far_from_bottom }
    pub fn set_transcript_far_from_bottom(&mut self, far: bool) -> bool { let c = self.transcript_far_from_bottom != far; self.transcript_far_from_bottom = far; c }
    pub fn active_root_id(&self) -> &str { &self.active_root_id }
    pub fn active_session_id(&self) -> &str { &self.active_session_id }
    pub fn active_turns(&self) -> &[TurnProjection] { &self.active_turns }
    pub fn active_sessions(&self) -> &[SessionSummary] { &self.active_sessions }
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
    pub fn tokens(&self) -> ShellTokens { ShellTokens::resolve(self.dark, self.landscape, self.high_contrast) }
    pub fn icons(&self) -> &ShellIcons { &self.icons }
    pub fn is_sidebar_visible(&self, viewport_width: f32) -> bool {
        if viewport_width < SIDEBAR_AUTOCOLLAPSE_WIDTH {
            self.sidebar_narrow_open
        } else {
            self.sidebar_open
        }
    }
    pub fn landscape_picker_open(&self) -> bool { self.landscape_picker_open }
    pub fn toggle_landscape_picker(&mut self) { self.landscape_picker_open = !self.landscape_picker_open; }
    pub fn close_landscape_picker(&mut self) { self.landscape_picker_open = false; }
    pub fn return_to_welcome(&mut self) {
        if self.screen != ShellScreen::Welcome { self.start_new_session(); }
    }
    pub fn toggle_sidebar(&mut self) {
        if self.last_viewport_width.get() < SIDEBAR_AUTOCOLLAPSE_WIDTH {
            self.sidebar_narrow_open = !self.sidebar_narrow_open;
        } else {
            self.sidebar_open = !self.sidebar_open;
        }
    }
    pub fn open_auth_prompt(&mut self) { self.welcome.auth_prompt_open = true; }
    pub fn cancel_auth_prompt(&mut self) { self.welcome.auth_prompt_open = false; self.last_error = None; }
    pub fn clear_last_error(&mut self) { self.last_error = None; }
    pub fn set_catboy_hovered(&mut self, hovered: bool) {
        self.welcome.catboy_hovered = hovered;
        if !hovered {
            self.welcome.catboy_pointer_uv = [0.5, 0.45];
        }
    }
    pub fn set_catboy_pointer_uv(&mut self, x: f32, y: f32, w: f32, h: f32) {
        if w > 1.0 && h > 1.0 {
            self.welcome.catboy_pointer_uv = [(x / w).clamp(0.0, 1.0), (y / h).clamp(0.0, 1.0)];
        }
    }
    pub fn catboy_pointer_uv(&self) -> [f32; 2] { self.welcome.catboy_pointer_uv }

    fn allocate_session_id(&mut self, root_id: &str) -> String {
        let pid = std::process::id();
        loop {
            self.session_seq = self.session_seq.wrapping_add(1);
            let sid = format!("session-{root_id}-{}-{pid}-{}", wall_now_ms(), self.session_seq);
            if !self.attached_sessions.contains(&sid) && !self.active_sessions.iter().any(|s| s.session_id == sid) { return sid; }
        }
    }

    fn ensure_welcome_session_id(&mut self, root_id: &str) -> String {
        if let Some(sid) = self.welcome_sessions.get(root_id).cloned()
            && !self.attached_sessions.contains(&sid)
            && !self.active_sessions.iter().any(|s| s.session_id == sid)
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

    pub fn active_composer_mut(&mut self) -> &mut TextEdit {
        self.drafts.entry(self.active_session_id.clone()).or_insert_with(|| TextEdit::new(""))
    }

    pub fn start_new_session(&mut self) {
        let target = self.targets[self.selected_target_idx].clone();
        let sid = self.allocate_session_id(&target.root_id);
        self.welcome_sessions.insert(target.root_id.clone(), sid.clone());
        let gate = self.windows.switch_root(&self.active_window_id, &target.root_id);
        let _ = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).switch_session(&gate, &sid, 0);
        self.screen = ShellScreen::Welcome; self.active_root_id = target.root_id; self.active_session_id = sid;
        self.read_only = false; self.needs_reconcile = false; self.disconnect_reason = None;
        self.active_turns.clear(); self.expanded_thinking.clear(); self.pending_approval = None;
        self.pending_user_prompt = None; self.is_streaming = false; self.transcript_far_from_bottom = false;
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn cycle_welcome_target(&mut self) {
        if self.targets.is_empty() { return; }
        if self.screen == ShellScreen::Welcome
            && !self.attached_sessions.contains(&self.active_session_id)
            && !self.active_sessions.iter().any(|s| s.session_id == self.active_session_id)
        {
            self.welcome_sessions.entry(self.active_root_id.clone()).or_insert_with(|| self.active_session_id.clone());
        }
        self.selected_target_idx = (self.selected_target_idx + 1) % self.targets.len();
        let next_root = self.targets[self.selected_target_idx].root_id.clone();
        let next_sid = self.ensure_welcome_session_id(&next_root);
        self.windows.switch_root(&self.active_window_id, &next_root);
        self.active_root_id = next_root;
        self.active_session_id = next_sid;
    }

    pub fn set_landscape(&mut self, id: LandscapeId) {
        self.landscape = id;
        if let Some(d) = id.is_dark() { self.dark = d; }
    }

    pub fn toggle_theme_mode(&mut self) { self.dark = !self.dark; self.landscape = LandscapeId::None; }

    pub fn toggle_thinking_block(&mut self, block_id: &str) {
        if !self.expanded_thinking.remove(block_id) { self.expanded_thinking.insert(block_id.to_string()); }
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn toggle_thinking_collapsed(&mut self) {
        let ids: Vec<String> = self.active_turns.iter().flat_map(|t| &t.blocks)
            .filter(|b| b.category == RenderBlockCategory::Thinking).map(|b| b.block_id.clone()).collect();
        if ids.is_empty() { self.expanded_thinking.clear(); }
        else if ids.iter().any(|id| !self.expanded_thinking.contains(id)) { self.expanded_thinking.extend(ids); }
        else { for id in ids { self.expanded_thinking.remove(&id); } }
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub fn select_auth_provider(&mut self, provider: &str) {
        self.welcome.auth_provider = provider.to_string();
        self.welcome.auth_model = default_model_for_provider(provider);
    }

    pub fn submit_auth_configuration(&mut self) {
        let input = build_auth_input(&self.welcome);
        if input.api_key.is_empty() {
            self.last_error = Some("请输入有效的 API Key。".into());
            return;
        }
        let sup = Arc::clone(&self.supervisor);
        let res = sup.lock().unwrap_or_else(|e| e.into_inner()).configure_auth(&self.active_session_id, input);
        match res {
            Ok(()) => { self.welcome.auth_prompt_open = false; self.last_error = None; self.poll_supervisor(); }
            Err(err) => self.last_error = Some(err),
        }
    }

    pub fn submit_active_prompt(&mut self) {
        if self.read_only || self.needs_reconcile || self.is_streaming { return; }
        let text_val = self.active_composer().text.trim().to_string();
        if text_val.is_empty() { return; }
        if !self.welcome.auth_status.configured { self.welcome.auth_prompt_open = true; return; }
        let sup = Arc::clone(&self.supervisor);
        if self.screen == ShellScreen::Welcome {
            let target = self.targets[self.selected_target_idx].clone();
            let prev_sid = self.active_session_id.clone();
            let sid = self.ensure_welcome_session_id(&target.root_id);
            let gate = self.windows.switch_root(&self.active_window_id, &target.root_id);
            let spec = target.into_open_spec(sid.clone(), text_val.chars().take(28).collect());
            if let Err(err) = sup.lock().unwrap_or_else(|e| e.into_inner()).open_or_attach_session(&gate, spec) {
                self.last_error = Some(err); return;
            }
            self.welcome_sessions.remove(&target.root_id);
            if sid != prev_sid && let Some(draft) = self.drafts.remove(&prev_sid) { self.drafts.insert(sid.clone(), draft); }
            self.active_root_id = target.root_id; self.active_session_id = sid.clone();
            self.attached_sessions.insert(sid); self.screen = ShellScreen::Conversation;
        }
        let gate = self.windows.get(&self.active_window_id).cloned()
            .unwrap_or_else(|| SwitchGate::new(&self.active_window_id, &self.active_root_id, 1, 1));
        if !self.attached_sessions.contains(&self.active_session_id) {
            let sid = self.active_session_id.clone();
            if let Err(err) = self.attach_session_with_gate(&gate, &sid) { self.last_error = Some(err); return; }
        }
        self.client_turn_counter = self.client_turn_counter.wrapping_add(1);
        let req = PromptSubmission {
            gate, session_id: self.active_session_id.clone(),
            client_turn_id: format!("ct-{}", self.client_turn_counter), text: text_val.clone(), model_override: None,
        };
        let send_res = sup.lock().unwrap_or_else(|e| e.into_inner()).send_prompt(req);
        match send_res {
            Ok(()) => {
                *self.active_composer_mut() = TextEdit::new("");
                self.is_streaming = true; self.pending_user_prompt = Some(text_val);
                self.last_error = None; self.poll_supervisor();
            }
            Err(err) => self.last_error = Some(err),
        }
    }

    pub fn abort_active_turn(&mut self) {
        if !self.is_streaming { return; }
        let Some(gate) = self.windows.get(&self.active_window_id).cloned() else { return; };
        let req = TurnAbortRequest { gate, session_id: self.active_session_id.clone(), reason: "用户中断".into() };
        let sup = Arc::clone(&self.supervisor);
        let _ = sup.lock().unwrap_or_else(|e| e.into_inner()).abort_turn(req);
        self.poll_supervisor();
    }

    pub fn resolve_active_approval(&mut self, approved: bool) {
        let (Some(card), Some(gate)) = (self.pending_approval.clone(), self.windows.get(&self.active_window_id).cloned()) else { return; };
        let now_ms = self.now_ms();
        if approved && !card.allow_ready(now_ms) { return; }
        let res = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).resolve_approval(&gate, card.into_decision(approved), now_ms);
        match res {
            Ok(_) => { self.pending_approval = None; self.poll_supervisor(); }
            Err(err) => self.last_error = Some(err.to_string()),
        }
    }

    pub fn reconcile_active_session(&mut self) {
        let res = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).reconcile_after_reconnect(&self.active_session_id);
        match res {
            Ok(turns) => {
                self.active_turns = turns;
                self.turn_version = self.turn_version.wrapping_add(1);
                self.poll_supervisor();
                if self.needs_reconcile { self.disconnect_reason = Some("正在核对历史记录...".into()); }
            }
            Err(err) => self.last_error = Some(err),
        }
    }

    pub fn poll_supervisor(&mut self) -> bool {
        let events = self.supervisor.lock().unwrap_or_else(|e| e.into_inner()).poll_events();
        if events.is_empty() { return false; }
        let active_gate = self.windows.get(&self.active_window_id).cloned();
        let mut changed = false;
        for ev in events {
            if let (Some(g), Some(ag)) = (ev.gate(), active_gate.as_ref()) && !ag.accepts(g) { continue; }
            changed |= apply_supervisor_event(self, ev);
        }
        changed
    }

    pub fn handle_global_key(&mut self, ev: &KeyEvent, _tx: &mut Tx) -> bool {
        match match_shell_shortcut(ev, self.active_composer().is_composing()) {
            Some(ShellShortcut::ToggleSidebar) => { self.toggle_sidebar(); true }
            Some(ShellShortcut::ToggleThinking) => { self.toggle_thinking_collapsed(); true }
            Some(ShellShortcut::Escape) if self.landscape_picker_open => { self.landscape_picker_open = false; true }
            Some(ShellShortcut::Escape) if self.welcome.auth_prompt_open => { self.cancel_auth_prompt(); true }
            Some(ShellShortcut::Escape) if self.is_streaming => { self.abort_active_turn(); true }
            _ => false,
        }
    }

    pub fn view_entry(state: &Self, cx: &mut Cx<Self>) -> El {
        let tok = state.tokens();
        cx.focus_ring(2.0, 3.0, tok.accent);
        cx.caption_color(tok.ink);
        cx.press_cursor(Cursor::Pointer);
        cx.disabled_cursor(Cursor::NotAllowed);
        state.build_shell_view_with_viewport(cx.env().scale, cx.window_focused(), cx.window_width(), cx.window_height(), cx.chrome_insets().trailing)
    }

    pub fn build_shell_view(&self) -> El { self.build_shell_view_with_env(1.0, true) }
    pub fn build_shell_view_with_env(&self, scale: f32, focused: bool) -> El { self.build_shell_view_with_viewport(scale, focused, 1280.0, 820.0, 0.0) }
}

fn wall_now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
