use super::*;
use crate::live::surface;
use rune_kit_core::ScrollBar;

fn button(s: &State, item: El, key: &str, title: &str, enabled: bool) -> El {
    let item = action(s, item.key(key), title);
    if enabled {
        item
    } else {
        item.disabled(true).cursor(Cursor::Default)
    }
}
fn icon(s: &State, p: Palette, key: &str, name: &str, title: &str, enabled: bool) -> El {
    button(
        s,
        row().size(27., 27.).center().radius(6.),
        key,
        title,
        enabled,
    )
    .child(glyph(name, 14., p.secondary))
    .opacity(if enabled { 1. } else { 0.4 })
}

fn primary(s: &State, p: Palette, key: &str, title: &str, stop: bool, enabled: bool) -> El {
    send_face(
        button(s, row(), key, title, enabled)
            .hover(Color::TRANSPARENT)
            .press(Color::TRANSPARENT)
            .preserve_focus_on_press(true),
        &s.ui,
        p,
        stop,
        enabled,
    )
    .opacity(if enabled { 1. } else { 0.74 })
}

fn bound(s: &State, item: El, key: &str, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let key = key.to_owned();
    let press = key.clone();
    let root = s.live.binding.clone();
    let selected = s.live.side.current.selected.clone();
    item.on_pressing_change(move |s: &mut State, down, tx| {
        if down {
            s.live.side.pressed = Some((
                s.live.binding.clone(),
                s.live.side.current.selected.clone(),
                press.clone(),
            ));
        }
        tx.live_only();
    })
    .on_press(move |s: &mut State, tx: &mut Tx| {
        if !visible(s) || root != s.live.binding || selected != s.live.side.current.selected {
            return;
        }
        let valid = tx.press_clicks() == 0
            || tx.press_clicks() == 1
                && s.live
                    .side
                    .pressed
                    .take()
                    .is_some_and(|(binding, topic, id)| {
                        binding == root && topic == selected && id == key
                    });
        if valid {
            f(s, tx);
        }
    })
}

