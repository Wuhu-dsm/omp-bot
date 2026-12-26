use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::UNIX_EPOCH;

use omp_protocol::{
    BlockStatus, CommittedEntry, RenderBlock, RenderBlockCategory, classify_tool_category,
};
use serde_json::Value;

use crate::mtp::MtpWriter;

#[derive(Debug, Clone, Default)]
pub struct JsonlTailOverlay {
    pub entries: Vec<CommittedEntry>,
    pub block_bodies: HashMap<String, String>,
    pub synced_bytes: u64,
    pub synced_mtime_ms: i64,
    pub reset_from_start: bool,
}

/// Pure-Rust incremental `.jsonl` tail reader. Performs 0 disk reads of the journal when
/// `(len, mtime_ms)` matches `(synced_bytes, synced_mtime_ms)`, and 0 SQLite writes.
pub fn probe_and_parse_tail(
    session_id: &str,
    session_file: &Path,
    synced_bytes: u64,
    synced_mtime_ms: i64,
    start_seq: u64,
) -> std::io::Result<Option<JsonlTailOverlay>> {
    let meta = std::fs::metadata(session_file)?;
    let file_len = meta.len();
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64);

    if file_len == synced_bytes && mtime_ms == synced_mtime_ms {
        return Ok(None);
    }

    let (offset, reset_from_start) = if file_len > synced_bytes {
        (synced_bytes, false)
    } else {
        (0, synced_bytes > 0)
    };

    let mut file = File::open(session_file)?;
    if offset > 0 {
        file.seek(SeekFrom::Start(offset))?;
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;

    let mut overlay = JsonlTailOverlay {
        entries: Vec::new(),
        block_bodies: HashMap::new(),
        synced_bytes: offset,
        synced_mtime_ms: mtime_ms,
        reset_from_start,
    };

    let mut seq = if reset_from_start { 0 } else { start_seq };
    let mut pos = 0usize;
    while pos < buf.len() {
        let rel_nl = buf[pos..].iter().position(|&b| b == b'\n');
        let (line_end, next_pos) = match rel_nl {
            Some(idx) => (pos + idx, pos + idx + 1),
            None => (buf.len(), buf.len()),
        };
        let raw_line = String::from_utf8_lossy(&buf[pos..line_end]);
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            overlay.synced_bytes = offset + next_pos as u64;
            pos = next_pos;
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            // Unterminated/corrupt trailing fragment while external CLI is mid-write: stop cursor before it.
            if rel_nl.is_none() {
                break;
            }
            overlay.synced_bytes = offset + next_pos as u64;
            pos = next_pos;
            continue;
        };
        overlay.synced_bytes = offset + next_pos as u64;
        pos = next_pos;

        if let Some((entry, bodies)) = parse_message_entry(session_id, &val, seq) {
            seq = seq.saturating_add(1);
            overlay.block_bodies.extend(bodies);
            overlay.entries.push(entry);
        }
    }

    Ok(Some(overlay))
}

/// Actor helper: persists incremental `.jsonl` tail entries into `MtpWriter` and advances sync cursor.
pub fn sync_external_jsonl_to_writer(
    writer: &mut MtpWriter,
    session_id: &str,
    session_file: &Path,
    synced_bytes: u64,
    synced_mtime_ms: i64,
    start_seq: u64,
) -> Result<usize, String> {
    let Some(overlay) = probe_and_parse_tail(
        session_id,
        session_file,
        synced_bytes,
        synced_mtime_ms,
        start_seq,
    )
    .map_err(|e| e.to_string())?
    else {
        return Ok(0);
    };

    for entry in &overlay.entries {
        writer
            .upsert_committed_entry(entry, &overlay.block_bodies, None)
            .map_err(|e| e.to_string())?;
    }
    writer
        .update_session_sync_cursor(
            session_id,
            Some(&session_file.to_string_lossy()),
            overlay.synced_bytes,
            overlay.synced_mtime_ms,
        )
        .map_err(|e| e.to_string())?;
    Ok(overlay.entries.len())
}

