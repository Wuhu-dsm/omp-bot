use crate::surface::{Node, Surface, accepts_input};
use serde_json::Value;
use std::collections::HashSet;

const MAX_DRAFT_BYTES: usize = 64 * 1024;

/// Return the byte position only at a valid UTF-16 scalar boundary.
fn utf16_boundary(text: &str, cursor: u64) -> Option<usize> {
    let mut left = cursor;
    for (at, ch) in text.char_indices() {
        if left == 0 {
            return Some(at);
        }
        left = left.checked_sub(ch.len_utf16() as u64)?;
    }
    (left == 0).then_some(text.len())
}

pub(super) fn editor_edit(before: &str, event: &Value) -> bool {
    let Some(next) = event["text"].as_str() else {
        return false;
    };
    if next.len() > MAX_DRAFT_BYTES
        || next
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
    {
        return false;
    }
    let len = before.encode_utf16().count() as u64;
    event["len"] == len
        && event["from"] == 0
        && event["to"] == len
        && event["cursor"]
            .as_u64()
            .and_then(|c| utf16_boundary(next, c))
            .is_some()
}

pub(super) fn picker_item(props: &Value, id: &str) -> Option<()> {
    if props["order"]
        .as_array()
        .is_some_and(|order| !order.iter().any(|entry| entry == id))
        || props["itemsDel"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|entry| entry == id))
    {
        return None;
    }
    let find = |key: &str| props[key].as_array()?.iter().find(|item| item["id"] == id);
    accepts_input(find("itemsAdd").or_else(|| find("items"))?).then_some(())
}

fn mention_picker(node: &Node) -> bool {
    node.data["k"] == "picker"
        && node.data["p"]["role"] == "omp.mention-picker"
        && node.data["p"]["modal"] == false
}

fn autocomplete(node: &Node) -> bool {
    node.data["k"] == "overlay"
        && node.data["p"]["role"] == "omp.autocomplete"
        && node.data["p"]["modal"] != true
}

fn anchored_to(popup: &Node, editor: &Node) -> bool {
    popup.data["p"]["anchor"]["caret"] == editor.data["id"]
}

pub(super) fn has_step(props: &Value, value: &str) -> bool {
    let level = &props["level"];
    accepts_input(level)
        && level["steps"].as_array().is_some_and(|steps| {
            steps
                .iter()
                .any(|step| step["id"] == value && accepts_input(step))
        })
}

pub(crate) enum ComposerAction<'a> {
    Command(&'static str),
    Change(ComposerChange<'a>),
}

pub(crate) struct ComposerChange<'a> {
    editor: &'a Node,
    dismiss_ghost: bool,
    popup: Option<(&'a Node, PopupChange)>,
}

#[derive(Clone, Copy)]
enum PopupChange {
    Rows,
    Close,
    Selection,
    Level,
    Scope,
    Retry,
}

impl ComposerChange<'_> {
    pub(crate) fn receipt(self, surface: &Surface) -> ComposerReceipt {
        let editor = &self.editor.data;
        ComposerReceipt {
            surface: surface.id.clone(),
            editor: editor["id"].as_str().unwrap().to_owned(),
            text: editor["p"]["text"].as_str().unwrap().to_owned(),
            cursor: editor["p"]["cursor"].as_u64().unwrap(),
            dismiss_ghost: self.dismiss_ghost,
            popup: self
                .popup
                .map(|(node, change)| PopupState::capture(surface, node, change)),
        }
    }
}

struct PopupState {
    id: String,
    kind: Value,
    change: PopupChange,
    value: Value,
    rows: HashSet<String>,
}

fn popup_value(props: &Value, change: PopupChange) -> &Value {
    match change {
        PopupChange::Rows | PopupChange::Selection => &props["selected"],
        PopupChange::Level => &props["level"]["value"],
        PopupChange::Scope => &props["scope"],
        PopupChange::Retry => &props["state"],
        PopupChange::Close => &Value::Null,
    }
}

