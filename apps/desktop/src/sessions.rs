//! 桌面以只读方式核对 OMP 自己的 JSONL。本地列表和断线提示不创建第二份历史。
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub(crate) fn valid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(at, ch)| {
            if matches!(at, 8 | 13 | 18 | 23) {
                ch == b'-'
            } else {
                ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch)
            }
        })
}

fn first_user(row: &Value) -> Option<String> {
    if row["type"] != "message" || row["message"]["role"] != "user" {
        return None;
    }
    let body = &row["message"]["content"];
    let text = body.as_str().or_else(|| {
        body.as_array()?
            .iter()
            .find(|part| part["type"] == "text")?["text"]
            .as_str()
    })?;
    Some(
        text.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(80)
            .collect(),
    )
}

fn leap_year(year: i32) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

const ENTRY_SCAN_LIMIT: u64 = 16 * 1024 * 1024;

/// 无法识别的 RFC-3339 时间戳返回空，由调用方回退。支持 `Z`/`z`、`±HH:MM`、`±HHMM`。
fn iso_ms(text: &str) -> Option<u64> {
    let (date, rest) = text.split_once('T')?;
    let mut ymd = date.split('-');
    let year = ymd.next()?.parse::<i32>().ok()?;
    let month = ymd.next()?.parse::<u32>().ok()?;
    let day = ymd.next()?.parse::<u32>().ok()?;
    if ymd.next().is_some() || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let (time, offset_ms): (&str, i64) = if let Some(t) = rest.strip_suffix(['Z', 'z']) {
        (t, 0)
    } else if let Some(pos) = rest.rfind(['+', '-']) {
        let sign: i64 = if rest.as_bytes()[pos] == b'+' { 1 } else { -1 };
        let tz = &rest[pos + 1..];
        let (hh, mm) = match tz.len() {
            5 if tz.as_bytes()[2] == b':' => (&tz[..2], &tz[3..]),
            4 => (&tz[..2], &tz[2..]),
            _ => return None,
        };
        if !hh.bytes().all(|b| b.is_ascii_digit()) || !mm.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let oh = hh.parse::<i64>().ok()?;
        let om = mm.parse::<i64>().ok()?;
        if oh > 23 || om > 59 {
            return None;
        }
        (&rest[..pos], sign * (oh * 3_600_000 + om * 60_000))
    } else {
        return None;
    };
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    if !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut parts = hms.split(':');
    let hour = parts.next()?.parse::<u64>().ok()?;
    let minute = parts.next()?.parse::<u64>().ok()?;
    let second = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let millis = format!("{frac:0<3}").get(..3)?.parse::<u64>().ok()?;
    let year = year - i32::from(month <= 2);
    let era = year.div_euclid(400);
    let yoe = (year - era * 400) as u32;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = i64::from(era) * 146097 + i64::from(doe) - 719468;
    let wall_ms = days
        .checked_mul(86_400_000)?
        .checked_add((hour * 3_600_000 + minute * 60_000 + second * 1000 + millis) as i64)?;
    let utc_ms = wall_ms.checked_sub(offset_ms)?;
    u64::try_from(utc_ms).ok()
}

/// 取最后一条非激活记录的时间。切换会话写入的 `session_activation` 不参与排序。
fn activity(file: &Path, fallback: u64) -> u64 {
    let Ok(mut reader) = File::open(file) else {
        return fallback;
    };
    let Ok(len) = reader.metadata().map(|m| m.len()) else {
        return fallback;
    };
    let mut window = 64 * 1024;
    loop {
        let start = len.saturating_sub(window);
        if reader.seek(SeekFrom::Start(start)).is_err() {
            return fallback;
        }
        let mut buf = vec![0; (len - start) as usize];
        if reader.read_exact(&mut buf).is_err() {
            return fallback;
        }
        let text = String::from_utf8_lossy(&buf);
        let mut lines = text.split('\n');
        if start > 0 {
            lines.next();
        }
        let rows: Vec<&str> = lines.collect();
        let mut reached_header = false;
        for line in rows.iter().rev() {
            let line = line.trim();
            if !line.starts_with('{') {
                continue;
            }
            let Ok(row) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            reached_header |= row["type"] == "session";
            if row["type"] == "custom" && row["customType"] == "session_activation" {
                continue;
            }
            if let Some(stamp) = row["timestamp"].as_str().and_then(iso_ms) {
                return stamp;
            }
            return fallback;
        }
        if reached_header || window >= len {
            return fallback;
        }
        window = window.saturating_mul(4);
    }
}

