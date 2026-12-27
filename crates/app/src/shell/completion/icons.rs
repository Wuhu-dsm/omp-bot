//! Icon lookup only. Available commands, ordering and insertion text come from the live list.
use crate::shell::widgets::symbols;
use rune::Icon;

pub(super) fn command_icon(insert: &str) -> &'static Icon {
    let name = insert.trim_start_matches('/').split_whitespace().next().unwrap_or_default();
    match name {
        "agents" => &symbols::AGENTS,
        "handoff" | "prewalk" => &symbols::ARROW_RIGHT,
        "pin" => &symbols::ARROW_UP,
        "fast" | "force" | "force:" | "ultrafast" => &symbols::BOLT,
        "marketplace" | "plugin" | "plugins" | "tools" => &symbols::BOX,
        "effort" | "think" => &symbols::BRAIN,
        n if n.starts_with("skill:") => &symbols::BULB,
        "predict" => &symbols::BULB,
        "ratchet" | "sampling" | "stats" | "trace" => &symbols::CHART,
        "btw" | "guided-goal" | "session" | "sessions" => &symbols::CHAT,
        "cleanse" | "commit" | "precise" => &symbols::CHECK,
        "unpin" => &symbols::CHEVRON_DOWN,
        "undo" => &symbols::CHEVRON_LEFT,
        "queue" | "resume" | "schedule" | "slow" => &symbols::CLOCK,
        "diff" => &symbols::CODE,
        "copy" | "dump" => &symbols::COPY,
        "model" | "models" => &symbols::CPU,
        "history" | "loop" => &symbols::CYCLE,
        "clear" => &symbols::ERASER,
        "extended-context" => &symbols::EXPAND,
        "exit" | "export" | "leave" | "open" | "q" | "quit" => &symbols::EXTERNAL,
        "review" => &symbols::EYE,
        "changelog" | "init" | "local" => &symbols::FILE_TEXT,
        "cd" | "dirs" | "move" | "remove-dir" => &symbols::FOLDER,
        "add-dir" | "worktree" | "wt" => &symbols::FOLDER_PLUS,
        "perf" | "usage" => &symbols::GAUGE,
        "branch" | "git" | "rewind" | "tan" => &symbols::GIT_BRANCH,
        "browser" => &symbols::GLOBE,
        "collab" | "hub" | "subagents" => &symbols::GROUP,
        "computer" | "ssh" => &symbols::HOST,
        "compact" | "context" | "extensions" | "fork" | "shake" | "status" => &symbols::LAYERS,
        "join" | "mcp" | "share" => &symbols::LINK,
        "forget-approvals" | "login" | "logout" | "secrets" => &symbols::LOCK,
        "memory" => &symbols::MEMORY,
        "live" => &symbols::MIC,
        "plan" | "plan-review" | "skillful" | "todo" => &symbols::OVERVIEW,
        "rename" => &symbols::PENCIL,
        "goal" => &symbols::PIN,
        "new" => &symbols::PLUS,
        "fresh" | "refresh" | "reload" | "restart" | "retry" => &symbols::REFRESH,
        "search" => &symbols::SEARCH,
        "providers" | "settings" | "setup" => &symbols::SETTINGS,
        "security" => &symbols::SHIELD_CHECK,
        "advisor" | "modelpreset" | "omfg" | "skills" | "vibe" => &symbols::SPARK,
        "abort" | "pause" | "stop" => &symbols::STOP,
        "switch" => &symbols::SWAP,
        "debug" | "hotkeys" | "jobs" | "shortcuts" => &symbols::TERMINAL,
        "delete" => &symbols::TRASH,
        "tree" => &symbols::TREE,
        "record" => &symbols::WAVE,
        "help" => &rune_kit::glyphs::KEYBOARD,
        _ => &symbols::TERMINAL,
    }
}

#[test]
fn m2_command_glyphs() {
    use std::collections::HashSet;
    let rows = super::local_commands("");
    let shapes: HashSet<_> = rows.iter().take(10).map(|row| command_icon(&row.insert).body).collect();
    assert_eq!(shapes.len(), 10);
    for (command, symbol) in [
        ("/usage", &symbols::GAUGE),
        ("/btw", &symbols::CHAT),
        ("/models", &symbols::CPU),
        ("/model local", &symbols::CPU),
        ("/context", &symbols::LAYERS),
        ("/new", &symbols::PLUS),
        ("/resume", &symbols::CLOCK),
        ("/retry", &symbols::REFRESH),
        ("/git", &symbols::GIT_BRANCH),
        ("/predict on", &symbols::BULB),
        ("/skill:custom", &symbols::BULB),
        ("/custom", &symbols::TERMINAL),
    ] {
        assert_eq!(command_icon(command).body, symbol.body, "{command}");
    }
}
