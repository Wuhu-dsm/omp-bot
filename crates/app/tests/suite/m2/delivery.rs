use super::*;

#[test]
fn m2_queue() {
    use omp_protocol::{QueueAction, QueuedPrompt, SupervisorCommand};
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut s = st.lock().unwrap();
        s.upsert_summary(
            sample_summary("a", "root", "队列", SessionTemperature::Hot, 1),
            SessionActivityState::Streaming,
            true,
        );
        s.emit_turn_started("a", "active", "主回复");
        s.conversation.entry("a".into()).or_default().queue = ["one", "two"]
            .iter()
            .map(|id| QueuedPrompt {
                id: id.to_string(),
                text: "同名".into(),
                images: vec![],
                thumbnail: None,
                promoting: false,
            })
            .collect();
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "草稿保留");
    rt.click("queue-toggle");
    rt.frame(0.02);
    assert!(rt.find("queue-edit-0").is_none());
    rt.click("queue-toggle");
    rt.frame(0.02);
    rt.click("composer-input");
    input(&mut rt, Key::Command('v'), Mods::CTRL | Mods::CMD | Mods::SHIFT);
    let reads = rt.take_clipboard_read_requests();
    assert_eq!(reads.len(), 1);
    rt.click("queue-edit-1");
    rt.frame(0.02);
    assert!(rt.complete_clipboard_read(reads[0].id, rune::ClipboardContent::new("不要串入队列")));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "同名");
    rt.paste("password=example");
    rt.frame(0.016);
    assert!(rt.find("secret-name").is_some(), "editing a queue item must retain the protected-paste prompt");
    rt.click("dialog-close");
    rt.frame(0.016);
    type_text(&mut rt, "二");
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer().text, "草稿保留");
    rt.click("queue-withdraw-0");
    rt.frame(0.016);
    rt.click("queue-steer-1");
    rt.frame(0.016);
    let s = st.lock().unwrap();
    let actions = s
        .commands
        .iter()
        .filter_map(|c| match c {
            SupervisorCommand::Queue { action, .. } => Some(action.clone()),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(
        actions,
        vec![
            QueueAction::Edit { id: "two".into(), text: "同名二".into(), append_images: vec![] },
            QueueAction::Withdraw { id: "one".into() },
            QueueAction::Steer { id: "two".into() }
        ]
    );
    assert!(s.prompt_calls.is_empty());
}

#[test]
fn m2_aside() {
    use omp_protocol::{AsideRecord, AsideTurn, ComposerAction, SupervisorCommand};
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut s = st.lock().unwrap();
        s.upsert_summary(
            sample_summary("a", "root", "测试会话", SessionTemperature::Hot, 1),
            SessionActivityState::Idle,
            true,
        );
        s.conversation.entry("a".into()).or_default().aside = ["甲", "乙"]
            .iter()
            .map(|id| AsideRecord {
                id: id.to_string(),
                first: AsideTurn {
                    question: format!("话题{id}"),
                    answer: format!("答复{id}"),
                    status: "complete".into(),
                    ..Default::default()
                },
                ..Default::default()
            })
            .collect();
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.state.composer_mut().insert("主线草稿");
    rt.state.composer_mut().set_selection(9, 3);
    rt.click("aside-overview");
    rt.frame(0.02);
    assert!(rt.find("aside-topics").is_some() && rt.find("aside-drawer").is_none());
    let [x, y, w, _] = rt.elements().into_iter().find(|v| v.key.as_deref() == Some("aside-topics")).unwrap().rect;
    assert!(
        (x + w - 1268.).abs() < 2. && (y - 46.).abs() < 2. && (w - 320.).abs() < 2.,
        "overview: {x}, {y}, {w}"
    );
    rt.click("aside-topic-0");
    rt.frame(0.02);
    assert!(rt.find("aside-topics").is_none() && rt.find("aside-drawer").is_some());
    rt.ime(Ime::Preedit("zhizaijia".into(), Some((0, 9)), Vec::new()));
    ctrl(&mut rt, 'r');
    assert!(rt.find("history-search").is_none(), "side IME leaked a main shortcut");
    rt.ime(Ime::Commit("只在甲".into()));
    rt.frame(0.02);
    rt.paste("一\n".repeat(100));
    rt.frame(0.02);
    assert!(rt.find("aside-attachment-preview-0").is_some());
    input(&mut rt, Key::Command('v'), Mods::CTRL | Mods::CMD | Mods::SHIFT);
    let reads = rt.take_clipboard_read_requests();
    assert_eq!(reads.len(), 1);
    rt.click("aside-history");
    rt.frame(0.02);
    rt.click("aside-topic-1");
    rt.frame(0.02);
    assert!(has_text(&rt, "答复乙"));
    assert!(rt.find("aside-attachment-preview-0").is_none());
    assert!(rt.complete_clipboard_read(reads[0].id, rune::ClipboardContent::new("过期侧问粘贴")));
    rt.frame(0.016);
    assert!(!has_text(&rt, "过期侧问粘贴"));
    type_text(&mut rt, "只在乙");
    rt.click("topic-tab-0");
    rt.frame(0.02);
    assert!(has_text(&rt, "答复甲") && rt.find("aside-attachment-preview-0").is_some());
    rt.click("aside-note");
    rt.frame(0.02);
    type_text(&mut rt, "私有便笺");
    input(&mut rt, Key::Enter, Mods::CTRL | Mods::CMD);
    assert!(rt.find("aside-note-input").is_none());
    rt.click("aside-inject");
    rt.frame(0.02);
    key(&mut rt, Key::Escape);
    assert!(rt.find("aside-inject-dialog").is_none() && rt.find("aside-drawer").is_some());
    rt.click("aside-close");
    rt.frame(0.02);
    assert_eq!(rt.state.composer().text, "主线草稿");
    assert_eq!((rt.state.composer().anchor, rt.state.composer().focus), (9, 3));
    rt.click("aside-overview");
    rt.frame(0.02);
    rt.click("aside-topic-0");
    rt.frame(0.02);
    rt.click("aside-send");
    rt.frame(0.02);
    let s = st.lock().unwrap();
    let mut note = false;
    let mut follow = false;
    for cmd in &s.commands {
        if let SupervisorCommand::Composer(req) = cmd {
            match &req.action {
                ComposerAction::AsideAsk { question, topic } => {
                    assert_eq!(topic.as_deref(), Some("甲"));
                    assert_eq!(question, &format!("只在甲{}", "一\n".repeat(100)));
                    follow = true;
                }
                ComposerAction::AsideNote { topic, value } => {
                    assert_eq!(topic, "甲");
                    assert_eq!(value.0, "私有便笺");
                    note = true;
                }
                ComposerAction::AsideInject { .. } => {
                    panic!("cancelled dialog injected the answer")
                }
                _ => {}
            }
        }
    }
    assert!(note && follow && s.prompt_calls.is_empty());
}

#[test]
fn m2_aside_steering_excludes_commands_and_preserves_pending_drafts() {
    use omp_protocol::{ComposerAction, SupervisorCommand};
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut s = st.lock().unwrap();
        s.upsert_summary(
            sample_summary("a", "root", "生成中的对话", SessionTemperature::Hot, 1),
            SessionActivityState::Streaming,
            true,
        );
        s.conversation.entry("a".into()).or_default().aside_steering = true;
        s.emit_turn_started("a", "active", "主回复");
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("aside-overview");
    rt.frame(0.016);
    assert!(rt.find("aside-main").is_some() && rt.find("aside-steering").is_none());
    key(&mut rt, Key::Escape);
    rt.click("composer-input");
    type_text(&mut rt, "/btw");
    assert!(has_text(&rt, "按 Enter 打开侧问历史"));
    key(&mut rt, Key::Enter);
    assert!(rt.find("aside-topics").is_some());
    key(&mut rt, Key::Escape);
    rt.click("composer-input");
    type_text(&mut rt, "/usage");
    key(&mut rt, Key::Enter);
    assert!(rt.find("usage-panel").is_some(), "an instant command must not be sent as a side question");
    key(&mut rt, Key::Escape);
    rt.click("composer-input");
    type_text(&mut rt, "普通问题");
    rt.paste("一\n".repeat(100));
    rt.frame(0.016);
    key(&mut rt, Key::Enter);
    assert!(rt.find("aside-drawer").is_some());
    rt.click("aside-close");
    rt.frame(0.016);
    rt.click("composer-input");
    type_text(&mut rt, "第二份草稿");
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer().text, "第二份草稿");
    let guard = st.lock().unwrap();
    let questions = guard
        .commands
        .iter()
        .filter_map(|c| match c {
            SupervisorCommand::Composer(req) => match &req.action {
                ComposerAction::AsideAsk { question, .. } => Some(question.trim_end()),
                _ => None,
            },
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(questions, [format!("普通问题{}", "一\n".repeat(100)).trim_end()]);
}

#[test]
fn m2_aside_keeps_followup_editor_when_topic_arrives() {
    let (mut rt, st) = history_window(2);
    rt.click("composer-input");
    type_text(&mut rt, "? 观测复核");
    key(&mut rt, Key::Enter);
    assert!(rt.find("aside-input").is_some());
    rt.click("aside-input");
    rt.paste("暂存内容\n".repeat(100));
    rt.frame(0.016);
    rt.click("aside-attachment-preview-0");
    rt.frame(0.016);
    assert!(rt.find("capsule-edit").is_some());
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"topic":"assigned"}));
    rt.frame(0.016);
    assert!(rt.find("capsule-edit").is_some(), "an in-flight reply must not close the followup editor");
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "继续复核");
    rt.click("capsule-expand");
    rt.frame(0.016);
    type_text(&mut rt, "三楼");
    assert!(has_text(&rt, "继续复核三楼"));
    assert!(rt.state.composer().text.is_empty());
    assert!(rt.find("aside-attachment-preview-0").is_none());
}

