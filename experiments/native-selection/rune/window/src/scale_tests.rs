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
    for level in [100, 150] {
        let scale = level as f32 / 100.;
        let app = rune::App::new(AppSpec::new("omp-bot", (960., 760.), sample, view));
        let mut engine = app
            .headless_stepper(HeadlessStepperConfig::default().dark(false).scale(scale))
            .unwrap();
        for _ in 0..6 {
            engine.step_frame().unwrap();
        }
        let initial = snapshot(&mut engine, "approval", level);
        let point = hit(&mut engine, "deny", scale);
        assert!(engine.state().intent.is_none());
        assert_eq!(engine.state().choice.selected, Some(1));
        let chosen = snapshot(&mut engine, "chosen", level);
        let (before, after) = (pixel(&initial, point), pixel(&chosen, point));
        println!("命中前后 {before:?} → {after:?}");
        assert!(before[0] > after[0] && before[1] > after[1] && after[2] > after[0]);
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
            s.sample["question"] = (1..=10)
                .map(|i| format!("第 {i} 行。说明这次内存采样记录了哪些进程。"))
                .collect::<Vec<_>>()
                .join("\n")
                .into();
        });
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        snapshot(&mut engine, "folded", level);
        hit(&mut engine, "question", scale);
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        assert_eq!(
            engine.state().controls.expanded.get("question"),
            Some(&true)
        );
        snapshot(&mut engine, "expanded", level);
        hit(&mut engine, "editor", scale);
        engine.runtime_mut().paste("在这个会话继续。");
        for _ in 0..70 {
            engine.step_frame().unwrap();
        }
        assert_eq!(
            engine.state().controls.expanded.get("question"),
            Some(&false)
        );
        hit(&mut engine, "send", scale);
        assert_eq!(
            engine.state().intent,
            Some(Intent::Send("在这个会话继续。".into()))
        );
        engine.finish().unwrap();
    }
}
