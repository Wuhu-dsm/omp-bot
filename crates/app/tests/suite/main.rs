use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use omp_app::{OmpAppShell, ShellScreen};
use omp_app::shell::welcome::WorkspaceTarget;
use omp_protocol::{
    ApprovalDecision, ApprovalRequest, AuthConfigInput, AuthStatus, BlockStatus, OpenSessionSpec,
    PromptSubmission, RenderBlock, RenderBlockCategory, SessionSummary, SessionTemperature,
    SupervisorEvent, SwitchGate, TurnAbortRequest, TurnProjection, WorkerConnectionState,
    WorkerMode,
};
use omp_supervisor::{
    ApprovalArbiter, ApprovalError, ArbiterRouter, DEFAULT_MAX_CONCURRENT_LSP, FrontendWaker,
    SqliteError, SupervisorEngine, SupervisorFrontendBoundary,
};
use rune::{Env, Ime, Key, KeyEvent, Mods, Runtime};

#[derive(Default)]
struct MockBackendState {
    sessions: Vec<SessionSummary>,
    turns: HashMap<String, Vec<TurnProjection>>,
    last_active_session_id: Option<String>,
    session_files: HashMap<String, String>,
    events: VecDeque<SupervisorEvent>,
    arbiter: ArbiterRouter,
    auth: AuthStatus,
    read_only_sessions: HashMap<String, bool>,
    disconnected: HashMap<String, bool>,
    fail_auth_once: Option<String>,
    open_calls: Vec<OpenSessionSpec>,
    prompt_calls: Vec<PromptSubmission>,
    abort_calls: Vec<TurnAbortRequest>,
    auth_configs: Vec<AuthConfigInput>,
    approval_resolutions: Vec<ApprovalDecision>,
    reconcile_calls: Vec<String>,
    shutdown_count: usize,
    active_gates: HashMap<String, SwitchGate>,
}

#[derive(Clone)]
struct LoopbackSupervisor {
    shared: Arc<Mutex<MockBackendState>>,
}

impl LoopbackSupervisor {
    fn new(configured: bool) -> (Self, Arc<Mutex<MockBackendState>>) {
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
}

impl SupervisorFrontendBoundary for LoopbackSupervisor {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> {
        let st = self.shared.lock().unwrap();
        Ok(st.sessions.iter().take(limit).cloned().collect())
    }

    fn last_active_session_id(&mut self) -> Result<Option<String>, SqliteError> {
        Ok(self.shared.lock().unwrap().last_active_session_id.clone())
    }

    fn session_file_for(&mut self, session_id: &str) -> Result<Option<String>, SqliteError> {
        Ok(self.shared.lock().unwrap().session_files.get(session_id).cloned())
    }

    fn switch_session(
        &mut self,
        gate: &SwitchGate,
        session_id: &str,
        tail_turns: usize,
    ) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError> {
        let mut st = self.shared.lock().unwrap();
        st.arbiter.fail_close_window_gate(gate, "switched");
        st.active_gates.insert(session_id.to_string(), gate.clone());
        let Some(summary) = st.sessions.iter().find(|s| s.session_id == session_id).cloned() else {
            return Ok(None);
        };
        let turns = st.turns.get(session_id).cloned().unwrap_or_default();
        let start = turns.len().saturating_sub(tail_turns);
        Ok(Some((summary, turns[start..].to_vec())))
    }

    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64) {
        self.shared.lock().unwrap().arbiter.submit_request(request, shown_at_ms);
    }

