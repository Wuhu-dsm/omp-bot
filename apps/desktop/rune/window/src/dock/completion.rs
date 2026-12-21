//! 候选由已挂载的 OMP 控件处理；本地文件补全只用于附件入口和独立样本。
mod view;
pub(super) use view::popup;

use super::attach;
use crate::{Intent, State, controls, shell::Suggestion};
use rune::{Key, KeyEvent, Tx};
use serde_json::Value;
#[cfg(feature = "native")]
use std::rc::Rc;

pub(super) fn reset(s: &mut State, tx: &mut Tx) {
    if s.ui.completion.is_some() {
        tx.scroll_to_instant("completion-list", 0., 0.);
    }
    s.controls.highlighted = 0;
    s.controls.completion_hidden = false;
    #[cfg(feature = "native")]
    {
        s.controls.completion_pointer = Pointer::default();
    }
}

enum Matches<'a> {
    List(&'a str, &'a [Suggestion]),
    Mention(&'a str, &'a Value),
    Files(usize, Vec<&'a String>),
}

impl Matches<'_> {
    fn len(&self) -> usize {
        match self {
            Self::List(_, rows) => rows.len(),
            Self::Mention(_, props) => entries(props, "items").len(),
            Self::Files(_, rows) => rows.len(),
        }
    }

    fn id(&self, index: usize) -> Option<&str> {
        match self {
            Self::List(_, rows) => rows.get(index).map(|item| item.id.as_str()),
            Self::Mention(_, props) => entries(props, "items").get(index)?["id"].as_str(),
            Self::Files(_, rows) => rows.get(index).map(|path| path.as_str()),
        }
    }

    fn enabled(&self, index: usize) -> bool {
        self.id(index).is_some()
            && match self {
                Self::List(_, rows) => !rows[index].disabled,
                Self::Mention(_, props) => {
                    !matches!(props["state"].as_str(), Some("error" | "loading"))
                        && enabled(&entries(props, "items")[index])
                }
                Self::Files(..) => true,
            }
    }

    fn selected(&self, s: &State) -> Option<usize> {
        let index = s.controls.highlighted.min(self.len().saturating_sub(1));
        if self.enabled(index) {
            Some(index)
        } else {
            (0..self.len()).find(|&i| self.enabled(i))
        }
    }

    fn node(&self) -> Option<&str> {
        match self {
            Self::List(node, _) | Self::Mention(node, _) => Some(node),
            Self::Files(..) => None,
        }
    }

    fn can_run(&self, s: &State, index: usize) -> bool {
        #[cfg(feature = "native")]
        if s.live.client
            && let Self::List(_, rows) = self
            && let Some(command @ ("hotkeys" | "new" | "exit" | "quit" | "q")) =
                rows.get(index).and_then(|item| item.command.as_deref())
        {
            return s.draft.focus == s.draft.text.len()
                && s.draft
                    .text
                    .strip_prefix('/')
                    .is_some_and(|typed| command.starts_with(typed));
        }
        let _ = (s, index);
        false
    }
}

fn entries<'a>(props: &'a Value, key: &str) -> &'a [Value] {
    props[key].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn enabled(props: &Value) -> bool {
    ["disabled", "hidden", "readonly", "busy"]
        .into_iter()
        .all(|key| props[key].is_null() || props[key] == false)
}

// The mounted picker uses the same role for @, ^, and GitHub # shortcuts.
// Only @ has a scope strip; use the actual draft at the mounted caret.
fn scope_strip(s: &State) -> bool {
    let head = &s.draft.text[..s.draft.focus];
    let token = head.split_whitespace().next_back().unwrap_or_default();
    !token.starts_with(['^', '#', '/']) && !head.starts_with('/')
        || head
            .rmatch_indices("@\"")
            .next()
            .is_some_and(|(at, _)| !head[at + 2..].contains('"'))
}

pub(super) fn files<'a>(s: &'a State, query: &str) -> Vec<&'a String> {
    let needle = query.to_lowercase();
    s.ui.files
        .iter()
        .filter(|path| !s.ui.attachments.contains(path) && path.to_lowercase().contains(&needle))
        .collect()
}

