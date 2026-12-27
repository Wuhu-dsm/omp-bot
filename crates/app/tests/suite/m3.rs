use crate::harness::{LoopbackSupervisor, launch_headless};
use omp_app::OmpAppShell;
use omp_protocol::{ApprovalScope, SupervisorNotification};
use omp_supervisor::SessionPendingApproval;
use rune::{Key, KeyEvent, Mods};

fn request(inc: u64, tool: &str, grant: bool) -> SessionPendingApproval {
    SessionPendingApproval {
        session_id: "work".into(),
        worker_incarnation: inc,
        request_id: "same-id".into(),
        tool_call_id: tool.into(),
        tool_name: "bash".into(),
        compact_summary: "审批测试".into(),
        shell_command: Some("echo ok".into()),
        allows_session_grant: grant,
        requested_at_ms: 1,
        window_shown_at_ms: Default::default(),
    }
}

#[test]
fn m3_approval_identity_and_keys() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(5.);
    rt.state
        .switch_window_session("left", "root", "work", 10)
        .unwrap();
    rt.state.enter_conversation();
    rt.state.composer_mut().insert("先留作草稿");
    let replace = |req, read_only| {
        let mut st = shared.lock().unwrap();
        st.approvals.clear();
        st.approvals.entry("work".into()).or_default().insert(req);
        st.external_read_only.insert("work".into(), read_only);
        st.notify(SupervisorNotification::SessionViewChanged {
            session_id: "work".into(),
        });
    };
    replace(request(1, "old", false), false);
    rt.frame(0.);
    rt.frame(0.6);
    assert!(rt.find("approval-more").is_none());
    replace(request(2, "new", false), false);
    rt.frame(0.);
    rt.state.resolve_active_approval(true);
    assert!(shared.lock().unwrap().approval_resolutions.is_empty());
    rt.click("composer-input");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.);
    assert_eq!(rt.state.composer().text, "先留作草稿");
    assert!(shared.lock().unwrap().prompt_calls.is_empty(), "Enter");
    let allow = || KeyEvent {
        key: Key::Enter,
        mods: Mods::CTRL,
    };
    rt.key(allow());
    rt.frame(0.);
    assert!(shared.lock().unwrap().approval_resolutions.is_empty());
    rt.frame(0.501);
    rt.key(allow());
    rt.frame(0.);
    assert!(shared.lock().unwrap().prompt_calls.is_empty(), "Ctrl+Enter");
    let answer = shared.lock().unwrap().approval_resolutions[0].clone();
    assert_eq!(
        (
            answer.worker_incarnation,
            answer.tool_call_id.as_str(),
            answer.scope
        ),
        (2, "new", ApprovalScope::AllowOnce)
    );
    replace(request(2, "locked", false), true);
    rt.frame(0.);
    rt.frame(0.6);
    rt.state.resolve_active_approval(true);
    rt.state.resolve_active_approval(false);
    assert_eq!(shared.lock().unwrap().approval_resolutions.len(), 1);
    replace(request(2, "locked", false), false);
    rt.frame(0.);
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.);
    let st = shared.lock().unwrap();
    assert_eq!(st.approval_resolutions[1].scope, ApprovalScope::Deny);
    assert!(
        st.abort_calls.is_empty(),
        "unexpected abort: {:?}",
        st.abort_calls
    );
    assert!(
        st.prompt_calls.is_empty(),
        "unexpected send: {:?}",
        st.prompt_calls
    );
    assert_eq!(rt.state.composer().text, "先留作草稿");
}

#[test]
fn m3_scope_and_guard() {
    let (sup, shared) = LoopbackSupervisor::new(true);
    shared
        .lock()
        .unwrap()
        .approvals
        .entry("work".into())
        .or_default()
        .insert(request(1, "tc", true));
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.frame(5.);
    rt.state
        .switch_window_session("left", "root", "work", 10)
        .unwrap();
    rt.state.enter_conversation();
    rt.frame(0.);
    assert!(rt.find("approval-allow-session").is_none());
    assert!(rt.find("approval-more").is_some());
    rt.click("approval-more");
    rt.frame(0.);
    assert!(rt.find("approval-allow-session").is_some());
    rt.click("approval-allow-session");
    assert!(shared.lock().unwrap().approval_resolutions.is_empty());
    rt.state
        .switch_window_session("right", "root", "work", 10)
        .unwrap();
    rt.frame(0.);
    assert!(rt.find("approval-allow-session").is_none());
    rt.click("approval-more");
    rt.frame(0.501);
    rt.click("approval-allow-session");
    let st = shared.lock().unwrap();
    assert_eq!(st.approval_resolutions.len(), 1);
    let decision = &st.approval_resolutions[0];
    assert_eq!(decision.gate.window_id, "right");
    assert_eq!(decision.scope, ApprovalScope::AllowSession);
}
