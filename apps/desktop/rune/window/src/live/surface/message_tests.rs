use super::{Line, State};
use crate::live::{Session, update};
use rune::{App, AppSpec, Cursor, tooling::headless::HeadlessStepperConfig};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

#[test]
#[ignore = "从发行包 M0_ROOT 读取 AppFrame，向 OMP_PROOF 保存消息树和截图"]
fn native_message_frames() {
    let out = PathBuf::from(std::env::var_os("OMP_PROOF").unwrap()).join("messages");
    let home = out.join("isolated");
    fs::create_dir_all(&home).unwrap();
    let package = PathBuf::from(std::env::var_os("M0_ROOT").unwrap());
    let file = Path::new(file!()).canonicalize().unwrap();
    let script = file
        .ancestors()
        .nth(8)
        .unwrap()
        .join("scripts/prove_messages.mts");
    let run = Command::new(package.parent().unwrap().join("bun.exe"))
        .args(["--no-install"])
        .arg(script)
        .env("NODE_PATH", package.join("node_modules"))
        .env("HOME", &home)
        .env("USERPROFILE", &home)
        .env("APPDATA", &home)
        .env("LOCALAPPDATA", &home)
        .env("PI_CODING_AGENT_DIR", home.join(".omp"))
        .current_dir(home)
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    fs::write(out.join("frames.jsonl"), &run.stdout).unwrap();
    let frames: Vec<Value> = std::str::from_utf8(&run.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(frames.len(), 7);
    let mut e = App::new_with(
        AppSpec::without_init("omp-bot", (960., 760.), crate::view),
        || State {
            live: Session {
                origin: crate::live::Origin::Client,
                key: "main",
                ..Default::default()
            },
            read_only: true,
            ..Default::default()
        },
    )
    .headless_stepper(HeadlessStepperConfig::default().dark(true))
    .unwrap();
    let clipboard = rune::clipboard::memory();
    e.runtime_mut().use_clipboard(&clipboard);
    let prompt = "原文 **标记** 🐱\n第二行";
    let answer = "首段\n\n结尾";
    let mut mounted = Vec::new();
    for packet in frames {
        let name = packet["name"].as_str().unwrap();
        e.runtime_mut().update(|s, tx| {
            s.ui.overview = false;
            update(s, tx, packet["frame"].clone());
        });
        e.step_frames(16).unwrap();
        let s = e.state();
        assert_eq!(s.live.editor, packet["focus"]);
        assert!(!s.read_only && s.intent.is_none());
        let timeline = &s.live.timeline;
        let (users, texts) = timeline.messages();
        match name {
            "empty" | "cleared" => assert!(timeline.empty()),
            "chip" => {
                mounted = timeline
                    .draft_chips
                    .iter()
                    .map(|(name, info)| format!("{name} · {info}"))
                    .collect();
                assert!(s.ui.attachments.is_empty() && timeline.chips.is_empty());
                let editor = &s.live.tree.nodes[s.live.editor.as_str().unwrap()].data["p"];
                let edit = super::compose(editor);
                assert_eq!(super::original(&edit), editor["text"]);
                assert!(edit.text.contains("图片 1"));
                let mut hidden = packet["frame"].clone();
                hidden["nodes"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .find(|n| n["p"]["role"] == "omp.composer.chips")
                    .unwrap()["p"]["hidden"] = true.into();
                let mut other = State::default();
                super::bind(&mut other, &hidden).unwrap();
                assert!(
                    other.live.timeline.draft_chips.is_empty()
                        && other.live.timeline.chips.is_empty()
                );
                let mut historical = packet["frame"].clone();
                historical["nodes"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .find(|n| n["p"]["role"] == "omp.editor")
                    .unwrap()["p"]["role"] = "omp.user".into();
                super::bind(&mut other, &historical).unwrap();
                assert!(other.live.timeline.draft_chips.is_empty());
                assert_eq!(other.live.timeline.chips, ["已附加图片"]);
                let rt = e.runtime_mut();
                let (_, y) = rt.find("attachment-0").unwrap();
                assert!(y < rt.find("editor").unwrap().1);
                assert!(rt.find("attachment-1").is_some());
                assert!(rt.find("remove-attachment-0").is_none());
                assert!(!crate::controls::can_send(&rt.state));
            }
            "stream" => {
                assert_eq!(users, [prompt]);
                assert_eq!(texts, ["首段"]);
            }
            "settled" => {
                assert_eq!(users, [prompt]);
                assert_eq!(texts, [answer]);
                for (key, expected) in [("copy-1", answer), ("copy-0", prompt), ("edit-0", prompt)]
                {
                    let rt = e.runtime_mut();
                    let (x, y) = rt.find(key).unwrap();
                    rt.pointer_move(x, y);
                    rt.frame(0.);
                    assert_eq!(rt.cursor(), Cursor::Pointer, "{key}");
                    rt.pointer_down(x, y);
                    rt.pointer_up(x, y);
                    e.step_frames(12).unwrap();
                    assert!(e.state().intent.is_none());
                    if key.starts_with("copy") {
                        assert_eq!(clipboard.text().unwrap().to_string(), expected);
                    } else {
                        assert_eq!(e.state().draft.text, expected);
                    }
                }
            }
            "stopped" => {
                assert_eq!(texts, [answer]);
                assert!(
                    matches!(&timeline.rows.borrow()[..],[Line::User(..),Line::Answer(_),Line::User(..),Line::Item(title,_)] if title=="已停止生成")
                );
            }
            "again" => {
                assert_eq!(users, [prompt, "停止这一轮", "再发一轮"]);
                assert_eq!(texts, [answer, "已继续"]);
                assert_eq!(s.draft.text, prompt);
            }
            _ => panic!("未核对的帧 {name}"),
        }
        if !matches!(name, "empty" | "cleared") {
            let (pic, _) = e.step_and_read_rgba().unwrap();
            fs::write(
                out.join(format!("{name}.png")),
                rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
            )
            .unwrap();
        }
    }
    e.finish().unwrap();
    assert_eq!(mounted, ["图片 #1 · 1×1", "文本 #1 · 5 行"]);
}
