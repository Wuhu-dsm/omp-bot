//! The real worker is driven by Rune input. The only model is the loopback server.
use crate::{
    harness::{IsoTempDir, has_text, launch_headless},
    loopback_llm::{LoopbackLlmServer, LoopbackTurnScript},
    m1_fullstack::{assert_clean_runtime_logs, pump_until, send_prompt_text},
};
use omp_app::{OmpAppShell, shell::welcome::WorkspaceTarget};
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, MtpReader, SupervisorEngine, WorkerRuntimeConfig};
use rune::{Key, KeyEvent, Runtime};
use std::{sync::Arc, time::Duration};
type Window = Runtime<OmpAppShell>;
mod history;
use history::{exercise_cold_history, seed_cold_history};

fn press(rt: &mut Window, key: Key) {
    rt.key(KeyEvent::from(key));
    rt.frame(0.016);
}
fn input(rt: &mut Window, text: &str) {
    press(rt, Key::Text(text.to_string()));
}
fn click(rt: &mut Window, id: &str) {
    assert!(rt.find(id).is_some(), "missing {id} at {:?}, err={:?}", rt.state.screen(), rt.state.last_error());
    rt.click(id);
    rt.frame(0.016);
}
fn until(rt: &mut Window, label: &str, p: impl FnMut(&Window) -> bool) {
    pump_until(rt, Duration::from_secs(15), label, p);
}
fn ready(rt: &mut Window, id: &str) {
    until(rt, id, |r| r.find(id).is_some());
}
fn side_count(rt: &Window) -> usize {
    rt.state.active_turns().iter().filter(|t| t.preview_text.contains("来自侧问")).count()
}

fn conversation_fixture(
    root: &std::path::Path,
    steering: &str,
) -> (WorkerRuntimeConfig, LoopbackLlmServer, std::path::PathBuf) {
    let (repo_root, natives_dir) = crate::harness::worker_paths();
    let cfg = WorkerRuntimeConfig {
        natives_dir,
        repo_root,
        agent_dir: root.join("agent"),
        session_dir: root.join("sessions"),
        daemon_dir: root.join("daemon"),
        home_dir: root.join("home"),
        temp_dir: root.join("tmp"),
        persistent_auth: true,
        default_model: Some("loopback/loopback-model".into()),
        extra_env: Vec::new(),
        scrub_ambient_providers: true,
    };
    let work = root.join("隔离 工作区");
    for d in [&work, &cfg.agent_dir, &cfg.session_dir, &cfg.daemon_dir, &cfg.home_dir, &cfg.temp_dir] {
        std::fs::create_dir_all(d).unwrap();
    }
    std::fs::write(work.join("测试 报告.md"), "回环").unwrap();
    std::fs::write(
        cfg.agent_dir.join("config.yml"),
        format!("retry:\n  enabled: false\nsteeringTarget: {steering}\n"),
    )
    .unwrap();
    let llm = LoopbackLlmServer::start();
    llm.write_models_yml(&cfg.agent_dir);
    let models = cfg.agent_dir.join("models.yml");
    std::fs::write(
        &models,
        std::fs::read_to_string(&models).unwrap().replace("input: [text]", "input: [text, image]"),
    )
    .unwrap();
    (cfg, llm, work)
}

fn conversation_window(mut shell: OmpAppShell, work: &std::path::Path) -> Window {
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "r".into(),
        label: "隔离".into(),
        repo_root: work.to_string_lossy().into_owned(),
        cwd: work.to_string_lossy().into_owned(),
        branch: "main".into(),
    });
    shell.cycle_welcome_target();
    shell.probe_initial_auth();
    let mut rt = launch_headless(shell);
    until(&mut rt, "loopback auth", |r| r.state.auth_status().configured);
    assert_eq!(rt.state.active_root_id(), "r");
    rt
}

