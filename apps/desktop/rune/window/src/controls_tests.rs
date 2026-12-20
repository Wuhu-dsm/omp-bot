//! 实际测量 Rune 命中和选区。测试只使用内部 Runtime 与内存剪贴板。
use super::*;
use rune::{Key, KeyEvent, Mods, PhysicalInput, col};

fn runtime() -> Runtime<State> {
    let env = Env {
        system_dark: false,
        scale: 1.0,
    };
    let state = State {
        sample: serde_json::json!({
            "question":"请保留草稿。","answer":"已保留。","request":"将摘要写入文件。",
            "file":"memory.txt","actions":{"approve":"allow-1","deny":"deny-1"}
        }),
        ..State::default()
    };
    let mut rt = Runtime::new(state, view, (960., 760.), env);
    rt.frame(0.0);
    rt
}

fn point(rt: &mut Runtime<State>, key: &'static str, x: f32, y: f32, mods: Mods) {
    rt.update(|_, tx| tx.scroll_center_in_instant("stream", key));
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    let [left, top, _, height] = rt.presented(key).unwrap().0;
    assert!(y < height, "测点 {y} 超过气泡高度 {height}");
    rt.physical_input(PhysicalInput::Modifiers(mods));
    rt.pointer_move(left + x, top + y);
    rt.pointer_down(left + x, top + y);
    rt.pointer_up(left + x, top + y);
    rt.physical_input(PhysicalInput::Modifiers(Mods::NONE));
    rt.frame(0.0);
}

fn selected(
    rt: &mut Runtime<State>,
    from: (&'static str, f32, f32),
    to: (&'static str, f32, f32),
) -> String {
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    point(rt, from.0, from.1, from.2, Mods::NONE);
    point(rt, to.0, to.1, to.2, Mods::SHIFT);
    assert!(rt.presented(from.0).is_none());
    rt.key(KeyEvent {
        key: Key::Command('c'),
        mods: Mods::CMD,
    });
    rt.frame(0.);
    clipboard.text().expect("没有选区").to_string()
}

#[test]
#[ignore = "需通过 OMP_W2 指定冻结的 W2.jsonl"]
fn partial() {
    let mut rt = runtime();
    let path = std::env::var_os("OMP_W2").unwrap();
    let page = Page::read(&PathBuf::from(path), |_| {}).unwrap();
    let source = page.selected(4899..=5099).unwrap();
    let drawn = page.rows[4899..=5100]
        .iter()
        .map(|r| r.text.replace("**", ""))
        .collect::<Vec<_>>()
        .join("\n\n");
    rt.update(|s, _| s.page = Some(Rc::new(RefCell::new(page))));
    rt.frame(0.);
    let from = ("m4900", 32., 61.);
    let to = ("m5101", 70., 88.);
    let txt = selected(&mut rt, from, to);
    let start = drawn.find("- 第 1 行").unwrap();
    let end = drawn.find("消息 05101").unwrap();
    let end = end + drawn[end..].find("- 第 2 行").unwrap() + "- 第 2 行".len();
    let expected = &drawn[start..end];
    println!("列表行内复制 {} 字节，期望 {}", txt.len(), expected.len());
    assert!(
        txt.starts_with("- 第 1 行。中英文 mixed code。"),
        "错误前缀 {:?}",
        txt.chars().take(32).collect::<String>()
    );
    assert!(
        txt.ends_with("- 第 2 行"),
        "错误后缀 {:?}",
        txt.chars().rev().take(32).collect::<String>()
    );
    assert!(txt == expected, "中间内容不一致");
    let backward = selected(&mut rt, to, from);
    assert!(backward == expected);
    let txt = selected(&mut rt, ("m4900", 1., 19.), ("m5101", 1., 19.));
    assert!(txt == source);
}

#[test]
#[ignore = "需通过 OMP_W2 指定冻结的 W2.jsonl"]
fn tail_update() {
    use std::io::BufRead;
    let mut rt = runtime();
    let mut lines =
        std::io::BufReader::new(std::fs::File::open(std::env::var_os("OMP_W2").unwrap()).unwrap())
            .lines()
            .enumerate();
    let page = Rc::new(RefCell::new(Page::default()));
    for _ in 0..101 {
        assert!(page.borrow_mut().advance(&mut lines).unwrap());
    }
    rt.update(|s, _| s.page = Some(page.clone()));
    for _ in 0..10 {
        rt.frame(0.);
    }
    conversation::KEY_READS.set(0);
    assert!(page.borrow_mut().advance(&mut lines).unwrap());
    rt.update(|s, _| s.page = Some(page.clone()));
    rt.frame(1. / 30.);
    let reads = conversation::KEY_READS.get();
    eprintln!("一次尾段追加读取键 {reads} 次");
    assert!(reads < 500, "扫描了未发生变化的万条消息键");
}

fn key(rt: &mut Runtime<State>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    for _ in 0..3 {
        rt.frame(1. / 60.);
    }
}

fn repeat(rt: &mut Runtime<State>, code: rune::PhysicalKeyCode, key: Key) {
    repeat_with(rt, code, key, Mods::NONE);
}
fn repeat_with(rt: &mut Runtime<State>, code: rune::PhysicalKeyCode, key: Key, mods: Mods) {
    rt.physical_key_input(
        PhysicalInput::Key {
            key: code,
            mods,
            pressed: true,
            repeat: true,
            text: None,
            consumed_mods: Mods::NONE,
        },
        KeyEvent { key, mods },
        None,
    );
    rt.frame(1. / 60.);
}

fn paste(rt: &mut Runtime<State>, text: &str) {
    rt.paste(text.to_string());
    rt.frame(0.);
}

#[test]
fn editor() {
    let mut rt = runtime();
    click(&mut rt, "editor");
    paste(&mut rt, "首行");
    rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.);
    key(&mut rt, Key::Enter, Mods::NONE);
    assert!(rt.state.intent.is_none(), "合成确认误发");
    rt.ime(rune::Ime::Commit("你好".into()));
    key(&mut rt, Key::Enter, Mods::SHIFT);
    paste(&mut rt, "第二行");
    assert_eq!(rt.state.draft.text, "首行你好\n第二行");
    repeat(&mut rt, rune::PhysicalKeyCode::Enter, Key::Enter);
    assert!(rt.state.intent.is_none(), "长按回车误发");
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Send("首行你好\n第二行".into()))
    );
    paste(&mut rt, "其他内容");
    click(&mut rt, "send");
    assert_eq!(
        rt.state.intent,
        Some(Intent::Send("首行你好\n第二行".into()))
    );
}

