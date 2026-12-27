use std::sync::Arc;

use omp_app::{OmpAppShell, shell::tokens::LandscapeId};
use omp_protocol::{SessionActivityState, SessionTemperature};
use rune::{Key, KeyEvent};

use crate::harness::{IsoTempDir, LoopbackSupervisor, launch_headless, sample_summary};

#[test]
fn m1_1_eleven_landscapes() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.window_focus(true);
    rt.frame(0.016);
    assert!(rt.window_focused());
    let before = shared.lock().unwrap().commands.len();
    assert_eq!(LandscapeId::ALL_SCENES.len(), 11);
    let themes: serde_json::Value =
        serde_json::from_str(include_str!("../../assets/theme-colors.json")).unwrap();
    let palettes = themes["landscapes"].as_array().unwrap();
    assert_eq!(palettes.len(), LandscapeId::ALL_SCENES.len());
    let mut selected = Vec::new();
    let mut active = Vec::new();
    for id in LandscapeId::ALL_SCENES {
        rt.click("landscape-picker-toggle");
        rt.frame(0.016);
        rt.click(&format!("landscape-{}", id.id_str()));
        rt.frame(0.016);
        let tok = rt.state.tokens();
        assert_eq!(tok.status_bar, tok.chrome);
        assert!(rt.find("scenery-scrim").is_some());
        selected.push(tok.landscape);
        assert_eq!(Some(tok.dark), id.is_dark());
        let theme = &palettes[id.shader_index().unwrap()];
        assert_eq!(theme["id"], id.id_str());
        assert_eq!(theme["label"], id.label());
        assert_eq!(theme["mode"] == "dark", tok.dark);
        for (name, color) in [
            ("ink", tok.ink),
            ("chrome", tok.chrome),
            ("stock", tok.stock),
            ("accent", tok.accent),
            ("primaryButton", tok.primary_button),
            ("sendFg", tok.send_fg),
        ] {
            let hex = theme[name].as_str().unwrap().trim_start_matches('#');
            assert_eq!(
                rune::Color::srgb(u32::from_str_radix(hex, 16).unwrap()),
                color,
                "{name} of {id:?}"
            );
        }
        assert!(tok.rail_surface.a < 0.7);
        assert!(rt.presented("composer-card-glass").is_some());
        assert!(rt.presented("scenery-backdrop").is_some());
        rt.click("landscape-egg");
        rt.frame(0.016);
        if rt.presented("scenery-egg-active").is_some() { active.push(id); }
        rt.key(KeyEvent::from(Key::Escape));
        rt.frame(0.016);
        assert!(rt.presented("scenery-backdrop").is_some());
    }
    case_eq!(palette, selected, LandscapeId::ALL_SCENES);
    case_eq!(eggs, active, LandscapeId::ALL_SCENES);
    // At the nominal viewport the source artwork is horizontally cropped.
    // These are measured landmark positions, not the center of the backdrop.
    for (id, x, y) in [
        (LandscapeId::Toussaint, 1062.5, 287.0),
        (LandscapeId::Commonwealth, 1056.7, 291.1),
        (LandscapeId::Wulin, 1075.2, 332.1),
        (LandscapeId::Unity, 1164.8, 246.8),
    ] {
        rt.click(&format!("film-{}", id.id_str()));
        rt.frame(0.016);
        rt.pointer_move(x, y);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.016);
        assert!(
            rt.presented("scenery-egg-active").is_some(),
            "missed {id:?}"
        );
        if id == LandscapeId::Unity {
            assert!(rt.find("composer-input").is_none());
            for _ in 0..112 {
                rt.frame(0.05);
            }
            assert!(rt.presented("composer-input").is_some());
        }
    }
    assert_eq!(shared.lock().unwrap().commands.len(), before);
}

