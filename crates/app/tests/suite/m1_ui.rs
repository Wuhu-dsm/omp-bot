use std::collections::HashMap;
use std::sync::Arc;

use omp_app::{OmpAppShell, ShellScreen};
use omp_app::shell::welcome::WorkspaceTarget;
use omp_protocol::{
    AuthStatus, BlockStatus, CommittedEntry, RenderBlock, RenderBlockCategory,
    SessionActivityState, SessionSummary, SessionTemperature, SupervisorCommand,
    SupervisorNotification, UsageSnapshot, WorkerMode,
};
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, MtpWriter, SupervisorEngine};
use rune::{Ime, Key, KeyEvent, Mods};

use crate::harness::{
    IsoTempDir, LoopbackSupervisor, has_text, launch_headless, sample_item, sample_summary,
};

#[test]
fn m1_1_brand_icon_variants() {
    use omp_app::shell::assets::{APP_ICON_PNG, TRAY_ICON_PNG};
    for (icon, size) in [(APP_ICON_PNG, 256), (TRAY_ICON_PNG, 48)] {
        let (w, h, rgba) = rune::image::png_rgba_bytes(icon).expect("valid runtime icon");
        assert_eq!((w, h), (size, size));
        assert_eq!(rgba[3], 0, "transparent corner");
        assert!(rgba.chunks_exact(4).any(|p| p[3] == 255 && p[0] != p[2]));
    }
    let (sup, _) = LoopbackSupervisor::new(true);
    let rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    let (button, _) = rt.presented("brand-home-icon").unwrap();
    assert_eq!(button[2..], [28.0, 28.0]);
    assert!(rt.elements().iter().any(|e| e.path.contains("brand-home-icon/")
        && e.rect[2..] == [18.0, 18.0] && e.text.is_none()));
}

#[test]
fn m1_1_mascot_tracks_pointer_and_resets() {
    let (sup, _) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.window_focus(true);
    rt.frame(0.016);
    assert!(!has_text(&rt, "omp-bot"));
    let ([x, y, w, h], _) = rt.presented("welcome-catboy-art").unwrap();
    // Read the uniforms consumed by the mascot shader (time, u, v, hover).
    let mascot = |rt: &rune::Runtime<OmpAppShell>| {
        rt.element_shaders().iter().find(|s| s.logical_size == [w, h]).expect("mascot draw").params[3]
    };
    let start = mascot(&rt)[0];
    for u in [0.25, 0.75] {
        rt.pointer_move(x + u * w, y + h * 0.6);
        rt.frame(0.016);
        let [_, px, py, hover] = mascot(&rt);
        assert_eq!(hover, 1.0);
        assert!((px - u).abs() < 0.01 && (py - 0.6).abs() < 0.01);
    }
    rt.pointer_move(8.0, 8.0);
    rt.frame(0.016);
    assert_eq!(mascot(&rt)[1..], [0.5, 0.45, 0.0]);
    assert!(mascot(&rt)[0] > start);
    rt.window_focus(false);
    rt.frame(0.016);
    let paused = mascot(&rt)[0];
    rt.frame(0.150);
    assert_eq!(mascot(&rt)[0], paused);
}

#[test]
fn m1_1_status_bar_across_themes() {
    let (sup, _) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    for key in ["", "theme-mode-toggle", "landscape-neon"] {
        if key == "landscape-neon" { rt.click("landscape-picker-toggle"); rt.frame(0.016); }
        if !key.is_empty() { rt.click(key); }
        rt.frame(0.016);
        let (rect, _) = rt.presented("status-bar").unwrap();
        assert_eq!(rect, [0.0, 790.0, 1280.0, 30.0]);
        assert_eq!(rt.state.tokens().status_bar.a, 1.0);
        let elements = rt.elements();
        let labels: Vec<_> = elements.iter().filter(|e| e.path.contains("status-bar/"))
            .filter_map(|e| e.text.as_deref()).collect();
        assert_eq!(labels.len(), 2, "{labels:?}");
        assert!(labels[0].starts_with("用量") && labels[1].starts_with("客户端 ") && labels[1].ends_with("宿主 待机"));
        assert!(rt.find_all_by_role_in("status-bar", "button", "").is_empty());
    }
}

#[test]
fn m1_1_auth_probe_and_cancel() {
    let (sup, shared) = LoopbackSupervisor::new(false);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    assert!(!rt.state.auth_prompt_open() && rt.find("welcome-auth-banner").is_none());
    rt.state.probe_initial_auth();
    rt.frame(0.016);
    case_eq!(probe, (rt.state.auth_prompt_open(), shared.lock().unwrap().prompt_calls.len()), (true, 0));
    for _ in 0..2 {
        rt.click("auth-cancel");
        rt.frame(0.016);
        assert!(rt.find("welcome-auth-banner").is_some());
        assert!(!rt.state.auth_prompt_open());
        let dark = rt.state.tokens().dark;
        rt.click("theme-mode-toggle");
        rt.frame(0.016);
        assert_ne!(rt.state.tokens().dark, dark);
        rt.click("welcome-open-auth");
        rt.frame(0.016);
        assert!(rt.state.auth_prompt_open());
    }
    case_eq!(cancel, (rt.state.last_error(), shared.lock().unwrap().prompt_calls.len()), (None, 0));
    rt.click("auth-confirm");
    assert!(rt.state.auth_prompt_open());
    assert_eq!(rt.state.last_error(), Some("请输入有效的 API Key。"));
    assert_eq!(shared.lock().unwrap().auth_configs.len(), 0);

    rt.state.auth_key_edit_mut().insert("sk-test-local-123");
    rt.click("auth-confirm");
    rt.frame(0.016);
    assert!(!rt.state.auth_prompt_open());
    assert!(rt.state.auth_status().configured);
    assert_eq!(shared.lock().unwrap().auth_configs.len(), 1);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
}

#[test]
fn m1_1_sidebar_keyboard_and_home() {
    let (sup, _) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("sidebar-collapse-toggle");
    rt.frame(0.016);
    assert!(!rt.state.sidebar_open());
    rt.key(KeyEvent { key: Key::Command('b'), mods: Mods::CTRL | Mods::CMD });
    rt.frame(0.016);
    assert!(rt.state.sidebar_open());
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
        root_id: "root-b".into(), label: "repo-b".into(),
        repo_root: "d:/repo-b".into(), cwd: "d:/repo-b".into(), branch: "dev".into(),
    });
    let mut rt = launch_headless(shell);

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("line1".into())));
    rt.frame(0.016);
    let one_line = rt.presented("composer-input").unwrap().0[3];
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::SHIFT });
    rt.key(KeyEvent::from(Key::Text("line2".into())));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "line1\nline2");
    assert!(rt.presented("composer-input").unwrap().0[3] > one_line);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);

    let sidebar_before = rt.state.sidebar_open();
    let thinking_before = rt.state.is_thinking_collapsed();
    rt.ime(Ime::Preedit("zhongwen".into(), Some((0, 8)), Vec::new()));
    rt.frame(0.016);
    assert_eq!(rt.focused_preedit(), Some(("zhongwen", Some((0, 8)))));

    rt.key(KeyEvent { key: Key::Enter, mods: Mods::SHIFT });
    assert_eq!(rt.state.composer().text, "line1\nline2");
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

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 1);
    assert_eq!(shared.lock().unwrap().prompt_calls[0].text, "line1\nline2中文");
    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert!(rt.state.is_active_streaming());
    assert!(rt.find("composer-card").is_some());
    assert!(rt.find("composer-tray").is_none(), "conversation composer must not wrap in welcome composer-tray");

    let active_sid = rt.state.active_session_id().to_string();
    {
        let mut st = shared.lock().unwrap();
        st.emit_committed_entry(&active_sid, CommittedEntry {
            session_id: active_sid.clone(), seq: 0, entry_id: "u1".into(), parent_id: None,
            role: "user".into(), preview_text: "line1\nline2中文".into(), blocks: Vec::new(), created_at_ms: 100,
        }, HashMap::new());
        let mut blocks = Vec::new();
        let mut bodies = HashMap::new();
        for (i, cat) in RenderBlockCategory::ALL.iter().enumerate() {
            let bid = format!("blk-{i}");
            bodies.insert(bid.clone(), format!("body {i}"));
            blocks.push(RenderBlock {
                block_id: bid, entry_id: "a1".into(), segment_id: format!("seg-{i}"), content_epoch: 1,
                category: *cat, title: format!("Block {i}"), tool_name: None, status: BlockStatus::Done,
                summary: format!("summary {i}"), body_blob_id: None,
            });
        }
        st.emit_committed_entry(&active_sid, CommittedEntry {
            session_id: active_sid.clone(), seq: 1, entry_id: "a1".into(), parent_id: Some("u1".into()),
            role: "assistant".into(), preview_text: "done".into(), blocks, created_at_ms: 200,
        }, bodies);
    }
    rt.frame(0.016);
    assert!(rt.find(&rt.state.transcript_rows_key()).is_some());
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[1].blocks.len(), 8);

    rt.key(KeyEvent { key: Key::Command('t'), mods: Mods::CTRL | Mods::CMD });
    rt.frame(0.016);
    assert_ne!(rt.state.is_thinking_collapsed(), thinking_before);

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
fn m1_3_external_session_locks_input_but_preserves_local_approval() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-a", "root-a", "A", SessionTemperature::Hot, 100), SessionActivityState::Idle, true);
        st.upsert_summary(sample_summary("sess-ro", "root-ro", "RO", SessionTemperature::Hot, 200), SessionActivityState::Idle, true);
        st.external_read_only.insert("sess-ro".into(), true);
    }
    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell.switch_window_session("main", "root-a", "sess-a", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);
    rt.frame(1.0);

    {
        let mut st = shared.lock().unwrap();
        st.active_gates.insert("sess-a".into(), gate);
        let shown_at = rt.state.now_ms();
        st.submit_approval("sess-a", 1, "req-1", "tc-1", "bash", "允许写入 memory.txt 吗？", Some("echo ok > memory.txt".into()), Some("main"), shown_at);
    }
    rt.frame(0.016);
    assert!(rt.find("approval-card").is_some());

    // Preserve the in-flight approval while opening an externally held session.
    rt.click("sidebar-session-sess-ro");
    rt.frame(0.016);
    assert!(rt.state.is_active_read_only());
    assert!(rt.find("composer-readonly-banner").is_some());
    assert!(has_text(&rt, "当前会话正被其他进程写入"));
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("composer-input")
        && e.label.as_deref() == Some("只读消息框")));
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("不应写入".into())));
    rt.frame(0.016);
    assert!(rt.state.composer().text.is_empty());
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("composer-send") && e.disabled));
    assert!(rt.state.pending_approval().is_none());
    assert_eq!(shared.lock().unwrap().approvals.get("sess-a").unwrap().len(), 1);

    *rt.state.composer_mut() = rune_edit::TextEdit::new("blocked-readonly");
    rt.state.submit_active_prompt();
    assert!(!shared.lock().unwrap().commands.iter().any(|c| matches!(c, SupervisorCommand::SendPrompt(_))));

    rt.click("sidebar-session-sess-a");
    rt.frame(0.016);
    assert!(rt.state.pending_approval().is_some());

    assert!(!rt.state.is_active_read_only());
    assert_eq!(rt.state.active_session_id(), "sess-a");
}

