use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const UI_STATE_DEBOUNCE_MS: u64 = 250;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UiState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_active_session_id: Option<String>,
}

/// Lightweight debounced frontend UI state (`ui_state.json`), strictly separate from `mtp.db`.
#[derive(Debug, Default)]
pub struct UiStateStore {
    path: Option<PathBuf>,
    state: UiState,
    dirty: bool,
    dirty_since_ms: u64,
}

impl UiStateStore {
    pub fn new(path: Option<PathBuf>) -> Self {
        let state = path
            .as_deref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<UiState>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            state,
            dirty: false,
            dirty_since_ms: 0,
        }
    }

    pub fn path(&self) -> Option<&PathBuf> {
        self.path.as_ref()
    }

    pub fn last_active_session_id(&self) -> Option<&str> {
        self.state.last_active_session_id.as_deref()
    }

    pub fn mark_last_active(&mut self, session_id: &str, now_ms: u64) {
        let trimmed = session_id.trim();
        if trimmed.is_empty() {
            return;
        }
        if self.state.last_active_session_id.as_deref() == Some(trimmed) {
            return;
        }
        self.state.last_active_session_id = Some(trimmed.to_string());
        self.dirty = true;
        self.dirty_since_ms = now_ms;
    }

    pub fn flush_if_due(&mut self, now_ms: u64) {
        if self.dirty && now_ms.saturating_sub(self.dirty_since_ms) >= UI_STATE_DEBOUNCE_MS {
            self.flush_now();
        }
    }

    pub fn flush_now(&mut self) {
        if !self.dirty {
            return;
        }
        let Some(path) = self.path.as_ref() else {
            self.dirty = false;
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&self.state) {
            let _ = std::fs::write(path, json);
        }
        self.dirty = false;
    }
}
