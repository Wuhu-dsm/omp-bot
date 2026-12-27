use super::*;

#[test]
fn m2_editor_and_ime() {
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "第一行🙂 alpha beta");
    ctrl(&mut rt, 'w');
    assert_eq!(rt.state.composer().text, "第一行🙂 alpha ");
    ctrl(&mut rt, 'y');
    assert_eq!(rt.state.composer().text, "第一行🙂 alpha beta");
    ctrl(&mut rt, 'z');
    assert_eq!(rt.state.composer().text, "第一行🙂 alpha ");
    input(&mut rt, Key::Command('z'), Mods::CTRL | Mods::CMD | Mods::SHIFT);
    assert_eq!(rt.state.composer().text, "第一行🙂 alpha beta");
    ctrl(&mut rt, 'j');
    type_text(&mut rt, "测试");
    assert!(rt.state.composer().text.ends_with("\n测试"));
    key(&mut rt, Key::Home);
    assert_eq!(rt.state.composer().focus, "第一行🙂 alpha beta\n".len());
    rt.ime(Ime::Preedit("ceshi".into(), Some((0, 5)), Vec::new()));
    ctrl(&mut rt, 'r');
    key(&mut rt, Key::Enter);
    assert!(rt.find("history-search").is_none());
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    rt.ime(Ime::Preedit(String::new(), None, Vec::new()));
    rt.frame(0.016);
    assert!(!rt.state.composer().is_composing());
    case_eq!(cancel, rt.state.composer().text.as_str(), "第一行🙂 alpha beta\n测试");
    assert_eq!(rt.state.composer().focus, "第一行🙂 alpha beta\n".len());
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    rt.ime(Ime::Preedit("shuru".into(), Some((0, 5)), Vec::new()));
    rt.ime(Ime::Commit("输入".into()));
    rt.frame(0.016);
    case_eq!(commit, rt.state.composer().text.as_str(), "第一行🙂 alpha beta\n输入测试");
    type_text(&mut rt, &"\n第十三行".repeat(13));
    let height = rt.elements().iter().find(|e| e.key.as_deref() == Some("composer-input")).unwrap().rect[3];
    case_eq!(capped, (30.0..=256.0).contains(&height), true);
}