#[test]
fn ctrl_enter() {
    let mut rt = runtime();
    rt.update(|s, _| s.draft.set_return_inserts_newline(true));
    click(&mut rt, "editor");
    paste(&mut rt, "第一行");
    key(&mut rt, Key::Enter, Mods::NONE);
    paste(&mut rt, "尾行");
    assert_eq!(rt.state.draft.text, "第一行\n尾行");
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Enter, Mods::CTRL | Mods::CMD);
    assert_eq!(rt.state.intent, Some(Intent::Send("第一行\n尾行".into())));
}

#[test]
fn can_stop_only_from_the_authorized_composer() {
    let mut rt = runtime();
    rt.update(|s, _| s.sample["actions"]["stop"] = "cancel17".into());
    click(&mut rt, "editor");
    paste(&mut rt, "未发草稿");
    key(&mut rt, Key::Escape, Mods::NONE);
    assert!(rt.state.intent.is_none(), "此编辑框不处理 Esc");
    click(&mut rt, "editor");
    key(&mut rt, Key::Enter, Mods::NONE);
    assert!(rt.state.intent.is_none(), "停止状态下提交了消息");
    rt.update(|s, _| s.controls.local_escape = true);
    repeat(&mut rt, rune::PhysicalKeyCode::Escape, Key::Escape);
    assert!(rt.state.intent.is_none(), "重复 Esc 被接收");
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action("interrupt", "cancel17".into()))
    );
    assert_eq!(rt.state.draft.text, "未发草稿");
}

#[test]
fn stop_click_keeps_editor_for_next_send() {
    let mut rt = runtime();
    rt.update(|s, _| s.sample["actions"]["stop"] = "cancel17".into());
    click(&mut rt, "editor");
    paste(&mut rt, "继续");
    click(&mut rt, "send");
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action("interrupt", "cancel17".into()))
    );
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    rt.update(|s, _| {
        s.intent = None;
        s.sample["actions"]["stop"] = serde_json::Value::Null;
    });
    rt.frame(0.);
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.state.intent, Some(Intent::Send("继续".into())));
}

