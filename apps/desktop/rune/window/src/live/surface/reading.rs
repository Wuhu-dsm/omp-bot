//! 按 TSP 的角色分组排版。最新一轮至少占满阅读区，滚轮可向上查看过往轮次。
use super::{Line, State};
use crate::{
    controls, conversation,
    shell::{action, label},
    skin::{glyph, palette},
};
use rune::{Color, El, Tx, WakeKey, col, row, text};
use rune_kit_core::{Markdown, MarkdownStyle};

fn copy_button(s: &State, i: usize, user: bool) -> El {
    let p = palette(s.ui.dark);
    let done = s.ui.copying.is_some_and(|(index, _)| index == i);
    let side = if user { 24. } else { 32. };
    action(
        s,
        row()
            .key(format!("copy-{i}"))
            .radius(6.)
            .size(side, side)
            .center(),
        if done {
            "已复制"
        } else if user {
            "复制消息"
        } else {
            "复制回复"
        },
    )
    .child(glyph(
        if done { "check" } else { "copy" },
        if user { 15. } else { 16. },
        if done { p.cyan } else { p.ink },
    ))
    .on_press(move |s: &mut State, tx: &mut Tx| {
        let Some(Line::User(_, body) | Line::Answer(body)) = s.live.timeline.rows.get(i) else {
            return;
        };
        let root = s.ui.current.clone();
        tx.copy_then(body.clone(), move |s: &mut State, result, tx| {
            if s.ui.current != root {
                return;
            }
            if result.is_ok() {
                let due = tx.clock() + 1.6;
                s.ui.copying = Some((i, due));
                tx.wake_at_key(WakeKey::new(0x434f5059), due);
            } else {
                s.live.notice = "未能写入剪贴板，请重试。".into();
            }
        });
    })
}

fn question(s: &State, i: usize, key: &str, body: &str) -> El {
    let p = palette(s.ui.dark);
    let compact = s.ui.stage() <= 640.;
    let edit = action(
        s,
        row()
            .key(format!("edit-{i}"))
            .size(24., 24.)
            .center()
            .radius(6.),
        "将消息放入输入框编辑",
    )
    .disabled(
        !controls::active(s)
            || s.show_approval
            || !s.draft.text.is_empty()
            || s.draft.is_composing(),
    )
    .child(glyph("pencil", 15., p.ink))
    .on_press(move |s: &mut State, tx: &mut Tx| {
        if !controls::active(s)
            || s.show_approval
            || !s.draft.text.is_empty()
            || s.draft.is_composing()
        {
            return;
        }
        if let Some(Line::User(_, body)) = s.live.timeline.rows.get(i) {
            let _ = s.draft.paste(body);
            tx.focus("editor", false);
        }
    });
    col()
        .key(format!("line-{i}"))
        .w_full()
        .items_end()
        .hover_group()
        .child(conversation::bubble(s, key, body))
        .child(
            row()
                .gap(4.)
                .mt(if controls::stopping(s) { 0. } else { 13. })
                .h(24.)
                .group_opacity(0., 1.)
                .child(copy_button(s, i, true))
                .child(edit),
        )
        .mb(if compact { 4. } else { 8. })
}

fn receipt(s: &State, i: usize) -> El {
    let p = palette(s.ui.dark);
    let vote = |up: bool| {
        let selected = s.ui.feedback.get(&i) == Some(&up);
        let icon = if up { "thumb-up" } else { "thumb-down" };
        action(
            s,
            row()
                .key(format!("{icon}-{i}"))
                .size(32., 32.)
                .center()
                .radius(6.),
            if up {
                "点赞 · 仅在当前窗口标记"
            } else {
                "点踩 · 仅在当前窗口标记"
            },
        )
        .child(glyph(icon, 16., if selected { p.violet } else { p.ink }))
        .on_press(move |s: &mut State| {
            if selected {
                s.ui.feedback.remove(&i);
            } else {
                s.ui.feedback.insert(i, up);
            }
        })
    };
    let fork = action(
        s,
        row()
            .key(format!("branch-{i}"))
            .size(32., 32.)
            .center()
            .radius(6.),
        "从此处分支需要 OMP 的会话分支入口",
    )
    .disabled(true)
    .child(glyph("branch", 16., p.ink));
    row()
        .key(format!("receipt-{i}"))
        .h(32.)
        .mt(17.)
        .ml(-7.)
        .center_y()
        .gap(2.)
        .child(copy_button(s, i, false))
        .child(vote(true))
        .child(vote(false))
        .child(fork)
}

