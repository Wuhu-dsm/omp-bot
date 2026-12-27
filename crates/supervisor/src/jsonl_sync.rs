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
    if val["type"]=="custom_message" && val["customType"]=="omp-bot-aside" {
        let mut copy=val.clone();
        copy["type"]=Value::String("message".into());
        copy["message"]=serde_json::json!({"role":"user","content":val["content"]});
        return parse_message_entry(session_id,&copy,seq)
    }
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
    if !matches!(role, "user" | "assistant" | "toolResult" | "fileMention") {
        return None;
    }

    let mut blocks = Vec::new();
    let mut bodies = HashMap::new();
    let mut preview_text = String::new();

    let photo = |idx: usize, part: &Value, blocks: &mut Vec<RenderBlock>, bodies: &mut HashMap<String, String>| {
        if part["type"] != "image" {
            return;
        }
        let (Some(mime), Some(data)) = (part["mimeType"].as_str(), part["data"].as_str()) else { return };
        if !mime.starts_with("image/") || data.is_empty() {
            return;
        }
        let seg = format!("image-{idx}");
        let block_id = format!("{entry_id}:{seg}");
        // OMP persists large images as blob references. A reference is never
        // a base64 body and must not replace bytes already committed to MTP.
        let body_blob_id = if data.starts_with("blob:") {
            if crate::blob_store::image_key(data).is_none() {
                return;
            }
            Some(data.to_owned())
        } else {
            bodies.insert(block_id.clone(), format!("data:{mime};base64,{data}"));
            None
        };
        blocks.push(RenderBlock {
            block_id,
            entry_id: entry_id.into(),
            segment_id: seg,
            content_epoch: 1,
            category: RenderBlockCategory::MarkdownText,
            title: "图片".into(),
            tool_name: None,
            status: BlockStatus::Done,
            summary: "图片".into(),
            body_blob_id,
        });
    };
    match role {
        "fileMention" => {
            for (i, file) in msg["files"].as_array()?.iter().enumerate() {
                let Some(path) = file["path"].as_str() else { continue };
                let summary = match file["skippedReason"].as_str() {
                    Some("tooLarge") => "已跳过 · 文件过大".into(),
                    Some(_) => "已跳过 · 不支持的格式".into(),
                    None if file["image"].is_object() => "已读取 · 图片".into(),
                    None => file["lineCount"]
                        .as_u64()
                        .map(|n| format!("已读取 · {n} 行"))
                        .unwrap_or_else(|| "已读取".into()),
                };
                if preview_text.is_empty() {
                    preview_text = clip_summary(&format!("{path} · {summary}"), 160);
                }
                let segment_id = format!("mention-{i}");
                let block_id = format!("{entry_id}:{segment_id}");
                bodies.insert(block_id.clone(), summary.clone());
                blocks.push(RenderBlock {
                    block_id,
                    entry_id: entry_id.into(),
                    segment_id,
                    content_epoch: 1,
                    category: RenderBlockCategory::FileRead,
                    title: path.into(),
                    tool_name: Some("read".into()),
                    status: BlockStatus::Done,
                    summary,
                    body_blob_id: None,
                });
                photo(i, &file["image"], &mut blocks, &mut bodies);
            }
        }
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
                        "image" => photo(idx, part, &mut blocks, &mut bodies),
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
                // Retain the stored block id. Match the live segment to fold into its call.
                block_id, entry_id: entry_id.to_string(),
                segment_id: if call_id.is_empty(){seg}else{format!("tool-{call_id}")}, content_epoch: 1,
                category: classify_tool_category(tool_name, None), title: tool_name.to_string(),
                tool_name: Some(tool_name.to_string()),
                status: if is_err { BlockStatus::Error } else { BlockStatus::Done },
                summary, body_blob_id: None,
            });
        }
        _ => return None,
    }

    if role != "assistant"
        && let Some(parts) = msg["content"].as_array()
    {
        for (idx, part) in parts.iter().enumerate() {
            photo(idx, part, &mut blocks, &mut bodies)
        }
        if preview_text.is_empty() && blocks.len() > 1 {
            preview_text = "图片".into()
        }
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
        if !parts.is_empty() || arr.iter().any(|x| x["type"] == "image") {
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
mod tests;
