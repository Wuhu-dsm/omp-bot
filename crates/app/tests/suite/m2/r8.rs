//! Signed composer, transcript and overview regressions, exercised via the live Rune tree.
use super::*;
use crate::harness::IsoTempDir;

fn node(rt: &Runtime<OmpAppShell>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("missing {key}"))
}

#[test]
fn m2_r8_command_icons() {
    for width in [1280., 500.] {
        let mut rt = with_history(4);
        rt.set_viewport((width, 720.), 1.);
        rt.frame(0.016);
        rt.click("composer-input");
        type_text(&mut rt, "/");
        history_frames(&mut rt);
        for i in 0..10 {
            let row = node(&rt, &format!("completion-item-{i}")).rect;
            let icon = node(&rt, &format!("command-icon-{i}")).rect;
            assert!((row[3] - 32.).abs() < 0.1 && (icon[2] - 15.).abs() < 0.2 && (icon[3] - 15.).abs() < 0.2);
            assert!(icon[0] >= row[0] && icon[0] < row[0] + 18. && (icon[1] + 7.5 - row[1] - 16.).abs() < 1.);
        }
        key(&mut rt, Key::Down);
        assert!(node(&rt, "completion-item-1").label.unwrap().contains("btw"));
    }
}

#[test]
fn m2_r8_error_capsules() {
    let dir = IsoTempDir::new("m2-r8-failures");
    let [good, bad, big] = ["good.png", "中文 · bad.png", "big.png"].map(|n| dir.path().join(n));
    std::fs::write(&good, omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    std::fs::write(&bad, b"bad").unwrap();
    std::fs::File::create(&big).unwrap().set_len(20 * 1024 * 1024 + 1).unwrap();
    let (mut rt, st) = history_window(2);
    rt.drop_files(vec![good, bad.clone(), big], Some((510., 490.)));
    until(&mut rt, |r| {
        r.find("attachment-preview-0").is_some() && has_text(r, "无法解码") && has_text(r, "20 MiB")
    });
    history_frames(&mut rt);
    assert!(has_text(&rt, "失败的附件不会发送"));
    let valid = node(&rt, "attachment-preview-0").rect;
    let a = node(&rt, "attachment-error-2");
    let b = node(&rt, "attachment-error-3");
    assert!(a.label.as_deref().unwrap().contains("中文 · bad.png") && has_text(&rt, "#2 · 图片无法解码"));
    assert!(b.label.as_deref().unwrap().contains("big.png") && has_text(&rt, "#3 · 超过 20 MiB"));
    assert!(!has_text(&rt, &dir.path().display().to_string()));
    assert!((valid[1] - a.rect[1]).abs() < 2. && (a.rect[1] - b.rect[1]).abs() < 1.);
    assert!(a.rect[0] > valid[0] && b.rect[0] > a.rect[0] + a.rect[2] && a.rect[3] <= 46.);
    assert!(node(&rt, "attachment-warning").rect[1] < a.rect[1]);
    check_visible_names(&rt);
    rt.click("locate-attachment-2");
    history_frames(&mut rt);
    let edit = rt.state.composer();
    assert_eq!(&edit.text[edit.anchor..edit.focus], "#2");
    assert!(node(&rt, "composer-input").focused);
    rt.pointer_move(a.rect[0] + 12., a.rect[1] + 10.);
    history_frames(&mut rt);
    rt.click("remove-attachment-error-2");
    history_frames(&mut rt);
    assert!(rt.find("attachment-error-2").is_none() && has_text(&rt, "#3 · 超过 20 MiB"));
    rt.click("dismiss-attachment-error");
    history_frames(&mut rt);
    assert!(rt.find("attachment-warning").is_none() && rt.find("attachment-preview-0").is_some());
    rt.drop_files(vec![bad.clone()], Some((510., 490.)));
    until(&mut rt, |r| has_text(r, "#4 · 图片无法解码"));
    rt.click("composer-input");
    type_text(&mut rt, "发送有效图片");
    key(&mut rt, Key::Enter);
    let state = st.lock().unwrap();
    let sent = state.prompt_calls.last().unwrap();
    assert_eq!(sent.text, "发送有效图片");
    assert_eq!(sent.extras.images.len(), 1);
    drop(state);

    let (mut rt, st) = history_window(2);
    rt.drop_files(vec![bad.clone()], Some((510., 490.)));
    rt.drop_files(vec![bad], Some((510., 490.)));
    until(&mut rt, |r| has_text(r, "#1 · 图片无法解码") && has_text(r, "#2 · 图片无法解码"));
    history_frames(&mut rt);
    assert!(node(&rt, "composer-send").disabled);
    rt.click("composer-input");
    key(&mut rt, Key::Enter);
    history_frames(&mut rt);
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    assert_eq!(rt.state.composer().text, "#1#2");
    rt.click("dismiss-attachment-error");
    history_frames(&mut rt);
    assert!(rt.state.composer().text.is_empty() && rt.find("attachment-warning").is_none());
}

#[test]
fn m2_r8_gallery_hover() {
    let temp = IsoTempDir::new("m2-r8-five");
    let photos: Vec<_> = (1..=5)
        .map(|i| {
            let file = format!("p{i}.png");
            std::fs::write(temp.path().join(&file), omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
            let mut image = rich_block(0, &file);
            image.segment_id = format!("image-{i}");
            image.block_id = format!("p{i}");
            image
        })
        .collect();
    for role in ["user", "assistant"] {
        let mut rt = article_as(temp.path(), photos.clone(), role);
        until(&mut rt, |rt| (1..=5).all(|i| rt.find(&format!("photo-p{i}")).is_some()));
        for width in [1280., 560.] {
            rt.set_viewport((width, 760.), 1.);
            rt.pointer_move(8., 8.);
            // The 560px viewport collapses the sidebar. Land that layout
            // transition before measuring, then let hover animate normally.
            rt.settle_all();
            rt.frame(0.016);
            let boxes = |r: &Runtime<OmpAppShell>| {
                (1..=5).map(|i| node(r, &format!("photo-p{i}")).rect).collect::<Vec<_>>()
            };
            let baseline = boxes(&rt);
            for pair in baseline.windows(2) {
                let [x, y, w, h] = pair[0];
                assert!(
                    (w * 4. / 3. - h).abs() < 1.5
                        && (pair[1][0] - x - w - 3.).abs() < 1.1
                        && (pair[1][1] - y).abs() < 0.5,
                    "{width}: {baseline:?}"
                );
            }
            let [x, y, w, h] = baseline[2];
            rt.pointer_move(x + w / 2., y + h / 2.);
            for frame in 1..=25 {
                rt.frame(0.016);
                if matches!(frame, 1 | 6 | 12 | 25) {
                    assert_eq!(baseline, boxes(&rt), "{role} {width}px, hover frame {frame}");
                }
            }
            let current = node(&rt, "thumb-p3");
            assert!(
                (current.rect[2] / w - 1.075).abs() < 0.006 && (current.rect[3] / h - 1.075).abs() < 0.006,
                "thumb {:?} in {:?} scale {}",
                current.rect,
                baseline[2],
                current.scale
            );
            assert!(
                (current.visible[2] - w).abs() < 1.1 && (current.visible[3] - h).abs() < 1.1,
                "clip {:?}",
                current.visible
            );
            assert_eq!(node(&rt, "thumb-p2").rect, baseline[1]);
            rt.pointer_move(8., 8.);
            history_frames(&mut rt);
            assert_eq!(node(&rt, "thumb-p3").rect, baseline[2]);
            rt.click("photo-p3");
            history_frames(&mut rt);
            assert!(has_text(&rt, "3 / 5"));
            key(&mut rt, Key::Right);
            assert!(has_text(&rt, "4 / 5"));
            key(&mut rt, Key::Escape);
            history_frames(&mut rt);
            assert!(node(&rt, "photo-p3").focused);
        }
    }
}

#[test]
fn m2_r8_clean_snippet() {
    let dir = IsoTempDir::new("m2-r8-matches");
    let mut rt = article(
        dir.path(),
        vec![rich_block(
            0,
            "## **夜间测量**\n\n| 名称 | 结果 |\n| --- | --- |\n| [指南](https://example.org) | `a*b` |",
        )],
    );
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    for (q, expected) in [("夜间", "夜间测量"), ("指南", "指南"), ("a*b", "a*b")] {
        ctrl(&mut rt, 'a');
        type_text(&mut rt, q);
        until(&mut rt, |r| {
            r.elements().iter().any(|e| {
                e.key.as_deref() == Some("reader-match-0") && e.label.as_deref().is_some_and(|s| s.contains(q))
            })
        });
        let label = node(&rt, "reader-match-0").label.unwrap();
        assert!(
            label.ends_with(&format!(" {expected}"))
                && !["##", "**", "|", "`", "https://"].iter().any(|s| label.contains(s)),
            "{label}"
        );
    }
    input(&mut rt, Key::Enter, Mods::CTRL | Mods::CMD);
    history_frames(&mut rt);
    assert!(rt.find("reader-search-modal").is_none());
}

#[test]
fn m2_r8_overview_actions() {
    let mut rt = with_history(4);
    rt.click("aside-overview");
    history_frames(&mut rt);
    assert!(rt.find("aside-main").is_some() && rt.find("aside-create").is_some());
    assert!(rt.find("aside-resume").is_none());
    assert!(rt.find("aside-steering").is_none() && !has_text(&rt, "旁支回答"));
    rt.click("aside-create");
    history_frames(&mut rt);
    rt.click("aside-history");
    history_frames(&mut rt);
    assert!(rt.find("aside-resume").is_some() && rt.find("aside-steering").is_none());
}

#[test]
fn m2_r8_link_segment_and_return() {
    let dir = IsoTempDir::new("m2-r8-link");
    let mut rt = article(
        dir.path(),
        vec![rich_block(0, "文档：[观测手册](m2.md) · [查看详情](m2.html) · [会话附件](local://m2.md)")],
    );
    rt.click("composer-input");
    type_text(&mut rt, "留在草稿");
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    type_text(&mut rt, "观测");
    until(&mut rt, |r| r.find("reader-match-0").is_some());
    let label = node(&rt, "reader-match-0").label.unwrap();
    assert!(label.ends_with(" 观测手册") && !label.contains("查看详情"), "{label}");
    rt.click("reader-match-0");
    history_frames(&mut rt);
    assert_eq!(rt.state.composer().text, "留在草稿");
    assert!(node(&rt, "composer-input").focused);
    let hit = node(&rt, "reader-active-hit");
    assert_eq!(hit.role, "mark");
    assert_eq!(hit.text.as_deref(), Some("观测"));
}

#[test]
fn m2_r8_read_only_overview() {
    let (sup, mocks) = LoopbackSupervisor::new(true);
    {
        let mut s = mocks.lock().unwrap();
        s.upsert_summary(
            sample_summary("ro", "root", "只读会话", SessionTemperature::Hot, 1),
            SessionActivityState::Idle,
            true,
        );
        s.external_read_only.insert("ro".into(), true);
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    assert!(rt.state.is_active_read_only());
    rt.click("aside-overview");
    history_frames(&mut rt);
    assert!(rt.find("aside-main").is_some());
    for key in ["aside-create", "aside-resume", "aside-steering"] {
        assert!(rt.find(key).is_none(), "{key}");
    }
    assert!(mocks.lock().unwrap().commands.is_empty());
}
