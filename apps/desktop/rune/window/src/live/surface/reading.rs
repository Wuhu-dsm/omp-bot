//! 只排版当前视口附近的原始消息。行键来自同一份 TSP 索引。
use super::{Line, State, index, rich};
use crate::{
    controls, conversation,
    shell::{action, label},
    skin::{glyph, palette},
};
use rune::{El, GrowthSpec, Key, KeyEvent, Tx, WakeKey, col, row, text};

pub(crate) fn rich_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.live.is_client()
        || s.show_approval
        || s.ui.modal()
        || s.draft.is_composing()
        || !ev.mods.ctrl
        || ev.mods.alt
        || ev.mods.logo
        || ev.mods.shift
        || tx.key_repeat()
    {
        return false;
    }
    if matches!(ev.key, Key::Command('t' | 'T'))
        || matches!(&ev.key, Key::Text(t) if t.eq_ignore_ascii_case("t") || t == "\u{14}")
    {
        let timeline = &mut s.live.timeline;
        timeline.folds.toggle_all(&timeline.rows.borrow());
        return true;
    }
    false
}

fn copy_button(s: &State, i: usize, user: bool) -> El {
    let p = palette(s.ui.dark);
    let key = s.live.timeline.index.key(i).unwrap_or_default().to_owned();
    let done = s.ui.copying.as_ref().is_some_and(|(done, _)| *done == key);
    let side = if user { 24. } else { 28. };
    let icon = if done {
        glyph("check", 14., p.cyan)
    } else {
        glyph("copy", 14., p.secondary).group_color(p.ink)
    };
    action(
        s,
        row()
            .key(format!("copy-{i}"))
            .radius(6.)
            .size(side, side)
            .center()
            .hover_group(),
        if done {
            "已复制"
        } else if user {
            "复制消息"
        } else {
            "复制回复"
        },
    )
    .child(icon)
    .on_press(move |s: &mut State, tx: &mut Tx| {
        let timeline = &s.live.timeline;
        let rows = timeline.rows.borrow();
        let Some(i) = timeline.index.mounted(&key) else {
            return;
        };
        let Some(Line::User(_, body, _) | Line::Answer(body)) = rows.get(i) else {
            return;
        };
        let raw = if let Some(source) = timeline.sources.get(&i) {
            rows.iter()
                .enumerate()
                .filter_map(|(n, row)| match row {
                    Line::Answer(part)
                        if timeline
                            .sources
                            .get(&n)
                            .is_some_and(|v| v.owner == source.owner) =>
                    {
                        Some(part.as_str())
                    }
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("\n\n")
        } else {
            body.to_owned()
        };
        let root = s.ui.current.clone();
        let key = key.clone();
        tx.copy_then(raw, move |s: &mut State, result, tx| {
            if s.ui.current != root {
                return;
            }
            if result.is_ok() {
                let due = tx.clock() + 1.6;
                s.ui.copying = Some((key, due));
                tx.wake_at_key(WakeKey::new(0x434f5059), due);
            } else {
                s.live.notice = "未能写入剪贴板，请重试。".into();
            }
        });
    })
}

fn question(
    s: &State,
    i: usize,
    key: &str,
    body: &str,
    pills: &[std::ops::Range<usize>],
) -> El {
    let p = palette(s.ui.dark);
    let row_key = s.live.timeline.index.key(i).unwrap_or_default().to_owned();
    let mark = crate::shell::reading_highlight(s, &row_key, body);
    let can_edit = controls::active(s)
        && !s.show_approval
        && s.draft.text.is_empty()
        && !s.draft.is_composing();
    let edit = action(
        s,
        row()
            .key(format!("edit-{i}"))
            .size(24., 24.)
            .center()
            .radius(6.)
            .hover_group(),
        "将消息放入输入框编辑",
    )
    .disabled(!can_edit)
    .opacity(if can_edit { 1. } else { 0.42 })
    .child(glyph("pencil", 14., p.secondary).group_color(p.ink))
    .on_press(move |s: &mut State, tx: &mut Tx| {
        if !controls::active(s)
            || s.show_approval
            || !s.draft.text.is_empty()
            || s.draft.is_composing()
        {
            return;
        }
        let t = &s.live.timeline;
        let rows = t.rows.borrow();
        if let Some(Line::User(_, body, _)) = t.index.mounted(&row_key).and_then(|i| rows.get(i)) {
            let _ = s.draft.paste(body);
            tx.focus("editor", false);
        }
    });
    let mut message = col()
        .key(format!("line-{i}"))
        .w_full()
        .items_end()
        .hover_group()
        .child(conversation::marked_bubble(s, key, body, mark, pills));
    if let Some(links) = crate::live::links::message_links(s, i) {
        message = message.child(links);
    }
    message.child(
        row()
            .gap(2.)
            .h(24.)
            .mt(4.)
            .mb(4.)
            .center_y()
            .group_opacity(0., 1.)
            .child(copy_button(s, i, true))
            .child(edit),
    )
}

fn receipt(s: &State, i: usize) -> El {
    let p = palette(s.ui.dark);
    let key = s.live.timeline.index.key(i).unwrap_or_default();
    let vote = |up: bool| {
        let key = key.to_owned();
        let selected = s.ui.feedback.get(&key) == Some(&up);
        let name = if up { "thumb-up" } else { "thumb-down" };
        let mut button = row()
            .key(format!("{name}-{i}"))
            .size(28., 28.)
            .center()
            .radius(6.)
            .hover_group();
        let icon = if selected {
            button = button.fill(p.active.alpha(0.14));
            glyph(
                if up {
                    "thumb-up-fill"
                } else {
                    "thumb-down-fill"
                },
                14.,
                p.active,
            )
        } else {
            glyph(name, 14., p.secondary).group_color(p.ink)
        };
        action(
            s,
            button,
            if up {
                "点赞 · 仅在当前窗口标记"
            } else {
                "点踩 · 仅在当前窗口标记"
            },
        )
        .preserve_focus_on_press(true)
        .child(icon)
        .on_press(move |s: &mut State| {
            if s.ui.feedback.get(&key) == Some(&up) {
                s.ui.feedback.remove(&key);
            } else {
                s.ui.feedback.insert(key.clone(), up);
            }
        })
    };
    let fork = action(
        s,
        row()
            .key(format!("branch-{i}"))
            .size(28., 28.)
            .center()
            .radius(6.),
        "从此处分支需要 OMP 的会话分支入口",
    )
    .disabled(true)
    .opacity(0.42)
    .child(glyph("branch", 14., p.secondary));
    row()
        .key(format!("receipt-{i}"))
        .h(28.)
        .mt(6.)
        .center_y()
        .gap(2.)
        .child(copy_button(s, i, false))
        .child(vote(true))
        .child(vote(false))
        .child(fork)
}

fn body_content(s: &State, i: usize, mounted: bool, key: &str, body: &str) -> El {
    let p = palette(s.ui.dark);
    let mark = crate::shell::reading_highlight(s, key, body);
    let source = if mounted {
        s.live.timeline.sources.get(&i)
    } else {
        None
    };
    let stream = source.is_some_and(|m| m.stream);
    if !stream
        && !body.contains([
            '\n', '*', '[', '_', '`', '<', '#', '~', '|', '$', '\\', '>', ':', '@', '.',
        ])
        && !body.starts_with("- ")
        && (!mounted || super::message_link_refs(s, i).is_none_or(|links| links.is_empty()))
    {
        text(body.to_owned())
            .color(p.ink)
            .font(conversation::message_font())
            .wrap_anywhere()
            .selectable(true)
            .key("raw-body")
            .text_highlights(mark.map(|range| {
                rune::TextHighlight::new(range, p.cyan.alpha(0.25)).key(crate::shell::READING_HIT)
            }))
    } else {
        let md = rich::markdown(s, stream, source.map(|m| m.key(body.len()))).highlights(mark.map(
            |range| {
                (
                    range,
                    rune_kit_core::markdown::Highlight::current().key(crate::shell::READING_HIT),
                )
            },
        ));
        let md = if mounted {
            crate::live::links::decorate(s, i, md)
        } else {
            crate::live::links::decorate_archive(s, i, md)
        };
        let inset = s.conversation_inset();
        let style = conversation::markdown_style(s).text_width(s.conversation_width() - 2. * inset);
        // 仅缩进卡内的横向视口。不能用 s.far 来切换，否则翻页会改变可滚动范围。
        let gutter = (conversation::BOTTOM_CLEARANCE - inset).max(0.);
        md.code_frame(move |card, _| card.pr(gutter))
            .code_frame_key(gutter.to_bits())
            .render_str(&style, body)
            .selection_group(false)
            .key(source.map_or("markdown-body", |m| m.id.as_str()))
    }
}

fn answer(s: &State, i: usize, body: &str, finished: bool) -> El {
    let key = s.live.timeline.index.key(i).unwrap_or_default();
    let block = col()
        .key(format!("line-{i}"))
        .w_full()
        .child(body_content(s, i, true, key, body));
    if finished {
        block.child(receipt(s, i))
    } else {
        block
    }
}

fn mounted(s: &State, i: usize) -> El {
    let rows = s.live.timeline.rows.borrow();
    let p = palette(s.ui.dark);
    match &rows[i] {
        Line::Message(message) => super::messages::render(s, i, message),
        Line::Gallery(pictures) => crate::dock::file_gallery(s, i, pictures),
        Line::FileMention(path, detail) => row()
            .key(format!("line-{i}"))
            .w_full()
            .center_y()
            .gap(6.)
            .child(glyph("file-text", 13., p.secondary))
            .child(
                text(path.as_str())
                    .grow(1.)
                    .min_w(0.)
                    .truncate()
                    .color(p.ink),
            )
            .child(text(detail.as_str()).color(p.secondary)),
        Line::User(key, body, pills) => question(s, i, key, body, pills),
        Line::Answer(body) => answer(
            s,
            i,
            body,
            s.live.timeline.sources.get(&i).map_or_else(
                || match rows[i + 1..]
                    .iter()
                    .find(|row| !matches!(row, Line::Gallery(_) | Line::FileMention(..)))
                {
                    Some(Line::User(..)) => true,
                    None => !controls::stopping(s),
                    _ => false,
                },
                |source| {
                    source.tail
                        && !source.stream
                        && (!controls::stopping(s)
                            || rows[i + 1..].iter().any(|r| matches!(r, Line::User(..))))
                },
            ),
        ),
        Line::Item(title, body) => super::messages::card(s, i, title, body, None),
        Line::Thinking(part) => super::messages::thought(s, i, part),
        Line::Diagnostic(request) => super::messages::diagnostic(s, i, request),
        Line::Rich(block) => block.render(s, i),
    }
}

pub(crate) fn render(s: &State) -> El {
    let p = palette(s.ui.dark);
    let t = &s.live.timeline;
    let count = index::count(s);
    let mut chat = col()
        .key("turns")
        .w_full()
        .px(s.conversation_inset())
        .child(
            col()
                .key("reading-rows")
                .w_full()
                .selection_group(true)
                .caret_browsing(true)
                .instant_changes()
                .growth(GrowthSpec::default())
                .virtual_rows_key_with(
                    count,
                    126.,
                    |s: &State, i, emit| {
                        let index = &s.live.timeline.index;
                        let archive = &index.archive.rows;
                        if let Some(row) = archive.get(i) {
                            emit(&row.key);
                        } else if let Some(key) = index.key(i - archive.len()) {
                            emit(key);
                        }
                    },
                    |s: &State, i| {
                        let t = &s.live.timeline;
                        let archive = &t.index.archive.rows;
                        let (user, content) = if let Some(row) = archive.get(i) {
                            let user = row.author == index::Author::User;
                            (
                                user,
                                if user {
                                    let bubble = conversation::marked_bubble(
                                        s,
                                        &format!("bubble-{}", row.key),
                                        &row.body,
                                        crate::shell::reading_highlight(s, &row.key, &row.body),
                                        &[],
                                    );
                                    col()
                                        .w_full()
                                        .child(bubble)
                                        .children(crate::live::links::archived_message_links(s, i))
                                        .pb(conversation::MESSAGE_GAP)
                                } else {
                                    body_content(s, i, false, &row.key, &row.body)
                                },
                            )
                        } else {
                            let j = i - archive.len();
                            (matches!(t.rows.borrow()[j], Line::User(..)), mounted(s, j))
                        };
                        let mut slot = col()
                            .w_full()
                            .pt(if user && i > 0 {
                                conversation::MESSAGE_GAP
                            } else {
                                0.
                            })
                            .child(col().key("reading-content").w_full().child(content));
                        if let Some(j) = i.checked_sub(archive.len()) {
                            if t.reveal_end == Some(j) {
                                slot =
                                    slot.child(rune::el().key("reveal-end").size(1., 0.).inert());
                            }
                            if t.index.tail.contains(j) {
                                let key = t.index.key(j).unwrap_or_default().to_owned();
                                slot = slot.on_layout_tx(move |s: &mut State, rect, tx| {
                                    let target = tail_target(s);
                                    let index = &mut s.live.timeline.index;
                                    let prev = index.tail.measured().unwrap_or(0.);
                                    if !index.mounted(&key).is_some_and(|slot| index.tail.contains(slot))
                                        || !index.tail.measure(&key, rect[3])
                                    {
                                        tx.live_only();
                                        return;
                                    }
                                    let now = index.tail.measured().unwrap_or(0.);
                                    if index.tail_room_active() && prev > 0. && prev < target && now >= target {
                                        let resume_follow = !index.tail.manual_scroll();
                                        index.tail.disarm_room();
                                        if resume_follow {
                                            tx.scroll_to_bottom_instant("stream");
                                        }
                                    }
                                });
                            }
                        }
                        slot
                    },
                )
                .virtual_rows_version(t.index.prefix)
                .virtual_rows_append_only()
                .virtual_document_copy(t.index.revision, index::clipboard(t)),
        );
    let mut footer = col().key("latest").frame_motion(rune::Anim::INSTANT).w_full();
    if let Some(retry) = crate::live::queue::retry(s) {
        footer = footer.child(row().mt(8.).child(retry));
    }
    for chip in &t.chips {
        footer = footer.child(
            row()
                .px(12.)
                .py(7.)
                .radius(13.)
                .fill(p.picked)
                .child(label(chip, 13., 500., p.secondary).wrap()),
        );
    }
    let measured = if t.index.tail_room_active() {
        Some(t.index.tail_measured().unwrap_or(0.))
    } else {
        t.index.tail_measured()
    };
    if let Some(height) = measured {
        let room = (tail_target(s) - height).max(0.);
        footer = footer.min_h(room);
    }
    chat = chat.child(footer);
    chat
}

pub(crate) fn observe_tail_scroll(s: &mut State, pos: rune::ScrollPos) {
    s.live.timeline.index.observe_tail_scroll(pos);
}

pub(crate) fn tail_stop_key(s: &State) -> &str {
    s.live.timeline.index.tail_stop_key(tail_target(s))
}

pub(crate) fn tail_target(s: &State) -> f32 {
    let padding = if s.conversation_width() <= 640. {
        24.
    } else {
        32.
    };
    (s.ui.stream_height - padding).max(0.)
}
