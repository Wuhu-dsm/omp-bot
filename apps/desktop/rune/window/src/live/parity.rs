//! 复用本机客户端的挂载和实现。这里的标题、上下文、对话仅为同输入界面对照样本。
use super::*;
use rune::{
    Cursor, Key, KeyEvent, Mods,
    tooling::headless::{HeadlessStepper, HeadlessStepperConfig},
};
use std::{
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

fn frame(chat: bool) -> Value {
    let mut nodes = vec![
        json!({"id":"editor","parent":"surface","k":"editor","p":{"text":"","sendable":true}}),
    ];
    let messages = [
        ("请算出 530 加 24 的结果，只回答数字。", "554"),
        ("把刚才的结果再加 7，只回答数字。", "561"),
        ("把上一个结果乘以 2，只回答数字。", "1122"),
    ];
    if chat {
        for (i, (user, answer)) in messages.iter().enumerate() {
            for (role, body) in [("user", user), ("assistant", answer)] {
                let id = format!("{role}-{i}");
                nodes.push(json!({"id":id,"k":"col","parent":"surface","p":{"role":format!("omp.{role}")}}));
                nodes.push(
                    json!({"id":format!("text-{id}"),"k":"md","parent":id,"p":{"text":body}}),
                );
            }
        }
    }
    json!({"op":"bind","s":1,"sf":"surface","binding":{"root":if chat{"current"}else{"new"},"window":"main","host":"loop","epoch":1},
        "model":"DeepSeek V4 Flash","cwd":"D:/isolated/workspace","permission":"免审批","usageToday":0,"git":false,
        "sessions":[{"id":"current","title":messages[0].0,"updated":SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64}],"nodes":nodes})
}

fn mounted() -> rune::Runtime<State> {
    mounted_frame(frame(true))
}

fn mounted_frame(initial: Value) -> rune::Runtime<State> {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                origin: super::Origin::Client,
                key: "main",
                ..Session::default()
            },
            ..State::default()
        },
        view,
        (960., 760.),
        rune::Env {
            system_dark: true,
            scale: 1.,
        },
    );
    rt.update(|s, tx| update(s, tx, initial));
    rt.frame(0.);
    rt
}

fn apply_batch(rt: &mut rune::Runtime<State>, ops: Value) {
    let n = rt.state.live.tree.last.unwrap();
    let msg = json!({"op":"patch","sf":"surface","binding":rt.state.live.binding,"from":n,"s":n+1,"ops":ops});
    rt.update(|s, tx| update(s, tx, msg));
    for _ in 0..12 {
        rt.frame(1. / 60.);
    }
    assert_eq!(rt.state.live.tree.last, Some(n + 1));
    assert!(rt.state.live.tree.effects.is_empty());
}

#[test]
fn focus_suspend_and_resume_do_not_send_or_overwrite_the_editor() {
    let mut rt = mounted();
    rt.update(|s, _| s.draft.replace_text("已输入"));
    apply_batch(&mut rt, json!([["focus", null]]));
    rt.update(|_, tx| assert_ne!(tx.focused(), Some("editor")));
    apply_batch(&mut rt, json!([["focus", "editor"]]));
    rt.update(|_, tx| assert_eq!(tx.focused(), Some("editor")));
    rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.);
    assert!(rt.state.draft.is_composing());
    apply_batch(&mut rt, json!([["focus", null]]));
    rt.update(|s, tx| {
        assert_eq!(tx.focused(), Some("editor"));
        assert!(s.draft.is_composing());
    });
    rt.ime(rune::Ime::Commit("你".into()));
    rt.frame(0.);
    let draft = rt.state.draft.text.clone();
    assert!(draft.contains('你'));
    apply_batch(&mut rt, json!([["suspend"], ["focus", "editor"]]));
    assert!(rt.state.read_only);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.frame(0.);
    assert!(rt.state.intent.is_none());
    apply_batch(&mut rt, json!([["resume"]]));
    assert!(!rt.state.read_only);
    assert_eq!(rt.state.draft.text, draft);
    assert!(rt.state.intent.is_none());
}

#[test]
fn mounted_scroll_and_reveal_are_once_only_and_use_the_actual_row() {
    fn offset(rt: &mut rune::Runtime<State>) -> f64 {
        let v = std::rc::Rc::new(std::cell::Cell::new(None));
        let out = v.clone();
        rt.update(|_, tx| {
            tx.read_scroll_offset("stream", move |_: &mut State, pos, _| {
                out.set(pos.map(|p| p.offset[1] as f64))
            })
        });
        rt.frame(0.);
        v.get().unwrap()
    }
    let mut initial = frame(true);
    let nodes = initial["nodes"].as_array_mut().unwrap();
    for (role, text) in [("user", "再加 8。"), ("assistant", "1130")] {
        let id = format!("{role}-3");
        nodes
            .push(json!({"id":id,"k":"col","parent":"surface","p":{"role":format!("omp.{role}")}}));
        nodes.push(json!({"id":format!("text-{id}"),"k":"md","parent":id,"p":{"text":text}}));
    }
    let mut rt = mounted_frame(initial);
    apply_batch(&mut rt, json!([["scroll", "user-1", "start"]]));
    let start = offset(&mut rt);
    assert!(start.abs() < 0.5, "滚动到顶部后偏移 {start}");
    apply_batch(
        &mut rt,
        json!([
            ["scroll", "user-1", "line-down"],
            ["scroll", "text-user-1", "line-down"]
        ]),
    );
    assert!((offset(&mut rt) - 2. * 20.44).abs() < 0.5);
    apply_batch(&mut rt, json!([["settle", "user-1"]]));
    assert!((offset(&mut rt) - 2. * 20.44).abs() < 0.5);
    apply_batch(&mut rt, json!([["reveal", "user-1", "start"]]));
    let top = rt.presented("stream").unwrap().0[1];
    let y = rt.presented("text-user-1").unwrap().0[1];
    assert!((y - top).abs() < 0.5, "首行 {y}，视口 {top}");
    apply_batch(&mut rt, json!([["reveal", "text-user-0", "nearest"]]));
    assert!(rt.presented("line-0").unwrap().0[1] >= top - 0.5);
    apply_batch(&mut rt, json!([["scroll", "user-1", "end"]]));
    let bottom = offset(&mut rt);
    assert!(bottom > 300.);
    apply_batch(&mut rt, json!([["scroll", "user-1", "page-up"]]));
    assert!(offset(&mut rt) < bottom - 200.);
    apply_batch(&mut rt, json!([["scroll", "user-1", "page-down"]]));
    assert!((offset(&mut rt) - bottom).abs() < 0.5);
    apply_batch(&mut rt, json!([["scroll", "user-1", "line-up"]]));
    assert!((offset(&mut rt) - bottom + 20.44).abs() < 0.5);
    // 软换行合并后的目标距列表起点还不足一屏，不能把视口移到内容之外。
    apply_batch(
        &mut rt,
        json!([
            ["text", "text-assistant-0", "append", "内容\n".repeat(32)],
            ["reveal", "text-assistant-1", "end"]
        ]),
    );
    assert!(offset(&mut rt).abs() < 0.5);
    let [_, y, _, height] = rt.presented("line-3").unwrap().0;
    let [_, start, _, room] = rt.presented("stream").unwrap().0;
    assert!(y >= start && y + height <= start + room);
    // 真正超过一屏时，同批增高前一条消息并要求行尾对齐。
    apply_batch(
        &mut rt,
        json!([
            [
                "text",
                "text-assistant-0",
                "replace",
                "较长的上一条消息".repeat(120)
            ],
            ["reveal", "text-assistant-1", "end"]
        ]),
    );
    let [_, y, _, height] = rt.presented("line-3").unwrap().0;
    let [_, start, _, room] = rt.presented("stream").unwrap().0;
    assert!(
        (y + height - start - room).abs() < 0.5,
        "行尾 {}，视口末尾 {}",
        y + height,
        start + room
    );
    assert!(rt.state.intent.is_none());
}

