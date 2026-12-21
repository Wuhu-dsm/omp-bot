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
    let from = ("m4900", 25., 52.);
    let to = ("m5101", 67., 77.);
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

#[test]
fn jump_to_bottom_preserves_draft_and_restores_following() {
    let mut rt = runtime();
    rt.update(|s, _| {
        let mut answer = "一行历史内容\n\n".repeat(48);
        answer.truncate(answer.len() - 2);
        s.sample["answer"] = answer.into();
    });
    click(&mut rt, "editor");
    let draft = "保留\n第二行";
    set_draft(&mut rt, draft, "保留".len(), 0);
    for _ in 0..16 {
        rt.frame(1. / 60.);
    }
    let at_gap = |rt: &mut Runtime<State>, gap| {
        let end = rt.scroll_max_f64("stream").unwrap().1;
        assert!(end > gap);
        rt.update(|_, tx| tx.scroll_to_y_f64("stream", end - gap));
        for _ in 0..3 {
            rt.frame(1. / 60.);
        }
    };
    let assert_aligned = |rt: &Runtime<State>| {
        let [sx, sy, sw, sh] = rt.presented("stream").unwrap().0;
        let [x, y, w, h] = rt.presented("bottom").unwrap().0;
        assert_eq!([w, h], [28., 28.]);
        assert!((sx + sw - x - w - 20.).abs() < 0.01);
        assert!(
            (sy + sh - y - h - 3.).abs() < 0.01,
            "stream {:?}, bottom {:?}, composer {:?}",
            [sx, sy, sw, sh],
            [x, y, w, h],
            rt.presented("composer").unwrap().0
        );
        sh
    };
    at_gap(&mut rt, 5.);
    assert!(rt.find("bottom").is_none());
    at_gap(&mut rt, 5.5);
    let settled_height = assert_aligned(&rt);

    at_gap(&mut rt, 120.);
    set_draft(&mut rt, "保留\n第二行\n第三行", "保留".len(), 0);
    for _ in 0..4 {
        assert_aligned(&rt);
        rt.frame(1. / 60.);
    }
    assert!(assert_aligned(&rt) < settled_height);
    set_draft(&mut rt, draft, "保留".len(), 0);
    for _ in 0..4 {
        assert_aligned(&rt);
        rt.frame(1. / 60.);
    }
    assert_eq!(assert_aligned(&rt), settled_height);

    click(&mut rt, "bottom");
    assert!(rt.find("bottom").is_none());
    assert_eq!(rt.scroll_pinned("stream"), Some(true));
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert_eq!(rt.state.draft.text, draft);
    assert_eq!(
        (rt.state.draft.anchor, rt.state.draft.focus),
        ("保留".len(), 0)
    );
    assert!(rt.state.intent.is_none());

    let before = rt.scroll_offset_f64("stream").unwrap().1;
    rt.update(|s, _| {
        s.sample["answer"] = format!("{}\n\n新一段", s.sample["answer"].as_str().unwrap()).into();
    });
    for _ in 0..3 {
        rt.frame(1. / 60.);
    }
    let after = rt.scroll_offset_f64("stream").unwrap().1;
    assert!(after > before);
    assert_eq!(after, rt.scroll_max_f64("stream").unwrap().1);
    assert!(rt.find("bottom").is_none());

    at_gap(&mut rt, 30.);
    rt.update(|_, tx| tx.focus("bottom", true));
    rt.frame(0.);
    assert_eq!(rt.presented_focus_key(), Some("bottom"));
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.scroll_pinned("stream"), Some(true));
    assert_eq!(rt.presented_focus_key(), Some("stream"));
    assert_eq!(rt.state.draft.text, draft);
    assert!(rt.state.intent.is_none());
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
        (height - (6.5 * 14. * 1.46 + 2. * (12. + 1.))).abs() < 0.02,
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
        let inset = 10.;
        println!("composer {width}x{height} {dark} {w}x{h} editor {editor:?} send {button:?}");
        assert_eq!(h, 85.);
        assert_eq!(button[2..], [32., 32.]);
        assert_eq!(button[0] + 32. + inset, x + w);
        assert_eq!(button[1] + 42., y + h);
        let field = rt
            .elements()
            .into_iter()
            .find(|item| item.key.as_deref() == Some("editor"))
            .unwrap();
        assert_eq!(editor[0], x + inset);
        assert_eq!(editor[2], w - inset * 2.);
        assert_eq!(editor[0] + field.inset[0], x + inset + 8.);
        assert_eq!(editor[1], y + 14.);
        click(&mut rt, "editor");
        for (lines, room, expected) in [
            (1, 264., 26.),
            (2, 264., 44.),
            (12, 264., 264.),
            (13, 264., 264.),
            (13, 111., 110.),
            (13, 42., 26.),
            (1, 264., 26.),
        ] {
            let text = format!("{}尾", "测试\n".repeat(lines - 1));
            rt.update(|s, _| s.ui.draft_room = room);
            set_draft(&mut rt, &text, text.len(), text.len());
            for _ in 0..20 {
                rt.frame(1. / 60.);
            }
            let expanded = rt.presented("composer").unwrap().0[3];
            assert_eq!(expanded, h + expected - 26., "{lines} 行，可用 {room}");
            assert_eq!(rt.state.draft.text, text);
            assert_eq!(rt.state.draft.focus, text.len());
            assert_eq!(rt.presented_focus_key(), Some("editor"));
        }
    }
}

#[test]
fn composer_wraps_at_rendered_width_and_retains_selection() {
    let mut rt = dock_surface(400., 500., false, true);
    click(&mut rt, "editor");
    let wide = "中文自动折行".repeat(80);
    set_draft(&mut rt, &wide, wide.len(), 0);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    assert_eq!(rt.presented("composer").unwrap().0[3], 323.);
    assert_eq!(rt.state.draft.range(), (0, wide.len()));
    assert_eq!(rt.state.draft.focus, 0);
    paste(&mut rt, "替换");
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    assert_eq!(rt.state.draft.text, "替换");
    assert_eq!(rt.presented("composer").unwrap().0[3], 85.);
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
fn reduced_motion_send_snaps_and_release_outside_cancels() {
    let mut rt = dock_surface(960., 760., true, true);
    click(&mut rt, "editor");
    set_draft(&mut rt, "abc", 0, 2);
    let (x, y) = rt.find("send").unwrap();
    let hover = |rt: &Runtime<State>| {
        rt.elements()
            .into_iter()
            .find(|e| e.key.as_deref() == Some("send"))
            .unwrap()
            .hover
    };
    rt.pointer_move(x, y);
    rt.frame(1. / 240.);
    assert_eq!(hover(&rt), 1.);
    rt.pointer_down(x, y);
    rt.frame(1. / 240.);
    let width = rt.presented("send").unwrap().0[2];
    assert!((width - 32. * 0.96).abs() < 0.01);
    rt.pointer_move(1., 1.);
    rt.pointer_up(1., 1.);
    rt.frame(1. / 240.);
    assert_eq!(rt.presented("send").unwrap().0[2], 32.);
    assert_eq!(hover(&rt), 0.);
    assert_eq!(rt.state.draft.text, "abc");
    assert_eq!(rt.state.draft.range(), (0, 2));
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert!(rt.state.intent.is_none());
}

#[test]
fn composer_menu_navigation() {
    let mut rt = dock_surface(1280., 820., false, false);
    click(&mut rt, "editor");
    paste(&mut rt, "保留");
    for id in ["permissionTrigger", "attachBtn", "modelTrigger"] {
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
    rt.update(|s, _| {
        s.ui.model_picker = Some("models".into());
        s.ui.models = vec!["localtest/reasoner".into()];
    });
    rt.frame(0.2);
    assert!(rt.find("picker-item-0").is_some());
    paste(&mut rt, "无匹配");
    assert!(rt.find("picker-item-0").is_none());
    assert!(rt.presented("picker-item-0").is_none());
    key(&mut rt, Key::Enter, Mods::NONE);
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.presented_focus_key(), Some("picker-filter"));
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("picker-choice"));
    click(&mut rt, "editor");
    assert!(rt.presented("composer-menu").is_none());
    assert_eq!(rt.state.draft.text, "保留");
    assert!(rt.state.intent.is_none());
}

