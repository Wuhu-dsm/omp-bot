use super::*;
use crate::dock::{attachment_paste, attachment_pill, menu_open};

pub(crate) fn outbound(edit: &TextEdit) -> String {
    if !edit.text.contains(TOKEN_PREFIX) {
        return crate::live::surface::original(edit);
    }
    let mut projected = String::with_capacity(edit.text.len());
    let mut end = 0;
    for (range, token) in edit.pills() {
        projected.push_str(&edit.text[end..range.start].replace(TOKEN_PREFIX, "omp-paste::"));
        projected.push_str(if attachment_pill(token) {
            &edit.text[range.clone()]
        } else {
            token
        });
        end = range.end;
    }
    projected.push_str(&edit.text[end..].replace(TOKEN_PREFIX, "omp-paste::"));
    projected
}

pub(crate) fn shield_draft(s: &State) -> bool {
    s.paste.position.is_some()
        || s.paste.private.contains(&s.ui.current)
        || s.draft.pills().any(|(_, id)| id.starts_with(TOKEN_PREFIX))
}

pub(crate) fn deciding(s: &State) -> bool {
    s.paste
        .position
        .as_ref()
        .is_some_and(|position| position.current(s))
}

pub(crate) fn reconcile(s: &mut State) {
    if s.paste.position.as_ref().is_some_and(|p| !p.current(s)) {
        s.paste.position = None;
        s.paste.question = None;
    }
    if s.read_only
        || s.show_approval
        || s.live.paste_editor().is_none()
        || s.paste
            .inspector
            .as_ref()
            .is_some_and(|view| range(s, &view.token).is_none())
    {
        s.paste.inspector = None;
        s.paste.hover = None;
    }
}

pub(super) fn available(s: &State) -> bool {
    s.live.is_client()
        && controls::active(s)
        && !s.show_approval
        && !s.draft.is_composing()
        && !s.draft.has_extra_carets()
        && !s.ui.modal()
        && s.ui.search_menu.is_none()
        && s.ui.model_picker.is_none()
        && !menu_open(s)
        && s.live.paste_editor().is_some()
}

pub(super) fn start(s: &mut State, source: &str, raw: bool) -> bool {
    if !s.live.is_client() || source.is_empty() {
        return false;
    }
    if !available(s) || deciding(s) {
        return true;
    }
    if source.len() > MAX_TEXT_BYTES {
        s.paste.failure = Some("粘贴文本超过 4 MiB。请分段粘贴。");
        return true;
    }
    let Some(position) = Position::capture(s) else {
        return true;
    };
    let anchor = s.draft.text[..position.anchor].encode_utf16().count();
    let focus = s.draft.text[..position.focus].encode_utf16().count();
    s.intent = Some(Intent::Paste(Action::Start {
        text: source.into(),
        raw,
        surface: position.surface.clone(),
        editor: position.editor.clone(),
        anchor,
        focus,
    }));
    s.paste.position = Some(position);
    s.paste.failure = None;
    s.paste.inspector = None;
    s.controls.completion_hidden = true;
    true
}

pub(super) fn answer(s: &mut State, plain: bool) {
    if !available(s) || !deciding(s) {
        return;
    }
    let Some(question) = s.paste.question.as_ref() else {
        return;
    };
    let name = question.name.text.trim();
    if !plain && name.len() > 64 {
        return;
    }
    s.intent = Some(Intent::Paste(Action::Answer {
        question: question.id.clone(),
        name: (!plain).then(|| name.into()),
    }));
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods == Mods::NONE && event.key == Key::Escape {
        if deciding(s) {
            if !tx.key_repeat() {
                answer(s, true);
            }
            return true;
        }
        if s.paste.inspector.take().is_some() {
            tx.focus("editor", false);
            return true;
        }
        if s.paste.failure.take().is_some() {
            return true;
        }
    }
    let m = event.mods;
    if !(m.ctrl || m.cmd)
        || !m.shift
        || m.alt
        || m.logo
        || !(matches!(event.key, Key::Command('v' | 'V'))
            || matches!(&event.key, Key::Text(v) if v.eq_ignore_ascii_case("v")))
        || !s.live.is_client()
    {
        return false;
    }
    if !tx.key_repeat() {
        read_clipboard(s, tx, true);
    }
    true
}

pub(super) fn paste(s: &mut State, content: &rune::ClipboardContent, tx: &mut Tx) -> bool {
    attachment_paste(s, content, tx) || start(s, content.text(), false)
}

pub(in crate::dock) fn read_clipboard(s: &State, tx: &mut Tx, raw: bool) {
    if available(s)
        && !deciding(s)
        && let Some(position) = Position::capture(s)
    {
        tx.read_clipboard(move |s: &mut State, clip, tx| {
            if position.current(s) && tx.focused() == Some("editor") && available(s) && !deciding(s)
            {
                if raw {
                    start(s, clip.text(), true);
                } else {
                    paste(s, clip, tx);
                }
            }
        });
    }
}

pub(in crate::dock) fn last_number(s: &State) -> u64 {
    s.draft
        .pills()
        .filter_map(|(_, id)| {
            super::files::number_of(id).or_else(|| {
                s.paste
                    .chips
                    .get(id)
                    .filter(|chip| chip.mode != Mode::Secret)
                    .map(|chip| chip.number)
            })
        })
        .max()
        .unwrap_or(0)
}

