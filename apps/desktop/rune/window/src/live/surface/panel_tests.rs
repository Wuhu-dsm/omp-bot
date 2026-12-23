use crate::{
    Intent, State,
    live::{Session, update},
    view,
};
use rune::{App, AppSpec, Cursor, Key, KeyEvent, Mods, tooling::headless::HeadlessStepperConfig};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[test]
fn mounted_inputs_recheck_ancestors_siblings_and_request_identity() {
    let mut s = State {
        live: Session {
            key: "main",
            origin: crate::live::Origin::Client,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut frame = json!({"op":"bind","sf":"s","s":1,"models":["a","b"],
    "binding":{"window":"main","approval":"","root":"r","host":"h","epoch":"1"},
    "nodes":[
        {"id":"group","k":"col","parent":"s","p":{}},
        {"id":"edit","k":"editor","parent":"group","p":{"sendable":true,"text":"/"}},
        {"id":"model","k":"text","parent":"group","p":{"role":"omp.composer.model","actions":{"click":"status.model"}}},
        {"id":"picker","k":"picker","parent":"group","p":{"noun":"models","items":[{"id":"localtest/a","disabled":"不可选"},{"id":"localtest/b"}]}},
        {"id":"popup","k":"overlay","parent":"group","p":{"role":"omp.autocomplete"}},
        {"id":"col","k":"col","parent":"popup"},
        {"id":"list","k":"list","parent":"col"},
        {"id":"list/new","k":"item","parent":"list","p":{"busy":true}},
        {"id":"list/q","k":"item","parent":"list"},
        {"id":"request/once","k":"col","parent":"group","p":{"role":"omp.approval"}},
        {"id":"no","k":"button","parent":"request/once","p":{"actions":{"click":"deny"}}},
        {"id":"yes","k":"row","parent":"request/once","p":{"disabled":true,"actions":{"click":"approve"}}}
    ]});
    s.draft.replace_text("保留草稿");
    for denied in [
        json!({"hidden":true}),
        json!({"readonly":true}),
        json!({"busy":true}),
        json!({"disabled":"暂不可用"}),
    ] {
        frame["nodes"][0]["p"] = denied;
        super::bind(&mut s, &frame).unwrap();
        assert!(s.live.editor.is_null() && s.ui.model_picker.is_none());
        assert!(s.ui.completion.is_none() && s.ui.suggestions.is_empty());
        assert!(s.action_target("status.model").is_none() && !s.show_approval);
        crate::controls::send(&mut s);
        assert!(s.intent.is_none());
    }
    frame["nodes"][0]["p"] = json!({"busy":false});
    super::bind(&mut s, &frame).unwrap();
    assert_eq!(s.live.editor, "edit");
    assert_eq!(s.action_target("status.model"), Some("model"));
    assert_eq!(s.ui.models, ["localtest/b"]);
    assert_eq!(s.ui.suggestions.len(), 1);
    assert_eq!(s.ui.suggestions[0].id, "list/q");
    assert!(!s.show_approval);
    frame["binding"]["approval"] = "once".into();
    super::bind(&mut s, &frame).unwrap();
    assert!(s.show_approval);
    assert_eq!(
        crate::controls::options(&s)
            .map(|(key, _)| key)
            .collect::<Vec<_>>(),
        ["deny"]
    );
    frame["nodes"][10]["p"]["busy"] = true.into();
    super::bind(&mut s, &frame).unwrap();
    assert!(s.read_only && !s.show_approval);
    frame["nodes"][10]["p"]["busy"] = false.into();
    frame["nodes"].as_array_mut().unwrap().push(json!({
        "id":"wait","parent":"s","k":"card","p":{"role":"omp.hook.loader","busy":true}
    }));
    super::bind(&mut s, &frame).unwrap();
    assert!(!s.show_approval && s.ui.model_picker.is_none() && s.live.editor.is_null());
    assert_eq!(s.draft.text, "保留草稿");
}

#[test]
fn disabled_stop_never_becomes_send_and_an_independent_stop_remains_clickable() {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ..Default::default()
        },
        view,
        (960., 760.),
        rune::Env::new(true, 1.),
    );
    let mut frame = json!({"op":"bind","sf":"s","s":1,"binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[{"id":"edit","parent":"s","k":"editor","p":{"sendable":true}},
        {"id":"stop","parent":"s","k":"text","p":{"role":"omp.composer.stop","busy":true,"actions":{"click":"interrupt"}}},
        {"id":"fallback","parent":"s","k":"text","p":{"role":"omp.working.stop","hidden":true,"actions":{"click":"interrupt"}}}]});
    for enabled in [false, true] {
        frame["nodes"][0]["p"]["readonly"] = enabled.into();
        frame["nodes"][2]["p"]["hidden"] = (!enabled).into();
        rt.update(|s, tx| {
            s.ui.overview = false;
            s.draft.replace_text("保留草稿");
            update(s, tx, frame.clone());
        });
        rt.frame(0.);
        let (x, y) = rt.find("send").unwrap();
        rt.pointer_move(x, y);
        assert_eq!(
            rt.cursor(),
            if enabled {
                Cursor::Pointer
            } else {
                Cursor::Default
            }
        );
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.);
        assert_eq!(
            rt.state.intent.take(),
            enabled.then(|| Intent::Action("interrupt", "fallback".into()))
        );
        assert_eq!(rt.state.draft.text, "保留草稿");
    }
}