#[cfg(feature = "native")]
#[test]
fn welcome_targets_and_clipboard() {
    let mut rt = dock_surface(960., 760., true, true);
    rt.update(|s, _| {
        s.ui.project = "workspace".into();
        s.live.origin = crate::live::Origin::Client;
        assert!(s.welcome());
    });
    for _ in 0..36 {
        rt.frame(1. / 60.);
    }
    let targets = rt.presented("targets").unwrap().0;
    let edge = rt.presented("composer").unwrap().0;
    let host = rt.presented("hostTrigger").unwrap().0;
    let outer = rt.presented("welcome-glass").unwrap().0;
    assert_eq!(targets[3], 42.);
    assert_eq!(edge[1], targets[1] + targets[3]);
    assert_eq!(
        outer,
        [edge[0] - 5., targets[1], edge[2] + 10., 42. + edge[3] + 5.]
    );
    assert_eq!(host[3], 30.);
    assert_eq!(host[1] - targets[1], 6.);
    click(&mut rt, "dictate");
    assert_eq!(rt.state.ui.speech_hint, Some("dictate"));
    assert!(rt.state.intent.is_none() && rt.state.draft.text.is_empty());
    click(&mut rt, "hostTrigger");
    assert!(rt.state.ui.speech_hint.is_none());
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
    assert!(rt.state.draft.text.is_empty() && rt.state.intent.is_none());

    rt.update(|s, _| {
        s.live.binding = serde_json::json!({"window":"main","approval":"","epoch":1});
        s.live.surface = "chat".into();
        s.live.editor = "composer".into();
    });
    click(&mut rt, "attachBtn");
    click(&mut rt, "picker-choice");
    assert!(rt.state.draft.text.is_empty());
    rt.update(|s, tx| {
        let Some(Intent::Paste(action)) = s.intent.take() else {
            panic!("菜单粘贴未提交保护检查")
        };
        assert!(matches!(&action, dock::paste::Action::Start { raw: false, text, .. } if text == "来自剪贴板"));
        dock::paste::reply(
            s,
            tx,
            &action,
            &serde_json::json!({"kind":"insert","parts":["来自剪贴板"],"private":false}),
        );
    });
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
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.draft.text, "#1");
    let (x, y) = rt.find("attachment-0").unwrap();
    rt.pointer_move(x, y);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    click(&mut rt, "remove-attachment-0");
    assert!(rt.state.ui.attachments.is_empty() && rt.state.draft.text.is_empty());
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
        Some(Intent::SendWithFiles("#2".into(), vec!["图.png".into()]))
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
    assert_eq!(rt.state.draft.text, "test@host 请看 🐱 #1");
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::SendWithFiles(
            "test@host 请看 🐱 #1".into(),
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
                    command: Some(name.to_owned()),
                    ..Default::default()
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
            let [_, top, _, height] = rt.presented("composer-menu").unwrap().0;
            assert!(top + height <= rt.presented("composer").unwrap().0[1]);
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
fn composer_frontier_only_previews_selectable_models_and_cancel_keeps_draft() {
    for (width, dark) in [(1440., false), (500., true)] {
        let mut rt = dock_surface(width, 760., dark, true);
        click(&mut rt, "editor");
        paste(&mut rt, "不切换模型");
        click(&mut rt, "modelTrigger");
        click(&mut rt, "picker-choice");
        rt.update(|s, _| {
            s.ui.model_picker = Some("models".into());
            s.ui.models = vec!["localtest/a".into(), "localtest/b".into()];
            s.ui.model_props = Some(serde_json::json!({
                "selected":"localtest/a", "current":["localtest/a"],
                "items":[{"id":"localtest/a","label":"A"},{"id":"localtest/b","label":"B"}]
            }));
            s.ui.model_chart = Some(serde_json::json!({
                "kind":"scatter", "frontier":"up-left", "xLog":true, "points":[
                    {"id":"localtest/a","x":1,"y":30},
                    {"id":"unknown/c","x":2,"y":40},
                    {"id":"localtest/b","x":4,"y":50}
                ]
            }));
        });
        rt.frame(0.);
        if width < 600. {
            assert!(rt.find("frontier-point-1").is_none());
            click(&mut rt, "model-plot");
        } else {
            assert!(rt.find("picker-item-1").is_some());
        }
        assert!(rt.find("frontier-point-2").is_none());
        click(&mut rt, "frontier-point-1");
        assert_eq!(
            rt.state.intent,
            Some(Intent::Complete("models".into(), "localtest/b".into()))
        );
        rt.update(|s, _| s.intent = None);
        key(&mut rt, Key::Escape, Mods::NONE);
        assert_eq!(rt.state.ui.model, "本机模型");
        assert_eq!(rt.state.draft.text, "不切换模型");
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
        key(&mut rt, Key::Command('a'), Mods::LOGO);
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
        key(&mut rt, Key::Command('a'), Mods::LOGO);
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

fn ctrl_mods() -> Mods {
    Mods::CTRL | Mods::CMD
}

fn set_draft(rt: &mut Runtime<State>, text: &str, anchor: usize, focus: usize) {
    rt.update(|s, _| {
        s.draft.replace_text_recorded(text);
        s.draft.set_selection(anchor, focus);
    });
    rt.frame(0.);
}

#[test]
fn editor_word_class_and_boundaries() {
    use editor_ops::{WordClass, word_class, word_end_after, word_start_before};
    assert_eq!(word_class(" "), WordClass::Blank);
    assert_eq!(word_class("\u{3000}"), WordClass::Blank);
    assert_eq!(word_class("中"), WordClass::Cjk);
    assert_eq!(word_class("あ"), WordClass::Cjk);
    assert_eq!(word_class("ア"), WordClass::Cjk);
    assert_eq!(word_class("한"), WordClass::Cjk);
    assert_eq!(word_class("a"), WordClass::Word);
    assert_eq!(word_class("9"), WordClass::Word);
    assert_eq!(word_class("_"), WordClass::Word);
    assert_eq!(word_class("."), WordClass::Delimiter);
    assert_eq!(word_class("!"), WordClass::Delimiter);
    // 与锁定版 OMP `editor.ts:63`（Bun 验证 `/^[\p{P}\p{S}]/u.test("🐱") === true`）一致。
    assert_eq!(word_class("🐱"), WordClass::Delimiter);
    assert_eq!(word_class("\u{200b}"), WordClass::Other);

    // 内部连字符与撇号连接词，双连字符与尾随连字符不连接。
    assert_eq!(word_start_before("don't foo-bar", 13), 6);
    assert_eq!(word_start_before("don't foo-bar", 5), 0);
    assert_eq!(word_end_after("don't foo-bar", 0), 5);
    assert_eq!(word_end_after("foo--bar foo-", 0), 3);
    assert_eq!(word_start_before("foo--bar", 8), 5);

    // CJK 与非 BMP / 肤色 / 国旗 / ZWJ emoji 绝不拆分字素或 UTF-8。
    let sample = "中文 mixed 🐱👍🏽👨‍👩‍👧‍👦🇺🇸\n次行";
    let mut pos = 0;
    while pos < sample.len() {
        let next = word_end_after(sample, pos);
        assert!(
            next > pos && sample.is_char_boundary(next),
            "pos={pos} next={next}"
        );
        pos = next;
    }
    while pos > 0 {
        let prev = word_start_before(sample, pos);
        assert!(
            prev < pos && sample.is_char_boundary(prev),
            "pos={pos} prev={prev}"
        );
        pos = prev;
    }
    assert_eq!(word_start_before("a\r\nb", 3), 1);
    assert_eq!(word_end_after("a\r\nb", 1), 3);
}

#[test]
fn editor_non_conflicting_navigation_and_reverse_selection() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let text = "中文 mixed 🐱👨‍👩‍👧‍👦 don't\n第二行";
    set_draft(&mut rt, text, text.len(), text.len());

    key(&mut rt, Key::Command('b'), Mods::ALT);
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "第二行");
    key(&mut rt, Key::Command('b'), Mods::ALT);
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "\n第二行");
    key(&mut rt, Key::Left, ctrl_mods());
    assert_eq!(
        &rt.state.draft.text[rt.state.draft.focus..],
        "don't\n第二行"
    );
    key(&mut rt, Key::Left, Mods::ALT);
    assert_eq!(
        &rt.state.draft.text[rt.state.draft.focus..],
        "🐱👨‍👩‍👧‍👦 don't\n第二行"
    );
    key(&mut rt, Key::Command('f'), Mods::ALT);
    assert_eq!(
        &rt.state.draft.text[rt.state.draft.focus..],
        " don't\n第二行"
    );
    key(&mut rt, Key::Right, ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "\n第二行");
    key(&mut rt, Key::Right, Mods::ALT);
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "第二行");
    key(&mut rt, Key::Command('e'), ctrl_mods());
    assert_eq!(rt.state.draft.focus, text.len());

    // Shift 反向选区在字素/词/行尾导航下保持 anchor > focus。
    set_draft(&mut rt, text, text.len(), text.len());
    key(&mut rt, Key::Command('b'), Mods::ALT | Mods::SHIFT);
    assert!(rt.state.draft.anchor > rt.state.draft.focus);
    assert_eq!(rt.state.draft.selected(), "第二行");
    key(&mut rt, Key::Command('f'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.anchor, text.len());
    assert_eq!(rt.state.draft.selected(), "二行");
    // 不带 Shift 的 Ctrl+F 将选区折叠到末尾。
    key(&mut rt, Key::Command('f'), ctrl_mods());
    assert_eq!(rt.state.draft.anchor, text.len());
    assert_eq!(rt.state.draft.focus, text.len());

    // 确认 Ctrl+F 跳过完整 ZWJ emoji 字素而非拆开。
    let zwj = "🐱👨‍👩‍👧‍👦中";
    set_draft(&mut rt, zwj, 0, 0);
    key(&mut rt, Key::Command('f'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "👨‍👩‍👧‍👦中");
    key(&mut rt, Key::Command('f'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "中");

    // Ctrl+E 停在逻辑行尾，不越过换行。
    set_draft(&mut rt, text, 0, 0);
    key(&mut rt, Key::Command('e'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "\n第二行");

    // OMP 2447d2b 键位（2026-12-22 裁决桌面端 Ctrl+A 覆盖为全选，Home 行首）：Ctrl+Z 挂起无操作、Ctrl+- 撤销、Ctrl+Shift+Z 重做、Ctrl+Y yank。
    set_draft(&mut rt, "第一行\n甲乙丙", 0, 0);
    key(&mut rt, Key::End, Mods::NONE);
    key(&mut rt, Key::Home, Mods::NONE);
    assert_eq!(rt.state.draft.focus, 0);
    key(&mut rt, Key::Command('a'), ctrl_mods());
    assert_eq!(rt.state.draft.selected(), "第一行\n甲乙丙");
    key(&mut rt, Key::Delete, Mods::NONE);
    assert_eq!(rt.state.draft.text, "");
    key(&mut rt, Key::Command('z'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "");
    assert_eq!(
        rt.state.controls.editor.notice(),
        Some(editor_ops::SUSPEND_UNSUPPORTED_NOTICE)
    );
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "第一行\n甲乙丙");
    key(&mut rt, Key::Command('z'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "");
    assert!(rt.state.intent.is_none());
}

#[test]
fn editor_page_up_page_down_and_selection() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let lines = [
        "line0-中文",
        "line1",
        "line2",
        "line3-🐱",
        "line4",
        "line5",
        "short",
        "line7",
        "line8",
        "line9-尾",
    ];
    let text = lines.join("\n");
    let start_col6 = 6;
    set_draft(&mut rt, &text, start_col6, start_col6);
    key(&mut rt, Key::PageDown, Mods::NONE);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 6);
    assert_eq!(
        rt.state.draft.focus,
        rt.state.draft.line_range(6).end,
        "短行应钳制到行尾"
    );
    // 再次 PageDown 应钳制到末行并保留原先偏好列 6。
    key(&mut rt, Key::PageDown, Mods::NONE);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 9);
    assert_eq!(rt.state.draft.focus, rt.state.draft.line_range(9).start + 6);
    // PageUp 向上翻 6 行（9 -> 3）。
    key(&mut rt, Key::PageUp, Mods::NONE);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 3);
    // 再次 PageUp 钳制到第 0 行。
    key(&mut rt, Key::PageUp, Mods::NONE);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 0);

    // Shift+PageUp 保留反向选区。
    let end = text.len();
    set_draft(&mut rt, &text, end, end);
    key(&mut rt, Key::PageUp, Mods::SHIFT);
    assert_eq!(rt.state.draft.anchor, end);
    assert!(rt.state.draft.focus < end);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 3);
    key(&mut rt, Key::PageDown, Mods::SHIFT);
    assert_eq!(rt.state.draft.anchor, end);
    assert_eq!(rt.state.draft.line_of_byte(rt.state.draft.focus), 9);
}

