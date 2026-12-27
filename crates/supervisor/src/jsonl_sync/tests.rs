use super::parse_message_entry;
use omp_protocol::{BlockStatus, RenderBlockCategory, SessionSummary, SessionTemperature, WorkerMode};
use std::io::Write;
use tempfile::tempdir;

use crate::jsonl_sync::{probe_and_parse_tail, sync_external_jsonl_to_writer};
use crate::mtp::{MtpReader, MtpWriter};

#[test]
fn incremental_jsonl_tail_overlay_and_actor_sync_with_zero_read_when_unchanged() {
    let dir = tempdir().unwrap();
    let jsonl_path = dir.path().join("sess.jsonl");
    let db_path = dir.path().join("mtp.db");

    let line0 = "{\"type\":\"session\",\"version\":3,\"id\":\"s-j\",\"timestamp\":\"2026-12-25T10:00:00.000Z\",\"cwd\":\"d:/repo\"}\n";
    let line1 = "{\"type\":\"message\",\"id\":\"e-1\",\"parentId\":null,\"timestamp\":\"2026-12-25T10:00:01.000Z\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n";
    std::fs::write(&jsonl_path, format!("{line0}{line1}")).unwrap();

    let mut writer = MtpWriter::open(&db_path).unwrap();
    let sf_str = jsonl_path.to_string_lossy().into_owned();
    writer
        .upsert_session_meta(
            &SessionSummary {
                session_id: "s-j".into(),
                root_id: "r".into(),
                repo_root: "d:/repo".into(),
                cwd: "d:/repo".into(),
                title: "J".into(),
                temperature: SessionTemperature::ColdMtp,
                worker_mode: WorkerMode::FullRepo,
                turn_count: 0,
                last_activity_ms: 100,
                start_meta: None,
            },
            Some(&sf_str),
        )
        .unwrap();

    let synced = sync_external_jsonl_to_writer(&mut writer, "s-j", &jsonl_path, 0, 0, 0).unwrap();
    assert_eq!(synced, 1);

    let mut reader = MtpReader::open(&db_path).unwrap();
    let tail = reader.get_committed_tail("s-j", 10).unwrap().unwrap();
    assert_eq!(tail.entries.len(), 1);
    assert_eq!(tail.entries[0].entry_id, "e-1");
    assert_eq!(tail.entries[0].role, "user");
    assert_eq!(tail.block_bodies.get("e-1:text-0").map(String::as_str), Some("hello"));

    // Unchanged (len, mtime_ms) skips reading .jsonl completely.
    let unchanged =
        probe_and_parse_tail("s-j", &jsonl_path, tail.meta.synced_bytes, tail.meta.synced_mtime_ms, 1).unwrap();
    assert!(unchanged.is_none());

    // External CLI appends assistant(thinking + toolCall) + toolResult + partial trailing fragment.
    let line2 = "{\"type\":\"message\",\"id\":\"e-2\",\"parentId\":\"e-1\",\"timestamp\":\"2026-12-25T10:00:02.500Z\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"thinking\",\"thinking\":\"plan\"},{\"type\":\"toolCall\",\"id\":\"tc-1\",\"name\":\"bash\",\"arguments\":{\"command\":\"git status\"}}]}}\n";
    let line3 = "{\"type\":\"message\",\"id\":\"e-3\",\"parentId\":\"e-2\",\"timestamp\":\"2026-12-25T10:00:03.000Z\",\"message\":{\"role\":\"toolResult\",\"toolCallId\":\"tc-1\",\"toolName\":\"bash\",\"isError\":false,\"content\":[{\"type\":\"text\",\"text\":\"clean tree\"}]}}\n";
    let partial = "{\"type\":\"message\",\"id\":\"e-4\"";
    let mut f = std::fs::OpenOptions::new().append(true).open(&jsonl_path).unwrap();
    f.write_all(format!("{line2}{line3}{partial}").as_bytes()).unwrap();
    f.flush().unwrap();

    // Read path overlay returns parsed delta with 0 SQLite writes.
    let overlay = probe_and_parse_tail("s-j", &jsonl_path, tail.meta.synced_bytes, tail.meta.synced_mtime_ms, 1)
        .unwrap()
        .unwrap();
    assert_eq!(overlay.entries.len(), 2);
    assert_eq!(overlay.entries[0].entry_id, "e-2");
    assert_eq!(overlay.entries[0].blocks[0].category, RenderBlockCategory::Thinking);
    assert_eq!(overlay.entries[0].blocks[1].category, RenderBlockCategory::ShellExec);
    assert_eq!(overlay.entries[1].entry_id, "e-3");
    assert_eq!(overlay.entries[1].role, "toolResult");
    assert_eq!(overlay.entries[1].blocks[0].status, BlockStatus::Done);
    assert_eq!(overlay.block_bodies.get("e-3:tool-result-tc-1").map(String::as_str), Some("clean tree"));
    // Partial line excluded from cursor so SQLite still has only 1 entry.
    assert!(!overlay.reset_from_start);
    assert_eq!(reader.get_committed_tail("s-j", 10).unwrap().unwrap().entries.len(), 1);

    // Truncated/rewritten file triggers reset_from_start = true.
    std::fs::write(&jsonl_path, format!("{line0}{line1}")).unwrap();
    let reset_overlay = probe_and_parse_tail("s-j", &jsonl_path, overlay.synced_bytes, overlay.synced_mtime_ms, 3)
        .unwrap()
        .unwrap();
    assert!(reset_overlay.reset_from_start);
    assert_eq!(reset_overlay.entries.len(), 1);
}

