use super::*;
use crate::dock::{bound_press, menu_open};

pub(super) fn question_view(s: &State, p: &Palette, question: &Question, target: Target) -> El {
    let active = available_for(s, target);
    let selected = !question.plain;
    let width = popup_width(s, target);
    let narrow = s.ui.width <= 600.;
    let compact = width < 430.;
    let inset = if narrow { 13. } else { 20. };
    let field_inset = if narrow { 8. } else { 14. };
    let name = text_input(&question.name, font(14., 400.).lh(21.))
        .key(key_name(target, "paste-name", "side-paste-name"))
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
        .on_edit(move |s: &mut State| {
            &mut paste_view_mut(s, target)
                .question
                .as_mut()
                .expect("mounted name field")
                .name
        })
        .on_input_change(move |s: &mut State, _| {
            if let Some(q) = &mut paste_view_mut(s, target).question {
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
        .key(key_name(target, "paste-plain", "side-paste-plain"))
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
    frame_for(s, width, Align::End, target)
        .role("dialog")
        .label("检测到疑似密钥")
        .on_key_preview(move |s: &mut State, event, tx| {
            if paste_view(s, target)
                .question
                .as_ref()
                .is_some_and(|q| q.name.is_composing())
            {
                return false;
            }
            if key_for(s, event, tx, target) {
                return true;
            }
            if event.mods != Mods::NONE {
                return false;
            }
            match event.key {
                Key::Enter => {
                    if !tx.key_repeat() {
                        let plain = paste_view(s, target).question.as_ref().is_some_and(|q| q.plain);
                        answer_for(s, plain, target);
                    }
                    true
                }
                Key::Up | Key::Down => {
                    if let Some(q) = &mut paste_view_mut(s, target).question {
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
                    move |s, _, id| {
                        if paste_view(s, target).question.as_ref().is_some_and(|q| q.id == id) {
                            answer_for(s, true, target);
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
                    button(
                        s,
                        p,
                        key_name(target, "paste-confirm", "side-paste-confirm"),
                        cta,
                        true,
                        active,
                    ),
                    &question.id,
                    move |s, _, id| {
                        if let Some(q) = &paste_view(s, target).question
                            && q.id == id
                        {
                            let plain = q.plain;
                            answer_for(s, plain, target);
                        }
                    },
                )),
        )
}

pub(super) fn inspector(
    s: &State,
    p: &Palette,
    view: &Inspector,
    chip: &Chip,
    target: Target,
) -> El {
    let active = available_for(s, target);
    let room = (s.ui.height * 0.44)
        .clamp(83., 420.)
        .min((s.ui.height - 116.).max(0.));
    let body = if view.editing {
        text_input(&view.body, monospace(13., 400., 21.45))
            .key(key_name(target, "paste-edit", "side-paste-edit"))
            .label("编辑粘贴文本")
            .color(p.ink)
            .px(16.)
            .py(11.)
            .w_full()
            .h(room)
            .fill(p.ink.alpha(0.06))
            .focus_ring(2., -2., p.active)
            .wrap_anywhere()
            .on_edit(move |s: &mut State| {
                &mut paste_view_mut(s, target)
                    .inspector
                    .as_mut()
                    .expect("mounted paste editor")
                    .body
            })
    } else {
        let preview = view.body.text.as_str();
        col()
            .key(key_name(target, "paste-preview", "side-paste-preview"))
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
    let edit_btn = icon_button(
        s,
        p,
        key_name(target, "paste-inspector-edit", "side-paste-inspector-edit"),
        "编辑原文",
        "pencil",
        active && view.editable && !view.editing,
    );
    let close = icon_button(
        s,
        p,
        key_name(target, "paste-inspector-close", "side-paste-inspector-close"),
        "关闭预览",
        "close",
        true,
    );
    let remove = button(
        s,
        p,
        key_name(target, "paste-remove", "side-paste-remove"),
        "移除",
        false,
        active,
    );
    let expand = button(
        s,
        p,
        key_name(target, "paste-expand", "side-paste-expand"),
        "展开到正文",
        false,
        active && !view.editing,
    );
    let mode = button(
        s,
        p,
        key_name(target, "paste-mode", "side-paste-mode"),
        chip.mode.label(),
        false,
        active && view.editable && !view.editing,
    );
    let save = button(
        s,
        p,
        key_name(target, "paste-save", "side-paste-save"),
        "保存",
        true,
        active,
    );
    let token = &view.token;
    let mut tools = row()
        .min_h(44.)
        .gap(6.)
        .px(9.)
        .py(6.)
        .flex_wrap()
        .center_y()
        .child(bound_press(remove, token, move |s, tx, token| {
            if available_for(s, target)
                && let Some(range) = range_for(s, token, target)
            {
                remove_range(s, range, target);
                paste_view_mut(s, target).inspector = None;
                focus_editor(s, tx, target);
            }
        }))
        .child(el().grow(1.));
    if view.editing {
        tools = tools.child(bound_press(save, token, move |s, _, token| {
            save_edit_for(s, token, false, target)
        }));
    } else {
        tools = tools
            .child(bound_press(mode, token, move |s, _, token| {
                save_edit_for(s, token, true, target)
            }))
            .child(bound_press(expand, token, move |s, _, token| {
                if available_for(s, target) && range_for(s, token, target).is_some() {
                    s.intent = Some(emit_intent(target, Action::Expand(token.into())));
                }
            }));
    }
    frame_for(s, 550., Align::Start, target)
        .role("dialog")
        .label("粘贴文本预览")
        .on_key_preview(move |s: &mut State, event, tx| {
            if paste_view(s, target)
                .inspector
                .as_ref()
                .is_some_and(|view| view.body.is_composing())
            {
                return false;
            }
            key_for(s, event, tx, target)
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
                .child(bound_press(edit_btn, token, move |s, tx, token| {
                    if available_for(s, target)
                        && let Some(view) = &mut paste_view_mut(s, target).inspector
                        && view.token == token
                        && view.editable
                    {
                        view.editing = true;
                        tx.focus(key_name(target, "paste-edit", "side-paste-edit"), false);
                    }
                }))
                .child(bound_press(close, token, move |s, tx, token| {
                    if paste_view(s, target)
                        .inspector
                        .as_ref()
                        .is_some_and(|view| view.token == token)
                    {
                        paste_view_mut(s, target).inspector = None;
                        focus_editor(s, tx, target);
                    }
                })),
        )
        .child(el().h(1.).w_full().fill(p.line))
        .child(body)
        .child(el().h(1.).w_full().fill(p.line))
        .child(tools)
}

pub(crate) fn popup_for(s: &State, target: Target) -> Option<El> {
    let target_ok = match target {
        Target::Main => !menu_open(s),
        Target::Side => crate::live::side::paste_visible(s),
    };
    if !target_ok
        || s.read_only
        || s.show_approval
        || s.ui.modal()
        || s.ui.model_picker.is_some()
    {
        return None;
    }
    let p = palette(s.ui.dark);
    if let Some(question) = pending_question(s, target) {
        return Some(question_view(s, &p, question, target));
    }
    let view = paste_view(s, target);
    if let Some(inspected) = &view.inspector
        && range_for(s, &inspected.token, target).is_some()
        && let Some(chip) = view.chips.get(&inspected.token)
    {
        return Some(
            inspector(s, &p, inspected, chip, target).children(
                view.failure
                    .map(|note| caption(note, 12., 400., files::error_color(s.ui.dark)).px(9.)),
            ),
        );
    }
    view.failure.map(|note| {
        frame_for(s, 348., Align::End, target).child(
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

pub(in crate::dock) fn popup(s: &State) -> Option<El> {
    popup_for(s, Target::Main)
}