#[test]
fn preedit_blocks_stop_click() {
    for stop in [false, true] {
        for split_frames in [false, true] {
            let mut rt = runtime();
            if stop {
                rt.update(|s, _| s.sample["actions"]["stop"] = "cancel17".into());
            }
            click(&mut rt, "editor");
            rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
            rt.frame(0.);
            assert!(rt.state.draft.is_composing());
            let (x, y) = rt.find("send").unwrap();
            rt.pointer_down(x, y);
            if split_frames {
                rt.frame(1. / 60.);
            }
            rt.pointer_up(x, y);
            rt.frame(1. / 60.);
            assert!(rt.state.intent.is_none());
            // 按下鼠标时 Rune 的 FinishIme 将预编辑内容提交到文本框。
            assert_eq!(rt.state.draft.text, "ni");
            assert_eq!(rt.presented_focus_key(), Some("editor"));
        }
    }
}

fn prompt() -> Runtime<State> {
    let mut rt = runtime();
    rt.update(|s, _| s.show_approval = true);
    for _ in 0..4 {
        rt.frame(1. / 60.);
    }
    rt
}

#[test]
fn approval() {
    let mut rt = prompt();
    assert_eq!(rt.presented_focus_key(), Some("approval"));
    repeat(
        &mut rt,
        rune::PhysicalKeyCode::Digit2,
        Key::Text("2".into()),
    );
    assert!(rt.state.choice.selected.is_none());
    key(&mut rt, Key::Text("2".into()), Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("deny"));
    assert_eq!(rt.state.choice.selected, Some(1));
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Up, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("approve"));
    assert_eq!(rt.state.choice.selected, Some(1));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.state.choice.selected, Some(0));
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("fold"));
    assert!(rt.state.choice.folded);
    key(&mut rt, Key::Enter, Mods::NONE);
    assert!(!rt.state.choice.folded);
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Text("2".into()), Mods::NONE);
    repeat(&mut rt, rune::PhysicalKeyCode::Enter, Key::Enter);
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action(
            "deny",
            rt.state.sample["actions"]["deny"].as_str().unwrap().into()
        ))
    );
}

#[test]
fn missing_option_is_not_synthesized() {
    let mut rt = prompt();
    rt.update(|s, _| s.sample["actions"]["approve"] = serde_json::Value::Null);
    for _ in 0..3 {
        rt.frame(0.);
    }
    assert!(rt.find("approve").is_none());
    click(&mut rt, "deny");
    assert_eq!(rt.state.choice.selected, Some(0));
    rt.update(|s, _| s.sample["actions"]["deny"] = "new-denial".into());
    for _ in 0..3 {
        rt.frame(0.);
    }
    click(&mut rt, "submit");
    assert!(rt.state.intent.is_none(), "旧选择误交到新请求");
    click(&mut rt, "deny");
    click(&mut rt, "submit");
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action("deny", "new-denial".into()))
    );
}

#[test]
#[ignore = "需通过 OMP_W2 指定冻结的 W2.jsonl"]
fn stream_navigation() {
    let mut rt = runtime();
    let mut page = Page::default();
    let mut file =
        std::io::BufReader::new(std::fs::File::open(std::env::var_os("OMP_W2").unwrap()).unwrap());
    let mut frames = std::io::BufRead::lines(&mut file).enumerate();
    for _ in 0..101 {
        assert!(page.advance(&mut frames).unwrap());
    }
    rt.update(|s, tx| {
        s.page = Some(Rc::new(RefCell::new(page)));
        tx.focus("stream", true);
    });
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    assert!(rt.presented("m10000").is_some());
    assert_eq!(rt.presented_focus_key(), Some("stream"));
    key(&mut rt, Key::Home, Mods::CTRL | Mods::CMD);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    assert!(rt.state.far && rt.presented("m1").is_some() && rt.presented("m10000").is_none());
    key(&mut rt, Key::End, Mods::CTRL | Mods::CMD);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    assert!(!rt.state.far && rt.presented("m10000").is_some() && rt.presented("m1").is_none());
    click(&mut rt, "editor");
    paste(&mut rt, "草稿");
    key(&mut rt, Key::Home, Mods::CTRL | Mods::CMD);
    assert!(rt.presented("m10000").is_some() && rt.presented("m1").is_none());
    assert_eq!(rt.presented_focus_key(), Some("editor"));
}

