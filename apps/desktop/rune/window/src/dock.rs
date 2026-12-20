//! 停驻卡和输入器只消费本次 TSP 表面。尺寸、主题、过渡取自 dev 的 composer 与 dock。
mod approval;
mod completion;
mod files;
pub(crate) use completion::completion_key;
pub(crate) use files::{attach, can_attach};
mod picker;

use crate::State;
use crate::controls::{self, editor_key, send, stopping};
use crate::skin::{Palette, glyph, palette};
pub use approval::approval;
pub(crate) use picker::{Menu, close_unclaimed_picker, dismiss, menu_open};
use rune::{Anim, Color, Cursor, Curve, Easing, El, Shadow, Tx, col, el, row, text, text_input};

pub(crate) fn tween(s: &State, seconds: f32) -> Anim {
    if s.ui.reduced {
        Anim::INSTANT
    } else {
        Curve::tween(seconds, Easing::cubic(0.4, 0., 0.2, 1.)).into()
    }
}

fn caption(value: impl Into<String>, size: f32, weight: f32, color: Color) -> El {
    text(value.into())
        .font(crate::skin::font(size, weight).lh(20.))
        .color(color)
}

fn actionable(s: &State, item: El, enabled: bool) -> El {
    let item = item.role("button");
    if !enabled {
        return item.cursor(Cursor::Default).disabled(true);
    }
    let motion = tween(s, 0.14);
    item.cursor(Cursor::Pointer)
        .focusable(true)
        .focus_ring(2., -2., palette(s.ui.dark).violet)
        .hover_motion(motion, motion)
        .press_motion(motion, motion)
}

/// 刷新列表会复用行号。按下/释放必须始终命中同一会话的同一项。
pub(crate) fn bound_press(
    button: El,
    id: &str,
    action: impl Fn(&mut State, &mut Tx, &str) + 'static,
) -> El {
    let item = std::rc::Rc::<str>::from(id);
    let pressed = item.clone();
    button
        .on_pressing_change(move |s: &mut State, down, tx| {
            if down {
                s.controls.pressed_item = Some((s.ui.current.clone(), pressed.to_string()));
            }
            tx.live_only();
        })
        .on_press(move |s: &mut State, tx: &mut Tx| {
            if tx.press_clicks() == 0
                || s.controls
                    .pressed_item
                    .take()
                    .is_some_and(|(root, id)| root == s.ui.current && id == item.as_ref())
            {
                action(s, tx, &item);
            }
        })
}

/// CSS 的 color-mix、brightness 和 contrast 使用 sRGB 通道。
fn srgb(c: Color, transform: impl Fn(usize, f32) -> f32) -> Color {
    let channels = c.alpha(1.).premul_srgb(1.);
    let byte = |i| (transform(i, channels[i]).clamp(0., 1.) * 255.).round() as u8;
    Color::srgb_u8(byte(0), byte(1), byte(2)).alpha(c.a)
}

fn mix(a: Color, b: Color, amount: f32) -> Color {
    let end = b.alpha(1.).premul_srgb(1.);
    srgb(a, |i, start| start + (end[i] - start) * amount)
}

fn editor(s: &State, p: &Palette) -> El {
    let short = s.ui.height <= 510.;
    let line = if short { 22. } else { 24. };
    let min = if short { 24. } else { 29. };
    let max = if short {
        44.
    } else if s.ui.height <= 660. {
        72.
    } else {
        (s.ui.height * 0.28).min(168.)
    };
    let field = col()
        .w_full()
        .min_h(min)
        .max_h(max)
        .child_exit_motion(Anim::INSTANT);
    let font = crate::skin::font(15., 400.).lh(line);
    let placeholder = mix(p.secondary, p.muted, 0.4).alpha(0.92);
    #[cfg(feature = "native")]
    let blocked = crate::live::surface::editor_blocked(s);
    #[cfg(not(feature = "native"))]
    let blocked = false;
    if s.read_only || blocked {
        let (value, color) = if s.draft.text.is_empty() {
            ("当前窗口只读", placeholder)
        } else {
            (s.draft.text.as_str(), p.secondary)
        };
        return field.px(7.).clip_y().child(
            text(value.to_owned())
                .font(font)
                .color(color)
                .wrap()
                .selectable(true),
        );
    }
    let input = text_input(&s.draft, font)
        .key("editor")
        .label("输入任务")
        .placeholder("描述你的任务…", placeholder)
        .cursor(Cursor::Text)
        .caret_color(p.violet)
        .px(7.)
        .color(p.ink)
        .w_full()
        .min_h(min)
        .wrap()
        .focus_ring(0., 0., Color::TRANSPARENT)
        .on_edit(|s: &mut State| &mut s.draft)
        .on_input_change(completion::reset)
        .on_input_selection(completion::reset)
        .on_key_preview(editor_key)
        .on_input_press(|_s: &mut State, _, _| {
            #[cfg(feature = "native")]
            if !_s.controls.editor_focus {
                crate::live::viewport::focus(_s);
            }
            false
        })
        .on_focus_change(|s: &mut State, focus, tx: &mut Tx| {
            s.controls.editor_focus = focus;
            if !focus {
                s.controls.editor.clear_transient();
            }
            tx.motion_curve(tween(s, 0.16));
        });
    field.child(rune::auto_grow(input, 1, 7).max_h(max))
}