#[test]
fn panel_controls_never_send_a_draft_or_rebind_a_stale_press() {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ..Default::default()
        },
        view,
        (960., 760.),
        rune::Env::new(true, 1.),
    );
    let mut frame = json!({"op":"bind","sf":"s","s":1,"binding":{"root":"test","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[{"id":"editor","parent":"s","k":"editor","p":{"sendable":true}},
        {"id":"wait","parent":"s","k":"card","p":{"role":"omp.hook.loader"}},
        {"id":"status","parent":"wait","k":"text","p":{"text":"正在处理"}}]});
    rt.update(|s, tx| {
        s.ui.overview = false;
        s.draft.replace_text("保留草稿");
        update(s, tx, frame.clone());
        crate::controls::send(s);
        assert!(s.intent.is_none());
        assert!(s.live.editor.is_null());
    });
    rt.frame(0.);
    let (x, y) = rt.find("loader-cancel").unwrap();
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    frame["binding"]["epoch"] = json!("2");
    rt.update(|s, tx| update(s, tx, frame.clone()));
    rt.frame(0.);
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert!(rt.state.intent.is_none());
    let escape = KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    };
    rt.update(|s, tx| {
        s.ui.search_menu = Some(true);
        assert!(!super::panel_key(s, &escape, tx));
        s.ui.search_menu = None;
        assert!(super::panel_key(s, &escape, tx));
        assert!(matches!(s.intent, Some(Intent::Panel(_))));
        frame["binding"]["window"] = json!("other");
        update(s, tx, frame.clone());
        assert!(s.read_only && s.intent.is_none());
        super::panel_key(s, &escape, tx);
        assert!(s.intent.is_none());
        assert_eq!(s.draft.text, "保留草稿");
    });
}

/// OMP 子进程等候 Rune 回传操作，再从更新后的 TSP 状态生成下一帧。
#[test]
#[ignore = "从 M0_ROOT 载入锁定版 OMP，在 OMP_PROOF 输出 Rune 截图及回调记录"]
fn mounted_panel_frames() {
    let out =
        PathBuf::from(std::env::var_os("OMP_PROOF").expect("请指定截图输出目录")).join("panels");
    let home = out.join("isolated");
    fs::create_dir_all(&home).unwrap();
    let package = PathBuf::from(std::env::var_os("M0_ROOT").expect("请指定发行包中的 omp 目录"));
    let project = Path::new(file!()).canonicalize().unwrap();
    let script = project
        .ancestors()
        .nth(8)
        .unwrap()
        .join("scripts/prove_panels.mts");
    let mut child = Command::new("bun")
        .arg("--no-install")
        .arg(script)
        .env("NODE_PATH", package.join("node_modules"))
        .env("HOME", &home)
        .env("USERPROFILE", &home)
        .env("APPDATA", &home)
        .env("LOCALAPPDATA", &home)
        .env("PI_CODING_AGENT_DIR", home.join(".omp"))
        .current_dir(&home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let output = BufReader::new(child.stdout.take().unwrap());
    let mut spec = AppSpec::without_init("omp-bot", (960., 760.), view);
    spec.on_key = Some(crate::shell::key);
    let mut e = App::new_with(spec, || State {
        live: Session {
            key: "main",
            origin: crate::live::Origin::Client,
            ..Default::default()
        },
        read_only: true,
        ..State::default()
    })
    .headless_stepper(HeadlessStepperConfig::default().dark(true))
    .unwrap();
    let mut checks = vec![];
    let mut log = fs::File::create(out.join("actions.jsonl")).unwrap();
    for line in output.lines() {
        let mut packet: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if let Some(name) = packet["checked"].as_str() {
            checks.push(name.to_owned());
            writeln!(log, "{packet}").unwrap();
            continue;
        }
        let mut frame = packet["frame"].take();
        let name = packet["sample"].as_str().unwrap();
        frame["model"] = json!("本机模型");
        frame["sessions"] = json!([{"id":"test","title":"隔离会话","updated":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64}]);
        let kinds: Vec<_> = frame["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| (&n["k"], &n["p"]["role"]))
            .collect();
        writeln!(log, "{}", json!({"case":name,"nodes":kinds})).unwrap();
        if name == "error-open" {
            let mut busy = frame.clone();
            let dismiss = busy["nodes"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|n| n["p"]["actions"]["click"] == "dismiss")
                .unwrap();
            dismiss["p"]["busy"] = true.into();
            e.runtime_mut().update(|s, tx| update(s, tx, busy));
            e.step_frames(20).unwrap();
            let rt = e.runtime_mut();
            let (x, y) = rt.find("error-dismiss").unwrap();
            rt.pointer_move(x, y);
            assert_eq!(rt.cursor(), Cursor::Default);
            rt.pointer_down(x, y);
            rt.pointer_up(x, y);
            rt.frame(0.);
            assert!(rt.state.intent.is_none());
            let (pic, _) = e.step_and_read_rgba().unwrap();
            fs::write(
                out.join("error-busy.png"),
                rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
            )
            .unwrap();
        }
        e.runtime_mut().update(|s, tx| update(s, tx, frame));
        e.step_frames(20).unwrap();
        if name == "advisor" {
            let rt = e.runtime_mut();
            let (x, y) = rt.find("fold-main/0").unwrap();
            assert!(rt.presented("session-overview").is_some());
            rt.pointer_move(x, y);
            rt.pointer_down(x, y);
            rt.pointer_up(x, y);
            rt.frame(0.);
            assert!(rt.state.intent.is_none(), "不可穿透概览触发顾问折叠");
            rt.key(KeyEvent {
                key: Key::Escape,
                mods: Mods::NONE,
            });
            e.step_frames(20).unwrap();
            assert!(!e.state().ui.overview);
        }
        let (pic, _) = e.step_and_read_rgba().unwrap();
        fs::write(
            out.join(format!("{name}.png")),
            rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
        )
        .unwrap();
        let rt = e.runtime_mut();
        assert!(rt.state.intent.is_none(), "{name}");
        let rows = rt.state.live.timeline.rows.borrow();
        assert_eq!(rt.state.live.timeline.answers(), 0);
        let key = match name {
            "advisor" | "advisor-open" => {
                assert!(rt.find("line-0").is_some());
                "fold-main/0"
            }
            "skill" | "skill-open" => "fold-main/0/prompt",
            "error" => "error-details",
            "error-open" => "error-dismiss",
            "pause" => "pauseToggleBtn",
            "loader" => "loader-cancel",
            "single" | "update" | "failed" | "toast" => {
                if name == "single" {
                    assert!(rt.find("line-0").is_some() && rt.find("fold-main/0").is_none());
                } else if name == "toast" {
                    assert!(rt.find("omp-toast").is_some());
                } else if name == "failed" {
                    assert!(
                        matches!(&rows[..],[super::Line::Item(title,body)] if title.contains("503") && body.contains("服务暂不可用"))
                    );
                } else {
                    assert!(
                        matches!(&rows[..],[super::Line::Item(_,body)] if body.contains("19.9.9") && body.contains("omp update"))
                    );
                }
                writeln!(input, "null").unwrap();
                continue;
            }
            _ => panic!("未核对的组件 {name}"),
        };
        drop(rows);
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("未显示 {key}"));
        rt.pointer_move(x, y);
        assert_eq!(rt.cursor(), Cursor::Pointer, "{key}");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.);
        let Some(Intent::Panel(action)) = rt.state.intent.take() else {
            panic!("未调用已挂载动作 {key}")
        };
        let event = action.event(&rt.state.live.tree.id);
        writeln!(log, "{}", json!({"case":name,"key":key,"event":event})).unwrap();
        writeln!(
            input,
            "{}",
            json!({"binding":rt.state.live.binding,"event":event})
        )
        .unwrap();
        if name == "pause" || name == "loader" {
            let mut keys = vec![(Key::Escape, Mods::NONE)];
            if name == "pause" {
                keys.extend([
                    (Key::Enter, Mods::NONE),
                    (Key::Text(" ".into()), Mods::NONE),
                    (Key::Command('c'), Mods::CTRL),
                ]);
            }
            for (key, mods) in keys {
                rt.key(KeyEvent { key, mods });
                rt.frame(0.);
                assert_eq!(rt.state.intent.take(), Some(Intent::Panel(action.clone())));
            }
        }
    }
    drop(input);
    assert!(child.wait().unwrap().success());
    assert_eq!(
        checks,
        [
            "advisor", "single", "skill", "failed", "update", "toast", "error", "loader", "pause"
        ]
    );
}