fn parse_message_entry(
    session_id: &str,
    val: &Value,
    seq: u64,
) -> Option<(CommittedEntry, HashMap<String, String>)> {
    if val.get("type").and_then(Value::as_str) != Some("message") {
        return None;
    }
    let entry_id = val.get("id").and_then(Value::as_str)?.trim();
    if entry_id.is_empty() {
        return None;
    }
    let parent_id = val.get("parentId").and_then(Value::as_str).map(ToString::to_string);
    let created_at_ms = parse_timestamp_ms(val.get("timestamp"));
    let msg = val.get("message")?;
    let role = msg.get("role").and_then(Value::as_str)?;
    if !matches!(role, "user" | "assistant" | "toolResult") {
        return None;
    }

    let mut blocks = Vec::new();
    let mut bodies = HashMap::new();
    let mut preview_text = String::new();

    match role {
        "user" => {
            let text = extract_text_value(msg.get("content"));
            preview_text = clip_summary(&text, 160);
            let block_id = format!("{entry_id}:text-0");
            bodies.insert(block_id.clone(), text);
            blocks.push(RenderBlock {
                block_id,
                entry_id: entry_id.to_string(),
                segment_id: "text-0".into(),
                content_epoch: 1,
                category: RenderBlockCategory::MarkdownText,
                title: "User".into(),
                tool_name: None,
                status: BlockStatus::Done,
                summary: preview_text.clone(),
                body_blob_id: None,
            });
        }
        "assistant" => {
            let is_err = msg.get("stopReason").and_then(Value::as_str) == Some("error");
            let text_status = if is_err { BlockStatus::Error } else { BlockStatus::Done };
            if let Some(parts) = msg.get("content").and_then(Value::as_array) {
                for (idx, part) in parts.iter().enumerate() {
                    let ptype = part.get("type").and_then(Value::as_str).unwrap_or("");
                    match ptype {
                        "text" => {
                            let text = part.get("text").and_then(Value::as_str).unwrap_or("");
                            let summary = clip_summary(text, 160);
                            if preview_text.is_empty() && !summary.is_empty() {
                                preview_text = summary.clone();
                            }
                            let seg = format!("text-{idx}");
                            let block_id = format!("{entry_id}:{seg}");
                            bodies.insert(block_id.clone(), text.to_string());
                            blocks.push(RenderBlock {
                                block_id, entry_id: entry_id.to_string(), segment_id: seg,
                                content_epoch: 1, category: RenderBlockCategory::MarkdownText,
                                title: "Assistant".into(), tool_name: None, status: text_status,
                                summary, body_blob_id: None,
                            });
                        }
                        "thinking" => {
                            let text = part.get("thinking").and_then(Value::as_str).unwrap_or("");
                            let seg = format!("thinking-{idx}");
                            let block_id = format!("{entry_id}:{seg}");
                            bodies.insert(block_id.clone(), text.to_string());
                            blocks.push(RenderBlock {
                                block_id, entry_id: entry_id.to_string(), segment_id: seg,
                                content_epoch: 1, category: RenderBlockCategory::Thinking,
                                title: "Thinking".into(), tool_name: None, status: text_status,
                                summary: clip_summary(text, 160), body_blob_id: None,
                            });
                        }
                        "toolCall" => {
                            let call_id = part.get("id").and_then(Value::as_str).unwrap_or("call");
                            let name = part.get("name").and_then(Value::as_str).unwrap_or("tool");
                            let args = part.get("arguments").unwrap_or(&Value::Null);
                            let action = args.get("action").and_then(Value::as_str);
                            let args_text = serde_json::to_string_pretty(args).unwrap_or_default();
                            let seg = format!("tool-{call_id}");
                            let block_id = format!("{entry_id}:{seg}");
                            bodies.insert(block_id.clone(), args_text.clone());
                            blocks.push(RenderBlock {
                                block_id, entry_id: entry_id.to_string(), segment_id: seg,
                                content_epoch: 1, category: classify_tool_category(name, action),
                                title: name.to_string(), tool_name: Some(name.to_string()),
                                status: BlockStatus::Done, summary: clip_summary(&args_text, 160),
                                body_blob_id: None,
                            });
                        }
                        _ => {}
                    }
                }
            }
            if preview_text.is_empty() {
                preview_text = msg
                    .get("errorMessage")
                    .and_then(Value::as_str)
                    .map(|s| clip_summary(s, 160))
                    .or_else(|| blocks.first().map(|b| b.summary.clone()))
                    .unwrap_or_default();
            }
        }
        "toolResult" => {
            let tool_name = msg.get("toolName").and_then(Value::as_str).unwrap_or("tool");
            let call_id = msg.get("toolCallId").and_then(Value::as_str).unwrap_or("");
            let is_err = msg.get("isError").and_then(Value::as_bool).unwrap_or(false);
            let text = extract_text_value(msg.get("content"));
            let summary = clip_summary(&text, 160);
            preview_text = summary.clone();
            let seg = if call_id.is_empty() { "tool-result-0".into() } else { format!("tool-result-{call_id}") };
            let block_id = format!("{entry_id}:{seg}");
            bodies.insert(block_id.clone(), text);
            blocks.push(RenderBlock {
                block_id, entry_id: entry_id.to_string(), segment_id: seg, content_epoch: 1,
                category: classify_tool_category(tool_name, None), title: tool_name.to_string(),
                tool_name: Some(tool_name.to_string()),
                status: if is_err { BlockStatus::Error } else { BlockStatus::Done },
                summary, body_blob_id: None,
            });
        }
        _ => return None,
    }

    Some((
        CommittedEntry {
            session_id: session_id.to_string(),
            seq,
            entry_id: entry_id.to_string(),
            parent_id,
            role: role.to_string(),
            preview_text,
            blocks,
            created_at_ms,
        },
        bodies,
    ))
}