#[test]
fn m1_4_restores_last_root_and_history_from_mtp() {
    let dir = IsoTempDir::new("omp-app-m14-");
    let db_path = dir.path().join("mtp_restart.db");
    let ui_state_path = dir.path().join("ui_state.json");

    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        let summary = SessionSummary {
            session_id: "sess-m14".into(), root_id: "root-m14".into(),
            repo_root: "d:/repo-m14".into(), cwd: "d:/repo-m14".into(),
            title: "恢复会话".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 2, last_activity_ms: 1_700_000_000_500, start_meta: None,
        };
        let e1 = CommittedEntry {
            session_id: "sess-m14".into(), seq: 0, entry_id: "e-1".into(), parent_id: None,
            role: "user".into(), preview_text: "第一轮提问".into(), blocks: Vec::new(), created_at_ms: 100,
        };
        let e2 = CommittedEntry {
            session_id: "sess-m14".into(), seq: 1, entry_id: "e-2".into(), parent_id: Some("e-1".into()),
            role: "assistant".into(), preview_text: "第一轮回答".into(),
            blocks: vec![RenderBlock {
                block_id: "b-2".into(), entry_id: "e-2".into(), segment_id: "s-0".into(), content_epoch: 1,
                category: RenderBlockCategory::MarkdownText, title: "Reply".into(), tool_name: None,
                status: BlockStatus::Done, summary: "第一轮回答".into(), body_blob_id: None,
            }],
            created_at_ms: 200,
        };
        writer.ingest_committed_session(&summary, None, &[e1, e2], &HashMap::new()).unwrap();
    }
    std::fs::write(&ui_state_path, r#"{"last_active_session_id":"sess-m14"}"#).unwrap();

    let engine2 = Arc::new(SupervisorEngine::open(&db_path, DEFAULT_MAX_CONCURRENT_LSP).unwrap());
    let shell2 = OmpAppShell::new_with_ui_state(engine2.clone(), Some(ui_state_path));
    let rt = launch_headless(shell2);

    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt.state.active_root_id(), "root-m14");
    assert_eq!(rt.state.active_session_id(), "sess-m14");
    assert_eq!(rt.state.active_workers(), 0);
    assert!(has_text(&rt, "宿主 待机"));
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[0].preview_text, "第一轮提问");
    assert_eq!(rt.state.active_turns()[1].blocks[0].summary, "第一轮回答");
    drop(rt);
    engine2.shutdown().unwrap();
}

#[test]
fn cr_error_notice_renders_and_dismisses_in_welcome_and_conversation() {
    let (sup, st) = LoopbackSupervisor::new(false);
    st.lock().unwrap().fail_auth_once = Some("凭据校验失败".into());
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "r-err".into(), label: "err-repo".into(),
        repo_root: "d:/repo-err".into(), cwd: "d:/repo-err".into(), branch: "main".into(),
    });
    let mut rt = launch_headless(shell);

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

    rt.state.auth_key_edit_mut().insert("sk-valid-123");
    rt.click("auth-confirm");
    rt.frame(0.016);
    rt.click("composer-input");
    rt.state.composer_mut().insert("第一句");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(rt.state.screen(), ShellScreen::Conversation);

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

    rt.set_viewport((640.0, 480.0), 1.0);
    rt.frame(0.016);
    let (err_rect, _) = rt.presented("error-notice-banner").expect("narrow error banner presented");
    assert!(err_rect[0] >= 15.5, "error banner left edge must keep >=16dp inset: {err_rect:?}");
    assert!(err_rect[0] + err_rect[2] <= 640.0 - 15.5, "error banner right edge must keep >=16dp inset: {err_rect:?}");
    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);

    rt.click("error-notice-close");
    rt.frame(0.016);
    assert!(rt.state.last_error().is_none());
    assert!(rt.find("error-notice-banner").is_none());
}

#[test]
fn cr_restore_uses_last_active_session_id_and_renders_turns_without_spawning() {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut guard = st.lock().unwrap();
        guard.sessions = vec![
            sample_item(sample_summary("sess-a", "root-a", "会话 A", SessionTemperature::ColdMtp, 100)),
            sample_item(sample_summary("sess-b", "root-b", "会话 B", SessionTemperature::ColdMtp, 200)),
        ];
        guard.last_active_session_id = Some("sess-b".into());
        guard.committed.insert("sess-b".into(), vec![
            CommittedEntry {
                session_id: "sess-b".into(), seq: 0, entry_id: "u-b1".into(), parent_id: None,
                role: "user".into(), preview_text: "用户消息B".into(), blocks: Vec::new(), created_at_ms: 10,
            },
            CommittedEntry {
                session_id: "sess-b".into(), seq: 1, entry_id: "a-b1".into(), parent_id: Some("u-b1".into()),
                role: "assistant".into(), preview_text: "助手回复B".into(),
                blocks: vec![RenderBlock {
                    block_id: "blk-b1".into(), entry_id: "a-b1".into(), segment_id: "seg-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Reply".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "助手回复B".into(), body_blob_id: None,
                }],
                created_at_ms: 20,
            },
        ]);
    }

    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);
    rt.frame(0.016);

    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt.state.active_session_id(), "sess-b");
    assert_eq!(rt.state.active_root_id(), "root-b");
    assert_eq!(st.lock().unwrap().commands.len(), 0, "cold restore with history must issue 0 commands");
    assert!(has_text(&rt, "宿主 待机"));
    assert!(has_text(&rt, "用户消息B"));
    assert!(has_text(&rt, "助手回复B"));
}

#[test]
fn cr_clicking_sidebar_session_is_readonly_until_prompt_submitted() {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut guard = st.lock().unwrap();
        guard.sessions = vec![
            sample_item(sample_summary("sess-1", "root-1", "主会话1", SessionTemperature::ColdMtp, 200)),
            sample_item(sample_summary("sess-2", "root-2", "侧栏冷会话2", SessionTemperature::ColdMtp, 100)),
        ];
        guard.last_active_session_id = Some("sess-1".into());
    }

    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);
    rt.frame(0.016);
    assert_eq!(st.lock().unwrap().commands.len(), 0);

    rt.click("sidebar-session-sess-2");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-2");
    assert_eq!(rt.state.active_root_id(), "root-2");
    assert_eq!(st.lock().unwrap().commands.len(), 0, "sidebar switch must be 100% read-only");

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
fn m1_1_empty_send_and_pill_layout() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);

    let (x, y) = rt.find("composer-send").unwrap();
    rt.pointer_move(x, y);
    rt.frame(0.016);
    assert_eq!(rt.cursor(), rune::Cursor::Default);
    let nodes = rt.elements();
    let btn = nodes.iter().find(|e| e.key.as_deref() == Some("composer-send")).unwrap();
    assert!(btn.disabled && btn.opacity < 1.0);
    let (pills, _) = rt.presented("welcome-target-pills").unwrap();
    let (workspace, _) = rt.presented("welcome-workspace-pill").unwrap();
    let (branch, _) = rt.presented("welcome-branch-pill").unwrap();
    assert!(workspace[0] >= pills[0] && workspace[0] + workspace[2] <= branch[0]);
    assert!(branch[0] + branch[2] <= pills[0] + pills[2] + 0.5);
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);

    rt.state.composer_mut().insert("   \n\t  ");
    rt.frame(0.016);
    rt.click("composer-send");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 0);
}

