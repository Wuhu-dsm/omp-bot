//! 编号卡只呈现本次请求提供的选择。折叠、焦点和选择留在当前窗口。
use super::{actionable, caption, mix, srgb, tween};
use crate::{
    State,
    controls::{self, approval_key, fold, options, pick, selected, submit},
    skin::{glyph, palette},
};
use rune::{Color, El, ScrollSpec, Shadow, Transition, Tx, col, el, row, text};

pub fn approval(s: &State) -> El {
    // 审批卡沿用锁定版的选中、悬停与禁用色，不随阅读区换肤。
    let c = Color::srgb;
    let p = if s.ui.dark {
        crate::skin::Palette {
            ink: c(0xf5effa),
            secondary: c(0xb9adc9),
            hover: c(0xff60b8).alpha(0.09),
            popover: c(0x170e29),
            line: c(0xff80ce).alpha(0.13),
            border: c(0xff80ce).alpha(0.19),
            violet: c(0xb25cff),
            ..palette(true)
        }
    } else {
        crate::skin::Palette {
            ink: c(0x1b1322),
            secondary: c(0x58465d),
            hover: c(0xf43f7f).alpha(0.06),
            popover: c(0xfffaf8),
            line: c(0x944062).alpha(0.11),
            border: c(0x944062).alpha(0.16),
            violet: c(0x9353f4),
            ..palette(false)
        }
    };
    let active = controls::active(s);
    let folded = s.choice.folded;
    let short = s.ui.height <= 660.;
    let narrow = s.column_width() <= 560.;
    let inset = if narrow { 6. } else { 8. };
    let size = if short || narrow { 14. } else { 15. };
    let title = s.sample["prompt"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| {
            s.sample["file"]
                .as_str()
                .map(|path| format!("允许写入 {path} 吗？"))
        })
        .unwrap_or_else(|| "是否允许本次操作？".to_owned());
    let mut heading = text(title)
        .font(crate::skin::font(size, 500.).lh(size * 1.52))
        .color(p.ink)
        .min_w(0.)
        .shrink()
        .grow(1.);
    heading = if folded {
        heading.truncate_fade()
    } else {
        heading.wrap_anywhere()
    };
    let label = if folded { "展开" } else { "收起" };
    let mut toggle = actionable(
        s,
        row()
            .key("fold")
            .label(label)
            .help(label)
            .size(if narrow { 26. } else { 28. }, 28.)
            .radius(14.)
            .center()
            .hover_fill(p.hover),
        true,
    )
    .on_press(fold)
    .child(
        glyph("chevron-down", 16., p.secondary)
            .rotate(if folded { std::f32::consts::PI } else { 0. })
            .rotate_motion(tween(s, 0.16)),
    );
    if !folded && !short {
        toggle = toggle.group_opacity(0., 1.);
    }
    let header = row()
        .key("approval-header")
        .w_full()
        .min_h(if folded || short { 32. } else { 38. })
        .pt(if folded || short { 0. } else { 2. })
        .pb(if folded {
            0.
        } else if short {
            3.
        } else {
            6.
        })
        .pl(inset)
        .pr(2.)
        .gap(inset)
        .center_y()
        .child(
            el().size(17., 17.)
                .child(glyph("square-terminal", 17., p.ink))
                .child(
                    el().absolute(12., -1.)
                        .size(5., 5.)
                        .radius(2.5)
                        .fill(p.violet),
                ),
        )
        .child(heading)
        .child(toggle);
    let mut entry = Transition::offset(0., 7.);
    entry.insertion.opacity = 0.3;
    let mut card = col()
        .key("approval")
        .frame_motion(rune::Anim::INSTANT)
        .w_full()
        .min_h(0.)
        .max_h((s.ui.height * 0.57).min(460.))
        .px(8.)
        .pt(if short || folded { 5. } else { 7. })
        .pb(if short || folded { 5. } else { 8. })
        .radius(if folded {
            16.
        } else if short || narrow {
            18.
        } else {
            22.
        })
        .border(1., p.border)
        .fill(p.popover.alpha(if s.ui.dark { 0.82 } else { 0.9 }))
        .backdrop_blur(if s.ui.dark { 16. } else { 10. })
        .box_shadow(Shadow {
            y: 3.,
            blur: 18.,
            spread: -6.,
            color: Color::BLACK.alpha(if s.ui.dark { 0.32 } else { 0.09 }),
            ..Default::default()
        })
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::asymmetric(entry, Transition::identity())
        })
        .transition_motion(
            if s.ui.reduced {
                rune::Anim::INSTANT
            } else {
                rune::Curve::tween(0.19, rune::Easing::cubic(0.2, 0.76, 0.25, 1.)).into()
            },
            rune::Anim::INSTANT,
        )
        .focusable(active)
        .hover_group()
        .focus_ring(0., 0., Color::TRANSPARENT)
        .on_mount(|s: &mut State, tx: &mut Tx| {
            if controls::active(s) {
                tx.focus("approval", true);
            }
        })
        .on_key_preview(approval_key)
        .child(header);
    if folded {
        return card;
    }
    let current = selected(s);
    let mut list = col()
        .key("approval-options")
        .w_full()
        .min_h(0.)
        .shrink()
        .scroll(ScrollSpec {
            stick_bottom: false,
        })
        .gap(if short { 1. } else { 2. });
    // dev 单题卡将最后一项与提交键并排，窄窗改为上下两行。
    let count = options(s).count();
    let mut actions = if narrow {
        col().gap(5.)
    } else {
        row().gap(8.).center_y()
    };
    for (i, (action, caption_text)) in options(s).enumerate() {
        let chosen = current == Some(i);
        let tone = if chosen { p.ink } else { p.secondary };
        let row_size = if s.column_width() <= 360. {
            13.
        } else if narrow {
            13.5
        } else {
            size
        };
        let mut option = actionable(
            s,
            row()
                .key(action)
                .label(caption_text)
                .w_full()
                .center_y()
                .min_h(if short { 29. } else { 33. })
                .px(inset)
                .py(if short { 3. } else { 4. })
                .gap(8.)
                .radius(13.)
                .hover_group(),
            active,
        )
        .child(
            el().size(18., 18.)
                .center()
                .radius(5.)
                .fill(p.ink.alpha(0.07))
                .child(caption((i + 1).to_string(), 12.5, 500., tone)),
        )
        .child(
            caption(caption_text, row_size, 400., tone)
                .group_color(p.ink)
                .wrap(),
        );
        if chosen {
            option = option
                .fill(mix(p.popover, p.ink, if s.ui.dark { 0.085 } else { 0.063 }))
                .border(1., p.line);
        } else if active {
            option = option.hover_fill(p.hover).press_fill(p.hover);
        }
        if active {
            if let Some(id) = s.sample["actions"][action].as_str() {
                option = super::bound_press(option, id, move |s, _, _| pick(s, i));
            }
        } else {
            option = option.opacity(0.46);
        }
        if i + 1 == count {
            actions = actions.child(if narrow {
                option
            } else {
                option.shrink().min_w(0.)
            });
        } else {
            list = list.child(option);
        }
    }
    card = card.child(list);
    let enabled = active && current.is_some();
    let accent = Color::srgb(if s.ui.dark { 0x7953dc } else { 0x6544cf });
    let tone = if s.ui.dark && !enabled {
        Color::srgb(0xd9cff9)
    } else {
        Color::WHITE
    };
    let mut button = actionable(
        s,
        row()
            .key("submit")
            .label("提交")
            .center()
            .min_w(if short { 74. } else { 84. })
            .h(if short { 29. } else { 32. })
            .radius(16.)
            .pl(16.)
            .pr(12.)
            .gap(6.),
        enabled,
    )
    .child(caption("提交", if narrow { 13. } else { size }, 500., tone))
    .child(glyph("corner-down-left", 12., tone.alpha(0.64)));
    button = if enabled {
        button
            .fill(accent)
            .hover_fill(srgb(accent, |_, v| v * 1.09))
            .press_fill(srgb(accent, |_, v| v * 0.92))
            .shadow(1., 3., Color::BLACK.alpha(0.12))
            .on_press(|s: &mut State, tx: &mut Tx| {
                if tx.press_clicks() < 2 {
                    submit(s);
                }
            })
    } else {
        button.fill(mix(p.popover, accent, if s.ui.dark { 0.46 } else { 0.62 }))
    };
    card.child(
        actions
            .key("approval-actions")
            .w_full()
            .justify_end()
            .pt(2.)
            .child(if narrow {
                row().w_full().justify_end().child(button)
            } else {
                button
            }),
    )
}
