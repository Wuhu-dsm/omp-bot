use super::*;
use crate::dock::{bound_press, menu_open};

pub(super) fn question_view(s: &State, p: &Palette, question: &Question) -> El {
    let active = available(s);
    let selected = !question.plain;
    let narrow = s.ui.width <= 600.;
    let compact = s.column_width() < 430.;
    let inset = if narrow { 13. } else { 20. };
    let field_inset = if narrow { 8. } else { 14. };
    let name = text_input(&question.name, font(14., 400.).lh(21.))
        .key("paste-name")
        .min_w(0.)
        .grow(1.)
        .single_line()
        .label("密钥名称")
        .placeholder("临时密钥", p.secondary)
        .color(p.ink)
        .caret_color(p.active)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .max_len(64)
        .on_input_paste_handler(InputPasteHandler::new(|_: &mut State, _, _| true))
        .on_edit(|s: &mut State| &mut s.paste.question.as_mut().expect("mounted name field").name)
        .on_input_change(|s: &mut State, _| {
            if let Some(q) = &mut s.paste.question {
                q.error = false;
                q.plain = false;
            }
        });
    let mask = text(&question.masked)
        .font(monospace(12., 400., 18.))
        .color(p.secondary)
        .truncate()
        .min_w(0.)
        .max_w_frac(if compact { 0.56 } else { 0.60 })
        .px(8.)
        .py(3.)
        .radius(6.)
        .fill(p.ink.alpha(0.06));
    let heading = row()
        .w_full()
        .min_h(48.)
        .px(inset)
        .py(10.)
        .gap(12.)
        .center_y()
        .flex_wrap()
        .child(
            text("检测到疑似密钥")
                .font(font(14., 600.).lh(22.))
                .color(p.ink),
        )
        .child(mask)
        .child(
            text(&question.facts)
                .font(font(12., 400.).lh(18.))
                .color(p.secondary),
        );
    let plain = row()
        .key("paste-plain")
        .label("不是密钥，按原文粘贴")
        .min_h(40.)
        .px(field_inset)
        .py(6.)
        .center_y()
        .gap(10.)
        .radius(11.)
        .press_scale(0.97)
        .fill(if selected {
            Color::TRANSPARENT
        } else {
            p.control
        })
        .hover_fill(p.ink.alpha(0.06))
        .child(rune::icon(&EYE, 14.).color(p.ink))
        .child(
            row()
                .grow(1.)
                .min_w(0.)
                .center_y()
                .flex_wrap()
                .gap(10.)
                .child(caption("不是密钥", 14., 500., p.ink))
                .child(caption(
                    "按原文粘贴，模型可以读取",
                    if narrow { 12. } else { 13. },
                    400.,
                    p.secondary,
                )),
        );
    let detail = if question.error {
        "名称不可用，请换名或留空"
    } else if question.name.text.trim().is_empty() {
        "仅本会话 · 输入名称保存"
    } else {
        "保存为命名密钥"
    };
    let cta = if question.plain {
        "粘贴原文"
    } else if question.name.text.trim().is_empty() {
        "保护"
    } else {
        "保存"
    };
    frame(s, s.column_width(), Align::End)
        .role("dialog")
        .label("检测到疑似密钥")
        .on_key_preview(|s: &mut State, event, tx| {
            if s.paste
                .question
                .as_ref()
                .is_some_and(|q| q.name.is_composing())
            {
                return false;
            }
            if key(s, event, tx) {
                return true;
            }
            if event.mods != Mods::NONE {
                return false;
            }
            match event.key {
                Key::Enter => {
                    if !tx.key_repeat() {
                        let plain = s.paste.question.as_ref().is_some_and(|q| q.plain);
                        answer(s, plain);
                    }
                    true
                }
                Key::Up | Key::Down => {
                    if let Some(q) = &mut s.paste.question {
                        q.plain = event.key == Key::Down;
                    }
                    true
                }
                _ => false,
            }
        })
        .child(heading)
        .child(el().h(1.).w_full().fill(p.line))
        .child(
            col()
                .px(6.)
                .pt(6.)
                .pb(10.)
                .child(
                    files::chip_surface(
                        row().min_h(39.).px(field_inset).py(4.).gap(10.).center_y(),
                        s,
                        false,
                        12.,
                    )
                    .focus_within_ring(1., -1., p.active.alpha(0.50))
                    .child(glyph("lock-keyhole", 16., p.active))
                    .child(name)
                    .child(
                        text(detail)
                            .font(font(if narrow { 12. } else { 13. }, 400.).lh(18.))
                            .color(if question.error {
                                files::error_color(s.ui.dark)
                            } else {
                                p.secondary
                            })
                            .max_w_frac(0.65)
                            .wrap_anywhere(),
                    ),
                )
                .child(bound_press(
                    actionable(s, plain, active).focus_ring(2., -2., p.active),
                    &question.id,
                    |s, _, id| {
                        if s.paste.question.as_ref().is_some_and(|q| q.id == id) {
                            answer(s, true);
                        }
                    },
                )),
        )
        .child(el().h(1.).w_full().fill(p.line))
        .child(
            row()
                .min_h(49.)
                .pl(inset)
                .pr(11.)
                .py(9.)
                .center_y()
                .gap(6.)
                .child(
                    text("Esc")
                        .font(monospace(11., 600., 15.))
                        .color(p.secondary)
                        .px(5.)
                        .py(2.)
                        .radius(4.)
                        .fill(p.ink.alpha(0.06)),
                )
                .child(
                    caption("按原文粘贴", 12., 400., p.secondary)
                        .grow(1.)
                        .min_w(0.),
                )
                .child(bound_press(
                    button(s, p, "paste-confirm", cta, true, active),
                    &question.id,
                    |s, _, id| {
                        if let Some(q) = &s.paste.question
                            && q.id == id
                        {
                            let plain = q.plain;
                            answer(s, plain);
                        }
                    },
                )),
        )
}