#[test]
fn editor_jump_forward_backward_and_cancel() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let text = "a甲🐱b\nc甲d";
    set_draft(&mut rt, text, 0, 2);

    // 前向跳跳过当前字符，找到后续中文/emoji，清除选区且不插入目标字符。
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    key(&mut rt, Key::Text("🐱".into()), Mods::NONE);
    assert_eq!(rt.state.draft.text, text);
    assert_eq!(rt.state.draft.anchor, rt.state.draft.focus);
    assert!(&rt.state.draft.text[rt.state.draft.focus..].starts_with('🐱'));

    // 反向跳到前面的 'a'（验证单字符向前回看也能命中索引 0）。
    set_draft(&mut rt, "abc", 1, 1);
    key(&mut rt, Key::Text("]".into()), ctrl_mods() | Mods::ALT);
    key(&mut rt, Key::Text("a".into()), Mods::NONE);
    assert_eq!(rt.state.draft.focus, 0);

    // 前向跳跳过光标处的同类字符。
    set_draft(&mut rt, "aaa", 0, 0);
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    key(&mut rt, Key::Text("a".into()), Mods::NONE);
    assert_eq!(rt.state.draft.focus, 1);

    // 未命中仍清除选区且不改文本。
    set_draft(&mut rt, "hello", 1, 4);
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    key(&mut rt, Key::Text("z".into()), Mods::NONE);
    assert_eq!(rt.state.draft.text, "hello");
    assert_eq!(rt.state.draft.anchor, rt.state.draft.focus);
    assert_eq!(rt.state.draft.focus, 4);

    // 非文本键取消跳转并保留原按键语义（Ctrl+E 仍跳到行尾）。
    set_draft(&mut rt, "hello world", 0, 0);
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    key(&mut rt, Key::Command('e'), ctrl_mods());
    assert!(!rt.state.controls.editor.is_jump_armed());
    assert_eq!(rt.state.draft.focus, 11);

    // 连续按两次 Ctrl+] 直接消费并取消，不插入也不移动。
    set_draft(&mut rt, "abc", 0, 0);
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    assert!(!rt.state.controls.editor.is_jump_armed());
    key(&mut rt, Key::Text("c".into()), Mods::NONE);
    assert_eq!(rt.state.draft.text, "cabc");

    // 会话根切换使挂起的跳转失效。
    set_draft(&mut rt, "abc", 0, 0);
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    rt.update(|s, _| s.ui.current = "root-2".into());
    key(&mut rt, Key::Text("c".into()), Mods::NONE);
    assert_eq!(rt.state.draft.text, "cabc");
}