#[test]
fn m2_jsonl_images_keep_position_and_do_not_leak_payloads() {
    for role in ["user", "assistant", "toolResult"] {
        let val = serde_json::json!({"id":"e","type":"message","message":{
            "role":role,"toolName":"read","toolCallId":"r","content":[
                {"type":"image","mimeType":"image/png","data":"YWJj"},
                {"type":"image","mimeType":"image/png","data":"ZGVm"}]}});
        let (entry, bodies) = parse_message_entry("s", &val, 0).unwrap();
        assert_eq!(bodies.get("e:image-1").map(String::as_str), Some("data:image/png;base64,ZGVm"));
        assert_eq!(entry.blocks.iter().filter(|b| b.segment_id.starts_with("image-")).count(), 2);
        assert!(!entry.preview_text.contains("YWJj") && !format!("{:?}", entry.blocks).contains("ZGVm"));
    }
}

#[test]
fn m2_jsonl_mentions_and_tool_identity() {
    let val = serde_json::json!({"type":"message","id":"file","message":{"role":"fileMention","files":[
        {"path":"检测 文件.md","lineCount":138,"content":"private document"},
        {"path":"large.dat","skippedReason":"tooLarge","content":"skipped"},
        {"path":"test.png","image":{"type":"image","mimeType":"image/png","data":"YWJj"}}
    ]}});
    let (file, bodies) = parse_message_entry("s", &val, 1).unwrap();
    assert_eq!(file.blocks.len(), 4);
    assert_eq!(file.blocks[0].title, "检测 文件.md");
    assert!(file.blocks[0].summary.contains("138 行") && file.blocks[1].summary.contains("过大"));
    assert_eq!(bodies["file:image-2"], "data:image/png;base64,YWJj");
    assert!(!format!("{file:?}{bodies:?}").contains("private document"));
    let result = serde_json::json!({"type":"message","id":"tool","message":{
        "role":"toolResult","toolName":"read","toolCallId":"x","content":"done"}});
    let (tool, _) = parse_message_entry("s", &result, 2).unwrap();
    assert_eq!(tool.blocks[0].segment_id, "tool-x", "cold import must fold into the original call");
}

#[test]
fn m2_jsonl_external_images_are_references_and_never_base64_bodies() {
    let id = format!("blob:sha256:{}", "a".repeat(64));
    let val = serde_json::json!({"id":"u","type":"message","message":{"role":"user","content":[
        {"type":"text","text":"照片"},
        {"type":"image","mimeType":"image/jpeg","data":id},
        {"type":"image","mimeType":"image/png","data":"blob:sha256:../auth.db"}
    ]}});
    let (entry, bodies) = parse_message_entry("s", &val, 0).unwrap();
    assert!(!bodies.contains_key("u:image-1") && !bodies.contains_key("u:image-2"));
    assert_eq!(entry.blocks[1].body_blob_id.as_deref(), Some(id.as_str()));
    assert!(!format!("{entry:?}").contains("auth.db"));
}