pub(crate) fn overview_view(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let w = (s.ui.stage() - 24.).clamp(0., 320.);
    let mut list = col()
        .key("side-overview-records")
        .min_h(0.)
        .shrink()
        .scroll(ScrollSpec::default())
        .py(3.);
    let slot = |key: &str, name: &str, title: &str, detail: &str| {
        button(
            s,
            row().h(34.).w_full().px(10.).gap(8.).center_y().radius(9.),
            key,
            title,
            true,
        )
        .child(row().w(17.).center_y().child(glyph(name, 14., p.secondary)))
        .child(label(title, 14., 400., p.ink).grow(1.).min_w(0.).truncate())
        .child(label(detail, 12., 400., p.secondary))
    };
    list = list.child(slot("side-overview-main", "overview", "查看主会话", "").on_press(close));
    if view.selected.is_some() {
        list = list.child(
            slot(
                "side-overview-return",
                "drawer",
                "返回侧问",
                &format!("{} 个标签", view.tabs.len()),
            )
            .on_press(toggle_detail),
        );
    }
    if !s.read_only {
        list = list.child(
            slot(
                "side-overview-new",
                "plus",
                "新建侧问",
                if view.drafts.get(NEW).is_some_and(Draft::has_input) {
                    "有草稿"
                } else {
                    ""
                },
            )
            .on_press(|s: &mut State, tx: &mut Tx| show(s, tx, NEW, true)),
        );
    }
    list = list
        .child(el().h(1.).w_full().fill(p.line).mt(7.).mb(8.))
        .child(
            row()
                .px(10.)
                .mb(4.)
                .gap(7.)
                .center_y()
                .child(label("侧问", 13., 500., p.secondary))
                .child(
                    label(view.topics.len().to_string(), 11., 400., p.secondary)
                        .px(6.)
                        .radius(10.)
                        .fill(p.hover),
                ),
        );
    for topic in &view.topics {
        let key = format!("side-overview-{}", topic.id);
        let can_delete = writable(s) && topic.status() != Status::Running;
        let mut item = slot(
            &key,
            if topic.aside { "branch" } else { "message" },
            &topic.title,
            if topic.status() == Status::Running {
                "工作中"
            } else if view.drafts.get(&topic.id).is_some_and(Draft::has_input) {
                "有草稿"
            } else if topic.transferred {
                "已带回"
            } else if view.tabs.contains(&topic.id) && topic.status() == Status::Complete {
                "已打开"
            } else if topic.status() == Status::Complete {
                "可重开"
            } else {
                topic.status().label()
            },
        );
        if view.selected() == Some(topic.id.as_str()) {
            item = item.fill(p.picked);
        }
        let id = topic.id.clone();
        let delete_id = topic.id.clone();
        let delete_key = format!("side-overview-delete-{}", topic.id);
        let row_item = row()
            .w_full()
            .center_y()
            .gap(2.)
            .child(
                bound(s, item, &key, move |s, tx| {
                    show(s, tx, &id, !s.read_only)
                })
                .grow(1.)
                .min_w(0.),
            )
            .children((!s.read_only && topic.status() != Status::Running).then(|| {
                bound(
                    s,
                    icon(s, p, &delete_key, "trash", "删除该侧问", can_delete),
                    &delete_key,
                    move |s, tx| ask_delete(s, tx, &delete_id),
                )
            }));
        list = list.child(row_item);
    }
    if view.topics.is_empty() {
        let empty = col().w_full().px(10.).py(8.).gap(5.);
        list = list.child(if view.loading || view.failed {
            empty.child(
                label(
                    if view.loading {
                        "正在读取侧问历史…"
                    } else {
                        "无法读取侧问历史。可用 /btw 重新打开。"
                    },
                    12.,
                    400.,
                    p.muted,
                )
                .wrap(),
            )
        } else {
            empty
                .child(label("当前会话还没有侧问", 13., 600., p.ink))
                .child(label("在主输入框输入 /btw 问题 或 ? 问题。", 12., 400., p.muted).wrap())
        });
    }
    let panel = col()
        .key("side-overview")
        .absolute(s.ui.stage() - w - 12., 2.)
        .w(w)
        .max_h((s.ui.height - 86.).max(0.))
        .padding(7.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(
            row()
                .h(27.)
                .center_y()
                .pl(10.)
                .pr(3.)
                .child(label("概览", 13., 500., p.secondary).grow(1.))
                .child(
                    icon(s, p, "side-overview-close", "close", "关闭概览", true).on_press(close),
                ),
        )
        .child(list)
        .children(
            view.delete_confirm
                .as_ref()
                .map(|target| delete_confirm_inline(s, p, target)),
        );
    col()
        .key("side-overview-layer")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .child(
            el().absolute(0., 0.)
                .w_full()
                .h_full()
                .hit()
                .on_press(close),
        )
        .child(glass(panel, s.ui.frost(), w, 17., Glass::Popover))
}

pub(super) fn copy(s: &mut State, tx: &mut Tx, id: &str, index: usize, answer: bool) {
    let view = &s.live.side.current;
    let Some(turn) = view.topic(id).and_then(|topic| topic.turns.get(index)) else {
        return;
    };
    let body = if answer { &turn.answer } else { &turn.question };
    if body.trim().is_empty() {
        return;
    }
    let binding = s.live.binding.clone();
    let id = id.to_owned();
    tx.copy_then(body.clone(), move |s: &mut State, result, _| {
        if s.live.binding == binding && s.live.side.current.selected() == Some(id.as_str()) {
            s.live.side.current.feedback = Some(if result.is_ok() {
                "已复制"
            } else {
                "无法复制，请选择正文后重试。"
            });
        }
    });
}

fn reader(s: &State, p: Palette, id: &str, draft: &Draft, topic: Option<&Topic>) -> El {
    let key = reader_key(id);
    let tracked = id.to_owned();
    let narrow = narrow(s);
    let mut pane = col()
        .key(key)
        .w_full()
        .min_h(0.)
        .grow(1.)
        .shrink()
        .px(if narrow { 12. } else { 24. })
        .pt(if narrow { 14. } else { 20. })
        .pb(if narrow { 10. } else { 12. })
        .gap(14.)
        .scroll(ScrollSpec::stick_bottom())
        .scroll_anchor()
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            let view = &mut s.live.side.current;
            if view.selected() == Some(tracked.as_str())
                && let Some(draft) = view.drafts.get_mut(&tracked)
            {
                let old = draft.offset.is_some();
                draft.offset = (pos.max[1] - pos.offset[1] > 4.).then_some(pos.offset[1]);
                if old == draft.offset.is_some() {
                    tx.live_only();
                }
            } else {
                tx.live_only();
            }
        });
    if let Some(topic) = topic {
        for (i, turn) in topic.turns.iter().enumerate() {
            let q = format!("side-copy-q-{i}");
            let a = format!("side-copy-a-{i}");
            let topic_id = id.to_owned();
            let mut actions = row().center_y().gap(2.);
            if let Some(ms) = turn.created_at {
                let local = rune::LocalTime::at(ms);
                actions = actions.child(
                    text(format!("{:02}:{:02}", local.hour, local.minute))
                        .font(font(11., 400.).lh(16.).features("'tnum' 1"))
                        .px(4.)
                        .color(p.muted),
                );
            }
            pane = pane.child(
                col()
                    .key(format!("side-q-{i}"))
                    .w_full()
                    .items_end()
                    .gap(6.)
                    .child(
                        text(&turn.question)
                            .font(font(14., 400.).lh(20.44))
                            .color(p.ink)
                            .wrap_anywhere()
                            .selectable(true)
                            .max_w_frac(if narrow { 0.92 } else { 0.8 })
                            .px(if narrow { 15. } else { 18. })
                            .py(if narrow { 12. } else { 13. })
                            .fill(p.control.alpha(0.73))
                            .border(1., p.line)
                            .backdrop_blur(14.)
                            .shadow(2., 6., Color::srgb(0x21180d).alpha(8. / 255.))
                            .radius(21.),
                    )
                    .child(actions.child(bound(
                        s,
                        icon(s, p, &q, "copy", "复制问题", true).size(28., 28.),
                        &q,
                        move |s, tx| copy(s, tx, &topic_id, i, false),
                    ))),
            );
            if !turn.answer.trim().is_empty() {
                let topic_id = id.to_owned();
                pane = pane.child(
                    col()
                        .key(format!("side-a-{i}"))
                        .w_full()
                        .gap(6.)
                        .child(surface::rich::body(s, &turn.answer))
                        .child(bound(
                            s,
                            icon(s, p, &a, "copy", "复制回答", true).size(28., 28.),
                            &a,
                            move |s, tx| copy(s, tx, &topic_id, i, true),
                        )),
                );
            }
            if turn.status != Status::Complete {
                let color = if turn.status == Status::Error {
                    Color::srgb(if s.ui.dark { 0xff7e85 } else { 0xac4338 })
                } else {
                    p.muted
                };
                pane = pane.child(
                    label(turn.status.label(), 13., 400., color).key(format!("side-status-{i}")),
                );
            }
        }
    } else {
        pane = pane.child(
            col()
                .w_full()
                .px(2.)
                .py(8.)
                .gap(5.)
                .child(label("问一个临时问题", 13., 600., p.ink))
                .child(label("这段问答单独保留，不会打断主回复。", 12., 400., p.muted).wrap()),
        );
    }
    let mut body = col()
        .grow(1.)
        .shrink()
        .min_h(0.)
        .w_full()
        .child(pane.scroll_bar_styled(rune_kit_core::ScrollBarStyle::scroll_view(
            &rune_kit_core::Kit::neutral(s.ui.dark),
        )));
    if draft.offset.is_some() {
        let key = reader_key(id);
        body = body.child(
            col()
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .justify_end()
                .items_center()
                .pb(4.)
                .child(
                    icon(s, p, "side-bottom", "arrow-down", "回到末尾", true)
                        .radius(14.)
                        .fill(p.popover)
                        .border(1., p.border)
                        .on_press(move |_: &mut State, tx: &mut Tx| {
                            tx.scroll_to_bottom_instant(key.clone())
                        }),
                ),
        );
    }
    body
}

