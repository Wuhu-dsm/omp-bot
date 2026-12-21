use super::*;
use std::{
    env,
    io::Write,
    path::{Path, PathBuf},
};

#[test]
fn only_native_records_from_this_workspace_count_once() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-sessions-{}", std::process::id()));
    fs::create_dir(&home)?;
    let folder = home.join("sessions");
    fs::create_dir(&folder)?;
    let root = "01a28fbf-2398-7555-b0b2-7ff0ddb0815a";
    assert!(valid(root));
    assert!(!valid("01a28fbf-2398-7555-b0b2-7ff0ddb0815/"));
    let path = folder.join(format!("time_{root}.jsonl"));
    let mut file = File::create(&path)?;
    writeln!(file, "{}", json!({"type":"title","title":""}))?;
    let cwd = home.join("workspace");
    writeln!(file, "{}", json!({"type":"session","id":root,"cwd":cwd}))?;
    let mut other = File::create(folder.join("other_01a28fbf-2398-7555-b0b2-7ff0ddb0815b.jsonl"))?;
    writeln!(
        other,
        "{}",
        json!({"type":"session","id":"01a28fbf-2398-7555-b0b2-7ff0ddb0815b","cwd":home.join("wrong")})
    )?;
    let today = crate::metrics::midnight_ms().unwrap();
    let user = json!({"type":"message","message":{"role":"user","content":[{"type":"text","text":"重复问题"}]}});
    let reply = |at: u64, tokens: u64| json!({"type":"message","message":{"timestamp":at,"role":"assistant","stopReason":"stop","usage":{"totalTokens":tokens}}});
    writeln!(file, "{user}\n{}", reply(today - 1, 51))?;
    let list = list(&home)?;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["title"], "重复问题");
    assert_eq!(list[0]["path"].as_str(), path.to_str());
    let mark = Checkpoint::capture(&home, root, "重复问题");
    let unknown = recovery(&home, root, Some(&mark));
    assert_eq!(unknown["recover"], "重复问题", "历史重复内容误判为本次回执");
    let mut metrics = Usage::default();
    let mut view = json!({});
    metrics.append(&home, &mut view)?;
    assert_eq!(view["usageToday"], 0);
    let rows = view["resources"]["rows"].as_array().unwrap();
    assert_eq!(rows[0][0], std::process::id());
    assert_eq!(rows[0][1], "desktop");
    assert!(rows.iter().all(|row| row.as_array().unwrap().len() == 3));
    let bytes: u64 = rows.iter().map(|r| r[2].as_u64().unwrap()).sum();
    let ram = view["resources"]["physical"].as_u64().unwrap();
    assert!(bytes > 0 && ram > 0);
    assert_eq!(view["memoryPercent"], bytes as f64 * 100. / ram as f64);
    writeln!(file, "{user}\n{}", reply(today, 36))?;
    let settled = recovery(&home, root, Some(&mark));
    assert!(settled.get("recover").is_none());
    assert!(settled["text"].as_str().unwrap().contains("已找到原回复"));
    metrics.append(&home, &mut view)?;
    metrics.append(&home, &mut view)?;
    assert_eq!(view["usageToday"], 36);
    drop(other);
    drop(file);
    fs::remove_dir_all(home)
}

fn write_session(
    folder: &Path,
    cwd: &Path,
    id: &str,
    title: &str,
    stamp: &str,
) -> io::Result<PathBuf> {
    let path = folder.join(format!("time_{id}.jsonl"));
    let mut file = File::create(&path)?;
    writeln!(
        file,
        "{}",
        json!({"type":"session","id":id,"cwd":cwd,"timestamp":stamp})
    )?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","timestamp":stamp,"message":{"role":"user","content":title}})
    )?;
    Ok(path)
}