#[test]
fn m2_jump_grapheme_and_kill_ring() {
    let (mut rt, st) = history_window(2);
    rt.click("composer-input");
    type_text(&mut rt, "甲👩🏽‍💻乙甲");
    key(&mut rt, Key::Home);
    ctrl(&mut rt, ']');
    type_text(&mut rt, "甲");
    assert_eq!(rt.state.composer().focus, "甲👩🏽‍💻乙".len());
    input(&mut rt, Key::Command(']'), Mods::CTRL | Mods::ALT);
    type_text(&mut rt, "甲");
    assert_eq!(rt.state.composer().focus, 0);
    key(&mut rt, Key::Right);
    ctrl(&mut rt, 'f');
    assert_eq!(rt.state.composer().focus, "甲👩🏽‍💻".len());
    key(&mut rt, Key::Left);
    ctrl(&mut rt, 'd');
    assert_eq!(rt.state.composer().text, "甲乙甲");
    // Ctrl+K belongs to the global session switcher, even with a focused draft.
    ctrl(&mut rt, 'k');
    assert!(rt.find("session-search").is_some());
    assert_eq!(rt.state.composer().text, "甲乙甲");
    key(&mut rt, Key::Escape);
    input(&mut rt, Key::End, Mods::SHIFT);
    assert_eq!(rt.state.composer().selected(), "乙甲");
    ctrl(&mut rt, 'w');
    assert_eq!(rt.state.composer().text, "甲");
    type_text(&mut rt, " alpha beta");
    ctrl(&mut rt, 'w');
    ctrl(&mut rt, 'w');
    assert_eq!(rt.state.composer().text, "甲 ");
    ctrl(&mut rt, 'y');
    assert_eq!(rt.state.composer().text, "甲 alpha beta");
    input(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.composer().text, "甲 乙甲");
    input(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.composer().text, "甲 alpha beta");
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn m2_history_restores_draft() {
    let mut rt = with_history(6);
    rt.click("composer-input");
    type_text(&mut rt, "草稿 abc");
    key(&mut rt, Key::Up);
    assert_eq!(rt.state.composer().text, "历史消息 00004");
    key(&mut rt, Key::Down);
    assert_eq!(rt.state.composer().text, "草稿 abc");
    input(&mut rt, Key::Left, Mods::SHIFT);
    let before = rt.state.composer().clone();
    ctrl(&mut rt, 'r');
    assert!(rt.find("history-search").is_some());
    type_text(&mut rt, "00002");
    assert!(has_text(&rt, "历史消息 00002"));
    key(&mut rt, Key::Escape);
    let ed = rt.state.composer();
    assert_eq!((&ed.text, ed.anchor, ed.focus), (&before.text, before.anchor, before.focus));
    key(&mut rt, Key::Function(1));
    assert!(rt.find("shortcut-help").is_some());
    key(&mut rt, Key::Escape);
    assert!(rt.find("shortcut-help").is_none());
    type_text(&mut rt, "!");
    assert_eq!(rt.state.composer().text, "草稿 ab!");
}

#[test]
fn m2_completion() {
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "/");
    assert!(rt.find("completion-panel").is_some());
    assert!(rt.find("completion-item-9").is_some());
    rt.click("completion-item-0");
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "/usage");
    assert!(rt.find("usage-panel").is_none());
    key(&mut rt, Key::Enter);
    assert!(rt.find("usage-panel").is_some());
    key(&mut rt, Key::Escape);
    type_text(&mut rt, "前文  后文");
    rt.state.composer_mut().set_caret("前文 ".len());
    type_text(&mut rt, "@");
    for i in 0..7 {
        assert!(rt.find(&format!("completion-active-{i}")).is_some(), "scope {i}");
        key(&mut rt, Key::Tab);
    }
    input(&mut rt, Key::Tab, Mods::SHIFT);
    assert!(rt.find("completion-active-6").is_some());
    key(&mut rt, Key::Tab);
    type_text(&mut rt, "中");
    type_text(&mut rt, "文");
    reply(&mut st.lock().unwrap(), 1, serde_json::json!({"items":[{"label":"旧结果","insert":"WRONG"}]}));
    rt.frame(0.02);
    case_eq!(stale, has_text(&rt, "旧结果"), false);
    reply(
        &mut st.lock().unwrap(),
        0,
        serde_json::json!({"items":[{"label":"中文 路径","insert":"@\"中文 路径\""}]}),
    );
    rt.frame(0.02);
    key(&mut rt, Key::Enter);
    case_eq!(insert, rt.state.composer().text.as_str(), "前文 @\"中文 路径\" 后文");
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    rt.click("composer-model");
    rt.frame(0.02);
    assert!(rt.find("model-picker").is_some());
    key(&mut rt, Key::Escape);
    assert!(rt.find("model-picker").is_none());
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "^");
    reply(
        &mut st.lock().unwrap(),
        0,
        serde_json::json!({"items":[{"label":"local/test","insert":"^local/test","levels":["low","high"],"vision":false}]}),
    );
    rt.frame(0.02);
    input(&mut rt, Key::Right, Mods::SHIFT);
    key(&mut rt, Key::Enter);
    type_text(&mut rt, "试一下");
    key(&mut rt, Key::Enter);
    let s = st.lock().unwrap();
    assert_eq!(s.prompt_calls.len(), 1);
    let call = &s.prompt_calls[0];
    case_eq!(model, call.model_override.as_deref(), Some("local/test"));
    assert_eq!(call.extras.thinking.as_deref(), Some("high"));
    assert_eq!(call.text, "试一下");
}

