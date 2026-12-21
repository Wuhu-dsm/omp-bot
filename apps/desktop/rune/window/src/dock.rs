//! 停驻卡和输入器只消费本次 TSP 表面。尺寸、主题、过渡取自 dev 的 composer 与 dock。
mod approval;
mod completion;
mod files;
mod ghost;
#[cfg(feature = "native")]
pub(crate) mod paste;
pub(crate) use completion::completion_key;
#[cfg(feature = "native")]
pub(crate) use completion::{Pointer as CompletionPointer, tick as completion_tick};
#[cfg(feature = "native")]
pub(crate) use files::{
    IMAGE_LIMIT, Picture as FilePicture, bind as files_bind,
    cancel_pending as files_cancel_pending, clipboard as attachment_paste,
    discard_pills as discard_file_pills, gallery as file_gallery, is_pill as attachment_pill,
    receive as files_receive, slots as file_slots,
};
pub(crate) use files::{
    View as FilesView, blocked as attachments_blocked, capture as capture_files, key as files_key,
    modal as files_modal, overlay as files_overlay,
};
#[cfg(feature = "native")]
pub(crate) use files::{root_changed as files_root_changed, sync as sync_files};
pub(crate) use files::{attach, can_attach};
pub(crate) use ghost::visible_ghost;
mod picker;

use crate::State;
use crate::controls::{self, editor_key, send, stopping};
use crate::skin::{Palette, palette, srgb};
pub use approval::approval;
#[cfg(feature = "native")]
pub(crate) use picker::side_status;
pub(crate) use picker::{Menu, close_unclaimed_picker, dismiss, menu_open, provider_logo};
use rune::{Anim, Color, Cursor, Curve, Easing, El, Tx, col, el, row, text, text_input};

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
        .focus_ring(1.5, -2., palette(s.ui.dark).glass_focus)
        .token_hover_motion(motion, motion)
        .token_press_motion(motion, motion)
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

fn mix(a: Color, b: Color, amount: f32) -> Color {
    let end = b.alpha(1.).premul_srgb(1.);
    srgb(a, |i, start| start + (end[i] - start) * amount)
}

const EDGE_INSET: f32 = 1.;
const INPUT_INSET: f32 = 8.;
const BODY_INSET: f32 = 9.;
const LINE: f32 = 22.;
const ONE_LINE: f32 = 26.;

fn height_limit(room: f32) -> f32 {
    ((room / LINE).floor() * LINE).clamp(ONE_LINE, LINE * 12.)
}

pub(crate) fn grow(input: El, room: f32) -> El {
    rune::auto_grow(input, 1, 12)
        .min_h(ONE_LINE)
        .max_h(height_limit(room))
        .frame_motion(Anim::INSTANT)
}

pub(crate) fn draft_changed(s: &mut State, tx: &mut Tx) {
    files::sync(s, tx);
    completion::reset(s, tx);
}

