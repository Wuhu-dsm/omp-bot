//! 上游虚拟行负责测高和回收，搜索与选区只读取该表面的原始节点。
use crate::State;
#[cfg(feature = "snapshot")]
use crate::{Runtime, click};
#[cfg(feature = "snapshot")]
use rune::{GrowthSpec, text_input};
use rune::{
    Anim, Color, Cursor, Curve, Easing, El, Family, Icon, Live, ScrollSpec, Shadow, TextStyle,
    Transition, Tx, col, el, row,
};
#[cfg(feature = "snapshot")]
use rune_conversation::follows;
#[cfg(feature = "snapshot")]
use rune_kit_core::Markdown;
use rune_kit_core::{Kit, MarkdownStyle, ScrollBar, ScrollBarStyle, markdown::Syntax};

const MESSAGE_SIZE: f32 = 14.;
pub(crate) const LINE: f32 = MESSAGE_SIZE * 1.46;
const LIMIT: f32 = LINE * 6.5;
pub(crate) const MESSAGE_GAP: f32 = 14.;
const TAIL_GAP: f32 = 5.;

pub(crate) fn message_font() -> TextStyle {
    crate::skin::font(MESSAGE_SIZE, 400.).lh(LINE)
}

pub(crate) fn mono_font(size: f32, line_height: f32) -> TextStyle {
    TextStyle::new(size, 400.)
        .family(Family::Mono)
        .lh(line_height)
        .features("'liga' 0, 'calt' 0")
}

pub(crate) fn markdown_style(s: &State) -> MarkdownStyle {
    let dark = s.ui.dark;
    let p = crate::skin::palette(dark);
    let c = Color::srgb;
    let (card, frame, chip, strong_border, call, number, string) = if dark {
        (
            c(0x1a1d24).alpha(0.70),
            p.border,
            c(0xc3cde0).alpha(0.09),
            c(0xe0e6f5).alpha(0.19),
            c(0x81c9ee),
            c(0xe7b678),
            c(0x71d4b3),
        )
    } else {
        (
            c(0xf8eddc).alpha(0.64),
            c(0x4f3a1d).alpha(0.16),
            c(0x5a4a2f).alpha(0.065),
            c(0x43331f).alpha(0.18),
            c(0x2d6084),
            c(0x9c5b00),
            c(0x2d6461),
        )
    };
    let code_x = if s.ui.width <= 640. { 12. } else { 16. };
    MarkdownStyle::neutral(dark)
        .text(p.ink)
        .muted(p.secondary)
        .link(p.active)
        .heading_color(p.ink)
        .body_font(message_font())
        .strong_weight(700.)
        .heading_font(1, crate::skin::font(20., 600.).lh(28.))
        .heading_font(2, crate::skin::font(16.8, 600.).lh(25.2))
        .heading_font(3, crate::skin::font(14., 600.).lh(LINE))
        .heading_margin(1, 12., 8.)
        .heading_margin(2, 12., 8.)
        .heading_margin(3, 12., 8.)
        .paragraph_margin(0., 10.)
        .list_markers_outside(true)
        .list(24., 4.)
        .list_nested_indent(18., 22.)
        .list_margin(0., 12.)
        .quote(strong_border, 3., 14., p.secondary)
        .quote_margin(12., 12.)
        .image_margin(12., 12.)
        .inline_code_bg(p.control)
        .inline_code_font(0.9, 400.)
        .inline_code_pad(5.)
        .code_block(card, frame)
        .code_block_font(mono_font(13.5, 13.5 * 1.62))
        .code_block_radius(12.)
        .code_block_padding(code_x, 14.)
        .code_margin(12., 12.)
        .syntax(Syntax::Keyword, p.pink)
        .syntax(Syntax::Function, call)
        .syntax(Syntax::Type, call)
        .syntax(Syntax::Number, number)
        .syntax(Syntax::String, string)
        .syntax(Syntax::Comment, p.muted)
        .table_frame(card, frame, 0.)
        .table_header_fill(chip)
        .table_header_text(p.secondary)
        .table_header_weight(600.)
        .table_cell_padding(12., 6.)
        .table_rules(p.border)
        .table_column_rules(Some(p.border))
        .table_row_hover(Some(p.hover))
        .table_full_width(true)
        .table_radius(12.)
        .table_margin(12., 12.)
        .rule(p.line)
}