fn popup_rows<'a>(surface: &'a Surface, node: &'a Node) -> impl Iterator<Item = &'a str> {
    let list = node.data["k"] == "list";
    let children = list.then(|| {
        surface.nodes.values().filter_map(move |row| {
            if row.data["parent"] == node.data["id"]
                && row.data["k"] == "item"
                && surface.visible(row)
            {
                row.data["id"].as_str()
            } else {
                None
            }
        })
    });
    let picker = (!list)
        .then(|| node.data["p"]["items"].as_array())
        .flatten();
    children.into_iter().flatten().chain(
        picker
            .into_iter()
            .flatten()
            .filter_map(|row| row["id"].as_str()),
    )
}

impl PopupState {
    fn capture(surface: &Surface, node: &Node, change: PopupChange) -> Self {
        Self {
            id: node.data["id"].as_str().unwrap().to_owned(),
            kind: node.data["k"].clone(),
            change,
            value: popup_value(&node.data["p"], change).clone(),
            rows: if matches!(change, PopupChange::Rows) {
                popup_rows(surface, node).map(str::to_owned).collect()
            } else {
                HashSet::new()
            },
        }
    }

    fn changed(&self, surface: &Surface, popup: Option<&Node>) -> bool {
        let Some(node) =
            popup.filter(|node| node.data["id"] == self.id && node.data["k"] == self.kind)
        else {
            return true;
        };
        if popup_value(&node.data["p"], self.change) != &self.value {
            return true;
        }
        if !matches!(self.change, PopupChange::Rows) {
            return false;
        }
        let mut seen = 0;
        for id in popup_rows(surface, node) {
            if !self.rows.contains(id) {
                return true;
            }
            seen += 1;
        }
        seen != self.rows.len()
    }
}

pub(crate) struct ComposerReceipt {
    surface: String,
    editor: String,
    text: String,
    cursor: u64,
    dismiss_ghost: bool,
    popup: Option<PopupState>,
}

impl ComposerReceipt {
    /// A ghost repaint is not an insertion. Completion can keep its popup for arguments or directories.
    pub(crate) fn resolved(&self, surface: &Surface) -> (bool, bool) {
        let Some(editor) = surface.nodes.get(&self.editor).filter(|editor| {
            surface.id == self.surface && editor.data["k"] == "editor" && surface.visible(editor)
        }) else {
            return (false, false);
        };
        let props = &editor.data["p"];
        let changed = props["text"].as_str().is_some_and(|text| text != self.text)
            || props["cursor"]
                .as_u64()
                .is_some_and(|cursor| cursor != self.cursor);
        if self.dismiss_ghost {
            return (
                !changed && props["ghost"].as_str().is_none_or(str::is_empty),
                false,
            );
        }
        if changed {
            return (true, true);
        }
        let popup = surface.composer_popup(editor);
        (
            self.popup
                .as_ref()
                .map_or_else(|| popup.is_some(), |before| before.changed(surface, popup)),
            false,
        )
    }
}

impl Surface {
    fn composer_popup(&self, editor: &Node) -> Option<&Node> {
        self.nodes.values().find(|node| {
            self.visible(node)
                && ((mention_picker(node) && anchored_to(node, editor))
                    || self
                        .completion_overlay(node)
                        .is_some_and(|overlay| anchored_to(overlay, editor)))
        })
    }

    fn completion_overlay(&self, list: &Node) -> Option<&Node> {
        if list.data["k"] != "list" {
            return None;
        }
        let body = self.panel_parent(list)?;
        let overlay = self.panel_parent(body)?;
        (body.data["k"] == "col" && autocomplete(overlay)).then_some(overlay)
    }

    fn other_popup(&self, allowed: Option<&Node>) -> bool {
        self.nodes.values().any(|node| {
            matches!(node.data["k"].as_str(), Some("overlay" | "picker"))
                && allowed.is_none_or(|allowed| !std::ptr::eq(allowed, node))
                && self.visible(node)
        })
    }