#[test]
fn native_answer_delta_matches_full_projection_even_in_mixed_batches() {
    let mut delta = mounted();
    let mut full = mounted();
    for ops in [
        json!([["text", "text-assistant-2", "append", "🙂新尾"]]),
        json!([["splice", "text-assistant-2", 4, 2, "中文"]]),
        json!([["set", "assistant-1", {"hidden":true}], ["text", "text-assistant-2", "append", "留"]]),
        json!([
            ["text", "text-assistant-1", "append", "隐藏"],
            ["text", "editor", "replace", "草稿回显"]
        ]),
        json!([
            ["del", "assistant-0"],
            ["text", "text-assistant-2", "replace", ""]
        ]),
    ] {
        let seq = delta.state.live.tree.last.unwrap();
        let patch = json!({"op":"patch","sf":"surface","binding":delta.state.live.binding,"from":seq,"s":seq+1,"ops":ops});
        delta.update(|s, tx| update(s, tx, patch.clone()));
        let mut force_full = patch;
        force_full["sync_draft"] = true.into();
        full.update(|s, tx| update(s, tx, force_full));
        assert_eq!(
            delta.state.live.timeline.messages(),
            full.state.live.timeline.messages()
        );
    }
    let (users, answers) = delta.state.live.timeline.messages();
    assert_eq!(users.len(), 3);
    assert!(answers.is_empty());
    let mut next = frame(true);
    next["binding"]["root"] = "another-root".into();
    delta.update(|s, tx| update(s, tx, next));
    assert_eq!(
        delta.state.live.timeline.messages().1,
        ["554", "561", "1122"]
    );
}

#[test]
fn code_scroll_reaches_the_last_column_clear_of_the_jump_button() {
    let mut rt = mounted();
    let line = format!("{}\n", "abcdefghij".repeat(12));
    let code = format!("```text\n{}```", line.repeat(80));
    apply_batch(
        &mut rt,
        json!([["text", "text-assistant-2", "replace", code]]),
    );
    let settle = |rt: &mut rune::Runtime<State>| {
        for _ in 0..16 {
            rt.frame(1. / 60.);
        }
    };
    for (width, scale) in [(960., 1.), (500., 1.5), (1440., 1.), (500., 1.)] {
        rt.set_viewport((width, 620.), scale);
        settle(&mut rt);
        let end = rt.scroll_max_f64("stream").unwrap().1;
        rt.update(|_, tx| tx.scroll_to_y_f64("stream", end - 300.));
        settle(&mut rt);
        let [button, y, _, h] = rt.presented("bottom").unwrap().0;
        let [x, top, w, height] = rt.presented("scroll").expect("代码横向视口").0;
        assert!(top <= y && top + height >= y + h);
        assert!(x + w <= button - 4., "代码右界 {}，箭头 {button}", x + w);
        let inset = rt.state.conversation_inset();
        let right = rt.presented("stream").unwrap().0;
        assert!((x + w - (right[0] + right[2] - inset.max(52.))).abs() <= 2.);
        let last = rt.scroll_max_f64("scroll").unwrap().0;
        assert!(last > 0.);
        rt.update(|_, tx| tx.scroll_to_x_f64("scroll", last));
        settle(&mut rt);
        assert_eq!(rt.scroll_offset_f64("scroll").unwrap().0, last);
        rt.update(|_, tx| tx.scroll_to_bottom_instant("stream"));
        settle(&mut rt);
        assert!(rt.find("bottom").is_none());
        assert_eq!(rt.scroll_offset_f64("scroll").unwrap().0, last);
        assert_eq!(rt.scroll_max_f64("scroll").unwrap().0, last);
        assert_eq!(rt.state.live.timeline.messages().1.last().unwrap(), &code);
    }
}

