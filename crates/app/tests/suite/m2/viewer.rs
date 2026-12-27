//! R8 image viewer. Match the DOM's fit calculation below the native title bar.
use super::*;
use crate::harness::IsoTempDir;
use rune::{Color, ElementInfo};

fn node(rt: &Runtime<OmpAppShell>, key: &str) -> ElementInfo {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("missing {key}"))
}

fn close_to(n: f32, expected: f32) {
    assert!((n - expected).abs() < 1.1, "{n}, expected {expected}");
}

// On Windows Rune tints the minimize hover wash with the caption symbol's
// RGB. The symbol is a path, so ElementInfo cannot report its stroke directly.
#[cfg(windows)]
fn caption_ink(rt: &Runtime<OmpAppShell>) -> Color {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.path.ends_with("rune-caption-minimize/hover-wash"))
        .expect("Windows caption")
        .fill
        .alpha(1.)
}

fn assert_fit(rt: &Runtime<OmpAppShell>, w: f32, h: f32, zoom: u32) {
    let preview = node(rt, "image-preview");
    #[cfg(windows)]
    assert_eq!(caption_ink(rt), Color::WHITE, "window controls on the dark viewer");
    assert_eq!(preview.fill, Color::srgb(0x0b0b0b));
    assert_eq!(preview.role, "dialog");
    let [x0, y0, w0, h0] = preview.rect;
    close_to(x0, 0.);
    close_to(y0, 44.);
    close_to(w0, w);
    close_to(h0, h - 44.);
    let art = node(rt, "image-preview-art");
    assert_eq!(art.scroll_axes, [true, true]);
    let [x, y, aw, ah] = art.rect;
    close_to(aw, w);
    close_to(y, y0 + 48.);
    close_to(y + ah, h - 30.);
    let pic = node(rt, "image-preview-pixels");
    let [px, py, pw, ph] = pic.rect;
    // This fixture is square. Fit is relative to the available area, not to the source pixels.
    let side = (w - 2. * (w * 0.11).min(86.) - 2.).min(ah - 8.) * zoom as f32 / 100.;
    close_to(pw, side);
    close_to(ph, side);
    close_to(px + pw / 2., x + aw / 2.);
    close_to(py + ph / 2., y + ah / 2.);
    let z = node(rt, "image-preview-zoom");
    let close = node(rt, "image-preview-close");
    close_to(z.rect[2], 64.);
    close_to(z.rect[3], 28.);
    assert!(close.rect[1] >= 44. && close.rect[0] > z.rect[0] + z.rect[2]);
    assert!(z.label.unwrap().contains(&format!("{zoom}%")));
}

fn choose(rt: &mut Runtime<OmpAppShell>, n: u32) {
    rt.click("image-preview-zoom");
    history_frames(rt);
    assert!(rt.find("image-preview-zoom-menu").is_some());
    for z in [50, 75, 100, 150, 200] {
        let option = node(rt, &format!("image-preview-zoom-{z}"));
        assert!(option.rect[3] > 0. && !option.inert);
        assert_eq!(option.role, "option");
    }
    rt.click(&format!("image-preview-zoom-{n}"));
    history_frames(rt);
    assert!(rt.find("image-preview-zoom-menu").is_none());
}

