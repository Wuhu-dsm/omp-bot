//! 只在无窗口测试中推进 W3。与原生窗口共用 Resources 的读取、布局和卸载路径。
use crate::resource::Resources;
use rune::{
    App, AppSpec,
    tooling::headless::{HeadlessStepper, RgbaFrame},
};
use std::{fs, path::Path, thread, time::Instant};

type Device = HeadlessStepper<Resources>;

fn step(engine: &mut Device, count: usize) {
    for _ in 0..count {
        engine.step_frame().unwrap();
    }
}

fn save(frame: &RgbaFrame, out: &Path, stem: &str) {
    let data = rune::encode_png_rgba8(frame.width, frame.height, &frame.bytes).unwrap();
    fs::write(out.join(format!("{stem}.png")), data).unwrap();
}

fn load(engine: &mut Device, root: &Path, kind: &str, expected: (usize, usize, usize)) {
    assert!(engine.state().is_empty());
    let start = Instant::now();
    let loaded = thread::scope(|scope| {
        scope
            .spawn(|| {
                let mut next = Resources::default();
                next.load(root, kind).unwrap();
                next
            })
            .join()
            .unwrap()
    });
    let loaded_at = Instant::now();
    engine.runtime_mut().update(move |s, _| *s = loaded);
    println!(
        "{kind} 工作线程加载 {:?}，窗口更新 {:?}",
        loaded_at - start,
        loaded_at.elapsed()
    );
    assert_eq!(engine.state().counts(), expected);
    step(engine, 5);
    assert!(engine.runtime().presented("resources").is_some());
}

fn unload(engine: &mut Device) {
    engine.runtime_mut().update(|s, _| s.unload());
    assert_eq!(engine.state().counts(), (0, 0, 0));
    step(engine, 4);
    for key in [
        "resources",
        "code-block",
        "diff-block",
        "image-0",
        "image-1",
        "image-2",
        "image-3",
    ] {
        assert!(
            engine.runtime().presented(key).is_none(),
            "卸载后仍有 {key}"
        );
    }
}

fn scroll_lines(engine: &mut Device, out: &Path, kind: &str, rows: usize, combined: bool) {
    let block = format!("{kind}-block");
    if combined {
        engine
            .runtime_mut()
            .update(|_, tx| tx.scroll_center_in_instant("resources", block.clone()));
        step(engine, 8);
    }
    let first = format!("{kind}-0");
    let last = format!("{kind}-{}", rows - 1);
    assert!(
        engine.runtime().presented(&first).is_some(),
        "首行未挂载 {first}"
    );
    engine
        .runtime_mut()
        .update(|_, tx| tx.scroll_to_bottom_instant(block.clone()));
    step(engine, 8);
    let bottom = engine.runtime().presented(&last).expect("未挂载末行").0;
    let viewport = engine.runtime().presented(&block).unwrap().0;
    assert!(
        bottom[1] >= (viewport[1] - 0.5).max(0.)
            && bottom[1] + bottom[3] <= (viewport[1] + viewport[3] + 0.5).min(760.5),
        "{last} 未完整呈现 {bottom:?}，视口 {viewport:?}"
    );
    assert!(engine.runtime().presented(&first).is_none());
    let (frame, _) = engine.step_and_read_rgba().unwrap();
    let prefix = if combined { "all-" } else { "" };
    save(&frame, out, &format!("{prefix}{kind}"));
    let title = if kind == "code" {
        "代码"
    } else {
        "文件差异"
    };
    println!("{title} {rows} 行，末行可见，首行已卸载");
}

fn loaded_images(engine: &mut Device, out: &Path) -> RgbaFrame {
    // 解码完成不代表纹理已经呈现。逐帧核对四个来源各自的颜色，不用空白帧作比较。
    for index in 1..=60 {
        let (frame, _) = engine.step_and_read_rgba().unwrap();
        let mut count = [0u32; 4];
        for pixel in frame.bytes.as_chunks::<4>().0 {
            for (i, channel) in [56u8, 112, 168, 224].iter().enumerate() {
                if pixel[0].abs_diff(*channel) <= 2 && pixel[1] < 230 {
                    count[i] += 1;
                }
            }
        }
        println!("第 {index} 帧四张图像的有效像素 {count:?}");
        if count.iter().all(|&n| n > 50000) {
            return frame;
        }
        if index == 60 {
            save(&frame, out, "incomplete");
        }
    }
    panic!("图像未全部呈现")
}

/// 复用同一设备，先逐项打开，再同时挂载并查看。保留每次卸载的呈现断言。
pub fn check(root: &Path, out: &Path) {
    let spec = AppSpec::new("omp-bot", (960., 760.), Resources::default, |s, _| s.view());
    let mut engine = App::new(spec).headless_stepper(Default::default()).unwrap();
    for (kind, counts, rows) in [
        ("code", (43692, 0, 0), 43692),
        ("diff", (0, 10000, 0), 10000),
    ] {
        load(&mut engine, root, kind, counts);
        scroll_lines(&mut engine, out, kind, rows, false);
        unload(&mut engine);
    }
    load(&mut engine, root, "images", (0, 0, 4));
    let first = loaded_images(&mut engine, out);
    save(&first, out, "images");
    unload(&mut engine);
    load(&mut engine, root, "images", (0, 0, 4));
    let second = loaded_images(&mut engine, out);
    assert!(first.bytes == second.bytes, "重建后画面发生变化");
    unload(&mut engine);
    println!("四张原尺寸图像重新挂载后整帧一致");
    load(&mut engine, root, "all", (43692, 10000, 4));
    scroll_lines(&mut engine, out, "code", 43692, true);
    scroll_lines(&mut engine, out, "diff", 10000, true);
    engine
        .runtime_mut()
        .update(|_, tx| tx.scroll_to_bottom_instant("resources"));
    step(&mut engine, 8);
    let frame = loaded_images(&mut engine, out);
    save(&frame, out, "all-images");
    assert_eq!(engine.state().counts(), (43692, 10000, 4));
    unload(&mut engine);
    engine.finish().unwrap();
    println!("连续挂载后分别滚至两份文本的末行，四张图像均完整呈现，卸载后资源控件为空");
}