#[test]
fn hotkeys_sheet_renders_mounted_rows_only_and_routes_close_callback() {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ..Default::default()
        },
        view,
        (960., 760.),
        rune::Env::new(true, 1.),
    );
    let close_id = "layer/^report/0/actions/close";
    let mut frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":""}},
            {"id":"layer/^report","parent":"s","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true,"head":"Keyboard shortcuts"}},
            {"id":"layer/^report/0","parent":"layer/^report","k":"col","p":{}},
            {"id":"layer/^report/0/g0","parent":"layer/^report/0","k":"section","p":{"head":"Navigation","role":"omp.hotkeys.group"}},
            {"id":"layer/^report/0/g0/0","parent":"layer/^report/0/g0","k":"table","p":{
                "role":"omp.hotkeys.table",
                "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],
                "rows":[
                    {"id":"0","cells":{"keys":[{"t":"ctrl+alt+z","s":"key"}],"action":[{"t":"Custom move "},{"t":"foo","s":"code"}]}},
                    {"id":"1","cells":{"keys":[{"t":"Disabled","s":"dim"}],"action":[{"t":"Unbound action"}]}}
                ]
            }},
            {"id":"layer/^report/0/g1","parent":"layer/^report/0","k":"section","p":{"head":"CustomGroup","role":"omp.hotkeys.group"}},
            {"id":"layer/^report/0/g1/0","parent":"layer/^report/0/g1","k":"table","p":{
                "role":"omp.hotkeys.table",
                "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],
                "rows":[
                    {"id":"0","cells":{"keys":[{"t":"#<number>","s":"code"},{"t":" / ","s":"dim"},{"t":"ctrl+shift+k","s":"key"}],"action":[{"t":"Reference "},{"t":"#3164","s":"code"}]}}
                ]
            }},
            {"id":"layer/^report/0/actions","parent":"layer/^report/0","k":"row","p":{"role":"omp.actions"}},
            {"id":"layer/^report/0/actions/0","parent":"layer/^report/0/actions","k":"spacer","p":{"grow":1}},
            {"id":close_id,"parent":"layer/^report/0/actions","k":"button","p":{"role":"omp.btn","text":"Close","keys":["escape"],"actions":{"click":"close"}}}
        ]
    });

    rt.update(|s, tx| {
        s.ui.overview = false;
        s.draft.replace_text("保留草稿");
        update(s, tx, frame.clone());
    });
    rt.frame(0.);

    // 仅渲染 OMP 下发的分组和行，不硬编码默认快捷键表。
    assert_eq!(rt.state.live.timeline.answers(), 0);
    assert!(rt.state.live.editor.is_null());
    assert!(!rt.state.read_only);
    assert_eq!(
        rt.state
            .live
            .timeline
            .panels
            .hotkeys
            .as_ref()
            .unwrap()
            .groups
            .len(),
        2
    );
    assert_eq!(
        rt.state
            .live
            .timeline
            .panels
            .hotkeys
            .as_ref()
            .unwrap()
            .groups[0]
            .title,
        "导航"
    );
    assert_eq!(
        rt.state
            .live
            .timeline
            .panels
            .hotkeys
            .as_ref()
            .unwrap()
            .groups[1]
            .title,
        "CustomGroup"
    );
    let first_key = &rt
        .state
        .live
        .timeline
        .panels
        .hotkeys
        .as_ref()
        .unwrap()
        .groups[0]
        .rows[0]
        .cells[0]
        .1[0];
    assert_eq!(first_key.text, "ctrl+alt+z");
    assert!(rt.find("hotkeys-sheet").is_some());
    assert!(rt.find("hotkeys-group-0").is_some());
    assert!(rt.find("hotkeys-group-1").is_some());
    assert!(rt.find("hotkeys-group-2").is_none());

    // 点击卡片内部不关闭。
    let (sx, sy) = rt.find("hotkeys-sheet").unwrap();
    rt.pointer_move(sx, sy);
    rt.pointer_down(sx, sy);
    rt.pointer_up(sx, sy);
    rt.frame(0.);
    assert!(rt.state.intent.is_none());

    // 点击关闭按钮发出原 close 回调。
    let (x, y) = rt.find("hotkeys-close").unwrap();
    rt.pointer_move(x, y);
    assert_eq!(rt.cursor(), Cursor::Pointer);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert_eq!(
        rt.state.intent.take(),
        Some(Intent::Action("close", close_id.into()))
    );

    // Esc 发出同一 close 回调，并保持草稿不动。
    let escape = KeyEvent {
        key: Key::Escape,
        mods: Mods::NONE,
    };
    rt.update(|s, tx| {
        assert!(super::panel_key(s, &escape, tx));
        assert_eq!(
            s.intent.take(),
            Some(Intent::Action("close", close_id.into()))
        );
        // 浮层开启期间吞掉全局面板快捷键，防止穿透。
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Command('k'),
                mods: Mods::CTRL
            },
            tx
        ));
        assert!(s.intent.is_none());
    });

    // epoch 变更导致按下失效。
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    frame["binding"]["epoch"] = json!("2");
    rt.update(|s, tx| update(s, tx, frame.clone()));
    rt.frame(0.);
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert!(rt.state.intent.is_none());

    // 禁用按钮或审批激活时均不发出动作。
    frame["nodes"][9]["p"]["busy"] = true.into();
    rt.update(|s, tx| {
        update(s, tx, frame.clone());
        assert!(super::panel_key(s, &escape, tx));
        assert!(s.intent.is_none());
    });
    frame["nodes"][9]["p"]["busy"] = false.into();
    frame["binding"]["approval"] = json!("req1");
    rt.update(|s, tx| {
        update(s, tx, frame.clone());
        super::panel_key(s, &escape, tx);
        assert!(s.intent.is_none());
        assert_eq!(s.draft.text, "保留草稿");
    });

    // 可选输出 PNG 截图供视觉复核。
    if let Some(dir) = std::env::var_os("OMP_OVERLAY_SHOT_DIR") {
        let dir = PathBuf::from(dir);
        fs::create_dir_all(&dir).unwrap();
        let shot_frame = json!({
            "op":"bind","sf":"s","s":2,
            "binding":{"root":"r","host":"h","epoch":"3","window":"main","approval":""},
            "nodes":[
                {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":""}},
                {"id":"layer/^report","parent":"s","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true,"head":"Keyboard shortcuts"}},
                {"id":"layer/^report/0","parent":"layer/^report","k":"col","p":{}},
                {"id":"layer/^report/0/g0","parent":"layer/^report/0","k":"section","p":{"head":"Navigation","role":"omp.hotkeys.group"}},
                {"id":"layer/^report/0/g0/0","parent":"layer/^report/0/g0","k":"table","p":{
                    "role":"omp.hotkeys.table",
                    "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],
                    "rows":[
                        {"id":"0","cells":{"keys":[{"t":"up","s":"key"},{"t":" ","s":"dim"},{"t":"down","s":"key"},{"t":" ","s":"dim"},{"t":"left","s":"key"},{"t":" ","s":"dim"},{"t":"right","s":"key"}],"action":[{"t":"Move cursor / browse history"}]}},
                        {"id":"1","cells":{"keys":[{"t":"ctrl+a","s":"key"},{"t":" ","s":"dim"},{"t":"home","s":"key"}],"action":[{"t":"Start of line"}]}}
                    ]
                }},
                {"id":"layer/^report/0/g1","parent":"layer/^report/0","k":"section","p":{"head":"Editing","role":"omp.hotkeys.group"}},
                {"id":"layer/^report/0/g1/0","parent":"layer/^report/0/g1","k":"table","p":{
                    "role":"omp.hotkeys.table",
                    "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],
                    "rows":[
                        {"id":"0","cells":{"keys":[{"t":"enter","s":"key"}],"action":[{"t":"Send message"}]}},
                        {"id":"1","cells":{"keys":[{"t":"shift+enter","s":"key"},{"t":" ","s":"dim"},{"t":"alt+enter","s":"key"}],"action":[{"t":"New line"}]}},
                        {"id":"2","cells":{"keys":[{"t":"ctrl+k","s":"key"}],"action":[{"t":"Delete to end of line"}]}}
                    ]
                }},
                {"id":"layer/^report/0/g2","parent":"layer/^report/0","k":"section","p":{"head":"Other","role":"omp.hotkeys.group"}},
                {"id":"layer/^report/0/g2/0","parent":"layer/^report/0/g2","k":"table","p":{
                    "role":"omp.hotkeys.table",
                    "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],
                    "rows":[
                        {"id":"0","cells":{"keys":[{"t":"ctrl+r","s":"key"}],"action":[{"t":"Search prompt history"}]}},
                        {"id":"1","cells":{"keys":[{"t":"#<number>","s":"code"}],"action":[{"t":"GitHub issue/PR reference (e.g. "},{"t":"#3164","s":"code"},{"t":")"}]}},
                        {"id":"2","cells":{"keys":[{"t":"Disabled","s":"dim"}],"action":[{"t":"Speech-to-text (push-to-talk)"}]}}
                    ]
                }},
                {"id":"layer/^report/0/actions","parent":"layer/^report/0","k":"row","p":{"role":"omp.actions"}},
                {"id":"layer/^report/0/actions/0","parent":"layer/^report/0/actions","k":"spacer","p":{"grow":1}},
                {"id":close_id,"parent":"layer/^report/0/actions","k":"button","p":{"role":"omp.btn","text":"Close","keys":["escape"],"actions":{"click":"close"}}}
            ]
        });
        for (dark, suffix) in [(true, "dark"), (false, "light")] {
            let mut spec = AppSpec::without_init("omp-bot", (960., 760.), view);
            spec.on_key = Some(crate::shell::key);
            let mut app = App::new_with(spec, move || {
                let mut ui = crate::shell::Ui::default();
                ui.dark = dark;
                ui.overview = false;
                State {
                    live: Session {
                        key: "main",
                        origin: crate::live::Origin::Client,
                        ..Default::default()
                    },
                    ui,
                    ..State::default()
                }
            })
            .headless_stepper(HeadlessStepperConfig::default().dark(dark))
            .unwrap();
            app.runtime_mut()
                .update(|s, tx| update(s, tx, shot_frame.clone()));
            app.step_frames(20).unwrap();
            let (pic, _) = app.step_and_read_rgba().unwrap();
            fs::write(
                dir.join(format!("hotkeys-{suffix}.png")),
                rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
            )
            .unwrap();
        }
    }
}

#[test]
fn history_picker_projects_hits_and_routes_select_activate_close() {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ..Default::default()
        },
        view,
        (960., 760.),
        rune::Env::new(true, 1.),
    );
    let frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"hp","parent":"s","k":"picker","p":{
                "title":"History","noun":"prompts","query":"🎯修复","cursor":4,"selected":"10",
                "placeholder":"Search prompts…","empty":"No history yet",
                "items":[
                    {"id":"10","label":"🎯修复快捷键布局","detail":"D:/work","facts":{"when":"2m"},"hits":[[0,4]],"title":"2026-12-20 20:00"},
                    {"id":"11","label":"禁用项","disabled":true},
                    {"id":"12","label":"检查历史搜索","facts":{"when":"1h"}}
                ],
                "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"},{"id":"clear","label":"Clear"}]
            }}
        ]
    });
    rt.update(|s, tx| {
        s.ui.overview = false;
        s.draft.replace_text("原草稿");
        update(s, tx, frame);
    });
    rt.frame(0.);
    assert!(!rt.state.read_only);
    assert!(rt.state.live.editor.is_null());
    assert!(rt.find("history-picker").is_some());

    // Down 跳过禁用项，选中 12。
    rt.update(|s, tx| {
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Down,
                mods: Mods::NONE
            },
            tx
        ));
        assert_eq!(
            s.intent.take(),
            Some(Intent::Complete("hp".into(), "12".into()))
        );
    });
    // Enter 激活当前选中项并记录草稿基准。
    rt.update(|s, tx| {
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Enter,
                mods: Mods::NONE
            },
            tx
        ));
        assert_eq!(
            s.intent.take(),
            Some(Intent::Activate("hp".into(), "10".into()))
        );
        assert_eq!(s.live.completing.as_ref().unwrap().text, "原草稿");
    });
    // sync_draft: true 接收 OMP 返回的正文并写入草稿。
    let close_sync = json!({
        "op":"patch","sf":"s","from":1,"s":2,"sync_draft":true,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "ops":[
            ["del","hp"],
            ["add","ed","s",null,{"id":"ed","k":"editor","p":{"sendable":true,"text":"🎯修复快捷键布局","cursor":9}}]
        ]
    });
    rt.update(|s, tx| update(s, tx, close_sync));
    assert_eq!(rt.state.draft.text, "🎯修复快捷键布局");
    assert!(rt.state.live.timeline.panels.history.is_none());

    // 重新挂载后点击清空与关闭按钮。
    let reopen = json!({
        "op":"bind","sf":"s","s":3,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"hp","parent":"s","k":"picker","p":{
                "title":"History","noun":"prompts","query":"abc","cursor":3,"selected":"10",
                "items":[{"id":"10","label":"abc prompt"}],
                "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"},{"id":"clear","label":"Clear"}]
            }}
        ]
    });
    rt.update(|s, tx| update(s, tx, reopen));
    rt.frame(0.);
    let (cx, cy) = rt.find("history-clear").unwrap();
    rt.pointer_move(cx, cy);
    rt.pointer_down(cx, cy);
    rt.pointer_up(cx, cy);
    rt.frame(0.);
    let mut cleared = None;
    rt.update(|s, _| cleared = s.intent.take());
    assert_eq!(cleared, Some(Intent::Action("clear", "hp".into())));
    rt.frame(0.);

    if let Some(dir) = std::env::var_os("OMP_OVERLAY_SHOT_DIR") {
        let dir = PathBuf::from(dir);
        fs::create_dir_all(&dir).unwrap();
        let shot_frame = json!({
            "op":"bind","sf":"s","s":4,
            "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
            "nodes":[
                {"id":"hp","parent":"s","k":"picker","p":{
                    "title":"History","noun":"prompts","query":"快捷键","cursor":3,"selected":"10",
                    "placeholder":"Search prompts…","empty":"No history yet",
                    "items":[
                        {"id":"10","label":"修复快捷键浮层布局","detail":"D:/AI-STUDY/omp-bot","facts":{"when":"2m"},"hits":[[2,5]],"title":"2026-12-20 20:00"},
                        {"id":"11","label":"检查 Ctrl+R 提示历史快捷键","detail":"D:/work","facts":{"when":"1h"},"hits":[[14,17]]},
                        {"id":"12","label":"不可用历史项","disabled":true,"facts":{"when":"3d"}}
                    ],
                    "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"},{"id":"clear","label":"Clear"}]
                }}
            ]
        });
        for (dark, suffix) in [(true, "dark"), (false, "light")] {
            let mut spec = AppSpec::without_init("omp-bot", (960., 760.), view);
            spec.on_key = Some(crate::shell::key);
            let mut app = App::new_with(spec, move || {
                let mut ui = crate::shell::Ui::default();
                ui.dark = dark;
                ui.overview = false;
                State {
                    live: Session {
                        key: "main",
                        origin: crate::live::Origin::Client,
                        ..Default::default()
                    },
                    ui,
                    ..State::default()
                }
            })
            .headless_stepper(HeadlessStepperConfig::default().dark(dark))
            .unwrap();
            app.runtime_mut()
                .update(|s, tx| update(s, tx, shot_frame.clone()));
            app.step_frames(20).unwrap();
            let (pic, _) = app.step_and_read_rgba().unwrap();
            fs::write(
                dir.join(format!("history-{suffix}.png")),
                rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
            )
            .unwrap();
        }
    }

    let (x, y) = rt.find("history-close").unwrap();
    rt.pointer_move(x, y);
    let cursor_close = rt.cursor();
    rt.pointer_down(x, y);
    let pressed = rt.state.controls.pressed_item.clone();
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert_eq!(
        rt.state.intent.take(),
        Some(Intent::Action("close", "hp".into())),
        "history-close ({x},{y}) cursor={cursor_close:?} pressed={pressed:?} clear=({cx},{cy}) intent_after_up"
    );
}

