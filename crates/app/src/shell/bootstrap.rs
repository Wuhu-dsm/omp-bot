use super::*;

impl OmpAppShell {
    pub fn new(supervisor: Box<dyn SupervisorFrontendBoundary>) -> Self {
        Self::new_with_ui_state(Arc::from(supervisor), None)
    }

    pub fn new_with_ui_state(boundary: SharedBoundary, ui_state_path: Option<PathBuf>) -> Self {
        let mut windows = WindowMap::new();
        let window_id = format!("window-{}", Self::next_sequence());
        windows.switch_root(&window_id, "root-default");
        let initial_session = format!("session-root-default-{}-{}-{}", wall_now_ms(), std::process::id(), Self::next_sequence());
        let notification_rx = boundary.subscribe_notifications();
        let mut shell = Self {
            boundary,
            notification_rx,
            windows,
            webview: Preview::default(),
            assets: BrandAssets::new(Arc::new(|| {})),
            icons: ShellIcons::load(),
            ui_state: UiStateStore::new(ui_state_path),
            dark: false,
            landscape: LandscapeId::None,
            scenery: scenery::Scenery::default(),
            landscape_picker_open: false,
            high_contrast: Cell::new(false),
            reduced_transparency: Cell::new(false),
            reduced_motion: Cell::new(false),
            sidebar_open: true,
            sidebar_narrow_open: false,
            last_viewport_width: Cell::new(1280.0),
            expanded_thinking: HashSet::new(),
            screen: ShellScreen::Welcome,
            active_window_id: window_id,
            active_root_id: "root-default".into(),
            active_session_id: initial_session.clone(),
            read_only: false,
            is_streaming: false,
            is_hydrating: false,
            abort_requested: false,
            transcript_far_from_bottom: false,
            pending_user_prompt: None,
            needs_reconcile: false,
            disconnect_reason: None,
            session_items: Vec::new(),
            welcome_sessions: HashMap::from([("root-default".into(), initial_session)]),
            active_turns: Vec::new(),
            block_bodies: HashMap::new(),
            turn_version: 1,
            history: Default::default(),
            reader: Default::default(),
            rich: Default::default(),
            connection: Default::default(),
            queue: Default::default(),
            conversation: Default::default(),
            completion: Default::default(),
            preferences: Default::default(),
            attachments: Default::default(),
            aside: Default::default(),
            panels: panels::Panels::default(),
            editing: HashMap::new(),
            viewport_height: Cell::new(820.),
            drafts: HashMap::new(),
            pending_approval: None,
            usage: UsageSnapshot::default(),
            client_rss_bytes: Self::memory_rss_bytes(),
            next_memory_sample_ms: 1_000,
            host_rss_bytes: 0,
            active_workers: 0,
            welcome: WelcomeViewState::default(),
            targets: vec![WorkspaceTarget::from_current_dir()],
            selected_target_idx: 0,
            base_epoch_ms: wall_now_ms(),
            frame_time_ms: 0,
            waker: None,
            approval_wake_gen: Arc::new(AtomicU64::new(0)),
            approval_guard_rendered_ready: false,
            last_error: None,
        };
        shell.restore_appearance();
        let _ = shell.restore_last_session_from_mtp();
        shell
    }

    pub fn build_app_spec() -> AppSpec<Self> {
        let mut spec = AppSpec::without_init("Catboy", (1280.0, 820.0), Self::view_entry);
        spec.min_size = Some((500.0, 480.0));
        spec.fonts = APP_FONTS;
        spec.families = APP_FAMILIES;
        spec.setup = Some(|s: &mut Self, waker: Waker| {
            s.waker = Some(waker.clone());
            s.assets.rebind_waker(waker.clone());
            s.boundary.watch_window(&waker);
            notifications::schedule_approval_guard_wakeup(s);
        });
        spec.poll = Some(|s, time, tx| {
            s.restore_reading_position(tx);
            s.restore_aside(tx);
            s.poll_reader(tx) | s.poll_tick(time) | s.poll_connection(tx) | s.poll_completion(tx)
        });
        spec.on_key = Some(Self::handle_global_key);
        spec
    }

    pub fn into_app(self) -> App<Self> {
        let scheme = self.color_scheme();
        Self::build_app_spec()
            .with_state(self)
            .color_scheme(scheme)
            .titlebar(Titlebar::new(TOPBAR_HEIGHT))
            .on_key_capture(Self::handle_global_key)
    }

    pub fn color_scheme(&self) -> ColorScheme {
        if self.dark { ColorScheme::Dark } else { ColorScheme::Light }
    }
}
