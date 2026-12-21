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

pub(super) fn reference_styles(s: &State, p: &Palette) -> impl Fn(&str) -> PillStyle + 'static {
    let accent = p.active;
    let hover = s.paste.hover.clone();
    let highlighted = files::highlighted(s);
    let picture_warn = files::picture_warning(s);
    let mut secret_refs = Vec::new();
    let mut revoked = Vec::new();
    for (_, token) in s.draft.pills() {
        if files::is_pill(token) {
            if files::bound_file(s, token).is_none() {
                revoked.push(token.to_owned());
            }
        } else if s
            .paste
            .chips
            .get(token)
            .is_some_and(|chip| chip.mode == Mode::Secret)
        {
            secret_refs.push(token.to_owned());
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
        } else if revoked.iter().any(|id| id == token) {
            return PillStyle::default();
        } else if let Some((number, image)) = files::reference_face(token) {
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

pub(super) fn pending_question(s: &State) -> Option<&Question> {
    s.paste
        .question
        .as_ref()
        .filter(|_| deciding(s) && !menu_open(s))
}

pub(in crate::dock) fn pending_preview(s: &State, p: &Palette, font: TextStyle) -> Option<El> {
    let question = pending_question(s)?;
    let (start, end) = s.draft.range();
    // 仅投影未被选中的文字。待确认片段是行内控件，不能进入文稿或复制文本。
    let mut shown = String::with_capacity(s.draft.text.len() - (end - start));
    shown.push_str(&s.draft.text[..start]);
    shown.push_str(&s.draft.text[end..]);

    let styles = reference_styles(s, p);
    let pills = s.draft.pills().filter_map(|(range, token)| {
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
        .key("paste-pending")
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
        |s, tx, id| {
            if pending_question(s).is_some_and(|question| question.id == id) {
                tx.focus("paste-name", false);
            }
        },
    );
    Some(
        text(shown)
            .key("paste-draft-preview")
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

pub(in crate::dock) fn editor(input: El, s: &State, p: &Palette) -> El {
    if !s.live.is_client() {
        return input;
    }
    input
        .on_input_paste_handler(InputPasteHandler::new(paste))
        .on_pill_press(|s: &mut State, token, _, tx| {
            if !token.starts_with(TOKEN_PREFIX) {
                return false;
            }
            open(s, token, tx);
            true
        })
        .pill_style(reference_styles(s, p))
        .on_hover_offset(|s: &mut State, offset, _| {
            let id = offset.and_then(|at| {
                s.draft
                    .pills()
                    .find_map(|(range, id)| range.contains(&at).then_some(id))
            });
            let attachment = id.and_then(files::number_of);
            let paste = id.filter(|id| id.starts_with(TOKEN_PREFIX));
            if s.paste.hover.as_deref() != paste {
                s.paste.hover = paste.map(str::to_owned);
            }
            files::highlight_pill(s, attachment);
        })
}

pub(in crate::dock) fn strip(s: &State) -> El {
    let p = palette(s.ui.dark);
    let mut strip = row();
    let mut found = false;
    for (_, token) in s.draft.pills() {
        let Some(chip) = s.paste.chips.get(token).filter(|c| c.mode != Mode::Secret) else {
            continue;
        };
        found = true;
        let highlighted = s.paste.hover.as_deref() == Some(token);
        let preview = if chip.mode == Mode::Local {
            files::file_face(&chip.label, p)
        } else {
            let preview = el().size(36., 36.).radius(7.).fill(p.hover).inert();
            if let Some(view) = s
                .paste
                .inspector
                .as_ref()
                .filter(|view| view.token == token)
            {
                let mut excerpt = String::new();
                for (i, line) in view.body.text.lines().take(4).enumerate() {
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
        let item = files::tile(s, row(), highlighted)
            .key(format!("paste-tray-{token}"))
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
            if inside {
                s.paste.hover = Some(hover_id.clone());
            } else if s.paste.hover.as_deref() == Some(hover_id.as_str()) {
                s.paste.hover = None;
            } else {
                tx.live_only();
            }
        });
        strip = strip.child(bound_press(
            actionable(s, item, available(s) && !deciding(s)),
            token,
            |s, tx, token| open(s, token, tx),
        ));
    }
    if found {
        files::tray(s, "paste-strip", strip)
    } else {
        el().key("paste-strip").h(0.)
    }
}

pub(super) fn frame(s: &State, width: f32, align: Align) -> El {
    let width = width.min((s.ui.width - 16.).max(0.));
    glass(
        col().key("paste-popup").w(width).padding(1.),
        s.ui.frost(),
        width,
        17.,
        Glass::Popover,
    )
    .anchored("composer", Side::Top, align, 8.)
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
    let ink = if strong { p.stock } else { p.ink };
    let fill = if strong {
        p.active
    } else if key == "paste-remove" {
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
        .radius(if strong || key == "paste-mode" {
            7.
        } else {
            10.
        })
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
            if key == "paste-mode" { 12. } else { 13. },
            if strong { 550. } else { 400. },
            ink,
        ))
        .children((key == "paste-mode").then(|| glyph("chevron-down", 12., p.secondary)));
    let button = if key == "paste-confirm" {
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
