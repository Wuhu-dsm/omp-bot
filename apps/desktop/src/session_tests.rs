use super::*;
use std::{env, io::Write};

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
