use super::*;

#[test]
fn m2_paste() {
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-input");
    type_text(&mut rt, "前后");
    rt.state.composer_mut().set_caret("前".len());
    rt.paste("粘贴\n".repeat(100));
    rt.frame(0.02);
    assert_eq!(rt.state.composer().text, "前#1后");
    rt.click("attachment-preview-0");
    rt.frame(0.02);
    assert!(rt.find("capsule-preview").is_some());
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "修改");
    rt.click("capsule-save");
    rt.frame(0.02);
    rt.click("attachment-preview-0");
    rt.frame(0.02);
    rt.click("capsule-expand");
    rt.frame(0.02);
    assert_eq!(rt.state.composer().text, "前修改后");
    rt.click("composer-input");
    rt.state.composer_mut().set_caret("前".len());
    rt.paste("🙂\n".repeat(1000));
    rt.frame(0.02);
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"reference":"local://paste.txt"}));
    rt.frame(0.02);
    case_eq!(local, rt.state.composer().text.as_str(), "前local://paste.txt修改后");
    let secret = "sk-test-dummy-only-dont-log-this";
    rt.paste(secret);
    rt.frame(0.02);
    assert!(rt.find("secret-prompt").is_some());
    assert!(!has_text(&rt, secret));
    type_text(&mut rt, "demo");
    key(&mut rt, Key::Enter);
    assert!(!format!("{:?}", st.lock().unwrap().commands).contains(secret));
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"reference":"@s:demo"}));
    rt.frame(0.02);
    assert!(rt.state.composer().text.contains("@s:demo"));
    key(&mut rt, Key::Enter);
    case_eq!(secret, st.lock().unwrap().prompt_calls[0].text.contains(secret), false);
    rt.click("composer-input");
    rt.paste(secret);
    rt.frame(0.02);
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.composer().text, secret);
}

