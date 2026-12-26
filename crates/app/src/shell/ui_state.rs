use std::path::PathBuf;

use super::{LandscapeId, OmpAppShell};

use serde::{Deserialize, Serialize};

pub const UI_STATE_DEBOUNCE_MS: u64 = 250;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UiState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_active_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    appearance: Option<Appearance>,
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


#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Appearance {
    landscape: String,
    dark: bool,
    paused: bool,
    solid: bool,
    last_light: String,
    last_dark: String,
}

impl OmpAppShell {
    pub(super) fn restore_appearance(&mut self) {
        let Some(a) = self.ui_state.state.appearance.as_ref() else { return };
        self.landscape = LandscapeId::from_str_id(&a.landscape);
        self.dark = self.landscape.is_dark().unwrap_or(a.dark);
        let m = &mut self.scenery;
        m.paused = a.paused;
        m.solid = a.solid;
        let light = LandscapeId::from_str_id(&a.last_light);
        let dark = LandscapeId::from_str_id(&a.last_dark);
        if light.is_dark() == Some(false) { m.last_light = light; }
        if dark.is_dark() == Some(true) { m.last_dark = dark; }
        m.last = if self.landscape != LandscapeId::None { self.landscape }
            else if self.dark { m.last_dark } else { m.last_light };
    }

    pub(super) fn save_appearance(&mut self) {
        let m = &self.scenery;
        self.ui_state.state.appearance = Some(Appearance {
            landscape: self.landscape.id_str().into(),
            dark: self.dark,
            paused: m.paused,
            solid: m.solid,
            last_light: m.last_light.id_str().into(),
            last_dark: m.last_dark.id_str().into(),
        });
        self.ui_state.dirty_since_ms = self.now_ms();
        self.ui_state.dirty = true;
    }
}