fn extract_text_value(val: Option<&Value>) -> String {
    let Some(v) = val else { return String::new(); };
    if let Some(s) = v.as_str() {
        return s.to_string();
    }
    if let Some(arr) = v.as_array() {
        let parts: Vec<&str> = arr
            .iter()
            .filter_map(|item| {
                (item.get("type").and_then(Value::as_str) == Some("text"))
                    .then(|| item.get("text").and_then(Value::as_str))
                    .flatten()
            })
            .collect();
        if !parts.is_empty() {
            return parts.join("\n");
        }
    }
    serde_json::to_string_pretty(v).unwrap_or_default()
}

fn clip_summary(text: &str, max_chars: usize) -> String {
    let single = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let count = single.chars().count();
    if count <= max_chars {
        return single;
    }
    let clipped: String = single.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{clipped}…")
}

fn parse_timestamp_ms(val: Option<&Value>) -> i64 {
    let Some(v) = val else { return 0; };
    if let Some(n) = v.as_i64() {
        return n;
    }
    let Some(s) = v.as_str() else { return 0; };
    parse_iso8601_utc_ms(s).unwrap_or(0)
}

fn parse_iso8601_utc_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let yr: i64 = s[0..4].parse().ok()?;
    let mo: i64 = s[5..7].parse().ok()?;
    let dy: i64 = s[8..10].parse().ok()?;
    let hr: i64 = s[11..13].parse().ok()?;
    let mn: i64 = s[14..16].parse().ok()?;
    let sc: i64 = s[17..19].parse().ok()?;
    let mut ms: i64 = 0;
    if b.len() > 20 && b[19] == b'.' {
        let frac: String = s[20..].chars().take_while(|c| c.is_ascii_digit()).take(3).collect();
        if !frac.is_empty() {
            let mut val: i64 = frac.parse().ok()?;
            for _ in frac.len()..3 { val *= 10; }
            ms = val;
        }
    }
    let days = days_from_civil(yr, mo, dy);
    Some(((days * 86_400 + hr * 3_600 + mn * 60 + sc) * 1_000) + ms)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use omp_protocol::{
        BlockStatus, RenderBlockCategory, SessionSummary, SessionTemperature, WorkerMode,
    };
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
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-j".into(), root_id: "r".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), title: "J".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 100, start_meta: None,
        }, Some(&sf_str)).unwrap();

        let synced = sync_external_jsonl_to_writer(&mut writer, "s-j", &jsonl_path, 0, 0, 0).unwrap();
        assert_eq!(synced, 1);

        let mut reader = MtpReader::open(&db_path).unwrap();
        let tail = reader.get_committed_tail("s-j", 10).unwrap().unwrap();
        assert_eq!(tail.entries.len(), 1);
        assert_eq!(tail.entries[0].entry_id, "e-1");
        assert_eq!(tail.entries[0].role, "user");
        assert_eq!(tail.block_bodies.get("e-1:text-0").map(String::as_str), Some("hello"));

        // Unchanged (len, mtime_ms) skips reading .jsonl completely.
        let unchanged = probe_and_parse_tail(
            "s-j",
            &jsonl_path,
            tail.meta.synced_bytes,
            tail.meta.synced_mtime_ms,
            1,
        )
        .unwrap();
        assert!(unchanged.is_none());

        // External CLI appends assistant(thinking + toolCall) + toolResult + partial trailing fragment.
        let line2 = "{\"type\":\"message\",\"id\":\"e-2\",\"parentId\":\"e-1\",\"timestamp\":\"2026-12-25T10:00:02.500Z\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"thinking\",\"thinking\":\"plan\"},{\"type\":\"toolCall\",\"id\":\"tc-1\",\"name\":\"bash\",\"arguments\":{\"command\":\"git status\"}}]}}\n";
        let line3 = "{\"type\":\"message\",\"id\":\"e-3\",\"parentId\":\"e-2\",\"timestamp\":\"2026-12-25T10:00:03.000Z\",\"message\":{\"role\":\"toolResult\",\"toolCallId\":\"tc-1\",\"toolName\":\"bash\",\"isError\":false,\"content\":[{\"type\":\"text\",\"text\":\"clean tree\"}]}}\n";
        let partial = "{\"type\":\"message\",\"id\":\"e-4\"";
        let mut f = std::fs::OpenOptions::new().append(true).open(&jsonl_path).unwrap();
        f.write_all(format!("{line2}{line3}{partial}").as_bytes()).unwrap();
        f.flush().unwrap();

        // Read path overlay returns parsed delta with 0 SQLite writes.
        let overlay = probe_and_parse_tail(
            "s-j",
            &jsonl_path,
            tail.meta.synced_bytes,
            tail.meta.synced_mtime_ms,
            1,
        )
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
        let reset_overlay = probe_and_parse_tail("s-j", &jsonl_path, overlay.synced_bytes, overlay.synced_mtime_ms, 3).unwrap().unwrap();
        assert!(reset_overlay.reset_from_start);
        assert_eq!(reset_overlay.entries.len(), 1);
    }
}