#[test]
fn m1_3_approval_exact_guard_and_immediate_deny() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    // The shell takes max(wall clock, frame time). Keep the simulated clock ahead
    // of setup and scheduling time so 499/500 ms do not depend on host load.
    rt.frame(5.0);
    let gate = rt.state.switch_window_session("main", "root-guard", "sess-guard", 30).unwrap();
    rt.state.enter_conversation();
    {
        let mut st = shared.lock().unwrap();
        st.active_gates.insert("sess-guard".into(), gate);
        let shown_at = rt.state.now_ms();
        st.submit_approval("sess-guard", 1, "req-499", "tc-499", "bash", "Boundary guard check", None, Some("main"), shown_at);
    }
    rt.frame(0.0);
    rt.frame(0.200);
    rt.click("approval-allow-once");
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 0);

    rt.state.resolve_active_approval(false);
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    assert!(!shared.lock().unwrap().approval_resolutions[0].approved);

    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.submit_approval("sess-guard", 1, "req-499-exact", "tc-499-exact", "bash", "Exact 499 vs 500 check", None, Some("main"), shown_at);
    }
    rt.frame(0.0);
    let shown = rt.state.pending_approval().unwrap().shown_at_ms;
    rt.frame(0.499);
    assert_eq!(rt.state.now_ms() - shown, 499);
    rt.state.resolve_active_approval(true);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);

    rt.frame(0.001);
    assert_eq!(rt.state.now_ms() - shown, 500);
    rt.frame(0.0);
    rt.click("approval-allow-once");
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 2);
    assert!(shared.lock().unwrap().approval_resolutions[1].approved);

    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.submit_approval("sess-guard", 1, "req-deny-0ms", "tc-deny", "bash", "Immediate deny", None, Some("main"), shown_at);
    }
    rt.frame(0.0);
    rt.click("approval-deny");
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 3);
    assert!(!shared.lock().unwrap().approval_resolutions[2].approved);
}

#[test]
fn challenger_regression_live_tail_to_committed_entry_avoids_duplicate_blocks() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-p", "root-p", "P", SessionTemperature::Hot, 100), SessionActivityState::Idle, true);
    }
    let mut shell = OmpAppShell::new(Box::new(sup));
    let _ = shell.switch_window_session("main", "root-p", "sess-p", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    {
        let mut st = shared.lock().unwrap();
        st.emit_turn_started("sess-p", "req-p1", "hello");
        st.emit_committed_entry("sess-p", CommittedEntry {
            session_id: "sess-p".into(), seq: 0, entry_id: "user-real-1".into(), parent_id: None,
            role: "user".into(), preview_text: "hello".into(), blocks: Vec::new(), created_at_ms: 100,
        }, HashMap::new());
        st.emit_live_delta("sess-p", "req-p1", RenderBlock {
            block_id: "live-0:text-0".into(), entry_id: "live-0".into(), segment_id: "text-0".into(),
            content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
            tool_name: None, status: BlockStatus::Streaming, summary: "partial".into(), body_blob_id: None,
        }, Some("partial".into()));
    }
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.block_bodies().get("live-0:text-0").map(String::as_str), Some("partial"));

    {
        let mut st = shared.lock().unwrap();
        st.emit_committed_entry("sess-p", CommittedEntry {
            session_id: "sess-p".into(), seq: 1, entry_id: "entry-real-1".into(), parent_id: Some("user-real-1".into()),
            role: "assistant".into(), preview_text: "final answer".into(),
            blocks: vec![RenderBlock {
                block_id: "entry-real-1:text-0".into(), entry_id: "entry-real-1".into(), segment_id: "text-0".into(),
                content_epoch: 2, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: "final answer".into(), body_blob_id: None,
            }],
            created_at_ms: 200,
        }, HashMap::from([("entry-real-1:text-0".into(), "final answer".into())]));
        st.emit_turn_completed("sess-p", None, None);
    }
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[1].blocks.len(), 1);
    assert_eq!(rt.state.active_turns()[1].blocks[0].status, BlockStatus::Done);
    assert_eq!(rt.state.block_bodies().get("entry-real-1:text-0").map(String::as_str), Some("final answer"));
}

#[test]
fn challenger_regression_reconcile_waits_for_reconnected_event_before_unlocking() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-r", "root-r", "R", SessionTemperature::Hot, 100), SessionActivityState::Idle, true);
    }
    let mut shell = OmpAppShell::new(Box::new(sup));
    let _ = shell.switch_window_session("main", "root-r", "sess-r", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    // Count attempted commands too. The mock rejects sends while disconnected.
    let sent = || shared.lock().unwrap().commands.iter().filter_map(|cmd| match cmd {
        SupervisorCommand::SendPrompt(c) => Some(c.text.clone()),
        _ => None,
    }).collect::<Vec<_>>();
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("断连前的问题".into())));
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(sent(), ["断连前的问题"]);
    shared.lock().unwrap().emit_disconnected("sess-r", "eof");
    rt.frame(0.016);
    assert!(rt.find("disconnect-banner").is_some());

    *rt.state.composer_mut() = rune_edit::TextEdit::new("不要自动重发");
    rt.state.submit_active_prompt();
    assert_eq!(sent(), ["断连前的问题"]);
    shared.lock().unwrap().defer_reconcile = true;
    rt.click("reconnect-reconcile");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().reconcile_calls, ["sess-r"]);
    assert!(rt.find("disconnect-banner").is_some());
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(sent(), ["断连前的问题"]);
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("composer-send") && e.disabled));
    shared.lock().unwrap().finish_reconcile("sess-r".into());
    rt.frame(0.016);
    assert!(rt.find("disconnect-banner").is_none());
    assert_eq!(sent(), ["断连前的问题"]);
    rt.click("composer-send");
    rt.frame(0.016);
    assert_eq!(sent(), ["断连前的问题", "不要自动重发"]);
}

#[test]
fn m1_1_narrow_welcome_geometry() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let shell = OmpAppShell::new(Box::new(sup));
    let mut rt = launch_headless(shell);

    shared.lock().unwrap().notify(SupervisorNotification::AuthStatusChanged {
        auth: AuthStatus { configured: true, provider: Some("anthropic".into()), model_id: Some("claude-sonnet-4-5".into()), reason: None },
    });
    rt.frame(0.016);
    assert!(rt.state.auth_status().configured);

    assert!(has_text(&rt, "暂无会话"));
    assert!(rt.find("landscape-picker-popover").is_none());
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    assert!(rt.state.landscape_picker_open());
    assert!(rt.find("landscape-picker-popover").is_some());
    rt.click("landscape-neon");
    rt.frame(0.016);
    assert!(!rt.state.landscape_picker_open());
    assert!(rt.find("landscape-picker-popover").is_none() && rt.find("scenery-scrim").is_some());
    assert!(rt.state.tokens().dark);
    rt.click("theme-mode-toggle");
    rt.frame(0.016);
    assert!(!rt.state.tokens().dark);

    shared.lock().unwrap().notify(SupervisorNotification::AuthStatusChanged {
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
        assert!(rt.find("shell-sidebar").is_none());
        assert!(rt.find("sidebar-expand-toggle").is_some());
        let (banner, _) = rt.presented("welcome-auth-banner").expect("auth banner presented");
        let (tray, _) = rt.presented("composer-tray").expect("composer tray presented");
        let (send, _) = rt.presented("composer-send").expect("send btn presented");
        if w == 640.0 {
            let (art, _) = rt.presented("welcome-catboy-art").unwrap();
            assert!(art[0] >= 0.0 && art[1] >= 0.0 && art[0] + art[2] <= w);
            assert!(art[1] + art[3] <= tray[1] && tray[1] + tray[3] <= h);
        }
        assert!(banner[1] + banner[3] + 11.0 <= tray[1]);
        assert!(send[0] + send[2] <= w + 0.5);
    }

    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);
    assert!(has_text(&rt, "宿主 待机"));
    assert!(!has_text(&rt, "宿主 0 MiB"));
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    rt.click("landscape-none");
    rt.frame(0.016);
    assert!(rt.find("scenery-scrim").is_none());
}

