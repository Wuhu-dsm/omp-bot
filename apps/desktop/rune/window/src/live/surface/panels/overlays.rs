use super::*;

fn keyboard_icon(size: f32, color: Color) -> El {
    static KEYBOARD: Icon = Icon {
        name: "keyboard",
        view: 24.,
        body: r#"<rect x="2.5" y="5.5" width="19" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6.5 9.5h1m3 0h1m3 0h1m3 0h.5M6.5 13h1m3 0h1m3 0h3.5M8 16h8"/>"#,
    };
    icon(&KEYBOARD, size).color(color)
}

fn format_key_label(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("escape") || raw.eq_ignore_ascii_case("esc") {
        "Esc".into()
    } else {
        raw.into()
    }
}

fn keycap_badge(s: &State, p: Palette, raw: &str) -> El {
    let face = if s.ui.dark {
        Color::srgb(0x251a3d)
    } else {
        Color::WHITE
    };
    let lip = if s.ui.dark {
        p.cyan.alpha(0.24)
    } else {
        p.rule.alpha(0.65)
    };
    row()
        .px(7.)
        .min_w(22.)
        .h(22.)
        .radius(6.)
        .center()
        .fill(face)
        .border(1., lip)
        .shadow(
            0.,
            1.5,
            Color::BLACK.alpha(if s.ui.dark { 0.42 } else { 0.14 }),
        )
        .child(
            text(format_key_label(raw))
                .font(mono_font(11.5, 550.))
                .color(p.ink),
        )
}

fn code_chip(p: Palette, raw: &str) -> El {
    row()
        .px(6.)
        .h(21.)
        .radius(5.)
        .center()
        .fill(p.cyan.alpha(0.11))
        .border(1., p.cyan.alpha(0.24))
        .child(
            text(raw.to_owned())
                .font(mono_font(11.5, 500.))
                .color(p.ink),
        )
}

fn hotkey_spans(s: &State, p: Palette, runs: &[SpanRun], is_key_col: bool) -> El {
    let mut wrap = row().w_full().flex_wrap().center_y().gap(4.);
    for run in runs {
        let style = run.style.as_str();
        if style.split_whitespace().any(|tok| tok == "key") {
            wrap = wrap.child(keycap_badge(s, p, &run.text));
        } else if style.split_whitespace().any(|tok| tok == "code") {
            wrap = wrap.child(code_chip(p, &run.text));
        } else if style.split_whitespace().any(|tok| tok == "dim") {
            let txt = if is_key_col && run.text == "Disabled" {
                "未绑定"
            } else {
                &run.text
            };
            wrap = wrap.child(label(txt, 12., 400., p.muted));
        } else if !run.text.is_empty() {
            wrap = wrap.child(label(&run.text, 12.5, 400., p.ink).wrap_anywhere());
        }
    }
    wrap
}

fn hotkeys_close_button(s: &State, el: El, id: &str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    if !hotkeys_close_available(s, id) {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    }
    let id = id.to_owned();
    let identity = format!("{}:{}:hotkeys-close:{id}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if hotkeys_close_available(s, &id) {
            s.intent = Some(Intent::Action("close", id.clone()));
        }
    })
}