#[test]
fn editor_kill_ring_merge_limit_and_yank_pop() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");

    // 连续前删（Ctrl+W + Super+Alt+Backspace）前置合并为一条。
    set_draft(&mut rt, "one two three", 13, 13);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "one two ");
    key(&mut rt, Key::Backspace, Mods::LOGO | Mods::ALT);
    assert_eq!(rt.state.draft.text, "one ");
    assert_eq!(rt.state.controls.editor.kill_ring.entries(), &["two three"]);

    // 移动光标打断合并链；连续后删（Alt+D + Super+Alt+D + Super+Alt+Delete）追加合并。
    key(&mut rt, Key::Home, Mods::NONE);
    set_draft(&mut rt, "alpha beta gamma delta", 0, 0);
    key(&mut rt, Key::Command('d'), Mods::ALT);
    key(&mut rt, Key::Command('d'), Mods::LOGO | Mods::ALT);
    key(&mut rt, Key::Delete, Mods::LOGO | Mods::ALT);
    assert_eq!(rt.state.draft.text, " delta");
    assert_eq!(
        rt.state
            .controls
            .editor
            .kill_ring
            .entries()
            .last()
            .map(String::as_str),
        Some("alpha beta gamma")
    );

    // Ctrl+U 删除到行首；在列 0 删除上一行换行符（前置合并）。
    set_draft(&mut rt, "first\nsecond", 12, 12);
    key(&mut rt, Key::Command('u'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "first\n");
    key(&mut rt, Key::Command('u'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "first");
    assert_eq!(
        rt.state
            .controls
            .editor
            .kill_ring
            .entries()
            .last()
            .map(String::as_str),
        Some("\nsecond")
    );

    // Ctrl+Backspace / Alt+Backspace / Ctrl+Delete / Alt+Delete 也记录进 KillRing 且保持原生删除。
    set_draft(&mut rt, "foo bar baz", 11, 11);
    key(&mut rt, Key::Backspace, ctrl_mods());
    key(&mut rt, Key::Backspace, Mods::ALT);
    assert_eq!(rt.state.draft.text, "foo ");
    assert_eq!(
        rt.state
            .controls
            .editor
            .kill_ring
            .entries()
            .last()
            .map(String::as_str),
        Some("bar baz")
    );
    set_draft(&mut rt, "one two three", 0, 0);
    key(&mut rt, Key::Delete, ctrl_mods());
    key(&mut rt, Key::Delete, Mods::ALT);
    assert_eq!(rt.state.draft.text, "three");
    assert_eq!(
        rt.state
            .controls
            .editor
            .kill_ring
            .entries()
            .last()
            .map(String::as_str),
        Some("one two ")
    );

    // KillRing 上限 60：连续 65 次非相邻杀入仅保留最新 60 条。
    rt.update(|s, _| s.controls.editor = Default::default());
    for i in 0..65 {
        let word = format!("w{i:02}");
        set_draft(&mut rt, &word, word.len(), word.len());
        key(&mut rt, Key::Command('w'), ctrl_mods());
    }
    assert_eq!(
        rt.state.controls.editor.kill_ring.len(),
        editor_ops::KILL_RING_LIMIT
    );
    assert_eq!(rt.state.controls.editor.kill_ring.entries()[0], "w05");
    assert_eq!(rt.state.controls.editor.kill_ring.entries()[59], "w64");

    // yank() helper + Alt+Y（yankPop）循环回退，且 revision/text/cursor/root 失配时拒绝。
    set_draft(&mut rt, "prefix ", 7, 7);
    rt.update(|s, _| {
        let root = s.ui.current.clone();
        assert!(s.controls.editor.kill_ring.yank(&mut s.draft, &root));
    });
    assert_eq!(rt.state.draft.text, "prefix w64");
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, "prefix w63");
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, "prefix w62");

    // 光标移动后 Alt+Y 必须拒绝。
    key(&mut rt, Key::Left, Mods::NONE);
    let after_move = rt.state.draft.text.clone();
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, after_move);

    // 文本被直接篡改后 Alt+Y 必须拒绝。
    set_draft(&mut rt, "x ", 2, 2);
    rt.update(|s, _| {
        let root = s.ui.current.clone();
        assert!(s.controls.editor.kill_ring.yank(&mut s.draft, &root));
        s.draft.text = "x tamper".into();
        s.draft.anchor = s.draft.text.len();
        s.draft.focus = s.draft.text.len();
    });
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, "x tamper");

    // revision 变更（Ctrl+-）后 Alt+Y 必须拒绝。
    set_draft(&mut rt, "y ", 2, 2);
    rt.update(|s, _| {
        let root = s.ui.current.clone();
        assert!(s.controls.editor.kill_ring.yank(&mut s.draft, &root));
    });
    key(&mut rt, Key::Command('-'), ctrl_mods());
    let undone = rt.state.draft.text.clone();
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, undone);

    // 会话根切换后 Alt+Y 必须拒绝。
    set_draft(&mut rt, "z ", 2, 2);
    rt.update(|s, _| {
        let root = s.ui.current.clone();
        assert!(s.controls.editor.kill_ring.yank(&mut s.draft, &root));
        s.ui.current = "root-other".into();
    });
    let switched = rt.state.draft.text.clone();
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, switched);

    // 原子 Pill 在词导航与 Ctrl+W 下不被拆半。
    rt.update(|s, _| {
        s.draft.replace_text_recorded("ab ");
        s.draft.set_caret(3);
        s.draft.insert_pill("img-1", "图片 1");
        s.draft.insert(" cd");
        s.draft.set_caret(s.draft.text.find(" cd").unwrap());
    });
    rt.frame(0.);
    assert_eq!(rt.state.draft.pills().count(), 1);
    key(&mut rt, Key::Command('b'), Mods::ALT);
    assert_eq!(rt.state.draft.focus, 3);
    key(&mut rt, Key::Command('f'), Mods::ALT);
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], " cd");
    key(&mut rt, Key::Command('w'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "ab  cd");
}