#[test]
fn scenery_controls_preserve_editing_and_sleep() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell.set_landscape(LandscapeId::Toussaint);
    let mut rt = launch_headless(shell);
    rt.window_focus(true);
    rt.frame(0.016);
    assert!(rt.window_focused());
    let sid = rt.state.active_session_id().to_owned();
    rt.click("composer-input");
    for ch in ["e", "f", "g", " ", "1", "4"] {
        rt.key(KeyEvent::from(Key::Text(ch.into())));
        rt.frame(0.016);
    }
    assert_eq!(rt.state.composer().text.as_str(), "efg 14");
    assert!(rt.find("scenery-egg-active").is_none());
    assert_eq!(rt.state.tokens().landscape, LandscapeId::Toussaint);
    rt.click("landscape-motion");
    rt.frame(0.016);
    rt.pointer_down(1062.5, 287.0);
    rt.pointer_up(1062.5, 287.0);
    rt.frame(0.016);
    assert!(rt.find("scenery-egg-active").is_none());
    rt.click("landscape-egg");
    rt.frame(0.016);
    assert!(rt.find("scenery-egg-active").is_some());
    rt.click("landscape-motion");
    for _ in 0..150 {
        rt.frame(0.05);
    }
    assert!(rt.find("scenery-egg-active").is_some());
    rt.click("landscape-motion");
    for _ in 0..150 {
        rt.frame(0.05);
    }
    assert!(rt.find("scenery-egg-active").is_none());
    for _ in 0..3 {
        rt.click("welcome-catboy-art");
        rt.frame(0.2);
    }
    assert!(rt.find("scenery-egg-active").is_some());
    rt.click("landscape-view");
    rt.frame(0.016);
    assert!(rt.find("composer-input").is_none());
    rt.click("landscape-next");
    rt.frame(0.016);
    assert_eq!(rt.state.tokens().landscape, LandscapeId::Commonwealth);
    rt.click("landscape-return");
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), sid);
    assert_eq!(rt.state.composer().text.as_str(), "efg 14");
    assert!(shared.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn scenery_appearance_restart_only_persists_preferences() {
    let dir = IsoTempDir::new("ui-scenes");
    let state = dir.path().join("ui_state.json");
    let (sup, _) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new_with_ui_state(
        Arc::new(sup),
        Some(state.clone()),
    ));
    rt.window_focus(true);
    rt.frame(0.016);
    assert!(rt.window_focused());
    rt.click("landscape-picker-toggle");
    rt.frame(0.016);
    rt.click("landscape-wulin");
    rt.frame(0.016);
    rt.click("landscape-settings");
    rt.frame(0.016);
    assert!(rt.presented("landscape-drawer").is_some());
    rt.click("drawer-solid");
    rt.frame(0.016);
    assert!(rt.find("composer-card-glass").is_none());
    rt.state.flush_ui_state();
    let (next, _) = LoopbackSupervisor::new(true);
    let mut restarted =
        launch_headless(OmpAppShell::new_with_ui_state(Arc::new(next), Some(state)));
    assert_eq!(restarted.state.tokens().landscape, LandscapeId::Wulin);
    assert!(restarted.state.tokens().dark);
    assert!(restarted.find("landscape-drawer").is_none());
    assert!(restarted.find("composer-card-glass").is_none());
    restarted.click("theme-mode-toggle");
    restarted.frame(0.016);
    assert_eq!(restarted.state.tokens().landscape, LandscapeId::Toussaint);
    restarted.click("theme-mode-toggle");
    restarted.frame(0.016);
    assert_eq!(restarted.state.tokens().landscape, LandscapeId::Wulin);
}