fn long_message() -> Runtime<State> {
    let mut rt = runtime();
    rt.update(|s, _| {
        s.sample["question"] = (1..=10)
            .map(|i| format!("这是第 {i} 行用户提问，点击展开后检查原始正文。"))
            .collect::<Vec<_>>()
            .join("\n")
            .into()
    });
    for _ in 0..90 {
        rt.frame(1. / 60.);
    }
    rt
}

fn bubble_height(rt: &Runtime<State>) -> f32 {
    rt.presented("question").unwrap().0[3]
}

#[test]
fn long_bubble() {
    let mut rt = long_message();
    let height = bubble_height(&rt);
    println!("折叠高度 {height}");
    assert!(
        (height - (6.5 * 15. * 1.58 + 24.)).abs() < 2.,
        "折叠高度不符合原型 {height}"
    );
    click(&mut rt, "question");
    for _ in 0..90 {
        rt.frame(1. / 60.);
    }
    println!("展开高度 {}", bubble_height(&rt));
    assert!(bubble_height(&rt) > height + 60.);
    key(&mut rt, Key::Escape, Mods::NONE);
    for _ in 0..90 {
        rt.frame(1. / 60.);
    }
    assert_eq!(bubble_height(&rt), height);
    rt.update(|_, tx| tx.focus("question", true));
    rt.frame(0.);
    key(&mut rt, Key::Enter, Mods::NONE);
    for _ in 0..90 {
        rt.frame(1. / 60.);
    }
    assert!(bubble_height(&rt) > height + 60.);
    click(&mut rt, "editor");
    for _ in 0..90 {
        rt.frame(1. / 60.);
    }
    assert_eq!(bubble_height(&rt), height);
    let [x, y, _, _] = rt.presented("question").unwrap().0;
    rt.pointer_move(x + 24., y + 24.);
    rt.pointer_down(x + 24., y + 24.);
    rt.pointer_move(x + 124., y + 24.);
    rt.pointer_up(x + 124., y + 24.);
    for _ in 0..3 {
        rt.frame(1. / 60.);
    }
    assert_eq!(bubble_height(&rt), height, "拖选意外展开");
}

#[test]
fn read_only_and_no_hidden_draft() {
    let mut rt = runtime();
    rt.update(|s, _| s.read_only = true);
    rt.frame(0.);
    assert!(rt.find("editor").is_none() && rt.find("send").is_none());
    rt.update(|s, _| s.show_approval = true);
    for _ in 0..4 {
        rt.frame(1. / 60.);
    }
    click(&mut rt, "approve");
    click(&mut rt, "submit");
    assert!(rt.state.choice.selected.is_none() && rt.state.intent.is_none());
}

fn dock_surface(width: f32, height: f32, dark: bool, reduced: bool) -> Runtime<State> {
    let mut state = State::default();
    state.ui.width = width;
    state.ui.height = height;
    state.ui.model = "本机模型".into();
    state.ui.dark = dark;
    state.ui.reduced = reduced;
    let env = Env {
        system_dark: dark,
        scale: 1.,
    };
    let mut rt = Runtime::new(
        state,
        |s, cx| {
            cx.press_cursor(rune::Cursor::Pointer);
            cx.disabled_cursor(rune::Cursor::NotAllowed);
            col()
                .w_full()
                .h_full()
                .center()
                .child(col().w(s.column_width()).child(dock::composer(s)))
        },
        (width, height),
        env,
    );
    rt.set_system_reduced_motion(reduced);
    rt.frame(0.);
    rt
}

#[test]
fn composer_geometry() {
    for (width, height, dark) in [
        (1280., 820., true),
        (840., 640., false),
        (400., 500., false),
    ] {
        let mut rt = dock_surface(width, height, dark, false);
        let [x, y, w, h] = rt.presented("composer").unwrap().0;
        let editor = rt.presented("editor").unwrap().0;
        let button = rt.presented("send").unwrap().0;
        let inset = if w <= 400. { 7. } else { 10. };
        println!("composer {width}x{height} {dark} {w}x{h} editor {editor:?} send {button:?}");
        let short = height <= 510.;
        assert_eq!(h, if short { 74. } else { 90. });
        assert_eq!(button[2..], [32., 32.]);
        assert_eq!(button[0] + 32. + inset, x + w);
        assert_eq!(button[1] + 32. + if short { 7. } else { 10. }, y + h);
        let field = rt
            .elements()
            .into_iter()
            .find(|item| item.key.as_deref() == Some("editor"))
            .unwrap();
        assert_eq!(editor[0], x + inset);
        assert_eq!(editor[2], w - inset * 2.);
        assert_eq!(editor[0] + field.inset[0], x + inset + 7.);
        assert_eq!(editor[1], y + if short { 9. } else { 13. });
        click(&mut rt, "editor");
        paste(&mut rt, &"测试\n".repeat(18));
        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        let expanded = rt.presented("composer").unwrap().0[3];
        let height_limit = if short {
            44.
        } else if height <= 660. {
            72.
        } else {
            168.
        };
        assert_eq!(expanded, h + height_limit - if short { 24. } else { 29. });
    }
}