pub(super) fn range(s: &State, token: &str) -> Option<Range<usize>> {
    s.draft
        .pills()
        .find_map(|(range, id)| (id == token).then_some(range))
}

pub(super) fn open(s: &mut State, token: &str, tx: &mut Tx) {
    if !available(s)
        || deciding(s)
        || range(s, token).is_none()
        || s.paste
            .chips
            .get(token)
            .is_none_or(|chip| chip.mode == Mode::Secret)
    {
        return;
    }
    if s.paste
        .inspector
        .as_ref()
        .is_some_and(|view| view.token == token)
    {
        s.paste.inspector = None;
        tx.focus("editor", false);
    } else {
        s.paste.inspector = None;
        s.paste.failure = None;
        s.intent = Some(Intent::Paste(Action::View(token.into())));
    }
}

pub(super) fn replace(s: &mut State, range: Range<usize>, out: &Value) -> bool {
    let Some(parts) = out["parts"].as_array() else {
        return false;
    };
    let mut next = last_number(s);
    let Some(parts) = parts
        .iter()
        .map(|part| {
            if let Some(t) = part.as_str() {
                return Some(Part::Text(t));
            }
            next = next.checked_add(1)?;
            let (token, chip) = Chip::parse(part, next)?;
            Some(Part::Chip(token, chip))
        })
        .collect::<Option<Vec<_>>>()
    else {
        return false;
    };
    s.draft.undo_group(|draft| {
        draft.set_selection(range.start, range.end);
        for part in parts {
            match part {
                Part::Text(t) if !t.is_empty() => draft.insert(t),
                Part::Text(_) => {}
                Part::Chip(token, chip) => {
                    if chip.mode == Mode::Secret {
                        draft.insert_pill(token, &chip.label);
                    } else {
                        draft.insert_pill(token, &format!("#{}", chip.number));
                    }
                    s.paste.chips.insert(token.to_owned(), chip);
                }
            }
        }
    });
    if out["private"] == true {
        s.paste.private.insert(s.ui.current.clone());
    }
    s.ui.suggestions.clear();
    s.ui.completion = None;
    s.ui.mention = None;
    s.controls.completion_hidden = shield_draft(s);
    true
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, out: &Value) {
    if !available(s) {
        return;
    }
    let mut accepted = false;
    match (action, out["kind"].as_str()) {
        (Action::Start { .. } | Action::Answer { .. }, Some("question")) if deciding(s) => {
            if let (Some(id), Some(kind), Some(length), Some(head), Some(tail)) = (
                out["id"].as_str().filter(|id| uuid(id)),
                out["preview"]["kind"].as_str(),
                out["preview"]["length"].as_u64(),
                out["preview"]["head"].as_str(),
                out["preview"]["tail"].as_str(),
            ) {
                let retained = s.paste.question.take().filter(|q| q.id == id);
                s.paste.question = Some(Question {
                    id: id.into(),
                    masked: format!("{head}••••••••{tail}"),
                    facts: format!("{kind} · {length} 字符"),
                    name: retained.map_or_else(TextEdit::default, |q| q.name),
                    error: out["error"].is_string(),
                    plain: false,
                });
                tx.focus("paste-name", false);
                accepted = true;
            }
        }
        (Action::Start { .. } | Action::Answer { .. }, Some("insert")) if deciding(s) => {
            let (start, end) = s.draft.range();
            s.paste.position = None;
            accepted = replace(s, start..end, out);
            s.paste.question = None;
            tx.focus("editor", false);
        }
        (Action::View(token), Some("view"))
            if range(s, token).is_some() && out["chip"]["token"] == *token =>
        {
            if let Some(body) = out["text"].as_str() {
                s.paste.inspector = Some(Inspector {
                    token: token.clone(),
                    body: TextEdit::new(body).with_return_inserts_newline(true),
                    editable: out["editable"] == true,
                    editing: false,
                });
                tx.focus("paste-inspector-close", false);
                accepted = true;
            }
        }
        (Action::Expand(token), Some("insert")) => {
            if let Some(at) = range(s, token) {
                accepted = replace(s, at, out);
                s.paste.inspector = None;
                tx.focus("editor", false);
            }
        }
        (Action::Update { token, .. }, Some("updated")) if range(s, token).is_some() => {
            if let Some(number) = s.paste.chips.get(token).map(|chip| chip.number)
                && let Some((id, chip)) = Chip::parse(&out["chip"], number)
                && id == token
            {
                s.paste.chips.insert(token.clone(), chip);
                if let Some(view) = &mut s.paste.inspector {
                    view.editing = false;
                    tx.focus("paste-inspector-close", false);
                }
                accepted = true;
            }
        }
        _ => {}
    }
    if accepted {
        s.paste.failure = None;
    } else {
        if matches!(action, Action::Start { .. }) {
            s.paste.position = None;
            s.paste.question = None;
        }
        s.paste.failure = Some("未能完成粘贴操作。草稿未更改。");
    }
}


pub(super) fn save_edit(s: &mut State, token: &str, change_mode: bool) {
    if !available(s) || range(s, token).is_none() {
        return;
    }
    if let Some(view) = &s.paste.inspector
        && view.token == token
        && view.editable
        && !view.body.is_composing()
        && let Some(chip) = s.paste.chips.get(token)
    {
        let mode = if change_mode {
            chip.mode.next()
        } else {
            chip.mode
        };
        s.intent = Some(Intent::Paste(Action::Update {
            token: token.into(),
            mode,
            text: view.body.text.clone(),
        }));
    }
}
