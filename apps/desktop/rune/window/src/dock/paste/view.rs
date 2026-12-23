use super::*;
use crate::dock::{bound_press, menu_open};

fn reference_style(mark: &'static rune::Icon, ink: Color, selected: bool) -> PillStyle {
    PillStyle::new()
        .fg(ink)
        .bg(ink.alpha(if selected { 0.11 } else { 0. }))
        .icon(mark)
        .radius(6.)
        .pad_x(3.)
        .margin_x(1.)
}

pub(super) fn reference_styles_for(
    s: &State,
    p: &Palette,
    target: Target,
) -> impl Fn(&str) -> PillStyle + 'static {
    let accent = p.active;
    let view = paste_view(s, target);
    let hover = view.hover.clone();
    let highlighted = (target == Target::Main).then(|| files::highlighted(s)).flatten();
    let picture_warn = (target == Target::Main).then(|| files::picture_warning(s)).flatten();
    let mut secret_refs = Vec::new();
    let mut revoked = Vec::new();
    if let Some(draft) = edit(s, target) {
        for (_, token) in draft.pills() {
            if target == Target::Main && files::is_pill(token) {
                if files::bound_file(s, token).is_none() {
                    revoked.push(token.to_owned());
                }
            } else if view
                .chips
                .get(token)
                .is_some_and(|chip| chip.mode == Mode::Secret)
            {
                secret_refs.push(token.to_owned());
            }
        }
    }
    move |token| {
        let (mark, ink, selected) = if token.starts_with(TOKEN_PREFIX) {
            let mark = if secret_refs.iter().any(|id| id == token) {
                &SECRET_REF
            } else {
                &FILE_REF
            };
            (mark, accent, hover.as_deref() == Some(token))
        } else if target == Target::Main && revoked.iter().any(|id| id == token) {
            return PillStyle::default();
        } else if target == Target::Main
            && let Some((number, image)) = files::reference_face(token)
        {
            let (mark, ink) = if image {
                (&IMAGE_REF, picture_warn.unwrap_or(accent))
            } else {
                (&FILE_REF, accent)
            };
            (mark, ink, highlighted == Some(number))
        } else {
            return PillStyle::default();
        };
        reference_style(mark, ink, selected)
    }
}

pub(super) fn pending_question(s: &State, target: Target) -> Option<&Question> {
    let target_ok = match target {
        Target::Main => !menu_open(s),
        Target::Side => crate::live::side::paste_visible(s),
    };
    paste_view(s, target)
        .question
        .as_ref()
        .filter(|_| target_ok && deciding_for(s, target))
}

pub(crate) fn pending_preview_for(
    s: &State,
    p: &Palette,
    font: TextStyle,
    target: Target,
) -> Option<El> {
    let question = pending_question(s, target)?;
    let draft = edit(s, target)?;
    let (start, end) = draft.range();
    // 仅投影未被选中的文字。待确认片段是行内控件，不能进入文稿或复制文本。
    let mut shown = String::with_capacity(draft.text.len() - (end - start));
    shown.push_str(&draft.text[..start]);
    shown.push_str(&draft.text[end..]);

    let styles = reference_styles_for(s, p, target);
    let pills = draft.pills().filter_map(|(range, token)| {
        let visible = if range.end <= start {
            range
        } else if range.start >= end {
            start + (range.start - end)..start + (range.end - end)
        } else {
            return None;
        };
        Some((visible, styles(token)))
    });
    // R8 的锁和字距固定，不能用随正文字号缩放的胶囊图标。
    let width = 2. * (1. + 3.) + 15. + 4. + 13. * PENDING_LABEL.chars().count() as f32;
    let mark = row()
        .key(key_name(target, "paste-pending", "side-paste-pending"))
        .label(PENDING_LABEL)
        .center_y()
        .gap(4.)
        .px(3.)
        .h(20.)
        .radius(6.)
        .hover_fill(p.active.alpha(0.11))
        .child(rune::icon(&SECRET_REF, 15.).color(p.active))
        .child(caption(PENDING_LABEL, 13., 500., p.active));
    let mark = bound_press(
        actionable(s, mark, true)
            .press_on_return()
            .focus_ring(2., -2., p.active),
        &question.id,
        move |s, tx, id| {
            if pending_question(s, target).is_some_and(|question| question.id == id) {
                tx.focus(key_name(target, "paste-name", "side-paste-name"), false);
            }
        },
    );
    Some(
        text(shown)
            .key(key_name(
                target,
                "paste-draft-preview",
                "side-paste-draft-preview",
            ))
            .font(font)
            .color(p.ink)
            .pills(pills)
            .inline(
                start,
                InlineBox::new(width, 20.).baseline(17.),
                row().px(1.).child(mark),
            ),
    )
}

