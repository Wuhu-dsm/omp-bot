//! 在真实离屏帧上，以物理像素选点后交回 Runtime，复核两种缩放下的命中及显示结果。
use super::*;
use rune::tooling::headless::{HeadlessStepper, HeadlessStepperConfig, RgbaFrame};

fn sample() -> State {
    let source = std::env::var_os("OMP_SAMPLE").expect("指定采集到的原生审批样本");
    let data = serde_json::from_slice(&std::fs::read(source).unwrap()).unwrap();
    State {
        sample: data,
        show_approval: true,
        ..State::default()
    }
}

fn snapshot(engine: &mut HeadlessStepper<State>, name: &str, level: u32) -> RgbaFrame {
    let folder = PathBuf::from(std::env::var_os("OMP_PROOF").expect("指定隔离输出目录"));
    let (frame, _) = engine.step_and_read_rgba().unwrap();
    assert_eq!(
        (frame.width, frame.height),
        (960 * level / 100, 760 * level / 100)
    );
    let data = rune::encode_png_rgba8(frame.width, frame.height, &frame.bytes).unwrap();
    std::fs::write(folder.join(format!("{name}-{level}.png")), data).unwrap();
    frame
}

fn hit(engine: &mut HeadlessStepper<State>, key: &str, scale: f32) -> (u32, u32) {
    let rt = engine.runtime_mut();
    let [x, y, w, h] = rt.presented(key).unwrap().0;
    let pixel = (
        ((x + w * 0.8) * scale).floor() as u32,
        ((y + h * 0.5) * scale).floor() as u32,
    );
    let x = (pixel.0 as f32 + 0.5) / scale;
    let y = (pixel.1 as f32 + 0.5) / scale;
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    println!("命中 {key} 像素 {pixel:?}，比例 {scale}");
    for _ in 0..6 {
        engine.step_frame().unwrap();
    }
    pixel
}

fn pixel(frame: &RgbaFrame, position: (u32, u32)) -> [u8; 4] {
    let i = ((position.1 * frame.width + position.0) * 4) as usize;
    frame.bytes[i..i + 4].try_into().unwrap()
}