#[test]
fn editor_alt_undo_redo_and_spelling_noop() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    set_draft(&mut rt, "alpha beta", 10, 10);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alpha ");

    // Ctrl+- 撤销，Ctrl+Shift+6 重做。
    key(&mut rt, Key::Text("-".into()), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alpha beta");
    key(&mut rt, Key::Text("6".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "alpha ");

    // Ctrl+_ 撤销，Ctrl+^ 重做。
    key(&mut rt, Key::Text("_".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "alpha beta");
    key(&mut rt, Key::Text("^".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "alpha ");

    // Ctrl+. 在 Windows 为显式无操作：不修改草稿、不产生提交意图。
    key(&mut rt, Key::Text(".".into()), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alpha ");
    assert!(rt.state.intent.is_none());

    // 复现 extend 用例：连续 Ctrl+U 后经 Ctrl+- / Ctrl+_ / Ctrl+^ / Ctrl+Shift+6 恢复折叠光标而非临时选区。
    let ext = "首行 ab\n甲乙🐱";
    assert_eq!(ext.len(), 20);
    set_draft(&mut rt, ext, ext.len(), ext.len());
    key(&mut rt, Key::Command('u'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "首行 ab\n");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (10, 10));
    key(&mut rt, Key::Command('u'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "首行 ab");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (9, 9));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "首行 ab\n");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (10, 10));
    key(&mut rt, Key::Command('_'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, ext);
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (20, 20));
    key(&mut rt, Key::Command('^'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "首行 ab\n");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (10, 10));
    key(&mut rt, Key::Command('6'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "首行 ab");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (9, 9));

    // Ctrl+W 与 Alt+D 撤销均恢复折叠光标（无临时选区），且 yank/yank_pop 撤销同样恢复原光标。
    set_draft(&mut rt, "one two three", 13, 13);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "one two ");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "one two three");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (13, 13));

    set_draft(&mut rt, "one two three", 0, 0);
    key(&mut rt, Key::Command('d'), Mods::ALT);
    assert_eq!(rt.state.draft.text, " two three");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "one two three");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (0, 0));

    // yank + yank_pop 撤销应分别恢复 yank_pop 前与 yank 前的折叠光标。
    rt.update(|s, _| s.controls.editor = Default::default());
    set_draft(&mut rt, "aa bb", 5, 5);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    set_draft(&mut rt, "cc dd", 5, 5);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    set_draft(&mut rt, "out ", 4, 4);
    rt.update(|s, _| {
        let root = s.ui.current.clone();
        assert!(s.controls.editor.kill_ring.yank(&mut s.draft, &root));
    });
    assert_eq!(rt.state.draft.text, "out dd");
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, "out bb");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out dd");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (6, 6));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out ");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (4, 4));
}

#[test]
fn editor_guards_prevent_mutation_and_clear_transient() {
    for mode in [
        "ime",
        "read_only",
        "approval",
        "picker",
        "menu",
        "intent",
        "unfocused",
    ] {
        let mut rt = dock_surface(960., 760., true, false);
        click(&mut rt, "editor");
        set_draft(&mut rt, "hello world", 11, 11);
        key(&mut rt, Key::Text("]".into()), ctrl_mods());
        assert!(rt.state.controls.editor.is_jump_armed());

        if mode == "ime" {
            rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
            rt.frame(0.);
        } else {
            rt.update(|s, _| match mode {
                "read_only" => s.read_only = true,
                "approval" => s.show_approval = true,
                "picker" => s.ui.model_picker = Some("layer/1".into()),
                "menu" => s.controls.menu = Some(dock::Menu::Model),
                "intent" => s.intent = Some(Intent::Send("pending".into())),
                "unfocused" => s.controls.editor_focus = false,
                _ => unreachable!(),
            });
            rt.frame(0.);
        }

        // 在阻塞态下直接调用 editor_key（避免 read_only 未挂载输入框导致跳过验证）。
        rt.update(|s, tx| {
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Command('w'),
                    mods: ctrl_mods(),
                },
                tx,
            );
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Command('d'),
                    mods: Mods::ALT,
                },
                tx,
            );
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Command('u'),
                    mods: ctrl_mods(),
                },
                tx,
            );
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Text("-".into()),
                    mods: ctrl_mods(),
                },
                tx,
            );
        });
        assert_eq!(rt.state.draft.text, "hello world", "mode={mode}");
        assert!(!rt.state.controls.editor.is_jump_armed(), "mode={mode}");
        assert_eq!(rt.state.controls.editor.kill_ring.len(), 0, "mode={mode}");
    }
}