#[test]
fn native_search_keys_restore_or_keep_the_reader_without_editing_the_draft() {
    let mut rt = mounted();
    rt.update(|s, tx| {
        // The real mounted TSP remains in use. This isolated Runtime has no RPC pipe.
        s.live.origin = super::Origin::Harness;
        s.draft.replace_text("不能提交的原稿");
        tx.scroll_to_y("stream", 0.);
        tx.focus("editor", false);
    });
    rt.frame(0.);
    let op = |rt: &mut rune::Runtime<State>, key, mods| {
        rt.key(KeyEvent { key, mods });
        rt.frame(0.);
    };
    let search = |rt: &mut rune::Runtime<State>| {
        op(
            rt,
            Key::Text("/".into()),
            Mods {
                alt: true,
                ..Mods::NONE
            },
        );
        op(rt, Key::Text("旧查询".into()), Mods::NONE);
        op(rt, Key::Command('a'), Mods::CTRL);
        op(rt, Key::Text("561".into()), Mods::NONE);
        for _ in 0..15 {
            rt.frame(1. / 60.);
        }
        rt.update(|s, tx| {
            crate::shell::poll_reading(s, tx);
        });
        rt.frame(0.);
    };
    search(&mut rt);
    op(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(crate::shell::reading_status(&rt.state)["target"], "line-3");
    op(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    search(&mut rt);
    op(&mut rt, Key::Enter, Mods::CTRL);
    let status = crate::shell::reading_status(&rt.state);
    assert_eq!(status["open"], false);
    assert_eq!(status["target"], "line-3");
    assert_eq!(rt.presented_focus_key(), Some("stream"));
    assert_eq!(rt.state.draft.text, "不能提交的原稿");
    assert!(rt.state.intent.is_none());
}

#[test]
fn reading_counts_messages_not_parts_and_cycles_only_text_matches() {
    let mut initial = frame(true);
    let nodes = initial["nodes"].as_array_mut().unwrap();
    let content = nodes.iter_mut().find(|n| n["id"] == "text-assistant-0").unwrap();
    content["p"]["text"] = json!("长段落中有一处[历史链接](https://history.example.invalid/)。");
    nodes.push(json!({"id":"extra","k":"md","parent":"assistant-2","p":{"text":"第二段"}}));
    nodes.push(json!({"id":"tool","k":"tool","parent":"surface","p":{"name":"read","status":"done"}}));
    let mut rt = mounted_frame(initial);
    rt.update(|s, tx| {
        // 无 RPC 管道，用已挂载的正文和同名资料验证查询与视觉计数。
        s.live.origin = super::Origin::Harness;
        s.draft.replace_text("保留选区");
        s.draft.set_selection(0, "保留".len());
        tx.focus("editor", false);
    });
    rt.frame(0.);
    let key = |rt: &mut rune::Runtime<State>, key, mods| {
        rt.key(KeyEvent { key, mods });
        rt.frame(0.);
    };
    key(&mut rt, Key::Command('/'), Mods::ALT);
    key(&mut rt, Key::Text("历史链接".into()), Mods::NONE);
    for _ in 0..15 {
        rt.frame(1. / 60.);
    }
    rt.update(|s, tx| {
        crate::shell::poll_reading(s, tx);
    });
    rt.frame(0.);
    assert_eq!(crate::shell::reading_status(&rt.state)["matches"], 2);
    assert!(rt.elements().iter().any(|e| e.text.as_deref() == Some("6 条消息")));
    for (width, scale) in [(960., 1.), (500., 1.5), (450., 1.)] {
        rt.set_viewport((width, 620.), scale);
        rt.frame(0.);
        assert_eq!(rt.find("reading-total").is_some(), width > 450.);
        assert_eq!(rt.find("reading-find-keys").is_some(), width > 450.);
        key(&mut rt, Key::Enter, Mods::NONE);
        let [_, top, _, h] = rt.presented("reading-search-trail").unwrap().0;
        assert!(top + h <= rt.presented("stream").unwrap().0[1]);
        for target in ["reading-next", "reading-prev"] {
            crate::click(&mut rt, target);
            assert!(rt.elements().iter().any(|e| e.text.as_deref() == Some("1 / 1")));
            assert_eq!(crate::shell::reading_status(&rt.state)["target"], "line-1");
        }
        crate::click(&mut rt, "reading-return");
        assert_eq!(rt.presented_focus_key(), Some("reading-search-field"));
    }
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert_eq!(rt.state.draft.text, "保留选区");
    assert_eq!((rt.state.draft.anchor, rt.state.draft.focus), (0, "保留".len()));
    assert!(rt.state.intent.is_none());
}

#[test]
fn late_reply_never_replaces_newer_or_readonly_draft() {
    let mut s = State::default();
    s.live.origin = super::Origin::Client;
    s.live.editor = json!("editor");
    s.read_only = false;
    s.draft.replace_text("/ne");
    s.draft.set_caret(3);
    let edit = composer::edit_event(&s).unwrap();
    assert_eq!(edit["text"], "/ne");
    assert_eq!(edit["cursor"], 3);
    let response = json!({"text":"/new ","cursor":5});
    s.live.completing = Some(composer::Pending::capture(&s));
    s.draft.replace_text("/newer");
    composer::accept(&mut s, &response);
    assert_eq!(s.draft.text, "/newer");
    assert_eq!(composer::edit_event(&s).unwrap()["text"], "/newer");
    s.draft.replace_text("/ne");
    s.draft.set_caret(3);
    s.live.completing = Some(composer::Pending::capture(&s));
    s.draft.set_caret(1);
    composer::accept(&mut s, &response);
    assert_eq!((&*s.draft.text, s.draft.focus), ("/ne", 1));
    s.live.completing = Some(composer::Pending::capture(&s));
    s.draft.set_selection(0, 1);
    composer::accept(&mut s, &response);
    assert_eq!(s.draft.range(), (0, 1));
    s.draft.set_caret(3);
    s.live.completing = Some(composer::Pending::capture(&s));
    s.read_only = true;
    composer::accept(&mut s, &response);
    assert!(composer::edit_event(&s).is_none());
    s.read_only = false;
    composer::accept(&mut s, &response);
    assert_eq!(s.draft.text, "/ne");
    s.live.completing = Some(composer::Pending::capture(&s));
    composer::accept(&mut s, &response);
    assert_eq!(s.draft.text, "/new ");
    assert_eq!(s.draft.focus, 5);
    s.draft.undo();
    assert_eq!(s.draft.text, "/ne");
    assert!(s.intent.is_none());
}

#[test]
fn composer_welcome_slash_keeps_complete_rows_above_the_editor() {
    for (width, height) in [(1440., 880.), (960., 760.), (500., 620.)] {
        let mut rt = rune::Runtime::new(
            State {
                live: Session {
                    origin: super::Origin::Client,
                    key: "main".into(),
                    ..Default::default()
                },
                ..State::default()
            },
            view,
            (width, height),
            rune::Env {
                system_dark: true,
                scale: 1.,
            },
        );
        rt.update(|s, tx| {
            update(s, tx, frame(false));
            s.ui.collapsed = width < 850.;
            s.draft.replace_text("/");
            s.draft.set_caret(1);
            s.ui.editor_text = "/".into();
            s.ui.editor_cursor = 1;
            s.ui.completion = Some("list".into());
            s.ui.suggestions = (0..20)
                .map(|i| crate::shell::Suggestion {
                    id: format!("list/cmd{i}"),
                    label: format!("指令 {i}"),
                    ..Default::default()
                })
                .collect();
            tx.focus("editor", false);
        });
        for _ in 0..12 {
            rt.frame(1. / 60.);
        }
        let rect = |key: &str| {
            rt.presented(key)
                .unwrap_or_else(|| panic!("{width} 缺少 {key}"))
                .0
        };
        let [left, top, w, h] = rect("completion-list");
        let editor = rect("composer");
        assert_eq!(w, editor[2].min(680.));
        assert_eq!(left + w / 2., editor[0] + editor[2] / 2.);
        assert_eq!(h, 332.);
        assert!(
            top >= 44. && top + h + 4. == editor[1],
            "{width} {top} {h} {editor:?}"
        );
        for i in 0..10 {
            assert_eq!(
                rect(&format!("completion-{i}")),
                [left + 6., top + 6. + 32. * i as f32, w - 13., 32.]
            );
        }
        assert!(editor[1] + editor[3] <= height - 30.);
        for _ in 0..10 {
            rt.key(KeyEvent {
                key: Key::Down,
                mods: Mods::NONE,
            });
            rt.frame(1. / 60.);
        }
        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        let [_, y, _, row] = rt.presented("completion-10").unwrap().0;
        assert!(
            y >= top && y + row <= top + h,
            "{width} {top} {y} {row} {h}"
        );
        assert_eq!(rt.state.controls.highlighted, 10);
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "/");
        assert!(rt.state.intent.is_none());
    }
}

#[test]
fn bare_file_groups_preserve_host_order_and_caret() {
    let mut rt = mounted();
    rt.update(|s, tx| {
        s.draft.replace_text("@");
        s.draft.set_caret(1);
        tx.focus("editor", false);
    });
    apply_batch(
        &mut rt,
        json!([
            ["set","editor",{"text":"@","cursor":1}],
            ["add","result","surface",null,{"id":"result","k":"picker","p":{
                "role":"omp.mention-picker","modal":false,"anchor":{"caret":"editor"},"query":"",
                "scopes":[{"id":"files","label":"文件"}],
                "items":[{"id":"file:a","label":"a","facts":{"right":"recent"}},
                         {"id":"file:b","label":"b","facts":{"right":"recent"}},
                         {"id":"file:src/","label":"src/","facts":{"right":"dir"}}],
                "order":["file:a","file:b","file:src/"],"selected":"file:a"}}]
        ]),
    );
    let rect = |key| rt.presented(key).unwrap().0;
    let [x, y, w, h] = rect("completions");
    let composer = rect("composer");
    assert_eq!([x, y + h + 7., w], [composer[0], composer[1], composer[2]]);
    let first = rect("completion-0");
    let second = rect("completion-1");
    assert_eq!(first[1] + first[3], second[1]);
    assert_eq!(second[1] + second[3] + 30., rect("completion-2")[1]);
    let words: Vec<_> = rt.elements().into_iter().filter_map(|el| el.text).collect();
    assert_eq!(words.iter().filter(|s| s.as_str() == "项目目录").count(), 1);
    assert!(words.iter().any(|s| s == "最近打开"));
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    assert_eq!(rt.state.draft.text, "@");
    assert_eq!(rt.state.draft.range(), (1, 1));
    assert!(rt.state.intent.is_none());
}

#[test]
fn composer_empty_and_failed_queries_preserve_the_draft_and_only_retry_failures() {
    let mut rt = mounted();
    rt.update(|s, tx| {
        s.draft.replace_text("/zz");
        s.draft.set_caret(3);
        tx.focus("editor", false);
    });
    apply_batch(
        &mut rt,
        json!([
            ["set","editor",{"text":"/zz","cursor":3}],
            ["add","result","surface",null,{"id":"result","k":"picker","p":{
                "role":"omp.mention-picker","modal":false,"anchor":{"caret":"editor"},"items":[],"query":"/zz"}}]
        ]),
    );
    assert!(rt.find("completion-notice").is_some());
    assert!(rt.find("mention-scope-files").is_none());
    assert!(rt.find("completion-retry").is_none());
    for key in [Key::Tab, Key::Enter] {
        rt.key(KeyEvent {
            key,
            mods: Mods::NONE,
        });
        rt.frame(0.);
        assert!(rt.state.intent.is_none());
        assert_eq!(rt.state.draft.text, "/zz");
    }
    apply_batch(
        &mut rt,
        json!([["set","result",{"state":"error","actions":[{"id":"retry-completion"}]}]]),
    );
    let (x, y) = rt.find("completion-retry").unwrap();
    rt.pointer_move(x, y);
    rt.frame(0.);
    assert_eq!(rt.cursor(), Cursor::Pointer, "{x} {y}");
    rt.pointer_down(x, y);
    rt.frame(0.);
    assert_eq!(rt.presented_focus_key(), Some("editor"));
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action("retry-completion", "result".into()))
    );
    assert_eq!(rt.state.draft.text, "/zz");
}