/// 只根据真实排版判定是否折叠，未裁切的原文仍由 Rune 负责排版和选中。
#[cfg(feature = "snapshot")]
pub(crate) fn bubble(s: &State, key: &str, message: &str) -> El {
    marked_bubble(s, key, message, None, &[])
}

pub(crate) fn marked_bubble(
    s: &State,
    key: &str,
    message: &str,
    mark: Option<std::ops::Range<usize>>,
    pills: &[std::ops::Range<usize>],
) -> El {
    let p = crate::skin::palette(s.ui.dark);
    let narrow = s.ui.width <= 600.;
    let fill = p.control;
    let expanded = s.controls.expanded.get(key).copied();
    let id = std::rc::Rc::<str>::from(key);
    let measured = id.clone();
    let marked = mark.is_some();
    let mut text = rune::text(message.to_owned())
        .key("raw-body")
        .text_highlights(mark.map(|range| {
            rune::TextHighlight::new(range, p.cyan.alpha(0.25)).key("reading-hit")
        }))
        .color(p.ink)
        .font(message_font())
        .wrap_anywhere()
        .selectable(true);
    if !pills.is_empty() {
        let mut pill_items = Vec::with_capacity(pills.len());
        for range in pills {
            let style = rune::PillStyle::new()
                .fg(p.active)
                .bg(p.active.alpha(0.11))
                .radius(6.)
                .pad_x(4.)
                .margin_x(2.);
            #[cfg(feature = "native")]
            let style = if message
                .get(range.clone())
                .is_some_and(|s| s.starts_with("密钥") || s.starts_with("临时密钥"))
            {
                style.icon(&crate::dock::paste::SECRET_REF)
            } else {
                style
            };
            pill_items.push((range.clone(), style));
        }
        text = text.pills(pill_items);
    }
    let text = text.on_layout_tx(move |s: &mut State, rect, tx| {
                let overflow = rect[3] > LIMIT + 1.;
                if overflow == s.controls.expanded.contains_key(&measured) {
                    tx.live_only();
                } else if overflow {
                    s.controls.expanded.insert(measured.clone(), false);
                } else {
                    s.controls.expanded.remove(&measured);
                }
            });
    let mut body = col().max_w_frac(1.).child(text);
    if expanded != Some(true) && !marked {
        body = body.max_h(LIMIT).clip_y();
        if expanded.is_some() {
            let fade = el()
                .absolute(0., LIMIT - 54.)
                .w_full()
                .h(54.)
                .linear_gradient(
                    std::f32::consts::PI,
                    [
                        (0., fill.alpha(0.)),
                        (0.38, fill.alpha(0.52)),
                        (0.72, fill.alpha(0.88)),
                        (0.94, fill.alpha(0.98)),
                        (1., fill),
                    ],
                )
                .inert();
            body = body.child(fade);
        }
    }
    let mut card = col()
        .key(key)
        .max_w_frac(if narrow { 0.92 } else { 0.80 })
        .min_w(0.)
        .px(if narrow { 15. } else { 18. })
        .py(if narrow { 12. } else { 13. })
        .radius(21.)
        .fill(fill.alpha(0.73))
        .backdrop_blur(14.)
        .border(1., p.line)
        .box_shadow(Shadow {
            y: 2.,
            blur: 6.,
            color: Color::srgb(0x21180d).alpha(8. / 255.),
            ..Default::default()
        })
        .child(body);
    if expanded.is_some() {
        let pressed = id.clone();
        let keyboard = id.clone();
        card = card
            .cursor(if expanded == Some(true) {
                rune::Cursor::Text
            } else {
                rune::Cursor::Pointer
            })
            .focus_ring(1.5, -2., p.glass_focus)
            .focusable(true)
            .on_press(move |s: &mut State, tx: &mut Tx| {
                if tx.text_selection().is_none_or(|sel| sel.text().is_empty()) {
                    s.controls.expanded.insert(pressed.clone(), true);
                    tx.focus(pressed.as_ref(), false);
                }
            })
            .on_key_preview(move |s: &mut State, ev, _| {
                let Some(open) = s.controls.expanded.get_mut(&keyboard) else {
                    return false;
                };
                match &ev.key {
                    rune::Key::Enter => *open = true,
                    rune::Key::Text(t) if t == " " => *open = true,
                    rune::Key::Escape if *open => *open = false,
                    _ => return false,
                }
                true
            })
            .on_focus_change(move |s: &mut State, focused, _| {
                if !focused && let Some(open) = s.controls.expanded.get_mut(&id) {
                    *open = false;
                }
            });
    }
    row().w_full().child(el().grow(1.0)).child(card)
}

