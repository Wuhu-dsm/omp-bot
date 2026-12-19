//! 实际测量 Rune 命中和选区。测试只使用内部 Runtime 与内存剪贴板。
use super::*;
use rune::{Key, KeyEvent, Mods, PhysicalInput};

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
    rt.physical_key_input(
        PhysicalInput::Key {
            key: code,
            mods: Mods::NONE,
            pressed: true,
            repeat: true,
            text: None,
            consumed_mods: Mods::NONE,
        },
        KeyEvent {
            key,
            mods: Mods::NONE,
        },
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