    fn resolve_approval(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError> {
        let mut st = self.shared.lock().unwrap();
        let resolved = st.arbiter.resolve(active_gate, decision, now_ms)?;
        st.approval_resolutions.push(resolved.clone());
        st.events.push_back(SupervisorEvent::ApprovalCleared {
            gate: active_gate.clone(),
            request_id: resolved.request_id.clone(),
            decision: resolved.clone(),
        });
        Ok(resolved)
    }

    fn set_waker(&mut self, _waker: Option<FrontendWaker>) {}

    fn open_or_attach_session(
        &mut self,
        gate: &SwitchGate,
        spec: OpenSessionSpec,
    ) -> Result<SessionSummary, String> {
        let mut st = self.shared.lock().unwrap();
        st.open_calls.push(spec.clone());
        st.last_active_session_id = Some(spec.session_id.clone());
        if let Some(ref f) = spec.session_file {
            st.session_files.insert(spec.session_id.clone(), f.clone());
        }
        st.active_gates.insert(spec.session_id.clone(), gate.clone());
        if spec.read_only {
            st.read_only_sessions.insert(spec.session_id.clone(), true);
        }
        let summary = match st.sessions.iter().find(|s| s.session_id == spec.session_id).cloned() {
            Some(s) => s,
            None => {
                let s = SessionSummary {
                    session_id: spec.session_id.clone(),
                    root_id: spec.root_id.clone(),
                    repo_root: spec.repo_root.clone(),
                    cwd: spec.cwd.clone(),
                    title: spec.title.clone(),
                    temperature: SessionTemperature::Hot,
                    worker_mode: spec.mode,
                    turn_count: 0,
                    last_activity_ms: 1_700_000_000_000,
                    start_meta: spec.start_meta.clone(),
                };
                st.sessions.insert(0, s.clone());
                s
            }
        };
        let turns = st.turns.get(&spec.session_id).cloned().unwrap_or_default();
        let ro = st.read_only_sessions.get(&spec.session_id).copied().unwrap_or(spec.read_only);
        let auth = st.auth.clone();
        st.events.push_back(SupervisorEvent::SessionOpened {
            gate: gate.clone(),
            summary: summary.clone(),
            turns,
            read_only: ro,
        });
        st.events.push_back(SupervisorEvent::AuthChecked {
            session_id: spec.session_id,
            auth,
        });
        Ok(summary)
    }

    fn check_auth(&mut self, session_id: &str) -> Result<(), String> {
        let mut st = self.shared.lock().unwrap();
        let auth = st.auth.clone();
        st.events.push_back(SupervisorEvent::AuthChecked {
            session_id: session_id.to_string(),
            auth,
        });
        Ok(())
    }

    fn configure_auth(&mut self, session_id: &str, auth: AuthConfigInput) -> Result<(), String> {
        let mut st = self.shared.lock().unwrap();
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
        st.events.push_back(SupervisorEvent::AuthChecked {
            session_id: session_id.to_string(),
            auth: updated,
        });
        Ok(())
    }

    fn send_prompt(&mut self, req: PromptSubmission) -> Result<(), String> {
        let mut st = self.shared.lock().unwrap();
        if st.read_only_sessions.get(&req.session_id).copied().unwrap_or(false) {
            return Err("read-only".into());
        }
        if st.disconnected.get(&req.session_id).copied().unwrap_or(false) {
            return Err("disconnected; reconcile required".into());
        }
        st.prompt_calls.push(req);
        Ok(())
    }

    fn abort_turn(&mut self, req: TurnAbortRequest) -> Result<(), String> {
        let mut st = self.shared.lock().unwrap();
        st.abort_calls.push(req.clone());
        st.events.push_back(SupervisorEvent::TurnCompleted {
            gate: req.gate,
            session_id: req.session_id,
            turn_seq: 1,
            aborted: true,
            error: None,
            usage: None,
        });
        Ok(())
    }

    fn reconcile_after_reconnect(&mut self, session_id: &str) -> Result<Vec<TurnProjection>, String> {
        let mut st = self.shared.lock().unwrap();
        st.reconcile_calls.push(session_id.to_string());
        st.disconnected.insert(session_id.to_string(), false);
        let turns = st.turns.get(session_id).cloned().unwrap_or_default();
        st.events.push_back(SupervisorEvent::ConnectionStateChanged {
            session_id: session_id.to_string(),
            state: WorkerConnectionState::Reconnected,
        });
        Ok(turns)
    }

    fn poll_events(&mut self) -> Vec<SupervisorEvent> {
        let mut st = self.shared.lock().unwrap();
        st.events.drain(..).collect()
    }

    fn get_blob(&self, _blob_id: &str) -> Option<Vec<u8>> {
        None
    }

    fn shutdown(&mut self) -> Result<(), String> {
        self.shared.lock().unwrap().shutdown_count += 1;
        Ok(())
    }
}

fn launch_headless(shell: OmpAppShell) -> Runtime<OmpAppShell> {
    let mut rt = shell
        .into_app()
        .headless_runtime((1280.0, 820.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn m1_1_welcome_status_bar_icons_and_empty_config_cancel() {
    let (sup, shared) = LoopbackSupervisor::new(false);
    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);

    assert_eq!(rt.state.screen(), ShellScreen::Welcome);

    // Trigger AuthChecked(configured: false) as worker startup would.
    shared.lock().unwrap().events.push_back(SupervisorEvent::AuthChecked {
        session_id: "session-default".into(),
        auth: AuthStatus {
            configured: false,
            provider: None,
            model_id: None,
            reason: Some("未检测到可用凭据".into()),
        },
    });
    rt.frame(0.016);

    assert!(rt.state.auth_prompt_open());
    let elems = rt.elements();
    for el in &elems {
        if let Some(txt) = &el.text {
            assert!(!txt.contains("omp-bot"), "welcome must omit omp-bot text: {txt}");
        }
    }

    // 30 px bottom status bar, left usage + memory, right empty (0 buttons inside status-bar).
    let (rect, _) = rt.presented("status-bar").expect("status-bar presented");
    assert!((rect[2] - 1280.0).abs() < 1.0);
    assert!((rect[3] - 30.0).abs() < 1.0);
    assert!(rt.find("status-bar-usage").is_some());
    assert!(rt.find("status-bar-memory").is_some());
    assert!(rt.find_all_by_role_in("status-bar", "button", "").is_empty());

    // Cancel empty-config prompt -> 0 prompt requests issued.
    rt.click("auth-cancel");
    assert!(!rt.state.auth_prompt_open());
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);

    // Open & configure auth: empty key is rejected without silent fake key; real key succeeds.
    rt.click("welcome-open-auth");
    assert!(rt.state.auth_prompt_open());
    rt.click("auth-confirm");
    assert!(rt.state.auth_prompt_open());
    assert_eq!(rt.state.last_error(), Some("请输入有效的 API Key。"));
    assert_eq!(shared.lock().unwrap().auth_configs.len(), 0);
    rt.state.auth_key_edit_mut().insert("sk-test-local-123");
    rt.click("auth-confirm");
    assert!(!rt.state.auth_prompt_open());
    assert!(rt.state.auth_status().configured);
    assert_eq!(shared.lock().unwrap().auth_configs.len(), 1);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);

    // Enter conversation then click top-left 18pt cat face icon to return to welcome.
    rt.state.enter_conversation();
    rt.frame(0.016);
    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    rt.click("brand-home-icon");
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);
}

#[test]
fn m1_2_multiline_ime_guard_drafts_streaming_blocks_and_abort_resend() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "root-b".into(),
        label: "repo-b".into(),
        repo_root: "d:/repo-b".into(),
        cwd: "d:/repo-b".into(),
        branch: "dev".into(),
    });
    let mut rt = launch_headless(shell);

    rt.state.poll_supervisor();
    shared.lock().unwrap().events.push_back(SupervisorEvent::AuthChecked {
        session_id: "session-default".into(),
        auth: AuthStatus {
            configured: true,
            provider: Some("anthropic".into()),
            model_id: Some("claude-sonnet-4-5".into()),
            reason: None,
        },
    });
    rt.frame(0.016);

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("line1".into())));
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::SHIFT });
    rt.key(KeyEvent::from(Key::Text("line2".into())));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "line1\nline2");
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);

    // IME Preedit blocks Enter, Ctrl+B, Ctrl+T, and Esc until Ime::Commit.
    let sidebar_before = rt.state.sidebar_open();
    let thinking_before = rt.state.is_thinking_collapsed();
    rt.ime(Ime::Preedit("zhongwen".into(), Some((0, 8)), Vec::new()));
    rt.frame(0.016);
    assert_eq!(rt.focused_preedit(), Some(("zhongwen", Some((0, 8)))));

    rt.key(KeyEvent::from(Key::Enter));
    rt.key(KeyEvent { key: Key::Command('b'), mods: Mods::CTRL | Mods::CMD });
    rt.key(KeyEvent { key: Key::Command('t'), mods: Mods::CTRL | Mods::CMD });
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
    assert_eq!(rt.state.sidebar_open(), sidebar_before);
    assert_eq!(rt.state.is_thinking_collapsed(), thinking_before);

    rt.ime(Ime::Commit("中文".into()));
    rt.frame(0.016);
    assert!(rt.focused_preedit().is_none());
    assert_eq!(rt.state.composer().text, "line1\nline2中文");

    // Draft preservation per root across switches.
    rt.click("welcome-workspace-pill");
    assert_eq!(rt.state.active_root_id(), "root-b");
    assert_eq!(rt.state.composer().text, "");
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("draft-b".into())));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "draft-b");

    rt.click("welcome-workspace-pill");
    assert_eq!(rt.state.active_root_id(), "root-default");
    assert_eq!(rt.state.composer().text, "line1\nline2中文");

    // Enter sends prompt.
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 1);
    assert_eq!(shared.lock().unwrap().prompt_calls[0].text, "line1\nline2中文");
    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert!(rt.state.is_active_streaming());
    assert!(rt.find("composer-card").is_some());
    assert!(rt.find("composer-tray").is_none(), "conversation composer must not wrap in welcome composer-tray");

    // Stream 8-category RenderBlocks into El::virtual_rows.
    let active_sid = rt.state.active_session_id().to_string();
    let gate = rt.state.windows().get("main").unwrap().clone();
    {
        let mut st = shared.lock().unwrap();
        st.events.push_back(SupervisorEvent::TurnStarted {
            gate: gate.clone(),
            session_id: active_sid.clone(),
            turn_seq: 1,
            entry_id: "u1".into(),
            user_text: "line1\nline2中文".into(),
        });
        for (i, cat) in RenderBlockCategory::ALL.iter().enumerate() {
            st.events.push_back(SupervisorEvent::BlockUpdated {
                gate: gate.clone(),
                session_id: active_sid.clone(),
                turn_seq: 2,
                block: RenderBlock {
                    block_id: format!("blk-{i}"),
                    entry_id: "a1".into(),
                    segment_id: format!("seg-{i}"),
                    content_epoch: 1,
                    category: *cat,
                    title: format!("Block {i}"),
                    tool_name: None,
                    status: BlockStatus::Done,
                    summary: format!("summary {i}"),
                    body_blob_id: None,
                },
                body_text: Some(format!("body {i}")),
            });
        }
    }
    rt.frame(0.016);
    assert!(rt.find("transcript-rows").is_some());
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[1].blocks.len(), 8);

    // Ctrl+T toggles thinking collapse when not composing.
    rt.key(KeyEvent { key: Key::Command('t'), mods: Mods::CTRL | Mods::CMD });
    rt.frame(0.016);
    assert_ne!(rt.state.is_thinking_collapsed(), thinking_before);

    // Stop button aborts turn, unlocking composer for resend.
    rt.click("composer-stop");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().abort_calls.len(), 1);
    assert!(!rt.state.is_active_streaming());

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("resend".into())));
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 2);
}

