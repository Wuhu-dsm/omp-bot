//! 上游虚拟行负责测高和回收，搜索与选区只读取该表面的原始节点。
use crate::State;
#[cfg(feature = "snapshot")]
use crate::{Runtime, click};
use rune::{Color, El, GrowthSpec, ScrollSpec, Tx, col, el, row, text_input};
#[cfg(feature = "snapshot")]
use rune_conversation::follows;
use rune_kit_core::{Markdown, MarkdownStyle};

const LINE: f32 = 15.0 * 1.58;
const LIMIT: f32 = LINE * 6.5;

/// 只根据真实排版判定是否折叠，未裁切的原文仍由 Rune 负责排版和选中。
pub(crate) fn bubble(s: &State, key: &str, message: &str) -> El {
    let p = crate::skin::palette(s.ui.dark);
    let narrow = s.ui.stage() <= 640.;
    let fill = if s.ui.dark {
        Color::srgb(0x1a1c26)
    } else {
        Color::srgb(0xf1f3f7)
    };
    let expanded = s.controls.expanded.get(key).copied();
    let id = std::rc::Rc::<str>::from(key);
    let measured = id.clone();
    let released = id.clone();
    let text = rune::text(message.to_owned())
        .color(p.ink)
        .font(crate::skin::font(15.0, 400.).lh(LINE))
        .wrap()
        .selectable(true)
        .on_layout_tx(move |s: &mut State, rect, tx| {
            let overflow = rect[3] > LIMIT + 1.;
            if overflow == s.controls.expanded.contains_key(&measured) {
                tx.live_only();
            } else if overflow {
                s.controls.expanded.insert(measured.clone(), false);
            } else {
                s.controls.expanded.remove(&measured);
            }
        })
        .on_unmount(move |s: &mut State, _: &mut Tx| {
            s.controls.expanded.remove(&released);
        });
    let mut body = col().max_w_frac(1.).child(text);
    if expanded != Some(true) {
        body = body.max_h(LIMIT).clip_y();
        if expanded.is_some() {
            let fill = if s.ui.dark {
                Color::srgb(0x161821)
            } else {
                fill
            };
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
        .min_w(52.)
        .px(if narrow { 15. } else { 18. })
        .py(if narrow { 12. } else { 13. })
        .radius(21.0)
        .fill(fill.alpha(if s.ui.dark { 0.78 } else { 0.86 }))
        .backdrop_blur(12.)
        .border(
            1.,
            if s.ui.dark {
                p.border
            } else {
                Color::srgb(0x0f172a).alpha(0.09)
            },
        )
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
            .focus_ring(2., 2., p.violet)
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
    if s.sample["question"].is_null() {
        return col();
    }
    let p = crate::skin::palette(s.ui.dark);
    let mut chat = col()
        .gap(22.0)
        .w_full()
        .px(s.ui.stream_inset())
        .py(36.)
        .child(bubble(
            s,
            "question",
            s.sample["question"].as_str().unwrap(),
        ));
    let mut answer = col().gap(12.0).w_full();
    for part in s.sample["answer"].as_str().unwrap().split("\n\n") {
        answer = answer.child(
            crate::shell::label(part, 15., 400., p.ink)
                .wrap()
                .selectable(true),
        );
    }
    chat = chat.child(answer);
    if s.show_approval {
        chat = chat.child(bubble(s, "request", s.sample["request"].as_str().unwrap()));
    }
    chat
}

#[cfg(test)]
thread_local! {pub(crate) static KEY_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };}

fn content(s: &State) -> El {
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
                        .render(&MarkdownStyle::neutral(s.ui.dark))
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

/// 列表只处理自己持有焦点时的首尾快捷键。
pub fn messages(s: &State) -> El {
    col()
        .w_full()
        .key("stream")
        .px(if s.page.is_some() {
            s.ui.stream_inset()
        } else {
            0.
        })
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::stick_bottom())
        .focusable(true)
        .on_key_preview(|_: &mut State, ev, tx| {
            let m = ev.mods;
            if tx.focused() != Some("stream") || !m.ctrl || m.alt || m.logo || m.shift {
                return false;
            }
            match ev.key {
                rune::Key::Home => tx.scroll_to_instant("stream", 0., 0.),
                rune::Key::End => tx.scroll_to_bottom_instant("stream"),
                _ => return false,
            }
            true
        })
        .on_scroll_tail_gap(5.0, |s: &mut State, far| s.far = far)
        .child(content(s))
}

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

/// 回到底部并恢复对流式更新的跟随。
pub fn bottom(s: &State) -> El {
    let p = crate::skin::palette(s.ui.dark);
    let x = (s.ui.stage() - 100.) / 2.;
    let button = row()
        .key("bottom")
        .size(100., 32.)
        .center()
        .gap(6.)
        .fill(p.popover)
        .radius(9.)
        .border(1., p.border)
        .child(crate::skin::glyph("arrow-down", 14., p.ink))
        .child(crate::shell::label("回到底部", 13.5, 500., p.ink));
    row()
        .key("jump")
        .absolute(x, (s.ui.stream_height - 48.).max(0.))
        .child(
            crate::shell::action(s, button, "回到底部")
                .on_press(|_: &mut State, tx: &mut Tx| tx.scroll_to_bottom_instant("stream")),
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
    assert!(follows(5.0));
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