#[test]
fn m1_2_copy_assistant_paragraphs() {
    with_copy_session(|rt| {
        assert_drag_copy(rt, "second answer", "third paragraph", "second answer\n\nthird paragraph");
    });
}

#[test]
fn m1_2_copy_across_roles() {
    with_copy_session(|rt| {
        // Markdown leaves a blank line at paragraph boundaries, including the start of a reply.
        assert_drag_copy(rt, "first question", "second answer", "first question\n\nsecond answer");
        assert_drag_copy(rt, "third paragraph", "追问", "third paragraph\n\n追问");
    });
}

#[test]
fn m1_2_copy_thinking_and_markdown() {
    with_copy_session(|rt| {
        assert_drag_copy(rt, "追问", "助手回复", "追问\n\n助手回复");
        rt.click("landscape-picker-toggle");
        rt.frame(0.016);
        rt.click("landscape-neon");
        rt.frame(0.016);
        assert!(rt.find("scenery-scrim").is_some());
        rt.click("thinking-toggle-reason");
        for _ in 0..8 { rt.frame(0.016); }
        assert_drag_copy(rt, "追问", "助手回复", "追问\n思考正文\n\n助手回复");
        assert!(rt.state.is_thinking_expanded("reason"));
    });
}

fn with_copy_session(check: impl FnOnce(&mut rune::Runtime<OmpAppShell>)) {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![sample_item(sample_summary("copy", "root", "选区", SessionTemperature::Hot, 100))];
        st.last_active_session_id = Some("copy".into());
        let block = |id: &str, category, body: &str| RenderBlock {
            block_id: id.into(), entry_id: "a2".into(), segment_id: id.into(), content_epoch: 1,
            category, title: String::new(), tool_name: None, status: BlockStatus::Done,
            summary: body.into(), body_blob_id: None,
        };
        let reply = vec![
            block("reason", RenderBlockCategory::Thinking, "思考正文"),
            block("text", RenderBlockCategory::MarkdownText, "**助手回复**"),
        ];
        for (seq, id, role, body, blocks) in [
            (0, "u1", "user", "first question", vec![]),
            (1, "a1", "assistant", "second answer\n\nthird paragraph", vec![]),
            (2, "u2", "user", "追问", vec![]),
            (3, "a2", "assistant", "预览", reply),
        ] {
            st.emit_committed_entry("copy", CommittedEntry {
                session_id: "copy".into(), seq, entry_id: id.into(), parent_id: None,
                role: role.into(), preview_text: body.into(), blocks, created_at_ms: 100,
            }, HashMap::new());
        }
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    for _ in 0..4 { rt.frame(0.016); }
    check(&mut rt);
    assert_eq!(rt.state.active_session_id(), "copy");
    assert!(shared.lock().unwrap().prompt_calls.is_empty());
}

fn assert_drag_copy(rt: &mut rune::Runtime<OmpAppShell>, from: &str, to: &str, expected: &str) {
    let nodes = rt.elements();
    let text_rect = |value: &str| nodes.iter().find(|e| e.text.as_deref() == Some(value))
        .unwrap_or_else(|| panic!("missing text: {value}")).rect;
    let a = text_rect(from);
    let b = text_rect(to);
    let start = (a[0] + 0.5, a[1] + a[3] / 2.0);
    let end = (b[0] + b[2] - 0.5, b[1] + b[3] / 2.0);
    for ((x0, y0), (x1, y1)) in [(start, end), (end, start)] {
        let clipboard = rune::clipboard::memory();
        rt.use_clipboard(&clipboard);
        rt.pointer_move(x0, y0);
        assert_eq!(rt.cursor(), rune::Cursor::Text);
        rt.pointer_down(x0, y0);
        for k in 1..=6 {
            let f = k as f32 / 6.0;
            rt.pointer_move(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f);
            rt.frame(0.016);
        }
        rt.pointer_up(x1, y1);
        rt.frame(0.016);
        rt.key(KeyEvent { key: Key::Command('c'), mods: Mods::CTRL | Mods::CMD });
        rt.frame(0.016);
        assert_eq!(clipboard.text().as_deref().map(String::as_str), Some(expected), "Ctrl+C from y={y0}");
        assert_eq!(rt.selected_text().as_deref(), Some(expected), "drag from y={y0}");
        // Read the actual highlight rectangles. Headless paint buffers store premultiplied sRGB.
        let highlight = rt.state.tokens().rune_kit().selection().premul_srgb(1.0);
        for line in expected.lines().filter(|l| !l.is_empty()) {
            let [x, y, _, h] = text_rect(line);
            assert!(rt.instances().iter().any(|i| {
                let [left, top, width, height] = i.rect;
                i.fill == highlight && left <= x + 1.0 && left + width >= x + 2.0
                    && top <= y + h * 0.5 && top + height >= y + h * 0.5
            }), "no selection paint for {line}");
        }
        // The reverse drag must create a new selection, even if it copies the same bytes.
        rt.update(|_, tx| tx.clear_text_selection());
        rt.frame(0.016);
        assert!(rt.selected_text().is_none());
    }
}

#[test]
fn m1_2_session_interactions() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mk_think = |id: &str, entry: &str, summary: &str| RenderBlock {
        block_id: id.into(), entry_id: entry.into(), segment_id: "thinking-0".into(), content_epoch: 1,
        category: RenderBlockCategory::Thinking, title: "Thinking".into(), tool_name: Some("thinking".into()),
        status: BlockStatus::Done, summary: summary.into(), body_blob_id: None,
    };
    let entries = vec![
        CommittedEntry { session_id: "sess-old".into(), seq: 0, entry_id: "u1".into(), parent_id: None, role: "user".into(), preview_text: "问题一".into(), blocks: vec![], created_at_ms: 100 },
        CommittedEntry { session_id: "sess-old".into(), seq: 1, entry_id: "a1".into(), parent_id: Some("u1".into()), role: "assistant".into(), preview_text: "回答一".into(), blocks: vec![mk_think("blk-t1", "a1", "思考内容一")], created_at_ms: 101 },
        CommittedEntry { session_id: "sess-old".into(), seq: 2, entry_id: "u2".into(), parent_id: Some("a1".into()), role: "user".into(), preview_text: "问题二".into(), blocks: vec![], created_at_ms: 102 },
        CommittedEntry { session_id: "sess-old".into(), seq: 3, entry_id: "a2".into(), parent_id: Some("u2".into()), role: "assistant".into(), preview_text: "回答二".into(), blocks: vec![mk_think("blk-t2", "a2", "思考内容二")], created_at_ms: 103 },
    ];
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![sample_item(sample_summary("sess-old", "root-default", "你好", SessionTemperature::Hot, 100))];
        st.last_active_session_id = Some("sess-old".into());
        st.committed.insert("sess-old".into(), entries);
    }

    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-old");

    let active_dot = |rt: &rune::Runtime<OmpAppShell>| rt.elements().iter()
        .any(|e| e.key.as_deref() == Some("sidebar-dot-sess-old") && e.fill == rt.state.tokens().accent);
    assert!(active_dot(&rt));
    assert!(!has_text(&rt, "思考内容一"));
    assert!(rt.elements().iter().any(|e| e.path.contains("thinking-toggle-blk-t1/")
        && e.text.as_deref() == Some("Ctrl+T")));
    rt.click("thinking-toggle-blk-t1");
    rt.frame(0.016);
    case_eq!(single_thought, (has_text(&rt, "思考内容一"), has_text(&rt, "思考内容二")), (true, false));

    let old_scroll_key = rt.state.transcript_scroll_key();
    let (scroll_rect, _) = rt.presented(&old_scroll_key).expect("transcript-scroll presented");
    let (card_rect, _) = rt.presented("composer-card").expect("composer-card presented");
    assert!(scroll_rect[1] + scroll_rect[3] + 9.5 <= card_rect[1]);

    rt.click("composer-input");
    rt.state.composer_mut().insert("123123");
    rt.frame(0.016);
    rt.click("sidebar-new-session");
    rt.frame(0.016);
    let new_sid = rt.state.active_session_id().to_string();
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);
    assert_ne!(new_sid, "sess-old");
    assert!(!active_dot(&rt));
    assert_eq!(rt.state.composer().text, "");

    rt.click("composer-input");
    rt.state.composer_mut().insert("你好");
    rt.click("brand-home-icon");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), new_sid);
    assert_eq!(rt.state.composer().text, "你好");

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls[0].session_id, new_sid);
    assert!(rt.find("pending-user-bubble").is_some());
    assert!(rt.find("stream-waiting").is_some());

    rt.click("sidebar-session-sess-old");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-old");
    assert!(rt.state.is_thinking_collapsed());
    case_eq!(draft, (rt.state.composer().text.as_str(), rt.state.active_turns().len(), active_dot(&rt)),
        ("123123", 4, true));

    let (j_before, _) = rt.presented("composer-card").expect("composer-card");
    assert!(j_before[2] > 0.0);
    {
        let mut st = shared.lock().unwrap();
        for seq in 4..44u64 {
            st.emit_committed_entry("sess-old", CommittedEntry {
                session_id: "sess-old".into(), seq, entry_id: format!("scroll-e-{seq}"), parent_id: None,
                role: "user".into(), preview_text: format!("可复制的会话文本消息 #{seq}"), blocks: vec![], created_at_ms: 200 + seq as i64,
            }, HashMap::new());
        }
    }
    for _ in 0..4 { rt.frame(0.016); }
    rt.update(|_, tx| tx.scroll_to_instant(old_scroll_key.clone(), 0.0, 240.0));
    for _ in 0..4 { rt.frame(0.016); }
    assert!(rt.state.is_transcript_far_from_bottom());
    assert!(rt.find("transcript-jump-bottom").is_some());
    let delta = |epoch: u64, text: String| {
        shared.lock().unwrap().emit_live_delta("sess-old", "stream-scroll", RenderBlock {
            block_id: "live-scroll".into(), entry_id: "a-live".into(), segment_id: "text-0".into(),
            content_epoch: epoch, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
            tool_name: None, status: BlockStatus::Streaming, summary: "增量".into(), body_blob_id: None,
        }, Some(text));
    };
    let anchor = rt.scroll_offset_f64(&old_scroll_key).unwrap().1;
    delta(1, "streaming".into());
    for _ in 0..8 { rt.frame(0.016); }
    assert!((rt.scroll_offset_f64(&old_scroll_key).unwrap().1 - anchor).abs() < 1.0);
    assert!(rt.state.is_transcript_far_from_bottom());
    let ([x, y, w, h], _) = rt.presented("transcript-jump-bottom").expect("jump button after delta");
    rt.pointer_down(x + w * 0.5, y + h * 0.5);
    rt.pointer_up(x + w * 0.5, y + h * 0.5);
    for _ in 0..30 { rt.frame(0.016); }
    assert!(rt.find("transcript-jump-bottom").is_none());
    let bottom = rt.scroll_offset_f64(&old_scroll_key).unwrap().1;
    assert!(bottom > anchor);
    delta(2, "streaming more words ".repeat(100));
    for _ in 0..30 { rt.frame(0.016); }
    case_eq!(follow_tail, (rt.scroll_offset_f64(&old_scroll_key).unwrap().1 > bottom,
        rt.state.is_transcript_far_from_bottom()), (true, false));
}

