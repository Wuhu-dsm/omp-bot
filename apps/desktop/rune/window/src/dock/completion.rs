//! 文件和指令共用 dev 输入器键位。指令须由已挂载的 TSP 候选插入，不在本地执行。
use super::{actionable, attach, caption};
use crate::{
    Intent, State, controls,
    skin::{glyph, palette},
};
use rune::{Align, Color, El, Key, KeyEvent, ScrollSpec, Side, Tx, col, el, row};

pub(super) fn reset(s: &mut State, _: &mut Tx) {
    s.controls.highlighted = 0;
    s.controls.completion_hidden = false;
}

enum Matches<'a> {
    Commands(&'a str, &'a [crate::shell::Suggestion]),
    Files(usize, Vec<&'a String>),
}

impl Matches<'_> {
    fn len(&self) -> usize {
        match self {
            Self::Commands(_, rows) => rows.len(),
            Self::Files(_, rows) => rows.len(),
        }
    }
    fn id(&self, index: usize) -> Option<&str> {
        match self {
            Self::Commands(_, rows) => rows.get(index).map(|item| item.id.as_str()),
            Self::Files(_, rows) => rows.get(index).map(|s| s.as_str()),
        }
    }
    fn selected(&self, s: &State) -> usize {
        s.controls.highlighted.min(self.len().saturating_sub(1))
    }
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
    {
        return None;
    }
    let (a, b) = s.draft.range();
    if a != b {
        return None;
    }
    let value = &s.draft.text;
    if value.trim_start().starts_with('/') {
        if b != value.len()
            || value != &s.ui.editor_text
            || value.encode_utf16().count() != s.ui.editor_cursor
            || !s.ui.attachments.is_empty()
            || controls::stopping(s)
        {
            return None;
        }
        return Some(Matches::Commands(
            s.ui.completion.as_deref()?,
            &s.ui.suggestions,
        ));
    }
    if controls::stopping(s) {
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

fn accept(s: &mut State, tx: &mut Tx, index: usize, expect: Option<&str>) {
    let Some(list) = candidates(s) else { return };
    let Some(id) = list.id(index) else { return };
    if expect.is_some_and(|value| value != id) {
        return;
    }
    let id = id.to_owned();
    match list {
        Matches::Commands(node, _) => {
            s.intent = Some(Intent::Complete(node.to_owned(), id));
            s.controls.completion_hidden = true;
            // 入口已核对焦点与菜单。回执到达时不抢用户刚切到的控件。
            tx.focus("editor", false);
        }
        Matches::Files(start, _) => {
            let caret = s.draft.range().0;
            if attach(s, &id, tx) {
                s.draft.set_selection(start, caret);
                s.draft.insert("");
                reset(s, tx);
            }
        }
    }
}

pub(crate) fn completion_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let mods = ev.mods;
    if mods.ctrl || mods.cmd || mods.logo || mods.alt || mods.shift {
        return false;
    }
    if !matches!(
        ev.key,
        Key::Escape | Key::Down | Key::Up | Key::Tab | Key::Enter
    ) {
        return false;
    }
    let Some(list) = candidates(s) else {
        return false;
    };
    let count = list.len();
    let current = list.selected(s);
    match ev.key {
        Key::Escape => s.controls.completion_hidden = true,
        Key::Down | Key::Up if count > 0 => {
            let index = if ev.key == Key::Down {
                (current + 1) % count
            } else {
                (current + count - 1) % count
            };
            s.controls.highlighted = index;
            tx.scroll_into_view_in("completion-list", format!("completion-{index}"));
        }
        Key::Tab | Key::Enter if count > 0 => {
            if !tx.key_repeat() {
                accept(s, tx, current, None);
            }
        }
        _ => return false,
    }
    true
}

pub(super) fn popup(s: &State) -> Option<El> {
    let matches = candidates(s)?;
    let p = palette(s.ui.dark);
    let files = matches!(matches, Matches::Files(..));
    let count = matches.len();
    let width = s.column_width().min(if files { 592. } else { 840. });
    let mut card = col()
        .key("completions")
        .w(width)
        .radius(if files { 12. } else { 16. })
        .border(1., p.border)
        .fill(p.popover)
        .shadow(8., 24., Color::BLACK.alpha(0.22))
        .anchored(
            "composer",
            Side::Top,
            Align::Start,
            if files { 8. } else { 6. },
        )
        .anchored_margin(8.)
        .raise();
    if files {
        let status = if count > 0 {
            format!("{count} 项")
        } else {
            "没有匹配的项目文件".into()
        };
        card = card
            .child(
                row()
                    .w_full()
                    .center_y()
                    .gap(7.)
                    .px(11.)
                    .py(8.)
                    .child(glyph("file-text", 15., p.violet))
                    .child(caption("项目文件补全", 13., 600., p.ink))
                    .child(el().grow(1.))
                    .child(
                        caption(status, 12., 400., p.secondary)
                            .min_w(0.)
                            .truncate()
                            .shrink(),
                    ),
            )
            .child(el().w_full().h(1.).fill(p.line));
    }
    let height = (s.ui.height * 0.44).min(if files { 352. } else { 296. });
    let mut list = col()
        .key("completion-list")
        .w_full()
        .max_h((height - if files { 76. } else { 2. }).max(36.))
        .scroll(ScrollSpec::default())
        .px(if files { 4. } else { 0. })
        .py(if files { 4. } else { 6. });
    if count == 0 && !files {
        list = list.child(
            caption("没有匹配的指令", 13., 400., p.secondary)
                .py(12.)
                .px(16.),
        );
    }
    for i in 0..count {
        let selected = i == matches.selected(s);
        let mut item = row().key(format!("completion-{i}")).w_full().center_y();
        item = match &matches {
            Matches::Files(_, paths) => item
                .px(10.)
                .py(6.)
                .min_h(36.)
                .radius(9.)
                .gap(9.)
                .child(glyph("file-text", 14., p.secondary))
                .child(
                    caption(paths[i].as_str(), 13., 400., p.ink)
                        .min_w(0.)
                        .shrink()
                        .wrap_anywhere(),
                ),
            Matches::Commands(_, rows) => {
                let entry = &rows[i];
                item.px(16.)
                    .py(7.)
                    .min_h(35.)
                    .gap(10.)
                    .child(glyph("square-terminal", 16., p.ink.alpha(0.78)))
                    .child(caption(
                        entry.label.trim_start_matches('/'),
                        13.5,
                        500.,
                        p.ink,
                    ))
                    .child(
                        caption(&entry.detail, 13., 400., p.secondary)
                            .min_w(0.)
                            .truncate()
                            .shrink(),
                    )
            }
        };
        let id = matches.id(i)?;
        let item = if selected {
            item.fill(p.picked)
        } else {
            item.hover_fill(p.hover)
        };
        let button = actionable(s, item, true)
            .focusable(false)
            .preserve_focus_on_press(true);
        list = list.child(super::bound_press(button, id, move |s, tx, id| {
            accept(s, tx, i, Some(id))
        }));
    }
    if count > 0 || !files {
        card = card.child(list);
    }
    if files {
        card = card.child(el().w_full().h(1.).fill(p.line)).child(
            caption(
                "↑ ↓  选择    Tab  补全    Enter  补全    Esc  关闭",
                12.,
                400.,
                p.secondary,
            )
            .px(11.)
            .py(8.)
            .wrap(),
        );
    }
    Some(card)
}
