use serde::{Deserialize, Serialize};

/// Monotonic UI context fence preventing cross-window or stale-switch rendering/approval races.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SwitchGate {
    pub window_id: String,
    pub root_id: String,
    pub switch_seq: u64,
    pub epoch: u64,
}

impl SwitchGate {
    pub fn new(
        window_id: impl Into<String>,
        root_id: impl Into<String>,
        switch_seq: u64,
        epoch: u64,
    ) -> Self {
        Self {
            window_id: window_id.into(),
            root_id: root_id.into(),
            switch_seq,
            epoch,
        }
    }

    /// Returns `true` only if `incoming` matches the currently active `(window_id, root_id, switch_seq, epoch)`.
    pub fn accepts(&self, incoming: &Self) -> bool {
        self.window_id == incoming.window_id
            && self.root_id == incoming.root_id
            && self.switch_seq == incoming.switch_seq
            && self.epoch == incoming.epoch
    }

    /// Advance switch sequence within the same window/root, keeping epoch.
    pub fn next_switch(&self, next_root_id: impl Into<String>) -> Self {
        Self {
            window_id: self.window_id.clone(),
            root_id: next_root_id.into(),
            switch_seq: self.switch_seq.saturating_add(1),
            epoch: self.epoch,
        }
    }

    /// Bump epoch (e.g., on worker restart or session rehydration).
    pub fn next_epoch(&self) -> Self {
        Self {
            window_id: self.window_id.clone(),
            root_id: self.root_id.clone(),
            switch_seq: self.switch_seq,
            epoch: self.epoch.saturating_add(1),
        }
    }
}