fn primary(s: &State, p: &Palette) -> El {
    let stop = stopping(s);
    let composing = s.draft.is_composing();
    let enabled = controls::can_send(s);
    let hint = if stop { "停止本轮" } else { "发送" };
    let key = if stop {
        "Esc"
    } else if s.draft.return_inserts_newline() {
        "Ctrl+Enter"
    } else {
        "Enter"
    };
    let mut button = row()
        .key(if s.read_only {
            "readonly-action"
        } else {
            "send"
        })
        .label(hint)
        .size(32., 32.)
        .ml(if s.column_width() <= 400. { 2. } else { 5. })
        .radius(16.)
        .center()
        .help(if enabled {
            format!("{hint}  {key}")
        } else {
            hint.to_owned()
        });
    if stop {
        let error = Color::srgb(if s.ui.dark { 0xfb7185 } else { 0xe11d48 });
        let selected = if s.ui.dark {
            Color::srgb(0xff58b0).alpha(0.15)
        } else {
            p.cyan.alpha(0.12)
        };
        button = button
            .fill(selected)
            .child(el().size(11.67, 11.67).radius(1.67).fill(error));
        if enabled {
            button = button.hover_fill(mix(p.popover, error, 0.12));
        }
    } else {
        let end = if s.ui.dark {
            mix(p.foil, p.groove, 0.25)
        } else {
            mix(p.foil, p.ink, 0.35)
        };
        let shade = |c: Color| {
            if enabled {
                c
            } else {
                let [r, g, b, _] = c.premul_srgb(1.);
                let grey = 0.213 * r + 0.715 * g + 0.072 * b;
                srgb(c, |_, v| 0.76 * v + 0.24 * grey)
            }
        };
        button = button
            .linear_gradient(135f32.to_radians(), [(0., shade(p.foil)), (1., shade(end))])
            .child(glyph("arrow-up", 20., p.cta_ink));
        if enabled {
            button = button.hover(Color::WHITE.alpha(if s.ui.dark { 0.14 } else { 0.06 }));
        }
    }
    if composing {
        // 不移走合成框的焦点。框架仍可完成原有的 FinishIme。
        return button
            .aria_disabled(true)
            .cursor(Cursor::Default)
            .opacity(0.74)
            .preserve_focus_on_press(true)
            .on_background_press(|_: &mut State| {});
    }
    let button = actionable(s, button, enabled);
    if !enabled {
        return button.opacity(0.74);
    }
    button
        .focus_ring(2., 2., p.violet)
        .preserve_focus_on_press(true)
        .on_pressing_change(|s: &mut State, down, tx| {
            if down {
                s.controls.pointer_stop = controls::stop_target(s).map(str::to_owned);
            }
            tx.live_only();
        })
        .on_press(|s: &mut State, tx: &mut Tx| {
            let target_matches = tx.press_clicks() == 0
                || s.controls.pointer_stop.as_deref() == controls::stop_target(s);
            if tx.press_clicks() < 2 && target_matches && controls::can_send(s) {
                send(s);
                tx.focus("editor", false);
            }
        })
}