#[test]
fn m1_3_approval_500ms_guard_switch_gate_disconnect_and_readonly() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell
        .switch_window_session("main", "root-a", "sess-a", 30)
        .unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    let open_spec = OpenSessionSpec {
        session_id: "sess-a".into(),
        root_id: "root-a".into(),
        repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(),
        session_file: None,
        mode: WorkerMode::FullRepo,
        title: "A".into(),
        read_only: false,
        start_meta: None,
    };
    {
        let mut st = shared.lock().unwrap();
        st.sessions.push(SessionSummary {
            session_id: "sess-a".into(),
            root_id: "root-a".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title: "A".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 0,
            last_activity_ms: 100,
            start_meta: None,
        });
        st.active_gates.insert("sess-a".into(), gate.clone());
        let _ = open_spec;
    }

    // Advance virtual frame clock so virtual time dominates wall_now_ms() under parallel load.
    rt.frame(1.0);

    // Submit approval req-1 at virtual t=0.
    let req1 = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-1".into(),
        tool_call_id: "tc-1".into(),
        tool_name: "bash".into(),
        summary: "写入 memory.txt".into(),
        requested_at_ms: 1,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req1.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(
            req1,
            "允许写入 memory.txt 吗？",
            Some("echo ok > memory.txt".into()),
            false,
        ));
    }
    rt.frame(0.016);
    assert!(rt.find("approval-card").is_some());

    // Early approve at +200 ms (< 500 ms) must stay blocked.
    rt.frame(0.2);
    rt.state.resolve_active_approval(true);
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 0);
    assert!(rt.state.pending_approval().is_some());

    // After >= 500 ms total (+400 ms more), allow succeeds.
    rt.frame(0.4);
    rt.click("approval-allow-once");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    assert!(shared.lock().unwrap().approval_resolutions[0].approved);
    assert!(rt.state.pending_approval().is_none());

    // Immediate deny at +10 ms succeeds without waiting 500 ms.
    let req2 = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-2".into(),
        tool_call_id: "tc-2".into(),
        tool_name: "write".into(),
        summary: "修改配置".into(),
        requested_at_ms: 2,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req2.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(req2, "修改配置", None, false));
    }
    rt.frame(0.010);
    rt.click("approval-deny");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 2);
    assert!(!shared.lock().unwrap().approval_resolutions[1].approved);

    // SwitchGate fail-closed on root switch.
    let req3 = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-3".into(),
        tool_call_id: "tc-3".into(),
        tool_name: "bash".into(),
        summary: "stale".into(),
        requested_at_ms: 3,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req3.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(req3, "stale", None, false));
    }
    rt.frame(0.016);
    assert!(rt.state.pending_approval().is_some());
    let next_gate = rt.state.switch_window_session("main", "root-b", "sess-a", 30).unwrap();
    assert_ne!(next_gate.switch_seq, gate.switch_seq);
    assert!(rt.state.pending_approval().is_none());
    assert_eq!(shared.lock().unwrap().arbiter.pending_count(), 0);

    // Disconnect blocks resend until reconcile_after_reconnect.
    shared.lock().unwrap().disconnected.insert("sess-a".into(), true);
    shared.lock().unwrap().events.push_back(SupervisorEvent::ConnectionStateChanged {
        session_id: "sess-a".into(),
        state: WorkerConnectionState::Disconnected { reason: "eof".into() },
    });
    rt.frame(0.016);
    assert!(rt.find("disconnect-banner").is_some());
    *rt.state.composer_mut() = rune_edit::TextEdit::new("should-block");
    rt.state.submit_active_prompt();
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);

    rt.click("reconnect-reconcile");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().reconcile_calls.len(), 1);
    assert!(rt.find("disconnect-banner").is_none());

    // Read-only session blocks send.
    let ro_gate = rt.state.windows().get("main").unwrap().clone();
    shared.lock().unwrap().read_only_sessions.insert("sess-ro".into(), true);
    shared.lock().unwrap().events.push_back(SupervisorEvent::SessionOpened {
        gate: ro_gate,
        summary: SessionSummary {
            session_id: "sess-ro".into(),
            root_id: "root-ro".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title: "RO".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 0,
            last_activity_ms: 200,
            start_meta: None,
        },
        turns: Vec::new(),
        read_only: true,
    });
    rt.frame(0.016);
    assert!(rt.state.is_active_read_only());
    assert!(rt.find("composer-readonly-banner").is_some());
    *rt.state.composer_mut() = rune_edit::TextEdit::new("blocked-readonly");
    rt.state.submit_active_prompt();
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
}

#[test]
fn m1_4_restart_opens_last_root_from_mtp_and_resumes_without_duplication() {
    let dir = std::env::temp_dir().join(format!("omp-app-m14-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("mtp_restart.db");

    // Run 1: persist 2 turns on root-m14 via real SupervisorEngine / MtpStore.
    {
        let mut engine = SupervisorEngine::open(&db_path, DEFAULT_MAX_CONCURRENT_LSP).unwrap();
        let summary = SessionSummary {
            session_id: "sess-m14".into(),
            root_id: "root-m14".into(),
            repo_root: "d:/repo-m14".into(),
            cwd: "d:/repo-m14".into(),
            title: "恢复会话".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 2,
            last_activity_ms: 1_700_000_000_500,
            start_meta: None,
        };
        let t1 = TurnProjection {
            session_id: "sess-m14".into(),
            turn_seq: 1,
            role: "user".into(),
            entry_id: "e-1".into(),
            preview_text: "第一轮提问".into(),
            blocks: Vec::new(),
            updated_at_ms: 100,
        };
        let t2 = TurnProjection {
            session_id: "sess-m14".into(),
            turn_seq: 2,
            role: "assistant".into(),
            entry_id: "e-2".into(),
            preview_text: "第一轮回答".into(),
            blocks: vec![RenderBlock {
                block_id: "b-2".into(),
                entry_id: "e-2".into(),
                segment_id: "s-0".into(),
                content_epoch: 1,
                category: RenderBlockCategory::MarkdownText,
                title: "Reply".into(),
                tool_name: None,
                status: BlockStatus::Done,
                summary: "第一轮回答".into(),
                body_blob_id: None,
            }],
            updated_at_ms: 200,
        };
        engine.mtp.upsert_session_summary(&summary).unwrap();
        engine.mtp.upsert_turn(&t1).unwrap();
        engine.mtp.upsert_turn(&t2).unwrap();
        engine.shutdown().unwrap();
    }

    // Run 2: restart OmpAppShell with fresh SupervisorEngine on the same MTP DB.
    let engine2 = SupervisorEngine::open(&db_path, DEFAULT_MAX_CONCURRENT_LSP).unwrap();
    let shell2 = OmpAppShell::new(Box::new(engine2));
    let rt = launch_headless(shell2);

    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt.state.active_root_id(), "root-m14");
    assert_eq!(rt.state.active_session_id(), "sess-m14");
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[0].preview_text, "第一轮提问");
    assert_eq!(rt.state.active_turns()[1].blocks[0].summary, "第一轮回答");
    drop(rt);
    let _ = std::fs::remove_dir_all(&dir);
}