fn shell_runtime() -> Runtime<State> {
    let mut rt = runtime();
    rt.on_key = Some(shell::key);
    rt.frame(0.);
    rt
}

#[test]
fn editor_ctrl_a_and_super_a_select_all_and_home_line_start() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");

    // 2026-12-22 用户裁决：Windows 桌面端 Win+A 被系统快速设置抢占，Ctrl+A 覆盖为全选；
    // 行首移动保留 Home（LF 与 CRLF），不跨越换行；Shift+Home 反向扩选。
    let text = "首行\nsecond line\r\nthird";
    let third_end = text.len();
    let third_start = text.rfind('\n').unwrap() + 1;
    let second_start = text.find('\n').unwrap() + 1;
    set_draft(&mut rt, text, third_end, third_end);
    key(&mut rt, Key::Home, Mods::NONE);
    assert_eq!(
        (rt.state.draft.anchor, rt.state.draft.focus),
        (third_start, third_start)
    );

    set_draft(&mut rt, text, second_start + 6, second_start + 6);
    key(&mut rt, Key::Home, Mods::SHIFT);
    assert_eq!(rt.state.draft.anchor, second_start + 6);
    assert_eq!(rt.state.draft.focus, second_start);
    assert_eq!(rt.state.draft.selected(), "second");

    // Ctrl+A 全选（Command、大写、Text 与 \u{01}），已有选区或非末尾光标下均全选且不改草稿。
    for ev_key in [
        Key::Command('a'),
        Key::Command('A'),
        Key::Text("a".into()),
        Key::Text("\u{01}".into()),
    ] {
        set_draft(&mut rt, text, second_start + 3, second_start + 8);
        key(&mut rt, ev_key, ctrl_mods());
        assert_eq!(
            (rt.state.draft.anchor, rt.state.draft.focus),
            (0, text.len())
        );
        assert_eq!(rt.state.draft.selected(), text);
        assert_eq!(rt.state.draft.text, text);
    }

    // Shift+Ctrl+A 不得误触行首移动。
    for ev_key in [
        Key::Command('a'),
        Key::Command('A'),
        Key::Text("\u{01}".into()),
    ] {
        assert_eq!(
            editor_ops::classify(&KeyEvent {
                key: ev_key,
                mods: ctrl_mods() | Mods::SHIFT,
            }),
            None
        );
    }

    // Super+A 仍保留全选（Command 与 Text 两种形式），不修改草稿内容。
    key(&mut rt, Key::End, Mods::NONE);
    key(&mut rt, Key::Command('a'), Mods::LOGO);
    assert_eq!(
        (rt.state.draft.anchor, rt.state.draft.focus),
        (0, text.len())
    );
    assert_eq!(rt.state.draft.selected(), text);
    key(&mut rt, Key::End, Mods::NONE);
    key(&mut rt, Key::Text("a".into()), Mods::LOGO);
    assert_eq!(rt.state.draft.selected(), text);
    assert_eq!(rt.state.draft.text, text);
}