#[test]
fn composer_prediction_keeps_its_preview_until_the_matching_receipt() {
    for (key, raw) in [(Key::Tab, "\t"), (Key::Right, "\x1b[C")] {
        let mut rt = mounted();
        let prefix = "检查𠀀";
        let mut message = frame(true);
        message["nodes"][0]["p"] =
            json!({"sendable":true, "text":prefix, "cursor":4, "ghost":"结果"});
        rt.update(|s, tx| {
            update(s, tx, message);
            s.draft.replace_text(prefix);
            s.draft.set_caret(prefix.len());
            tx.focus("editor", false);
        });
        rt.frame(0.);
        assert!(rt.find("composer-ghost").is_some());
        rt.key(KeyEvent {
            key,
            mods: Mods::NONE,
        });
        rt.frame(0.);
        assert_eq!(rt.state.intent, Some(Intent::Raw(raw.into())));
        assert_eq!(rt.state.draft.text, prefix);
        assert!(rt.find("composer-ghost").is_some());
        rt.update(|s, tx| {
            s.intent = None;
            s.live.completing = Some(composer::Pending::capture(s));
            let mut refreshed = frame(true);
            refreshed["binding"]["epoch"] = 2.into();
            refreshed["sync_draft"] = true.into();
            refreshed["nodes"][0]["p"] = json!({"sendable":true, "text":"检查𠀀结果", "cursor":6});
            update(s, tx, refreshed);
        });
        rt.frame(0.);
        assert_eq!(rt.state.draft.text, prefix);
        assert!(rt.find("composer-ghost").is_none());
        assert!(rt.state.intent.is_none());
    }
}

#[test]
fn first_frame_after_resize_uses_one_viewport() {
    for scale in [1., 1.5] {
        let mut rt = mounted();
        rt.update(|s, tx| {
            s.ui.overview = false;
            s.draft.replace_text("保留草稿");
            s.draft.set_selection(3, 9);
            tx.focus("editor", false);
        });
        rt.set_viewport((1440., 880.), scale);
        for _ in 0..16 {
            rt.frame(1. / 60.);
        }
        for width in [450., 850., 851., 600., 601., 1440.] {
            rt.set_viewport((width, 620.), scale);
            rt.frame(1. / 240.);
            let docked = width > 850.;
            let nav = if width == 1440. {
                264.
            } else if docked {
                252.
            } else {
                0.
            };
            let rail = rt.presented("sidebar");
            assert_eq!(
                rail.is_some(),
                docked,
                "{width}@{scale}, ui={}, rail={rail:?}, top={:?}, hit={:?}",
                rt.state.ui.width,
                rt.presented("top"),
                rt.find("sidebar")
            );
            assert!(rt.presented("dismiss-sidebar").is_none());
            assert_eq!(rt.presented("top").unwrap().0, [nav, 0., width - nav, 44.]);
            assert_eq!(
                rt.presented("body").unwrap().0,
                [nav, 44., width - nav, 546.]
            );
            assert_eq!(rt.find("width-handle").is_some(), docked);
            assert_eq!(rt.find("minimize").is_some(), width > 600.);
            assert!(rt.find("search").is_some() && rt.find("editor").is_some());
            assert_eq!(rt.state.draft.text, "保留草稿");
            assert_eq!(rt.state.draft.range(), (3, 9));
            assert!(rt.state.intent.is_none());
        }
    }
}

#[test]
fn side_questions_show_their_own_times_beside_copy_without_dating_an_older_import() {
    let mut rt = mounted();
    let stamp = 1_768_478_400_000_i64;
    rt.update(|s, tx| {
        side::snapshot(s, tx, &json!({
            "root":"current","model":"DeepSeek V4 Flash",
            "topics":[{"id":"topic","title":"问答","turn":"topic:2","turns":[
                {"question":"第一问","answer":"答一","status":"complete","createdAt":stamp},
                {"question":"再问","answer":"答二","status":"complete","createdAt":stamp+61_000},
                {"question":"导入的问题","answer":"答三","status":"complete"}
            ]}],
            "open":{"sequence":1,"id":"topic"}
        }));
    });
    for width in [960., 500.] {
        rt.set_viewport((width, 760.), 1.);
        for _ in 0..15 {
            rt.frame(1. / 60.);
        }
        let items = rt.elements();
        for (i, ms) in [stamp, stamp + 61_000].into_iter().enumerate() {
            let t = rune::LocalTime::at(ms);
            let expected = format!("{:02}:{:02}", t.hour, t.minute);
            let [x, y, _, h] = rt.presented(&format!("side-copy-q-{i}")).unwrap().0;
            let time = items.iter().find(|el| el.text.as_deref() == Some(&expected)).unwrap();
            assert!(time.rect[0] + time.rect[2] <= x);
            assert!(time.rect[1] >= y && time.rect[1] + time.rect[3] <= y + h);
        }
        assert!(items.iter().any(|el| el.text.as_deref() == Some("导入的问题")));
        let [_, y, _, h] = rt.presented("side-copy-q-2").unwrap().0;
        assert!(!items.iter().any(|el| el.rect[1] >= y && el.rect[1] < y + h
            && el.text.as_deref().is_some_and(|v| v.len() == 5 && v.contains(':'))));
    }
}