#[test]
fn m2_attachments() {
    use crate::harness::IsoTempDir;
    let dir = IsoTempDir::new("m2-image");
    let path = dir.path().join("中文 头像.png");
    std::fs::write(&path, omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    let bad = dir.path().join("broken.png");
    std::fs::write(&bad, "not an image").unwrap();
    let huge = dir.path().join("big.png");
    std::fs::File::create(&huge).unwrap().set_len(20 * 1024 * 1024 + 1).unwrap();
    let (sup, st) = LoopbackSupervisor::new(true);
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    rt.click("composer-attach");
    rt.frame(0.02);
    rt.resolve_file_dialog_files(Some(vec![path.clone()])).unwrap();
    until(&mut rt, |rt| rt.find("attachment-preview-0").is_some());
    rt.click("attachment-preview-0");
    rt.frame(0.02);
    assert!(rt.find("image-preview").is_some());
    key(&mut rt, Key::Escape);
    rt.drop_files(vec![bad], Some((510., 490.)));
    until(&mut rt, |rt| has_text(rt, "无法解码"));
    rt.drop_files(vec![huge], Some((510., 490.)));
    until(&mut rt, |rt| has_text(rt, "20 MiB"));
    assert!(rt.find("attachment-preview-0").is_some());
    rt.click("remove-attachment-0");
    rt.frame(0.02);
    assert!(rt.find("attachment-preview-0").is_none());
    assert!(has_text(&rt, "无法解码") && has_text(&rt, "20 MiB"));
    rt.click("dismiss-attachment-error");
    rt.frame(0.02);
    assert!(rt.find("attachment-tray").is_none());
    rt.drop_files(vec![path], Some((510., 490.)));
    until(&mut rt, |rt| rt.find("attachment-preview-0").is_some());
    rt.click("composer-input");
    type_text(&mut rt, "图片问题");
    key(&mut rt, Key::Enter);
    let s = st.lock().unwrap();
    assert_eq!(s.prompt_calls.len(), 1);
    assert_eq!(s.prompt_calls[0].text, "图片问题");
    assert_eq!(s.prompt_calls[0].extras.images.len(), 1);
}

#[test]
fn m2_file_mention_gallery() {
    let temp = crate::harness::IsoTempDir::new("m2-gallery");
    let mut files = rich_block(2, "已读取 · 4 行");
    files.segment_id = "mention-0".into();
    files.title = "路径 有空格.md".into();
    let mut photos = vec![files];
    for i in 1..=2 {
        let file = format!("photo-{i}.png");
        std::fs::write(temp.path().join(&file), omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
        let mut photo = rich_block(0, &file);
        photo.segment_id = format!("image-{i}");
        photo.block_id = format!("img-{i}");
        photos.push(photo);
    }
    let mut rt = article(temp.path(), photos);
    until(&mut rt, |r| r.find("photo-img-1").is_some() && r.find("photo-img-2").is_some());
    assert!(rt.find("file-mention-rich2").is_some());
    assert!(has_text(&rt, "已读取 · 4 行"));
    rt.click("photo-img-1");
    rt.frame(0.016);
    assert!(rt.find("photo-next").is_some());
    let close = rt.find_by_role("button", "关闭预览").unwrap();
    assert!(close.rect[1] >= 44., "preview controls overlap native chrome: {:?}", close.rect);
    key(&mut rt, Key::Right);
    assert!(has_text(&rt, "2 / 2"));
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(rt.find("image-preview").is_none());
    assert!(rt.find("photo-img-1").is_some());
}

#[test]
fn m2_attachments_preserve_each_error_and_valid_neighbors() {
    let dir = crate::harness::IsoTempDir::new("m2-mixed");
    let files = ["bad.png", "movie.mp4", "big.jpg", "good.png", "read.md"].map(|name| dir.path().join(name));
    for f in &files {
        std::fs::write(f, "text").unwrap();
    }
    std::fs::File::create(&files[2]).unwrap().set_len(20 * 1024 * 1024 + 1).unwrap();
    std::fs::write(&files[3], omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    let (mut rt, st) = history_window(2);
    rt.drop_files(files.to_vec(), Some((510., 490.)));
    until(&mut rt, |rt| {
        rt.find("attachment-preview-0").is_some()
            && rt.find("attachment-preview-1").is_some()
            && has_text(rt, "无法解码")
    });
    for error in ["bad.png", "movie.mp4", "big.jpg", "不支持此媒体", "20 MiB"] {
        assert!(has_text(&rt, error), "missing attachment issue {error}");
    }
    rt.click("dismiss-attachment-error");
    rt.frame(0.4);
    assert!(rt.find("attachment-preview-1").is_some() && !has_text(&rt, "无法解码"));
    rt.click("composer-input");
    key(&mut rt, Key::Enter);
    let s = st.lock().unwrap();
    let cmd = s.prompt_calls.last().unwrap();
    assert_eq!(cmd.extras.images.len(), 1);
    assert!(cmd.text.contains("read.md") && !cmd.text.contains("bad.png"));
}

#[test]
fn m2_attachment_inline_pill_opens_in_place() {
    let (mut rt, _) = history_window(2);
    rt.click("composer-input");
    rt.paste(&"长".repeat(1001));
    rt.settle_all();
    rt.frame(0.4);
    let [x, y, _, h] =
        rt.elements().into_iter().find(|e| e.key.as_deref() == Some("composer-input")).unwrap().rect;
    rt.pointer_move(x + 10., y + h / 2.);
    rt.pointer_down(x + 10., y + h / 2.);
    rt.pointer_up(x + 10., y + h / 2.);
    rt.frame(0.02);
    assert!(rt.find("capsule-edit").is_some(), "clicking the numbered pill must open the same editor as the tray");
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.composer().text, "#1");
}

#[test]
fn m2_secret_empty_name_and_raw_paste() {
    use omp_protocol::{ComposerAction, SupervisorCommand};
    let (mut rt, st) = history_window(2);
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    rt.click("composer-input");
    let value = "sk-test-bogus-fixture-for-m2-only";
    rt.paste(value);
    rt.frame(0.016);
    assert!(rt.find("secret-name").is_some() && !has_text(&rt, value));
    key(&mut rt, Key::Enter);
    {
        let mut s = st.lock().unwrap();
        let protected=s.commands.iter().filter(|cmd| matches!(cmd,
            SupervisorCommand::Composer(r) if matches!(&r.action,ComposerAction::Secret{name,value:v} if name.is_empty() && v.0==value))).count();
        assert_eq!(protected, 1);
        assert!(!format!("{:?}", s.commands).contains(value));
        reply(&mut s, 0, serde_json::json!({"reference":"@s:session-123"}));
    }
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "@s:session-123");
    rt.click("composer-input");
    ctrl(&mut rt, 'a');
    let long = "原始内容".repeat(251);
    type_text(&mut rt, &long);
    ctrl(&mut rt, 'a');
    ctrl(&mut rt, 'x');
    assert_eq!(clip.text().unwrap().as_str(), long.as_str());
    input(&mut rt, Key::Command('v'), Mods::CMD | Mods::CTRL | Mods::SHIFT);
    // Rune queues even the in-memory clipboard read for the next input frame.
    rt.frame(0.016);
    assert!(rt.state.composer().text == long);
    assert_eq!(rt.state.composer().pills().count(), 0);
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn m2_vision_guard_keeps_existing_draft() {
    use omp_protocol::SupervisorNotification;
    let dir = crate::harness::IsoTempDir::new("m2-vision");
    let img = dir.path().join("光线.png");
    std::fs::write(&img, omp_app::shell::assets::TRAY_ICON_PNG).unwrap();
    let (mut rt, st) = history_window(2);
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("composer-mic") && e.disabled));
    let change_model = |rt: &mut Runtime<OmpAppShell>, vision: bool| {
        {
            let mut s = st.lock().unwrap();
            let c = s.conversation.entry("a".into()).or_default();
            c.vision = Some(vision);
            c.model = Some(if vision { "local/photo" } else { "local/text" }.into());
            s.notify(SupervisorNotification::SessionViewChanged { session_id: "a".into() });
        }
        rt.frame(0.016);
    };
    change_model(&mut rt, true);
    rt.click("composer-input");
    type_text(&mut rt, "原有说明");
    rt.drop_files(vec![img.clone()], Some((510., 490.)));
    until(&mut rt, |r| r.find("attachment-preview-0").is_some());
    let draft = rt.state.composer().text.clone();
    change_model(&mut rt, false);
    rt.drop_files(vec![img], Some((510., 490.)));
    until(&mut rt, |r| r.find("vision-prompt").is_some());
    rt.click("keep-draft");
    rt.frame(0.02);
    assert_eq!(rt.state.composer().text, draft);
    assert_eq!(rt.state.composer().pills().count(), 1);
    rt.click("composer-input");
    key(&mut rt, Key::Enter);
    assert!(rt.find("vision-prompt").is_some());
    assert!(st.lock().unwrap().prompt_calls.is_empty());
    rt.click("choose-vision");
    rt.frame(0.02);
    assert!(rt.find("model-picker").is_some());
    reply(
        &mut st.lock().unwrap(),
        0,
        serde_json::json!({"items":[{"label":"local/photo","insert":"^local/photo","vision":true}]}),
    );
    rt.frame(0.016);
    rt.click("model-confirm");
    rt.frame(0.016);
    reply(&mut st.lock().unwrap(), 0, serde_json::json!({"activeModel":"local/photo","vision":true}));
    change_model(&mut rt, true);
    assert_eq!(rt.state.composer().text, draft);
    rt.click("composer-input");
    key(&mut rt, Key::Enter);
    let s = st.lock().unwrap();
    assert_eq!(s.prompt_calls.len(), 1);
    assert_eq!(s.prompt_calls[0].text, "原有说明");
    assert_eq!(s.prompt_calls[0].extras.images.len(), 1);
}

