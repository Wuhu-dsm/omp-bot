//! Shared Rune fixtures for the M2 desktop interactions.
use crate::harness::{LoopbackSupervisor, has_text, launch_headless, sample_summary};
use omp_app::OmpAppShell;
use omp_protocol::{CommittedEntry, SessionActivityState, SessionTemperature};
use rune::{Ime, Key, KeyEvent, Mods, Runtime};

mod attachments;
mod delivery;
mod editor;
mod history;
mod r8;
mod viewer;
mod reading;

fn input(rt: &mut Runtime<OmpAppShell>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    rt.frame(0.016);
}

fn ctrl(rt: &mut Runtime<OmpAppShell>, ch: char) {
    input(rt, Key::Command(ch), Mods::CTRL | Mods::CMD);
}

fn key(rt: &mut Runtime<OmpAppShell>, k: Key) {
    rt.key(KeyEvent::from(k));
    rt.frame(0.016);
}

fn type_text(rt: &mut Runtime<OmpAppShell>, s: &str) {
    key(rt, Key::Text(s.into()));
}

fn with_history(n: usize) -> Runtime<OmpAppShell> {
    history_window(n).0
}

fn history_window(
    n: usize,
) -> (Runtime<OmpAppShell>, std::sync::Arc<std::sync::Mutex<crate::harness::MockBackendState>>) {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut st = st.lock().unwrap();
        let mut summary = sample_summary("a", "root", "测试", SessionTemperature::ColdMtp, 1);
        summary.turn_count = n as u32;
        st.upsert_summary(summary, SessionActivityState::Idle, false);
        st.committed.insert(
            "a".into(),
            (0..n)
                .map(|i| CommittedEntry {
                    session_id: "a".into(),
                    entry_id: format!("id-{i}"),
                    parent_id: None,
                    seq: i as _,
                    role: if i % 2 == 0 { "user" } else { "assistant" }.into(),
                    preview_text: format!("历史消息 {i:05}"),
                    blocks: vec![],
                    created_at_ms: i as _,
                })
                .collect(),
        );
    }
    (launch_headless(OmpAppShell::new(Box::new(sup))), st)
}

fn check_visible_names(rt: &Runtime<OmpAppShell>) {
    let mismatches = rt
        .a11y_audit()
        .into_iter()
        .filter(|issue| issue.rule == rune::A11yAuditRule::LabelInNameMismatch)
        .collect::<Vec<_>>();
    assert!(mismatches.is_empty(), "visible labels missing from accessible names: {mismatches:?}");
}

fn reply(st: &mut crate::harness::MockBackendState, index: usize, data: serde_json::Value) {
    use omp_protocol::{ComposerReply, SupervisorCommand, SupervisorNotification};
    let req = st
        .commands
        .iter()
        .rev()
        .filter_map(|cmd| match cmd {
            SupervisorCommand::Composer(req) => Some(req),
            _ => None,
        })
        .nth(index)
        .unwrap();
    st.notify(SupervisorNotification::Composer(ComposerReply {
        session_id: req.target.session_id.clone(),
        request_id: req.target.request_id.clone(),
        data,
    }));
}

fn until(rt: &mut Runtime<OmpAppShell>, condition: impl Fn(&Runtime<OmpAppShell>) -> bool) {
    for _ in 0..200 {
        rt.frame(0.016);
        if condition(rt) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    panic!(
        "未达到预期界面状态，当前文本 {:?}",
        rt.elements().iter().filter_map(|e| e.text.as_deref()).take(25).collect::<Vec<_>>()
    );
}

fn rich_block(i: usize, body: &str) -> omp_protocol::RenderBlock {
    omp_protocol::RenderBlock {
        block_id: format!("rich{i}"),
        entry_id: "rich".into(),
        segment_id: i.to_string(),
        content_epoch: 1,
        category: omp_protocol::RenderBlockCategory::ALL[i],
        title: format!("组件{i}"),
        tool_name: None,
        status: omp_protocol::BlockStatus::Done,
        summary: body.to_string(),
        body_blob_id: None,
    }
}

fn article(cwd: &std::path::Path, blocks: Vec<omp_protocol::RenderBlock>) -> Runtime<OmpAppShell> {
    article_as(cwd, blocks, "assistant")
}

fn article_as(cwd: &std::path::Path, blocks: Vec<omp_protocol::RenderBlock>, role: &str) -> Runtime<OmpAppShell> {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut s = st.lock().unwrap();
        let mut summary = sample_summary("a", "root", "内容", SessionTemperature::ColdMtp, 1);
        summary.cwd = cwd.display().to_string();
        s.upsert_summary(summary, SessionActivityState::Idle, false);
        s.conversation.entry("a".into()).or_default().local_root = Some(cwd.join("local").display().to_string());
        s.emit_committed_entry(
            "a",
            CommittedEntry {
                session_id: "a".into(),
                entry_id: "rich".into(),
                parent_id: None,
                seq: 0,
                role: role.into(),
                preview_text: "富内容".into(),
                blocks,
                created_at_ms: 1,
            },
            Default::default(),
        );
    }
    launch_headless(OmpAppShell::new(Box::new(sup)))
}

fn history_frames(rt: &mut Runtime<OmpAppShell>) {
    // settle_all explicitly re-pins stick_bottom, so let these frames advance normally.
    for _ in 0..25 {
        rt.frame(0.016);
    }
}
