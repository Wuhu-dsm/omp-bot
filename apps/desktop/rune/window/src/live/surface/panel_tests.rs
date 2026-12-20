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
fn panel_controls_never_send_a_draft_or_rebind_a_stale_press() {
    let mut rt = rune::Runtime::new(
        State {
            live: Session {
                key: "main",
                client: true,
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
            client: true,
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
        let rows = &rt.state.live.timeline.rows;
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