pub(super) fn inspector(s: &State, p: &Palette, view: &Inspector, chip: &Chip) -> El {
    let active = available(s);
    let room = (s.ui.height * 0.44)
        .clamp(83., 420.)
        .min((s.ui.height - 116.).max(0.));
    let body = if view.editing {
        text_input(&view.body, monospace(13., 400., 21.45))
            .key("paste-edit")
            .label("编辑粘贴文本")
            .color(p.ink)
            .px(16.)
            .py(11.)
            .w_full()
            .h(room)
            .fill(p.ink.alpha(0.06))
            .focus_ring(2., -2., p.active)
            .wrap_anywhere()
            .on_edit(|s: &mut State| {
                &mut s
                    .paste
                    .inspector
                    .as_mut()
                    .expect("mounted paste editor")
                    .body
            })
    } else {
        let preview = view.body.text.as_str();
        col()
            .key("paste-preview")
            .w_full()
            .h(room)
            .scroll(rune::ScrollSpec::default())
            .px(16.)
            .py(11.)
            .child(
                text(preview)
                    .font(monospace(13., 400., 21.45))
                    .color(p.ink)
                    .wrap_anywhere()
                    .selectable(true),
            )
    };
    let edit = icon_button(
        s,
        p,
        "paste-inspector-edit",
        "编辑原文",
        "pencil",
        active && view.editable && !view.editing,
    );
    let close = icon_button(s, p, "paste-inspector-close", "关闭预览", "close", true);
    let remove = button(s, p, "paste-remove", "移除", false, active);
    let expand = button(
        s,
        p,
        "paste-expand",
        "展开到正文",
        false,
        active && !view.editing,
    );
    let mode = button(
        s,
        p,
        "paste-mode",
        chip.mode.label(),
        false,
        active && view.editable && !view.editing,
    );
    let save = button(s, p, "paste-save", "保存", true, active);
    let token = &view.token;
    let mut tools = row()
        .min_h(44.)
        .gap(6.)
        .px(9.)
        .py(6.)
        .flex_wrap()
        .center_y()
        .child(bound_press(remove, token, |s, tx, token| {
            if available(s)
                && let Some(range) = range(s, token)
            {
                s.draft.set_selection(range.start, range.end);
                s.draft.insert("");
                s.paste.inspector = None;
                tx.focus("editor", false);
            }
        }))
        .child(el().grow(1.));
    if view.editing {
        tools = tools.child(bound_press(save, token, |s, _, token| {
            save_edit(s, token, false)
        }));
    } else {
        tools = tools
            .child(bound_press(mode, token, |s, _, token| {
                save_edit(s, token, true)
            }))
            .child(bound_press(expand, token, |s, _, token| {
                if available(s) && range(s, token).is_some() {
                    s.intent = Some(Intent::Paste(Action::Expand(token.into())));
                }
            }));
    }
    frame(s, 550., Align::Start)
        .role("dialog")
        .label("粘贴文本预览")
        .on_key_preview(|s: &mut State, event, tx| {
            if s.paste
                .inspector
                .as_ref()
                .is_some_and(|view| view.body.is_composing())
            {
                return false;
            }
            key(s, event, tx)
        })
        .child(
            row()
                .h(40.)
                .center_y()
                .pl(15.)
                .pr(10.)
                .gap(8.)
                .child(glyph("file-text", 15., p.cyan))
                .child(
                    caption(format!("#{} {}", chip.number, chip.label), 14., 600., p.ink)
                        .truncate()
                        .grow(1.)
                        .min_w(0.),
                )
                .children(
                    (s.ui.width >= 395.).then(|| caption(chip.facts(), 12., 400., p.secondary)),
                )
                .child(bound_press(edit, token, |s, tx, token| {
                    if available(s)
                        && let Some(view) = &mut s.paste.inspector
                        && view.token == token
                        && view.editable
                    {
                        view.editing = true;
                        tx.focus("paste-edit", false);
                    }
                }))
                .child(bound_press(close, token, |s, tx, token| {
                    if s.paste
                        .inspector
                        .as_ref()
                        .is_some_and(|view| view.token == token)
                    {
                        s.paste.inspector = None;
                        tx.focus("editor", false);
                    }
                })),
        )
        .child(el().h(1.).w_full().fill(p.line))
        .child(body)
        .child(el().h(1.).w_full().fill(p.line))
        .child(tools)
}


pub(in crate::dock) fn popup(s: &State) -> Option<El> {
    if s.read_only
        || s.show_approval
        || s.ui.modal()
        || s.ui.model_picker.is_some()
        || menu_open(s)
    {
        return None;
    }
    let p = palette(s.ui.dark);
    if let Some(question) = pending_question(s) {
        return Some(question_view(s, &p, question));
    }
    if let Some(view) = &s.paste.inspector
        && range(s, &view.token).is_some()
        && let Some(chip) = s.paste.chips.get(&view.token)
    {
        return Some(
            inspector(s, &p, view, chip).children(
                s.paste
                    .failure
                    .map(|note| caption(note, 12., 400., files::error_color(s.ui.dark)).px(9.)),
            ),
        );
    }
    s.paste.failure.map(|note| {
        frame(s, 348., Align::End).child(
            row()
                .px(14.)
                .py(8.)
                .gap(8.)
                .center_y()
                .child(glyph("warning", 14., files::error_color(s.ui.dark)))
                .child(
                    caption(note, 12., 400., files::error_color(s.ui.dark))
                        .shrink()
                        .wrap_anywhere(),
                ),
        )
    })
}