fn has_text(rt: &Runtime<OmpAppShell>, needle: &str) -> bool {
    rt.elements().iter().any(|e| e.text.as_deref().is_some_and(|t| t.contains(needle)))
}

#[test]
fn cr_error_notice_renders_and_dismisses_in_welcome_and_conversation() {
    let (sup, st) = LoopbackSupervisor::new(false);
    st.lock().unwrap().fail_auth_once = Some("凭据校验失败".into());
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "r-err".into(),
        label: "err-repo".into(),
        repo_root: "d:/repo-err".into(),
        cwd: "d:/repo-err".into(),
        branch: "main".into(),
    });
    let mut rt = launch_headless(shell);

    // Before initial auth probe completes, welcome must not prematurely flash the unconfigured banner.
    assert!(rt.find("welcome-auth-banner").is_none());
    rt.state.probe_initial_auth();
    rt.frame(0.016);
    assert!(rt.state.auth_prompt_open());
    rt.click("auth-cancel");
    rt.frame(0.016);

    rt.click("welcome-open-auth");
    rt.frame(0.016);
    rt.state.auth_key_edit_mut().insert("sk-bad-123");
    rt.click("auth-confirm");
    rt.frame(0.016);

    assert_eq!(rt.state.last_error(), Some("凭据校验失败"));
    assert!(rt.find("error-notice-banner").is_some());
    assert!(has_text(&rt, "提示：凭据校验失败"));

    rt.click("error-notice-close");
    rt.frame(0.016);
    assert!(rt.state.last_error().is_none());
    assert!(rt.find("error-notice-banner").is_none());

    // Now configure auth, start conversation, and trigger a backend prompt error.
    rt.state.auth_key_edit_mut().insert("sk-valid-123");
    rt.click("auth-confirm");
    rt.frame(0.016);
    rt.click("composer-input");
    rt.state.composer_mut().insert("第一句");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(rt.state.screen(), ShellScreen::Conversation);

    // Abort streaming, then mark backend disconnected without event so next prompt triggers real backend error.
    rt.click("composer-stop");
    rt.frame(0.016);
    let sid = rt.state.active_session_id().to_string();
    st.lock().unwrap().disconnected.insert(sid, true);
    rt.click("composer-input");
    rt.state.composer_mut().insert("触发后端错误");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);

    assert_eq!(rt.state.last_error(), Some("disconnected; reconcile required"));
    assert!(rt.find("error-notice-banner").is_some());
    assert!(has_text(&rt, "提示：disconnected; reconcile required"));

    // Narrow 640x480 must keep >= 16dp horizontal padding on conversation error banner.
    rt.set_viewport((640.0, 480.0), 1.0);
    rt.frame(0.016);
    let (err_rect, _) = rt.presented("error-notice-banner").expect("narrow error banner presented");
    assert!(err_rect[0] >= 15.5, "error banner left edge must keep >=16dp inset at 640dp: {err_rect:?}");
    assert!(err_rect[0] + err_rect[2] <= 640.0 - 15.5, "error banner right edge must keep >=16dp inset at 640dp: {err_rect:?}");
    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);

    rt.click("error-notice-close");
    rt.frame(0.016);
    assert!(rt.state.last_error().is_none());
    assert!(rt.find("error-notice-banner").is_none());
}

#[test]
fn cr_restore_uses_last_active_session_id_and_session_file_and_renders_turns() {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut guard = st.lock().unwrap();
        guard.sessions = vec![
            SessionSummary {
                session_id: "sess-a".into(),
                root_id: "root-a".into(),
                repo_root: "d:/repo-a".into(),
                cwd: "d:/repo-a".into(),
                title: "会话 A".into(),
                temperature: SessionTemperature::Hot,
                worker_mode: WorkerMode::FullRepo,
                turn_count: 0,
                last_activity_ms: 100,
                start_meta: None,
            },
            SessionSummary {
                session_id: "sess-b".into(),
                root_id: "root-b".into(),
                repo_root: "d:/repo-b".into(),
                cwd: "d:/repo-b".into(),
                title: "会话 B".into(),
                temperature: SessionTemperature::Hot,
                worker_mode: WorkerMode::FullRepo,
                turn_count: 2,
                last_activity_ms: 200,
                start_meta: None,
            },
        ];
        guard.last_active_session_id = Some("sess-b".into());
        guard.session_files.insert("sess-b".into(), "d:/sessions/sess-b.jsonl".into());
        guard.turns.insert(
            "sess-b".into(),
            vec![
                TurnProjection {
                    session_id: "sess-b".into(),
                    turn_seq: 1,
                    role: "user".into(),
                    entry_id: "u-b1".into(),
                    preview_text: "用户消息B".into(),
                    blocks: Vec::new(),
                    updated_at_ms: 10,
                },
                TurnProjection {
                    session_id: "sess-b".into(),
                    turn_seq: 2,
                    role: "assistant".into(),
                    entry_id: "a-b1".into(),
                    preview_text: "助手回复B".into(),
                    blocks: vec![RenderBlock {
                        block_id: "blk-b1".into(),
                        entry_id: "a-b1".into(),
                        segment_id: "seg-0".into(),
                        content_epoch: 1,
                        category: RenderBlockCategory::MarkdownText,
                        title: "Reply".into(),
                        tool_name: None,
                        status: BlockStatus::Done,
                        summary: "助手回复B".into(),
                        body_blob_id: None,
                    }],
                    updated_at_ms: 20,
                },
            ],
        );
    }

    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);
    rt.frame(0.016);

    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt.state.active_session_id(), "sess-b");
    assert_eq!(rt.state.active_root_id(), "root-b");
    let guard = st.lock().unwrap();
    assert_eq!(guard.open_calls.len(), 1);
    assert_eq!(
        guard.open_calls[0].session_file.as_deref(),
        Some("d:/sessions/sess-b.jsonl")
    );
    drop(guard);

    assert!(has_text(&rt, "用户消息B"));
    assert!(has_text(&rt, "助手回复B"));
}