#[test]
#[ignore = "需要 OMP_SAMPLE 与 OMP_PROOF，仅限隔离的无窗口 Runtime"]
fn scaled_hit_target() {
    for (dark, level) in [(true, 100), (true, 150), (false, 100), (false, 150)] {
        let scene = |name: &str| {
            if dark {
                name.to_owned()
            } else {
                format!("light-{name}")
            }
        };
        let scale = level as f32 / 100.;
        let app = rune::App::new(AppSpec::new("omp-bot", (960., 760.), sample, view));
        let mut engine = app
            .headless_stepper(HeadlessStepperConfig::default().dark(dark).scale(scale))
            .unwrap();
        engine.runtime_mut().update(|s, _| {
            s.ui.dark = dark;
        });
        for _ in 0..36 {
            engine.step_frame().unwrap();
        }
        if engine.runtime_mut().presented("session-overview").is_some() {
            hit(&mut engine, "overview", scale);
            engine.step_frames(36).unwrap();
            assert!(engine.runtime_mut().presented("session-overview").is_none());
        }
        let initial = snapshot(&mut engine, &scene("approval"), level);
        let point = hit(&mut engine, "deny", scale);
        assert!(engine.state().intent.is_none());
        assert_eq!(engine.state().choice.selected, Some(1));
        for _ in 0..30 {
            engine.step_frame().unwrap();
        }
        let chosen = snapshot(&mut engine, &scene("chosen"), level);
        let (before, after) = (pixel(&initial, point), pixel(&chosen, point));
        println!("命中前后 {before:?} → {after:?}");
        // dev 的 --qa-active 在深色中取主文字 8.5%，浅色中取 6.3%。
        // 相同物理测点在选中时必须从背景变为该主题的实色。
        let expected = if dark {
            [42, 33, 59, 255]
        } else {
            [241, 235, 235, 255]
        };
        assert_ne!(before, after);
        for (actual, target) in after.into_iter().zip(expected) {
            assert!(
                actual.abs_diff(target) <= 1,
                "审批选中色 {after:?} ≠ {expected:?}"
            );
        }
        let submit = engine.runtime_mut().presented("submit").unwrap().0;
        assert_eq!(submit[2..], [84., 32.]);
        let option = engine.runtime_mut().presented("deny").unwrap().0;
        assert_eq!(option[3], 33.);
        assert!((option[0] + option[2] + 8. - submit[0]).abs() <= 0.001);
        assert_eq!(option[1] + 0.5, submit[1]);
        hit(&mut engine, "submit", scale);
        assert_eq!(
            engine.state().intent,
            Some(Intent::Action(
                "deny",
                engine.state().sample["actions"]["deny"]
                    .as_str()
                    .unwrap()
                    .into()
            ))
        );
        engine.runtime_mut().update(|s, _| {
            s.show_approval = false;
            s.intent = None;
            // 仅离屏样本采用 dev 截图中的文案，实窗从宿主加载。
            s.ui.model = "DeepSeek V4 Flash".into();
            s.ui.permission = "免审批".into();
            s.sample["question"] = (1..=10)
                .map(|i| format!("第 {i} 行。说明这次内存采样记录了哪些进程。"))
                .collect::<Vec<_>>()
                .join("\n")
                .into();
        });
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        engine.runtime_mut().pointer_move(1., 1.);
        engine.step_frames(2).unwrap();
        snapshot(&mut engine, &scene("folded"), level);
        for id in [
            "composer",
            "editor",
            "attachBtn",
            "modelTrigger",
            "permissionTrigger",
            "contextTrigger",
            "send",
        ] {
            let rect = engine.runtime_mut().presented(id).unwrap().0;
            println!("控件 {id} 主题深色 {dark} 比例 {scale} {rect:?}");
        }
        let button = engine.runtime_mut().presented("send").unwrap().0;
        let edge = engine.runtime_mut().presented("composer").unwrap().0;
        assert_eq!(edge[3], 85.);
        assert_eq!(button[2..], [32., 32.]);
        assert!((button[0] + 42. - edge[0] - edge[2]).abs() < 0.01);
        assert_eq!(button[1] + 42., edge[1] + edge[3]);
        hit(&mut engine, "question", scale);
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        assert_eq!(
            engine.state().controls.expanded.get("question"),
            Some(&true)
        );
        snapshot(&mut engine, &scene("expanded"), level);
        hit(&mut engine, "editor", scale);
        engine.runtime_mut().paste("在这个会话继续。");
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        assert_eq!(
            engine.state().controls.expanded.get("question"),
            Some(&false)
        );
        snapshot(&mut engine, &scene("ready"), level);
        hit(&mut engine, "send", scale);
        assert_eq!(
            engine.state().intent,
            Some(Intent::Send("在这个会话继续。".into()))
        );
        if level == 100 {
            // 与前面的物理测点共用 Rune 窗口。这里只替换宿主测试夹具，不直接写入选择。
            engine.runtime_mut().update(|s, _| {
                s.intent = None;
                s.sample["actions"]["status.model"] = "open-model".into();
                s.ui.files = vec!["笔记.md".into(), "概要.txt".into()];
            });
            engine.step_frames(4).unwrap();
            hit(&mut engine, "modelTrigger", scale);
            snapshot(&mut engine, &scene("model"), level);
            hit(&mut engine, "picker-choice", scale);
            assert_eq!(
                engine.state().intent,
                Some(Intent::Action("status.model", "open-model".into()))
            );
            engine.runtime_mut().update(|s, _| {
                s.intent = None;
                s.ui.model_picker = Some("layer/1".into());
                s.ui.models = vec![
                    "localtest/DeepSeek V4 Flash".into(),
                    "localtest/本机模型".into(),
                ];
            });
            engine.step_frames(12).unwrap();
            snapshot(&mut engine, &scene("models"), level);
            hit(&mut engine, "picker-item-1", scale);
            assert_eq!(
                engine.state().intent,
                Some(Intent::Activate(
                    "layer/1".into(),
                    "localtest/本机模型".into()
                ))
            );
            engine.runtime_mut().update(|s, _| {
                s.intent = None;
                s.ui.model_picker = None;
            });
            engine.step_frames(8).unwrap();
            hit(&mut engine, "attachBtn", scale);
            hit(&mut engine, "picker-files", scale);
            snapshot(&mut engine, &scene("workspace"), level);
            hit(&mut engine, "picker-item-0", scale);
            assert_eq!(engine.state().ui.attachments, ["笔记.md"]);
            engine.runtime_mut().paste(" @");
            engine.step_frames(12).unwrap();
            snapshot(&mut engine, &scene("input-files"), level);
            hit(&mut engine, "completion-0", scale);
            assert_eq!(engine.state().ui.attachments, ["笔记.md", "概要.txt"]);
            let draft = &engine.state().draft;
            assert!(draft.text.contains("在这个会话继续。"));
            assert_eq!(
                draft
                    .pills()
                    .map(|(range, _)| &draft.text[range])
                    .collect::<Vec<_>>(),
                ["#1", "#2"]
            );
            assert!(engine.state().intent.is_none());
            assert_eq!(engine.runtime_mut().presented_focus_key(), Some("editor"));
            engine.runtime_mut().update(|s, _| {
                s.draft.replace_text_recorded("");
                s.ui.attachments.clear();
                s.ui.completion = Some("list".into());
                s.ui.suggestions = vec![shell::Suggestion {
                    id: "list/new".into(),
                    label: "/new".into(),
                    detail: "新建会话".into(),
                    command: Some("new".into()),
                    ..Default::default()
                }];
                s.ui.editor_text = "/ne".into();
                s.ui.editor_cursor = 3;
            });
            engine.step_frames(6).unwrap();
            assert_eq!(engine.runtime_mut().presented_focus_key(), Some("editor"));
            engine.runtime_mut().paste("/ne");
            engine.step_frames(12).unwrap();
            snapshot(&mut engine, &scene("command"), level);
            hit(&mut engine, "completion-0", scale);
            assert_eq!(
                engine.state().intent,
                Some(Intent::Complete("list".into(), "list/new".into()))
            );
            engine.runtime_mut().update(|s, _| {
                s.intent = None;
                s.draft.replace_text_recorded("/new ");
                s.draft.set_caret(5);
            });
            engine.step_frames(6).unwrap();
            assert_eq!(engine.runtime_mut().presented_focus_key(), Some("editor"));
            engine.runtime_mut().paste("继续");
            engine.step_frames(3).unwrap();
            assert_eq!(engine.state().draft.text, "/new 继续");
        }
        engine.finish().unwrap();
    }
}