fn pick_file(s: &mut State, tx: &mut Tx, path: &str) {
    if !writable(s)
        || s.live.side.current.files.is_none()
        || !s.ui.files.iter().any(|file| file == path)
    {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(draft) = view
        .selected
        .as_ref()
        .and_then(|id| view.drafts.get_mut(id))
    else {
        return;
    };
    if !draft.paths.iter().any(|file| file == path) {
        draft.paths.push(path.to_owned());
        draft.revision += 1;
    }
    view.files = None;
    if let Some(id) = &view.selected {
        tx.focus(editor_key(id), false);
    }
}
fn file_picker(
    s: &State,
    p: Palette,
    draft: &Draft,
    filter: &TextEdit,
    w: f32,
    results_h: f32,
) -> El {
    let find = filter.text.to_lowercase();
    let mut list = col()
        .key("side-file-results")
        .w_full()
        .min_h(0.)
        .shrink()
        .max_h(results_h)
        .scroll(ScrollSpec::default());
    let paths = s.ui.files.iter().filter(|path| {
        !draft.paths.contains(path) && (find.is_empty() || path.to_lowercase().contains(&find))
    });
    for file in paths {
        let key = format!("side-file-{file}");
        let path = file.clone();
        list = list.child(bound(
            s,
            button(
                s,
                row()
                    .w_full()
                    .px(6.)
                    .h(28.)
                    .center_y()
                    .radius(6.)
                    .child(label(file, 12., 400., p.ink).truncate()),
                &key,
                file,
                writable(s),
            ),
            &key,
            move |s, tx| pick_file(s, tx, &path),
        ));
    }
    let panel = col()
        .key("side-file-picker")
        .w_full()
        .padding(7.)
        .gap(4.)
        .child(
            text_input(filter, font(13., 400.))
                .key("side-file-filter")
                .w_full()
                .h(27.)
                .color(p.ink)
                .placeholder("搜索工作区文件", p.muted)
                .on_edit(|s: &mut State| {
                    s.live
                        .side
                        .current
                        .files
                        .as_mut()
                        .expect("file filter is mounted")
                }),
        )
        .child(list);
    glass(panel, s.ui.frost(), w, 12., Glass::Popover)
}

fn composer(s: &State, p: Palette, id: &str, draft: &Draft) -> El {
    let view = &s.live.side.current;
    let can_write = writable(s);
    let narrow = narrow(s);
    let inset = if narrow { 10. } else { 20. };
    let bottom = if narrow { 10. } else { 14. };
    let w = width(s) - 2. * inset;
    let mut dock = col()
        .key("side-compose")
        .frame_motion(Anim::INSTANT)
        .w_full()
        .px(inset)
        .pb(bottom)
        .gap(8.);
    if let Some(feedback) = view.feedback {
        dock = dock.child(label(feedback, 12., 400., p.secondary).px(7.).wrap());
    }
    let frame = glass(
        col()
            .key("side-composer-glass")
            .w_full()
            .padding(1.)
            .frame_motion(Anim::INSTANT)
            .hover_motion(crate::dock::tween(s, 0.16), crate::dock::tween(s, 0.16))
            .on_focus_within_change(|s: &mut State, within, tx: &mut Tx| {
                s.live.side.composer_focused = within;
                tx.motion_curve(crate::dock::tween(s, 0.16));
            }),
        s.ui.frost(),
        w,
        24.,
        Glass::Composer {
            focused: !s.read_only && s.live.side.composer_focused,
        },
    );
    let mut content = col()
        .w_full()
        .frame_motion(Anim::INSTANT)
        .px(9.)
        .pt(13.)
        .pb(9.)
        .gap(3.);
    if s.read_only {
        return dock.child(
            frame.child(content.child(label("此会话只读", 14., 400., p.muted).px(8.).min_h(26.))),
        );
    }
    // 标题栏、状态栏、侧问标题以及阅读区至少留 48 px。输入区只滚动正文。
    let mut room = s.ui.height
        - 44.
        - 30.
        - DETAIL_HEAD
        - 48.
        - bottom
        - 59.
        - if view.feedback.is_some() { 27. } else { 0. }
        - if draft.paths.is_empty() { 0. } else { 28. }
        - if crate::dock::paste::has_strip_for(s, crate::dock::paste::Target::Side) {
            61.
        } else {
            0.
        };
    if let Some(filter) = &view.files {
        // 附件面板的边距、搜索框和间隔固定，过短时先缩列表。
        let picker_chrome = 7. * 2. + 4. + 27. + 8.;
        let results_h = (room - 26. - picker_chrome).clamp(0., 184.);
        room -= picker_chrome + results_h;
        dock = dock.child(file_picker(s, p, draft, filter, w, results_h));
    } else if let Some(menu) = view.side_menu {
        let menu_h = room.clamp(72., 200.);
        room = (room - menu_h - 8.).max(0.);
        dock = dock.child(side_menu_view(s, p, menu, w, menu_h));
    }
    let input = text_input(&draft.edit, font(14., 400.).lh(22.))
        .key(editor_key(id))
        .label("侧问输入")
        .w_full()
        .px(8.)
        .min_h(26.)
        .frame_motion(Anim::INSTANT)
        .line_height_mode(LineHeightMode::Absolute)
        .wrap_anywhere()
        .color(p.ink)
        .cursor(Cursor::Text)
        .caret_color(p.active)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .placeholder(
            if id == NEW {
                "输入侧问…"
            } else {
                "继续追问…"
            },
            p.muted.alpha(0.9),
        )
        .on_edit(|s: &mut State| {
            let view = &mut s.live.side.current;
            &mut view
                .drafts
                .get_mut(view.selected.as_ref().expect("side editor has a tab"))
                .expect("side tab has a draft")
                .edit
        })
        .on_input_change(|s: &mut State, _: &mut Tx| {
            let view = &mut s.live.side.current;
            if let Some(draft) = view
                .selected
                .as_ref()
                .and_then(|id| view.drafts.get_mut(id))
            {
                draft.revision += 1;
            }
        })
        .on_key_preview(|s: &mut State, event: &KeyEvent, tx: &mut Tx| {
            if crate::dock::paste::key_for(s, event, tx, crate::dock::paste::Target::Side)
                || crate::dock::paste::deciding_for(s, crate::dock::paste::Target::Side)
            {
                return true;
            }
            if event.key == Key::Enter && event.mods == Mods::NONE && !editing(s) {
                if !tx.key_repeat() {
                    submit(s, tx);
                }
                return true;
            }
            false
        });
    let input = crate::dock::paste::editor_for(input, s, &p, crate::dock::paste::Target::Side);
    let can_attach = can_write && !s.ui.files.is_empty();
    let files = button(
        s,
        row().size(30., 30.).center().radius(15.),
        "side-files",
        "添加附件",
        can_attach,
    )
    .child(glyph("plus", 18., p.secondary))
    .opacity(if can_attach { 1. } else { 0.4 });
    let send = if let Some(topic) = view
        .topic(id)
        .filter(|topic| topic.status() == Status::Running)
    {
        let target = topic.target();
        let stop = primary(
            s,
            p,
            "side-stop-bottom",
            "停止回答",
            true,
            can_write && !draft.edit.is_composing(),
        );
        bound(s, stop, "side-stop-bottom", move |s, _| {
            dispatch(s, Action::Stop(target.clone()))
        })
    } else {
        let send = primary(
            s,
            p,
            "side-send",
            "发送侧问",
            false,
            can_write
                && view.can_ask
                && draft.has_input()
                && !draft.edit.is_composing()
                && !crate::dock::paste::deciding_for(s, crate::dock::paste::Target::Side),
        );
        bound(s, send, "side-send", submit)
    };
    let tools = row()
        .w_full()
        .center_y()
        .gap(if w <= 410. { 1. } else { 3. })
        .child(bound(s, files, "side-files", |s, tx| {
            if !writable(s) || editing(s) {
                return;
            }
            let view = &mut s.live.side.current;
            if view.files.take().is_none() {
                view.overlay_ring = crate::shell::keep_ring(tx);
                view.files = Some(TextEdit::default());
                tx.focus("side-file-filter", view.overlay_ring);
            } else if let Some(id) = &view.selected {
                tx.focus(editor_key(id), false);
            }
        }));
    let side_model_label = view
        .side_model
        .as_ref()
        .map_or(view.model.as_str(), |item| item.name.as_str());
    let side_model_follow = view.side_model.as_ref().is_none_or(|item| item.follow);
    let side_model_missing = view.side_model.as_ref().is_some_and(|item| item.missing);
    let tools = crate::dock::side_status(
        s,
        tools,
        w - 20.,
        side_model_label,
        side_model_follow,
        side_model_missing,
        view.side_permission != "none",
        can_write,
        |s, tx| toggle_menu(s, tx, SideMenu::Model),
        |s, tx| toggle_menu(s, tx, SideMenu::Permission),
    )
    .children((w - 20. > 335.).then(|| {
        crate::dock::speech_hint(s, "side-dictate", can_write && !draft.edit.is_composing())
    }))
    .child(send.ml(if w <= 410. { 2. } else { 4. }));
    if !draft.paths.is_empty() {
        let mut chips = row().gap(5.);
        for file in &draft.paths {
            let key = format!("side-remove-{file}");
            let path = file.clone();
            let item = row()
                .h(25.)
                .center_y()
                .px(6.)
                .gap(4.)
                .radius(8.)
                .fill(p.control)
                .child(glyph("paperclip", 11., p.secondary))
                .child(label(file, 11., 450., p.ink).max_w(148.).truncate())
                .child(glyph("close", 10., p.muted));
            chips = chips.child(bound(
                s,
                button(s, item, &key, &format!("移除附件 {file}"), can_write),
                &key,
                move |s, tx| {
                    if !writable(s) {
                        return;
                    }
                    let view = &mut s.live.side.current;
                    if let Some(draft) = view
                        .selected
                        .as_ref()
                        .and_then(|id| view.drafts.get_mut(id))
                    {
                        draft.paths.retain(|file| file != &path);
                        draft.revision += 1;
                        if let Some(id) = &view.selected {
                            tx.focus(editor_key(id), false);
                        }
                    }
                },
            ));
        }
        content = content.child(row().w_full().scroll_x().scroll_x_wheel(true).child(chips));
    }
    let (paste_strip, _) = crate::dock::paste::strip_for(s, crate::dock::paste::Target::Side);
    let field_child = crate::dock::paste::pending_preview_for(
        s,
        &p,
        font(14., 400.).lh(22.),
        crate::dock::paste::Target::Side,
    )
    .map(|preview| {
        preview
            .w_full()
            .px(8.)
            .min_h(26.)
            .frame_motion(Anim::INSTANT)
            .line_height_mode(LineHeightMode::Absolute)
            .wrap_anywhere()
    })
    .unwrap_or(input);
    let scroll_key = editor_scroll_key(id);
    let restore = scroll_key.clone();
    let watch = id.to_owned();
    let field = crate::dock::grow(field_child, room)
        .key(scroll_key)
        .on_mount(move |s: &mut State, tx: &mut Tx| {
            if let Some(draft) = s
                .live
                .side
                .current
                .selected()
                .and_then(|id| s.live.side.current.drafts.get(id))
                && draft.editor_offset > 0.
            {
                tx.scroll_to_instant(restore.clone(), 0., draft.editor_offset);
            }
            tx.live_only();
        })
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            let view = &mut s.live.side.current;
            if view.selected() == Some(watch.as_str())
                && let Some(draft) = view.drafts.get_mut(&watch)
            {
                draft.editor_offset = pos.offset[1];
            }
            tx.live_only();
        });
    let dock = dock.child(frame.child(content.child(paste_strip).child(field).child(tools)));
    if let Some(popup) = crate::dock::paste::popup_for(s, crate::dock::paste::Target::Side) {
        dock.child(popup)
    } else {
        dock
    }
}