    pub(super) fn composer_action(&self, intent: &Value) -> Option<ComposerAction<'_>> {
        let snapshot = &intent["composer"];
        if snapshot.as_object()?.len() != 4 || self.suspended || self.blocking_panel() {
            return None;
        }
        let editor = self.nodes.get(snapshot["id"].as_str()?)?;
        let field = &editor.data["p"];
        let text = field["text"].as_str()?;
        let cursor = field["cursor"].as_u64()?;
        let at = utf16_boundary(text, cursor)?;
        let ghost = field["ghost"].as_str().unwrap_or_default();
        if editor.data["k"] != "editor"
            || field["sendable"] != true
            || !self.interactive(editor)
            || snapshot["text"].as_str()? != text
            || snapshot["cursor"].as_u64()? != cursor
            || snapshot["ghost"].as_str()? != ghost
        {
            return None;
        }
        let change = |popup| {
            Some(ComposerAction::Change(ComposerChange {
                editor,
                popup,
                dismiss_ghost: false,
            }))
        };
        let event = &intent["event"];
        let shape = event.as_object()?.len();
        if event["ev"] == "raw" {
            if shape != 3 || (!field["anchor"].is_null() && field["anchor"] != cursor) {
                return None;
            }
            return match event["raw"].as_str()? {
                "\t" | "\x1b[C"
                    if !ghost.is_empty()
                        && !self.other_popup(None)
                        && !text.trim_start().starts_with('/')
                        && !(ghost.ends_with(" more")
                            && ghost
                                .trim_start()
                                .get(..4)
                                .is_some_and(|s| s.eq_ignore_ascii_case("tab ")))
                        && matches!(text.as_bytes().get(at), None | Some(b'\n')) =>
                {
                    change(None)
                }
                "\t" if ghost.is_empty()
                    && !self.other_popup(None)
                    && text[..at]
                        .rsplit(char::is_whitespace)
                        .next()
                        .is_some_and(|token| {
                            ["./", "../", ".\\", "..\\"]
                                .into_iter()
                                .any(|prefix| token.starts_with(prefix))
                        }) =>
                {
                    change(None)
                }
                key @ ("\x1b[A" | "\x1b[B" | "\x1b[1;2D" | "\x1b[1;2C") => {
                    let picker = self.composer_popup(editor).filter(|p| mention_picker(p))?;
                    if !self.interactive(picker) || self.other_popup(Some(picker)) {
                        return None;
                    }
                    let p = &picker.data["p"];
                    let model_row =
                        |id: &str| id.starts_with("model:") && picker_item(p, id).is_some();
                    let kind = if matches!(key, "\x1b[A" | "\x1b[B") {
                        if !p["items"]
                            .as_array()?
                            .iter()
                            .any(|row| row["id"].as_str().is_some_and(model_row))
                        {
                            return None;
                        }
                        PopupChange::Selection
                    } else {
                        if !p["selected"].as_str().is_some_and(model_row) {
                            return None;
                        }
                        PopupChange::Level
                    };
                    change(Some((picker, kind)))
                }
                _ => None,
            };
        }
        let target = self.nodes.get(event["id"].as_str()?)?;
        if !self.interactive(target) {
            return None;
        }
        if event["ev"] == "action"
            && let Some(act @ ("dismiss-ghost" | "history-previous" | "history-next")) =
                event["act"].as_str()
            && shape == 5
        {
            let line = self.panel_parent(editor)?;
            if target.data["k"] != "col"
                || target.data["p"]["role"] != "omp.editor"
                || line.data["p"]["role"] != "omp.composer.line"
                || !std::ptr::eq(self.panel_parent(line)?, target)
                || self.other_popup(None)
                || (!field["anchor"].is_null() && field["anchor"] != cursor)
            {
                return None;
            }
            if act != "dismiss-ghost" {
                let (draft, caret): (String, u64) =
                    serde_json::from_str(event["value"].as_str()?).ok()?;
                let menu = target.data["p"]["actions"]["menu"].as_array()?;
                return (draft == text && caret == cursor && menu.iter().any(|entry| entry == act))
                    .then(|| change(None))?;
            }
            if ghost.is_empty() || !matches!(text.as_bytes().get(at), None | Some(b'\n')) {
                return None;
            }
            let (draft, caret, suffix): (String, u64, String) =
                serde_json::from_str(event["value"].as_str()?).ok()?;
            return (draft == text && caret == cursor && suffix == ghost).then_some(
                ComposerAction::Change(ComposerChange {
                    editor,
                    popup: None,
                    dismiss_ghost: true,
                }),
            );
        }
        if mention_picker(target) {
            if !anchored_to(target, editor) || self.other_popup(Some(target)) {
                return None;
            }
            let props = &target.data["p"];
            return match (event["ev"].as_str()?, event["act"].as_str(), shape) {
                ("activate", None, 4) => picker_item(props, event["item"].as_str()?)
                    .and_then(|()| change(Some((target, PopupChange::Rows)))),
                ("action", Some("close"), 4) => change(Some((target, PopupChange::Close))),
                ("action", Some("retry-completion"), 4)
                    if props["state"] == "error"
                        && props["items"].as_array()?.is_empty()
                        && props["actions"]
                            .as_array()?
                            .iter()
                            .any(|a| a["id"] == "retry-completion" && accepts_input(a)) =>
                {
                    change(Some((target, PopupChange::Retry)))
                }
                ("action", Some("scope"), 5)
                    if props["scopes"].as_array()?.iter().any(|scope| {
                        event["value"].is_string()
                            && scope["id"] == event["value"]
                            && accepts_input(scope)
                    }) =>
                {
                    change(Some((target, PopupChange::Scope)))
                }
                ("action", Some("level"), 5)
                    if props["selected"].as_str().is_some_and(|id| {
                        id.starts_with("model:") && picker_item(props, id).is_some()
                    }) && has_step(props, event["value"].as_str()?) =>
                {
                    change(Some((target, PopupChange::Level)))
                }
                _ => None,
            };
        }
        let overlay = self.completion_overlay(target)?;
        if shape != 4 || !anchored_to(overlay, editor) || self.other_popup(Some(overlay)) {
            return None;
        }
        let id = event["item"].as_str()?;
        let item = self.nodes.get(id)?;
        if item.data["k"] != "item" || item.data["parent"] != event["id"] || !self.interactive(item)
        {
            return None;
        }
        let key = id.strip_prefix(event["id"].as_str()?)?.strip_prefix('/')?;
        match event["ev"].as_str()? {
            "select" => {
                // 不把 # 的剪贴板写入或历史撤销当作补全。
                let before = &text[..at];
                if let Some((_, suffix)) = before.rsplit_once('#')
                    && !suffix.chars().any(char::is_whitespace)
                    && !matches!(
                        key,
                        "Move cursor to message end"
                            | "Move cursor to message start"
                            | "Move cursor to line start"
                            | "Move cursor to line end"
                    )
                    && !["pr:%2F%2F", "issue:%2F%2F", "%2F", "\""]
                        .iter()
                        .any(|p| key.starts_with(p))
                {
                    return None;
                }
                change(Some((target, PopupChange::Rows)))
            }
            "activate" => {
                // Enter may submit the draft. Only exact registered keys in a whole command-name context qualify.
                let prefix = text.strip_prefix('/')?;
                if at != text.len() || !key.starts_with(prefix) {
                    return None;
                }
                let command = match key {
                    "new" => "/new",
                    "hotkeys" => "/hotkeys",
                    "quit" => "/quit",
                    "q" => "/q",
                    "exit" => "/exit",
                    _ => return None,
                };
                Some(ComposerAction::Command(command))
            }
            _ => None,
        }
    }
}