fn candidates(s: &State) -> Option<Matches<'_>> {
    if !controls::active(s)
        || s.show_approval
        || s.draft.is_composing()
        || !s.controls.editor_focus
        || s.controls.completion_hidden
        || s.controls.menu.is_some()
        || s.ui.model_picker.is_some()
        || controls::stopping(s)
    {
        return None;
    }
    let (a, b) = s.draft.range();
    if a != b {
        return None;
    }
    let value = &s.draft.text;
    if s.ui.attachments.is_empty()
        && value == &s.ui.editor_text
        && value[..a].encode_utf16().count() == s.ui.editor_cursor
        && let Some(node) = s.ui.completion.as_deref()
    {
        return Some(match s.ui.mention.as_ref() {
            Some(props) => Matches::Mention(node, props),
            None => Matches::List(node, &s.ui.suggestions),
        });
    }
    if value.trim_start().starts_with('/') {
        return None;
    }
    #[cfg(feature = "native")]
    if s.live.client && s.ui.attachments.is_empty() {
        return None;
    }
    let (left, token) = value[..a].rsplit_once('@')?;
    if !(left.is_empty() || left.ends_with(char::is_whitespace))
        || token.contains(char::is_whitespace)
        || !(b == value.len() || value[b..].starts_with(char::is_whitespace))
    {
        return None;
    }
    Some(Matches::Files(left.len(), files(s, token)))
}

fn accept(s: &mut State, tx: &mut Tx, index: usize, expect: Option<&str>, run: bool) {
    let Some(list) = candidates(s) else { return };
    let Some(id) = list
        .id(index)
        .filter(|id| expect.is_none_or(|expected| *id == expected))
    else {
        return;
    };
    if !list.enabled(index) {
        return;
    }
    match list {
        Matches::List(node, _) => {
            s.intent = Some(if run && list.can_run(s, index) {
                Intent::Activate(node.to_owned(), id.to_owned())
            } else {
                Intent::Complete(node.to_owned(), id.to_owned())
            });
            s.controls.completion_hidden = true;
            tx.focus("editor", false);
        }
        Matches::Mention(node, _) => {
            s.intent = Some(Intent::Activate(node.to_owned(), id.to_owned()));
            s.controls.completion_hidden = true;
            tx.focus("editor", false);
        }
        Matches::Files(start, _) => {
            let id = id.to_owned();
            let caret = s.draft.focus;
            if attach(s, &id, tx) {
                #[cfg(feature = "native")]
                if s.live.client {
                    super::files::replace_on_pick(s, start..caret);
                    reset(s, tx);
                    return;
                }
                s.draft.set_selection(start, caret);
                s.draft.insert("");
                reset(s, tx);
            }
        }
    }
}

fn change_scope(s: &mut State, node: &str, scope: &str) {
    if let Some(Matches::Mention(current, props)) = candidates(s)
        && current == node
        && scope_strip(s)
        && entries(props, "scopes")
            .iter()
            .any(|row| row["id"] == scope && enabled(row))
    {
        s.intent = Some(Intent::ActionValue(
            "scope",
            node.to_owned(),
            scope.to_owned(),
        ));
    }
}

fn next_scope(props: &Value, backward: bool) -> Option<&str> {
    let scopes = entries(props, "scopes");
    let mut ids = scopes
        .iter()
        .filter(|row| enabled(row))
        .filter_map(|row| row["id"].as_str());
    let active = props["scope"].as_str();
    if backward {
        let last = ids.clone().next_back()?;
        ids.rev()
            .skip_while(|id| Some(*id) != active)
            .nth(1)
            .or(Some(last))
    } else {
        let first = ids.next()?;
        if Some(first) == active {
            ids.next()
        } else {
            ids.skip_while(|id| Some(*id) != active)
                .nth(1)
                .or(Some(first))
        }
    }
    .filter(|id| Some(*id) != active)
}

fn move_selection(list: &Matches<'_>, current: usize, backward: bool) -> usize {
    let count = list.len();
    (1..count)
        .map(|step| {
            if backward {
                (current + count - step) % count
            } else {
                (current + step) % count
            }
        })
        .find(|&index| list.enabled(index))
        .unwrap_or(current)
}