#[test]
fn composer_interaction_frames() {
    use rune::Cursor;
    for reduced in [false, true] {
        let mut rt = dock_surface(1280., 820., true, reduced);
        let (x, y) = rt.find("editor").unwrap();
        rt.pointer_move(x, y);
        rt.frame(0.);
        assert_eq!(rt.cursor(), Cursor::Text);
        let (x, y) = rt.find("send").unwrap();
        rt.pointer_move(x, y);
        rt.frame(0.);
        assert_ne!(rt.cursor(), Cursor::Pointer);
        click(&mut rt, "send");
        assert!(rt.state.intent.is_none());
        let model = |rt: &Runtime<State>| {
            rt.elements()
                .into_iter()
                .find(|e| e.key.as_deref() == Some("modelTrigger"))
                .unwrap()
        };
        let (x, y) = rt.find("modelTrigger").unwrap();
        rt.pointer_move(x, y);
        rt.frame(0.);
        assert_eq!(rt.cursor(), Cursor::Pointer);
        rt.frame(0.07);
        let halfway = model(&rt).hover;
        rt.frame(0.08);
        let end = model(&rt).hover;
        println!("modelTrigger reduced={reduced} hover at 70ms={halfway}, 150ms={end}");
        assert!(if reduced {
            halfway == 1.
        } else {
            halfway > 0. && halfway < end
        });
        assert_eq!(end, 1.);
        rt.pointer_down(x, y);
        rt.frame(0.07);
        assert!(model(&rt).press > 0.);
        rt.pointer_up(x, y);
        rt.frame(0.016);
        assert!(dock::menu_open(&rt.state));
        key(&mut rt, Key::Escape, Mods::NONE);
        assert!(!dock::menu_open(&rt.state));
        rt.pointer_move(1., 1.);
        for _ in 0..12 {
            rt.frame(1. / 60.);
        }
        assert_eq!(model(&rt).hover, 0.);
    }
}

#[test]
fn composer_menu_navigation() {
    let mut rt = dock_surface(1280., 820., false, false);
    click(&mut rt, "editor");
    paste(&mut rt, "保留");
    for id in [
        "permissionTrigger",
        "contextTrigger",
        "attachBtn",
        "modelTrigger",
    ] {
        click(&mut rt, id);
        assert!(rt.presented("composer-menu").is_some(), "{id}");
        assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
        key(&mut rt, Key::Escape, Mods::NONE);
        assert_eq!(rt.presented_focus_key(), Some(id));
        assert!(rt.presented("composer-menu").is_none());
    }
    click(&mut rt, "modelTrigger");
    click(&mut rt, "modelTrigger");
    assert!(!dock::menu_open(&rt.state));
    click(&mut rt, "modelTrigger");
    click(&mut rt, "picker-choice");
    assert_eq!(rt.presented_focus_key(), Some("picker-filter"));
    paste(&mut rt, "无匹配");
    assert!(rt.presented("picker-choice").is_none());
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
    click(&mut rt, "editor");
    assert!(rt.presented("composer-menu").is_none());
    click(&mut rt, "contextTrigger");
    rt.pointer_down(1., 1.);
    rt.pointer_up(1., 1.);
    rt.frame(1. / 60.);
    assert!(!dock::menu_open(&rt.state));
    assert_eq!(rt.state.draft.text, "保留");
    assert!(rt.state.intent.is_none());
}