pub(super) fn hotkeys_overlay(s: &State, sheet: &HotkeysSheet) -> El {
    let p = palette(s.ui.dark);
    let compact = s.ui.stage() < 580.;
    let card_w = (s.ui.stage() - 48.).clamp(300., 760.);
    let card_max_h = (s.ui.height - 96.).clamp(220., 640.);
    let key_col_w = if compact { (card_w - 56.) * 0.42 } else { 228. };
    let total_rows: usize = sheet.groups.iter().map(|g| g.rows.len()).sum();
    let close_id_dismiss = sheet.close.as_ref().map(|c| c.id.clone());
    let mut card = col()
        .key("hotkeys-sheet")
        .w(card_w)
        .max_h(card_max_h)
        .radius(18.)
        .border(1., p.cyan.alpha(0.22))
        .fill(p.popover)
        .backdrop_blur(20.)
        .shadow(
            12.,
            34.,
            Color::BLACK.alpha(if s.ui.dark { 0.46 } else { 0.20 }),
        )
        .clip_rounded(18.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });

    let mut header = row()
        .w_full()
        .px(18.)
        .py(14.)
        .center_y()
        .gap(10.)
        .fill(p.chrome.alpha(0.65))
        .child(
            row()
                .size(30., 30.)
                .radius(9.)
                .center()
                .fill(p.violet.alpha(0.14))
                .border(1., p.violet.alpha(0.28))
                .child(keyboard_icon(16., p.violet)),
        )
        .child(label(&sheet.head, 16., 600., p.ink))
        .child(
            row()
                .px(8.)
                .h(20.)
                .radius(10.)
                .center()
                .fill(p.hover)
                .child(label(
                    format!("{} 组 · {total_rows} 项", sheet.groups.len()),
                    11.5,
                    500.,
                    p.secondary,
                )),
        )
        .child(el().grow(1.).min_w(0.));
    if let Some(close) = &sheet.close {
        let icon_btn = row()
            .key("hotkeys-close-icon")
            .size(28., 28.)
            .radius(8.)
            .center()
            .child(glyph("close", 14., p.secondary));
        header = header.child(hotkeys_close_button(s, icon_btn, &close.id, &close.title));
    }
    card = card.child(header).child(el().w_full().h(1.).fill(p.line));

    let mut body = col()
        .key("hotkeys-body")
        .w_full()
        .min_h(0.)
        .shrink()
        .px(18.)
        .py(14.)
        .gap(16.)
        .scroll(ScrollSpec::default());
    if sheet.groups.is_empty() {
        body = body.child(row().w_full().py(24.).center().child(label(
            "当前无已挂载快捷键",
            13.,
            400.,
            p.muted,
        )));
    }
    for (gi, group) in sheet.groups.iter().enumerate() {
        let mut sec = col()
            .key(format!("hotkeys-group-{gi}"))
            .w_full()
            .gap(6.)
            .child(
                row()
                    .w_full()
                    .center_y()
                    .gap(7.)
                    .child(el().w(3.).h(12.).radius(2.).fill(p.violet))
                    .child(label(&group.title, 12.5, 600., p.secondary)),
            );
        let mut table = col()
            .key(format!("hotkeys-table-{}", group.id))
            .w_full()
            .radius(12.)
            .border(1., p.line)
            .fill(if s.ui.dark {
                p.stock.alpha(0.78)
            } else {
                Color::WHITE.alpha(0.72)
            })
            .clip_rounded(12.);
        let mut head_row = row()
            .w_full()
            .px(12.)
            .py(7.)
            .center_y()
            .gap(12.)
            .fill(p.chrome.alpha(0.55));
        for (ci, (_, col_head, grow)) in group.cols.iter().enumerate() {
            let cell = label(col_head, 11.5, 500., p.muted);
            head_row = head_row.child(if *grow || ci > 0 {
                cell.min_w(0.).grow(1.)
            } else {
                cell.w(key_col_w)
            });
        }
        table = table.child(head_row);
        for (ri, item) in group.rows.iter().enumerate() {
            table = table.child(el().w_full().h(1.).fill(p.line.alpha(p.line.a * 0.7)));
            let mut tr = row()
                .key(format!("hotkeys-row-{gi}-{}", item.id))
                .w_full()
                .px(12.)
                .py(7.)
                .center_y()
                .gap(12.);
            if ri % 2 == 1 {
                tr = tr.fill(p.ink.alpha(if s.ui.dark { 0.03 } else { 0.024 }));
            }
            for (ci, (col_id, spans)) in item.cells.iter().enumerate() {
                let is_key_col = col_id == "keys" || ci == 0;
                let content = hotkey_spans(s, p, spans, is_key_col);
                let is_grow = group.cols.get(ci).is_some_and(|c| c.2);
                tr = tr.child(if is_grow || ci > 0 {
                    content.min_w(0.).grow(1.)
                } else {
                    content.w(key_col_w)
                });
            }
            table = table.child(tr);
        }
        sec = sec.child(table);
        body = body.child(sec);
    }
    card = card.child(body).child(el().w_full().h(1.).fill(p.line));

    let mut footer = row()
        .w_full()
        .px(18.)
        .py(11.)
        .center_y()
        .gap(8.)
        .fill(p.chrome.alpha(0.55))
        .child(keycap_badge(s, p, "Esc"))
        .child(label("关闭", 12., 400., p.secondary))
        .child(el().grow(1.).min_w(0.));
    if let Some(close) = &sheet.close {
        let mut btn = row()
            .key("hotkeys-close")
            .h(30.)
            .px(12.)
            .radius(8.)
            .center_y()
            .gap(6.)
            .fill(p.control)
            .border(1., p.border)
            .child(label(&close.label, 12.5, 500., p.ink));
        if let Some(first_key) = close.keys.first() {
            btn = btn.child(
                label(format_key_label(first_key), 11., 500., p.muted)
                    .px(5.)
                    .py(1.)
                    .radius(4.)
                    .fill(p.hover),
            );
        }
        footer = footer.child(hotkeys_close_button(s, btn, &close.id, &close.title));
    }
    card = card.child(footer);
    if let Some(id) = close_id_dismiss.clone() {
        card = card.modal_tx(true, move |s: &mut State, _| {
            if hotkeys_close_available(s, &id) {
                s.intent = Some(Intent::Action("close", id.clone()));
            }
        });
    } else {
        card = card.modal_tx(true, |_: &mut State, tx: &mut Tx| tx.live_only());
    }

    let mut scrim = col()
        .key("hotkeys-overlay")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .center()
        .fill(Color::BLACK.alpha(if s.ui.dark { 0.48 } else { 0.26 }))
        .raise();
    if let Some(id) = close_id_dismiss {
        scrim = scrim.on_press(move |s: &mut State| {
            if hotkeys_close_available(s, &id) {
                s.intent = Some(Intent::Action("close", id.clone()));
            }
        });
    }
    scrim.child(card)
}

