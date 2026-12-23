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

pub(crate) fn deciding_for(s: &State, target: Target) -> bool {
    paste_view(s, target)
        .position
        .as_ref()
        .is_some_and(|position| position.current(s))
}

pub(crate) fn deciding(s: &State) -> bool {
    deciding_for(s, Target::Main)
}

pub(crate) fn reconcile_for(s: &mut State, target: Target) {
    if paste_view(s, target)
        .position
        .as_ref()
        .is_some_and(|p| !p.current(s))
    {
        let view = paste_view_mut(s, target);
        view.position = None;
        view.question = None;
    }
    let invalid = s.read_only
        || s.show_approval
        || editor_id(s, target).is_none()
        || (target == Target::Side && !crate::live::side::paste_visible(s))
        || paste_view(s, target)
            .inspector
            .as_ref()
            .is_some_and(|view| range_for(s, &view.token, target).is_none());
    if invalid {
        let clear_failure = target == Target::Side && !crate::live::side::paste_visible(s);
        let view = paste_view_mut(s, target);
        view.inspector = None;
        view.hover = None;
        if clear_failure {
            view.failure = None;
        }
    }
}

pub(crate) fn reconcile(s: &mut State) {
    reconcile_for(s, Target::Main);
    reconcile_for(s, Target::Side);
}