#[test]
fn dual_plane_readonly_switch_background_streaming_and_approval_retention() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![
            sample_item(sample_summary("sess-a", "root-a", "后台会话A", SessionTemperature::Hot, 200)),
            sample_item(sample_summary("sess-b", "root-b", "前台会话B", SessionTemperature::ColdMtp, 100)),
        ];
        st.last_active_session_id = Some("sess-a".into());
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(1.0);

    // Start streaming + submit approval on Session A.
    {
        let mut st = shared.lock().unwrap();
        let shown_at = rt.state.now_ms();
        st.emit_turn_started("sess-a", "req-a1", "运行命令");
        st.emit_live_delta("sess-a", "req-a1", RenderBlock {
            block_id: "live:text-0".into(), entry_id: "live".into(), segment_id: "text-0".into(),
            content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Reply".into(),
            tool_name: None, status: BlockStatus::Streaming, summary: "正在执行".into(), body_blob_id: None,
        }, Some("正在执行工具…".into()));
        st.submit_approval("sess-a", 7, "apr-a1", "tc-a1", "bash", "Run ls", Some("ls".into()), Some("main"), shown_at);
    }
    rt.frame(0.016);
    assert!(rt.find("approval-card").is_some());
    assert!(has_text(&rt, "待确认审批"));

    let cmd_count_before = shared.lock().unwrap().commands.len();

    // Switch A -> B: strictly read-only (0 commands!), A keeps background badge "待确认审批" & pending approval.
    rt.click("sidebar-session-sess-b");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-b");
    assert_eq!(shared.lock().unwrap().commands.len(), cmd_count_before);
    assert!(rt.state.pending_approval().is_none());
    assert!(rt.find("sidebar-badge-sess-a").is_some());
    assert!(has_text(&rt, "待确认审批"));

    // Wait 1s while on B, then switch B -> A: 500ms guard MUST reset on switch-back!
    rt.frame(1.0);
    rt.click("sidebar-session-sess-a");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-a");
    assert_eq!(shared.lock().unwrap().commands.len(), cmd_count_before);
    assert!(rt.state.pending_approval().is_some());
    assert!(rt.state.is_active_streaming());

    // +200ms is blocked by reset 500ms guard; +400ms more allows it!
    rt.frame(0.2);
    rt.state.resolve_active_approval(true);
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 0);

    rt.frame(0.4);
    rt.click("approval-allow-once");
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    assert_eq!(shared.lock().unwrap().approval_resolutions[0].worker_incarnation, 7);
}

#[test]
fn dual_plane_multi_window_equal_observation_and_ui_state_persistence() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![
            sample_item(sample_summary("sess-shared", "root-s", "共享会话", SessionTemperature::Hot, 200)),
            sample_item(sample_summary("sess-other", "root-o", "其他会话", SessionTemperature::ColdMtp, 100)),
        ];
        st.last_active_session_id = Some("sess-shared".into());
    }
    let dir = IsoTempDir::new("omp-app-uistate-");
    let ui_state_path = dir.path().join("ui_state.json");

    let shared_sup = Arc::new(sup);
    let mut rt_win1 = launch_headless(OmpAppShell::new_with_ui_state(shared_sup.clone(), Some(ui_state_path.clone())));
    let mut rt_win2 = launch_headless(OmpAppShell::new_with_ui_state(shared_sup.clone(), None));
    rt_win1.frame(0.016);
    rt_win2.frame(0.016);

    // Neither window is forced read-only in same-process multi-window observation.
    assert!(!rt_win1.state.is_active_read_only());
    assert!(!rt_win2.state.is_active_read_only());

    // Emit entry on shared session; Window 1 polls first, Window 2 MUST NOT lose notifications!
    shared.lock().unwrap().emit_committed_entry("sess-shared", CommittedEntry {
        session_id: "sess-shared".into(), seq: 0, entry_id: "e-mw-1".into(), parent_id: None,
        role: "assistant".into(), preview_text: "多窗同步消息".into(),
        blocks: vec![RenderBlock {
            block_id: "b-mw-1".into(), entry_id: "e-mw-1".into(), segment_id: "s-0".into(),
            content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Reply".into(),
            tool_name: None, status: BlockStatus::Done, summary: "多窗同步消息".into(), body_blob_id: None,
        }],
        created_at_ms: 300,
    }, HashMap::from([("b-mw-1".into(), "多窗同步消息正文".into())]));

    rt_win1.frame(0.016);
    assert!(has_text(&rt_win1, "多窗同步消息正文"));
    rt_win2.frame(0.016);
    assert!(has_text(&rt_win2, "多窗同步消息正文"), "Window 1 polling must never steal Window 2 notifications");

    // Switching on Window 1 persists ui_state.json after debounce (never touching mtp.db) and restores on restart.
    rt_win1.frame(1.0);
    rt_win1.click("sidebar-session-sess-other");
    rt_win1.frame(0.400);
    rt_win1.frame(0.016);
    let raw = std::fs::read_to_string(&ui_state_path).expect("ui_state.json persisted");
    assert!(raw.contains("sess-other"));

    let rt_restarted = launch_headless(OmpAppShell::new_with_ui_state(shared_sup, Some(ui_state_path)));
    assert_eq!(rt_restarted.state.active_session_id(), "sess-other");
    assert_eq!(rt_restarted.state.active_workers(), 0);
}

#[test]
fn dual_plane_host_telemetry_switches_between_standby_and_active_rss() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    assert!(has_text(&rt, "宿主 待机"));

    shared.lock().unwrap().notify(SupervisorNotification::HostTelemetryChanged {
        host_rss_bytes: 96 * 1024 * 1024,
        active_workers: 1,
    });
    rt.frame(0.016);
    assert!(has_text(&rt, "宿主 96 MiB"));

    shared.lock().unwrap().notify(SupervisorNotification::HostTelemetryChanged {
        host_rss_bytes: 0,
        active_workers: 0,
    });
    rt.frame(0.016);
    assert!(has_text(&rt, "宿主 待机"));
}