fn side_menu_view(s: &State, p: Palette, menu: SideMenu, w: f32, max_h: f32) -> El {
    let view = &s.live.side.current;
    let mut list = col()
        .key(match menu {
            SideMenu::Model => "side-model-options",
            SideMenu::Permission => "side-permission-options",
        })
        .w_full()
        .min_h(0.)
        .shrink()
        .max_h((max_h - 34.).max(40.))
        .scroll(ScrollSpec::default())
        .gap(2.);
    let option = |key: &str, title: &str, detail: &str, active: bool| {
        let mut item = button(
            s,
            row().w_full().min_h(30.).px(8.).py(4.).gap(8.).center_y().radius(7.),
            key,
            title,
            writable(s),
        )
        .child(
            col()
                .grow(1.)
                .min_w(0.)
                .child(label(title, 12., if active { 600. } else { 400. }, p.ink).truncate())
                .children((!detail.is_empty()).then(|| {
                    label(detail, 11., 400., p.muted).wrap()
                })),
        );
        if active {
            item = item.fill(p.picked).child(glyph("check", 12., p.ink));
        }
        item
    };
    let heading = match menu {
        SideMenu::Model => {
            let follow_active = view.side_model.as_ref().is_none_or(|item| item.follow);
            list = list.child(bound(
                s,
                option(
                    "side-model-follow",
                    "跟随主会话模型",
                    "不改变主会话模型设置",
                    follow_active,
                ),
                "side-model-follow",
                |s, _| {
                    dispatch(
                        s,
                        Action::SetModel {
                            provider: None,
                            model_id: None,
                        },
                    )
                },
            ));
            for model in &view.side_models {
                let key = format!("side-model-{}/{}", model.provider, model.id);
                let active = view.side_model.as_ref().is_some_and(|item| {
                    !item.follow && item.provider == model.provider && item.id == model.id
                });
                let provider = model.provider.clone();
                let id = model.id.clone();
                list = list.child(bound(
                    s,
                    option(&key, &model.name, &format!("{}/{}", model.provider, model.id), active),
                    &key,
                    move |s, _| {
                        dispatch(
                            s,
                            Action::SetModel {
                                provider: Some(provider.clone()),
                                model_id: Some(id.clone()),
                            },
                        )
                    },
                ));
            }
            "侧问独立模型（不影响主会话）"
        }
        SideMenu::Permission => {
            let readonly = view.side_permission != "none";
            list = list
                .child(bound(
                    s,
                    option(
                        "side-permission-readonly",
                        "只读工具",
                        "可使用 read / grep / glob，与主线审批隔离",
                        readonly,
                    ),
                    "side-permission-readonly",
                    |s, _| dispatch(s, Action::SetPermission("readonly")),
                ))
                .child(bound(
                    s,
                    option(
                        "side-permission-none",
                        "纯问答（无工具）",
                        "不向侧问提供任何工具",
                        !readonly,
                    ),
                    "side-permission-none",
                    |s, _| dispatch(s, Action::SetPermission("none")),
                ));
            "侧问独立权限（与主线隔离）"
        }
    };
    let panel = col()
        .key(match menu {
            SideMenu::Model => "side-model-menu",
            SideMenu::Permission => "side-permission-menu",
        })
        .w_full()
        .padding(7.)
        .gap(4.)
        .child(label(heading, 11., 600., p.secondary).px(6.))
        .child(list);
    glass(panel, s.ui.frost(), w, 12., Glass::Popover)
}