pub(in crate::dock) fn pending_preview(s: &State, p: &Palette, font: TextStyle) -> Option<El> {
    pending_preview_for(s, p, font, Target::Main)
}

pub(crate) fn editor_for(input: El, s: &State, p: &Palette, target: Target) -> El {
    if !s.live.is_client() {
        return input;
    }
    input
        .on_input_paste_handler(InputPasteHandler::new(move |s, content, tx| {
            paste_for(s, content, tx, target)
        }))
        .on_pill_press(move |s: &mut State, token, _, tx| {
            if !token.starts_with(TOKEN_PREFIX) {
                return false;
            }
            open_for(s, token, tx, target);
            true
        })
        .pill_style(reference_styles_for(s, p, target))
        .on_hover_offset(move |s: &mut State, offset, _| {
            let id = offset.and_then(|at| {
                edit(s, target)?
                    .pills()
                    .find_map(|(range, id)| range.contains(&at).then_some(id))
            });
            let attachment = (target == Target::Main)
                .then(|| id.and_then(files::number_of))
                .flatten();
            let paste = id.filter(|id| id.starts_with(TOKEN_PREFIX)).map(str::to_owned);
            let view = paste_view_mut(s, target);
            if view.hover != paste {
                view.hover = paste;
            }
            if target == Target::Main {
                files::highlight_pill(s, attachment);
            }
        })
}

pub(in crate::dock) fn editor(input: El, s: &State, p: &Palette) -> El {
    editor_for(input, s, p, Target::Main)
}

pub(crate) fn has_strip_for(s: &State, target: Target) -> bool {
    let Some(draft) = edit(s, target) else {
        return false;
    };
    let chips = &paste_view(s, target).chips;
    draft
        .pills()
        .any(|(_, token)| chips.get(token).is_some_and(|c| c.mode != Mode::Secret))
}

pub(crate) fn strip_for(s: &State, target: Target) -> (El, bool) {
    let strip_key = key_name(target, "paste-strip", "side-paste-strip");
    let Some(draft) = edit(s, target) else {
        return (el().key(strip_key).h(0.), false);
    };
    let p = palette(s.ui.dark);
    let view = paste_view(s, target);
    let mut strip = row();
    let mut found = false;
    for (_, token) in draft.pills() {
        let Some(chip) = view.chips.get(token).filter(|c| c.mode != Mode::Secret) else {
            continue;
        };
        found = true;
        let highlighted = view.hover.as_deref() == Some(token);
        let preview = if chip.mode == Mode::Local {
            files::file_face(&chip.label, p)
        } else {
            let preview = el().size(36., 36.).radius(7.).fill(p.hover).inert();
            if let Some(inspected) = view.inspector.as_ref().filter(|v| v.token == token) {
                let mut excerpt = String::new();
                for (i, line) in inspected.body.text.lines().take(4).enumerate() {
                    if i != 0 {
                        excerpt.push('\n');
                    }
                    excerpt.extend(line.chars().take(10));
                }
                preview.clip_rounded(7.).child(
                    text(excerpt)
                        .font(monospace(6., 400., 7.))
                        .color(p.secondary)
                        .px(3.)
                        .py(4.),
                )
            } else {
                preview.center().child(glyph("file-text", 16., p.secondary))
            }
        };
        let title = if chip.mode == Mode::Capsule {
            row()
                .center_y()
                .gap(5.)
                .child(glyph("file-text", 12., p.active))
                .child(
                    text(format!("#{}", chip.number))
                        .font(font(11., 600.).lh(16.))
                        .color(p.secondary),
                )
        } else {
            text(chip.label.trim_start_matches("local://"))
                .font(font(13., 500.).lh(16.))
                .color(p.ink)
                .truncate()
        };
        let detail = if chip.mode == Mode::Capsule {
            format!("+{} 行", chip.lines)
        } else {
            chip.facts()
        };
        let tray_key = key_name(target, "paste-tray", "side-paste-tray");
        let item = files::tile(s, row(), highlighted)
            .key(format!("{tray_key}-{token}"))
            .label(format!("查看 #{} {}", chip.number, chip.label))
            .help(format!("#{} · {} · {detail}", chip.number, chip.label))
            .center_y()
            .gap(8.)
            .pl(4.)
            .pr(10.)
            .press_scale(0.97)
            .child(preview)
            .child(
                col().shrink().child(title).child(
                    text(detail)
                        .font(font(11., 400.).lh(16.))
                        .color(p.secondary)
                        .truncate(),
                ),
            );
        let hover_id = token.to_owned();
        let item = item.on_hover_change(move |s: &mut State, inside, tx| {
            let view = paste_view_mut(s, target);
            if inside {
                view.hover = Some(hover_id.clone());
            } else if view.hover.as_deref() == Some(hover_id.as_str()) {
                view.hover = None;
            } else {
                tx.live_only();
            }
        });
        strip = strip.child(bound_press(
            actionable(
                s,
                item,
                available_for(s, target) && !deciding_for(s, target),
            ),
            token,
            move |s, tx, token| open_for(s, token, tx, target),
        ));
    }
    if found {
        (files::tray(s, strip_key, strip), true)
    } else {
        (el().key(strip_key).h(0.), false)
    }
}