#[test]
fn cr_clicking_unattached_sidebar_session_attaches_before_prompt() {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut guard = st.lock().unwrap();
        guard.sessions = vec![
            SessionSummary {
                session_id: "sess-1".into(),
                root_id: "root-1".into(),
                repo_root: "d:/repo-1".into(),
                cwd: "d:/repo-1".into(),
                title: "主会话1".into(),
                temperature: SessionTemperature::Hot,
                worker_mode: WorkerMode::FullRepo,
                turn_count: 0,
                last_activity_ms: 200,
                start_meta: None,
            },
            SessionSummary {
                session_id: "sess-2".into(),
                root_id: "root-2".into(),
                repo_root: "d:/repo-2".into(),
                cwd: "d:/repo-2".into(),
                title: "侧栏未附着会话2".into(),
                temperature: SessionTemperature::ColdMtp,
                worker_mode: WorkerMode::FullRepo,
                turn_count: 0,
                last_activity_ms: 100,
                start_meta: None,
            },
        ];
        guard.last_active_session_id = Some("sess-1".into());
        guard.session_files.insert("sess-2".into(), "d:/sessions/sess-2.jsonl".into());
    }

    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);
    rt.frame(0.016);
    assert_eq!(st.lock().unwrap().open_calls.len(), 1);

    rt.click("sidebar-session-sess-2");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-2");
    assert_eq!(rt.state.active_root_id(), "root-2");
    {
        let guard = st.lock().unwrap();
        assert_eq!(guard.open_calls.len(), 2);
        assert_eq!(guard.open_calls[1].session_id, "sess-2");
        assert_eq!(
            guard.open_calls[1].session_file.as_deref(),
            Some("d:/sessions/sess-2.jsonl")
        );
    }

    rt.click("composer-input");
    rt.state.composer_mut().insert("在新会话提问");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);

    let guard = st.lock().unwrap();
    assert_eq!(guard.prompt_calls.len(), 1);
    assert_eq!(guard.prompt_calls[0].session_id, "sess-2");
    assert_eq!(guard.prompt_calls[0].text, "在新会话提问");
}

#[test]
fn challenger_empty_whitespace_ime_shift_return_and_499_vs_500ms_guard() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);

    // 1. Empty and whitespace-only prompt submission emits 0 RPCs
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
    assert_eq!(shared.lock().unwrap().open_calls.len(), 0);
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);

    rt.state.composer_mut().insert("   \n\t  ");
    rt.frame(0.016);
    rt.click("composer-send");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
    assert_eq!(shared.lock().unwrap().open_calls.len(), 0);
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);

    // Clear whitespace and test IME Preedit with Return, Shift+Return, Ctrl+B, Ctrl+T, Escape
    *rt.state.composer_mut() = rune_edit::TextEdit::new("前缀");
    rt.frame(0.016);
    rt.click("composer-input");
    let sidebar_before = rt.state.sidebar_open();
    let thinking_before = rt.state.is_thinking_collapsed();

    rt.ime(Ime::Preedit("pinyin".into(), Some((0, 6)), Vec::new()));
    rt.frame(0.016);
    rt.key(KeyEvent::from(Key::Enter));
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::SHIFT });
    rt.key(KeyEvent { key: Key::Command('b'), mods: Mods::CTRL | Mods::CMD });
    rt.key(KeyEvent { key: Key::Command('t'), mods: Mods::CTRL | Mods::CMD });
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.016);

    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
    assert_eq!(rt.state.sidebar_open(), sidebar_before);
    assert_eq!(rt.state.is_thinking_collapsed(), thinking_before);
    assert!(!rt.state.composer().text.contains('\n'), "Shift+Return during preedit must not insert newline into committed text");

    rt.ime(Ime::Commit("中文".into()));
    rt.frame(0.016);
    assert!(rt.focused_preedit().is_none());

    // 2. Exact 499 ms vs 500 ms approval guard & 0 ms Deny
    // Advance virtual frame clock by 1.0 s so virtual time dominates wall_now_ms().
    rt.frame(1.0);
    let gate = rt.state.switch_window_session("main", "root-guard", "sess-guard", 30).unwrap();
    rt.state.enter_conversation();
    let req = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-499".into(),
        tool_call_id: "tc-499".into(),
        tool_name: "bash".into(),
        summary: "Boundary guard check".into(),
        requested_at_ms: 1,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(req, "Boundary guard check", None, false));
    }
    rt.frame(0.0);
    assert!(rt.state.pending_approval().is_some());

    // At 200 ms, UI click on disabled approval-allow-once stays blocked.
    rt.frame(0.200);
    rt.click("approval-allow-once");
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 0);
    assert!(rt.state.pending_approval().is_some());

    // Advance to 499 ms total elapsed -> resolve_active_approval(true) stays blocked (VisibleGuardActive).
    // (Account for frame step inside rt.click above by resetting a fresh approval at exact 0 -> +499 ms.)
    rt.state.resolve_active_approval(false);
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    assert!(!shared.lock().unwrap().approval_resolutions[0].approved);

    let req2 = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-499-exact".into(),
        tool_call_id: "tc-499-exact".into(),
        tool_name: "bash".into(),
        summary: "Exact 499 vs 500 check".into(),
        requested_at_ms: 2,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req2.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(req2, "Exact 499 vs 500 check", None, false));
    }
    rt.frame(0.0);
    rt.frame(0.499);
    rt.state.resolve_active_approval(true);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    assert!(rt.state.pending_approval().is_some());

    // Advance past 500 ms boundary -> allowed
    rt.frame(0.002);
    rt.click("approval-allow-once");
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 2);
    assert!(shared.lock().unwrap().approval_resolutions[1].approved);
    assert!(rt.state.pending_approval().is_none());

    // 0 ms immediate Deny works without waiting
    let req_deny = ApprovalRequest {
        gate: gate.clone(),
        request_id: "req-deny-0ms".into(),
        tool_call_id: "tc-deny".into(),
        tool_name: "bash".into(),
        summary: "Immediate deny".into(),
        requested_at_ms: 3,
    };
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.arbiter.submit_request(req_deny.clone(), shown_at);
        st.events.push_back(SupervisorEvent::approval_prompted(req_deny, "Immediate deny", None, false));
    }
    rt.frame(0.0);
    rt.click("approval-deny");
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 3);
    assert!(!shared.lock().unwrap().approval_resolutions[2].approved);
    assert!(rt.state.pending_approval().is_none());
}

