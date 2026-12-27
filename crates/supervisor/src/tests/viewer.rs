//! Display names belong to local user attachments, not to unrelated projections.
use super::*;
use omp_protocol::PromptImage;

fn image_entry(sid: &str, id: &str, role: &str) -> CommittedEntry {
    CommittedEntry {
        session_id: sid.into(),
        entry_id: id.into(),
        seq: 0,
        parent_id: None,
        role: role.into(),
        created_at_ms: 10,
        preview_text: "看图".into(),
        blocks: vec![RenderBlock {
            block_id: format!("{id}:image-1"),
            entry_id: id.into(),
            segment_id: "image-1".into(),
            content_epoch: 1,
            category: RenderBlockCategory::MarkdownText,
            title: "图片".into(),
            tool_name: None,
            status: BlockStatus::Done,
            summary: "图片".into(),
            body_blob_id: None,
        }],
    }
}

#[test]
fn m2_viewer_image_names() {
    let dir = tempdir().unwrap();
    let db = dir.path().join("mtp.db");
    let engine = SupervisorEngine::open(&db, 3).unwrap();
    let mut p = prompt_cmd("viewer", "d:/viewer", "req-img", WorkerMode::FullRepo);
    p.text = "看图".into();
    p.extras.images.push(PromptImage {
        name: r"C:\private\海 报.png".into(),
        mime: "image/png".into(),
        bytes: std::sync::Arc::from(&b"abc"[..]),
    });
    let sink = engine.command_sink();
    sink.send(SupervisorCommand::SendPrompt(p)).unwrap();
    sink.flush_for_test();
    for (seq, (id, role, body)) in
        [("user", "user", "YWJj"), ("assistant", "assistant", "YWJj"), ("another", "user", "ZGVm")]
            .into_iter()
            .enumerate()
    {
        let entry = image_entry("viewer", id, role);
        sink.send_inbound_for_test(FencedInbound {
            worker_id: "full-1".into(),
            incarnation: 1,
            seq: seq as u64 + 1,
            payload: WorkerInbound::EntryCommitted {
                session_id: "viewer".into(),
                request_id: Some("req-img".into()),
                block_bodies: HashMap::from([(
                    entry.blocks[0].block_id.clone(),
                    format!("data:image/png;base64,{body}"),
                )]),
                entry,
            },
        })
        .unwrap();
    }
    sink.flush_for_test();
    let view = engine.read_view().get_session_view("viewer", 8).unwrap();
    engine.shutdown().unwrap();
    let titles = view.committed_entries.iter().map(|e| e.blocks[0].title.as_str()).collect::<Vec<_>>();
    assert_eq!(titles, ["海 报.png", "图片", "图片"]);
    let tail = MtpReader::open(&db).unwrap().get_committed_tail("viewer", 8).unwrap().unwrap();
    assert_eq!(tail.entries[0].blocks[0].title, "海 报.png");
    assert_eq!(tail.block_bodies["user:image-1"], "data:image/png;base64,YWJj");
}

#[test]
fn m2_viewer_replay_title() {
    let dir = tempdir().unwrap();
    let db = dir.path().join("mtp.db");
    let mut mtp = MtpWriter::open(&db).unwrap();
    let path = dir.path().join("external.jsonl");
    let summary = SessionSummary {
        session_id: "s".into(),
        root_id: "r".into(),
        repo_root: "d:/viewer".into(),
        cwd: "d:/viewer".into(),
        title: "看图".into(),
        temperature: SessionTemperature::ColdMtp,
        worker_mode: WorkerMode::FullRepo,
        turn_count: 0,
        last_activity_ms: 1,
        start_meta: None,
    };
    let mut original = image_entry("s", "e", "user");
    let mut text = original.blocks[0].clone();
    text.segment_id = "text-0".into();
    text.block_id = "e:text-0".into();
    text.title = "用户".into();
    original.blocks.insert(0, text);
    original.blocks[1].title = "原始文件名.png".into();
    mtp.ingest_committed_session(&summary, None, &[original], &HashMap::new()).unwrap();
    let msg = json!({"type":"message","id":"e","message":{"role":"user","content":[{"type":"text","text":"看图"},{"type":"image","mimeType":"image/png","data":"YWJj"}]}});
    std::fs::write(&path, format!("{msg}\n")).unwrap();
    crate::jsonl_sync::sync_external_jsonl_to_writer(&mut mtp, "s", &path, 0, 0, 1).unwrap();
    let mut reader = MtpReader::open(&db).unwrap();
    let tail = reader.get_committed_tail("s", 8).unwrap().unwrap();
    let mut e = tail.entries[0].clone();
    assert_eq!(e.blocks[1].title, "原始文件名.png");
    assert_eq!(tail.block_bodies["e:image-1"], "data:image/png;base64,YWJj");
    e.blocks[1].block_id = "e:image-3".into();
    e.blocks[1].segment_id = "image-3".into();
    e.blocks[1].title = "图片".into();
    mtp.upsert_committed_entry(&e, &HashMap::new(), None).unwrap();
    assert_eq!(reader.get_committed_tail("s", 8).unwrap().unwrap().entries[0].blocks[1].title, "图片");
}