pub(in crate::dock) fn strip(s: &State) -> El {
    strip_for(s, Target::Main).0
}

pub(super) fn frame_for(s: &State, width: f32, align: Align, target: Target) -> El {
    let limit = match target {
        Target::Main => (s.ui.width - 16.).max(0.),
        Target::Side => crate::live::side::composer_width(s).max(0.),
    };
    let width = width.min(limit);
    glass(
        col()
            .key(key_name(target, "paste-popup", "side-paste-popup"))
            .w(width)
            .padding(1.),
        s.ui.frost(),
        width,
        17.,
        Glass::Popover,
    )
    .anchored(anchor_key(target), Side::Top, align, 8.)
    .anchored_margin(8.)
    .raise()
}

pub(super) fn monospace(size: f32, weight: f32, height: f32) -> rune::TextStyle {
    rune::TextStyle::new(size, weight)
        .family(rune::Family::Named(MONO))
        .lh(height)
}

pub(super) fn button(
    s: &State,
    p: &Palette,
    key: &'static str,
    label: &'static str,
    strong: bool,
    enabled: bool,
) -> El {
    let is_remove = matches!(key, "paste-remove" | "side-paste-remove");
    let is_mode = matches!(key, "paste-mode" | "side-paste-mode");
    let is_confirm = matches!(key, "paste-confirm" | "side-paste-confirm");
    let ink = if strong { p.stock } else { p.ink };
    let fill = if strong {
        p.active
    } else if is_remove {
        Color::TRANSPARENT
    } else {
        p.ink.alpha(0.06)
    };
    let button = row()
        .key(key)
        .label(label)
        .h(if strong { 31. } else { 32. })
        .px(if strong {
            14.
        } else if s.ui.width <= 600. {
            7.
        } else {
            11.
        })
        .center()
        .radius(if strong || is_mode { 7. } else { 10. })
        .fill(fill)
        .hover_fill(if strong {
            mix(p.popover, p.ink, 0.86)
        } else {
            p.ink.alpha(0.10)
        })
        .layer_opacity(if enabled { 1. } else { 0.5 })
        .press_scale(0.97)
        .child(caption(
            label,
            if is_mode { 12. } else { 13. },
            if strong { 550. } else { 400. },
            ink,
        ))
        .children(is_mode.then(|| glyph("chevron-down", 12., p.secondary)));
    let button = if is_confirm {
        button.min_w(82.)
    } else {
        button
    };
    actionable(s, button, enabled).focus_ring(2., -2., p.active)
}

pub(super) fn icon_button(
    s: &State,
    p: &Palette,
    key: &'static str,
    label: &'static str,
    mark: &str,
    enabled: bool,
) -> El {
    actionable(
        s,
        el().key(key)
            .label(label)
            .size(28., 28.)
            .radius(7.)
            .center()
            .hover_fill(p.hover)
            .layer_opacity(if enabled { 1. } else { 0.5 })
            .press_scale(0.97)
            .child(glyph(mark, 15., p.ink)),
        enabled,
    )
    .focus_ring(2., -2., p.active)
}