fn answer(s: &State, i: usize, body: &str, finished: bool) -> El {
    let p = palette(s.ui.dark);
    let content = if body.contains(['\n', '*', '[', '_', '`', '<', '#', '~', '|', '$', '\\', '>'])
        || body.starts_with("- ")
    {
        Markdown::new(body)
            .selectable(true)
            .copy_source(true)
            .render(&MarkdownStyle::neutral(s.ui.dark))
    } else {
        text(body.to_owned())
            .color(p.ink)
            .font(crate::skin::font(15., 400.).lh(super::effects::LINE_HEIGHT))
            .wrap_anywhere()
            .text_shadow(
                0.,
                1.,
                4.,
                if s.ui.dark {
                    Color::BLACK.alpha(0.8)
                } else {
                    Color::WHITE.alpha(0.88)
                },
            )
            .selectable(true)
    };
    let block = col().key(format!("line-{i}")).w_full().child(content);
    if finished {
        block.child(receipt(s, i))
    } else {
        block
    }
}

pub(crate) fn render(s: &State) -> El {
    let p = palette(s.ui.dark);
    let pad = 36.;
    let mut chat = col()
        .key("turns")
        .w_full()
        .px(s.ui.stream_inset())
        .py(pad)
        .gap(54.);
    let rows = &s.live.timeline.rows;
    let mut turn = col().w_full();
    for (i, line) in rows.iter().enumerate() {
        let elem = match line {
            Line::User(key, body) => {
                if i > 0 {
                    chat = chat.child(turn);
                    turn = col().w_full();
                }
                question(s, i, key, body)
            }
            Line::Answer(body) => answer(
                s,
                i,
                body,
                matches!(rows.get(i + 1), Some(Line::User(..)))
                    || (i + 1 == rows.len() && !controls::stopping(s)),
            ),
            Line::Item(title, description) => {
                let mut card = col()
                    .key(format!("line-{i}"))
                    .w_full()
                    .padding(13.)
                    .gap(6.)
                    .radius(14.)
                    .mb(8.)
                    .fill(p.popover.alpha(0.68))
                    .border(1., p.border)
                    .child(label(title, 14., 600., p.ink));
                if !description.is_empty() {
                    card = card.child(
                        label(description, 14., 400., p.secondary)
                            .wrap_anywhere()
                            .selectable(true),
                    );
                }
                card
            }
        };
        turn = turn.child(elem);
        if s.live.timeline.reveal_end == Some(i) {
            turn = turn.child(rune::el().key("reveal-end").size(1., 0.).inert());
        }
    }
    for chip in &s.live.timeline.chips {
        turn = turn.child(
            row()
                .px(12.)
                .py(7.)
                .radius(13.)
                .fill(p.picked)
                .child(label(chip, 13., 500., p.secondary).wrap()),
        );
    }
    chat.child(
        col()
            .key("latest")
            .w_full()
            .min_h((s.ui.stream_height - pad * 2.).max(0.))
            .child(turn.on_layout_tx(|s: &mut State, rect, tx| {
                if (s.ui.ink_bottom - rect[3]).abs() > 0.01 {
                    s.ui.ink_bottom = rect[3];
                } else {
                    tx.live_only();
                }
            })),
    )
}
