use serde::{Deserialize, Serialize};

/// Frontend window focus and 500 ms anti-misclick guard token.
///
/// Used by the frontend and `ApprovalArbiter` to ensure user approval actions target the
/// currently focused window/session and have been visible for at least `APPROVAL_GUARD_MS`.
/// Backend `SessionActor`s do NOT drop background session events based on `SwitchGate`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SwitchGate {
    pub window_id: String,
    pub root_id: String,
    pub switch_seq: u64,
    pub epoch: u64,
}

impl SwitchGate {
    /// Minimum visible duration before an approval allow decision is accepted.
    pub const APPROVAL_GUARD_MS: u64 = 500;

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

    /// Returns `true` when both gates belong to the same frontend window.
    pub fn same_window(&self, other: &Self) -> bool {
        self.window_id == other.window_id
    }

    /// Returns `true` if the approval card has been visible for at least `APPROVAL_GUARD_MS`.
    pub fn is_guard_elapsed(shown_at_ms: u64, decided_at_ms: u64) -> bool {
        decided_at_ms.saturating_sub(shown_at_ms) >= Self::APPROVAL_GUARD_MS
    }

    /// Remaining anti-misclick guard duration in milliseconds (`0` once elapsed).
    pub fn remaining_guard_ms(shown_at_ms: u64, now_ms: u64) -> u64 {
        Self::APPROVAL_GUARD_MS.saturating_sub(now_ms.saturating_sub(shown_at_ms))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switch_gate_focus_and_500ms_guard_semantics() {
        let g = SwitchGate::new("win-1", "root-a", 1, 0);
        assert!(g.same_window(&SwitchGate::new("win-1", "root-b", 2, 0)));
        assert!(!g.same_window(&SwitchGate::new("win-2", "root-a", 1, 0)));

        assert!(!SwitchGate::is_guard_elapsed(1_000, 1_499));
        assert!(SwitchGate::is_guard_elapsed(1_000, 1_500));
        assert!(!SwitchGate::is_guard_elapsed(1_000, 900));
        assert_eq!(SwitchGate::remaining_guard_ms(1_000, 1_200), 300);
        assert_eq!(SwitchGate::remaining_guard_ms(1_000, 1_600), 0);

        let encoded = serde_json::to_string(&g).unwrap();
        let decoded: SwitchGate = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, g);
    }
}