#[test]
fn dual_plane_usage_resets_across_session_switch_new_session_and_standby_hides_stale_host_rss() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.sessions = vec![
            sample_item(sample_summary("sess-rich", "root-r", "有消耗会话", SessionTemperature::ColdMtp, 200)),
            sample_item(sample_summary("sess-empty", "root-e", "零消耗会话", SessionTemperature::ColdMtp, 100)),
        ];
        st.usage.insert("sess-rich".into(), UsageSnapshot {
            input_tokens: 123,
            output_tokens: 45,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
            output_rate_tenths: 0,
            cost_usd_micros: 0,
            context_percent_tenths: 10,
            host_rss_bytes: 128 * 1024 * 1024,
        });
        st.last_active_session_id = Some("sess-rich".into());
        // Active workers == 0 (IdleReaper shut down worker) while historical usage.host_rss_bytes > 0.
        st.active_workers = 0;
        st.host_rss_bytes = 0;
    }

    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);
    assert!(has_text(&rt, "123 / 45 tok"));
    assert!(has_text(&rt, "宿主 待机"), "active_workers == 0 must show 宿主 待机 even when historical host_rss_bytes > 0");
    assert!(!has_text(&rt, "宿主 128 MiB"));

    // When a worker IS active, host RSS renders.
    shared.lock().unwrap().notify(SupervisorNotification::HostTelemetryChanged {
        host_rss_bytes: 0,
        active_workers: 1,
    });
    rt.frame(0.016);
    assert!(has_text(&rt, "宿主 128 MiB"));

    // Switching to a 0-token session clears previous session's token usage cleanly.
    rt.click("sidebar-session-sess-empty");
    rt.frame(0.016);
    assert!(!has_text(&rt, "123 / 45 tok"), "switching to 0-token session must not leak prior session tokens");
    assert!(has_text(&rt, "用量 · "));

    // Switching back restores rich session tokens, and start_new_session clears them.
    rt.click("sidebar-session-sess-rich");
    rt.frame(0.016);
    assert!(has_text(&rt, "123 / 45 tok"));

    rt.click("sidebar-new-session");
    rt.frame(0.016);
    assert!(!has_text(&rt, "123 / 45 tok"), "start_new_session must reset token usage");
}

#[test]
fn qa_regression_cold_restart_restores_cached_auth_with_zero_probe_spawns() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.auth = AuthStatus {
            configured: true,
            provider: Some("kimi-code".into()),
            model_id: Some("kimi-code/k3.2-flash".into()),
            reason: None,
        };
        st.sessions = vec![sample_item(sample_summary(
            "sess-hist",
            "root-h",
            "历史会话",
            SessionTemperature::ColdMtp,
            200,
        ))];
        st.last_active_session_id = Some("sess-hist".into());
        st.active_workers = 0;
        st.host_rss_bytes = 0;
    }

    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.probe_initial_auth();
    let mut rt = launch_headless(shell);
    rt.frame(0.016);

    assert_eq!(rt.state.screen(), ShellScreen::Conversation);
    assert!(rt.state.auth_status().configured);
    assert_eq!(rt.state.auth_status().model_id.as_deref(), Some("kimi-code/k3.2-flash"));
    assert_eq!(rt.state.active_workers(), 0);
    assert!(has_text(&rt, "宿主 待机"));
    assert!(has_text(&rt, "k3.2-flash"));
    assert!(!has_text(&rt, "未选择模型"));
    assert!(
        !shared.lock().unwrap().commands.iter().any(|c| matches!(c, SupervisorCommand::ProbeAuth { .. })),
        "configured cold restart with history must emit 0 ProbeAuth commands"
    );

    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Text("重启后继续提问".into())));
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert_eq!(shared.lock().unwrap().prompt_calls.len(), 1);
}

#[test]
fn qa_regression_approval_guard_wakeup_fires_and_unlocks_at_500ms() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(
            sample_summary("sess-wake", "root-w", "Wakeup", SessionTemperature::Hot, 100),
            SessionActivityState::Idle,
            true,
        );
    }

    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell.switch_window_session("main", "root-w", "sess-wake", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    let wakes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let wakes_clone = Arc::clone(&wakes);
    let shown_at = rt.state.now_ms();
    {
        let mut st = shared.lock().unwrap();
        st.active_gates.insert("sess-wake".into(), gate);
        st.submit_approval(
            "sess-wake",
            1,
            "req-wake",
            "tc-wake",
            "bash",
            "Wakeup guard test",
            None,
            Some("main"),
            shown_at,
        );
    }
    rt.state.poll_supervisor();
    rt.frame(0.016);
    assert!(!rt.state.pending_approval().unwrap().allow_ready(rt.state.now_ms()));
    rt.click("approval-allow-once");
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 0);

    std::thread::sleep(std::time::Duration::from_millis(580));
    rt.frame(0.0);
    assert!(rt.state.pending_approval().unwrap().allow_ready(rt.state.now_ms()));
    rt.click("approval-allow-once");
    rt.frame(0.0);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);

    // Direct wakeup counter check on OmpAppShell helper.
    let (sup2, shared2) = LoopbackSupervisor::new(true);
    {
        let mut st = shared2.lock().unwrap();
        st.upsert_summary(
            sample_summary("sess-wake2", "root-w2", "Wakeup2", SessionTemperature::Hot, 100),
            SessionActivityState::Idle,
            true,
        );
    }
    let mut shell2 = OmpAppShell::new(Box::new(sup2));
    shell2.set_test_waker(Arc::new(move || {
        wakes_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }));
    let gate2 = shell2.switch_window_session("main", "root-w2", "sess-wake2", 30).unwrap();
    shell2.enter_conversation();
    {
        let mut st = shared2.lock().unwrap();
        st.active_gates.insert("sess-wake2".into(), gate2);
        st.submit_approval(
            "sess-wake2",
            1,
            "req-wake2",
            "tc-wake2",
            "bash",
            "Wakeup thread test",
            None,
            Some("main"),
            shell2.now_ms(),
        );
    }
    shell2.poll_supervisor();
    // Initial poll while < 500ms keeps rendered-ready false and marks dirty.
    assert!(shell2.poll_tick(0.01));
    std::thread::sleep(std::time::Duration::from_millis(650));
    assert!(wakes.load(std::sync::atomic::Ordering::SeqCst) >= 5, "approval guard wakeup thread must tick across 500ms");
    // Even if wall_now_ms jumped straight past 500ms between polls, poll_tick MUST return dirty = true on the transition.
    assert!(shell2.poll_tick(0.02), "poll_tick must mark dirty when guard transitions from rendered-locked to ready");
    assert!(!shell2.poll_tick(0.03), "subsequent poll_tick once rendered-ready stays clean");
}

#[test]
fn qa_regression_tool_call_before_tool_result_not_done_and_folds_on_commit() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(
            sample_summary("sess-tool", "root-t", "Tool", SessionTemperature::Hot, 100),
            SessionActivityState::Streaming,
            true,
        );
    }
    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell.switch_window_session("main", "root-t", "sess-tool", 30).unwrap();
    shell.enter_conversation();
    let mut rt = launch_headless(shell);

    // 1. User prompt + assistant toolCall committed while awaiting approval.
    {
        let mut st = shared.lock().unwrap();
        st.active_gates.insert("sess-tool".into(), gate);
        st.emit_committed_entry(
            "sess-tool",
            CommittedEntry {
                session_id: "sess-tool".into(),
                seq: 0,
                entry_id: "u1".into(),
                parent_id: None,
                role: "user".into(),
                preview_text: "run echo".into(),
                blocks: Vec::new(),
                created_at_ms: 100,
            },
            HashMap::new(),
        );
        st.emit_committed_entry(
            "sess-tool",
            CommittedEntry {
                session_id: "sess-tool".into(),
                seq: 1,
                entry_id: "a1".into(),
                parent_id: Some("u1".into()),
                role: "assistant".into(),
                preview_text: String::new(),
                blocks: vec![RenderBlock {
                    block_id: "a1:tool-tc-1".into(),
                    entry_id: "a1".into(),
                    segment_id: "tool-tc-1".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::ShellExec,
                    title: "bash".into(),
                    tool_name: Some("bash".into()),
                    status: BlockStatus::Streaming,
                    summary: "echo hi".into(),
                    body_blob_id: None,
                }],
                created_at_ms: 110,
            },
            HashMap::from([("a1:tool-tc-1".into(), "echo hi".into())]),
        );
        let shown = rt.state.now_ms();
        st.submit_approval(
            "sess-tool",
            1,
            "req-tc1",
            "tc-1",
            "bash",
            "echo hi",
            None,
            Some("main"),
            shown,
        );
    }
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 2);
    assert_eq!(rt.state.active_turns()[1].blocks[0].status, BlockStatus::AwaitingApproval);
    assert!(has_text(&rt, "待确认"));
    assert!(!has_text(&rt, "完成"));

    // 2. toolResult commits -> folds into single tool block with Done status (no duplicate row).
    {
        let mut st = shared.lock().unwrap();
        st.approvals.remove("sess-tool");
        st.emit_committed_entry(
            "sess-tool",
            CommittedEntry {
                session_id: "sess-tool".into(),
                seq: 2,
                entry_id: "tr1".into(),
                parent_id: Some("a1".into()),
                role: "toolResult".into(),
                preview_text: "hi".into(),
                blocks: vec![RenderBlock {
                    block_id: "tr1:tool-tc-1".into(),
                    entry_id: "tr1".into(),
                    segment_id: "tool-tc-1".into(),
                    content_epoch: 2,
                    category: RenderBlockCategory::ShellExec,
                    title: "bash".into(),
                    tool_name: Some("bash".into()),
                    status: BlockStatus::Done,
                    summary: "hi".into(),
                    body_blob_id: None,
                }],
                created_at_ms: 150,
            },
            HashMap::from([("tr1:tool-tc-1".into(), "hi".into())]),
        );
        st.emit_turn_completed("sess-tool", None, None);
    }
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 2, "toolResult must fold into assistant toolCall turn without duplicating");
    assert_eq!(rt.state.active_turns()[1].blocks.len(), 1);
    assert_eq!(rt.state.active_turns()[1].blocks[0].status, BlockStatus::Done);
    let body = rt.state.block_bodies().get("a1:tool-tc-1").expect("folded body");
    assert!(body.contains("echo hi") && body.contains("hi"));
}