pub(super) fn available_for(s: &State, target: Target) -> bool {
    match target {
        Target::Main => {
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
        Target::Side => s.live.is_client() && crate::live::side::can_paste(s),
    }
}

pub(super) fn start_for(s: &mut State, source: &str, raw: bool, target: Target) -> bool {
    if !s.live.is_client() || source.is_empty() {
        return false;
    }
    if !available_for(s, target) || deciding_for(s, target) {
        return true;
    }
    if source.len() > MAX_TEXT_BYTES {
        paste_view_mut(s, target).failure = Some("粘贴文本超过 4 MiB。请分段粘贴。");
        return true;
    }
    let Some(position) = Position::capture(s, target) else {
        return true;
    };
    let Some(draft) = edit(s, target) else {
        return true;
    };
    let anchor = draft.text[..position.anchor].encode_utf16().count();
    let focus = draft.text[..position.focus].encode_utf16().count();
    let action = Action::Start {
        text: source.into(),
        raw,
        surface: position.surface.clone(),
        editor: position.editor.clone(),
        anchor,
        focus,
    };
    s.intent = Some(emit_intent(target, action));
    let view = paste_view_mut(s, target);
    view.position = Some(position);
    view.failure = None;
    view.inspector = None;
    if target == Target::Main {
        s.controls.completion_hidden = true;
    }
    true
}

#[cfg(test)]
pub(super) fn start(s: &mut State, source: &str, raw: bool) -> bool {
    start_for(s, source, raw, Target::Main)
}

pub(super) fn answer_for(s: &mut State, plain: bool, target: Target) {
    if !available_for(s, target) || !deciding_for(s, target) {
        return;
    }
    let Some(question) = paste_view(s, target).question.as_ref() else {
        return;
    };
    let name = question.name.text.trim();
    if !plain && name.len() > 64 {
        return;
    }
    let action = Action::Answer {
        question: question.id.clone(),
        name: (!plain).then(|| name.into()),
    };
    s.intent = Some(emit_intent(target, action));
}

pub(crate) fn key_for(s: &mut State, event: &KeyEvent, tx: &mut Tx, target: Target) -> bool {
    if event.mods == Mods::NONE && event.key == Key::Escape {
        if deciding_for(s, target) {
            if !tx.key_repeat() {
                answer_for(s, true, target);
            }
            return true;
        }
        if paste_view_mut(s, target).inspector.take().is_some() {
            focus_editor(s, tx, target);
            return true;
        }
        if paste_view_mut(s, target).failure.take().is_some() {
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
    if target == Target::Side && tx.focused().map(str::to_owned) != editor_key(s, target) {
        return false;
    }
    if !tx.key_repeat() {
        read_clipboard_for(s, tx, true, target);
    }
    true
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    key_for(s, event, tx, Target::Main)
}

pub(super) fn paste_for(
    s: &mut State,
    content: &rune::ClipboardContent,
    tx: &mut Tx,
    target: Target,
) -> bool {
    if target == Target::Main && attachment_paste(s, content, tx) {
        return true;
    }
    start_for(s, content.text(), false, target)
}

pub(in crate::dock) fn read_clipboard_for(s: &State, tx: &mut Tx, raw: bool, target: Target) {
    if available_for(s, target)
        && !deciding_for(s, target)
        && let Some(position) = Position::capture(s, target)
        && let Some(expected) = editor_key(s, target)
    {
        tx.read_clipboard(move |s: &mut State, clip, tx| {
            if position.current(s)
                && tx.focused() == Some(expected.as_str())
                && available_for(s, target)
                && !deciding_for(s, target)
            {
                if raw {
                    start_for(s, clip.text(), true, target);
                } else {
                    paste_for(s, clip, tx, target);
                }
            }
        });
    }
}

pub(in crate::dock) fn read_clipboard(s: &State, tx: &mut Tx, raw: bool) {
    read_clipboard_for(s, tx, raw, Target::Main);
}

pub(in crate::dock) fn last_number_for(s: &State, target: Target) -> u64 {
    let Some(draft) = edit(s, target) else {
        return 0;
    };
    let chips = &paste_view(s, target).chips;
    draft
        .pills()
        .filter_map(|(_, id)| {
            let file_number = if target == Target::Main {
                super::files::number_of(id)
            } else {
                None
            };
            file_number.or_else(|| {
                chips
                    .get(id)
                    .filter(|chip| chip.mode != Mode::Secret)
                    .map(|chip| chip.number)
            })
        })
        .max()
        .unwrap_or(0)
}

pub(in crate::dock) fn last_number(s: &State) -> u64 {
    last_number_for(s, Target::Main)
}

pub(super) fn range_for(s: &State, token: &str, target: Target) -> Option<Range<usize>> {
    edit(s, target)?
        .pills()
        .find_map(|(range, id)| (id == token).then_some(range))
}

#[cfg(test)]
pub(super) fn range(s: &State, token: &str) -> Option<Range<usize>> {
    range_for(s, token, Target::Main)
}

pub(super) fn open_for(s: &mut State, token: &str, tx: &mut Tx, target: Target) {
    if !available_for(s, target)
        || deciding_for(s, target)
        || range_for(s, token, target).is_none()
        || paste_view(s, target)
            .chips
            .get(token)
            .is_none_or(|chip| chip.mode == Mode::Secret)
    {
        return;
    }
    if paste_view(s, target)
        .inspector
        .as_ref()
        .is_some_and(|view| view.token == token)
    {
        paste_view_mut(s, target).inspector = None;
        focus_editor(s, tx, target);
    } else {
        let view = paste_view_mut(s, target);
        view.inspector = None;
        view.failure = None;
        s.intent = Some(emit_intent(target, Action::View(token.into())));
    }
}

pub(super) fn remove_range(s: &mut State, range: Range<usize>, target: Target) {
    let Some(draft) = edit_mut(s, target) else {
        return;
    };
    draft.set_selection(range.start, range.end);
    draft.insert("");
    if target == Target::Side {
        crate::live::side::bump_active_revision(s);
    }
}

pub(super) fn replace_for(s: &mut State, range: Range<usize>, out: &Value, target: Target) -> bool {
    let Some(parts) = out["parts"].as_array() else {
        return false;
    };
    let mut next = last_number_for(s, target);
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
    let Some(draft) = edit_mut(s, target) else {
        return false;
    };
    let mut inserted_chips = Vec::new();
    draft.undo_group(|draft| {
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
                    inserted_chips.push((token.to_owned(), chip));
                }
            }
        }
    });
    if target == Target::Side {
        crate::live::side::bump_active_revision(s);
    }
    let chips = &mut paste_view_mut(s, target).chips;
    for (token, chip) in inserted_chips {
        chips.insert(token, chip);
    }
    if out["private"] == true {
        let key = match target {
            Target::Main => Some(s.ui.current.clone()),
            Target::Side => crate::live::side::selected_id(s).map(str::to_owned),
        };
        if let Some(key) = key {
            paste_view_mut(s, target).private.insert(key);
        }
    }
    if target == Target::Main {
        s.ui.suggestions.clear();
        s.ui.completion = None;
        s.ui.mention = None;
        s.controls.completion_hidden = shield_draft(s);
    }
    true
}