#[cfg(feature = "native")]
#[test]
fn welcome_targets_and_clipboard() {
    let mut rt = dock_surface(960., 760., true, true);
    rt.update(|s, _| {
        s.ui.project = "workspace".into();
        s.live.client = true;
        assert!(s.welcome());
    });
    for _ in 0..36 {
        rt.frame(1. / 60.);
    }
    let targets = rt.presented("targets").unwrap().0;
    let edge = rt.presented("composer").unwrap().0;
    let host = rt.presented("hostTrigger").unwrap().0;
    assert_eq!(targets[3], 40.);
    assert_eq!(edge[1] - targets[1], 46.);
    assert_eq!(host[3], 30.);
    assert_eq!(host[1] - targets[1], 5.);
    click(&mut rt, "hostTrigger");
    assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("hostTrigger"));
    click(&mut rt, "projectTrigger");
    assert_eq!(rt.presented_focus_key(), Some("picker-filter"));
    paste(&mut rt, "work");
    key(&mut rt, Key::Down, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("projectTrigger"));
    let clipboard = rune::clipboard::memory();
    clipboard.set_text("来自剪贴板");
    rt.use_clipboard(&clipboard);
    click(&mut rt, "attachBtn");
    click(&mut rt, "picker-choice");
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert_eq!(rt.state.draft.text, "来自剪贴板");
    assert!(rt.state.intent.is_none());
}

#[test]
fn stop_release_cannot_send_draft() {
    let mut rt = dock_surface(960., 760., true, false);
    rt.update(|s, _| s.sample = serde_json::json!({"actions":{"stop":"cancel17"}}));
    click(&mut rt, "editor");
    paste(&mut rt, "只在下一轮发");
    let (x, y) = rt.find("send").unwrap();
    rt.pointer_down(x, y);
    rt.frame(1. / 60.);
    rt.update(|s, _| s.sample["actions"]["stop"] = serde_json::Value::Null);
    rt.frame(1. / 60.);
    rt.pointer_up(x, y);
    rt.frame(1. / 60.);
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.draft.text, "只在下一轮发");
}

#[test]
fn second_click_cannot_cancel_new_turn() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    paste(&mut rt, "请回复");
    click(&mut rt, "send");
    assert_eq!(rt.state.intent, Some(Intent::Send("请回复".into())));
    rt.update(|s, _| {
        s.intent = None;
        s.draft = TextEdit::default();
        s.sample = serde_json::json!({"actions":{"stop":"cancel17"}});
    });
    rt.frame(0.);
    click(&mut rt, "send");
    assert!(rt.state.intent.is_none());
}

#[test]
fn approval_transition() {
    for reduced in [false, true] {
        let mut rt = runtime();
        rt.set_system_reduced_motion(reduced);
        rt.frame(0.);
        rt.update(|s, tx| {
            s.show_approval = true;
            s.ui.reduced = reduced;
            tx.animated();
        });
        rt.frame(0.);
        let initial = rt.presented("approval").unwrap();
        rt.frame(0.09);
        let middle = rt.presented("approval").unwrap();
        rt.frame(0.11);
        let end = rt.presented("approval").unwrap();
        println!("approval reduced={reduced} 0/90/200ms {initial:?} {middle:?} {end:?}");
        if reduced {
            assert_eq!(initial.1, 1.);
            assert_eq!(initial.0, end.0);
        } else {
            assert!((initial.1 - 0.3).abs() < 0.01);
            assert!(initial.1 < middle.1 && middle.1 < end.1);
            assert!((initial.0[1] - end.0[1] - 7.).abs() < 0.01);
        }
        assert_eq!(end.1, 1.);
    }
}