#[test]
fn l25_m2_configured_steering() {
    // A separate cold Worker reads the real setting. The overview cannot override it.
    let dir = IsoTempDir::new("omp-l25-m2-aside");
    let (cfg, llm, work) = conversation_fixture(dir.path(), "aside");
    let db = cfg.home_dir.join("mtp.db");
    let engine =
        Arc::new(SupervisorEngine::open_with_config(&db, DEFAULT_MAX_CONCURRENT_LSP, cfg.clone()).unwrap());
    let mut rt = conversation_window(
        OmpAppShell::new_with_ui_state(engine.clone(), Some(cfg.home_dir.join("ui_state.json"))),
        &work,
    );
    llm.push_turn(LoopbackTurnScript::SlowStream {
        reasoning: "生成中".into(),
        initial_chunk: format!("配置分流中\n\n{}\n\n", "测试 ".repeat(160)),
        hold_ms: 30000,
    });
    send_prompt_text(&mut rt, "主问题");
    until(&mut rt, "live main", |r| r.state.is_active_streaming() && has_text(r, "配置分流中"));
    let sid = rt.state.active_session_id().to_owned();
    let state = || engine.read_view().get_session_view(&sid, 50).unwrap().conversation;
    assert!(state().aside_steering);
    click(&mut rt, "aside-overview");
    ready(&mut rt, "aside-main");
    assert!(rt.find("aside-steering").is_none());
    press(&mut rt, Key::Escape);
    send_prompt_text(&mut rt, "/usage");
    ready(&mut rt, "usage-panel");
    press(&mut rt, Key::Escape);
    assert_eq!((llm.main_request_count(), llm.side_queries()), (1, 0));
    send_prompt_text(&mut rt, "[[SIDE_A]]");
    until(&mut rt, "routed side answer", |r| has_text(r, "侧问独立回答") && r.find("aside-inject").is_some());
    assert_eq!((llm.main_request_count(), llm.side_queries(), rt.state.is_active_streaming()), (1, 1, true));
    assert!(state().queue.is_empty());
    llm.release_main();
    until(&mut rt, "main complete", |r| !r.state.is_active_streaming());
    assert_eq!(llm.main_request_count(), 1);
    assert!(!rt.state.active_turns().iter().any(|t| t.preview_text.contains("[[SIDE_A]]")));
    drop(rt);
    engine.shutdown().unwrap();
    assert_eq!(engine.read_view().host_telemetry(), (0, 0));
    assert_clean_runtime_logs(&cfg.home_dir);
}