#[test]
fn qa_regression_a11y_workspace_targets_and_labels() {
    let (sup, _shared) = LoopbackSupervisor::new(true);
    let cur = WorkspaceTarget::from_current_dir();
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "root-a11y".into(),
        label: "omp-bot".into(),
        repo_root: "d:/AI-STUDY/omp-bot".into(),
        cwd: "d:/AI-STUDY/omp-bot".into(),
        branch: "dev4.0".into(),
    });
    let mut rt = launch_headless(shell);

    assert!(!rt.find_all_by_role_in("welcome-hero", "img", "Catboy 徽标").is_empty());
    assert!(!rt.find_all_by_role_in("composer-tray", "button", &format!("切换工作区 {}", cur.label)).is_empty());
    assert!(!rt.find_all_by_role_in("composer-tray", "button", &format!("切换分支 {}", cur.branch)).is_empty());
    rt.click("welcome-workspace-pill");
    rt.frame(0.016);
    assert!(!rt.find_all_by_role_in("composer-tray", "button", "切换工作区 omp-bot").is_empty());
    assert!(!rt.find_all_by_role_in("composer-tray", "button", "切换分支 dev4.0").is_empty());

    let (rect, _) = rt.presented("composer-input").expect("composer-input presented");
    assert!(rect[3] >= 24.0, "composer-input height must be >= 24pt, got {}", rect[3]);
}

#[test]
fn session_switch_stable_render_keys_and_hydrating_state() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-a", "root-default", "会话A", SessionTemperature::Hot, 100), SessionActivityState::Idle, true);
        st.upsert_summary(sample_summary("sess-b", "root-default", "会话B", SessionTemperature::ColdMtp, 200), SessionActivityState::Idle, false);
        st.committed.insert("sess-a".into(), vec![
            CommittedEntry {
                session_id: "sess-a".into(), seq: 0, entry_id: "ua1".into(), parent_id: None,
                role: "user".into(), preview_text: "会话A问题".into(), blocks: vec![], created_at_ms: 100,
            },
            CommittedEntry {
                session_id: "sess-a".into(), seq: 1, entry_id: "aa1".into(), parent_id: Some("ua1".into()),
                role: "assistant".into(), preview_text: "会话A回复".into(),
                blocks: vec![RenderBlock {
                    block_id: "aa1:text-0".into(), entry_id: "aa1".into(), segment_id: "text-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "会话A回复".into(), body_blob_id: None,
                }],
                created_at_ms: 101,
            },
        ]);
        st.committed.insert("sess-b".into(), vec![
            CommittedEntry {
                session_id: "sess-b".into(), seq: 0, entry_id: "ub1".into(), parent_id: None,
                role: "user".into(), preview_text: "会话B问题".into(), blocks: vec![], created_at_ms: 200,
            },
        ]);
        st.last_active_session_id = Some("sess-a".into());
    }

    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-a");
    assert_eq!(rt.state.transcript_scroll_key(), "transcript-scroll");
    assert_eq!(rt.state.transcript_rows_key(), "transcript-rows");
    assert!(rt.find("transcript-scroll").is_some());
    assert!(rt.find("transcript-rows").is_some());

    // Clicking already-active sidebar session is a no-op and preserves chrome keys.
    rt.click("sidebar-session-sess-a");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-a");
    assert!(rt.find("shell-sidebar").is_some());
    assert!(rt.find("shell-topbar").is_some());
    assert!(rt.find("status-bar").is_some());

    // Switch A -> B -> A keeps transcript container and chrome stably mounted (tx.settle + Eager fill).
    rt.click("sidebar-session-sess-b");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-b");
    assert!(rt.find("transcript-scroll").is_some());
    assert!(rt.find("transcript-rows").is_some());
    assert!(has_text(&rt, "会话B问题"));
    assert!(!has_text(&rt, "会话A回复"));
    assert!(rt.find("shell-sidebar").is_some());
    assert!(rt.find("composer-input").is_some());

    // Sending on Session B enters waiting state with optimistic user bubble.
    rt.click("composer-input");
    rt.state.composer_mut().insert("冷会话首条消息");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert!(rt.find("pending-user-bubble").is_some());
    assert!(rt.find("stream-waiting").is_some());
    assert!(has_text(&rt, "正在等待模型响应…"));

    // Receiving Hydrating SessionViewChanged (live_tail = None during open_session)
    // preserves pending-user-bubble without flicker and switches copy to "正在唤醒会话…".
    {
        let mut st = shared.lock().unwrap();
        st.live_tails.remove("sess-b");
        st.upsert_summary(sample_summary("sess-b", "root-default", "会话B", SessionTemperature::ColdMtp, 205), SessionActivityState::Hydrating, false);
        st.notify(SupervisorNotification::SessionViewChanged { session_id: "sess-b".into() });
    }
    rt.frame(0.016);
    assert!(rt.state.is_active_hydrating());
    assert!(rt.find("pending-user-bubble").is_some());
    assert!(has_text(&rt, "正在唤醒会话…"));

    // Once live streaming block arrives, waiting indicator immediately hides.
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-b", "root-default", "会话B", SessionTemperature::Hot, 210), SessionActivityState::Streaming, true);
        st.emit_live_delta(
            "sess-b",
            "req-b-1",
            RenderBlock {
                block_id: "live:req-b-1:text-0".into(), entry_id: "live:req-b-1".into(), segment_id: "text-0".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Streaming, summary: "首字到达".into(), body_blob_id: None,
            },
            Some("首字到达".into()),
        );
    }
    rt.frame(0.016);
    assert!(!rt.state.is_active_hydrating());
    assert!(rt.find("stream-waiting").is_none(), "waiting line must hide as soon as live assistant block streams");
    assert!(has_text(&rt, "首字到达"));

    // Switch back to Session A settles immediately and restores Session A content on the stable list.
    rt.click("sidebar-session-sess-a");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "sess-a");
    assert!(rt.find("transcript-rows").is_some());
    assert!(has_text(&rt, "会话A回复"));
}