#[test]
fn split_title_leaves_room_for_the_session_and_keeps_the_side_draft() {
    let mut rt = mounted();
    rt.update(|s, tx| {
        s.draft.replace_text("主线草稿");
        side::snapshot(s, tx, &json!({
            "root":"current","canAsk":true,"model":"DeepSeek V4 Flash",
            "topics":[{"id":"topic","title":"旁支","turn":"topic:0",
                "turns":[{"question":"问题","answer":"回答","status":"complete"}]}],
            "open":{"sequence":1,"id":"topic"}
        }));
    });
    for _ in 0..3 {
        rt.frame(0.);
    }
    for width in [960., 656., 850., 851., 500., 1440.] {
        rt.set_viewport((width, 760.), 1.);
        rt.frame(1. / 240.);
        let rect = |id| rt.presented(id).unwrap().0;
        let tabs = rect("side-title-tabs");
        if !side::compact(&rt.state) {
            let title = rect("crumb-title");
            assert!(title[2] >= 32., "{width}: {title:?}");
            assert!(title[0] + title[2] <= rect("reading-search-trigger")[0]);
            assert!(rect("theme")[0] + 28. <= tabs[0]);
            assert_eq!(rt.find("crumb-divider").is_some(), width == 1440.);
        }
        let policy = rect("side-permission");
        let ring = rect("side-context");
        assert!(rect("side-model")[0] >= rect("side-drawer")[0]);
        assert!(policy[0] + policy[2] <= ring[0]);
        assert!(ring[0] + ring[2] <= rect("side-send")[0]);
        assert_eq!(rt.presented_focus_key(), Some("side-editor-topic"));
        assert_eq!(rt.state.draft.text, "主线草稿");
        assert!(rt.state.intent.is_none());
    }
}

#[test]
fn resize_preserves_queue_header_activation_and_draft() {
    let mut initial = frame(true);
    initial["queue"] = json!({"root":"current","running":true,
        "items":[{"id":"first","mode":"followUp","text":"下一条"}]});
    let mut rt = mounted_frame(initial);
    rt.update(|s, tx| {
        s.draft.replace_text("xyz");
        s.draft.set_selection(0, 2);
        tx.focus("queue-fold", true);
    });
    rt.frame(0.);
    for (width, height) in [(959., 760.), (959., 759.), (500., 620.), (1440., 880.)] {
        rt.set_viewport((width, height), 1.);
        rt.frame(1. / 240.);
        assert_eq!(rt.presented_focus_key(), Some("queue-fold"));
        for (key, expanded) in [(Key::Enter, false), (Key::Text(" ".into()), true)] {
            rt.key(KeyEvent { key, mods: Mods::NONE });
            if !expanded {
                rt.physical_key_input(
                    rune::PhysicalInput::Key {
                        key: rune::PhysicalKeyCode::Enter,
                        mods: Mods::NONE,
                        pressed: true,
                        repeat: true,
                        text: None,
                        consumed_mods: Mods::NONE,
                    },
                    KeyEvent { key: Key::Enter, mods: Mods::NONE },
                    None,
                );
            }
            for _ in 0..16 {
                rt.frame(1. / 60.);
            }
            assert_eq!(rt.find("queue-list").is_some(), expanded);
            assert_eq!(rt.presented_focus_key(), Some("queue-fold"));
            assert!(rt.find("usage-view").is_none());
            assert_eq!(rt.state.draft.text, "xyz");
            assert_eq!(rt.state.draft.range(), (0, 2));
            assert!(rt.state.intent.is_none());
        }
    }
}

#[test]
fn split_drag_and_keyboard_moves_keep_chat_and_draft() {
    let mut rt = mounted();
    rt.update(|s, _| s.draft.replace_text("草稿"));
    let (x, y) = rt.find("width-handle").unwrap();
    rt.pointer_move(x, y);
    assert_eq!(rt.cursor(), Cursor::ResizeEw);
    rt.pointer_down(x, y);
    rt.pointer_move(x + 48., y);
    rt.pointer_up(x + 48., y);
    rt.frame(0.05);
    assert_eq!(rt.state.ui.sidebar, 300.);
    rt.update(|_, tx| tx.focus("width-handle", true));
    rt.frame(0.1);
    for (key, mods, width) in [
        (Key::Left, Mods::SHIFT, 268.),
        (Key::Right, Mods::NONE, 276.),
        (Key::Home, Mods::NONE, 216.),
        (Key::End, Mods::NONE, 440.),
        (Key::Enter, Mods::NONE, 252.),
    ] {
        rt.key(KeyEvent { key, mods });
        rt.frame(0.1);
        assert_eq!(rt.state.ui.sidebar, width);
    }
    assert_eq!(rt.state.draft.text, "草稿");
    assert_eq!(rt.state.live.timeline.answers(), 3);
    assert!(rt.state.intent.is_none());
}

fn build(width: f32, height: f32, scale: f32) -> HeadlessStepper<State> {
    let mut spec = AppSpec::without_init("omp-bot", (width, height), view);
    spec.on_key = Some(crate::shell::key);
    let mut engine = crate::skin::app(spec, || State {
        live: Session {
            key: "main",
            origin: super::Origin::Client,
            ..Default::default()
        },
        read_only: true,
        ..Default::default()
    })
    .headless_stepper(HeadlessStepperConfig::default().dark(true).scale(scale))
    .unwrap();
    engine
        .runtime_mut()
        .update(|s, tx| update(s, tx, frame(false)));
    engine.step_frames(14).unwrap();
    engine
}

fn shot(e: &mut HeadlessStepper<State>, name: &str) {
    let dir = PathBuf::from(std::env::var_os("OMP_PROOF").expect("请指定本次 UI 实测输出目录"));
    let (pic, _) = e.step_and_read_rgba().unwrap();
    let out = rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap();
    std::fs::write(dir.join(format!("{name}.png")), out).unwrap();
    let mut positions = serde_json::Map::new();
    for key in [
        "sidebar",
        "new-chat",
        "session-current",
        "top",
        "toggle",
        "theme",
        "width-handle",
        "stream",
        "reading-rows",
        "text-user-2",
        "line-5",
        "receipt-5",
        "draft-slot",
        "composer",
        "editor",
        "send",
        "status",
        "memoryTrigger",
        "usageTrigger",
        "contextTrigger",
        "modelTrigger",
        "overview",
        "settings-panel",
        "setup-key",
        "setup-search",
        "setup-form",
        "setup-connect",
    ] {
        if let Some((bounds, _)) = e.runtime_mut().presented(key) {
            positions.insert(key.into(), json!(bounds));
        }
    }
    println!("{name} {}", Value::Object(positions.clone()));
    std::fs::write(
        dir.join(format!("{name}.json")),
        serde_json::to_vec_pretty(&positions).unwrap(),
    )
    .unwrap();
}

