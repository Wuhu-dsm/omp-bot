//! W0 纯宿主对端。只替换 Rune 二进制，沿用发布包的管道和原有挂载树。
#![windows_subsystem = "windows"]
#[path = "../../../apps/desktop/src/surface.rs"]
mod surface;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, BufRead, Write},
    path::PathBuf,
    thread,
    time::Duration,
};

fn main() -> io::Result<()> {
    let dir = PathBuf::from(env::var_os("OMP_HEADLESS").unwrap());
    let prompt = fs::read_to_string(dir.join("prompt"))?;
    let close = dir.join("close");
    thread::spawn(move || {
        while !close.exists() {
            thread::sleep(Duration::from_millis(100));
        }
        let _ = writeln!(io::stdout(), "{}", json!({"kind":"closed"}));
    });
    let mut view = surface::Surface::default();
    let mut sent = false;
    for line in io::stdin().lock().lines() {
        let msg: Value = serde_json::from_str(&line?)?;
        match msg["op"].as_str() {
            Some("quit") => break,
            Some("bind" | "patch") => {
                view.update(&msg)?;
                if view.suspended || view.blocking_panel() {
                    fs::write(dir.join("unexpected-panel"), b"blocked")?;
                    return Err(io::Error::other("W0 会话被暂停或遮挡"));
                }
                if let Some(action) = view.nodes.keys().find_map(|id| view.panel_action(id)) {
                    fs::write(
                        dir.join("unexpected-panel"),
                        action.event(&view.id).to_string(),
                    )?;
                    return Err(io::Error::other("W0 会话出现额外操作"));
                }
                let rows = view.rows();
                if !sent
                    && let Some(editor) = rows.iter().find(|row| {
                        row["p"]["sendable"] == true
                            && row["id"]
                                .as_str()
                                .and_then(|id| view.nodes.get(id))
                                .is_some_and(|node| view.interactive(node))
                    })
                {
                    writeln!(
                        io::stdout(),
                        "{}",
                        json!({
                            "kind":"intent","window":"main","binding":msg["binding"],
                            "event":{"ev":"send","sf":msg["sf"],"id":editor["id"],"text":prompt}
                        })
                    )?;
                    sent = true;
                }
                if rows
                    .iter()
                    .any(|row| row["k"] == "md" && row["p"]["text"] == "pong")
                {
                    fs::write(dir.join("replied"), b"pong")?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}