#[cfg(test)]
pub(super) fn replace(s: &mut State, range: Range<usize>, out: &Value) -> bool {
    replace_for(s, range, out, Target::Main)
}

pub(crate) fn reply_for(s: &mut State, tx: &mut Tx, target: Target, action: &Action, out: &Value) {
    if !available_for(s, target) {
        return;
    }
    let mut accepted = false;
    match (action, out["kind"].as_str()) {
        (Action::Start { .. } | Action::Answer { .. }, Some("question"))
            if deciding_for(s, target) =>
        {
            if let (Some(id), Some(kind), Some(length), Some(head), Some(tail)) = (
                out["id"].as_str().filter(|id| uuid(id)),
                out["preview"]["kind"].as_str(),
                out["preview"]["length"].as_u64(),
                out["preview"]["head"].as_str(),
                out["preview"]["tail"].as_str(),
            ) {
                let view = paste_view_mut(s, target);
                let retained = view.question.take().filter(|q| q.id == id);
                view.question = Some(Question {
                    id: id.into(),
                    masked: format!("{head}••••••••{tail}"),
                    facts: format!("{kind} · {length} 字符"),
                    name: retained.map_or_else(TextEdit::default, |q| q.name),
                    error: out["error"].is_string(),
                    plain: false,
                });
                tx.focus(key_name(target, "paste-name", "side-paste-name"), false);
                accepted = true;
            }
        }
        (Action::Start { .. } | Action::Answer { .. }, Some("insert"))
            if deciding_for(s, target) =>
        {
            if let Some((start, end)) = edit(s, target).map(TextEdit::range) {
                paste_view_mut(s, target).position = None;
                accepted = replace_for(s, start..end, out, target);
                paste_view_mut(s, target).question = None;
                focus_editor(s, tx, target);
            }
        }
        (Action::View(token), Some("view"))
            if range_for(s, token, target).is_some() && out["chip"]["token"] == *token =>
        {
            if let Some(body) = out["text"].as_str() {
                paste_view_mut(s, target).inspector = Some(Inspector {
                    token: token.clone(),
                    body: TextEdit::new(body).with_return_inserts_newline(true),
                    editable: out["editable"] == true,
                    editing: false,
                });
                tx.focus(
                    key_name(target, "paste-inspector-close", "side-paste-inspector-close"),
                    false,
                );
                accepted = true;
            }
        }
        (Action::Expand(token), Some("insert")) => {
            if let Some(at) = range_for(s, token, target) {
                accepted = replace_for(s, at, out, target);
                paste_view_mut(s, target).inspector = None;
                focus_editor(s, tx, target);
            }
        }
        (Action::Update { token, .. }, Some("updated"))
            if range_for(s, token, target).is_some() =>
        {
            if let Some(number) = paste_view(s, target).chips.get(token).map(|chip| chip.number)
                && let Some((id, chip)) = Chip::parse(&out["chip"], number)
                && id == token
            {
                let view = paste_view_mut(s, target);
                view.chips.insert(token.clone(), chip);
                if let Some(inspector) = &mut view.inspector {
                    inspector.editing = false;
                    tx.focus(
                        key_name(target, "paste-inspector-close", "side-paste-inspector-close"),
                        false,
                    );
                }
                accepted = true;
            }
        }
        _ => {}
    }
    if accepted {
        paste_view_mut(s, target).failure = None;
    } else {
        if matches!(action, Action::Start { .. }) {
            let view = paste_view_mut(s, target);
            view.position = None;
            view.question = None;
        }
        paste_view_mut(s, target).failure = Some("未能完成粘贴操作。草稿未更改。");
    }
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, out: &Value) {
    reply_for(s, tx, Target::Main, action, out);
}

pub(super) fn save_edit_for(s: &mut State, token: &str, change_mode: bool, target: Target) {
    if !available_for(s, target) || range_for(s, token, target).is_none() {
        return;
    }
    let view = paste_view(s, target);
    if let Some(inspector) = &view.inspector
        && inspector.token == token
        && inspector.editable
        && !inspector.body.is_composing()
        && let Some(chip) = view.chips.get(token)
    {
        let mode = if change_mode {
            chip.mode.next()
        } else {
            chip.mode
        };
        let action = Action::Update {
            token: token.into(),
            mode,
            text: inspector.body.text.clone(),
        };
        s.intent = Some(emit_intent(target, action));
    }
}