fn press(e: &mut HeadlessStepper<State>, key: &str) {
    let rt = e.runtime_mut();
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("找不到 {key}"));
    rt.pointer_move(x, y);
    assert_eq!(rt.cursor(), Cursor::Pointer, "{key} 缺少手形光标");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.pointer_move(1., 1.);
    e.step_frames(16).unwrap();
}

// dev c2fe659 的 DOMRect，按逻辑像素比较。文字宽度允许两套渲染器各自的亚像素舍入。
fn bounds(e: &mut HeadlessStepper<State>, key: &str, expected: [f32; 4]) {
    let actual = e
        .runtime_mut()
        .presented(key)
        .unwrap_or_else(|| panic!("丢失 {key}"))
        .0;
    for (a, b) in actual.iter().zip(expected) {
        assert!(
            (a - b).abs() <= 0.5,
            "{key} 实测 {actual:?}，dev {expected:?}"
        );
    }
}

fn close_overview(e: &mut HeadlessStepper<State>, w: f32) {
    assert!(e.runtime_mut().presented("session-overview").is_some());
    if w > 580. {
        press(e, "overview");
    } else {
        e.runtime_mut().key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        e.step_frames(16).unwrap();
    }
    assert!(!e.state().ui.overview);
    e.step_frames(20).unwrap();
    assert!(e.runtime_mut().presented("session-overview").is_none());
}

#[test]
fn usage_refresh_preserves_the_last_read_on_failure_and_rejects_a_closed_panel() {
    let mut rt = mounted();
    let settle = |rt: &mut rune::Runtime<State>| {
        for _ in 0..16 {
            rt.frame(1. / 60.);
        }
    };
    let request = |rt: &mut rune::Runtime<State>| {
        crate::click(rt, "usage-refresh");
        assert!(matches!(rt.state.intent, Some(Intent::Usage(_))));
        rt.state.live.set_awaiting();
    };
    let reply = |rt: &mut rune::Runtime<State>, ok: bool, rate: f64| {
        rt.update(|s, tx| {
            let ack = json!({"op":"ack","keep":true,"binding":s.live.binding,
                "accepted":ok,"result":{"rate":rate}});
            update(s, tx, ack);
        });
        settle(rt);
    };
    rt.update(|s, tx| {
        s.draft.replace_text("不要发送");
        crate::shell::show_usage(s, tx);
    });
    settle(&mut rt);
    request(&mut rt);
    reply(&mut rt, true, 31.);
    assert_eq!(rt.state.ui.status.rate(), Some(31.));
    assert!(rt.presented("usage-updated").is_some());
    request(&mut rt);
    reply(&mut rt, false, 56.);
    assert_eq!(rt.state.ui.status.rate(), Some(31.));
    assert!(rt.presented("usage-failed").is_some());
    request(&mut rt);
    crate::click(&mut rt, "status-close");
    settle(&mut rt);
    rt.update(crate::shell::show_usage);
    settle(&mut rt);
    reply(&mut rt, true, 98.);
    assert_eq!(rt.state.ui.status.rate(), Some(31.));
    assert!(rt.presented("usage-updated").is_none());
    rt.update(|s, _| s.read_only = true);
    settle(&mut rt);
    crate::click(&mut rt, "usage-refresh");
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.draft.text, "不要发送");
}

#[test]
fn status_items_do_not_take_over_the_entire_bar_or_submit_a_draft() {
    let mut rt = mounted();
    rt.update(|s, _| {
        s.ui.overview = false;
        s.draft = rune::TextEdit::new("未发送的草稿");
        s.ui.bind(&json!({
            "resources": {"rows": [[1,"window",12582912],[2,"omp",4194304]]},
            "status": {
                "context":{"used":250,"limit":1000,"threshold":800,"categories":[{"id":"user-messages","tokens":250}]},
                "session":{"input":200,"output":40,"total":240,"cacheRead":120,"cacheWrite":20,"cost":0.02,"requests":1},
                "models":[{"provider":"local","model":"reasoner","input":200,"output":40,"total":240,
                    "cacheRead":120,"cacheWrite":20,"cost":0.02,"requests":1}]
            }
        }));
    });
    let rest = |rt: &mut rune::Runtime<State>| {
        for _ in 0..24 {
            rt.frame(1. / 60.);
        }
    };
    rest(&mut rt);
    rt.pointer_move(800., 746.);
    assert_ne!(rt.cursor(), Cursor::Pointer);
    rt.pointer_down(800., 746.);
    rt.pointer_up(800., 746.);
    rest(&mut rt);
    assert!(!rt.state.ui.modal());
    for (key, panel) in [
        ("memoryTrigger", "memory-view"),
        ("usageTrigger", "usage-view"),
        ("contextTrigger", "context-view"),
    ] {
        let (x, y) = rt.find(key).unwrap();
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::Pointer);
        crate::click(&mut rt, key);
        rest(&mut rt);
        assert!(rt.presented(panel).is_some());
        if key == "usageTrigger" {
            crate::click(&mut rt, "usage-details");
            rest(&mut rt);
            assert!(rt.presented("usage-model-local-reasoner").is_some());
        }
        if key == "contextTrigger" {
            assert!(rt.presented("context-cell-0").is_some());
        }
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        rest(&mut rt);
        assert!(!rt.state.ui.modal());
        assert_eq!(rt.presented_focus_key(), Some(key));
    }
    rt.update(crate::shell::show_usage);
    rest(&mut rt);
    assert!(rt.presented("usage-view").is_some());
    assert_eq!(rt.state.draft.text, "未发送的草稿");
    assert!(rt.state.intent.is_none());
}