pub(crate) fn completion_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let mods = ev.mods;
    if mods.ctrl || mods.cmd || mods.logo || mods.alt {
        return false;
    }
    let Some(list) = candidates(s) else {
        return false;
    };
    let current = list.selected(s);
    if let Matches::Mention(node, props) = &list {
        if ev.key == Key::Tab
            && scope_strip(s)
            && (current.is_some() || s.ui.ghost.is_empty())
            && let Some(scope) = next_scope(props, mods.shift)
        {
            if !tx.key_repeat() {
                s.intent = Some(Intent::ActionValue(
                    "scope",
                    (*node).to_owned(),
                    scope.to_owned(),
                ));
            }
            return true;
        }
        #[cfg(feature = "native")]
        if s.live.client && props["state"] != "loading" && props["state"] != "error" {
            let models = entries(props, "items").iter().any(model);
            let selected_model = current
                .and_then(|i| entries(props, "items").get(i))
                .is_some_and(|item| item["id"] == props["selected"] && model(item));
            let raw = match (&ev.key, mods.shift) {
                (Key::Up, false) if models => Some("\x1b[A"),
                (Key::Down, false) if models => Some("\x1b[B"),
                (Key::Left, true) if selected_model => Some("\x1b[1;2D"),
                (Key::Right, true) if selected_model => Some("\x1b[1;2C"),
                _ => None,
            };
            if let Some(raw) = raw {
                if mods.shift
                    && let Some(step) = props["level"]["value"].as_str()
                {
                    let steps = entries(&props["level"], "steps");
                    let edge = if ev.key == Key::Left {
                        steps.first()
                    } else {
                        steps.last()
                    };
                    if !enabled(&props["level"]) || edge.is_some_and(|s| s["id"] == step) {
                        return true;
                    }
                }
                if !mods.shift && list.len() < 2 {
                    return true;
                }
                if let Some(index) = current.filter(|_| !mods.shift) {
                    reveal(tx, move_selection(&list, index, ev.key == Key::Up));
                }
                s.controls.completion_pointer = Pointer::default();
                s.intent = Some(Intent::Raw(raw.to_owned()));
                return true;
            }
        }
    }
    if mods.shift {
        return false;
    }
    match ev.key {
        Key::Escape => {
            if let Matches::Mention(node, _) = list {
                s.intent = Some(Intent::Action("close", node.to_owned()));
            }
            s.controls.completion_hidden = true;
        }
        Key::Down | Key::Up if current.is_some() => {
            let index = move_selection(&list, current.unwrap(), ev.key == Key::Up);
            s.controls.highlighted = index;
            reveal(tx, index);
        }
        Key::Tab | Key::Enter if current.is_some() => {
            if !tx.key_repeat() {
                accept(s, tx, current.unwrap(), None, ev.key == Key::Enter);
            }
        }
        Key::Enter | Key::Tab | Key::Up | Key::Down => return true,
        _ => return false,
    }
    #[cfg(feature = "native")]
    {
        s.controls.completion_pointer = Pointer::default();
    }
    true
}

fn reveal(tx: &mut Tx, index: usize) {
    tx.scroll_into_view_in("completion-list", format!("completion-{index}"));
}

#[cfg(feature = "native")]
fn model(item: &Value) -> bool {
    enabled(item)
        && item["id"]
            .as_str()
            .is_some_and(|id| id.starts_with("model:"))
}

#[cfg(feature = "native")]
#[derive(Default)]
pub(crate) struct Pointer {
    pressed: Option<Target>,
    pending: Option<(Target, f64)>,
    held: bool,
    hovered: Option<Rc<str>>,
}

#[cfg(feature = "native")]
#[derive(PartialEq)]
struct Target {
    root: String,
    binding: Value,
    surface: Value,
    node: Rc<str>,
    item: Rc<str>,
    text: String,
    caret: usize,
}

#[cfg(feature = "native")]
impl Target {
    fn capture(s: &State, node: Rc<str>, item: Rc<str>) -> Self {
        Self {
            root: s.ui.current.clone(),
            binding: s.live.binding.clone(),
            surface: s.live.surface.clone(),
            node,
            item,
            text: s.draft.text.clone(),
            caret: s.draft.focus,
        }
    }

    fn current(&self, s: &State) -> Option<usize> {
        if self.root != s.ui.current
            || self.binding != s.live.binding
            || self.surface != s.live.surface
            || self.text != s.draft.text
            || self.caret != s.draft.focus
        {
            return None;
        }
        let list = candidates(s)?;
        if list.node() != Some(self.node.as_ref()) {
            return None;
        }
        (0..list.len()).find(|&i| list.id(i) == Some(self.item.as_ref()) && list.enabled(i))
    }
}

#[cfg(feature = "native")]
pub(crate) fn tick(s: &mut State, tx: &mut Tx) -> bool {
    let Some((target, due)) = s.controls.completion_pointer.pending.as_ref() else {
        return false;
    };
    let Some(index) = target.current(s).filter(|_| tx.focused() == Some("editor")) else {
        s.controls.completion_pointer.pending = None;
        return false;
    };
    if tx.clock() < *due || s.controls.completion_pointer.held {
        return false;
    }
    s.controls.completion_pointer.pending = None;
    accept(s, tx, index, None, false);
    s.intent.is_some()
}