fn delete_confirm_body(s: &State, p: Palette, target: &TurnTarget) -> El {
    let topic = s.live.side.current.topic(&target.id);
    let title = topic.map_or("该侧问", |item| item.title.as_str());
    let allowed = writable(s)
        && topic.is_some_and(|item| item.turn == target.turn && item.status() != Status::Running);
    col()
        .w_full()
        .gap(6.)
        .child(label("确认删除侧问历史？", 13., 600., p.ink))
        .child(
            label(
                format!("仅移除「{title}」及其侧问记录，不影响主会话历史。"),
                12.,
                400.,
                p.muted,
            )
            .w_full()
            .wrap(),
        )
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(6.)
                .child(
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .child(label("取消", 12., 500., p.ink)),
                        "side-delete-cancel",
                        "取消",
                        true,
                    )
                    .on_press(cancel_delete),
                )
                .child(bound(
                    s,
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .fill(Color::srgb(if s.ui.dark { 0xb43c44 } else { 0xac4338 }))
                            .child(label("删除", 12., 500., Color::srgb(0xffffff))),
                        "side-delete-confirm-send",
                        "删除",
                        allowed,
                    ),
                    "side-delete-confirm-send",
                    confirm_delete,
                )),
        )
}

fn delete_confirm_inline(s: &State, p: Palette, target: &TurnTarget) -> El {
    col()
        .key("side-delete-confirm")
        .w_full()
        .mt(6.)
        .padding(10.)
        .radius(10.)
        .fill(p.hover)
        .border(1., p.line)
        .child(delete_confirm_body(s, p, target))
}

