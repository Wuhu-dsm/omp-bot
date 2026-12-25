pub mod shell;
pub mod webview;

use std::collections::HashMap;
use omp_protocol::SwitchGate;

pub use shell::{OmpAppShell, ShellScreen};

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