#[test]
fn challenger_regression_streaming_entry_id_migration_avoids_duplicate_blocks() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell.switch_window_session("main", "root-p", "sess-p", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    // Emit streaming block with placeholder entry_id "asst-1", then final block with committed entry_id "entry-real-1"
    {
        let mut st = shared.lock().unwrap();
        st.events.push_back(SupervisorEvent::TurnStarted {
            gate: gate.clone(),
            session_id: "sess-p".into(),
            turn_seq: 1,
            entry_id: "user-real-1".into(),
            user_text: "hello".into(),
        });
        st.events.push_back(SupervisorEvent::BlockUpdated {
            gate: gate.clone(),
            session_id: "sess-p".into(),
            turn_seq: 2,
            block: RenderBlock {
                block_id: "asst-1:text-0".into(),
                entry_id: "asst-1".into(),
                segment_id: "text-0".into(),
                content_epoch: 1,
                category: RenderBlockCategory::MarkdownText,
                title: "Assistant".into(),
                tool_name: None,
                status: BlockStatus::Streaming,
                summary: "partial".into(),
                body_blob_id: None,
            },
            body_text: Some("partial".into()),
        });
        st.events.push_back(SupervisorEvent::BlockUpdated {
            gate: gate.clone(),
            session_id: "sess-p".into(),
            turn_seq: 2,
            block: RenderBlock {
                block_id: "entry-real-1:text-0".into(),
                entry_id: "entry-real-1".into(),
                segment_id: "text-0".into(),
                content_epoch: 2,
                category: RenderBlockCategory::MarkdownText,
                title: "Assistant".into(),
                tool_name: None,
                status: BlockStatus::Done,
                summary: "final answer".into(),
                body_blob_id: None,
            },
            body_text: Some("final answer".into()),
        });
    }
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(
        rt.state.active_turns()[1].blocks.len(),
        1,
        "streaming placeholder block should migrate to committed entry_id without duplicating blocks: {:?}",
        rt.state.active_turns()[1].blocks
    );
    assert_eq!(rt.state.active_turns()[1].blocks[0].status, BlockStatus::Done);
    assert_eq!(rt.state.block_bodies().get("entry-real-1:text-0").map(String::as_str), Some("final answer"));
}

struct AsyncReconcileSupervisor {
    inner: LoopbackSupervisor,
    shared: Arc<Mutex<MockBackendState>>,
    awaiting_history: Arc<Mutex<bool>>,
}

impl SupervisorFrontendBoundary for AsyncReconcileSupervisor {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> { self.inner.list_sessions(limit) }
    fn last_active_session_id(&mut self) -> Result<Option<String>, SqliteError> { self.inner.last_active_session_id() }
    fn session_file_for(&mut self, session_id: &str) -> Result<Option<String>, SqliteError> { self.inner.session_file_for(session_id) }
    fn switch_session(&mut self, gate: &SwitchGate, session_id: &str, tail_turns: usize) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError> {
        self.inner.switch_session(gate, session_id, tail_turns)
    }
    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64) { self.inner.submit_approval(request, shown_at_ms) }
    fn resolve_approval(&mut self, active_gate: &SwitchGate, decision: ApprovalDecision, now_ms: u64) -> Result<ApprovalDecision, ApprovalError> {
        self.inner.resolve_approval(active_gate, decision, now_ms)
    }
    fn set_waker(&mut self, waker: Option<FrontendWaker>) { self.inner.set_waker(waker) }
    fn open_or_attach_session(&mut self, gate: &SwitchGate, spec: OpenSessionSpec) -> Result<SessionSummary, String> {
        self.inner.open_or_attach_session(gate, spec)
    }
    fn check_auth(&mut self, session_id: &str) -> Result<(), String> { self.inner.check_auth(session_id) }
    fn configure_auth(&mut self, session_id: &str, auth: AuthConfigInput) -> Result<(), String> { self.inner.configure_auth(session_id, auth) }
    fn send_prompt(&mut self, req: PromptSubmission) -> Result<(), String> {
        if *self.awaiting_history.lock().unwrap() {
            return Err(format!("session {} is disconnected; reconcile_after_reconnect required", req.session_id));
        }
        self.inner.send_prompt(req)
    }
    fn abort_turn(&mut self, req: TurnAbortRequest) -> Result<(), String> { self.inner.abort_turn(req) }
    fn reconcile_after_reconnect(&mut self, session_id: &str) -> Result<Vec<TurnProjection>, String> {
        let mut st = self.shared.lock().unwrap();
        st.reconcile_calls.push(session_id.to_string());
        // Mirror SupervisorEngine::reconcile_after_reconnect: returns MTP turns immediately
        // while async `get_session_history` RPC is still in flight (Reconnected not yet emitted).
        *self.awaiting_history.lock().unwrap() = true;
        Ok(st.turns.get(session_id).cloned().unwrap_or_default())
    }
    fn poll_events(&mut self) -> Vec<SupervisorEvent> { self.inner.poll_events() }
    fn get_blob(&self, blob_id: &str) -> Option<Vec<u8>> { self.inner.get_blob(blob_id) }
    fn shutdown(&mut self) -> Result<(), String> { self.inner.shutdown() }
}