fn editor(s: &State, p: &Palette, blocked: bool) -> El {
    let min = ONE_LINE;
    let max = height_limit(s.ui.draft_room);
    let field = col()
        .key("editor-viewport")
        .w_full()
        .min_h(min)
        .max_h(max)
        .frame_motion(Anim::INSTANT)
        .on_layout_tx(|s: &mut State, rect, tx| {
            let rise = (rect[3] - ONE_LINE).max(0.);
            if (s.ui.draft_rise - rise).abs() > 0.01 {
                s.ui.draft_rise = rise;
            } else {
                tx.live_only();
            }
        })
        .child_exit_motion(Anim::INSTANT);
    let font = crate::skin::font(14., 400.).lh(LINE);
    let placeholder = p.muted.alpha(0.9);
    if blocked {
        let (value, color) = if s.draft.text.is_empty() {
            ("当前窗口只读", placeholder)
        } else {
            (s.draft.text.as_str(), p.secondary)
        };
        return field.px(INPUT_INSET).clip_y().child(
            text(value.to_owned())
                .font(font)
                .line_height_mode(rune::LineHeightMode::Absolute)
                .color(color)
                .wrap_anywhere()
                .selectable(true),
        );
    }
    let layout = |field: El| {
        field
            .child_exit_motion(Anim::INSTANT)
            .frame_motion(Anim::INSTANT)
            .px(INPUT_INSET)
            .w_full()
            .min_h(min)
            .line_height_mode(rune::LineHeightMode::Absolute)
            .wrap_anywhere()
    };
    #[cfg(feature = "native")]
    if let Some(preview) = paste::pending_preview(s, p, font) {
        return field.child(grow(layout(preview), max));
    }
    let ink = p.ink;
    let input = layout(text_input(&s.draft, font))
        .key("editor")
        .label("输入任务")
        .cursor(Cursor::Text)
        .caret_color(p.active)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .on_edit(|s: &mut State| &mut s.draft)
        .on_input_change(draft_changed)
        .on_input_selection(completion::reset)
        .on_pill_press(files::press_pill)
        .pill_style({
            let cyan = p.cyan;
            let control = p.control;
            let hover = files::highlighted(s);
            move |id| {
                if files::is_pill(id) {
                    let matching = hover.is_some() && files::number_of(id) == hover;
                    rune::PillStyle::new()
                        .bg(if matching { cyan.alpha(0.18) } else { control })
                        .fg(cyan)
                        .pad_x(3.)
                        .margin_x(2.)
                } else {
                    rune::PillStyle::new()
                }
            }
        })
        .on_key_preview(editor_key)
        .on_input_press(|_s: &mut State, _, _| {
            #[cfg(feature = "native")]
            if paste::deciding(_s) {
                return true;
            }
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
    #[cfg(feature = "native")]
    let input = paste::editor(input, s, p);
    let input = if let Some(suffix) = visible_ghost(s) {
        let width = s.column_width() - 2. * (EDGE_INSET + BODY_INSET + INPUT_INSET);
        let tint = ghost::tint(s.ui.dark);
        ghost::preview(input, &s.draft, suffix, font, ink, tint, min, width)
    } else {
        #[cfg(feature = "native")]
        let busy = crate::live::queue::running(s);
        #[cfg(not(feature = "native"))]
        let busy = false;
        input.color(ink).placeholder(
            if busy {
                "输入补充消息，回车加入待发"
            } else if s.welcome() {
                "输入你的问题…"
            } else {
                "输入后续问题…"
            },
            placeholder,
        )
    };
    field.child(grow(input, max))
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
    let button = row()
        .key(if s.read_only {
            "readonly-action"
        } else {
            "send"
        })
        .label(hint)
        .ml(if s.column_width() <= 410. { 2. } else { 4. })
        .help(if enabled {
            format!("{hint}  {key}")
        } else {
            hint.to_owned()
        });
    let button = crate::skin::send_face(button, &s.ui, *p, stop, enabled && !composing);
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
    let target = if stop {
        format!(
            "composer-stop:{}",
            controls::stop_target(s).unwrap_or_default()
        )
    } else {
        "composer-send".into()
    };
    bound_press(
        button.preserve_focus_on_press(true),
        &target,
        |s, tx, _| {
            if tx.press_clicks() < 2 && controls::can_send(s) {
                if !stopping(s) && controls::usage(s, tx) {
                    return;
                }
                #[cfg(feature = "native")]
                if !stopping(s) && crate::live::queue::submit(s, tx) {
                    return;
                }
                send(s);
                tx.focus("editor", false);
            }
        },
    )
}

fn edge(s: &State) -> El {
    let pane = col()
        .key("composer")
        .frame_motion(Anim::INSTANT)
        .w_full()
        .padding(EDGE_INSET)
        .hover_motion(tween(s, 0.16), tween(s, 0.16));
    let focused = !s.read_only && s.controls.editor_focus;
    let pane = crate::skin::glass(
        pane,
        s.ui.frost(),
        s.column_width(),
        24.,
        crate::skin::Glass::Composer { focused },
    );
    if s.read_only {
        pane.opacity(0.62)
    } else {
        pane
    }
}

pub(crate) fn speech_hint(s: &State, key: &'static str, enabled: bool) -> El {
    let p = palette(s.ui.dark);
    let open = enabled && s.ui.speech_hint == Some(key);
    let item = row()
        .key(key)
        .size(30., 30.)
        .radius(15.)
        .center()
        .label("语音输入说明")
        .help("语音输入未开启。此操作不会打开麦克风。")
        .help_open(open)
        .child(crate::skin::glyph("mic", 17., p.secondary));
    if !enabled {
        return item.disabled(true).opacity(0.5);
    }
    actionable(s, item, true)
        .hover(p.hover)
        .press(p.picked)
        .on_press(move |s: &mut State| s.ui.speech_hint = (!open).then_some(key))
        .on_focus_change(move |s: &mut State, focus, _| {
            if !focus && s.ui.speech_hint == Some(key) {
                s.ui.speech_hint = None;
            }
        })
}

pub fn composer(s: &State) -> El {
    let blocked = s.read_only;
    #[cfg(feature = "native")]
    let blocked = blocked || crate::live::surface::editor_blocked(s);
    let p = palette(s.ui.dark);
    let width = s.column_width();
    // Rune 在按下时就会结束合成。跨帧松开也不得触发刚刚换上的按钮。
    let bar = row()
        .key(if s.draft.is_composing() {
            "preedit"
        } else {
            "commands"
        })
        .center_y()
        .w_full()
        .gap(if width <= 410. { 1. } else { 3. })
        .child(picker::trigger(s, Menu::Attach))
        .child(picker::trigger(s, Menu::Model))
        .children(picker::rate(s, width - 20., "output-rate"))
        .child(el().grow(1.).min_w(4.))
        .child(picker::trigger(s, Menu::Permission))
        .child(picker::trigger(s, Menu::Context))
        .children(
            (width - 2. * (BODY_INSET + EDGE_INSET) > 335.)
                .then(|| speech_hint(s, "dictate", !blocked && !s.draft.is_composing())),
        );
    #[cfg(feature = "native")]
    let bar = bar.children(crate::live::surface::resume_button(s));
    let bar = bar.child(primary(s, &p));
    let body = col()
        .frame_motion(Anim::INSTANT)
        .w_full()
        .radius(23.)
        .px(BODY_INSET)
        .pt(13.)
        .pb(9.)
        .gap(3.)
        // 附件增删和宿主回执都必须保持编辑器的父节点与序号。
        .child(
            col()
                .key("draft-editor")
                .frame_motion(Anim::INSTANT)
                .w_full()
                .child(if files::empty(s) {
                    el().h(0.)
                } else {
                    files::strip(s)
                })
                .child({
                    #[cfg(feature = "native")]
                    {
                        paste::strip(s)
                    }
                    #[cfg(not(feature = "native"))]
                    {
                        el().h(0.)
                    }
                })
                .child(editor(s, &p, blocked))
                .children(files::image_notice(s)),
        )
        .child(bar);
    let body = files::drop_target(s, body);
    let mut column = col().key("draft").w_full().frame_motion(Anim::INSTANT);
    if blocked || s.draft.is_composing() {
        column = column.child_exit_motion(Anim::INSTANT);
    }
    if s.welcome() && !s.welcome_list() && s.ui.status.show_location() {
        let overhang = if s.ui.width <= 600. { 4. } else { 5. };
        let inset = Some(-overhang);
        let backdrop = el()
            .key("welcome-glass")
            .pin(inset, Some(0.), inset, inset)
            .inert();
        column = column
            .child(crate::skin::glass(
                backdrop,
                s.ui.frost(),
                width + 2. * overhang,
                26.,
                crate::skin::Glass::Card,
            ))
            .child(picker::targets(s));
    }
    #[cfg(feature = "native")]
    if let Some(queue) = crate::live::queue::card(s) {
        column = column.child(queue);
    }
    column = column.child(edge(s).child(body));
    #[cfg(feature = "native")]
    if let Some(popup) = paste::popup(s) {
        return column.child(popup);
    }
    if !s.read_only
        && let Some(menu) = s.controls.menu
    {
        column = column.child(picker::popup(s, menu));
    } else if !blocked
        && !s.draft.is_composing()
        && let Some(popup) = completion::popup(s).filter(|_| {
            #[cfg(feature = "native")]
            return !paste::shield_draft(s);
            #[cfg(not(feature = "native"))]
            true
        })
    {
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