#[test]
fn editor_ctrl_b_left_pill_and_focus_scoped_shell_shortcuts() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");

    // Ctrl+B 按字素左移，完整跳过 ZWJ emoji。
    let zwj = "🐱👨‍👩‍👧‍👦中";
    set_draft(&mut rt, zwj, zwj.len(), zwj.len());
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "中");
    key(&mut rt, Key::Text("\u{02}".into()), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "👨‍👩‍👧‍👦中");
    key(&mut rt, Key::Text("b".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.focus, 0);
    assert_eq!(rt.state.draft.selected(), "🐱");
    // 非 Shift 折叠选区至左侧。
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (0, 0));

    // Ctrl+B 从行首跨 LF / CRLF 换行回到上一行末尾（不得跳至文首）。
    let multi = "首行甲\n次行\r\n末";
    let line3 = multi.rfind('\n').unwrap() + 1;
    let line2 = multi.find('\n').unwrap() + 1;
    set_draft(&mut rt, multi, line3, line3);
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "\r\n末");
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "行\r\n末");
    set_draft(&mut rt, multi, line2, line2);
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(&rt.state.draft.text[rt.state.draft.focus..], "\n次行\r\n末");
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(
        &rt.state.draft.text[rt.state.draft.focus..],
        "甲\n次行\r\n末"
    );

    // 原子 Pill 在 Ctrl+B 下不被拆半。
    rt.update(|s, _| {
        s.draft.replace_text_recorded("ab");
        s.draft.set_caret(2);
        s.draft.insert_pill("img-1", "图片 1");
        s.draft.insert("cd");
        s.draft.set_caret(s.draft.text.find("cd").unwrap());
    });
    rt.frame(0.);
    assert_eq!(rt.state.draft.pills().count(), 1);
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(rt.state.draft.focus, 2);
    assert_eq!(&rt.state.draft.text[..rt.state.draft.focus], "ab");

    // 完整 shell 场景：输入框聚焦时 Ctrl+B/Ctrl+K 仅编辑且不触发侧边栏或全局搜索；失焦时恢复全局快捷键。
    let mut rt = shell_runtime();
    let initial_collapsed = rt.state.ui.collapsed;
    click(&mut rt, "editor");
    set_draft(&mut rt, "alpha beta", 5, 5);
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(rt.state.draft.focus, 4);
    assert_eq!(
        rt.state.ui.collapsed, initial_collapsed,
        "聚焦编辑框时 Ctrl+B 不得切换侧栏"
    );
    key(&mut rt, Key::Command('k'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alph");
    assert!(
        rt.find("search-field").is_none(),
        "聚焦编辑框时 Ctrl+K 不得打开搜索"
    );

    rt.update(|_, tx| tx.focus("send", true));
    rt.frame(0.);
    key(&mut rt, Key::Command('b'), ctrl_mods());
    assert_eq!(
        rt.state.ui.collapsed, !initial_collapsed,
        "失焦后 Ctrl+B 应切换侧栏"
    );
    key(&mut rt, Key::Command('k'), ctrl_mods());
    assert!(
        rt.find("search-field").is_some(),
        "失焦后 Ctrl+K 应打开搜索"
    );
}

#[test]
fn editor_ctrl_k_eol_newline_append_merge_and_undo() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");

    // 行内 Ctrl+K 删至逻辑行尾，行尾 Ctrl+K 删除 `\n`，连续杀入追加合并。
    set_draft(&mut rt, "first\nsecond\r\nthird", 2, 2);
    key(&mut rt, Key::Command('k'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fi\nsecond\r\nthird");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (2, 2));
    key(&mut rt, Key::Text("k".into()), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fisecond\r\nthird");
    key(&mut rt, Key::Text("\u{0b}".into()), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fi\r\nthird");
    key(&mut rt, Key::Command('k'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fithird");
    assert_eq!(
        rt.state
            .controls
            .editor
            .kill_ring
            .entries()
            .last()
            .map(String::as_str),
        Some("rst\nsecond\r\n")
    );

    // 撤销恢复折叠光标（无临时选区）。
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fi\r\nthird");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (2, 2));
    key(&mut rt, Key::Command('_'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "fisecond\r\nthird");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (2, 2));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "fi\nsecond\r\nthird");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (2, 2));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "first\nsecond\r\nthird");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (2, 2));

    // 空 KillRange（文末）不写入 KillRing，也不修改文本。
    let len_before = rt.state.controls.editor.kill_ring.len();
    set_draft(&mut rt, "abc", 3, 3);
    key(&mut rt, Key::Command('k'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "abc");
    assert_eq!(rt.state.controls.editor.kill_ring.len(), len_before);
}

#[test]
fn editor_ctrl_y_yank_pop_undo_and_redo_keys() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");

    // KillRing 为空时 Ctrl+Y 不修改草稿也不触发重做。
    set_draft(&mut rt, "abc", 3, 3);
    key(&mut rt, Key::Backspace, Mods::NONE);
    assert_eq!(rt.state.draft.text, "ab");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "abc");
    key(&mut rt, Key::Command('y'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "abc");
    assert_eq!(rt.state.controls.editor.kill_ring.len(), 0);

    // 连续放入两条 kill 记录，Ctrl+Y yank + Alt+Y yankPop，撤销恢复折叠光标。
    set_draft(&mut rt, "aa bb", 5, 5);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    set_draft(&mut rt, "cc dd", 5, 5);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    set_draft(&mut rt, "out ", 4, 4);
    key(&mut rt, Key::Command('y'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out dd");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (6, 6));
    key(&mut rt, Key::Command('y'), Mods::ALT);
    assert_eq!(rt.state.draft.text, "out bb");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (6, 6));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out dd");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (6, 6));
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out ");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (4, 4));

    // Ctrl+^ / Ctrl+Shift+6 / Ctrl+Shift+Z 三种重做快捷键均可用。
    key(&mut rt, Key::Text("^".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "out dd");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out ");
    key(&mut rt, Key::Text("6".into()), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "out dd");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "out ");
    key(&mut rt, Key::Command('z'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "out dd");
}

#[test]
fn editor_ctrl_c_clear_recall_limit_and_double_tap_exit() {
    use std::time::{Duration, Instant};

    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let t0 = Instant::now();
    rt.update(|s, _| s.controls.editor.set_test_now(t0));

    // 清空非空草稿通过 undo_group 记录，撤销恢复文本与选区。
    set_draft(&mut rt, "草稿一", 0, 6);
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "");
    assert_eq!(rt.state.controls.editor.clear_recall.len(), 1);
    assert_eq!(
        rt.state.controls.editor.notice(),
        Some(editor_ops::CTRL_C_EXIT_NOTICE)
    );
    assert!(rt.state.intent.is_none());
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "草稿一");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (0, 6));

    // 纯空白草稿会被清空但不进入 clear_recall。
    set_draft(&mut rt, "   \n  ", 0, 0);
    key(&mut rt, Key::Text("\u{03}".into()), ctrl_mods());
    assert_eq!(rt.state.draft.text, "");
    assert_eq!(rt.state.controls.editor.clear_recall.len(), 1);

    // 上限 100：再清空 104 条（共 105 条非空），仅保留最新 100 条。
    for i in 0..104 {
        let item = format!("cleared-{i:03}");
        set_draft(&mut rt, &item, item.len(), item.len());
        key(&mut rt, Key::Command('c'), ctrl_mods());
    }
    assert_eq!(
        rt.state.controls.editor.clear_recall.len(),
        editor_ops::CLEAR_RECALL_LIMIT
    );
    assert_eq!(
        rt.state.controls.editor.clear_recall.entries()[0],
        "cleared-103"
    );
    assert_eq!(
        rt.state.controls.editor.clear_recall.entries()[99],
        "cleared-004"
    );

    // 多行未发送草稿：不在 row 0 时 Up 保持正常换行上移；在 row 0 时暂存草稿并回溯，Down 恢复草稿与撤销干净性。
    rt.update(|s, _| s.controls.editor = Default::default());
    set_draft(&mut rt, "old-1", 5, 5);
    key(&mut rt, Key::Command('c'), ctrl_mods());
    set_draft(&mut rt, "l0\nl1", 5, 5);
    key(&mut rt, Key::Command('c'), ctrl_mods());

    // 在干净草稿上输入 "unsent"（产生一个 undo 步骤），再换行成 "unsent\nline2"。
    rt.update(|s, _| {
        s.draft.replace_text("unsent");
        s.draft.set_caret(6);
        s.draft.insert("\nline2");
        s.draft.set_caret(s.draft.text.len());
    });
    rt.frame(0.);
    // 光标在第 1 行时 Up 仅正常上移，不触发回溯。
    key(&mut rt, Key::Up, Mods::NONE);
    assert_eq!(rt.state.draft.text, "unsent\nline2");
    assert!(rt.state.draft.focus < 7);

    // 将光标移到 row 0 并按 Up，触发回溯；多行条目以光标 0 打开以便再次 Up 继续回溯。
    key(&mut rt, Key::Home, Mods::NONE);
    key(&mut rt, Key::Up, Mods::NONE);
    assert_eq!(rt.state.draft.text, "l0\nl1");
    assert_eq!(rt.state.draft.focus, 0);
    // 多行条目不在末行时 Down 仅正常下移，不跳回较新条目。
    key(&mut rt, Key::Down, Mods::NONE);
    assert_eq!(rt.state.draft.text, "l0\nl1");
    assert!(rt.state.draft.focus >= 3);
    // 回到 row 0 再按 Up 命中更早条目 old-1。
    key(&mut rt, Key::Up, Mods::NONE);
    key(&mut rt, Key::Up, Mods::NONE);
    assert_eq!(rt.state.draft.text, "old-1");
    // 两次 Down 经 "l0\nl1" 恢复未发草稿 "unsent\nline2"，且原撤销栈完好。
    key(&mut rt, Key::Down, Mods::NONE);
    assert_eq!(rt.state.draft.text, "l0\nl1");
    key(&mut rt, Key::Down, Mods::NONE);
    assert_eq!(rt.state.draft.text, "unsent\nline2");
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "unsent");

    // 500ms 双击退出逻辑（无 sleep，使用可注入时钟）：
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let t0 = Instant::now();
    // 500ms 与 >500ms 不退出，499ms 退出。
    rt.update(|s, _| s.controls.editor.set_test_now(t0));
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.intent.is_none());
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(500))
    });
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.intent.is_none(), "恰好 500ms 不应退出");
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(1200))
    });
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.intent.is_none(), "超过 500ms 不应退出");
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(1699))
    });
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert_eq!(rt.state.intent, Some(Intent::Send("/exit".into())));

    // 非空草稿第一次清空，499ms 内第二次退出。
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    set_draft(&mut rt, "bye", 3, 3);
    rt.update(|s, _| s.controls.editor.set_test_now(t0));
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "");
    assert!(rt.state.intent.is_none());
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(499))
    });
    key(&mut rt, Key::Text("c".into()), ctrl_mods());
    assert_eq!(rt.state.intent, Some(Intent::Send("/exit".into())));

    // 中间插入其他按键会重置双击计时。
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    rt.update(|s, _| s.controls.editor.set_test_now(t0));
    key(&mut rt, Key::Command('c'), ctrl_mods());
    key(&mut rt, Key::Command('a'), ctrl_mods());
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(100))
    });
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.intent.is_none());

    // 长按重复与各类守护条件均不得退出，附件不得被静默丢弃。
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    rt.update(|s, _| s.controls.editor.set_test_now(t0));
    key(&mut rt, Key::Command('c'), ctrl_mods());
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(100))
    });
    repeat_with(
        &mut rt,
        rune::PhysicalKeyCode::KeyC,
        Key::Command('c'),
        ctrl_mods(),
    );
    assert!(rt.state.intent.is_none(), "长按 Ctrl+C 不得退出");

    for guard in [
        "stopping",
        "read_only",
        "intent",
        "ime",
        "approval",
        "picker",
        "menu",
        "attachments",
        "unfocused",
    ] {
        let mut rt = dock_surface(960., 760., true, false);
        click(&mut rt, "editor");
        rt.update(|s, _| {
            s.controls.editor.set_test_now(t0);
            match guard {
                "stopping" => s.sample = serde_json::json!({"actions":{"stop":"stop-1"}}),
                "read_only" => s.read_only = true,
                "intent" => s.intent = Some(Intent::Send("pending".into())),
                "approval" => s.show_approval = true,
                "picker" => s.ui.model_picker = Some("layer/1".into()),
                "menu" => s.controls.menu = Some(dock::Menu::Model),
                "attachments" => s.ui.attachments.push("keep.md".into()),
                "unfocused" => s.controls.editor_focus = false,
                "ime" => {}
                _ => unreachable!(),
            }
        });
        if guard == "ime" {
            rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
            rt.frame(0.);
        }
        rt.update(|s, tx| {
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Command('c'),
                    mods: ctrl_mods(),
                },
                tx,
            );
            s.controls
                .editor
                .set_test_now(t0 + Duration::from_millis(100));
            let _ = controls::editor_key(
                s,
                &KeyEvent {
                    key: Key::Command('c'),
                    mods: ctrl_mods(),
                },
                tx,
            );
        });
        if guard == "intent" {
            assert_eq!(
                rt.state.intent,
                Some(Intent::Send("pending".into())),
                "guard={guard}"
            );
        } else {
            assert!(rt.state.intent.is_none(), "guard={guard}");
        }
        if guard == "attachments" {
            assert_eq!(rt.state.ui.attachments, ["keep.md"], "附件不得被静默清空");
            assert_eq!(
                rt.state.controls.editor.notice(),
                Some(editor_ops::CTRL_C_ATTACHMENTS_NOTICE)
            );
        }
    }
}