#[test]
fn switching_session_keeps_list_order() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-session-order-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir(&home)?;
    let folder = home.join("sessions");
    fs::create_dir(&folder)?;
    fs::create_dir(home.join("workspace"))?;
    let cwd = home.join("workspace");
    let first = "01a28fbf-2398-7555-b0b2-7ff0ddb0815a";
    let second = "01a28fbf-2398-7555-b0b2-7ff0ddb0815b";
    let third = "01a28fbf-2398-7555-b0b2-7ff0ddb0815c";
    write_session(&folder, &cwd, first, "会话甲", "2026-12-20T10:00:00.000Z")?;
    write_session(&folder, &cwd, second, "会话乙", "2026-12-20T10:01:00.000Z")?;
    write_session(&folder, &cwd, third, "会话丙", "2026-12-20T10:02:00.000Z")?;
    let titles = |rows: Vec<Value>| {
        rows.into_iter()
            .map(|row| row["title"].as_str().unwrap_or_default().to_string())
            .collect::<Vec<_>>()
    };
    let before = titles(list(&home)?);
    assert_eq!(before, ["会话丙", "会话乙", "会话甲"]);
    let clicked = folder.join(format!("time_{first}.jsonl"));
    let mut file = fs::OpenOptions::new().append(true).open(&clicked)?;
    writeln!(
        file,
        "{}",
        json!({"type":"custom","customType":"session_activation","timestamp":"2026-12-20T14:30:00.000Z"})
    )?;
    drop(file);
    assert_eq!(titles(list(&home)?), before, "仅仅切换会话改变了列表顺序");
    let mut file = fs::OpenOptions::new().append(true).open(&clicked)?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","timestamp":"2026-12-20T15:00:00.000Z","message":{"role":"user","content":"新的提问"}})
    )?;
    drop(file);
    assert_eq!(titles(list(&home)?), ["会话甲", "会话丙", "会话乙"]);
    fs::remove_dir_all(home)
}

#[test]
fn iso_ms_accepts_utc_stamps_and_rejects_impossible_dates() {
    assert_eq!(iso_ms("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(iso_ms("2026-12-20T10:00:00.000Z"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T10:00:00Z"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T10:00:00.1Z"), Some(1_797_760_800_100));
    assert_eq!(iso_ms("2024-02-29T00:00:00.000Z"), Some(1_709_164_800_000));
    assert_eq!(iso_ms("2026-02-31T00:00:00.000Z"), None);
    assert_eq!(iso_ms("2026-04-31T00:00:00.000Z"), None);
    assert_eq!(iso_ms("2025-02-29T00:00:00.000Z"), None);
    assert_eq!(iso_ms("2026-12-20T10:00:60.000Z"), None);
    assert_eq!(iso_ms("2026-12-20T10:00:00+00:00"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T18:00:00+08:00"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T05:00:00-05:00"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T15:30:00+0530"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T05:30:00-0430"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T10:00:00z"), Some(1_797_760_800_000));
    assert_eq!(iso_ms("2026-12-20T10:00:00+24:00"), None);
    assert_eq!(iso_ms("2026-12-20T10:00:00+08:60"), None);
    assert_eq!(iso_ms("2026-12-20T10:00:00+8:00"), None);
    assert_eq!(iso_ms("1969-12-31T23:59:59Z"), None);
}

#[test]
fn usage_skips_malformed_rows_and_scans_past_256k_for_title() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-sessions-robust-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir(&home)?;
    let folder = home.join("sessions");
    fs::create_dir(&folder)?;
    let cwd = home.join("workspace");
    let id = "01a28fbf-2398-7555-b0b2-7ff0ddb0815d";
    let path = folder.join(format!("time_{id}.jsonl"));
    let mut file = File::create(&path)?;
    writeln!(file, "{}", json!({"type":"session","id":id,"cwd":cwd}))?;
    // 超过 256 KiB 的前置自定义元数据记录。
    let pad = "x".repeat(300 * 1024);
    writeln!(file, "{}", json!({"type":"custom","customType":"meta","data":pad}))?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","message":{"role":"user","content":"超大元数据后的标题"}})
    )?;
    let today = crate::metrics::midnight_ms().unwrap();
    writeln!(file, "{{not valid json")?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","message":{"role":"assistant","stopReason":"stop","usage":{"totalTokens":10}}})
    )?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","message":{"timestamp":today,"role":"assistant","stopReason":"stop","usage":{}}})
    )?;
    writeln!(
        file,
        "{}",
        json!({"type":"message","message":{"timestamp":today,"role":"assistant","stopReason":"stop","usage":{"totalTokens":42}}})
    )?;
    drop(file);

    let rows = list(&home)?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["title"], "超大元数据后的标题");

    let mut usage = Usage::default();
    let mut view = json!({});
    usage.append(&home, &mut view)?;
    assert_eq!(view["usageToday"], 42);
    fs::remove_dir_all(home)
}