fn delete_confirm_view(s: &State, p: Palette, target: &TurnTarget) -> El {
    let w = (width(s) - 18.).clamp(0., 304.);
    let dialog = col()
        .key("side-delete-confirm")
        .absolute(width(s) - w - 9., DETAIL_HEAD + 6.)
        .w(w)
        .padding(14.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(delete_confirm_body(s, p, target));
    glass(dialog, s.ui.frost(), w, 12., Glass::Popover)
}

fn confirmation_view(s: &State, p: Palette, confirm: &Confirmation) -> El {
    let topic = s.live.side.current.topic(&confirm.target.id);
    let title = if topic.is_some_and(|item| item.aside) {
        "转交主线"
    } else {
        "注入主线"
    };
    let allowed = writable(s)
        && topic.is_some_and(|t| {
            t.turn == confirm.target.turn && t.transfer.as_ref() == Some(&confirm.text)
        });
    let w = (width(s) - 18.).clamp(0., 304.);
    let dialog = col()
        .key("side-confirm")
        .absolute(width(s) - w - 9., DETAIL_HEAD + 6.)
        .w(w)
        .max_h((s.ui.height - 126.).max(90.))
        .padding(14.)
        .gap(6.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(label(format!("确认{title}？"), 13., 600., p.ink))
        .child(
            label(
                "只将下面这段内容加入主对话，不发送新的主回复。",
                12.,
                400.,
                p.muted,
            )
            .w_full()
            .wrap(),
        )
        .child(
            col()
                .min_h(0.)
                .shrink()
                .max_h(96.)
                .scroll(ScrollSpec::default())
                .radius(6.)
                .fill(p.hover)
                .child(
                    label(&confirm.text, 12., 400., p.ink)
                        .w_full()
                        .px(8.)
                        .py(6.)
                        .wrap_anywhere()
                        .selectable(true),
                ),
        )
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(6.)
                .child(
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .child(label("取消", 12., 500., p.ink)),
                        "side-confirm-cancel",
                        "取消",
                        true,
                    )
                    .on_press(cancel_confirm),
                )
                .child(bound(
                    s,
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .fill(p.ink)
                            .child(label(title, 12., 500., p.stock)),
                        "side-confirm-send",
                        title,
                        allowed,
                    ),
                    "side-confirm-send",
                    inject,
                )),
        );
    glass(dialog, s.ui.frost(), w, 12., Glass::Popover)
}