#[test]
fn challenger_regression_reconcile_waits_for_reconnected_event_before_unlocking() {
    let (inner, shared) = LoopbackSupervisor::new(true);
    let awaiting_history = Arc::new(Mutex::new(true));
    let sup = AsyncReconcileSupervisor {
        inner,
        shared: Arc::clone(&shared),
        awaiting_history: Arc::clone(&awaiting_history),
    };
    let mut shell = OmpAppShell::new(Box::new(sup));
    let _gate = shell.switch_window_session("main", "root-r", "sess-r", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    shared.lock().unwrap().events.push_back(SupervisorEvent::ConnectionStateChanged {
        session_id: "sess-r".into(),
        state: WorkerConnectionState::Disconnected { reason: "eof".into() },
    });
    rt.frame(0.016);
    assert!(rt.find("disconnect-banner").is_some());

    // Click reconcile -> SupervisorEngine dispatches async get_session_history; Reconnected has NOT arrived yet.
    rt.click("reconnect-reconcile");
    rt.frame(0.016);
    assert!(
        rt.find("disconnect-banner").is_some(),
        "disconnect/reconciling banner must remain locked until ConnectionStateChanged::Reconnected arrives"
    );

    // Once get_session_history completes and Reconnected arrives, composer unlocks.
    *awaiting_history.lock().unwrap() = false;
    shared.lock().unwrap().events.push_back(SupervisorEvent::ConnectionStateChanged {
        session_id: "sess-r".into(),
        state: WorkerConnectionState::Reconnected,
    });
    rt.frame(0.016);
    assert!(rt.find("disconnect-banner").is_none());
}

#[test]
fn round1_clean_chrome_narrow_viewport_worker_ready_and_landscape_popover() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);

    // 1. Checked auth is NOT stomped by a subsequent WorkerReady(configured: false).
    shared.lock().unwrap().events.push_back(SupervisorEvent::AuthChecked {
        session_id: "session-default".into(),
        auth: AuthStatus { configured: true, provider: Some("anthropic".into()), model_id: Some("claude-sonnet-4-5".into()), reason: None },
    });
    rt.frame(0.016);
    assert!(rt.state.auth_status().configured);
    shared.lock().unwrap().events.push_back(SupervisorEvent::WorkerReady {
        session_id: "session-default".into(),
        worker_id: "w-1".into(),
        pid: 4242,
        epoch: 1,
        auth: AuthStatus { configured: false, provider: None, model_id: None, reason: None },
    });
    rt.frame(0.016);
    assert!(rt.state.auth_status().configured);
    assert!(!rt.state.auth_prompt_open());

    // 2. Empty sidebar shows 暂无会话; landscape popover toggles, switches dark mode, and closes.
    assert!(has_text(&rt, "暂无会话"));
    assert!(rt.find("welcome-landscape-bar").is_none());
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    assert!(rt.state.landscape_picker_open());
    assert!(rt.find("landscape-picker-popover").is_some());
    rt.click("landscape-neon");
    rt.frame(0.016);
    assert!(!rt.state.landscape_picker_open());
    assert!(rt.state.tokens().dark);
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.016);
    assert!(!rt.state.landscape_picker_open());
    rt.click("theme-mode-toggle");
    rt.frame(0.016);
    assert!(!rt.state.tokens().dark);

    // 3. Unconfigured banner omits "或直接取消"; narrow 640x480 and 412x283 auto-collapse sidebar without overlap.
    shared.lock().unwrap().events.push_back(SupervisorEvent::AuthChecked {
        session_id: "session-default".into(),
        auth: AuthStatus { configured: false, provider: None, model_id: None, reason: None },
    });
    rt.frame(0.016);
    rt.click("auth-cancel");
    rt.frame(0.016);
    assert!(rt.find("welcome-auth-banner").is_some());
    assert!(!has_text(&rt, "或直接取消"));

    for (w, h) in [(640.0_f32, 480.0_f32), (412.0_f32, 283.0_f32)] {
        rt.set_viewport((w, h), 1.0);
        rt.frame(0.016);
        assert!(rt.find("shell-sidebar").is_none(), "sidebar must auto-collapse at {w}x{h}");
        assert!(rt.find("sidebar-expand-toggle").is_some());
        let (banner, _) = rt.presented("welcome-auth-banner").expect("auth banner presented");
        let (tray, _) = rt.presented("composer-tray").expect("composer tray presented");
        let (send, _) = rt.presented("composer-send").expect("send btn presented");
        assert!(banner[1] + banner[3] + 11.0 <= tray[1], "auth banner must keep >=12dp gap above composer at {w}x{h}: banner={banner:?} tray={tray:?}");
        assert!(send[0] + send[2] <= w + 0.5, "send button must stay inside viewport width at {w}x{h}: send={send:?}");
    }

    // 4. HTML-baseline fidelity assertions via real UI interactions:
    //    - status bar shows "宿主 待机" when host RSS is 0;
    //    - clicking every landscape in the popover syncs status_bar with chrome and renders backdrop + scrim;
    //    - Catboy pointer UV tracks local movement and resets on hover leave.
    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);
    assert!(has_text(&rt, "宿主 待机"));
    assert!(!has_text(&rt, "宿主 0 MiB"));
    for scene in omp_app::shell::tokens::LandscapeId::ALL_SCENES {
        rt.click("landscape-picker-toggle");
        rt.frame(0.016);
        rt.click(&format!("landscape-{}", scene.id_str()));
        rt.frame(0.016);
        let tok = rt.state.tokens();
        assert_eq!(tok.status_bar, tok.chrome, "landscape {scene:?} must sync status_bar with chrome");
        assert!(rt.find("scenery-backdrop").is_some(), "landscape {scene:?} must render scenery-backdrop");
        assert!(rt.find("scenery-scrim").is_some(), "landscape {scene:?} must render scenery-scrim");
    }
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    rt.click("landscape-none");
    rt.frame(0.016);
    assert!(rt.find("scenery-scrim").is_none());

    rt.state.set_catboy_hovered(true);
    rt.state.set_catboy_pointer_uv(216.0, 48.0, 270.0, 160.0);
    assert!((rt.state.catboy_pointer_uv()[0] - 0.8).abs() < 0.01);
    assert!((rt.state.catboy_pointer_uv()[1] - 0.3).abs() < 0.01);
    rt.state.set_catboy_hovered(false);
    assert!((rt.state.catboy_pointer_uv()[0] - 0.5).abs() < 0.01);
}