#[test]
fn scenery_approval_interrupts_paris_without_auto_resuming() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    shared.lock().unwrap().upsert_summary(
        sample_summary("sess-a", "root-a", "A", SessionTemperature::Hot, 100),
        SessionActivityState::Idle,
        true,
    );
    let mut shell = OmpAppShell::new(Box::new(sup));
    let gate = shell
        .switch_window_session("main", "root-a", "sess-a", 30)
        .unwrap();
    shell.enter_conversation();
    shell.set_landscape(LandscapeId::Unity);
    let mut rt = launch_headless(shell);
    rt.window_focus(true);
    rt.frame(0.016);
    assert!(rt.window_focused());
    rt.click("landscape-egg");
    rt.frame(0.016);
    assert!(rt.find("composer-input").is_none());
    {
        let mut backend = shared.lock().unwrap();
        backend.active_gates.insert("sess-a".into(), gate);
        backend.submit_approval(
            "sess-a",
            1,
            "req-1",
            "tool-1",
            "bash",
            "运行测试命令",
            None,
            Some("main"),
            rt.state.now_ms(),
        );
    }
    rt.frame(0.016);
    assert!(rt.state.pending_approval().is_some());
    assert!(rt.find("composer-input").is_some());
    rt.click("landscape-egg");
    rt.frame(0.016);
    assert!(rt.find("scenery-egg-active").is_none());
    assert!(shared.lock().unwrap().approval_resolutions.is_empty());
}

#[test]
fn scenery_paris_restores_the_scroll_position() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut state = shared.lock().unwrap();
        state.upsert_summary(
            sample_summary("long", "repo", "历史记录", SessionTemperature::Hot, 100),
            SessionActivityState::Idle,
            true,
        );
        for i in 0..40 {
            state.emit_committed_entry(
                "long",
                omp_protocol::CommittedEntry {
                    session_id: "long".into(),
                    seq: i,
                    entry_id: format!("msg-{i}"),
                    parent_id: None,
                    role: "user".into(),
                    preview_text: format!("历史消息 {i}"),
                    blocks: vec![],
                    created_at_ms: 100 + i as i64,
                },
                Default::default(),
            );
        }
    }
    let mut shell = OmpAppShell::new(Box::new(sup));
    shell
        .switch_window_session("main", "repo", "long", 40)
        .unwrap();
    shell.enter_conversation();
    shell.set_landscape(LandscapeId::Unity);
    let mut rt = launch_headless(shell);
    rt.window_focus(true);
    rt.set_window_origin((480.0, 230.0));
    for _ in 0..10 {
        rt.frame(0.05);
    }
    rt.update(|_, tx| tx.scroll_to_instant("transcript-scroll", 0.0, 355.0));
    for _ in 0..12 {
        rt.frame(0.05);
    }
    let before = rt.scroll_offset_f64("transcript-scroll").unwrap().1;
    assert!(rt.state.is_transcript_far_from_bottom() && before > 0.0);
    // Runtime::click calls settle_and_frame, which pins a stick_bottom viewport before pressing.
    // Feed the pointer directly so the pre-click scroll offset stays under observation.
    let ([x, y, w, h], _) = rt.presented("landscape-egg").unwrap();
    rt.pointer_down(x + w * 0.5, y + h * 0.5);
    rt.pointer_up(x + w * 0.5, y + h * 0.5);
    rt.frame(0.016);
    assert!(rt.find("transcript-scroll").is_none());
    for _ in 0..121 {
        rt.frame(0.05);
    }
    let after = rt.scroll_offset_f64("transcript-scroll").unwrap().1;
    assert!(
        (after - before).abs() < 2.0,
        "scroll changed from {before} to {after}"
    );
    rt.update(|_, tx| tx.scroll_to_instant("transcript-scroll", 0.0, 490.0));
    for _ in 0..12 {
        rt.frame(0.05);
    }
    let next = rt.scroll_offset_f64("transcript-scroll").unwrap().1;
    assert!((next - 490.0).abs() < 2.0, "stale scroll restore {next}");
    rt.pointer_down(x + w * 0.5, y + h * 0.5);
    rt.pointer_up(x + w * 0.5, y + h * 0.5);
    rt.frame(0.016);
    rt.key(KeyEvent::from(Key::Escape));
    for _ in 0..4 {
        rt.frame(0.016);
    }
    rt.update(|_, tx| tx.scroll_to_instant("transcript-scroll", 0.0, 612.0));
    for _ in 0..5 {
        rt.frame(0.05);
    }
    assert!((rt.scroll_offset_f64("transcript-scroll").unwrap().1 - 612.0).abs() < 2.0);
}