fn short(s: &State) -> El {
    #[cfg(feature = "native")]
    if s.live.attached() {
        return crate::live::surface::render(s);
    }
    #[cfg(not(feature = "snapshot"))]
    {
        let _ = s;
        col()
    }
    #[cfg(feature = "snapshot")]
    {
        if s.sample["question"].is_null() {
            return col();
        }
        let p = crate::skin::palette(s.ui.dark);
        let mut chat = col()
            .gap(MESSAGE_GAP)
            .w_full()
            .px(s.conversation_inset())
            .child(bubble(
                s,
                "question",
                s.sample["question"].as_str().unwrap(),
            ));
        let mut answer = col().gap(10.).w_full();
        for part in s.sample["answer"].as_str().unwrap().split("\n\n") {
            answer = answer.child(
                rune::text(part.to_owned())
                    .color(p.ink)
                    .font(message_font())
                    .wrap_anywhere()
                    .selectable(true),
            );
        }
        chat = chat.child(answer);
        if s.show_approval {
            chat = chat.child(bubble(s, "request", s.sample["request"].as_str().unwrap()));
        }
        chat
    }
}

#[cfg(test)]
thread_local! {pub(crate) static KEY_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };}

fn content(s: &State) -> El {
    #[cfg(not(feature = "snapshot"))]
    {
        short(s)
    }
    #[cfg(feature = "snapshot")]
    {
        let Some(page) = s.page.clone() else {
            return short(s);
        };
        let (count, frame, keys) = {
            let data = page.borrow();
            (
                data.rows.len(),
                data.frame,
                (std::rc::Rc::as_ptr(&page), data.key_revision),
            )
        };
        col()
            .w_full()
            .key("rows")
            .selection_group(true)
            .caret_browsing(true)
            .growth(GrowthSpec::default())
            .virtual_rows_key_with(
                count,
                140.0,
                |s: &State, i, emit| {
                    #[cfg(test)]
                    KEY_READS.set(KEY_READS.get() + 1);
                    emit(&s.page.as_ref().unwrap().borrow().rows[i].id)
                },
                |s: &State, i| {
                    let page = s.page.as_ref().unwrap().borrow();
                    let message = &page.rows[i];
                    col().w_full().py(10.0).child(
                        Markdown::new(&message.text)
                            .key(&message.id)
                            .selectable(true)
                            .copy_source(true)
                            .highlights({
                                #[cfg(feature = "native")]
                                {
                                    crate::shell::reading_highlight(s, &message.id, &message.text)
                                        .map(|r| {
                                            (
                                                r,
                                                rune_kit_core::markdown::Highlight::current()
                                                    .key(crate::shell::READING_HIT),
                                            )
                                        })
                                }
                                #[cfg(not(feature = "native"))]
                                {
                                    None::<(
                                        std::ops::Range<usize>,
                                        rune_kit_core::markdown::Highlight,
                                    )>
                                }
                            })
                            .render(
                                &markdown_style(s)
                                    .text_width(s.conversation_width() - 2. * s.conversation_inset()),
                            )
                            .selection_group(false),
                    )
                },
            )
            .virtual_rows_version(keys)
            .virtual_rows_append_only()
            .virtual_document_copy(frame, move |range| {
                let (start, end) = (range.start(), range.end());
                // Rune 的 byte_offset 只在该子元素中有效。仅整条选区取原文，局部交给原生选区。
                if start.row_index() >= end.row_index()
                    || ![start, end].iter().all(|point| {
                        point.byte_offset() == 0
                            && point.child_path().strip_prefix(point.row_key()) == Some("/b0")
                    })
                {
                    return None;
                }
                page.borrow()
                    .selected(start.row_index()..=end.row_index() - 1)
            })
    }
}