pub(crate) fn tabs(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let id = view.selected().expect("open side detail has a tab");
    let mut tabs = row()
        .key("side-tabs")
        .shrink()
        .min_w(0.)
        .h(32.)
        .scroll_x()
        .scroll_x_wheel(true)
        .center_y();
    for tab in &view.tabs {
        let key = tab_key(tab);
        let topic = view.topic(tab);
        let name = topic.map_or("新侧问", |t| t.title.as_str());
        let active = tab == id;
        let working = topic.is_some_and(|topic| topic.status() == Status::Running);
        let unsent = view.drafts.get(tab).is_some_and(Draft::has_input);
        let mut item = row()
            .h(28.)
            .min_w(58.)
            .max_w(158.)
            .radius(7.)
            .px(8.)
            .gap(5.)
            .center_y()
            .child(glyph(
                "message",
                14.,
                if active { p.ink } else { p.secondary },
            ))
            .child(
                label(
                    name,
                    12.,
                    if active { 600. } else { 400. },
                    if active { p.ink } else { p.secondary },
                )
                .min_w(0.)
                .shrink()
                .truncate(),
            );
        if active {
            item = item.fill(p.picked);
        }
        if working || unsent {
            item = item.child(el().size(5., 5.).radius(2.5).fill(if working {
                p.secondary
            } else {
                p.active
            }));
        }
        let tab = tab.clone();
        tabs = tabs.child(bound(
            s,
            button(s, item, &key, name, true).role("tab"),
            &key,
            move |s, tx| {
                if !editing(s) {
                    show(s, tx, &tab, false);
                    let ring = crate::shell::keep_ring(tx);
                    tx.focus(tab_key(&tab), ring);
                }
            },
        ));
    }
    row()
        .key("side-title-tabs")
        .min_w(0.)
        .center_y()
        .gap(5.)
        .h_full()
        .child(tabs)
        .child(
            icon(s, p, "side-new", "plus", "新建侧问", !s.read_only)
                .on_press(|s: &mut State, tx: &mut Tx| show(s, tx, NEW, true)),
        )
}