#[test]
fn l25_m2_conversation() {
    let dir = IsoTempDir::new("omp-l25-m2-");
    let root = dir.path();
    let (cfg, llm, work) = conversation_fixture(root, "steer");
    let db = cfg.home_dir.join("mtp.db");
    let ui = cfg.home_dir.join("ui_state.json");
    let start =
        || Arc::new(SupervisorEngine::open_with_config(&db, DEFAULT_MAX_CONCURRENT_LSP, cfg.clone()).unwrap());
    let engine = start();
    let window = |engine: Arc<SupervisorEngine>| OmpAppShell::new_with_ui_state(engine, Some(ui.clone()));
    let mut rt = conversation_window(window(engine.clone()), &work);
    click(&mut rt, "composer-input");
    input(&mut rt, "^");
    until(&mut rt, "available authenticated model", |r| {
        r.find("completion-item-0").is_some() && has_text(r, "loopback/loopback-model")
    });
    case_eq!(models, has_text(&rt, "loopback/loopback-model"), true);
    press(&mut rt, Key::Escape);
    rt.state.composer_mut().replace_text_recorded("");
    input(&mut rt, "@测试");
    until(&mut rt, "read-only file completion", |r| has_text(r, "测试 报告.md"));
    press(&mut rt, Key::Enter);
    case_eq!(mention, rt.state.composer().text.contains("测试 报告.md"), true);
    let mention = rt.state.composer().text.trim().to_owned();
    rt.state.composer_mut().replace_text_recorded("");
    input(&mut rt, "pleas");
    ready(&mut rt, "composer-prediction");
    press(&mut rt, Key::Right);
    case_eq!(word, rt.state.composer().text.as_str(), "please");
    assert_eq!(llm.main_request_count(), 0);
    rt.state.composer_mut().replace_text_recorded("");
    rt.paste("隔离内容\n".repeat(1000));
    rt.frame(0.016);
    until(&mut rt, "paste to local file", |r| r.state.composer().text.starts_with("local://"));
    let local = rt.state.composer().text.trim().to_string();
    case_eq!(local, local.strip_prefix("local://").is_some_and(|name| !name.is_empty()), true);
    rt.state.composer_mut().replace_text_recorded("");
    let secret = "sk-test-m2-synthetic-dont-log";
    rt.paste(secret);
    rt.frame(0.016);
    ready(&mut rt, "secret-prompt");
    input(&mut rt, "demo");
    press(&mut rt, Key::Enter);
    until(&mut rt, "protected reference", |r| r.state.composer().text.contains("@s:demo"));
    assert!(!has_text(&rt, secret));
    rt.state.composer_mut().replace_text_recorded("");
    input(&mut rt, "@s:de");
    until(&mut rt, "secret metadata only", |r| r.find("completion-item-0").is_some() && has_text(r, "demo"));
    assert!(!has_text(&rt, secret));
    press(&mut rt, Key::Enter);
    case_eq!(secret_candidates, rt.state.composer().text.trim(), "@s:demo");
    rt.state.composer_mut().replace_text_recorded("");

    llm.push_turn(LoopbackTurnScript::SlowStream {
        reasoning: "主线思考".into(), // The SDK's secret redactor keeps an incomplete final line until the next delta.
        initial_chunk: format!("主线正在运行\n\n{}\n\n", "中间数据 ".repeat(120)),
        hold_ms: 30000,
    });
    send_prompt_text(&mut rt, &format!("主问题 {local} {mention} @s:demo"));
    until(&mut rt, "live main", |r| r.state.is_active_streaming() && has_text(r, "主线正在运行"));
    let sid = rt.state.active_session_id().to_string();
    let file = rt
        .state
        .active_turns()
        .iter()
        .find(|turn| turn.role == "fileMention")
        .expect("no projected auto-read file");
    case_eq!(
        file,
        file.blocks.iter().any(|b| b.title.ends_with("测试 报告.md") && b.summary.contains("1 行")),
        true
    );
    assert!(file.blocks.iter().all(|b| !b.summary.contains("回环")));
    // Explicit side questions work alongside the normal queue.
    send_prompt_text(&mut rt, "/btw [[SIDE_SLOW]]");
    until(&mut rt, "side during main", |r| llm.side_queries() == 1 && r.find("aside-stop").is_some());
    click(&mut rt, "aside-stop");
    ready(&mut rt, "aside-retry");
    case_eq!(stop_aside, rt.state.is_active_streaming(), true);
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    click(&mut rt, "aside-retry");
    until(&mut rt, "retry side only", |r| r.find("aside-copy").is_some() && has_text(r, "中断后侧问重试成功"));
    click(&mut rt, "aside-copy");
    let copied = clip.text().expect("side answer not copied");
    case_eq!(
        retry_aside,
        (copied.as_str(), llm.side_queries(), llm.main_request_count(), rt.state.is_active_streaming()),
        ("中断后侧问重试成功", 2, 1, true)
    );
    click(&mut rt, "aside-close");
    send_prompt_text(&mut rt, "? [[SIDE_A]]");
    until(&mut rt, "side answer", |r| has_text(r, "侧问独立回答") && r.find("aside-inject").is_some());
    click(&mut rt, "aside-input");
    input(&mut rt, "[[SIDE_B]]");
    press(&mut rt, Key::Enter);
    until(&mut rt, "side follow-up", |r| has_text(r, "侧问追答完成") && r.find("aside-inject").is_some());
    click(&mut rt, "aside-note");
    input(&mut rt, "PRIVATE_MEMO_ONLY");
    click(&mut rt, "aside-note");
    click(&mut rt, "aside-inject");
    click(&mut rt, "aside-cancel-inject");
    case_eq!(cancel, side_count(&rt), 0);
    click(&mut rt, "aside-inject");
    click(&mut rt, "aside-confirm");
    assert!(rt.state.is_active_streaming());
    click(&mut rt, "aside-close");
    send_prompt_text(&mut rt, "/usage");
    ready(&mut rt, "usage-panel");
    until(&mut rt, "reported statistics", |r| has_text(r, "服务商未提供额度数据"));
    press(&mut rt, Key::Escape);
    click(&mut rt, "context-ring");
    until(&mut rt, "live context", |r| has_text(r, "工具定义") && has_text(r, "系统提示"));
    press(&mut rt, Key::Escape);
    case_eq!(usage, (llm.main_request_count(), rt.state.is_active_streaming()), (1, true));
    assert!(!engine.read_view().get_session_view(&sid, 50).unwrap().conversation.aside_steering);
    let view = engine.read_view().get_session_view(&sid, 50).unwrap();
    assert!(view.conversation.queue.is_empty(), "{:?}", view.conversation.queue);
    send_prompt_text(&mut rt, "同名消息");
    ready(&mut rt, "queue-edit-0");
    let view = engine.read_view().get_session_view(&sid, 50).unwrap();
    assert_eq!(view.conversation.queue.len(), 1, "{:?}", view.conversation.queue);
    assert_eq!(view.conversation.queue[0].text, "同名消息");
    input(&mut rt, "同名消息");
    let png = work.join("分块.png");
    let mut v = 23_u32;
    let rgba: Vec<u8> = (0..512 * 512 * 4)
        .map(|i| {
            v = v.wrapping_mul(1664525).wrapping_add(1013904223);
            if i % 4 == 3 { 255 } else { (v >> 24) as u8 }
        })
        .collect();
    let bytes = rune::encode_png_rgba8(512, 512, &rgba).unwrap();
    assert!(bytes.len() > omp_protocol::MAX_BLOB_CHUNK_BYTES);
    std::fs::write(&png, &bytes).unwrap();
    rt.drop_files(vec![png.clone()], Some((510., 490.)));
    ready(&mut rt, "attachment-preview-0");
    assert_eq!(rt.state.composer().pills().count(), 1);
    assert!(rt.state.composer().text.contains("同名消息"));
    press(&mut rt, Key::Enter);
    ready(&mut rt, "queue-edit-1");
    until(&mut rt, "queued photo", |r| r.find("queue-photo-1").is_some());
    let image = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("queue-photo-1")).unwrap();
    assert_eq!(&image.rect[2..], &[27., 27.]);
    assert!(rt.find("queue-photo-0").is_none());
    let view = engine.read_view().get_session_view(&sid, 50).unwrap();
    let q = &view.conversation.queue;
    assert_eq!(q.len(), 2);
    assert_eq!(q[1].images, ["分块.png"], "{q:?}");
    assert_eq!(q[0].text, q[1].text);
    assert_ne!(q[0].id, q[1].id);
    drop(rt);
    let mut rt = launch_headless(window(engine.clone()));
    assert_eq!(rt.state.active_session_id(), sid);
    ready(&mut rt, "queue-edit-1");
    until(&mut rt, "queued photo", |r| r.find("queue-photo-1").is_some());
    let image = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("queue-photo-1")).unwrap();
    assert_eq!(&image.rect[2..], &[27., 27.]);
    assert!(rt.find("queue-photo-0").is_none());
    assert!(has_text(&rt, "1 张图片"), "queue lost image before editing");
    click(&mut rt, "queue-edit-1");
    assert_eq!(rt.state.composer().text, "同名消息");
    rt.state.composer_mut().replace_text_recorded("编辑后图片");
    press(&mut rt, Key::Enter);
    until(&mut rt, "edit pending image", |r| has_text(r, "编辑后图片"));
    assert!(has_text(&rt, "1 张图片"), "queue lost image during editing");
    // Editing a second queued item can add an image without writing the
    // editor's placeholder into the protocol or changing its neighbour.
    click(&mut rt, "queue-edit-0");
    rt.drop_files(vec![png], Some((510., 490.)));
    ready(&mut rt, "attachment-preview-0");
    press(&mut rt, Key::Enter);
    until(&mut rt, "queue edit published", |_| {
        let v = engine.read_view().get_session_view(&sid, 50).unwrap();
        v.conversation.queue[0].text != "同名消息" || !v.conversation.queue[0].images.is_empty()
    });
    let edited = engine.read_view().get_session_view(&sid, 50).unwrap();
    let pair = &edited.conversation.queue;
    assert_eq!(pair[0].text, "同名消息", "a literal attachment placeholder leaked out of a queue edit");
    assert_eq!(pair[0].images, ["分块.png"]);
    assert_eq!(pair[1].images, ["分块.png"]);
    assert_eq!(pair[1].text, "编辑后图片");
    click(&mut rt, "queue-withdraw-0");
    until(&mut rt, "withdrawn by id", |r| r.find("queue-edit-1").is_none() && has_text(r, "编辑后图片"));
    llm.release_main();
    until(&mut rt, "saved queued turn", |r| {
        llm.main_request_count() == 2
            && !r.state.is_active_streaming()
            && r.state.active_turns().iter().any(|t| t.preview_text.contains("编辑后图片"))
    });
    assert!(rt.find("queue-card").is_none());
    let sent = llm.last_messages();
    assert_eq!(sent.len(), 2);
    let sent_image = sent[1]["content"].to_string();
    assert!(
        sent_image.contains("编辑后图片") && sent_image.contains("image_url") && !sent_image.contains("同名消息")
    );
    let parts = sent[1]["content"].as_array().unwrap();
    case_eq!(delivered, parts.iter().filter(|part| part["type"] == "image_url").count(), 1);
    assert_eq!(
        parts.iter().filter(|part| part["text"].as_str().is_some_and(|s| s.contains("编辑后图片"))).count(),
        1
    );
    until(&mut rt, "one side entry", |r| side_count(r) == 1);
    click(&mut rt, "aside-overview");
    ready(&mut rt, "aside-topic-0");
    click(&mut rt, "aside-topic-0");
    ready(&mut rt, "aside-inject");
    click(&mut rt, "aside-inject");
    assert!(rt.find("aside-inject-dialog").is_none());
    click(&mut rt, "aside-close");
    assert_eq!(llm.main_request_count(), 2);
    llm.fail_next();
    send_prompt_text(&mut rt, "手动重试");
    ready(&mut rt, "retry-turn");
    assert_eq!(llm.main_request_count(), 3);
    click(&mut rt, "composer-input");
    rt.state.composer_mut().insert("保留草稿");
    press(&mut rt, Key::Function(5));
    press(&mut rt, Key::Function(5));
    until(&mut rt, "retry once", |r| {
        llm.main_request_count() == 4 && !r.state.is_active_streaming() && r.find("retry-turn").is_none()
    });
    assert_eq!(rt.state.composer().text, "保留草稿");
    let sent = llm.last_messages();
    case_eq!(retry, (sent.len(), sent[2] == sent[3], rt.state.composer().text.as_str()), (4, true, "保留草稿"));
    assert_eq!(llm.side_queries(), 4);
    let tail = MtpReader::open(&db).unwrap().get_committed_tail(&sid, 256).unwrap().unwrap();
    let photo_id = tail
        .entries
        .iter()
        .filter(|e| e.role == "user")
        .flat_map(|e| e.blocks.iter())
        .find(|b| b.segment_id.starts_with("image-"))
        .expect("missing user photo")
        .block_id
        .clone();
    let photo_body = tail.block_bodies.get(&photo_id).expect("missing image bytes");
    let image_url = parts.iter().find_map(|p| p["image_url"]["url"].as_str()).unwrap();
    assert!(
        photo_body.starts_with("data:image/") && photo_body == image_url,
        "restored photo differs from sent image"
    );
    let path = tail.meta.session_file.unwrap();
    let jsonl = std::fs::read_to_string(&path).unwrap();
    case_eq!(injected, jsonl.matches("来自侧问").count(), 1);
    case_eq!(protected, (jsonl.contains(secret), jsonl.contains("[[SIDE_SLOW]]")), (false, false));
    let image_ref = jsonl
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find_map(|v| {
            v["message"]["content"].as_array()?.iter().find(|p| p["type"] == "image")?["data"]
                .as_str()
                .map(str::to_owned)
        })
        .unwrap();
    assert!(image_ref.starts_with("blob:sha256:"));
    let disk = engine.read_view().read_stored_photo(&image_ref).expect("missing externalized image");
    case_eq!(blob, disk == omp_protocol::decode_base64(image_url.split_once(',').unwrap().1).unwrap(), true);
    for invalid in ["blob:sha256:../auth.db", "blob:sha256:", "data:image/png;base64,abc"] {
        assert!(engine.read_view().read_stored_photo(invalid).is_none());
    }
    assert!(!jsonl.contains("PRIVATE_MEMO_ONLY") && !llm.saw_note());
    drop(rt);
    engine.shutdown().unwrap();
    assert_eq!(engine.read_view().host_telemetry(), (0, 0));
    let state = cfg.agent_dir.join("predict/ngram/ngram.snapshot");
    case_eq!(feedback, state.metadata().is_ok_and(|meta| meta.len() > 0), true);
    assert_clean_runtime_logs(&cfg.home_dir);
    seed_cold_history(&db, &work);
    let again = start();
    let mut rt = launch_headless(window(again.clone()));
    assert_eq!(rt.state.active_session_id(), sid);
    assert_eq!(side_count(&rt), 1);
    assert_eq!(rt.state.active_workers(), 0);
    assert!(rt.state.block_bodies().get(&photo_id) == Some(photo_body), "restored data URI changed");
    let photo_key = format!("photo-{photo_id}");
    until(&mut rt, "cold photo", |r| r.find(&photo_key).is_some());
    assert!(!has_text(&rt, "图片暂不可用"));
    assert_eq!(rt.state.active_workers(), 0);
    exercise_cold_history(&mut rt, &again, &sid);
    case_eq!(
        cold,
        (llm.main_request_count(), rt.state.active_workers(), rt.state.active_session_id()),
        (4, 0, sid.as_str())
    );
    click(&mut rt, "aside-overview");
    ready(&mut rt, "aside-topic-0");
    click(&mut rt, "aside-topic-0");
    ready(&mut rt, "aside-branch");
    click(&mut rt, "aside-note");
    assert!(has_text(&rt, "PRIVATE_MEMO_ONLY"), "private note not restored");
    press(&mut rt, Key::Escape);
    click(&mut rt, "aside-branch");
    until(&mut rt, "independent branch", |r| r.state.active_session_id() != sid && side_count(r) >= 1);
    assert_eq!(side_count(&rt), 1, "branch duplicated an already injected response");
    case_eq!(branch, std::fs::read_to_string(&path).unwrap().matches("来自侧问").count(), 1);
    assert_eq!(llm.main_request_count(), 4);
    assert_eq!(llm.prediction_requests(), 0);
    send_prompt_text(&mut rt, "/predict on");
    assert!(rt.state.composer().text.is_empty());
    send_prompt_text(&mut rt, "预测下一句");
    ready(&mut rt, "composer-prediction");
    press(&mut rt, Key::Right);
    case_eq!(prediction, rt.state.composer().text.trim(), "继续核对这次结果");
    assert_eq!(llm.prediction_requests(), 1);
    assert_eq!(llm.main_request_count(), 5);
    rt.state.composer_mut().replace_text_recorded("");
    send_prompt_text(&mut rt, "/predict off");
    assert_eq!(llm.main_request_count(), 5);
    llm.push_turn(LoopbackTurnScript::SlowStream {
        reasoning: "处理首次输入".into(),
        initial_chunk: format!("等待提前发送\n\n{}\n\n", "初始 ".repeat(256)),
        hold_ms: 30000,
    });
    send_prompt_text(&mut rt, "原始输入");
    until(&mut rt, "steer live", |r| r.state.is_active_streaming() && has_text(r, "等待提前发送"));
    assert!(
        !again.read_view().get_session_view(rt.state.active_session_id(), 50).unwrap().conversation.aside_steering
    );
    send_prompt_text(&mut rt, "提前补充唯一标记");
    ready(&mut rt, "queue-steer-0");
    click(&mut rt, "queue-steer-0");
    until(&mut rt, "accepted steer", |r| r.find("queue-card").is_none());
    assert_eq!(llm.main_request_count(), 6, "steering started a concurrent main request");
    llm.release_main();
    until(&mut rt, "steer delivered", |r| llm.main_request_count() >= 7 && !r.state.is_active_streaming());
    assert_eq!(llm.main_request_count(), 7, "a promoted message was sent twice");
    case_eq!(steer, llm.last_messages()[6].to_string().matches("提前补充唯一标记").count(), 1);
    assert_eq!(rt.state.active_turns().iter().filter(|t| t.preview_text.contains("提前补充唯一标记")).count(), 1);
    // Exercise a multi-chunk code block and a large diff all the way through
    // the streaming SDK, the two planes, MTP and a cold UI reconstruction.
    let branch = rt.state.active_session_id().to_owned();
    let mut body = String::from("开头仅一次\n\n~~~rust\n");
    let detail = "0123456789abcdef".repeat(14);
    for i in 0..2048 {
        body.push_str(&format!("const ROW_{i}: &str = \"{detail}\";\n"));
    }
    body.push_str("~~~\n\n~~~diff\n@@ -1,1024 +1,1024 @@\n");
    for i in 0..1024 {
        body.push_str(&format!("-旧记录 {i:04}\n+新记录 {i:04}\n"));
    }
    body.push_str("~~~\n\n最后一行仅一次");
    assert!(body.len() > omp_protocol::MAX_BLOB_CHUNK_BYTES);
    llm.push_turn(LoopbackTurnScript::Text { reasoning: "超长正文前置思考".into(), body: body.clone() });
    send_prompt_text(&mut rt, "分块与重建");
    until(&mut rt, "committed long turn", |r| llm.main_request_count() == 8 && !r.state.is_active_streaming());
    let check = |r: &Window| {
        let last = r.state.active_turns().last().unwrap();
        let parts = last.blocks.iter().map(|b| b.category).collect::<Vec<_>>();
        use omp_protocol::RenderBlockCategory::{MarkdownText, Thinking};
        assert_eq!(parts, [Thinking, MarkdownText]);
        let persisted = &r.state.block_bodies()[&last.blocks[1].block_id];
        assert_eq!(persisted.len(), body.len());
        assert!(persisted == &body, "round-trip changed the body");
        assert_eq!(r.state.block_bodies().values().filter(|b| *b == &body).count(), 1);
        assert!(r.state.active_turns().iter().all(|t| t.entry_id != "live-tail"));
    };
    check(&rt);
    let tail = MtpReader::open(&db).unwrap().get_committed_tail(&branch, 8).unwrap().unwrap();
    let block = tail.entries.last().unwrap().blocks.last().unwrap();
    let blob = block.body_blob_id.clone();
    case_eq!(rich, tail.block_bodies.get(&block.block_id) == Some(&body), true);
    assert_eq!(llm.prediction_requests(), 1, "off should prevent further prediction");
    drop(rt);
    let rt = launch_headless(window(again.clone()));
    assert_eq!(rt.state.active_session_id(), branch);
    check(&rt);
    if let Some(blob) = blob {
        assert!(again.get_blob(&blob).is_none(), "committed blob retained in RAM")
    }
    drop(rt);
    assert!(again.read_view().host_telemetry().1 > 0, "the last turn must have used a real Worker");
    again.shutdown().unwrap();
    case_eq!(shutdown, again.read_view().host_telemetry(), (0, 0));
    assert_clean_runtime_logs(&cfg.home_dir);
}