#[test]
fn ctrl_r_emits_raw_history_open_only_when_allowed() {
    let mut spec = AppSpec::without_init("omp-bot", (960., 760.), view);
    spec.on_key = Some(crate::shell::key);
    let mut app = App::new_with(spec, || State {
        live: Session {
            key: "main",
            origin: crate::live::Origin::Client,
            ..Default::default()
        },
        read_only: true,
        ..State::default()
    })
    .headless_stepper(HeadlessStepperConfig::default().dark(true))
    .unwrap();
    let base_frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}}
        ]
    });
    let rt = app.runtime_mut();
    rt.update(|s, tx| {
        s.ui.overview = false;
        s.draft.replace_text("保留草稿");
        update(s, tx, base_frame.clone());
    });
    rt.frame(0.);

    // 允许状态：Command('r') / Command('R') / Text("r") 均发出 Intent::Raw("\x12")。
    for key in [Key::Command('r'), Key::Command('R'), Key::Text("r".into())] {
        rt.update(|s, tx| {
            assert!(crate::shell::key(
                s,
                &KeyEvent {
                    key,
                    mods: Mods::CTRL
                },
                tx
            ));
            assert_eq!(s.intent.take(), Some(Intent::Raw("\x12".into())));
            assert_eq!(s.draft.text, "保留草稿");
        });
    }

    // 修饰键不匹配或重复按键均不触发。
    for mods in [
        Mods::CTRL | Mods::SHIFT,
        Mods::CTRL | Mods::ALT,
        Mods::CTRL | Mods::LOGO,
    ] {
        rt.update(|s, tx| {
            assert!(!crate::shell::key(
                s,
                &KeyEvent {
                    key: Key::Command('r'),
                    mods,
                },
                tx
            ));
            assert!(s.intent.is_none());
        });
    }
    rt.physical_key_input(
        rune::PhysicalInput::Key {
            key: rune::PhysicalKeyCode::KeyR,
            mods: Mods::CTRL,
            pressed: true,
            repeat: true,
            text: None,
            consumed_mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Command('r'),
            mods: Mods::CTRL,
        },
        None,
    );
    rt.frame(0.);
    assert!(rt.state.intent.is_none());

    let ctrl_r = KeyEvent {
        key: Key::Command('r'),
        mods: Mods::CTRL,
    };

    // read_only / awaiting / search_menu / model_picker / menu_open 均拒绝；默认打开的概览卡片不阻塞 Ctrl+R。
    rt.update(|s, tx| {
        s.read_only = true;
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
        s.read_only = false;

        s.live.set_awaiting();
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
        s.live.clear_awaiting();

        s.ui.overview = true;
        assert!(crate::shell::key(s, &ctrl_r, tx));
        assert_eq!(s.intent.take(), Some(Intent::Raw("\x12".into())));
        s.ui.overview = false;

        s.ui.search_menu = Some(true);
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
        s.ui.search_menu = None;

        s.ui.model_picker = Some("mp".into());
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
        s.ui.model_picker = None;

        s.controls.menu = Some(crate::dock::Menu::Model);
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
        s.controls.menu = None;
    });

    // show_approval 激活时拒绝。
    let approval_frame = json!({
        "op":"bind","sf":"s","s":2,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":"once"},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}},
            {"id":"req/once","parent":"s","k":"col","p":{"role":"omp.approval"}},
            {"id":"deny","parent":"req/once","k":"button","p":{"actions":{"click":"deny"}}}
        ]
    });
    rt.update(|s, tx| {
        update(s, tx, approval_frame);
        assert!(s.show_approval);
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });

    // hotkeys 打开时拒绝并吞掉快捷键。
    let hotkeys_frame = json!({
        "op":"bind","sf":"s","s":3,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}},
            {"id":"hk","parent":"s","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true}}
        ]
    });
    rt.update(|s, tx| {
        update(s, tx, hotkeys_frame);
        assert!(crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });

    // history 打开时拒绝并吞掉快捷键。
    let history_frame = json!({
        "op":"bind","sf":"s","s":4,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}},
            {"id":"hp","parent":"s","k":"picker","p":{
                "title":"History","noun":"prompts","query":"","cursor":0,"selected":"1",
                "items":[{"id":"1","label":"alpha"}]
            }}
        ]
    });
    rt.update(|s, tx| {
        update(s, tx, history_frame);
        assert!(crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });

    // 生成中（stop 按钮可见）及 blocking_panel（loader）均拒绝。
    let stop_frame = json!({
        "op":"bind","sf":"s","s":5,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}},
            {"id":"stop","parent":"s","k":"text","p":{"role":"omp.composer.stop","actions":{"click":"interrupt"}}}
        ]
    });
    rt.update(|s, tx| {
        update(s, tx, stop_frame);
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });
    let loader_frame = json!({
        "op":"bind","sf":"s","s":6,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}},
            {"id":"wait","parent":"s","k":"card","p":{"role":"omp.hook.loader"}}
        ]
    });
    rt.update(|s, tx| {
        update(s, tx, loader_frame);
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });

    // IME 合成期间拒绝。
    let ready_again = json!({
        "op":"bind","sf":"s","s":7,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":"保留草稿"}}
        ]
    });
    rt.update(|s, tx| update(s, tx, ready_again));
    rt.frame(0.);
    let (ex, ey) = rt.find("editor").unwrap();
    rt.pointer_down(ex, ey);
    rt.pointer_up(ex, ey);
    rt.frame(0.);
    rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.);
    assert!(rt.state.draft.is_composing());
    rt.update(|s, tx| {
        assert!(!crate::shell::key(s, &ctrl_r, tx));
        assert!(s.intent.is_none());
    });
}