#[test]
fn m2_r8_viewer_single_draft_zoom() {
    let dir = IsoTempDir::new("viewer-draft");
    let name = format!("{}.png", "预览中有空格 的文件名".repeat(6));
    let p = dir.path().join(&name);
    std::fs::write(&p, omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    let (mut rt, st) = history_window(2);
    rt.set_viewport((640., 480.), 1.25);
    rt.frame(0.016);
    #[cfg(windows)]
    let original_ink = caption_ink(&rt);
    rt.drop_files(vec![p], Some((320., 367.)));
    until(&mut rt, |r| r.find("attachment-preview-0").is_some());
    rt.click("attachment-preview-0");
    history_frames(&mut rt);
    assert!(has_text(&rt, &name) && has_text(&rt, "1 / 1"));
    assert!(node(&rt, "image-preview-name").text_cut);
    assert!(node(&rt, "image-preview-close").focused);
    assert!(rt.find("photo-prev").is_none() && rt.find("photo-next").is_none());
    assert!(!has_text(&rt, &dir.path().display().to_string()));
    assert_fit(&rt, 640., 480., 100);
    for z in [50, 75, 100, 150, 200] {
        choose(&mut rt, z);
        assert_fit(&rt, 640., 480., z);
    }
    check_visible_names(&rt);
    rt.set_viewport((530., 650.), 1.);
    history_frames(&mut rt);
    assert_fit(&rt, 530., 650., 200);
    let before = rt.scroll_offset_f64("image-preview-art").unwrap();
    let limit = rt.scroll_max_f64("image-preview-art").unwrap();
    assert!(before.0 > 0. && before.1 > 0.);
    close_to(before.0 as f32, limit.0 as f32 / 2.);
    close_to(before.1 as f32, limit.1 as f32 / 2.);
    rt.wheel_xy(240., 280., 40., 0.);
    history_frames(&mut rt);
    rt.wheel(240., 280., 30.);
    history_frames(&mut rt);
    let after = rt.scroll_offset_f64("image-preview-art").unwrap();
    assert!(after.0 != before.0 && after.1 != before.1, "{before:?} -> {after:?}");
    choose(&mut rt, 100);
    choose(&mut rt, 200);
    assert_fit(&rt, 530., 650., 200);
    rt.click("image-preview-zoom");
    history_frames(&mut rt);
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(rt.find("image-preview-zoom-menu").is_none());
    assert_fit(&rt, 530., 650., 200);
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(node(&rt, "attachment-preview-0").focused);
    #[cfg(windows)]
    assert_eq!(caption_ink(&rt), original_ink);
    rt.click("attachment-preview-0");
    history_frames(&mut rt);
    assert_fit(&rt, 530., 650., 100);
    rt.click("image-preview-close");
    history_frames(&mut rt);
    assert!(node(&rt, "attachment-preview-0").focused);
    #[cfg(windows)]
    assert_eq!(caption_ink(&rt), original_ink);
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn m2_r8_viewer_transcript_paging() {
    let dir = IsoTempDir::new("viewer-gallery");
    let photos = (1..=5)
        .map(|i| {
            let name = format!("城景 {i}.png");
            std::fs::write(dir.path().join(&name), omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
            let mut b = rich_block(0, &name);
            b.title = format!(r"C:\private\{name}");
            b.segment_id = format!("image-{i}");
            b.block_id = format!("city-{i}");
            b
        })
        .collect();
    let mut rt = article_as(dir.path(), photos, "user");
    rt.set_viewport((1280., 820.), 1.);
    until(&mut rt, |r| (1..=5).all(|i| r.find(&format!("photo-city-{i}")).is_some()));
    rt.click("photo-city-3");
    history_frames(&mut rt);
    assert_eq!(node(&rt, "image-preview-name").text.as_deref(), Some("城景 3.png"));
    assert_eq!(node(&rt, "image-preview-count").text.as_deref(), Some("3 / 5"));
    assert_fit(&rt, 1280., 820., 100);
    for (k, left) in [("photo-prev", 19.2), ("photo-next", 1228.8)] {
        let [x, y, w, h] = node(&rt, k).rect;
        close_to(x, left);
        close_to(y + 16., 432.);
        close_to(w, 32.);
        close_to(h, 32.);
    }
    choose(&mut rt, 200);
    for n in [4, 5, 1] {
        rt.click("photo-next");
        history_frames(&mut rt);
        assert_eq!(node(&rt, "image-preview-name").text.unwrap(), format!("城景 {n}.png"));
        assert_fit(&rt, 1280., 820., 200);
    }
    rt.click("photo-prev");
    history_frames(&mut rt);
    assert!(has_text(&rt, "5 / 5"));
    key(&mut rt, Key::Right);
    assert!(has_text(&rt, "1 / 5"));
    key(&mut rt, Key::Left);
    assert!(has_text(&rt, "5 / 5"));
    rt.click("image-preview-zoom");
    history_frames(&mut rt);
    key(&mut rt, Key::Up);
    key(&mut rt, Key::Enter);
    history_frames(&mut rt);
    assert_fit(&rt, 1280., 820., 150);
    assert!(has_text(&rt, "5 / 5"));
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(node(&rt, "photo-city-3").focused);
}

#[test]
fn m2_r8_viewer_file_mention_name() {
    let dir = IsoTempDir::new("viewer-file");
    std::fs::write(dir.path().join("stored.png"), omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    let mut mention = rich_block(2, "已读取 · 图片");
    mention.segment_id = "mention-4".into();
    mention.title = r"C:\private\读图原名.png".into();
    let mut image = rich_block(0, "stored.png");
    image.segment_id = "image-4".into();
    image.title = "图片".into();
    image.block_id = "read-image".into();
    let mut rt = article_as(dir.path(), vec![mention, image], "fileMention");
    until(&mut rt, |r| r.find("photo-read-image").is_some());
    rt.click("photo-read-image");
    history_frames(&mut rt);
    assert_eq!(node(&rt, "image-preview-name").text.as_deref(), Some("读图原名.png"));
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(node(&rt, "photo-read-image").focused);
}
