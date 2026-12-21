//! 宿主与窗口共享的命令前缀与普通正文判定，避免多端分叉解析。

/// 匹配会话退出命令（精确匹配，不含尾随空格）。
pub fn exit(text: &str) -> bool {
    matches!(text, "/exit" | "/quit" | "/q")
}

/// 匹配会切换或结束当前根会话的命令（`/new`、退出命令或 `/resume <id>`）。
pub fn is_session_switch(text: &str) -> bool {
    let trimmed = text.trim();
    trimmed == "/new" || exit(trimmed) || text.starts_with("/resume ")
}

/// 匹配 `/retry` 重试指令（忽略首尾空白）。
pub fn is_retry(text: &str) -> bool {
    text.trim() == "/retry"
}

/// 窗口端判断主输入框是否提交给侧栏 `/btw` 或 `?` 提问。
/// 宿主侧的安全放行须另外使用 [`side_prompt`] 校验正文。
pub fn is_side_command(text: &str) -> bool {
    let body = text.trim_start();
    body.strip_prefix("/btw")
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace))
        || body
            .strip_prefix('?')
            .is_some_and(|rest| !rest.starts_with('?') && !rest.trim().is_empty())
}

/// 宿主侧校验侧栏提问命令，正文必须满足 [`plain`]。
pub fn side_prompt(text: &str) -> bool {
    text == "/btw"
        || text.strip_prefix("/btw ").is_some_and(plain)
        || text
            .strip_prefix('?')
            .is_some_and(|body| !body.starts_with('?') && plain(body))
}

/// 宿主侧校验队列提交命令（`/queue `、`=>`、`->`），正文必须满足 [`plain`]。
pub fn queue_prompt(text: &str) -> bool {
    ["/queue ", "=>", "->"]
        .iter()
        .any(|prefix| text.strip_prefix(prefix).is_some_and(plain))
}

/// 普通正文不能凭空创建文件授权或调用命令。
pub fn plain(text: &str) -> bool {
    let space = |c: char| c.is_whitespace() || c == '\u{feff}';
    let value = text.trim_start_matches(space);
    if value.is_empty()
        || ["/", "!", "->", "=>", "agent://"]
            .iter()
            .any(|prefix| value.starts_with(prefix))
        || value
            .strip_prefix('?')
            .is_some_and(|s| !s.is_empty() && !s.starts_with('?'))
        || ["$", "$$"].iter().any(|p| {
            value
                .strip_prefix(p)
                .is_some_and(|s| s.starts_with([' ', '\t', '\r', '\n']))
        })
    {
        return false;
    }
    !value.match_indices('@').any(|(at, _)| {
        let left = value[..at].chars().next_back();
        let right = value[at + 1..].chars().next();
        left.is_none_or(|ch| space(ch) || "([{<\"'`".contains(ch))
            && right.is_some_and(|ch| !ch.is_whitespace() && ch != '@')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_and_session_switch_commands() {
        for cmd in ["/exit", "/quit", "/q"] {
            assert!(exit(cmd), "{cmd}");
            assert!(is_session_switch(cmd), "{cmd}");
        }
        assert!(is_session_switch("/new"));
        assert!(is_session_switch("  /new  "));
        assert!(is_session_switch("/resume abc-123"));
        assert!(!exit("/exit "));
        assert!(!is_session_switch("hello"));
        assert!(!is_session_switch("  /resume abc"));
    }

    #[test]
    fn retry_and_side_commands() {
        assert!(is_retry("/retry"));
        assert!(is_retry("  /retry\t"));
        assert!(!is_retry("/retry now"));

        assert!(is_side_command("/btw"));
        assert!(is_side_command("  /btw 解释一下"));
        assert!(is_side_command("? 为什么"));
        assert!(!is_side_command("/btw2"));
        assert!(!is_side_command("??"));
        assert!(!is_side_command("?   "));

        assert!(side_prompt("/btw"));
        assert!(side_prompt("/btw hello"));
        assert!(side_prompt("? hello"));
        assert!(!side_prompt("?? hello"));
        assert!(!side_prompt("/btw @secret.txt"));
        assert!(!side_prompt("? !whoami"));
    }

    #[test]
    fn queue_and_plain_guards() {
        assert!(queue_prompt("/queue next step"));
        assert!(queue_prompt("=> next step"));
        assert!(queue_prompt("-> next step"));
        assert!(!queue_prompt("/queue /exit"));
        assert!(!queue_prompt("=> @file.rs"));

        assert!(plain("hello world"));
        assert!(plain("user@example.com"));
        assert!(plain("?? double question"));
        assert!(plain("$HOME"));
        assert!(!plain("   "));
        assert!(!plain("/new"));
        assert!(!plain("!ls"));
        assert!(!plain("-> step"));
        assert!(!plain("=> step"));
        assert!(!plain("agent://foo"));
        assert!(!plain("? help"));
        assert!(!plain("$ echo hi"));
        assert!(!plain("$$ echo hi"));
        assert!(!plain("read @Cargo.toml"));
        assert!(!plain("(@Cargo.toml)"));
    }
}