#[cfg(feature = "native")]
pub(crate) fn composer_reading_key(s: &mut State, ev: &rune::KeyEvent, tx: &mut Tx) -> bool {
    use rune::Key;
    if tx.focused() != Some("editor")
        || !s.draft.text.is_empty()
        || s.welcome()
        || s.show_approval
        || s.ui.modal()
        || s.draft.is_composing()
        || s.controls.filter.is_composing()
        || crate::dock::menu_open(s)
        || s.ui.completion.is_some()
        || s.ui.mention.is_some()
        || s.ui.model_picker.is_some()
        || crate::live::surface::editor_blocked(s)
    {
        return false;
    }
    let m = ev.mods;
    if matches!(ev.key, Key::PageUp | Key::PageDown)
        || (m.ctrl && !m.shift && matches!(ev.key, Key::Home | Key::End))
        || (m.ctrl && matches!(ev.key, Key::Up | Key::Down))
    {
        stream_key(s, ev, tx)
    } else {
        false
    }
}

fn stream_key(_s: &mut State, ev: &rune::KeyEvent, tx: &mut Tx) -> bool {
    #[cfg(feature = "native")]
    let s = _s;
    use rune::Key;
    let m = ev.mods;
    let copy = matches!(ev.key, Key::Command('c' | 'C'))
        || matches!(&ev.key, Key::Text(t) if t.eq_ignore_ascii_case("c"))
        || (m.ctrl && !m.alt && !m.logo && matches!(&ev.key, Key::Text(t) if t == "\u{03}"));
    let copy_mods = if m.alt {
        !m.ctrl && !m.logo && !m.shift
    } else {
        m.ctrl || (m.logo && !m.shift)
    };
    if copy
        && copy_mods
        && let Some(selection) = tx.text_selection()
    {
        let text = selection.text().to_owned();
        #[cfg(feature = "native")]
        crate::live::reading_input(s, tx, "copy-selection");
        tx.copy_then(text, |_: &mut State, _, _| {});
        return true;
    }
    if ev.key == Key::Escape && m == rune::Mods::NONE && tx.virtual_document_selection().is_some() {
        tx.clear_text_selection();
        return true;
    }
    if m.logo {
        return false;
    }
    #[cfg(feature = "native")]
    if m.alt
        && !m.ctrl
        && !m.shift
        && matches!(ev.key, Key::PageUp | Key::PageDown)
        && !s.has_page()
    {
        let forward = ev.key == Key::PageDown;
        crate::live::reading_input(
            s,
            tx,
            if forward {
                "prompt-next"
            } else {
                "prompt-previous"
            },
        );
        tx.read_anchor("reading-rows", move |s: &mut State, anchor, tx| {
            if let Some(anchor) = anchor
                && let Some(key) = crate::live::surface::reading_prompt(s, &anchor.0, forward)
            {
                tx.instant();
                tx.scroll_key_to(key, 0.);
            }
            tx.live_only();
        });
        return true;
    }
    if m.alt {
        return false;
    }
    match ev.key {
        Key::Home if m.ctrl && !m.shift => {
            #[cfg(feature = "native")]
            {
                crate::live::reading_input(s, tx, "top");
                if !s.has_page() {
                    crate::live::surface::request_reading_top(s);
                }
            }
            tx.scroll_to_y("stream", 0.);
        }
        Key::End if m.ctrl && !m.shift => {
            #[cfg(feature = "native")]
            crate::live::reading_input(s, tx, "bottom");
            tx.scroll_to_bottom_instant("stream");
        }
        Key::PageUp | Key::PageDown if !m.shift && !m.ctrl => {
            let direction = if ev.key == Key::PageUp { -1 } else { 1 };
            #[cfg(feature = "native")]
            crate::live::reading_input(
                s,
                tx,
                if direction < 0 {
                    "page-up"
                } else {
                    "page-down"
                },
            );
            #[cfg(feature = "native")]
            if direction < 0 && !s.has_page() {
                tx.read_scroll_offset("stream", |s: &mut State, pos, tx| {
                    if pos.is_some_and(|pos| pos.offset[1] <= pos.viewport[1]) {
                        crate::live::surface::request_reading(s);
                    }
                    tx.live_only();
                });
            }
            tx.scroll_page("stream", direction);
        }
        Key::Up | Key::Down if m.ctrl => {
            let dy = if ev.key == Key::Up { -LINE } else { LINE };
            tx.scroll_by_f64("stream", None, Some(dy.into()));
        }
        _ => return false,
    }
    true
}

