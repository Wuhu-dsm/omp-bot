use super::{SurfaceExt, Wire, model_picker};
use omp_protocol::ipc::valid_window_id;
use serde_json::Value;

const MAX_TEXT_BYTES: usize = 4 * 1024 * 1024;
const PREFIX: &str = "omp-paste:";

fn uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                matches!(b, b'0'..=b'9' | b'a'..=b'f')
            }
        })
}

fn token(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| s.strip_prefix(PREFIX))
        .is_some_and(uuid)
}

fn text(value: &Value, empty: bool) -> bool {
    value
        .as_str()
        .is_some_and(|s| (empty || !s.is_empty()) && s.len() <= MAX_TEXT_BYTES)
}

pub(super) fn projection(text: &str) -> bool {
    text.match_indices(PREFIX).all(|(at, _)| {
        let suffix = &text[at + PREFIX.len()..];
        suffix.starts_with(':') || suffix.get(..36).is_some_and(uuid)
    })
}

impl Wire {
    /// Clipboard contents are never dispatched as raw terminal keys, queries, or editor edits.
    pub(crate) fn permits_paste(
        &self,
        action: &Value,
        binding: &Value,
        surface_id: &Value,
        editor_id: &Value,
    ) -> bool {
        let Some(surface) = self.surface() else {
            return false;
        };
        let Some(editor) = editor_id.as_str().and_then(|id| surface.nodes.get(id)) else {
            return false;
        };
        if binding["approval"] != ""
            || !binding["window"].as_str().is_some_and(valid_window_id)
            || surface_id.as_str() != Some(surface.id.as_str())
            || surface.suspended
            || !surface.interactive(editor)
            || surface.blocking_panel()
            || editor.data["k"] != "editor"
            || editor.data["p"]["sendable"] != true
            || !surface.panel_parent(editor).is_some_and(|line| {
                line.data["p"]["role"] == "omp.composer.line"
                    && surface
                        .panel_parent(line)
                        .is_some_and(|composer| composer.data["p"]["role"] == "omp.editor")
            })
            || surface.has_hotkeys_sheet()
            || surface.has_history_picker()
            || surface
                .nodes
                .values()
                .any(|node| model_picker(&node.data) && surface.visible(node))
        {
            return false;
        }
        let Some(fields) = action.as_object() else {
            return false;
        };
        match action["kind"].as_str() {
            Some("start") => {
                fields.len() == 7
                    && &action["editor"] == editor_id
                    && &action["surface"] == surface_id
                    && action["anchor"]
                        .as_u64()
                        .is_some_and(|n| n <= MAX_TEXT_BYTES as u64)
                    && action["focus"]
                        .as_u64()
                        .is_some_and(|n| n <= MAX_TEXT_BYTES as u64)
                    && action["raw"].is_boolean()
                    && text(&action["text"], false)
            }
            Some("answer") => {
                fields.len() == 3
                    && fields.contains_key("name")
                    && action["question"].as_str().is_some_and(uuid)
                    && (action["name"].is_null()
                        || action["name"].as_str().is_some_and(|name| {
                            name.len() <= 64 && !name.chars().any(char::is_control)
                        }))
            }
            Some("view" | "expand") => fields.len() == 2 && token(&action["token"]),
            Some("update") => {
                fields.len() == 4
                    && token(&action["token"])
                    && matches!(action["mode"].as_str(), Some("capsule" | "local" | "wrap"))
                    && text(&action["text"], true)
            }
            _ => false,
        }
    }
}