#[test]
fn composer_explicit_files() {
    let mut rt = dock_surface(960., 760., true, false);
    rt.update(|s, _| s.ui.files = vec!["笔记.md".into(), "图.png".into()]);
    click(&mut rt, "attachBtn");
    click(&mut rt, "picker-files");
    assert_eq!(rt.presented_focus_key(), Some("picker-filter"));
    paste(&mut rt, "笔");
    assert!(rt.find("picker-item-1").is_none());
    click(&mut rt, "picker-item-0");
    assert_eq!(rt.state.ui.attachments, ["笔记.md"]);
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert!(rt.state.intent.is_none() && rt.state.draft.text.is_empty());
    assert_eq!(rt.presented("attachment-0").unwrap().0[2..], [164., 40.]);
    let (x, y) = rt.find("attachment-0").unwrap();
    rt.pointer_move(x, y);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    click(&mut rt, "remove-attachment-0");
    assert!(rt.state.ui.attachments.is_empty());
    click(&mut rt, "attachBtn");
    click(&mut rt, "picker-files");
    key(&mut rt, Key::Down, Mods::NONE);
    key(&mut rt, Key::Down, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("picker-item-1"));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert!(rt.state.intent.is_none());
    assert!(!dock::can_attach(&rt.state, "图.png"));
    assert!(!dock::can_attach(&rt.state, "../笔记.md"));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::SendWithFiles(String::new(), vec!["图.png".into()]))
    );
}
#[test]
fn composer_file_suggestions_require_explicit_accept() {
    let mut rt = dock_surface(960., 760., true, false);
    rt.update(|s, _| s.ui.files = vec!["笔记.md".into(), "图.png".into()]);
    click(&mut rt, "editor");
    paste(&mut rt, "test@host ");
    assert!(rt.find("completions").is_none());
    paste(&mut rt, "请看 🐱 @");
    assert!(rt.find("completion-1").is_some());
    key(&mut rt, Key::Escape, Mods::NONE);
    assert!(rt.state.ui.attachments.is_empty());
    assert!(rt.find("completions").is_none());
    paste(&mut rt, "笔");
    assert!(rt.find("completion-1").is_none());
    assert!(rt.find("completion-0").is_some());
    key(&mut rt, Key::Tab, Mods::NONE);
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.ui.attachments, ["笔记.md"]);
    assert_eq!(rt.state.draft.text, "test@host 请看 🐱 ");
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::SendWithFiles(
            "test@host 请看 🐱 ".into(),
            vec!["笔记.md".into()]
        ))
    );
}
#[test]
fn composer_commands_are_insert_only() {
    for pointer in [false, true] {
        let mut rt = dock_surface(960., 760., true, false);
        click(&mut rt, "editor");
        paste(&mut rt, "/");
        rt.update(|s, _| {
            s.ui.completion = Some("list".into());
            s.ui.editor_text = "/".into();
            s.ui.editor_cursor = 1;
            s.ui.suggestions = ["new", "resume"]
                .into_iter()
                .map(|name| shell::Suggestion {
                    id: format!("list/{name}"),
                    label: format!("/{name}"),
                    detail: "会话".to_owned(),
                })
                .collect();
        });
        rt.frame(1. / 60.);
        assert!(rt.find("completions").is_some());
        key(&mut rt, Key::Up, Mods::NONE);
        assert_eq!(rt.state.controls.highlighted, 1);
        repeat(&mut rt, rune::PhysicalKeyCode::Enter, Key::Enter);
        assert!(rt.state.intent.is_none());
        if pointer {
            click(&mut rt, "completion-1");
        } else {
            key(&mut rt, Key::Enter, Mods::NONE);
        }
        assert_eq!(
            rt.state.intent,
            Some(Intent::Complete("list".into(), "list/resume".into()))
        );
        assert_eq!(rt.state.draft.text, "/");
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        if pointer {
            click(&mut rt, "modelTrigger");
            assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
        }
        rt.update(|s, _| {
            s.intent = None;
            s.draft.replace_text_recorded("/resume ");
            s.draft.set_caret(8);
        });
        rt.frame(1. / 60.);
        if pointer {
            assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
            click(&mut rt, "editor");
        } else {
            assert_eq!(rt.presented_focus_key(), Some("editor"));
            paste(&mut rt, "目标");
            assert_eq!(rt.state.draft.text, "/resume 目标");
        }
        assert!(rt.find("completions").is_none(), "过期候选仍在");
        assert!(rt.state.intent.is_none());
    }
}
#[test]
fn composer_model_picker_uses_attached_node() {
    for method in 0..3 {
        let mut rt = dock_surface(960., 760., true, false);
        rt.update(|s, _| s.sample = serde_json::json!({"actions":{"status.model":"open17"}}));
        click(&mut rt, "editor");
        paste(&mut rt, "继续");
        click(&mut rt, "modelTrigger");
        click(&mut rt, "picker-choice");
        assert_eq!(
            rt.state.intent,
            Some(Intent::Action("status.model", "open17".into()))
        );
        assert_eq!(rt.presented_focus_key(), Some("picker-filter"));
        if method == 0 {
            key(&mut rt, Key::Escape, Mods::NONE);
        }
        rt.update(|s, _| {
            s.intent = None;
            s.ui.models = vec!["provider/本机模型".into(), "provider/另一个".into()];
            s.ui.model_picker = Some("layer/4".into());
            dock::close_unclaimed_picker(s);
        });
        rt.frame(1. / 60.);
        if method == 1 {
            key(&mut rt, Key::Escape, Mods::NONE);
        }
        if method == 2 {
            paste(&mut rt, "另");
            assert!(rt.find("picker-item-1").is_none());
            click(&mut rt, "picker-item-0");
            assert_eq!(
                rt.state.intent,
                Some(Intent::Activate("layer/4".into(), "provider/另一个".into()))
            );
            assert_eq!(rt.presented_focus_key(), Some("editor"));
        } else {
            assert_eq!(
                rt.state.intent,
                Some(Intent::Action("close", "layer/4".into()))
            );
        }
        assert_eq!(rt.state.ui.model, "本机模型");
        assert_eq!(rt.state.draft.text, "继续");
        rt.update(|s, _| {
            s.intent = None;
            dock::close_unclaimed_picker(s);
        });
        assert!(rt.state.intent.is_none());
    }
}