pub fn messages(s: &State, reduced_transparency: bool) -> El {
    let compact = s.ui.width <= 600.;
    let top_inset = if compact { 14. } else { 20. };
    #[cfg(feature = "native")]
    let stop_key = if s.has_page() {
        ""
    } else {
        crate::live::surface::tail_stop_key(s)
    };
    let stream = col()
        .w_full()
        .key("stream")
        .frame_motion(Anim::INSTANT)
        .pt(top_inset)
        .pb(if compact { 10. } else { 12. })
        .px(if s.has_page() {
            s.conversation_inset()
        } else {
            0.
        })
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::stick_bottom());
    #[cfg(feature = "native")]
    let stream = stream.stick_bottom_stop_at(stop_key, top_inset);
    let stream = stream
        .focusable(true)
        .on_key_preview(|s: &mut State, ev, tx| {
            #[cfg(feature = "native")]
            if crate::shell::reading_key(s, ev, tx) {
                return true;
            }
            stream_key(s, ev, tx)
        })
        .on_scroll_tail_gap_if(TAIL_GAP, |s: &mut State, far| s.set_far(far))
        .child(content(s));
    #[cfg(feature = "native")]
    let stream = stream.on_scroll_offset_state(|s: &mut State, pos, tx| {
        crate::live::reading_scroll(s, pos.offset[1]);
        crate::live::surface::observe_tail_scroll(s, pos);
        if !s.has_page() && pos.offset[1] <= 120. && pos.source == rune::ScrollSource::Direct {
            crate::live::surface::request_reading(s);
        }
        crate::live::links::observe_stream(s, pos, tx);
    });
    let stream = stream.scroll_bar_styled(ScrollBarStyle::scroll_view(&Kit::neutral(s.ui.dark)));
    // 与输入区同帧调整边界，避免独立布局弹簧让箭头偏离实际裁切边。
    let viewport = col()
        .key("stream-pane")
        .frame_motion(Anim::INSTANT)
        .w_full()
        .grow(1.)
        .shrink()
        .min_h(0.)
        .child(stream);
    if s.is_far() {
        viewport.child(bottom(s, reduced_transparency))
    } else {
        viewport
    }
}

#[cfg(feature = "snapshot")]
fn locate(s: &mut State, tx: &mut Tx) {
    let page = s.page.as_ref().unwrap().borrow();
    let query = s.query.text.as_str();
    if query.is_empty() {
        return;
    }
    if let Some(index) = page.search(query).next() {
        tx.scroll_center_in_instant("stream", page.rows[index].id.clone());
    }
}

/// 在完整内容中定位首条匹配消息。
#[cfg(feature = "snapshot")]
pub fn search(s: &State) -> El {
    row()
        .gap(8.0)
        .center_y()
        .child(
            text_input(&s.query, crate::skin::font(14.0, 400.0))
                .key("query")
                .w(210.0)
                .h(33.0)
                .px(10.0)
                .color(crate::skin::palette(s.ui.dark).ink)
                .radius(12.0)
                .border(1.0, Color::srgb(0xe4e7ec))
                .single_line()
                .placeholder("搜索对话", Color::srgb(0x757c8c))
                .on_edit(|s: &mut State| &mut s.query)
                .on_submit(locate),
        )
        .child(
            crate::shell::label("查找", 14., 500., crate::skin::palette(s.ui.dark).violet)
                .key("find")
                .on_press(locate),
        )
}

const BOTTOM_RIGHT: f32 = 20.;
const BOTTOM_SIZE: f32 = 28.;
const BOTTOM_RING: f32 = 2.;
#[cfg(feature = "native")]
pub(crate) const BOTTOM_CLEARANCE: f32 = BOTTOM_RIGHT + BOTTOM_SIZE + 2. * BOTTOM_RING;