#[test]
fn qa_regression_resize_multisession_abort_tool_merge_zero_parked_panic() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);

    // Mirror m1_full_flow.json: resize 640x480 -> 1280x820 -> 2 turns A -> resize -> new B -> switch B->A -> abort -> bash deny/merge -> next input.
    rt.set_viewport((640.0, 480.0), 1.0);
    rt.frame(0.016);
    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);

    rt.click("composer-input");
    rt.state.composer_mut().insert("会话A第一轮");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    let sid_a = rt.state.active_session_id().to_string();
    {
        let mut st = shared.lock().unwrap();
        st.emit_committed_entry(&sid_a, CommittedEntry {
            session_id: sid_a.clone(), seq: 0, entry_id: "u1".into(), parent_id: None,
            role: "user".into(), preview_text: "会话A第一轮".into(), blocks: vec![], created_at_ms: 100,
        }, HashMap::new());
        st.emit_committed_entry(&sid_a, CommittedEntry {
            session_id: sid_a.clone(), seq: 1, entry_id: "a1".into(), parent_id: Some("u1".into()),
            role: "assistant".into(), preview_text: "回复一".into(),
            blocks: vec![
                RenderBlock {
                    block_id: "a1:thinking-0".into(), entry_id: "a1".into(), segment_id: "thinking-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::Thinking, title: "Thinking".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "思考一".into(), body_blob_id: None,
                },
                RenderBlock {
                    block_id: "a1:text-1".into(), entry_id: "a1".into(), segment_id: "text-1".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "回复一".into(), body_blob_id: None,
                },
            ],
            created_at_ms: 101,
        }, HashMap::from([("a1:thinking-0".into(), "思考一".into()), ("a1:text-1".into(), "回复一".into())]));
        st.emit_turn_completed(&sid_a, None, None);
    }
    rt.frame(0.016);

    rt.set_viewport((640.0, 480.0), 1.0);
    rt.frame(0.016);
    rt.set_viewport((1280.0, 820.0), 1.0);
    rt.frame(0.016);

    // New session B, then switch back to A.
    rt.click("sidebar-new-session");
    rt.frame(0.016);
    rt.click("composer-input");
    rt.state.composer_mut().insert("会话B测试");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    let sid_b = rt.state.active_session_id().to_string();
    {
        let mut st = shared.lock().unwrap();
        st.emit_committed_entry(&sid_b, CommittedEntry {
            session_id: sid_b.clone(), seq: 0, entry_id: "ub1".into(), parent_id: None,
            role: "user".into(), preview_text: "会话B测试".into(), blocks: vec![], created_at_ms: 200,
        }, HashMap::new());
        st.emit_turn_completed(&sid_b, None, None);
    }
    rt.frame(0.016);

    rt.click(&format!("sidebar-session-{sid_a}"));
    rt.frame(0.016);

    // Slow stream + abort on A.
    rt.click("composer-input");
    rt.state.composer_mut().insert("慢流测试");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    rt.click("composer-stop");
    rt.frame(0.016);

    // Bash toolCall + deny + toolResult merge on A.
    rt.click("composer-input");
    rt.state.composer_mut().insert("[[BASH_DENY]]");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    {
        let mut st = shared.lock().unwrap();
        st.emit_live_delta(&sid_a, "req-deny", RenderBlock {
            block_id: "live:req-deny:tool-tc-1".into(), entry_id: "live:req-deny".into(), segment_id: "tool-tc-1".into(),
            content_epoch: 1, category: RenderBlockCategory::ShellExec, title: "bash".into(),
            tool_name: Some("bash".into()), status: BlockStatus::Streaming, summary: "echo deny".into(), body_blob_id: None,
        }, Some("echo deny".into()));
        st.emit_committed_entry(&sid_a, CommittedEntry {
            session_id: sid_a.clone(), seq: 2, entry_id: "u2".into(), parent_id: Some("a1".into()),
            role: "user".into(), preview_text: "[[BASH_DENY]]".into(), blocks: vec![], created_at_ms: 300,
        }, HashMap::new());
        st.emit_committed_entry(&sid_a, CommittedEntry {
            session_id: sid_a.clone(), seq: 3, entry_id: "a2".into(), parent_id: Some("u2".into()),
            role: "assistant".into(), preview_text: "bash".into(),
            blocks: vec![RenderBlock {
                block_id: "a2:tool-tc-1".into(), entry_id: "a2".into(), segment_id: "tool-tc-1".into(),
                content_epoch: 1, category: RenderBlockCategory::ShellExec, title: "bash".into(),
                tool_name: Some("bash".into()), status: BlockStatus::Streaming, summary: "echo deny".into(), body_blob_id: None,
            }],
            created_at_ms: 301,
        }, HashMap::from([("a2:tool-tc-1".into(), "echo deny".into())]));
        st.submit_approval(
            &sid_a,
            1,
            "req-appr-deny",
            "tc-1",
            "bash",
            "deny me",
            Some(r#"echo ok > "d:/AI-STUDY/omp-bot/.tmp-qa/omp-ui-qa-59e4872fce0645e5a3cf16f8f81bd1e7/sentinel_deny.txt""#.into()),
            Some("main"),
            rt.state.now_ms(),
        );
    }
    rt.frame(0.016);
    let (card_rect, _) = rt.presented("approval-card").expect("approval-card presented");
    let (cmd_box, _) = rt.presented("approval-shell-cmd").expect("approval-shell-cmd presented");
    let (cmd_txt, _) = rt.presented("approval-shell-cmd-text").expect("approval-shell-cmd-text presented");
    assert!(
        cmd_box[0] + cmd_box[2] <= card_rect[0] + card_rect[2] + 0.5
            && cmd_txt[0] + cmd_txt[2] <= cmd_box[0] + cmd_box[2] + 0.5,
        "long shell command must wrap inside approval-card (card={card_rect:?}, box={cmd_box:?}, txt={cmd_txt:?})"
    );
    rt.click("approval-deny");
    rt.frame(0.016);
    {
        let mut st = shared.lock().unwrap();
        st.emit_committed_entry(&sid_a, CommittedEntry {
            session_id: sid_a.clone(), seq: 4, entry_id: "tr1".into(), parent_id: Some("a2".into()),
            role: "toolResult".into(), preview_text: "denied".into(),
            blocks: vec![RenderBlock {
                block_id: "tr1:tool-tc-1".into(), entry_id: "tr1".into(), segment_id: "tool-tc-1".into(),
                content_epoch: 2, category: RenderBlockCategory::ShellExec, title: "bash".into(),
                tool_name: Some("bash".into()), status: BlockStatus::Error, summary: "denied".into(), body_blob_id: None,
            }],
            created_at_ms: 302,
        }, HashMap::from([("tr1:tool-tc-1".into(), "denied".into())]));
        st.emit_turn_completed(&sid_a, None, None);
    }
    rt.frame(0.016);

    // Subsequent prompt submission (exact trigger point of Rune cache_commit.rs:273 panic).
    rt.click("composer-input");
    rt.state.composer_mut().insert("[[BASH_ALLOW]] 触发允许一次审批");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    assert!(rt.state.is_active_streaming());
    assert!(rt.find("pending-user-bubble").is_some());
}

#[test]
fn new_session_from_conversation_presents_visible_turns_in_viewport() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        st.upsert_summary(sample_summary("sess-1", "root-default", "你好", SessionTemperature::Hot, 100), SessionActivityState::Idle, true);
        st.upsert_summary(sample_summary("sess-2", "root-default", "你好呀", SessionTemperature::ColdMtp, 200), SessionActivityState::Idle, false);
        let e1: Vec<_> = (0..8u64).map(|seq| CommittedEntry {
            session_id: "sess-1".into(), seq, entry_id: format!("e1-{seq}"), parent_id: None,
            role: if seq % 2 == 0 { "user" } else { "assistant" }.into(),
            preview_text: format!("你好消息 {seq}"), blocks: vec![], created_at_ms: 100 + seq as i64,
        }).collect();
        let e2: Vec<_> = (0..4u64).map(|seq| CommittedEntry {
            session_id: "sess-2".into(), seq, entry_id: format!("e2-{seq}"), parent_id: None,
            role: if seq % 2 == 0 { "user" } else { "assistant" }.into(),
            preview_text: format!("你好呀消息 {seq}"), blocks: vec![], created_at_ms: 200 + seq as i64,
        }).collect();
        st.committed.insert("sess-1".into(), e1);
        st.committed.insert("sess-2".into(), e2);
        st.last_active_session_id = Some("sess-1".into());
    }

    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(0.016);
    rt.click("sidebar-session-sess-2");
    rt.frame(0.016);
    rt.click("sidebar-new-session");
    rt.frame(0.016);
    assert_eq!(rt.state.screen(), ShellScreen::Welcome);

    rt.click("composer-input");
    rt.state.composer_mut().insert("2+2");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
    let sid = rt.state.active_session_id().to_string();

    {
        let mut st = shared.lock().unwrap();
        st.emit_turn_started(&sid, "req-1", "2+2");
        st.emit_committed_entry(&sid, CommittedEntry {
            session_id: sid.clone(), seq: 0, entry_id: "c3294631".into(), parent_id: None,
            role: "user".into(), preview_text: "2+2".into(), blocks: vec![], created_at_ms: 500,
        }, HashMap::new());
        st.emit_committed_entry(&sid, CommittedEntry {
            session_id: sid.clone(), seq: 1, entry_id: "7fed306c".into(), parent_id: Some("c3294631".into()),
            role: "assistant".into(), preview_text: "4".into(),
            blocks: vec![RenderBlock {
                block_id: "7fed306c:text-1".into(), entry_id: "7fed306c".into(), segment_id: "text-1".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: "4".into(), body_blob_id: None,
            }],
            created_at_ms: 600,
        }, HashMap::from([("7fed306c:text-1".into(), "4".into())]));
        st.emit_turn_completed(&sid, None, Some(UsageSnapshot {
            input_tokens: 172, output_tokens: 43, ..UsageSnapshot::default()
        }));
    }
    for _ in 0..4 { rt.frame(0.016); }

    let (scroll_rect, scroll_op) = rt.presented("transcript-scroll").expect("transcript-scroll presented");
    let (turn0_rect, turn0_op) = rt.presented("turn-0-c3294631").expect("turn-0-c3294631 must be presented");
    let (turn1_rect, turn1_op) = rt.presented("turn-1-7fed306c").expect("turn-1-7fed306c must be presented");
    assert!(scroll_op > 0.9 && turn0_op > 0.9 && turn1_op > 0.9);
    assert!(turn0_rect[3] > 20.0 && turn1_rect[3] > 20.0);
    assert!(turn0_rect[1] >= scroll_rect[1] - 1.0 && turn0_rect[1] + turn0_rect[3] <= scroll_rect[1] + scroll_rect[3] + 1.0);
    assert!(turn1_rect[1] >= scroll_rect[1] - 1.0 && turn1_rect[1] + turn1_rect[3] <= scroll_rect[1] + scroll_rect[3] + 1.0);
}