fn highlighted_label(p: Palette, body: &str, hits: &[(usize, usize)]) -> El {
    if hits.is_empty() {
        return label(body, 13.5, 450., p.ink).truncate().shrink().min_w(0.);
    }
    let mut wrap = row().min_w(0.).shrink().center_y().clip_x();
    let mut pos = 0;
    for &(start, end) in hits {
        if start > body.len() || end > body.len() || start < pos {
            continue;
        }
        if start > pos {
            wrap = wrap.child(label(&body[pos..start], 13.5, 450., p.ink));
        }
        wrap = wrap.child(
            row()
                .px(2.)
                .radius(3.)
                .fill(p.pink.alpha(0.24))
                .child(label(&body[start..end], 13.5, 600., p.ink)),
        );
        pos = end;
    }
    if pos < body.len() {
        wrap = wrap.child(label(&body[pos..], 13.5, 450., p.ink));
    }
    wrap
}

fn history_action_button(s: &State, el: El, picker_id: &str, act: &'static str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    if !history_available(s, picker_id) {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    }
    let id = picker_id.to_owned();
    let identity = format!("{}:{}:history-{act}:{id}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if history_available(s, &id) {
            if act == "insert" {
                s.live.completing = Some(crate::live::composer::Pending::capture(s));
            }
            s.intent = Some(Intent::Action(act, id.clone()));
        }
    })
}