#[test]
fn m2_delayed_raw_paste_keeps_draft_ownership() {
    let (mut rt, st) = history_window(2);
    st.lock().unwrap().upsert_summary(
        sample_summary("b", "root", "另一个草稿", SessionTemperature::ColdMtp, 0),
        SessionActivityState::Idle,
        false,
    );
    rt.click("composer-input");
    type_text(&mut rt, "草稿甲");
    let request = |rt: &mut Runtime<OmpAppShell>| {
        input(rt, Key::Command('v'), Mods::CMD | Mods::CTRL | Mods::SHIFT);
        let reads = rt.take_clipboard_read_requests();
        assert_eq!(reads.len(), 1);
        reads[0].id
    };
    let id = request(&mut rt);
    rt.update(|s, tx| {
        s.select_sidebar_session("root", "b");
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "b");
    rt.click("composer-input");
    type_text(&mut rt, "草稿乙");
    assert!(rt.complete_clipboard_read(id, rune::ClipboardContent::new("只属于甲")));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "草稿乙");
    let id = request(&mut rt);
    type_text(&mut rt, "新输入");
    assert!(rt.complete_clipboard_read(id, rune::ClipboardContent::new("过期")));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "草稿乙新输入");
    rt.update(|s, tx| {
        s.select_sidebar_session("root", "a");
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "草稿甲");
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}