#[test]
fn clear_last_inline_attachment_does_not_prompt_removal_or_exit() {
    let mut rt = dock_surface(960., 760., true, false);
    rt.update(|s, _| s.ui.files = vec!["笔记.md".into()]);
    click(&mut rt, "attachBtn");
    click(&mut rt, "picker-files");
    click(&mut rt, "picker-item-0");
    assert_eq!(rt.state.ui.attachments, ["笔记.md"]);
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.draft.text.is_empty());
    assert!(rt.state.ui.attachments.is_empty());
    assert!(rt.state.controls.editor.notice().is_none());
    assert!(rt.state.intent.is_none());
}

#[test]
fn editor_ctrl_z_windows_suspend_noop() {
    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    set_draft(&mut rt, "alpha beta", 10, 10);
    key(&mut rt, Key::Command('w'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alpha ");

    for key_ev in [
        Key::Command('z'),
        Key::Text("z".into()),
        Key::Text("\u{1a}".into()),
    ] {
        key(&mut rt, key_ev, ctrl_mods());
        assert_eq!(rt.state.draft.text, "alpha ");
        assert!(rt.state.intent.is_none());
        assert_eq!(
            rt.state.controls.editor.notice(),
            Some(editor_ops::SUSPEND_UNSUPPORTED_NOTICE)
        );
    }

    // Ctrl+- 与 Ctrl+_ 仍保持撤销语义，Ctrl+Shift+Z 仍保持重做。
    key(&mut rt, Key::Command('-'), ctrl_mods());
    assert_eq!(rt.state.draft.text, "alpha beta");
    key(&mut rt, Key::Command('z'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "alpha ");
    key(&mut rt, Key::Command('_'), ctrl_mods() | Mods::SHIFT);
    assert_eq!(rt.state.draft.text, "alpha beta");
}

#[test]
fn editor_focus_loss_clears_transient_state() {
    use std::time::{Duration, Instant};

    let mut rt = dock_surface(960., 760., true, false);
    click(&mut rt, "editor");
    let t0 = Instant::now();
    set_draft(&mut rt, "keep-recall", 11, 11);
    rt.update(|s, _| s.controls.editor.set_test_now(t0));
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert_eq!(rt.state.controls.editor.clear_recall.len(), 1);
    assert_eq!(
        rt.state.controls.editor.notice(),
        Some(editor_ops::CTRL_C_EXIT_NOTICE)
    );
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    assert!(rt.state.controls.editor.is_jump_armed());

    // 焦点移走时必须清理 jump 与 Ctrl+C 瞬态提示/计时，同时保留 clear_recall。
    rt.update(|_, tx| tx.focus("modelTrigger", true));
    rt.frame(0.);
    assert!(!rt.state.controls.editor_focus);
    assert!(!rt.state.controls.editor.is_jump_armed());
    assert!(rt.state.controls.editor.notice().is_none());
    assert_eq!(rt.state.controls.editor.clear_recall.len(), 1);

    // 重新聚焦后 100ms 内按一次 Ctrl+C 不得触发退出（计时已被失焦清理）。
    click(&mut rt, "editor");
    rt.update(|s, _| {
        s.controls
            .editor
            .set_test_now(t0 + Duration::from_millis(100))
    });
    key(&mut rt, Key::Command('c'), ctrl_mods());
    assert!(rt.state.intent.is_none());

    // 切到 read_only 卸载编辑框也必须触发失焦清理。
    key(&mut rt, Key::Text("]".into()), ctrl_mods());
    assert!(rt.state.controls.editor.is_jump_armed());
    rt.update(|s, _| s.read_only = true);
    rt.frame(0.);
    assert!(!rt.state.controls.editor_focus);
    assert!(!rt.state.controls.editor.is_jump_armed());
}