#[cfg(feature = "native")]
fn mount_press(
    mut item: rune::El,
    node: Rc<str>,
    id: Rc<str>,
    index: usize,
    run_on_double: bool,
) -> rune::El {
    if run_on_double {
        let node = node.clone();
        let id = id.clone();
        item = item.on_double_press(move |s: &mut State, tx: &mut Tx| {
            if tx.press_clicks() != 2 {
                return;
            }
            let pointer = &mut s.controls.completion_pointer;
            let pressed = pointer.pressed.take();
            let pending = pointer.pending.take();
            if pressed.as_ref().is_some_and(|target| {
                pending.as_ref().is_some_and(|(first, _)| first == target)
                    && target.node == node
                    && target.item == id
                    && target.current(s) == Some(index)
            }) {
                accept(s, tx, index, Some(&id), true);
            }
        });
    }
    let down_node = node.clone();
    let down_id = id.clone();
    item.on_pressing_change(move |s: &mut State, down, tx| {
        if down {
            let pressed = Target::capture(s, down_node.clone(), down_id.clone());
            let pointer = &mut s.controls.completion_pointer;
            if pointer
                .pending
                .as_ref()
                .is_some_and(|(first, _)| first != &pressed)
            {
                pointer.pending = None;
            }
            pointer.pressed = Some(pressed);
        } else if s.controls.completion_pointer.pending.is_some() {
            tx.wake_at(tx.clock());
        }
        s.controls.completion_pointer.held = down;
        tx.live_only();
    })
    .on_press(move |s: &mut State, tx: &mut Tx| {
        let clicks = tx.press_clicks();
        if clicks == 0 {
            if candidates(s).is_some_and(|list| list.node() == Some(node.as_ref())) {
                s.controls.completion_pointer = Pointer::default();
                accept(s, tx, index, Some(&id), false);
            }
            return;
        }
        let pointer = &s.controls.completion_pointer;
        if !pointer.pressed.as_ref().is_some_and(|target| {
            target.item == id && target.node == node && target.current(s) == Some(index)
        }) {
            return;
        }
        if !run_on_double {
            s.controls.completion_pointer = Pointer::default();
            accept(s, tx, index, Some(&id), false);
        } else if clicks == 1 {
            // If a second press is held, leave the insertion pending until Rune evaluates it.
            let due = tx.clock() + tx.double_click_interval();
            let pointer = &mut s.controls.completion_pointer;
            pointer.pending = pointer.pressed.take().map(|target| (target, due));
            tx.wake_at(due);
        }
    })
}

#[cfg(feature = "native")]
fn effort_slider(
    s: &State,
    node: &Rc<str>,
    props: &Value,
    steps: &[&str],
    current: &str,
) -> Option<rune::El> {
    let model = props["selected"].as_str()?;
    if !s.live.client
        || !enabled(&props["level"])
        || !entries(props, "items")
            .iter()
            .any(|item| item["id"] == model && self::model(item))
    {
        return None;
    }
    let node = Rc::clone(node);
    let model = Rc::<str>::from(model);
    let down_node = Rc::clone(&node);
    let down_model = Rc::clone(&model);
    Some(
        super::picker::effort_slider(s, steps, current, move |s, tx, value| {
            let Some(pressed) = s.controls.completion_pointer.pressed.take() else {
                return;
            };
            if pressed.node != node || pressed.item != model || pressed.current(s).is_none() {
                return;
            }
            let Some(Matches::Mention(_, props)) = candidates(s) else {
                return;
            };
            let level = &props["level"];
            if props["selected"] == model.as_ref()
                && enabled(level)
                && entries(level, "steps")
                    .iter()
                    .any(|step| step["id"] == value)
                && level["value"] != value
            {
                s.intent = Some(Intent::ActionValue(
                    "level",
                    node.to_string(),
                    value.to_owned(),
                ));
                tx.focus("editor", false);
            }
        })?
        .focusable(false)
        .preserve_focus_on_press(true)
        .on_pressing_change(move |s: &mut State, down, tx| {
            if down {
                let pressed = Target::capture(s, Rc::clone(&down_node), Rc::clone(&down_model));
                s.controls.completion_pointer.pending = None;
                s.controls.completion_pointer.pressed = Some(pressed);
            }
            tx.live_only();
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::next_scope;
    use serde_json::json;

    #[test]
    fn keyboard_scope_cycle_skips_unavailable_categories() {
        let mut props = json!({"scopes": [
            {"id": "files"}, {"id": "models", "disabled": "unavailable"}, {"id": "git"}
        ]});
        assert_eq!(next_scope(&props, false), Some("files"));
        assert_eq!(next_scope(&props, true), Some("git"));
        props["scope"] = "files".into();
        assert_eq!(next_scope(&props, false), Some("git"));
        assert_eq!(next_scope(&props, true), Some("git"));
        props["scope"] = "git".into();
        assert_eq!(next_scope(&props, false), Some("files"));
    }
}