/// 回到底部并恢复对流式更新的跟随。
fn bottom(s: &State, reduced_transparency: bool) -> El {
    use crate::skin::{Glass, glass, palette};
    use std::{cell::Cell, rc::Rc};

    const LABEL: &str = "回到底部";
    static ARROW: Icon = Icon {
        name: "jump-bottom",
        view: 24.,
        body: r#"<path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m-8-8 8 8 8-8"/>"#,
    };

    let frost = s.ui.frost();
    let reduced = s.ui.reduced;
    rune::memo(
        "bottom",
        (frost.dark, frost.scenery, reduced, reduced_transparency),
        || {
            let p = palette(frost.dark);
            let (fill, bed, detail, face) = if frost.dark {
                (
                    Color::srgb(0x1e2028).alpha(0.72),
                    Color::srgb(0x252834).alpha(0.90),
                    Color::srgb(0xa7acb7),
                    p.ink,
                )
            } else {
                (
                    Color::srgb(0xf0f2f6).alpha(0.74),
                    Color::srgb(0xf2f2f2).alpha(0.83),
                    Color::srgb(0x616161),
                    Color::srgb(0x393939),
                )
            };
            let motion = if reduced {
                Anim::INSTANT
            } else {
                Curve::tween(0.14, Easing::EASE).into()
            };
            let lift = Live::new([0., 0.]);
            let pane = glass(
                row().size(BOTTOM_SIZE, BOTTOM_SIZE).center(),
                frost,
                BOTTOM_SIZE,
                BOTTOM_SIZE / 2.,
                Glass::JumpBottom,
            );
            let (pane, detail) = if reduced_transparency {
                (pane.fill(p.popover).backdrop_blur(0.), p.ink)
            } else {
                (pane.fill(fill).group_fill(bed), detail)
            };
            let pane = pane
                .live_offset(lift.smooth_with(motion))
                .group_motion(motion, motion)
                .group_press_scale(0.94)
                .press_scale_snap_reduced_motion(true)
                .press_motion(motion, motion)
                .child(
                    rune::icon(&ARROW, 15.)
                        .color(detail)
                        .group_color(face)
                        .inert(),
                );

            // 按下缩放替代悬停上移。外层热区固定，边缘悬停不会反复进出。
            let pointer = Rc::new(Cell::new((false, false)));
            let lift_on_hover = lift.clone();
            let hover = pointer.clone();
            row()
                .pin(None, None, Some(BOTTOM_RIGHT), Some(3.))
                .size(BOTTOM_SIZE, BOTTOM_SIZE)
                .radius(BOTTOM_SIZE / 2.)
                .frame_motion(Anim::INSTANT)
                .transition(Transition::none())
                .role("button")
                .label_static(LABEL)
                .description_static("")
                .help(LABEL)
                .cursor(Cursor::Pointer)
                .focusable(true)
                .focus_ring(BOTTOM_RING, BOTTOM_RING, p.glass_focus)
                .focus_return("stream")
                .preserve_focus_on_press(true)
                .press_on_return()
                .press_on_space_release()
                .wheel_passes_below()
                .hover_group_pointer()
                .hover_motion(motion, motion)
                .press_group()
                .hover_tracks_bounds()
                .pressing_tracks_bounds()
                .on_hover_change_any(move |inside, tx| {
                    let (_, down) = hover.get();
                    hover.set((inside, down));
                    lift_on_hover.set([0., if inside && !down { -1. } else { 0. }]);
                    tx.live_only();
                })
                .on_pressing_change_any(move |down, tx| {
                    let (inside, _) = pointer.get();
                    pointer.set((inside, down));
                    lift.set([0., if inside && !down { -1. } else { 0. }]);
                    tx.live_only();
                })
                .on_press(|_s: &mut State, tx: &mut Tx| {
                    #[cfg(feature = "native")]
                    crate::shell::invalidate_reading(&mut _s.ui);
                    tx.scroll_to_bottom_instant("stream");
                })
                .child(pane)
        },
    )
}