#[test]
fn m2_native_paste_does_not_follow_a_switched_session() {
    let (mut rt, st) = history_window(2);
    st.lock().unwrap().upsert_summary(
        sample_summary("b", "root", "另一会话", SessionTemperature::ColdMtp, 0),
        SessionActivityState::Idle,
        false,
    );
    rt.click("composer-input");
    type_text(&mut rt, "草稿甲");
    ctrl(&mut rt, 'v');
    ctrl(&mut rt, 'v');
    let reads = rt.take_paste_requests();
    assert_eq!(reads.len(), 2);
    assert!(rt.has_pending_paste());
    rt.update(|s, tx| {
        s.select_sidebar_session("root", "b");
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), "b");
    let dir = crate::harness::IsoTempDir::new("m2-clipboard");
    let a = dir.path().join("仅甲.txt");
    let b = dir.path().join("仅乙.txt");
    std::fs::write(&a, "甲").unwrap();
    std::fs::write(&b, "乙").unwrap();
    assert!(!rt.has_pending_paste());
    assert!(!rt.complete_paste(reads[0].id, Some(rune::ClipboardContent::new("仅甲"))));
    assert!(!rt.complete_paste(reads[1].id, Some(rune::ClipboardContent::default().with_files([a]))));
    rt.frame(0.016);
    assert!(rt.state.composer().text.is_empty(), "late paste went to B");
    rt.click("composer-input");
    type_text(&mut rt, "草稿乙");
    ctrl(&mut rt, 'v');
    let reads = rt.take_paste_requests();
    assert_eq!(reads.len(), 1);
    type_text(&mut rt, "后缀");
    assert!(rt.complete_paste(reads[0].id, Some(rune::ClipboardContent::new("仅乙"))));
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "草稿乙仅乙后缀");
    ctrl(&mut rt, 'v');
    let reads = rt.take_paste_requests();
    assert_eq!(reads.len(), 1);
    assert!(rt.complete_paste(reads[0].id, Some(rune::ClipboardContent::default().with_files([b]))));
    until(&mut rt, |r| r.find("attachment-preview-0").is_some());
    assert_eq!(rt.state.composer().text, "草稿乙仅乙后缀#1");
    assert!(has_text(&rt, "仅乙.txt"));
    assert!(!has_text(&rt, "仅甲.txt"));
    rt.update(|s, tx| {
        s.select_sidebar_session("root", "a");
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.composer().text, "草稿甲");
    assert!(rt.find("attachment-tray").is_none());
    assert!(st.lock().unwrap().prompt_calls.is_empty());
}
