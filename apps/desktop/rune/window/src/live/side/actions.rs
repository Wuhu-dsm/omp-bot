use super::*;
use crate::live::links;

pub(super) fn visible(s: &State) -> bool {
    enabled(s)
        && !s.show_approval
        && !s.ui.modal()
        && !s.has_page()
        && !s.live.tree.blocking_panel()
}
pub(crate) fn enabled(s: &State) -> bool {
    s.live.is_client()
        && s.live.attached()
        && s.live.binding["root"].as_str() == Some(s.live.side.root.as_str())
}
pub(crate) fn compact(s: &State) -> bool {
    s.ui.stage() <= COMPACT
}
pub(crate) fn width(s: &State) -> f32 {
    let stage = s.ui.stage();
    if compact(s) {
        stage
    } else {
        (2. * (stage * 0.455 / 2.).round()).clamp(338., 544.)
    }
}
pub(crate) fn composer_width(s: &State) -> f32 {
    let inset = if narrow(s) { 10. } else { 20. };
    width(s) - 2. * inset
}
pub(crate) fn detail_open(s: &State) -> bool {
    s.live.side.current.pane == Pane::Detail && enabled(s)
}
pub(crate) fn paste_visible(s: &State) -> bool {
    let view = &s.live.side.current;
    detail_open(s)
        && view.files.is_none()
        && view.side_menu.is_none()
        && view.confirm.is_none()
        && view.delete_confirm.is_none()
}
pub(crate) fn can_paste(s: &State) -> bool {
    let view = &s.live.side.current;
    writable(s)
        && !editing(s)
        && paste_visible(s)
        && s.ui.model_picker.is_none()
        && view
            .selected()
            .and_then(|id| view.drafts.get(id))
            .is_some_and(|d| !d.edit.has_extra_carets())
}
pub(crate) fn showing(s: &State) -> bool {
    s.live.side.current.pane == Pane::Detail && visible(s)
}
pub(crate) fn overviewing(s: &State) -> bool {
    visible(s) && s.live.side.current.pane == Pane::Overview
}
pub(super) fn writable(s: &State) -> bool {
    visible(s)
        && !s.read_only
        && !s.live.is_awaiting()
        && s.intent.is_none()
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !s.live.tree.suspended
}
pub(super) fn editing(s: &State) -> bool {
    s.live
        .side
        .current
        .selected()
        .and_then(|id| s.live.side.current.drafts.get(id))
        .is_some_and(|d| d.edit.is_composing())
}

/// The main editor keeps its mounted callback (and any native image or paste atoms).
pub(crate) fn main_submit(s: &mut State, _tx: &mut Tx) -> bool {
    if !s.live.is_client() || !controls::active(s) || s.show_approval || s.draft.is_composing() {
        return false;
    }
    if !omp_protocol::commands::is_side_command(&s.draft.text) {
        return false;
    }
    let text = crate::dock::paste::outbound(&s.draft);
    s.intent = Some(if s.ui.attachments.is_empty() {
        Intent::Send(text)
    } else {
        Intent::SendWithFiles(text, crate::dock::capture_files(s))
    });
    true
}