#[test]
fn composer_ctrl_d_deletes_or_exits() {
    for letter in [Key::Text("d".into()), Key::Command('d')] {
        let mut rt = dock_surface(960., 760., true, false);
        click(&mut rt, "editor");
        let mods = Mods::CTRL | Mods::CMD;
        paste(&mut rt, "甲🐱乙");
        key(&mut rt, Key::Home, Mods::NONE);
        key(&mut rt, Key::Right, Mods::NONE);
        key(&mut rt, letter.clone(), mods);
        assert_eq!(rt.state.draft.text, "甲乙");
        assert!(rt.state.intent.is_none());
        key(&mut rt, Key::Command('a'), mods);
        key(&mut rt, letter.clone(), mods);
        assert_eq!(rt.state.draft.text, "");
        assert!(rt.state.intent.is_none());
        repeat_with(&mut rt, rune::PhysicalKeyCode::KeyD, letter.clone(), mods);
        assert!(rt.state.intent.is_none(), "长按删空后误退出");
        rt.update(|s, _| s.intent = Some(Intent::Send("待回执".into())));
        key(&mut rt, letter.clone(), mods);
        assert_eq!(rt.state.intent, Some(Intent::Send("待回执".into())));
        rt.update(|s, _| {
            s.intent = None;
            s.ui.attachments.push("选中.md".into());
        });
        key(&mut rt, letter.clone(), mods);
        assert!(rt.state.intent.is_none());
        rt.update(|s, _| {
            s.ui.attachments.clear();
            s.sample = serde_json::json!({"actions":{"stop":"stop17"}});
        });
        key(&mut rt, letter.clone(), mods);
        assert!(rt.state.intent.is_none());
        rt.update(|s, _| {
            s.sample = serde_json::Value::Null;
            s.show_approval = true;
        });
        key(&mut rt, letter.clone(), mods);
        assert!(rt.state.intent.is_none());
        rt.update(|s, _| s.show_approval = false);
        rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
        rt.frame(0.);
        key(&mut rt, letter.clone(), mods);
        assert!(rt.state.intent.is_none());
        rt.ime(rune::Ime::Commit("你".into()));
        key(&mut rt, Key::Command('a'), mods);
        key(&mut rt, Key::Delete, Mods::NONE);
        key(&mut rt, letter, mods);
        assert_eq!(rt.state.intent, Some(Intent::Send("/exit".into())));
    }
}

#[test]
fn composer_selection_cannot_follow_replaced_item() {
    for kind in ["completion-0", "picker-item-0"] {
        let mut rt = dock_surface(960., 760., true, false);
        rt.update(|s, _| s.ui.files = vec!["原文件.md".into()]);
        click(&mut rt, "editor");
        if kind.starts_with("completion") {
            paste(&mut rt, "@");
        } else {
            click(&mut rt, "attachBtn");
            click(&mut rt, "picker-files");
        }
        let (x, y) = rt.find(kind).unwrap();
        rt.pointer_down(x, y);
        rt.frame(1. / 60.);
        rt.update(|s, _| s.ui.files = vec!["新文件.md".into()]);
        rt.frame(1. / 60.);
        rt.pointer_up(x, y);
        rt.frame(1. / 60.);
        assert!(
            rt.state.ui.attachments.is_empty(),
            "旧 {kind} 点击误附加了新文件"
        );
        assert!(rt.state.intent.is_none());
    }
}