#[test]
fn m2_prediction() {
    use omp_protocol::{ComposerAction, SupervisorCommand};
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "pleas");
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"id":"a","suffix":"e"}));
    rt.frame(0.02);
    key(&mut rt, Key::Right);
    assert_eq!(rt.state.composer().text, "please");
    type_text(&mut rt, " hel");
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"id":"b","suffix":"p"}));
    rt.frame(0.02);
    key(&mut rt, Key::Escape);
    let s = st.lock().unwrap();
    let results = s
        .commands
        .iter()
        .filter_map(|c| match c {
            SupervisorCommand::Composer(cmd) => match &cmd.action {
                ComposerAction::Feedback { id, accepted } => Some((id.as_str(), *accepted)),
                _ => None,
            },
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(results, vec![("a", true), ("b", false)]);
    assert!(s.prompt_calls.is_empty());
}

#[test]
fn m2_pointer_and_command_safety() {
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "/us");
    let [x, y, w, h] = rt.find_by_role("button", "/usage").unwrap().rect;
    let click = |rt: &mut Runtime<OmpAppShell>| {
        let (x, y) = (x + w * 0.5, y + h * 0.5);
        rt.pointer_move(x, y);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.02);
    };
    click(&mut rt);
    assert_eq!(rt.state.composer().text, "/usage");
    assert!(rt.find("usage-panel").is_none());
    click(&mut rt);
    assert!(rt.find("usage-panel").is_some(), "double click should execute the same command once");
    key(&mut rt, Key::Escape);
    type_text(&mut rt, "/predict");
    key(&mut rt, Key::Tab);
    // R8 uses the value in the caption and the slash form for insertion.
    assert!(rt.elements().iter().any(|e| e.text.as_deref() == Some("predict on")));
    assert!(rt.find_by_role("button", "/predict on").is_ok());
    key(&mut rt, Key::Left);
    assert_eq!(rt.state.composer().text, "/predict");
    key(&mut rt, Key::Tab);
    key(&mut rt, Key::Tab);
    assert_eq!(rt.state.composer().text, "/predict on");
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "/bad");
    reply(
        &mut st.lock().unwrap(),
        0,
        serde_json::json!({"items":[{"label":"bad","insert":"/bad","disabled":true}]}),
    );
    rt.frame(0.);
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer().text, "/bad");
    type_text(&mut rt, " verb");
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"items":[]}));
    rt.frame(0.);
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer().text, "/bad verb");
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn m2_model_filter_and_confirmation() {
    use omp_protocol::{ComposerAction, SupervisorCommand};
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "模型草稿");
    let models = serde_json::json!({"items":[
        {"label":"first/a","provider":"first","vision":true,"insert":"^first/a","roles":["smol"],"cost":0.8,"score":38,"speed":110,"levels":["off","high","persistent"]},
        {"label":"second/b","provider":"second","vision":false,"insert":"^second/b","cost":0.7,"score":42,"speed":96,"levels":["off","high"]},
        {"label":"first/c","provider":"first","vision":true,"insert":"^first/c","roles":["default"],"cost":0.2,"score":39,"speed":145,"levels":["off","high","persistent"]}
    ]});
    input(&mut rt, Key::Command('p'), Mods::ALT);
    assert!(rt.find("model-picker").is_some());
    let list_height = |r: &Runtime<OmpAppShell>| {
        r.elements().iter().find(|e| e.key.as_deref() == Some("completion-list")).unwrap().rect[3]
    };
    assert!(list_height(&rt) >= 30.);
    reply(&mut st.lock().unwrap(), 0, models.clone());
    rt.frame(0.016);
    assert!(list_height(&rt) >= 96.);
    assert!(has_text(&rt, "smol") && rt.find("frontier-0").is_some());
    rt.click("provider-1");
    rt.frame(0.016);
    key(&mut rt, Key::Down);
    input(&mut rt, Key::Right, Mods::SHIFT);
    input(&mut rt, Key::Right, Mods::SHIFT);
    assert!(has_text(&rt, "持续"));
    rt.click("model-confirm");
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "模型草稿");
    let mut guard = st.lock().unwrap();
    let acts = guard
        .commands
        .iter()
        .filter_map(|cmd| match cmd {
            SupervisorCommand::Composer(r) => match &r.action {
                ComposerAction::Model { model, .. } => Some(model.clone()),
                _ => None,
            },
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(acts, ["first/c"]);
    reply(&mut guard, 0, serde_json::json!({"activeModel":"first/c","vision":true}));
    drop(guard);
    rt.frame(0.016);
    rt.click("composer-input");
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "^");
    reply(&mut st.lock().unwrap(), 0, models);
    rt.frame(0.016);
    assert!(rt.find("completion-panel").is_some() && rt.find("frontier-1").is_some());
    rt.set_viewport((640., 620.), 1.);
    rt.frame(0.1);
    rt.settle_all();
    rt.frame(0.2);
    let rect = |key: &str| rt.elements().iter().find(|e| e.key.as_deref() == Some(key)).unwrap().rect;
    let popup = rect("completion-panel");
    let toggle = rect("toggle-frontier");
    assert!(popup[1] + popup[3] <= rect("composer-card")[1] && toggle[1] >= 36., "{popup:?} {toggle:?}");
    rt.click("toggle-frontier");
    rt.settle_all();
    rt.frame(0.1);
    assert!(rt.find("frontier-2").is_some());
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.composer().text, "^");
}