pub(crate) fn drawer(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let id = view.selected().expect("open side detail has a tab");
    let draft = &view.drafts[id];
    let topic = view.topic(id);
    let mut tools = row()
        .w_full()
        .pl(13.)
        .pr(9.)
        .h(DETAIL_HEAD)
        .center_y()
        .gap(1.);
    if let Some(topic) = topic {
        tools = tools.child(
            label(
                if topic.aside { "旁支" } else { "侧问" },
                11.,
                500.,
                p.muted,
            )
            .mr(4.),
        );
    }
    tools = tools.child(
        label(topic.map_or("新侧问", |t| &t.title), 13., 650., p.ink)
            .grow(1.)
            .min_w(0.)
            .mr(4.)
            .truncate(),
    );
    let write = writable(s) && !editing(s);
    if let Some(topic) = topic {
        if topic.status() == Status::Running {
            let target = topic.target();
            tools = tools.child(bound(
                s,
                icon(s, p, "side-stop", "stop", "停止回答", write),
                "side-stop",
                move |s, _| dispatch(s, Action::Stop(target.clone())),
            ));
        } else if topic.status().retryable() {
            let target = topic.target();
            tools = tools.child(bound(
                s,
                icon(
                    s,
                    p,
                    "side-retry",
                    "retry",
                    "重试侧问",
                    write && view.can_ask,
                ),
                "side-retry",
                move |s, _| dispatch(s, Action::Retry(target.clone())),
            ));
        }
        if topic.status() == Status::Complete {
            let inject_title = if topic.aside {
                "转交主线"
            } else {
                "注入主线"
            };
            tools = tools.child(bound(
                s,
                icon(
                    s,
                    if topic.transferred {
                        Palette {
                            secondary: Color::srgb(if s.ui.dark { 0x40dc99 } else { 0x61711a }),
                            ..p
                        }
                    } else {
                        p
                    },
                    "side-inject",
                    if topic.transferred {
                        "check"
                    } else {
                        "arrow-right"
                    },
                    if topic.transferred {
                        "已带回主线"
                    } else {
                        inject_title
                    },
                    write && topic.transfer.is_some(),
                )
                .opacity(
                    if topic.transferred || write && topic.transfer.is_some() {
                        1.
                    } else {
                        0.4
                    },
                ),
                "side-inject",
                ask_confirm,
            ));
            let target = topic.target();
            let copy_id = id.to_owned();
            tools = tools
                .child(bound(
                    s,
                    icon(
                        s,
                        p,
                        "side-branch",
                        "branch",
                        "转为会话分支",
                        write && topic.can_branch,
                    ),
                    "side-branch",
                    move |s, _| dispatch(s, Action::Branch(target.clone())),
                ))
                .child(bound(
                    s,
                    icon(
                        s,
                        p,
                        "side-copy",
                        "copy",
                        "复制当前回答",
                        topic
                            .turns
                            .last()
                            .is_some_and(|t| !t.answer.trim().is_empty()),
                    ),
                    "side-copy",
                    move |s, tx| {
                        if let Some(index) = s
                            .live
                            .side
                            .current
                            .topic(&copy_id)
                            .and_then(|item| item.turns.len().checked_sub(1))
                        {
                            copy(s, tx, &copy_id, index, true);
                        }
                    },
                ));
        }
        if topic.status() != Status::Running {
            let delete_id = id.to_owned();
            tools = tools.child(bound(
                s,
                icon(s, p, "side-delete", "trash", "删除该侧问", write),
                "side-delete",
                move |s, tx| ask_delete(s, tx, &delete_id),
            ));
        }
    }
    tools = tools
        .child(icon(s, p, "side-history", "clock", "查看侧问历史", true).on_press(overview))
        .child(icon(s, p, "side-close", "close", "关闭当前标签", true).on_press(close_tab));
    let mut panel = col()
        .key("side-drawer")
        .w(width(s))
        .h_full()
        .min_h(0.)
        .fill(if s.ui.show_scenery {
            p.chrome.alpha(0.79)
        } else {
            Color::srgb(if s.ui.dark { 0x191b22 } else { 0xf2eadf })
        })
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        // 编辑器默认处理 Escape 时会清除焦点，抽屉必须先处理自己的关闭键。
        .on_key_preview(|s: &mut State, event, tx| event.key == Key::Escape && key(s, event, tx))
        .on_layout_tx(|s: &mut State, _, tx| {
            if compact(s)
                && matches!(tx.focused(), Some("editor" | "stream"))
                && let Some(id) = s.live.side.current.selected()
            {
                tx.focus(
                    if s.read_only {
                        tab_key(id)
                    } else {
                        editor_key(id)
                    },
                    false,
                );
            }
            tx.live_only();
        })
        .child(tools)
        .child(reader(s, p, id, draft, topic))
        .child(composer(s, p, id, draft));
    if let Some(target) = &view.delete_confirm {
        panel = panel
            .child(
                el().key("side-confirm-shade")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .fill(if s.ui.dark {
                        Color::srgb(0x03050b).alpha(0.31)
                    } else {
                        Color::srgb(0x2b2216).alpha(0.11)
                    })
                    .on_press(cancel_delete),
            )
            .child(delete_confirm_view(s, p, target));
    }
    if let Some(confirm) = &view.confirm {
        panel = panel
            .child(
                el().key("side-confirm-shade")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .fill(if s.ui.dark {
                        Color::srgb(0x03050b).alpha(0.31)
                    } else {
                        Color::srgb(0x2b2216).alpha(0.11)
                    })
                    .on_press(cancel_confirm),
            )
            .child(confirmation_view(s, p, confirm));
    }
    panel
}