/// 逐帧驱动同一视图，跟随和上翻期间都不能丢失锚点。
#[cfg(feature = "snapshot")]
pub fn exercise(rt: &mut Runtime<State>) {
    use std::{
        cell::RefCell,
        fs::File,
        io::{BufRead, BufReader},
        rc::Rc,
    };
    assert!(follows(TAIL_GAP));
    let file = File::open(std::env::var_os("OMP_W2").unwrap()).unwrap();
    let mut frames = BufReader::new(file).lines().enumerate();
    let page = Rc::new(RefCell::new(rune_conversation::replay::Page::default()));
    for _ in 0..101 {
        assert!(page.borrow_mut().advance(&mut frames).unwrap());
    }
    assert_eq!(page.borrow().rows.len(), 10000);
    rt.update(|s, _| s.page = Some(page.clone()));
    rt.frame(0.0);
    assert!(rt.presented("m5000").is_none());
    rt.update(|s, _| s.query = rune::TextEdit::new("消息 05000"));
    click(rt, "find");
    for _ in 0..30 {
        rt.frame(1.0 / 60.0);
    }
    assert!(rt.state.far);
    let rect = rt.presented("m5000").expect("目标消息未挂载").0;
    assert!(rect[1] >= 0.0 && rect[1] < 650.0, "{rect:?}");
    assert!(rt.presented("m1").is_none() && rt.presented("m10000").is_none());
    println!("中段目标消息 {rect:?}");
    let mut drift = 0.0f32;
    let mut last = page.borrow().elapsed_us;
    while page.borrow_mut().advance(&mut frames).unwrap() {
        let current = page.borrow();
        let n = current.frame;
        rt.update(|s, _| s.page = Some(page.clone()));
        rt.frame((current.elapsed_us - last) as f64 / 1_000_000.0);
        last = current.elapsed_us;
        if n == 1001 {
            assert!(current.rows.last().unwrap().text.contains("修订0900"));
        }
        if n <= 1601 {
            let now = rt.presented("m5000").unwrap().0;
            drift = drift.max((rect[1] - now[1]).abs());
            assert!(drift < 1.0 && rt.state.far, "第 {n} 帧偏差 {drift}");
            if n == 1601 {
                println!("上翻期间连续 1500 帧最大偏差 {drift}");
                click(rt, "bottom");
                for _ in 0..30 {
                    rt.frame(1.0 / 60.0);
                }
            }
        } else {
            assert!(
                !rt.state.far && rt.presented("m10000").is_some(),
                "第 {n} 帧未跟随"
            );
            assert!(rt.presented("m5000").is_none());
        }
    }
    assert_eq!((page.borrow().frame, last), (1901, 60_000_000));
    println!("返回底部后连续 300 帧跟随，轨迹时钟 {last} 微秒");
    copy_selection(rt);
}

/// 端点均来自 Rune 排版后的真实行。限定内存剪贴板，绝不改写系统剪贴板。
#[cfg(feature = "snapshot")]
fn copy_selection(rt: &mut Runtime<State>) {
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    for (key, mods) in [("m4900", rune::Mods::NONE), ("m5101", rune::Mods::SHIFT)] {
        rt.update(|_, tx| tx.scroll_center_in_instant("stream", key));
        for _ in 0..15 {
            rt.frame(1.0 / 60.0);
        }
        let [left, top, _, _] = rt.presented(key).unwrap().0;
        let (x, y) = (left + 1.0, top + 19.0);
        rt.physical_input(rune::PhysicalInput::Modifiers(mods));
        rt.pointer_move(x, y);
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.physical_input(rune::PhysicalInput::Modifiers(rune::Mods::NONE));
        rt.frame(0.0);
    }
    assert!(rt.presented("m4900").is_none());
    rt.key(rune::KeyEvent {
        key: rune::Key::Command('c'),
        mods: rune::Mods::CMD,
    });
    rt.frame(0.0);
    let text = clipboard.text().expect("未形成跨屏选区");
    let expected = rt
        .state
        .page
        .as_ref()
        .unwrap()
        .borrow()
        .selected(4899..=5099)
        .unwrap();
    println!(
        "跨屏选区 {} 字节，预期正文 {} 字节",
        text.len(),
        expected.len()
    );
    assert!(text.as_str() == expected, "跨屏复制不一致");
}