#[test]
fn m2_commands_at_signed_sizes() {
    for (width, height) in [(1440., 880.), (500., 620.)] {
        let (sup, _) = LoopbackSupervisor::new(true);
        for mut rt in [launch_headless(OmpAppShell::new(Box::new(sup))), with_history(8)] {
            rt.set_viewport((width, height), 1.);
            rt.frame(0.016);
            rt.click("composer-input");
            type_text(&mut rt, "/");
            history_frames(&mut rt);
            let rect = |key: &str| rt.presented(key).unwrap_or_else(|| panic!("{key}")).0;
            let panel = rect("completion-panel");
            let card = rect("composer-card");
            let list = rect("completion-list");
            assert!(
                panel[0] >= 0.
                    && panel[0] + panel[2] <= width + 0.1
                    && panel[1] >= 34.
                    && panel[1] + panel[3] <= card[1],
                "{width} {:?} overlap panel {panel:?} card {card:?}",
                rt.state.screen()
            );
            for i in 0..10 {
                let r = rect(&format!("completion-item-{i}"));
                assert!(
                    (r[3] - 32.).abs() < 0.1 && r[1] >= list[1] - 0.1 && r[1] + r[3] <= list[1] + list[3] + 0.1,
                    "width={width} item {i} rect={r:?}, list={list:?}"
                );
            }
        }
    }
}

#[test]
fn m2_model_footer_fits_the_popup() {
    let models = serde_json::json!({"items":[
        {"label":"loopback/loopback-model","provider":"loopback","vision":true,"insert":"^loopback/loopback-model","context":128000,"levels":["off","minimal","low","medium","high","xhigh","max"]}
    ]});
    for size in [(1280., 820.), (1440., 880.), (800., 640.), (640., 620.), (500., 620.), (640., 480.)] {
        let (sup, st) = LoopbackSupervisor::new(true);
        let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
        rt.set_viewport(size, 1.25);
        rt.frame(0.05);
        rt.click("composer-input");
        type_text(&mut rt, "^");
        reply(&mut st.lock().unwrap(), 0, models.clone());
        rt.frame(0.05);
        rt.settle_all();
        rt.frame(0.2);
        let rect = |key: &str| {
            rt.elements()
                .iter()
                .find(|e| e.key.as_deref() == Some(key))
                .unwrap_or_else(|| panic!("missing {key}"))
                .rect
        };
        let popup = rect("completion-panel");
        let confirm = rect("model-confirm");
        let composer = rect("composer-card");
        let details = rect("model-details");
        let list = rect("completion-list");
        assert!(details[1] + details[3] <= confirm[1] + 1., "{size:?}: {details:?} {confirm:?}");
        assert!(popup[1] >= 2. && popup[1] + popup[3] <= composer[1]);
        assert!(confirm[1] + confirm[3] <= popup[1] + popup[3] && confirm[0] + confirm[2] <= popup[0] + popup[2]);
        assert!(list[1] + list[3] <= confirm[1] + 1.);
        if size.0 >= 800. {
            let plot = rect("frontier-plot");
            assert!(plot[1] + plot[3] <= confirm[1] + 1. && plot[0] + plot[2] <= popup[0] + popup[2]);
        }
        check_visible_names(&rt);
        rt.click("model-confirm");
        rt.frame(0.02);
        assert_eq!(rt.state.composer().text, "^loopback/loopback-model ");
    }
}

#[test]
fn m2_clipboard_and_submit_once() {
    let (mut rt, st) = history_window(2);
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    rt.click("composer-input");
    let text = "甲🙂\n第二行尾";
    type_text(&mut rt, text);
    rt.state.composer_mut().set_selection(text.len() - 3, "甲".len());
    ctrl(&mut rt, 'x');
    assert_eq!(clip.text().as_deref().map(String::as_str), Some("🙂\n第二行"));
    assert_eq!(rt.state.composer().text, "甲尾");
    rt.paste(clip.text().unwrap().as_str());
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, text);
    key(&mut rt, Key::Enter);
    key(&mut rt, Key::Enter);
    let s = st.lock().unwrap();
    assert_eq!(s.prompt_calls.len(), 1);
    assert_eq!(s.prompt_calls[0].text, text);
    assert!(rt.state.composer().text.is_empty());
}