pub(super) fn history_overlay(s: &State, history: &HistoryPicker) -> El {
    let p = palette(s.ui.dark);
    let card_w = (s.ui.stage() - 48.).clamp(300., 680.);
    let card_max_h = (s.ui.height - 150.).clamp(200., 500.);
    let close_id = history.id.clone();

    let mut card = col()
        .key("history-picker")
        .w(card_w)
        .max_h(card_max_h)
        .radius(16.)
        .border(1., p.cyan.alpha(0.22))
        .fill(p.popover)
        .backdrop_blur(20.)
        .shadow(
            12.,
            34.,
            Color::BLACK.alpha(if s.ui.dark { 0.46 } else { 0.20 }),
        )
        .clip_rounded(16.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });

    let header = row()
        .w_full()
        .px(16.)
        .py(12.)
        .center_y()
        .gap(9.)
        .fill(p.chrome.alpha(0.65))
        .child(glyph("clock", 15., p.violet))
        .child(label("搜索提示历史", 15., 600., p.ink))
        .child(
            row()
                .px(7.)
                .h(19.)
                .radius(9.)
                .center()
                .fill(p.hover)
                .child(label(
                    format!("{} 条", history.items.len()),
                    11.5,
                    500.,
                    p.secondary,
                )),
        )
        .child(el().grow(1.).min_w(0.));
    let header = if history.can_close {
        let icon_btn = row()
            .key("history-close-icon")
            .size(26., 26.)
            .radius(7.)
            .center()
            .child(glyph("close", 13., p.secondary));
        header.child(history_action_button(
            s,
            icon_btn,
            &history.id,
            "close",
            "关闭",
        ))
    } else {
        header
    };
    card = card.child(header).child(el().w_full().h(1.).fill(p.line));

    let query_content = if history.query.is_empty() {
        row()
            .center_y()
            .gap(4.)
            .child(el().w(1.5).h(15.).fill(p.violet))
            .child(label(&history.placeholder, 13.5, 400., p.muted))
    } else {
        let at = offset(&history.query, history.cursor).unwrap_or(history.query.len());
        row()
            .center_y()
            .child(label(&history.query[..at], 13.5, 450., p.ink))
            .child(el().w(1.5).h(15.).fill(p.violet))
            .child(label(&history.query[at..], 13.5, 450., p.ink))
    };
    let mut query_bar = row()
        .key("history-query")
        .w_full()
        .px(16.)
        .py(10.)
        .center_y()
        .gap(8.)
        .child(glyph("search", 15., p.muted))
        .child(query_content.min_w(0.).grow(1.));
    if !history.query.is_empty() && history.can_clear {
        let clear = row()
            .key("history-clear")
            .px(8.)
            .h(24.)
            .radius(6.)
            .center()
            .child(label("清空", 12., 500., p.secondary));
        query_bar = query_bar.child(history_action_button(
            s,
            clear,
            &history.id,
            "clear",
            "清空搜索",
        ));
    }
    card = card
        .child(query_bar)
        .child(el().w_full().h(1.).fill(p.line));

    let mut list = col()
        .key("history-list")
        .w_full()
        .min_h(0.)
        .shrink()
        .px(8.)
        .py(8.)
        .gap(2.)
        .scroll(ScrollSpec::default());
    if history.items.is_empty() {
        list = list.child(row().w_full().py(28.).center().child(label(
            &history.empty,
            13.,
            400.,
            p.muted,
        )));
    } else {
        for (i, item) in history.items.iter().enumerate() {
            let selected = history.selected.as_deref() == Some(item.id.as_str());
            let mut row_el = row()
                .key(format!("history-item-{i}"))
                .w_full()
                .px(10.)
                .py(8.)
                .radius(9.)
                .center_y()
                .gap(10.);
            if let Some(title) = &item.title {
                row_el = row_el.help(title.clone());
            }
            if selected {
                row_el = row_el.fill(p.pink.alpha(0.135));
            }
            let mut left = col().min_w(0.).grow(1.).gap(2.);
            left = left.child(highlighted_label(p, &item.label, &item.hits));
            if let Some(detail) = &item.detail {
                left = left.child(label(detail, 11.5, 400., p.muted).truncate());
            }
            row_el = row_el.child(left);
            if let Some(when) = &item.when {
                row_el = row_el.child(label(when, 11.5, 400., p.muted));
            }
            if item.enabled && history_available(s, &history.id) {
                let picker_id = history.id.clone();
                let item_id = item.id.clone();
                let identity = format!(
                    "{}:{}:history-row:{item_id}",
                    s.live.binding, s.live.tree.id
                );
                let row_btn = action(s, row_el, &item.label).preserve_focus_on_press(true);
                list = list.child(dock::bound_press(row_btn, &identity, move |s, _, _| {
                    if !history_available(s, &picker_id) {
                        return;
                    }
                    if selected {
                        s.live.completing = Some(crate::live::composer::Pending::capture(s));
                        s.intent = Some(Intent::Activate(picker_id.clone(), item_id.clone()));
                    } else {
                        s.intent = Some(Intent::Complete(picker_id.clone(), item_id.clone()));
                    }
                }));
            } else {
                list = list.child(row_el.opacity(0.45));
            }
        }
    }
    card = card.child(list).child(el().w_full().h(1.).fill(p.line));

    let hints = row()
        .min_w(0.)
        .grow(1.)
        .flex_wrap()
        .center_y()
        .gap(5.)
        .child(keycap_badge(s, p, "↑↓"))
        .child(label("选择", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Enter"))
        .child(label("插入", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Del"))
        .child(label("删除", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Esc"))
        .child(label("关闭", 11.5, 400., p.secondary));
    let mut footer = row()
        .w_full()
        .px(16.)
        .py(10.)
        .center_y()
        .gap(8.)
        .fill(p.chrome.alpha(0.55))
        .child(hints);
    if history.can_insert {
        let insert_btn = row()
            .key("history-insert")
            .h(28.)
            .px(11.)
            .radius(7.)
            .center()
            .fill(p.control)
            .border(1., p.border)
            .child(label("插入", 12., 500., p.ink));
        let enabled = history
            .selected
            .as_deref()
            .is_some_and(|sel| history.items.iter().any(|i| i.id == sel && i.enabled));
        footer = footer.child(if enabled {
            history_action_button(s, insert_btn, &history.id, "insert", "插入选中提示")
        } else {
            insert_btn
                .disabled(true)
                .cursor(Cursor::Default)
                .opacity(0.45)
        });
    }
    if history.can_close {
        let close_btn = row()
            .key("history-close")
            .h(28.)
            .px(11.)
            .radius(7.)
            .center()
            .fill(p.control)
            .border(1., p.border)
            .child(label("关闭", 12., 500., p.ink));
        footer = footer.child(history_action_button(
            s,
            close_btn,
            &history.id,
            "close",
            "关闭提示历史（Esc）",
        ));
    }
    card = card.child(footer);

    let can_dismiss = history.can_close;
    card = card.modal_tx(true, move |s: &mut State, tx: &mut Tx| {
        if can_dismiss && history_available(s, &close_id) {
            s.intent = Some(Intent::Action("close", close_id.clone()));
        } else {
            tx.live_only();
        }
    });
    let scrim_close = history.id.clone();
    let mut scrim = col()
        .key("history-overlay")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .center()
        .fill(Color::BLACK.alpha(if s.ui.dark { 0.48 } else { 0.26 }))
        .raise();
    if can_dismiss {
        scrim = scrim.on_press(move |s: &mut State| {
            if history_available(s, &scrim_close) {
                s.intent = Some(Intent::Action("close", scrim_close.clone()));
            }
        });
    }
    scrim.child(card)
}
