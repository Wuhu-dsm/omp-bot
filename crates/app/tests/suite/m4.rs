use crate::harness::{LoopbackSupervisor, launch_headless, sample_item, sample_summary};
use omp_app::OmpAppShell;
use omp_protocol::SessionTemperature;
use rune::{Key, KeyEvent};

#[test]
fn m4_takeover_stays_on_original_session() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    {
        let mut st = shared.lock().unwrap();
        for id in ["one", "two"] {
            st.sessions.push(sample_item(sample_summary(
                id,
                "repo",
                id,
                SessionTemperature::ColdMtp,
                1,
            )));
            st.external_read_only.insert(id.into(), true);
        }
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    assert!(rt.find("composer-takeover").is_some());
    rt.click("composer-takeover");
    rt.frame(0.);
    assert!(rt.find("confirm-takeover").is_some());
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.);
    assert!(rt.find("confirm-takeover").is_none());
    rt.click("composer-takeover");
    rt.frame(0.);
    assert!(rt.find("confirm-takeover").is_some());
    rt.state.select_sidebar_session("repo", "two");
    assert_eq!(rt.state.active_session_id(), "two");
    // Programmatic switches run outside the Rune event loop. Request a fresh render.
    rt.invalidate();
    rt.frame(0.);
    assert!(rt.find("confirm-takeover").is_none());
    shared.lock().unwrap().emit_disconnected("two", "offline");
    rt.frame(0.);
    assert!(rt.find("composer-takeover").is_none());
    assert!(shared.lock().unwrap().commands.is_empty());
}

#[test]
fn m4_draft_receipt_is_window_local() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    shared.lock().unwrap().defer_admission = true;
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    let long = "保留正文\n".repeat(100);
    rt.paste(&long);
    rt.frame(0.02);
    assert_eq!(rt.state.composer().pills().count(), 1);
    rt.state.submit_active_prompt();
    let sent = shared.lock().unwrap().prompt_calls[0].clone();
    rt.state.composer_mut().insert("新输入");
    let blocked = |id: &str| {
        shared
            .lock()
            .unwrap()
            .notify(omp_protocol::SupervisorNotification::PromptAdmission {
                session_id: sent.session_id.clone(),
                request_id: id.into(),
                blocked: true,
            });
    };
    blocked("other-window");
    rt.frame(0.);
    assert_eq!(rt.state.composer().text, "新输入");
    blocked(&sent.request_id);
    rt.frame(0.);
    assert_eq!(rt.state.composer().text, "#1\n新输入");
    assert_eq!(rt.state.composer().pills().count(), 1);
    rt.state.submit_active_prompt();
    assert_eq!(
        shared.lock().unwrap().prompt_calls[1].text,
        format!("{long}\n新输入")
    );
}
