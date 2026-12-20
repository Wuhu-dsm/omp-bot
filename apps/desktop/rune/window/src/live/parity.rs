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
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                client: true,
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
    rt.update(|s, tx| update(s, tx, frame(true)));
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
    let mut rt = mounted();
    apply_batch(&mut rt, json!([["scroll", "user-1", "start"]]));
    assert!(offset(&mut rt).abs() < 0.5);
    apply_batch(
        &mut rt,
        json!([
            ["scroll", "user-1", "line-down"],
            ["scroll", "text-user-1", "line-down"]
        ]),
    );
    assert!((offset(&mut rt) - 50.4).abs() < 0.5);
    apply_batch(&mut rt, json!([["settle", "user-1"]]));
    assert!((offset(&mut rt) - 50.4).abs() < 0.5);
    apply_batch(&mut rt, json!([["reveal", "user-1", "start"]]));
    let top = rt.presented("stream").unwrap().0[1];
    let y = rt.presented("line-2").unwrap().0[1];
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
    assert!((offset(&mut rt) - bottom + 25.2).abs() < 0.5);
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
fn late_reply_never_replaces_newer_or_readonly_draft() {
    let mut s = State::default();
    s.live.client = true;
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
    for (width, height, count) in [(1440., 880., 13), (960., 760., 13), (500., 620., 10)] {
        let mut rt = rune::Runtime::new(
            State {
                live: Session {
                    client: true,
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
        let [_, top, _, h] = rect("completion-list");
        let [_, y, _, row] = rect(&format!("completion-{}", count - 1));
        let editor = rect("composer");
        assert_eq!(row, 28.);
        assert!(
            top >= 38. && top + h + 6. <= editor[1],
            "{width} {top} {h} {editor:?}"
        );
        assert!(y + row <= top + h && h < (count + 1) as f32 * row);
        assert!(editor[1] + editor[3] <= height - 26.);
        assert_eq!(rt.presented_focus_key(), Some("editor"));
    }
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
    assert_eq!(rt.state.ui.sidebar, 316.);
    rt.update(|_, tx| tx.focus("width-handle", true));
    rt.frame(0.1);
    for (key, mods, width) in [
        (Key::Left, Mods::SHIFT, 284.),
        (Key::Right, Mods::NONE, 292.),
        (Key::Home, Mods::NONE, 216.),
        (Key::End, Mods::NONE, 440.),
        (Key::Enter, Mods::NONE, 268.),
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
    let mut engine = App::new_with(spec, || State {
        live: Session {
            key: "main",
            client: true,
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
        "latest",
        "text-user-2",
        "line-5",
        "receipt-5",
        "draft-slot",
        "composer",
        "editor",
        "send",
        "status",
        "workerPoolBtn",
        "quotaTrigger",
        "todayTokenBtn",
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
fn status_items_do_not_take_over_the_entire_bar_or_submit_a_draft() {
    let mut rt = mounted();
    rt.update(|s, _| {
        s.ui.overview = false;
        s.draft = rune::TextEdit::new("未发送的草稿");
        s.ui.bind(&json!({"memoryPercent": 5., "resources": {
            "physical": 1000, "rows":[[1,"window",10],[2,"omp",40]]
        }}));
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
        ("workerPoolBtn", "resource-view"),
        ("quotaTrigger", "quota-view"),
    ] {
        let (x, y) = rt.find(key).unwrap();
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::Pointer);
        crate::click(&mut rt, key);
        rest(&mut rt);
        assert!(rt.presented(panel).is_some());
        if key == "workerPoolBtn" {
            assert!(rt.find("pid-1").unwrap().1 > rt.find("pid-2").unwrap().1);
            crate::click(&mut rt, "memory-sort");
            rest(&mut rt);
            assert!(rt.find("pid-1").unwrap().1 < rt.find("pid-2").unwrap().1);
        }
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        rest(&mut rt);
        assert!(!rt.state.ui.modal());
        assert_eq!(rt.presented_focus_key(), Some(key));
    }
    crate::click(&mut rt, "todayTokenBtn");
    rest(&mut rt);
    assert!(rt.state.ui.modal());
    assert_eq!(rt.state.draft.text, "未发送的草稿");
    assert!(rt.state.intent.is_none());
}

#[test]
#[ignore = "使用 OMP_PROOF 输出同尺寸 Rune 实际渲染"]
fn reference_frames() {
    for (name, w, h, scale) in [
        ("", 960., 760., 1.),
        ("wide-", 1280., 820., 1.),
        ("narrow-", 680., 540., 1.),
        ("scaled-", 960., 760., 1.5),
        ("compact-", 420., 560., 1.),
    ] {
        let mut e = build(w, h, scale);
        shot(&mut e, &format!("{name}welcome"));
        let (welcome, latest, bubble, draft) = match w as u32 {
            1280 => (
                [354., 332.8, 840., 146.],
                [354., 74., 840., 570.],
                [920.8, 74., 273.2, 49.7],
                [354., 680., 840., 100.],
            ),
            960 => (
                [292.9, 304.8, 642.2, 146.],
                [314., 74., 600., 510.],
                [640.8, 74., 273.2, 49.7],
                [296.8, 620., 634.4, 100.],
            ),
            680 => (
                [24.5, 201.8, 631.1, 146.],
                [46., 74., 588., 295.],
                [360.8, 74., 273.2, 49.7],
                [14., 405., 652., 100.],
            ),
            420 => (
                [16., 211.1, 388., 146.],
                [30., 74., 360., 315.],
                [122.8, 74., 267.2, 47.7],
                [10., 425., 400., 100.],
            ),
            _ => unreachable!(),
        };
        bounds(&mut e, "draft-slot", welcome);
        bounds(&mut e, "top", [0., 0., w, 38.]);
        bounds(&mut e, "status", [0., h - 26., w, 26.]);
        let small = w <= 540.;
        bounds(
            &mut e,
            "workerPoolBtn",
            [if small { 4. } else { 12. }, h - 22.5, 73.5, 20.],
        );
        bounds(
            &mut e,
            "todayTokenBtn",
            [if small { 134. } else { 183. }, h - 22.5, 57.4, 20.],
        );
        if w > 850. {
            bounds(&mut e, "sidebar", [0., 38., 268., h - 64.]);
        }
        e.runtime_mut().update(|s, tx| update(s, tx, frame(true)));
        e.step_frames(18).unwrap();
        shot(&mut e, &format!("{name}overview"));
        close_overview(&mut e, w);
        shot(&mut e, &format!("{name}chat"));
        bounds(&mut e, "latest", latest);
        bounds(&mut e, "text-user-2", bubble);
        bounds(&mut e, "draft-slot", draft);
        let rt = e.runtime_mut();
        let [mx, my, mw, mh] = rt.presented("modelTrigger").unwrap().0;
        let [px, _, pw, _] = rt.presented("permissionTrigger").unwrap().0;
        let [sx, sy, _, sh] = rt.presented("send").unwrap().0;
        assert!(px + pw <= mx && mx + mw <= sx && mw > 0.);
        assert!((my + mh / 2. - sy - sh / 2.).abs() <= 0.5);
        press(&mut e, "theme");
        shot(&mut e, &format!("{name}chat-light"));
        bounds(&mut e, "draft-slot", draft);
        bounds(&mut e, "text-user-2", bubble);
        assert!(!e.state().ui.dark);
        assert_eq!(e.state().live.timeline.answers(), 3);
        assert!(e.state().intent.is_none());
        if w == 960. && scale == 1. {
            press(&mut e, "workerPoolBtn");
            shot(&mut e, "memory-empty");
            press(&mut e, "status-close");
            press(&mut e, "quotaTrigger");
            shot(&mut e, "quota-empty");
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
        let mut e = App::new_with(spec, || State {
            live: Session {
                key: "main",
                client: true,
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
    let mut e = App::new_with(spec, State::default)
        .headless_stepper(HeadlessStepperConfig::default().dark(true))
        .unwrap();
    let notice =
        json!({"op":"notice","readonly":true,"setup":true,"rev":0,"port":7863,"model":"test"});
    e.runtime_mut().update(|s, tx| {
        s.live.client = true;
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