#[test]
fn history_picker_forwards_raw_keys_and_ignores_invalid_or_repeated() {
    let mut spec = AppSpec::without_init("omp-bot", (960., 760.), view);
    spec.on_key = Some(crate::shell::key);
    let mut app = App::new_with(spec, || State {
        live: Session {
            key: "main",
            origin: crate::live::Origin::Client,
            ..Default::default()
        },
        read_only: true,
        ..State::default()
    })
    .headless_stepper(HeadlessStepperConfig::default().dark(true))
    .unwrap();
    let frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"hp","parent":"s","k":"picker","p":{
                "title":"History","noun":"prompts","query":"fix","cursor":3,"selected":"10",
                "items":[{"id":"10","label":"fix bug"},{"id":"12","label":"other"}],
                "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"},{"id":"clear","label":"Clear"}]
            }}
        ]
    });
    let rt = app.runtime_mut();
    rt.update(|s, tx| {
        s.ui.overview = false;
        update(s, tx, frame.clone());
    });
    rt.frame(0.);

    // 合法编辑与字符键转发为 Intent::Raw。
    for (ev, expected) in [
        (
            KeyEvent {
                key: Key::Backspace,
                mods: Mods::NONE,
            },
            "\x7f",
        ),
        (
            KeyEvent {
                key: Key::Delete,
                mods: Mods::NONE,
            },
            "\x1b[3~",
        ),
        (
            KeyEvent {
                key: Key::Text("a".into()),
                mods: Mods::NONE,
            },
            "a",
        ),
        (
            KeyEvent {
                key: Key::Text("A".into()),
                mods: Mods::SHIFT,
            },
            "A",
        ),
        (
            KeyEvent {
                key: Key::Text("中".into()),
                mods: Mods::NONE,
            },
            "中",
        ),
        (
            KeyEvent {
                key: Key::Text(" ".into()),
                mods: Mods::NONE,
            },
            " ",
        ),
    ] {
        rt.update(|s, tx| {
            assert!(super::panel_key(s, &ev, tx), "{ev:?}");
            assert_eq!(
                s.intent.take(),
                Some(Intent::Raw(expected.into())),
                "{ev:?}"
            );
        });
    }

    // 非法控制字符、多字符和带修饰键按键被忽略。
    for ev in [
        KeyEvent {
            key: Key::Text("ab".into()),
            mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Text("\u{0}".into()),
            mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Text("\x03".into()),
            mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Text("\x12".into()),
            mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Text("\x7f".into()),
            mods: Mods::NONE,
        },
        KeyEvent {
            key: Key::Text("a".into()),
            mods: Mods::CTRL,
        },
        KeyEvent {
            key: Key::Delete,
            mods: Mods::SHIFT,
        },
        KeyEvent {
            key: Key::Backspace,
            mods: Mods::CTRL,
        },
    ] {
        rt.update(|s, tx| {
            assert!(!super::panel_key(s, &ev, tx), "{ev:?}");
            assert!(s.intent.is_none(), "{ev:?}");
        });
    }

    // 重复按键不产生 Intent::Raw（尤其防止长按 Delete 连续删库）。
    for (code, key) in [
        (rune::PhysicalKeyCode::Delete, Key::Delete),
        (rune::PhysicalKeyCode::Backspace, Key::Backspace),
        (rune::PhysicalKeyCode::KeyA, Key::Text("a".into())),
    ] {
        rt.physical_key_input(
            rune::PhysicalInput::Key {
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
        rt.frame(0.);
        assert!(rt.state.intent.is_none());
    }

    // awaiting 期间吞掉按键但不产生新的 Intent::Raw。
    rt.update(|s, tx| {
        s.live.set_awaiting();
        for key in [Key::Delete, Key::Backspace, Key::Text("a".into())] {
            assert!(super::panel_key(
                s,
                &KeyEvent {
                    key,
                    mods: Mods::NONE,
                },
                tx
            ));
            assert!(s.intent.is_none());
        }
        s.live.clear_awaiting();
    });

    // IME 合成期间不转发按键。
    let editor_frame = json!({
        "op":"bind","sf":"s","s":2,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[{"id":"editor","parent":"s","k":"editor","p":{"sendable":true,"text":""}}]
    });
    rt.update(|s, tx| update(s, tx, editor_frame));
    rt.frame(0.);
    let (ex, ey) = rt.find("editor").unwrap();
    rt.pointer_down(ex, ey);
    rt.pointer_up(ex, ey);
    rt.frame(0.);
    rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.);
    assert!(rt.state.draft.is_composing());
    let mut reopen = frame;
    reopen["s"] = json!(3);
    rt.update(|s, tx| {
        update(s, tx, reopen);
        for key in [Key::Delete, Key::Backspace, Key::Text("a".into())] {
            assert!(!super::panel_key(
                s,
                &KeyEvent {
                    key,
                    mods: Mods::NONE,
                },
                tx
            ));
            assert!(s.intent.is_none());
        }
    });
}