pub(super) fn remember_focus(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    if view.pane == Pane::Closed {
        view.return_focus = tx.focused().map(str::to_owned);
    }
}
pub(super) fn close(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    view.pane = Pane::Closed;
    view.files = None;
    view.confirm = None;
    view.delete_confirm = None;
    view.side_menu = None;
    crate::dock::paste::reconcile_for(s, crate::dock::paste::Target::Side);
    if !s.show_approval && !s.read_only {
        let view = &mut s.live.side.current;
        let focus = view
            .return_focus
            .take()
            .filter(|key| !key.starts_with("side-"));
        tx.focus(focus.unwrap_or_else(|| "editor".into()), false);
    }
}
pub(crate) fn toggle_overview(s: &mut State, tx: &mut Tx) {
    if overviewing(s) {
        close(s, tx);
    } else {
        overview(s, tx);
    }
}
pub(super) fn overview(s: &mut State, tx: &mut Tx) {
    if !visible(s) || editing(s) || links::active(s) {
        return;
    }
    remember_focus(s, tx);
    crate::dock::dismiss(s, tx);
    s.ui.collapsed |= s.ui.width <= 850.;
    let view = &mut s.live.side.current;
    view.confirm = None;
    view.delete_confirm = None;
    view.side_menu = None;
    view.files = None;
    view.pane = Pane::Overview;
    crate::dock::paste::reconcile_for(s, crate::dock::paste::Target::Side);
    let view = &s.live.side.current;
    let target = view
        .topics
        .iter()
        .find(|topic| Some(topic.id.as_str()) != view.selected())
        .or_else(|| view.topics.first())
        .map_or_else(
            || {
                if s.read_only {
                    "side-overview-main".into()
                } else {
                    "side-overview-new".into()
                }
            },
            |topic| format!("side-overview-{}", topic.id),
        );
    let ring = crate::shell::keep_ring(tx);
    tx.focus(target, ring);
}
pub(crate) fn toggle_detail(s: &mut State, tx: &mut Tx) {
    if editing(s) || links::active(s) {
        return;
    }
    if showing(s) {
        close(s, tx);
        return;
    }
    let view = &s.live.side.current;
    if let Some(id) = view
        .selected()
        .or_else(|| view.topics.first().map(|t| t.id.as_str()))
        .map(str::to_owned)
    {
        show(s, tx, &id, !s.read_only);
    } else if s.read_only {
        overview(s, tx);
    } else {
        show(s, tx, NEW, true);
    }
}
pub(super) fn show(s: &mut State, tx: &mut Tx, id: &str, focus: bool) {
    if !visible(s) || editing(s) || links::active(s) {
        return;
    }
    remember_focus(s, tx);
    if focus || compact(s) {
        crate::dock::dismiss(s, tx);
    }
    s.ui.collapsed |= s.ui.width <= 850.;
    let view = &mut s.live.side.current;
    if !view.tabs.iter().any(|tab| tab == id) {
        view.tabs.push(id.into());
    }
    view.selected = Some(id.into());
    view.pane = Pane::Detail;
    view.confirm = None;
    view.delete_confirm = None;
    view.side_menu = None;
    view.files = None;
    view.feedback = None;
    let draft = view.drafts.entry(id.into()).or_default();
    let scroller = reader_key(id);
    if let Some(offset) = draft.offset {
        tx.scroll_to_instant(scroller, 0., offset);
    }
    crate::dock::paste::reconcile_for(s, crate::dock::paste::Target::Side);
    if focus {
        tx.focus(
            if s.read_only {
                tab_key(id)
            } else {
                editor_key(id)
            },
            false,
        );
    }
    tx.scroll_into_view_in("side-tabs", tab_key(id));
}
pub(super) fn close_tab(s: &mut State, tx: &mut Tx) {
    if editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    if let Some(index) = view
        .tabs
        .iter()
        .position(|id| Some(id.as_str()) == view.selected())
    {
        view.tabs.remove(index);
        if let Some(id) = view
            .tabs
            .get(index.min(view.tabs.len().saturating_sub(1)))
            .cloned()
        {
            show(s, tx, &id, !s.read_only);
            return;
        }
        view.selected = None;
    }
    close(s, tx);
}
pub(super) fn submit(s: &mut State, _: &mut Tx) {
    if !writable(s)
        || editing(s)
        || crate::dock::paste::deciding_for(s, crate::dock::paste::Target::Side)
        || !s.live.side.current.can_ask
    {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(id) = view.selected() else { return };
    let Some(draft) = view.drafts.get(id).filter(|d| d.has_input()) else {
        return;
    };
    s.intent = Some(Intent::Side(Action::Submit(Submission {
        id: id.into(),
        text: crate::dock::paste::outbound(&draft.edit),
        paths: draft.paths.clone(),
        revision: draft.revision,
    })));
    view.feedback = None;
}
pub(super) fn dispatch(s: &mut State, action: Action) {
    if writable(s) && !editing(s) {
        s.live.side.current.feedback = None;
        s.intent = Some(Intent::Side(action));
    }
}
pub(super) fn ask_confirm(s: &mut State, tx: &mut Tx) {
    if !writable(s) || editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    let Some((target, text)) = view
        .selected()
        .and_then(|id| view.topic(id))
        .and_then(|topic| topic.transfer.as_ref().map(|text| (topic.target(), text.clone())))
    else {
        return;
    };
    view.delete_confirm = None;
    view.side_menu = None;
    let ring = crate::shell::keep_ring(tx);
    view.confirm = Some(Confirmation { target, text });
    view.overlay_ring = ring;
    tx.focus("side-confirm-cancel", ring);
}
pub(super) fn ask_delete(s: &mut State, tx: &mut Tx, id: &str) {
    if !writable(s) || editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(target) = view
        .topic(id)
        .filter(|topic| topic.status() != Status::Running)
        .map(Topic::target)
    else {
        return;
    };
    view.confirm = None;
    view.side_menu = None;
    view.files = None;
    let ring = crate::shell::keep_ring(tx);
    view.delete_confirm = Some(target);
    view.overlay_ring = ring;
    tx.focus("side-delete-cancel", ring);
}
pub(super) fn cancel_delete(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    let prev = view.delete_confirm.take();
    let ring = crate::shell::restore_ring(tx, std::mem::take(&mut view.overlay_ring));
    if overviewing(s) {
        let target = prev
            .map(|item| format!("side-overview-{}", item.id))
            .unwrap_or_else(|| "side-overview-main".into());
        tx.focus(target, ring);
    } else {
        tx.focus("side-delete", ring);
    }
}
pub(super) fn confirm_delete(s: &mut State, _tx: &mut Tx) {
    if !writable(s) || editing(s) {
        return;
    }
    let Some(target) = s.live.side.current.delete_confirm.take() else {
        return;
    };
    let eligible = s.live.side.current.topic(&target.id).is_some_and(|topic| {
        topic.turn == target.turn && topic.status() != Status::Running
    });
    if eligible {
        dispatch(s, Action::Delete(target));
    }
}
pub(super) fn toggle_menu(s: &mut State, tx: &mut Tx, menu: SideMenu) {
    if !writable(s) || editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    view.files = None;
    view.confirm = None;
    view.delete_confirm = None;
    if view.side_menu == Some(menu) {
        view.side_menu = None;
        if let Some(id) = &view.selected {
            tx.focus(editor_key(id), false);
        }
    } else {
        let ring = crate::shell::keep_ring(tx);
        view.side_menu = Some(menu);
        view.overlay_ring = ring;
        tx.focus(
            match menu {
                SideMenu::Model => "side-model-follow",
                SideMenu::Permission => "side-permission-readonly",
            },
            ring,
        );
    }
}
pub(super) fn cancel_confirm(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    view.confirm = None;
    let ring = crate::shell::restore_ring(tx, std::mem::take(&mut view.overlay_ring));
    tx.focus("side-inject", ring);
}
pub(super) fn inject(s: &mut State, tx: &mut Tx) {
    if !writable(s) {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(confirmation) = view.confirm.take() else {
        return;
    };
    let ring = crate::shell::restore_ring(tx, std::mem::take(&mut view.overlay_ring));
    let eligible = view.selected() == Some(confirmation.target.id.as_str())
        && view.topic(&confirmation.target.id).is_some_and(|topic| {
            topic.turn == confirmation.target.turn
                && topic.transfer.as_ref() == Some(&confirmation.text)
        });
    if eligible {
        dispatch(s, Action::Inject(confirmation.target));
    }
    tx.focus("side-close", ring);
}

pub(super) fn tab_key(id: &str) -> String {
    format!("side-tab-{id}")
}
pub(super) fn reader_key(id: &str) -> String {
    format!("side-reader-{id}")
}
pub(super) fn editor_key(id: &str) -> String {
    format!("{EDITOR}{id}")
}
pub(super) fn editor_scroll_key(id: &str) -> String {
    format!("side-edit-scroll-{id}")
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if !visible(s) || editing(s) || links::active(s) {
        return false;
    }
    if paste_visible(s) && crate::dock::paste::key_for(s, event, tx, crate::dock::paste::Target::Side)
    {
        return true;
    }
    if event.key == Key::Escape && event.mods == Mods::NONE {
        if s.live.side.current.delete_confirm.is_some() {
            cancel_delete(s, tx);
            return true;
        }
        if s.live.side.current.confirm.is_some() {
            cancel_confirm(s, tx);
            return true;
        }
        if let Some(menu) = s.live.side.current.side_menu.take() {
            let ring = crate::shell::restore_ring(tx, std::mem::take(&mut s.live.side.current.overlay_ring));
            tx.focus(
                match menu {
                    SideMenu::Model => "side-model",
                    SideMenu::Permission => "side-permission",
                },
                ring,
            );
            return true;
        }
        if s.live.side.current.files.take().is_some() {
            let ring = crate::shell::restore_ring(tx, std::mem::take(&mut s.live.side.current.overlay_ring));
            tx.focus("side-files", ring);
            return true;
        }
        if overviewing(s) || showing(s) && tx.focused().is_some_and(|key| key.starts_with("side-"))
        {
            close(s, tx);
            return true;
        }
    }
    let Some(focus) = tx.focused() else {
        return false;
    };
    let current = &s.live.side.current;
    if overviewing(s)
        && focus.starts_with("side-overview-")
        && event.mods == Mods::NONE
        && matches!(event.key, Key::Up | Key::Down | Key::Home | Key::End)
    {
        let mut rows = vec!["side-overview-main".to_owned()];
        if current.selected.is_some() {
            rows.push("side-overview-return".into());
        }
        if !s.read_only {
            rows.push("side-overview-new".into());
        }
        rows.extend(
            current
                .topics
                .iter()
                .map(|topic| format!("side-overview-{}", topic.id)),
        );
        let position = rows.iter().position(|row| row == focus);
        let i = match event.key {
            Key::Home => 0,
            Key::End => rows.len() - 1,
            Key::Down => position.map_or(0, |i| (i + 1) % rows.len()),
            _ => position.map_or(rows.len() - 1, |i| (i + rows.len() - 1) % rows.len()),
        };
        let key = rows.swap_remove(i);
        tx.scroll_into_view_in("side-overview-records", key.clone());
        tx.focus(key, true);
        return true;
    }
    if !showing(s)
        || !focus.starts_with("side-")
        || current.confirm.is_some()
        || current.delete_confirm.is_some()
    {
        return false;
    }
    if focus.starts_with("side-tab-")
        && event.mods == Mods::NONE
        && let Some(index) = current
            .tabs
            .iter()
            .position(|id| Some(id.as_str()) == current.selected())
    {
        let i = match event.key {
            Key::Left => (index + current.tabs.len() - 1) % current.tabs.len(),
            Key::Right => (index + 1) % current.tabs.len(),
            Key::Home => 0,
            Key::End => current.tabs.len() - 1,
            _ => index,
        };
        if matches!(event.key, Key::Left | Key::Right | Key::Home | Key::End) {
            let id = current.tabs[i].clone();
            show(s, tx, &id, false);
            tx.focus(tab_key(&id), true);
            return true;
        }
    }
    if event.mods.logo || event.mods.shift || tx.key_repeat() {
        return false;
    }
    let ch = match &event.key {
        Key::Command(ch) => ch.to_ascii_lowercase(),
        Key::Text(text) if text.len() == 1 => text.chars().next().unwrap().to_ascii_lowercase(),
        _ => return false,
    };
    if ch == 'i' && (event.mods.alt ^ event.mods.ctrl) {
        ask_confirm(s, tx);
        return true;
    }
    if event.mods != Mods::NONE || focus.starts_with(EDITOR) || focus == "side-file-filter" {
        return false;
    }
    let Some(id) = current.selected() else {
        return false;
    };
    if ch == 'f' && !s.read_only {
        tx.focus(editor_key(id), false);
        return true;
    }
    let Some(topic) = current.topic(id) else {
        return false;
    };
    match ch {
        'b' if topic.can_branch => dispatch(s, Action::Branch(topic.target())),
        'x' if topic.status() == Status::Running => dispatch(s, Action::Stop(topic.target())),
        'c' => {
            let id = id.to_owned();
            let i = topic.turns.len() - 1;
            copy(s, tx, &id, i, true);
        }
        _ => return false,
    }
    true
}
