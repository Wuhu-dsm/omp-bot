//! 实际消费第 3 步的两条冻结轨迹，输出待独立校验的选区和完整资源。
use rune_conversation::replay::Page;
use std::{env, fs, io, path::PathBuf};

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1).map(PathBuf::from);
    let root = args.next().expect("请指定第 3 步回放目录");
    let out = args.next().expect("请指定输出目录");
    fs::create_dir_all(&out)?;
    let mut changes = 0;
    let w2 = Page::read(&root.join("W2.jsonl"), |page| {
        if page.frame > 101 {
            changes += 1;
            assert_eq!(page.rows.len(), 10000);
            let text = &page.rows[9999].text;
            assert!(text.ends_with(&format!("{changes:04}")));
            if changes >= 900 {
                assert!(text.contains("修订0900") && !text.contains("片段0900"));
            }
        }
    })?;
    assert_eq!((w2.frame, changes, w2.elapsed_us), (1901, 1800, 60_000_000));
    assert_eq!(w2.search("消息 05000").collect::<Vec<_>>(), [4999]);
    fs::write(out.join("selection.txt"), w2.selected(4899..=5099).unwrap())?;
    for i in [0, 4999, 9999] {
        let item = &w2.rows[i];
        assert_eq!(item.id, format!("m{}", i + 1));
        fs::write(out.join(format!("{}.txt", item.id)), &item.text)?;
    }
    let w3 = Page::read(&root.join("W3.jsonl"), |page| {
        if page.frame < 14 {
            assert_eq!(page.rows.len() as u64, (page.frame + 1) % 2);
        }
    })?;
    assert_eq!((w3.frame, w3.rows.len()), (14, 6));
    for r in &w3.rows[..2] {
        assert!(matches!(r.kind.as_str(), "code" | "diff"));
        fs::write(out.join(format!("{}.txt", r.kind)), &r.text)?;
    }
    for r in &w3.rows[2..] {
        let blob = r.blob.as_ref().unwrap();
        assert!(blob.len() == 64 && blob.bytes().all(|c| c.is_ascii_hexdigit()));
        assert!(root.join(blob).is_file());
    }
    println!("已回放一万条消息与 1800 帧追加，已导出跨屏选区、锚点、代码和差异。");
    Ok(())
}