#[test]
fn m2_manual_retry_inputs() {
    use omp_protocol::{QueueAction, QueuedPrompt, SupervisorCommand, SupervisorNotification};
    for how in ["F5", "Alt+R", "click"] {
        let (mut rt, st) = history_window(2);
        {
            let mut s = st.lock().unwrap();
            let c = s.conversation.entry("a".into()).or_default();
            c.queue.push(QueuedPrompt {
                id: "pending".into(),
                text: "待发下一条".into(),
                images: vec![],
                thumbnail: None,
                promoting: false,
            });
            c.can_retry = true;
            s.notify(SupervisorNotification::SessionViewChanged { session_id: "a".into() });
        }
        rt.frame(0.016);
        rt.click("composer-input");
        type_text(&mut rt, "不应发送的草稿");
        assert!(rt.find("retry-turn").is_some());
        match how {
            "click" => {
                rt.click("retry-turn");
                rt.frame(0.016);
            }
            "Alt+R" => input(&mut rt, Key::Command('r'), Mods::ALT),
            _ => key(&mut rt, Key::Function(5)),
        }
        assert!(rt.find("retry-turn").is_none(), "{how}");
        key(&mut rt, Key::Function(5));
        assert_eq!(rt.state.composer().text, "不应发送的草稿");
        assert!(has_text(&rt, "待发下一条"));
        let s = st.lock().unwrap();
        let retries=s.commands.iter().filter(|cmd| matches!(cmd,SupervisorCommand::Queue{session_id,action:QueueAction::Retry{request_id}} if session_id=="a"&&!request_id.is_empty())).count();
        assert_eq!(retries, 1, "{how}");
        assert!(s.prompt_calls.is_empty());
    }
}