#[test]
#[ignore = "使用 OMP_PROOF 输出同尺寸 Rune 实际渲染"]
fn reference_frames() {
    for (name, w, h, scale) in [
        ("", 960., 760., 1.),
        ("wide-", 1280., 820., 1.),
        ("frozen-", 1440., 900., 1.),
        ("narrow-", 680., 540., 1.),
        ("scaled-", 960., 760., 1.5),
        ("compact-", 420., 560., 1.),
    ] {
        let mut e = build(w, h, scale);
        shot(&mut e, &format!("{name}welcome"));
        let (left, width, gap) = match w as u32 {
            1440 => (484., 736., 14.),
            1280 => (398., 736., 14.),
            960 => (272., 668., 14.),
            680 => (20., 640., 14.),
            420 => (10., 400., 10.),
            _ => unreachable!(),
        };
        let [x, y, size, height] = e.runtime_mut().presented("composer").unwrap().0;
        assert!((x - left).abs() < 1. && (size - width).abs() < 1.);
        assert!((height - 85.).abs() < 1. && y > 44. && y + height < h - 30.);
        let draft = [left, h - 30. - gap - 85., width, 85.];
        let nav = if w <= 850. {
            0.
        } else if w == 1440. {
            264.
        } else {
            252.
        };
        bounds(&mut e, "top", [nav, 0., w - nav, 44.]);
        let [mx, _, mw, _] = e.runtime_mut().presented("memoryTrigger").unwrap().0;
        let inset = if w <= 600. { 4. } else { 12. };
        bounds(&mut e, "status", [0., h - 30., mx + mw + inset, 30.]);
        for key in ["usageTrigger", "memoryTrigger"] {
            let [x, y, width, height] = e.runtime_mut().presented(key).unwrap().0;
            assert!(x >= 0. && x + width <= w && y >= h - 30. && y + height <= h);
            assert_eq!(height, 20.);
        }
        if nav > 0. {
            bounds(&mut e, "sidebar", [0., 0., nav, h]);
            bounds(&mut e, "new-chat", [12., 48., nav - 24., 36.]);
            bounds(&mut e, "width-handle", [nav - 4., 44., 9., h - 74.]);
        }
        if w <= 600. {
            bounds(&mut e, "search", [42., 8., 28., 28.]);
            bounds(&mut e, "theme", [w - 100., 8., 28., 28.]);
            bounds(&mut e, "maximize", [w - 64., 0., 32., 44.]);
            press(&mut e, "search");
            e.runtime_mut().paste("切换左侧栏");
            e.step_frames(16).unwrap();
            press(&mut e, "result-0");
        } else {
            press(&mut e, "toggle");
        }
        if nav == 0. {
            bounds(&mut e, "sidebar", [0., 44., (w * 0.84).min(282.), h - 74.]);
        }
        bounds(&mut e, "top", [0., 0., w, 44.]);
        if w <= 600. {
            assert_eq!(e.runtime_mut().presented_focus_key(), Some("sidebar"));
            e.runtime_mut().key(KeyEvent {
                key: Key::Escape,
                mods: Mods::NONE,
            });
            e.step_frame().unwrap();
            assert!(e.state().ui.collapsed);
            assert_eq!(e.runtime_mut().presented_focus_key(), Some("editor"));
            for key in ["sidebar", "dismiss-sidebar"] {
                assert!(
                    e.runtime_mut().presented(key).is_none(),
                    "{key} 不应保留退场帧"
                );
            }
            e.step_frames(15).unwrap();
            assert!(e.runtime_mut().presented("sidebar").is_none());
        } else {
            press(&mut e, "toggle");
        }
        bounds(&mut e, "top", [nav, 0., w - nav, 44.]);
        e.runtime_mut().update(|s, tx| update(s, tx, frame(true)));
        e.step_frames(18).unwrap();
        shot(&mut e, &format!("{name}overview"));
        close_overview(&mut e, w);
        shot(&mut e, &format!("{name}chat"));
        let bubble = e.runtime_mut().presented("text-user-2").unwrap().0;
        let stream = e.runtime_mut().presented("stream").unwrap().0;
        assert!(bubble[0] >= stream[0] && bubble[0] + bubble[2] <= stream[0] + stream[2] + 1.);
        assert!(bubble[1] >= 44. && bubble[1] + bubble[3] < draft[1]);
        bounds(&mut e, "composer", draft);
        let rt = e.runtime_mut();
        let [_, sy, _, sh] = rt.presented("stream").unwrap().0;
        let [_, by, _, bh] = rt.presented("text-user-2").unwrap().0;
        assert!(
            sy <= by && by + bh <= sy + sh,
            "最新问题必须完整显示在阅读区内"
        );
        let [mx, my, mw, mh] = rt.presented("modelTrigger").unwrap().0;
        let [px, _, pw, _] = rt.presented("permissionTrigger").unwrap().0;
        let [sx, sy, _, sh] = rt.presented("send").unwrap().0;
        let [cx, _, cw, _] = rt.presented("contextTrigger").unwrap().0;
        assert!(mx + mw <= px && px + pw <= cx && cx + cw <= sx && mw > 0.);
        assert!((my + mh / 2. - sy - sh / 2.).abs() <= 0.5);
        press(&mut e, "theme");
        shot(&mut e, &format!("{name}chat-light"));
        bounds(&mut e, "composer", draft);
        bounds(&mut e, "text-user-2", bubble);
        assert!(!e.state().ui.dark);
        assert_eq!(e.state().live.timeline.answers(), 3);
        assert!(e.state().intent.is_none());
        if w == 960. && scale == 1. {
            press(&mut e, "memoryTrigger");
            shot(&mut e, "memory-empty");
            press(&mut e, "status-close");
            press(&mut e, "usageTrigger");
            shot(&mut e, "usage-empty");
            press(&mut e, "status-close");
        }
        e.finish().unwrap();
    }
}

#[test]
fn setup_controls_match_dev_and_clear_secrets_on_exit() {
    for (prefix, width, height) in [("", 960., 760.), ("narrow-", 420., 680.)] {
        let mut spec = AppSpec::without_init("omp-bot", (width, height), view);
        spec.on_key = Some(crate::shell::key);
        let mut e = crate::skin::app(spec, || State {
            live: Session {
                key: "main",
                origin: super::Origin::Client,
                ..Default::default()
            },
            read_only: true,
            ..Default::default()
        })
        .headless_stepper(HeadlessStepperConfig::default().dark(true).scale(1.))
        .unwrap();
        e.runtime_mut().update(|s, tx| {
            update(
                s,
                tx,
                json!({
                    "op":"notice","readonly":true,"setup":true,"rev":0,"port":7863,
                    "model":"cn:deepseek-v4-flash","text":"请配置本机模型。"
                }),
            )
        });
        e.step_frames(16).unwrap();
        press(&mut e, "setup-open");
        if std::env::var_os("OMP_PROOF").is_some() {
            shot(&mut e, &format!("{prefix}providers"));
        }
        press(&mut e, "setup-custom");
        bounds(
            &mut e,
            "setup-key",
            if width > 720. {
                [258., 386.296875, 628., 34.]
            } else {
                [40., 479.296875, 340., 34.]
            },
        );
        let (x, y) = e.runtime_mut().find("setup-key").unwrap();
        let rt = e.runtime_mut();
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::Text);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.paste("temporary-fixture");
        e.step_frames(14).unwrap();
        assert!(e.runtime_mut().state.draft.text.is_empty());
        if std::env::var_os("OMP_PROOF").is_some() {
            shot(&mut e, &format!("{prefix}local-focus"));
        }
        let rt = e.runtime_mut();
        let (x, y) = rt.find("setup-connect").unwrap();
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::Pointer);
        press(&mut e, "setup-back");
        press(&mut e, "setup-custom");
        let rt = e.runtime_mut();
        let (x, y) = rt.find("setup-connect").unwrap();
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::NotAllowed);
        rt.update(|s, tx| update(s, tx, frame(false)));
        e.step_frames(16).unwrap();
        assert!(e.runtime_mut().state.live.setup.is_none());
        assert!(e.runtime_mut().find("setup-key").is_none());
        assert!(!e.runtime_mut().state.read_only);
    }
}