#[test]
fn real_device_regressions_new_session_isolation_thinking_toggle_spacing_and_waiting() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let sess_a = SessionSummary {
        session_id: "sess-old".into(),
        root_id: "root-default".into(),
        repo_root: "d:/repo-a".into(),
        cwd: "d:/repo-a".into(),
        title: "你好".into(),
        temperature: SessionTemperature::Hot,
        worker_mode: WorkerMode::FullRepo,
        turn_count: 3,
        last_activity_ms: 100,
        start_meta: None,
    };
    let mk_think = |id: &str, entry: &str, summary: &str| RenderBlock {
        block_id: id.into(),
        entry_id: entry.into(),
        segment_id: "thinking-0".into(),
        content_epoch: 1,
        category: RenderBlockCategory::Thinking,
        title: "Thinking".into(),
        tool_name: Some("thinking".into()),
        status: BlockStatus::Done,
        summary: summary.into(),
        body_blob_id: None,
    };
    let turns = vec![
        TurnProjection {
            session_id: "sess-old".into(), turn_seq: 0, role: "user".into(),
            entry_id: "dup-entry".into(), preview_text: "问题一".into(), blocks: vec![], updated_at_ms: 100,
        },
        TurnProjection {
            session_id: "sess-old".into(), turn_seq: 1, role: "assistant".into(),
            entry_id: "a1".into(), preview_text: "回答一".into(),
            blocks: vec![mk_think("blk-t1", "a1", "思考内容一")], updated_at_ms: 101,
        },
        TurnProjection {
            session_id: "sess-old".into(), turn_seq: 2, role: "user".into(),
            entry_id: "dup-entry".into(), preview_text: "问题二".into(), blocks: vec![], updated_at_ms: 102,
        },
        TurnProjection {
            session_id: "sess-old".into(), turn_seq: 3, role: "assistant".into(),
            entry_id: "a2".into(), preview_text: "回答二".into(),
            blocks: vec![mk_think("blk-t2", "a2", "思考内容二")], updated_at_ms: 103,
        },
    ];
    assert_ne!(
        omp_app::shell::transcript::turn_row_key(&turns[0]),
        omp_app::shell::transcript::turn_row_key(&turns[2]),
        "turns sharing entry_id must get distinct virtual_rows keys via turn_seq"
    );
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![sess_a];
        st.last_active_session_id = Some("sess-old".into());
        st.turns.insert("sess-old".into(), turns);
    }

    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-old");

    // 1. Expanding one thinking block must NOT expand sibling thinking blocks.
    assert!(!has_text(&rt, "思考内容一"));
    assert!(!has_text(&rt, "思考内容二"));
    rt.click("thinking-toggle-blk-t1");
    rt.frame(0.016);
    assert!(rt.state.is_thinking_expanded("blk-t1"));
    assert!(!rt.state.is_thinking_expanded("blk-t2"));
    assert!(has_text(&rt, "思考内容一"));
    assert!(!has_text(&rt, "思考内容二"));

    // 2. Transcript viewport keeps a clear vertical gap above composer card.
    let old_scroll_key = rt.state.transcript_scroll_key();
    let (scroll_rect, _) = rt.presented(&old_scroll_key).expect("transcript-scroll presented");
    let (card_rect, _) = rt.presented("composer-card").expect("composer-card presented");
    assert!(
        scroll_rect[1] + scroll_rect[3] + 9.5 <= card_rect[1],
        "expected >=10dp gap between transcript-scroll and composer-card: scroll={scroll_rect:?} card={card_rect:?}"
    );

    // 3. Typing a draft in the old session and clicking + 新建会话 must isolate draft and allocate a fresh session ID.
    rt.click("composer-input");
    rt.state.composer_mut().insert("123123");
    rt.frame(0.016);
    rt.click("sidebar-new-session");
    rt.frame(0.016);
    let new_sid = rt.state.active_session_id().to_string();
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);
    assert_ne!(new_sid, "sess-old");
    assert_eq!(rt.state.composer().text, "", "new session must not inherit old session draft");

    // Clicking brand home icon while already on Welcome must not orphan typed draft.
    rt.click("composer-input");
    rt.state.composer_mut().insert("你好");
    rt.click("brand-home-icon");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), new_sid);
    assert_eq!(rt.state.composer().text, "你好");

    // 4. Sending from Welcome routes to the NEW session ID and renders pending bubble + waiting state immediately.
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    {
        let st = shared.lock().unwrap();
        assert_eq!(st.prompt_calls.len(), 1);
        assert_eq!(st.prompt_calls[0].session_id, new_sid);
        assert_ne!(st.prompt_calls[0].session_id, "sess-old");
    }
    assert!(rt.find("pending-user-bubble").is_some(), "pending user bubble must render immediately on send");
    assert!(rt.find("stream-waiting").is_some(), "stream-waiting indicator must render immediately on send");

    let gate = rt.state.windows().get("main").unwrap().clone();
    shared.lock().unwrap().events.push_back(SupervisorEvent::TurnStarted {
        gate: gate.clone(), session_id: new_sid.clone(), turn_seq: 0, entry_id: "u-new".into(), user_text: "你好".into(),
    });
    rt.frame(0.016);
    assert!(rt.find("pending-user-bubble").is_none(), "pending bubble clears once TurnStarted arrives");
    assert!(rt.find("stream-waiting").is_some(), "waiting indicator remains until first assistant block");
    // Provisional streaming thinking block expanded, then migrated to persisted entry_id.
    shared.lock().unwrap().events.push_back(SupervisorEvent::BlockUpdated {
        gate: gate.clone(), session_id: new_sid.clone(), turn_seq: 1,
        block: RenderBlock {
            block_id: "asst-1:thinking-0".into(), entry_id: "asst-1".into(), segment_id: "thinking-0".into(),
            content_epoch: 1, category: RenderBlockCategory::Thinking, title: "Thinking".into(),
            tool_name: Some("thinking".into()), status: BlockStatus::Streaming, summary: "流式思考".into(), body_blob_id: None,
        },
        body_text: Some("流式思考正文".into()),
    });
    rt.frame(0.016);
    rt.click("thinking-toggle-asst-1:thinking-0");
    rt.frame(0.016);
    assert!(rt.state.is_thinking_expanded("asst-1:thinking-0"));
    shared.lock().unwrap().events.push_back(SupervisorEvent::BlockUpdated {
        gate, session_id: new_sid, turn_seq: 1,
        block: RenderBlock {
            block_id: "a-persisted:thinking-0".into(), entry_id: "a-persisted".into(), segment_id: "thinking-0".into(),
            content_epoch: 2, category: RenderBlockCategory::Thinking, title: "Thinking".into(),
            tool_name: Some("thinking".into()), status: BlockStatus::Done, summary: "流式思考".into(), body_blob_id: None,
        },
        body_text: Some("流式思考正文".into()),
    });
    rt.frame(0.016);
    assert!(rt.state.is_thinking_expanded("a-persisted:thinking-0"), "expanded thinking state must migrate on entry_id swap");
    assert!(!rt.state.is_thinking_expanded("asst-1:thinking-0"));

    // 5. Returning to old session restores its draft, clears expanded_thinking, and leaves its history intact.
    rt.click("sidebar-session-sess-old");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-old");
    assert!(rt.state.is_thinking_collapsed(), "expanded_thinking must clear on session switch");
    assert_eq!(rt.state.composer().text, "123123");
    assert_eq!(rt.state.active_turns().len(), 4);

    // 6. Scrollbar, selectable text, non-fighting smart scroll, and jump-to-bottom button.
    let gate_old = rt.state.windows().get("main").unwrap().clone();
    {
        let mut st = shared.lock().unwrap();
        for seq in 4..44u32 {
            st.events.push_back(SupervisorEvent::TurnStarted {
                gate: gate_old.clone(),
                session_id: "sess-old".into(),
                turn_seq: seq,
                entry_id: format!("scroll-e-{seq}"),
                user_text: format!("可复制的会话文本消息 #{seq}"),
            });
        }
    }
    for _ in 0..4 { rt.frame(0.016); }
    let scroll_area_key = format!("{old_scroll_key}-scroll-area");
    assert!(rt.find(&scroll_area_key).is_some(), "transcript scrollbar wrapper must mount");
    assert!(!rt.state.is_transcript_far_from_bottom());
    assert!(rt.find("transcript-jump-bottom").is_none());

    // User scrolls up to top; streaming smart-scroll must detach and show jump-bottom button.
    rt.update(|_, tx| tx.scroll_to_y(old_scroll_key.clone(), 0.0));
    for _ in 0..4 { rt.frame(0.016); }
    assert!(rt.state.is_transcript_far_from_bottom(), "scrolling up must reveal jump-bottom state");
    assert!(rt.find("transcript-jump-bottom").is_some(), "jump-bottom button must render when away from bottom");

    // Incoming streaming turn while scrolled up must NOT fight user scroll back to bottom.
    shared.lock().unwrap().events.push_back(SupervisorEvent::TurnStarted {
        gate: gate_old,
        session_id: "sess-old".into(),
        turn_seq: 44,
        entry_id: "scroll-e-44".into(),
        user_text: "流式追加消息".into(),
    });
    for _ in 0..4 { rt.frame(0.016); }
    assert!(rt.state.is_transcript_far_from_bottom(), "new streaming turn must not yank user back to bottom");
    assert!(rt.find("transcript-jump-bottom").is_some());

    // Clicking jump-bottom (raw pointer events, since rt.click calls settle_all which forces PinBottom) glides back to bottom and hides the button.
    let (jrect, _) = rt.presented("transcript-jump-bottom").expect("jump-bottom presented");
    assert!(jrect[1] > scroll_rect[1] + scroll_rect[3] * 0.5, "jump-bottom must pin near bottom-right: {jrect:?} scroll={scroll_rect:?}");
    let (jx, jy) = (jrect[0] + jrect[2] * 0.5, jrect[1] + jrect[3] * 0.5);
    rt.pointer_move(jx, jy);
    rt.pointer_down(jx, jy);
    rt.pointer_up(jx, jy);
    for _ in 0..40 { rt.frame(0.016); }
    assert!(!rt.state.is_transcript_far_from_bottom(), "jump-bottom button must return to bottom");
    assert!(rt.find("transcript-jump-bottom").is_none());

    // Verify rendered transcript texts are present.
    let selectable_count = rt.elements().iter().filter(|e| e.text.as_deref().is_some_and(|t| t.contains("可复制的会话文本消息"))).count();
    assert!(selectable_count > 0, "expected rendered transcript message text elements");
}
