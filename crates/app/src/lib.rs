pub mod webview;

use std::borrow::Cow;
use std::collections::HashMap;

use omp_protocol::{SessionSummary, SwitchGate, TurnProjection};
use omp_supervisor::{SqliteError, SupervisorFrontendBoundary};
use rune::{El, col, row, text};
use rune_edit::TextEdit;
use rune_kit::Kit;
use rune_url::Url;
use webview::{NoopWebViewHost, WebViewHostBoundary};

/// Tracks per-window monotonic `SwitchGate` state to prevent stale cross-window renders/approvals.
#[derive(Debug, Default)]
pub struct WindowMap {
    gates: HashMap<String, SwitchGate>,
}

impl WindowMap {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, window_id: &str) -> Option<&SwitchGate> {
        self.gates.get(window_id)
    }

    pub fn switch_root(&mut self, window_id: &str, root_id: &str) -> SwitchGate {
        let next = match self.gates.get(window_id) {
            Some(prev) => prev.next_switch(root_id),
            None => SwitchGate::new(window_id, root_id, 1, 1),
        };
        self.gates.insert(window_id.to_string(), next.clone());
        next
    }
}

/// Top-level Rust + Rune UI shell skeleton wired strictly via `SupervisorFrontendBoundary`.
pub struct OmpAppShell {
    supervisor: Box<dyn SupervisorFrontendBoundary>,
    windows: WindowMap,
    webview: Box<dyn WebViewHostBoundary>,
    composer: TextEdit,
    active_sessions: Vec<SessionSummary>,
    active_turns: Vec<TurnProjection>,
}

impl OmpAppShell {
    pub fn new(supervisor: Box<dyn SupervisorFrontendBoundary>) -> Self {
        Self {
            supervisor,
            windows: WindowMap::new(),
            webview: Box::new(NoopWebViewHost),
            composer: TextEdit::new(""),
            active_sessions: Vec::new(),
            active_turns: Vec::new(),
        }
    }

    pub fn refresh_sessions(&mut self, limit: usize) -> Result<(), SqliteError> {
        self.active_sessions = self.supervisor.list_sessions(limit)?;
        Ok(())
    }

    pub fn switch_window_session(
        &mut self,
        window_id: &str,
        root_id: &str,
        session_id: &str,
        tail_turns: usize,
    ) -> Result<SwitchGate, SqliteError> {
        let gate = self.windows.switch_root(window_id, root_id);
        self.webview.close_for_window(window_id);
        if let Some((_summary, turns)) =
            self.supervisor
                .switch_session(&gate, session_id, tail_turns)?
        {
            self.active_turns = turns;
        } else {
            self.active_turns.clear();
        }
        Ok(gate)
    }

    pub fn composer(&self) -> &TextEdit {
        &self.composer
    }

    pub fn composer_mut(&mut self) -> &mut TextEdit {
        &mut self.composer
    }

    pub fn windows(&self) -> &WindowMap {
        &self.windows
    }

    pub fn validate_external_url(raw: &str) -> Result<Url, rune_url::ParseError> {
        Url::parse(raw)
    }

    pub fn memory_rss_bytes() -> u64 {
        procwatch::memory_usage().resident.unwrap_or(0)
    }

    /// Minimal Rune UI shell view using `rune_kit::Kit`, `El::virtual_rows`, and `procwatch`.
    pub fn build_shell_view(&self) -> El {
        let kit = Kit::neutral(true);
        let _bg = kit.c.bg_base;
        let session_count = self.active_sessions.len();
        let turn_count = self.active_turns.len();
        let rss_mib = Self::memory_rss_bytes() / (1024 * 1024);

        let rows = col().virtual_rows::<()>(
            turn_count,
            32.0,
            |_, idx| Cow::Owned(format!("t-{idx}")),
            |_, idx| row().child(text(format!("turn:{idx}"))),
        );

        col()
            .child(
                row().child(text(format!(
                    "omp-bot 4.0 shell | sessions={session_count} | rss={rss_mib} MiB"
                ))),
            )
            .child(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_map_isolates_switch_gates_per_window() {
        let mut map = WindowMap::new();
        let g1 = map.switch_root("win-1", "root-a");
        let g2 = map.switch_root("win-2", "root-b");
        assert_eq!(g1.window_id, "win-1");
        assert_eq!(g1.switch_seq, 1);
        assert_eq!(g2.window_id, "win-2");
        assert_eq!(g2.switch_seq, 1);

        let g1_next = map.switch_root("win-1", "root-c");
        assert_eq!(g1_next.switch_seq, 2);
        assert_eq!(g1_next.root_id, "root-c");
        assert_eq!(map.get("win-2").unwrap().switch_seq, 1);
        assert_eq!(map.get("win-2").unwrap().root_id, "root-b");
    }
}