fn entry(file: &Path, workspace: &Path) -> Option<Value> {
    let id = file.file_stem()?.to_str()?.rsplit('_').next()?;
    if !valid(id) || file.extension()? != "jsonl" || !fs::symlink_metadata(file).ok()?.is_file() {
        return None;
    }
    let reader = File::open(file).ok()?;
    let modified = reader
        .metadata()
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    let updated = activity(file, modified);
    let mut title = String::new();
    let mut verified = false;
    // 流式扫描头部以提取标题（上限 16 MiB，避免超大元数据行截断首条用户提问）。
    for line in BufReader::new(reader.take(ENTRY_SCAN_LIMIT))
        .lines()
        .map_while(Result::ok)
    {
        let Ok(row) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match row["type"].as_str() {
            Some("title") => {
                title = row["title"]
                    .as_str()
                    .unwrap_or_default()
                    .trim()
                    .chars()
                    .take(80)
                    .collect()
            }
            Some("session") => {
                if row["id"] != id || Path::new(row["cwd"].as_str()?) != workspace {
                    return None;
                }
                verified = true;
                if !title.is_empty() {
                    break;
                }
            }
            Some("message") if verified => {
                if let Some(label) = first_user(&row) {
                    title = label;
                    break;
                }
            }
            _ => {}
        }
    }
    verified.then(|| json!({"id":id,"title":title,"updated":updated,"path":file.to_str()}))
}

fn entries(home: &Path) -> io::Result<Vec<(PathBuf, Value)>> {
    let base = home.join("sessions");
    if !fs::symlink_metadata(&base)?.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let cwd = home.join("workspace");
    let mut entries = fs::read_dir(base)?
        .filter_map(|r| {
            let path = r.ok()?.path();
            Some((path.clone(), entry(&path, &cwd)?))
        })
        .collect::<Vec<_>>();
    entries.sort_by_key(|r| std::cmp::Reverse(r.1["updated"].as_u64()));
    Ok(entries)
}

pub(crate) fn list(home: &Path) -> io::Result<Vec<Value>> {
    Ok(entries(home)?.into_iter().map(|(_, item)| item).collect())
}

/// 只读上游的用量，按会话活动时间和长度缓存同一天未变的记录。
#[derive(Default)]
pub(crate) struct Usage {
    day: u64,
    cache: std::collections::HashMap<PathBuf, (u64, u64, u64)>,
}

impl Usage {
    pub(crate) fn append(&mut self, home: &Path, view: &mut Value) -> io::Result<()> {
        let entries = entries(home)?;
        if let Some(today) = crate::metrics::midnight_ms() {
            if today != self.day {
                self.day = today;
                self.cache.clear();
            }
            let mut total = 0u64;
            for (path, row) in &entries {
                let updated = row["updated"].as_u64().unwrap_or_default();
                if updated >= today
                    && let Some(m) = self.count(path, updated)
                {
                    total = total.saturating_add(m);
                }
            }
            view["usageToday"] = total.into();
        }
        if let Some(sample) = crate::metrics::memory() {
            view["memoryPercent"] = (sample.total as f64 * 100. / sample.physical as f64).into();
            view["resources"] = json!({"physical":sample.physical, "rows":sample.rows});
        } else {
            view["memoryPercent"] = Value::Null;
            view["resources"] = Value::Null;
        }
        view["sessions"] = Value::Array(entries.into_iter().map(|(_, item)| item).collect());
        Ok(())
    }

