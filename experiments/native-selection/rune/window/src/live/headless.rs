//! 仅双特性测试构建启用。复用实际 App 及匿名管道，不创建前台窗口。
use super::{App, State, emit, listen};
use crate::controls;
use rune::{Key, KeyEvent, Mods, Runtime, tooling::headless::HeadlessStepperConfig};
use serde_json::{Value, json};
use std::{fs, path::PathBuf, thread, time::Duration};

fn input(rt: &mut Runtime<State>, event: &Value) {
    let kind = event["type"].as_str().unwrap();
    match kind {
        "text" => rt.paste(event["text"].as_str().unwrap()),
        "preedit" => rt.ime(rune::Ime::Preedit(
            event["text"].as_str().unwrap().into(),
            None,
            Vec::new(),
        )),
        "commit" => rt.ime(rune::Ime::Commit(event["text"].as_str().unwrap().into())),
        "enter" | "newline" | "escape" => rt.key(KeyEvent {
            key: if kind == "escape" {
                Key::Escape
            } else {
                Key::Enter
            },
            mods: if kind == "newline" {
                Mods::SHIFT
            } else {
                Mods::NONE
            },
        }),
        "click" => {
            let key = event["key"].as_str().unwrap();
            let (x, y) = rt.find(key).expect("没有该控件");
            rt.pointer_move(x, y);
            rt.pointer_down(x, y);
            rt.pointer_up(x, y);
        }
        "shot" | "inspect" | "quit" => (),
        _ => panic!("未知测试事件"),
    }
}

pub(super) fn run(primary: App<State>, dir: PathBuf) {
    let handle = primary.handle();
    let reader = thread::spawn(move || listen(handle, None));
    let config = HeadlessStepperConfig::default().dark(false).scale(1.);
    let mut app = primary.headless_stepper(config).expect("创建离屏绘制器");
    app.step_frames(3).unwrap();
    for n in 1.. {
        let file = dir.join(format!("test-{n}.json"));
        while !file.is_file() && !reader.is_finished() {
            thread::sleep(Duration::from_millis(15));
            app.step_frame().unwrap();
        }
        if reader.is_finished() {
            break;
        }
        let event: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        input(app.runtime_mut(), &event);
        app.step_frames(3).unwrap();
        if event["type"] == "shot" {
            let name = event["name"].as_str().unwrap();
            assert!(
                name.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            );
            let (rgba, _) = app.step_and_read_rgba().unwrap();
            let png = rune::encode_png_rgba8(rgba.width, rgba.height, &rgba.bytes).unwrap();
            fs::write(dir.join(format!("{name}.png")), png).unwrap();
        }
        let mut focus = None;
        app.update(|_, tx| focus = tx.focused().map(str::to_owned));
        let s = app.state();
        let (users, texts) = s.live.timeline.messages();
        let result = json!({
            "ready":true, "focus":focus, "composing":s.draft.is_composing(), "editable":controls::active(s) && !s.show_approval,
            "stop":controls::stopping(s), "approval":s.show_approval, "draft":s.draft.text,
            "answers":texts.len(), "users":users, "texts":texts, "notice":s.live.caption(),
            "attached":s.live.attached(), "root":s.live.binding["root"],
            "readonly":s.read_only, "awaiting":s.live.awaiting,
        });
        let tmp = dir.join("result.tmp");
        fs::write(&tmp, serde_json::to_vec(&result).unwrap()).unwrap();
        fs::rename(tmp, dir.join(format!("result-{n}.json"))).unwrap();
        if event["type"] == "quit" {
            emit(json!({"kind":"closed","window":s.live.key}));
            break;
        }
    }
    app.finish().unwrap();
}