fn edge(s: &State, p: &Palette) -> El {
    let focus = !s.read_only && s.controls.editor_focus;
    let boost = if focus || s.controls.edge_hover {
        if s.ui.dark { 1.24 } else { 0.82 }
    } else {
        1.
    };
    let rim = |c| {
        srgb(c, |_, v| {
            boost * if focus { (v - 0.5) * 1.24 + 0.5 } else { v }
        })
    };
    let groove = rim(p.groove);
    let rule = rim(mix(p.groove, p.foil, 0.28));
    let ring = mix(p.foil, p.ink, 0.45).alpha(if focus { 0.28 } else { 0. });
    let shadow = if s.ui.dark {
        Shadow {
            y: 10.,
            blur: 40.,
            spread: -8.,
            color: Color::BLACK.alpha(0.52),
            ..Default::default()
        }
    } else {
        Shadow {
            y: 8.,
            blur: 32.,
            spread: -12.,
            color: Color::srgb(0x0f172a).alpha(0.13),
            ..Default::default()
        }
    };
    col()
        .key("composer")
        .frame_motion(Anim::INSTANT)
        .w_full()
        .padding(1.)
        .radius(20.)
        .box_shadow(shadow)
        .box_shadow(Shadow {
            spread: 2.,
            color: ring,
            ..Default::default()
        })
        .linear_gradient(
            144f32.to_radians(),
            [
                (0., rim(p.foil)),
                (0.21, groove),
                (0.53, groove),
                (0.67, rule),
                (1., groove),
            ],
        )
        .on_hover_change(|s: &mut State, hover, tx| {
            s.controls.edge_hover = hover;
            tx.motion_curve(Anim::INSTANT);
        })
}

pub fn composer(s: &State) -> El {
    let p = palette(s.ui.dark);
    let short = s.ui.height <= 510.;
    let width = s.column_width();
    let grain = p.foil.alpha(0.05);
    let clear = grain.alpha(0.);
    // Rune 在按下时就会结束合成。跨帧松开也不得触发刚刚换上的按钮。
    let bar = row()
        .key(if s.draft.is_composing() {
            "preedit"
        } else {
            "commands"
        })
        .center_y()
        .w_full()
        .gap(if width <= 525. { 1. } else { 3. })
        .child(picker::trigger(s, Menu::Attach))
        .child(picker::trigger(s, Menu::Model))
        .child(el().grow(1.).min_w(4.))
        .child(picker::trigger(s, Menu::Permission))
        .child(picker::trigger(s, Menu::Context));
    #[cfg(feature = "native")]
    let bar = bar.children(crate::live::surface::resume_button(s));
    let bar = bar.child(primary(s, &p));
    let body = col()
        .w_full()
        .radius(19.)
        .px(if width <= 400. { 6. } else { 9. })
        .pt(if short { 8. } else { 12. })
        .pb(if short { 6. } else { 9. })
        .gap(if short { 2. } else { 6. })
        .fill(mix(p.popover, p.stock, 0.43))
        .linear_gradient(
            172f32.to_radians(),
            [(0., grain), (0.28, clear), (0.78, grain), (1., clear)],
        )
        // 附件增删和宿主回执都必须保持编辑器的父节点与序号。
        .child(
            col()
                .key("draft-editor")
                .w_full()
                .child(if files::empty(s) {
                    el().h(0.)
                } else {
                    files::strip(s)
                })
                .child(editor(s, &p)),
        )
        .child(bar);
    let mut column = col().key("draft").w_full();
    if s.welcome() {
        column = column.child(picker::targets(s));
    }
    column = column.child(edge(s, &p).child(body));
    if !s.read_only
        && let Some(menu) = s.controls.menu
    {
        column = column.child(picker::popup(s, menu));
    } else if let Some(popup) = completion::popup(s) {
        column = column.child(popup);
    }
    column
}

/// 通过框架的合成事件与按键接口检查编辑框，系统候选窗另验。
#[cfg(feature = "snapshot")]
pub fn exercise(rt: &mut rune::Runtime<State>) {
    use rune::{Ime, Key, KeyEvent, Mods};
    crate::click(rt, "editor");
    rt.ime(Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.0);
    assert!(rt.state.draft.is_composing() && rt.state.intent.is_none());
    rt.ime(Ime::Commit("你好".into()));
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::SHIFT,
    });
    rt.paste("第二行".to_string());
    rt.frame(0.0);
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.draft.text, "你好\n第二行");
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.frame(0.0);
    assert_eq!(
        rt.state.intent,
        Some(crate::Intent::Send("你好\n第二行".into()))
    );
}