    fn count(&mut self, path: &Path, updated: u64) -> Option<u64> {
        let mut f = File::open(path).ok()?;
        let len = f.metadata().ok()?.len();
        let mut n = 0;
        if let Some(&(at, offset, sum)) = self.cache.get(path) {
            if at == updated && len == offset {
                return Some(sum);
            }
            if len > offset {
                f.seek(SeekFrom::Start(offset)).ok()?;
                n = sum;
            }
        }
        let offset = f.stream_position().ok()?;
        for line in BufReader::new(f.take(len - offset)).lines() {
            let Ok(text) = line else {
                continue;
            };
            let Ok(row) = serde_json::from_str::<Value>(&text) else {
                continue;
            };
            let m = &row["message"];
            if row["type"] == "message"
                && m["role"] == "assistant"
                && let Some(ts) = m["timestamp"].as_u64()
                && ts >= self.day
                && let Some(tokens) = m["usage"]["totalTokens"].as_u64()
            {
                n = n.saturating_add(tokens);
            }
        }
        self.cache.insert(path.to_owned(), (updated, len, n));
        Some(n)
    }
}

/// 仅在写入后果不明时，查看本次输入之后的原生记录。相同的历史提问不能确认这次写入。
pub(crate) struct Checkpoint {
    offset: u64,
    text: String,
}

fn current(home: &Path, id: &str) -> Option<File> {
    let (path, _) = entries(home)
        .ok()?
        .into_iter()
        .find(|(_, r)| r["id"] == id)?;
    File::open(path).ok()
}

impl Checkpoint {
    pub(crate) fn capture(home: &Path, id: &str, text: &str) -> Self {
        let offset = current(home, id)
            .and_then(|f| f.metadata().ok())
            .map(|m| m.len())
            .unwrap_or_default();
        Self {
            offset,
            text: text.into(),
        }
    }

    fn recorded(&self, home: &Path, id: &str) -> Option<&'static str> {
        let mut file = current(home, id)?;
        file.seek(SeekFrom::Start(self.offset)).ok()?;
        let mut state = None;
        for line in BufReader::new(file).lines() {
            let Some(row) = line
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            else {
                break;
            };
            if row["type"] != "message" {
                continue;
            }
            let m = &row["message"];
            match m["role"].as_str() {
                Some("user") => {
                    let body = &m["content"];
                    let text = body.as_str().map(str::to_owned).or_else(|| {
                        Some(
                            body.as_array()?
                                .iter()
                                .filter_map(|p| p["text"].as_str())
                                .collect::<String>(),
                        )
                    })?;
                    state = (text.trim() == self.text.trim())
                        .then_some("已找到提问，尚未确认最终结果。");
                }
                Some("toolResult") if state.is_some() => {
                    state = Some(if m["isError"] == true {
                        "工具已返回错误或拒绝。"
                    } else {
                        "已找到工具结果，请核对原记录。"
                    });
                }
                Some("assistant") if state.is_some() => {
                    state = Some(match m["stopReason"].as_str() {
                        Some("stop" | "length") => "已找到原回复。",
                        Some("aborted") => "原请求已停止。",
                        Some("error") => "原请求失败。",
                        _ => "尚未确认最终结果。",
                    });
                }
                _ => {}
            }
        }
        state
    }
}

pub(crate) fn recovery(home: &Path, id: &str, checkpoint: Option<&Checkpoint>) -> Value {
    let result = checkpoint.and_then(|item| item.recorded(home, id));
    let status = result.unwrap_or(if checkpoint.is_some() {
        "没有找到本次提交的完整记录，结果待核对。"
    } else {
        "请核对历史。"
    });
    let mut msg = json!({"op":"notice","readonly":false,"text":format!("已恢复原会话。{status}未重发消息。")});
    if let Some(item) = checkpoint
        && result.is_none()
    {
        msg["recover"] = item.text.as_str().into();
    }
    msg
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