#[test]
fn history_and_hotkeys_narrow_scale_localize_age_and_allow_overview() {
    let out = std::env::var_os("OMP_PROOF")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::PathBuf::from(r"D:\Codex\outputs\omp-m21-4ece922\narrow-checks")
        });
    std::fs::create_dir_all(&out).unwrap();

    // 1. 窄窗 480×560、150% 缩放与 overview=true 下，history-search 仍可接收键盘事件并本地化相对时间。
    let history_frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"p","parent":"s","k":"picker","p":{
                "title":"History","noun":"prompts","size":"md",
                "query":"快捷键","cursor":3,"placeholder":"Search prompts…",
                "selected":"10","empty":"No matching history",
                "items":[
                    {"id":"10","label":"修复快捷键浮层在窄窗口下的换行","detail":"D:/AI-STUDY/omp-bot","facts":{"when":"now"},"hits":[[2,5]]},
                    {"id":"11","label":"检查 Ctrl+R 提示历史快捷键","detail":"D:/work","facts":{"when":"5m"},"hits":[[14,17]]},
                    {"id":"12","label":"测试 3 小时前","facts":{"when":"3h"}},
                    {"id":"13","label":"测试 2 天前","facts":{"when":"2d"}},
                    {"id":"14","label":"测试 1 周前","facts":{"when":"1w"}},
                    {"id":"15","label":"测试 4 个月前","facts":{"when":"4mo"}},
                    {"id":"16","label":"测试 1 年前","facts":{"when":"1y"}},
                    {"id":"17","label":"测试 custom","facts":{"when":"custom"}}
                ],
                "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"}]
            }}
        ]
    });
    let mut spec = AppSpec::without_init("omp-bot", (480., 560.), view);
    spec.on_key = Some(crate::shell::key);
    let mut e = App::new_with(spec, || {
        let mut ui = crate::shell::Ui::default();
        ui.width = 480.;
        ui.height = 560.;
        ui.overview = true;
        ui.collapsed = true;
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ui,
            ..State::default()
        }
    })
    .headless_stepper(HeadlessStepperConfig::default().size(480., 560.).scale(1.5))
    .unwrap();
    e.runtime_mut().update(|s, tx| update(s, tx, history_frame));
    e.step_frames(10).unwrap();
    let (pic, _) = e.step_and_read_rgba().unwrap();
    std::fs::write(
        out.join("history-narrow-480.png"),
        rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
    )
    .unwrap();
    let ages: Vec<String> = e.state().live.timeline.history_summary().unwrap()["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|it| it["when"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        ages,
        vec![
            "刚刚",
            "5 分钟前",
            "3 小时前",
            "2 天前",
            "1 周前",
            "4 个月前",
            "1 年前",
            "custom",
        ]
    );
    e.runtime_mut().update(|s, tx| {
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Text("a".into()),
                mods: Mods::NONE,
            },
            tx
        ));
        assert_eq!(s.intent.take(), Some(Intent::Raw("a".into())));
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Escape,
                mods: Mods::NONE,
            },
            tx
        ));
        assert_eq!(s.intent.take(), Some(Intent::Action("close", "p".into())));
    });

    // 2. 窄窗 480×560、150% 缩放与 overview=true 下，hotkeys-sheet 键帽换行与 Esc 关闭仍正常。
    let hotkeys_frame = json!({
        "op":"bind","sf":"s","s":1,
        "binding":{"root":"r","host":"h","epoch":"1","window":"main","approval":""},
        "nodes":[
            {"id":"ov","parent":"s","k":"overlay","p":{"role":"omp.overlay.hotkeys","head":"Keyboard shortcuts","modal":true}},
            {"id":"col","parent":"ov","k":"col","p":{}},
            {"id":"sec","parent":"col","k":"section","p":{"role":"omp.hotkeys.group","head":"Navigation"}},
            {"id":"tbl","parent":"sec","k":"table","p":{"role":"omp.hotkeys.table",
                "cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":true}],
                "rows":[
                    {"id":"0","cells":{"keys":[{"t":"up","s":"key"},{"t":" ","s":"dim"},{"t":"down","s":"key"},{"t":" ","s":"dim"},{"t":"left","s":"key"},{"t":" ","s":"dim"},{"t":"right","s":"key"}],"action":[{"t":"Move cursor / browse history"}]}},
                    {"id":"1","cells":{"keys":[{"t":"ctrl+shift+6","s":"key"}],"action":[{"t":"Redo edit"}]}}
                ]
            }},
            {"id":"act","parent":"col","k":"row","p":{"role":"omp.actions"}},
            {"id":"close","parent":"act","k":"button","p":{"role":"omp.btn","text":"Close","title":"Close  esc","keys":["escape"],"actions":{"click":"close"}}}
        ]
    });
    let mut spec2 = AppSpec::without_init("omp-bot", (480., 560.), view);
    spec2.on_key = Some(crate::shell::key);
    let mut e2 = App::new_with(spec2, || {
        let mut ui = crate::shell::Ui::default();
        ui.width = 480.;
        ui.height = 560.;
        ui.overview = true;
        ui.collapsed = true;
        State {
            live: Session {
                key: "main",
                origin: crate::live::Origin::Client,
                ..Default::default()
            },
            ui,
            ..State::default()
        }
    })
    .headless_stepper(HeadlessStepperConfig::default().size(480., 560.).scale(1.5))
    .unwrap();
    e2.runtime_mut()
        .update(|s, tx| update(s, tx, hotkeys_frame));
    e2.step_frames(10).unwrap();
    let (pic2, _) = e2.step_and_read_rgba().unwrap();
    std::fs::write(
        out.join("hotkeys-narrow-480.png"),
        rune::encode_png_rgba8(pic2.width, pic2.height, &pic2.bytes).unwrap(),
    )
    .unwrap();
    e2.runtime_mut().update(|s, tx| {
        assert!(super::panel_key(
            s,
            &KeyEvent {
                key: Key::Escape,
                mods: Mods::NONE,
            },
            tx
        ));
        assert_eq!(
            s.intent.take(),
            Some(Intent::Action("close", "close".into()))
        );
    });
}