#[test]
fn client_agent_summary_is_readonly_and_bound_to_the_listed_root() {
    let mut rt = mounted();
    let binding = rt.state.live.binding.clone();
    let reply = |binding| json!({"op":"agents", "binding":binding, "entries":[{"id":"worker", "status":"idle"}]});
    let mut wrong = binding.clone();
    wrong["epoch"] = json!(2);
    rt.update(|s, tx| update(s, tx, reply(wrong)));
    assert!(rt.state.live.agents.is_empty());
    rt.update(|s, tx| update(s, tx, reply(binding)));
    assert_eq!(
        rt.state.live.agents.listed().collect::<Vec<_>>(),
        vec![("worker", "空闲")]
    );
    for _ in 0..12 {
        rt.frame(1. / 60.);
    }
    assert!(rt.find("open-agent-0").is_none());
    crate::click(&mut rt, "settings");
    for _ in 0..12 {
        rt.frame(1. / 60.);
    }
    crate::click(&mut rt, "page-8");
    for _ in 0..12 {
        rt.frame(1. / 60.);
    }
    assert!(rt.find("agent-0").is_some());
    assert!(rt.find("supplement").is_none());
    assert!(rt.find("send-agent").is_none());
    rt.update(|s, tx| update(s, tx, frame(false)));
    assert!(rt.state.live.agents.is_empty());
}

#[test]
fn viewport_tracks_click_resize_visibility_and_recovers_once() {
    let mut rt = mounted();
    let take = || viewport::EVENTS.with(|x| std::mem::take(&mut *x.borrow_mut()));
    take();
    viewport::poll(&mut rt.state, true);
    let initial = take();
    assert_eq!(initial.len(), 2);
    let cols = initial[0]["event"]["cols"].as_u64().unwrap();
    assert!(cols > 0);
    assert_eq!(initial[1]["event"]["visible"], true);
    viewport::poll(&mut rt.state, true);
    assert!(take().is_empty());
    rt.state.ui.width = 420.;
    viewport::poll(&mut rt.state, false);
    viewport::poll(&mut rt.state, false);
    viewport::poll(&mut rt.state, true);
    let resized = take();
    assert_eq!(resized.len(), 3);
    assert!(resized[0]["event"]["cols"].as_u64().unwrap() < cols);
    assert_eq!(resized[1]["event"]["visible"], false);
    assert_eq!(resized[2]["event"]["visible"], true);
    apply_batch(&mut rt, json!([["focus", null]]));
    assert!(!rt.state.controls.editor_focus);
    let (x, y) = rt.find("editor").unwrap();
    for _ in 0..2 {
        rt.pointer_move(x, y);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.);
    }
    assert!(rt.state.controls.editor_focus);
    let events = take();
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["event"],
        json!({"ev":"focus","sf":"surface","id":"editor"})
    );
    rt.state.draft.replace_text("保留未发送草稿");
    let gap = json!({"op":"patch","sf":"surface","binding":rt.state.live.binding,"from":5,"s":6,"ops":[]});
    rt.update(|s, tx| update(s, tx, gap));
    assert!(rt.state.read_only && rt.state.intent.is_none());
    let missing = take();
    assert_eq!(missing.len(), 1);
    assert_eq!(missing[0]["seq"], 6);
    assert_eq!(
        missing[0]["event"],
        json!({"ev":"gone","sf":"surface","ids":["surface"]})
    );
    let mut full = frame(true);
    full["s"] = 7.into();
    rt.update(|s, tx| update(s, tx, full));
    assert!(!rt.state.read_only);
    assert_eq!(rt.state.draft.text, "保留未发送草稿");
    assert!(rt.state.live.notice.is_empty() && rt.state.intent.is_none() && take().is_empty());
}

#[test]
fn update_choices_follow_the_mounted_page_and_never_commit_on_navigation() {
    let spec = AppSpec::without_init("omp-bot", (420., 680.), crate::view);
    let mut e = crate::skin::app(spec, State::default)
        .headless_stepper(HeadlessStepperConfig::default().dark(true))
        .unwrap();
    let notice =
        json!({"op":"notice","readonly":true,"setup":true,"rev":0,"port":7863,"model":"test"});
    e.runtime_mut().update(|s, tx| {
        s.live.origin = super::Origin::Client;
        s.read_only = true;
        update(s, tx, notice);
    });
    e.step_frames(14).unwrap();
    press(&mut e, "setup-open");
    let page = json!({"op":"setup","rev":3,"page":"updates","names":["auto","notify"],"selected":"notify","step":3,"steps":3});
    e.runtime_mut().update(|s, tx| update(s, tx, page.clone()));
    e.step_frames(16).unwrap();
    for name in ["auto", "notify", "skip", "cancel"] {
        let id = format!("setup-{name}");
        let (x, y) = e
            .runtime_mut()
            .find(&id)
            .unwrap_or_else(|| panic!("丢失 {id}"));
        e.runtime_mut().pointer_move(x, y);
        assert_eq!(e.runtime_mut().cursor(), Cursor::Pointer);
    }
    for (key, target) in [
        (Key::Up, "auto"),
        (Key::Up, "notify"),
        (Key::Text("1".into()), "auto"),
        (Key::Text("2".into()), "notify"),
        (Key::Down, "auto"),
    ] {
        e.runtime_mut().key(KeyEvent {
            key,
            mods: Mods::NONE,
        });
        e.step_frames(5).unwrap();
        let expected = format!("setup-{target}");
        e.runtime_mut().update(|s, tx| {
            assert_eq!(tx.focused(), Some(expected.as_str()));
            let state = s.live.setup.as_ref().unwrap().status();
            assert_eq!(state["selected"], target);
            assert_eq!(state["busy"], false);
            assert!(s.intent.is_none() && s.draft.text.is_empty());
        });
    }
    e.runtime_mut().update(|s, tx| update(s, tx, page.clone()));
    assert_eq!(
        e.state().live.setup.as_ref().unwrap().status()["selected"],
        "auto"
    );
    if std::env::var_os("OMP_PROOF").is_some() {
        shot(&mut e, "narrow-updates");
    }
    e.runtime_mut().key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    e.step_frames(3).unwrap();
    assert_eq!(
        e.state().live.setup.as_ref().unwrap().status()["busy"],
        true
    );
    for (rev, names, selected) in [
        (4, json!(["auto", "unknown"]), "auto"),
        (5, json!(["auto", "notify"]), "unknown"),
        (6, json!([]), "notify"),
    ] {
        let mut msg = page.clone();
        msg["rev"] = rev.into();
        msg["names"] = names;
        msg["selected"] = selected.into();
        e.runtime_mut().update(|s, tx| update(s, tx, msg));
        e.step_frames(12).unwrap();
        assert!(e.runtime_mut().find("setup-skip").is_some());
        assert!(e.runtime_mut().find("setup-auto").is_none());
        assert!(e.runtime_mut().find("setup-notify").is_none());
    }
    e.finish().unwrap();
}

#[test]
fn readonly_transfer_unmounts_editor_without_exit_ghost() {
    let mut rt = mounted();
    rt.update(|s, _| s.draft.replace_text("接手窗口的草稿"));
    crate::click(&mut rt, "editor");
    rt.frame(0.0);
    assert!(rt.presented("editor").is_some());
    let mut transfer = frame(true);
    transfer["binding"]["window"] = "second".into();
    rt.update(|s, tx| update(s, tx, transfer));
    rt.frame(0.0);
    assert!(rt.state.read_only);
    assert!(
        rt.presented("editor").is_none(),
        "readonly transfer left exiting editor ghost: {:?}",
        rt.presented("editor")
    );
}
