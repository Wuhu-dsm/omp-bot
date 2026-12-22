use super::*;
use rune_kit_core::{
    Kit, Spinner,
    markdown::{Block, parse_cached},
};

pub(super) fn keycap(p: Palette, value: &str) -> El {
    row()
        .h(18.)
        .min_w(18.)
        .px(4.)
        .center()
        .radius(4.)
        .fill(p.cyan)
        .child(mono(value, 11., 700., p.cta_ink))
}

pub(super) fn mono(value: impl Into<String>, size: f32, weight: f32, color: Color) -> El {
    text(value.into())
        .font(font(size, weight).family(Family::Named(MONO)))
        .color(color)
}

pub(super) fn button(s: &State, key: &str, title: &str, selected: bool) -> El {
    let p = palette(s.ui.dark);
    action(s, row().key(key).h(26.).px(7.).center().radius(6.), title)
        .fill(if selected {
            p.control
        } else {
            Color::TRANSPARENT
        })
        .child(label(
            title,
            12.,
            400.,
            if selected { p.ink } else { p.secondary },
        ))
}

pub(super) fn icon(s: &State, key: &str, name: &str, title: &str, enabled: bool) -> El {
    let p = palette(s.ui.dark);
    action(s, row().key(key).size(26., 26.).center().radius(6.), title)
        .label(title)
        .disabled(!enabled)
        .opacity(if enabled { 1. } else { 0.48 })
        .child(glyph(name, 14., p.secondary))
}

pub(crate) fn trigger(s: &State) -> El {
    let p = palette(s.ui.dark);
    let enabled = available(s) && has_links(s);
    let expanded = hinting(s);
    let mut control = action(
        s,
        row()
            .key(TRIGGER)
            .h(26.)
            .px(7.)
            .gap(5.)
            .center_y()
            .radius(6.)
            .fill(if expanded {
                p.control
            } else {
                Color::TRANSPARENT
            }),
        "查看链接 (Alt+O)",
    )
    .preserve_focus_on_press(true)
    .label("链接")
    .disabled(!enabled)
    .opacity(if enabled { 1. } else { 0.48 })
    .keeps_text_selection()
    .focus_ring(2., 1., p.cyan)
    .press(p.control)
    .child(glyph("link", 12., if expanded { p.ink } else { p.secondary }))
    .child(label("链接", 12., 400., if expanded { p.ink } else { p.secondary }));
    if s.ui.stage() > 450. {
        control = control.child(
            mono("Alt+O", 10., 400., p.muted)
                .px(4.)
                .radius(3.)
                .border(1., p.line),
        );
    }
    control.on_press(toggle)
}

pub(super) fn bound_link(button: El, id: Which, link: &Link) -> El {
    let expected = link.clone();
    dock::bound_press(
        button,
        &format!("m25-link-{}-{}:{}", id.0.key(), id.1, link.address.as_str()),
        move |s, tx, _| pick(s, tx, id, &expected),
    )
}

pub(super) fn history(s: &State, hints: Option<&Hints>, height: f32) -> El {
    let entries: Rc<[Which]> = catalog(s)
        .rev()
        .flat_map(|(i, links)| (0..links.len()).map(move |j| Which(i, j)))
        .filter(|&id| hints.is_none() || !visible(s, id))
        .collect();
    let p = palette(s.ui.dark);
    if entries.is_empty() {
        let note = if hints.is_some() {
            "全部链接都在当前屏幕。"
        } else {
            "没有链接。"
        };
        return label(note, 12., 400., p.muted).py(4.);
    }
    const ROW_HEIGHT: f32 = 29.;
    let height = height.min(ROW_HEIGHT * entries.len() as f32);
    let version = rune::memo::digest(&(&*entries, surface::reading_content_version(s)));
    let keys = Rc::clone(&entries);
    let list = col()
        .key("m25-history-rows")
        .w_full()
        .growth(rune::GrowthSpec::default())
        .virtual_rows_key_with(
            entries.len(),
            ROW_HEIGHT,
            move |_: &State, i, emit| {
                let Which(a, b) = keys[i];
                emit(&format!("m25-history-{}-{b}", a.key()));
            },
            move |s: &State, index| {
                let id = entries[index];
                with_entry(s, id, |_, link| {
                    let p = palette(s.ui.dark);
                    let i = match id.0 {
                        Row::Archived(i) => i,
                        Row::Mounted(i) => i + archive(s).map_or(0, |a| a.count),
                    };
                    let button = action(
                        s,
                        row()
                            .key("history-link")
                            .w_full()
                            .h(ROW_HEIGHT)
                            .px(6.)
                            .center_y()
                            .gap(8.)
                            .radius(6.),
                        link.address.as_str(),
                    )
                    .child(match hint_for(s, id, link) {
                        Some(value) => keycap(p, &value),
                        None => glyph("link", 14., p.secondary),
                    })
                    .child(
                        label(link.title.as_str(), 12., 400., p.secondary)
                            .grow(1.)
                            .shrink()
                            .min_w(0.)
                            .max_lines(1)
                            .truncate_fade(),
                    )
                    .child(mono(format!("#{}", i + 1), 10., 400., p.muted));
                    col()
                        .h(ROW_HEIGHT)
                        .w_full()
                        .child(bound_link(button, id, link))
                })
                .unwrap_or_else(|| el().h(ROW_HEIGHT).inert())
            },
        )
        .virtual_rows_version(version);
    col()
        .key("m25-links-history")
        .w_full()
        .h(height)
        .focusable(true)
        .scroll(ScrollSpec::default())
        .child(list)
}

pub(super) fn escape(s: &mut State, tx: &mut Tx) {
    if let Some((origin, Panel::Reader(reader))) = s.live.links.open.as_mut() {
        if let Some(popup) = reader.popup.take() {
            reader.webview_error = None;
            let ring = crate::shell::restore_ring(tx, std::mem::take(&mut reader.popup_ring));
            tx.focus(
                match popup {
                    Popup::History => "m25-link-add",
                    Popup::Contents => "m25-link-toc",
                    Popup::External | Popup::Failed => "m25-link-external",
                },
                ring,
            );
            return;
        }
        if reader.expanded && s.ui.stage() > NARROW {
            reader.expanded = false;
            let ring = crate::shell::restore_ring(tx, origin.ring);
            tx.focus("m25-link-expand", ring);
            return;
        }
    }
    close(s, tx);
}

pub(crate) enum Placement {
    Header(El),
    Docked(El),
    Overlay(El),
}

pub(crate) fn docked_width(s: &State) -> f32 {
    let Some((origin, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
        return 0.;
    };
    if !origin.owner.current(s) || !reader_available(s) {
        return 0.;
    }
    let stage = s.ui.stage();
    if reader.expanded || stage <= NARROW {
        0.
    } else {
        width(reader, stage)
    }
}

pub(crate) fn panel(s: &State) -> Option<Placement> {
    let (origin, panel) = s.live.links.open.as_ref()?;
    if !origin.owner.current(s) {
        return None;
    }
    let p = palette(s.ui.dark);
    let stage = s.ui.stage();
    Some(match panel {
        Panel::Hints(hints) => {
            if !available(s) {
                return None;
            }
            let tip = if hints.typed.is_empty() {
                "按字母打开链接"
            } else {
                hints.typed.as_str()
            };
            let header = col()
                .w_full()
                .items_center()
                .fill(p.chrome.alpha(0.74))
                .label("历史链接")
                .child(
                    col()
                        .w(stage.min(868.))
                        .px((s.ui.width * 0.02).clamp(10., 24.))
                        .pb(4.)
                        .child(
                            row()
                                .w_full()
                                .h(34.)
                                .center_y()
                                .gap(8.)
                                .child(label("历史链接", 12., 650., p.ink))
                                .child(
                                    label(tip, 11., 400., p.muted)
                                        .grow(1.)
                                        .shrink()
                                        .min_w(0.)
                                        .truncate(),
                                )
                                .child(
                                    icon(s, "m25-links-close", "close", "退出链接提示 (Esc)", true)
                                        .focus_ring(2., 1., p.cyan)
                                        .on_press(close),
                                ),
                        )
                        .child(history(s, Some(hints), (s.ui.height * 0.23).min(146.))),
                )
                .child(el().h(1.).w_full().fill(p.line).inert());
            Placement::Header(
                header
                    .key(SCOPE)
                    .frame_motion(rune::Anim::INSTANT)
                    .role("dialog")
                    .modal_tx(false, escape)
                    .modal_scope("body")
                    .key_layer(key),
            )
        }
        Panel::Reader(reader) => {
            if !reader_available(s) {
                return None;
            }
            let docked = stage > NARROW && !reader.expanded;
            let pane = drawer(s, p, reader, stage, docked)
                .key(SCOPE)
                .frame_motion(rune::Anim::INSTANT)
                .role("complementary")
                .key_layer(key);
            if docked {
                Placement::Docked(pane)
            } else {
                Placement::Overlay(pane)
            }
        }
    })
}

pub(super) fn reader(s: &mut State) -> Option<&mut Reader> {
    let (origin, Panel::Reader(_)) = s.live.links.open.as_ref()? else {
        return None;
    };
    if !origin.owner.current(s) || !reader_available(s) {
        return None;
    }
    let (_, Panel::Reader(reader)) = s.live.links.open.as_mut()? else {
        return None;
    };
    Some(reader)
}

pub(super) fn focus_tab(reader: &Reader, tx: &mut Tx, focus: &str) {
    let tab = reader.current();
    let [x, y] = tab.offsets[tab.raw as usize];
    let ring = crate::shell::keep_ring(tx);
    tx.focus(focus, ring);
    tx.scroll_into_view_in("m25-tabs-scroll", format!("m25-tab-{}", tab.id));
    tx.scroll_to_instant(DOCUMENT, x, y);
}

fn switch(s: &mut State, tx: &mut Tx, id: usize) {
    let Some(reader) = reader(s) else { return };
    if let Some(index) = reader.tabs.iter().position(|tab| tab.id == id) {
        reader.active = index;
        reader.popup = None;
        reader.popup_ring = false;
        reader.webview_error = None;
        let show_web = reader.current().webview;
        focus_tab(reader, tx, &format!("m25-tab-{id}"));
        if !show_web {
            hide_webview(s);
        }
    }
}

fn adjacent(s: &mut State, tx: &mut Tx, delta: isize) {
    let Some(reader) = reader(s) else { return };
    if let Some(index) = reader
        .active
        .checked_add_signed(delta)
        .filter(|&i| i < reader.tabs.len())
    {
        reader.active = index;
        reader.popup = None;
        reader.popup_ring = false;
        reader.webview_error = None;
        let show_web = reader.current().webview;
        focus_tab(reader, tx, &format!("m25-tab-{}", reader.current().id));
        if !show_web {
            hide_webview(s);
        }
    }
}

fn close_tab(s: &mut State, tx: &mut Tx, id: usize) {
    let Some(reader) = reader(s) else { return };
    let Some(index) = reader.tabs.iter().position(|tab| tab.id == id) else {
        return;
    };
    reader.tabs.remove(index);
    if reader.tabs.is_empty() {
        close(s, tx);
        return;
    }
    if index < reader.active {
        reader.active -= 1;
    }
    reader.active = reader.active.min(reader.tabs.len() - 1);
    reader.popup = None;
    reader.webview_error = None;
    let has_web = reader.tabs.iter().any(|tab| tab.webview);
    let current_web = reader.current().webview;
    focus_tab(reader, tx, &format!("m25-tab-{}", reader.current().id));
    if !has_web {
        drop_webview(s);
    } else if !current_web {
        hide_webview(s);
    }
}

fn mode(s: &mut State, tx: &mut Tx, raw: bool) {
    let Some(reader) = reader(s) else { return };
    let tab = &mut reader.tabs[reader.active];
    if raw && tab.source().is_none() {
        return;
    }
    let html_to_open = if !raw && tab.is_html() {
        if let TabContent::Html { id, source, .. } = &tab.content {
            Some((*id, Rc::clone(source)))
        } else {
            None
        }
    } else {
        None
    };
    tab.webview = html_to_open.is_some();
    tab.raw = raw;
    reader.popup = None;
    reader.webview_error = None;
    focus_tab(
        reader,
        tx,
        if raw {
            "m25-link-raw"
        } else {
            "m25-link-preview"
        },
    );
    if let Some((id, source)) = html_to_open {
        open_html_webview(s, id, source, true);
    } else {
        hide_webview(s);
    }
}

fn popup(s: &mut State, tx: &mut Tx, next: Popup, target: &str) {
    let ring = crate::shell::keep_ring(tx);
    let Some(reader) = reader(s) else { return };
    if reader.popup == Some(next) {
        escape(s, tx);
        return;
    }
    reader.popup = Some(next);
    reader.popup_ring = ring;
    if next != Popup::Failed {
        reader.webview_error = None;
    }
    tx.focus(target, ring);
    hide_webview(s);
}

pub(super) fn directory(source: &str) -> impl Iterator<Item = (usize, u8, String)> {
    let blocks = parse_cached(source);
    (0..blocks.len()).filter_map(move |i| {
        if let Block::Heading(level, heading) = &blocks[i]
            && !heading.text.trim().is_empty()
        {
            Some((i, *level, heading.text.clone()))
        } else {
            None
        }
    })
}

fn drawer_limit(stage: f32) -> f32 {
    (stage - 340.).max(MIN_DRAWER)
}

pub(super) fn width(reader: &Reader, stage: f32) -> f32 {
    if reader.expanded || stage <= NARROW {
        stage
    } else {
        reader
            .width
            .unwrap_or((2. * (stage * 0.40 / 2.).round()).clamp(340., 580.))
            .clamp(MIN_DRAWER, drawer_limit(stage))
    }
}

fn resize(p: Palette) -> El {
    el().key("m25-link-resize")
        .absolute(-webview::RESIZE_INSET, 0.)
        .w(webview::RESIZE_INSET * 2.)
        .h_full()
        .focusable(true)
        .focus_ring(2., -2., p.cyan)
        .role("separator")
        .label("调整阅读抽屉宽度")
        .help("拖动调整宽度，双击还原")
        .cursor(Cursor::ResizeEw)
        .center()
        .hover_group()
        .child(el().w(2.).h_full().group_fill(p.cyan).inert())
        .on_drag(|s: &mut State, d: &mut Drag, _: &mut Tx| {
            let stage = s.ui.stage();
            let Some(reader) = reader(s) else { return };
            match d.phase {
                Phase::Down => d.data = width(reader, stage),
                Phase::Move => {
                    reader.width = Some((d.data - d.dx).clamp(MIN_DRAWER, drawer_limit(stage)))
                }
                Phase::Up if d.cancelled => {
                    reader.width = Some(d.data.clamp(MIN_DRAWER, drawer_limit(stage)))
                }
                Phase::Up if d.clicks == 2 && d.dx.abs() < 4. => reader.width = None,
                Phase::Up => (),
            }
        })
        .on_key_preview(|s: &mut State, event, _| {
            if event.mods.alt || event.mods.ctrl || event.mods.logo {
                return false;
            }
            let stage = s.ui.stage();
            let Some(reader) = reader(s) else {
                return false;
            };
            let w = width(reader, stage);
            reader.width = match event.key {
                Key::Left => Some((w + 24.).min(drawer_limit(stage))),
                Key::Right => Some((w - 24.).max(MIN_DRAWER)),
                Key::Home => Some(MIN_DRAWER),
                Key::End => Some(drawer_limit(stage)),
                Key::Enter => None,
                _ => return false,
            };
            true
        })
}

fn drawer(s: &State, p: Palette, reader: &Reader, stage: f32, docked: bool) -> El {
    let w = width(reader, stage);
    let narrow = stage <= NARROW;
    let tab = reader.current();
    let mut tabs = row().key("m25-link-tabs").gap(4.).center_y();
    for (index, tab) in reader.tabs.iter().enumerate() {
        let id = tab.id;
        let selected = index == reader.active;
        tabs = tabs.child(
            row()
                .key(format!("m25-tab-wrap-{id}"))
                .h(27.)
                .max_w(if w <= 455. { 145. } else { 210. })
                .center_y()
                .radius(14.)
                .fill(if selected {
                    p.control
                } else {
                    Color::TRANSPARENT
                })
                .child(
                    action(
                        s,
                        row()
                            .key(format!("m25-tab-{id}"))
                            .grow(1.)
                            .shrink()
                            .min_w(0.)
                            .h(27.)
                            .pl(9.)
                            .pr(8.)
                            .center_y()
                            .gap(5.)
                            .radius(14.),
                        tab.title(),
                    )
                    .label(tab.title())
                    .child(glyph(
                        if tab.is_html() { "code" } else { "file-text" },
                        13.,
                        p.cyan,
                    ))
                    .child(
                        label(
                            tab.title(),
                            12.,
                            400.,
                            if selected { p.ink } else { p.secondary },
                        )
                        .shrink()
                        .min_w(0.)
                        .max_lines(1)
                        .truncate_fade(),
                    )
                    .on_press(move |s: &mut State, tx: &mut Tx| switch(s, tx, id))
                    .on_key_preview(move |s: &mut State, event, tx| {
                        if event.mods.alt || event.mods.ctrl || event.mods.logo || event.mods.shift
                        {
                            return false;
                        }
                        match event.key {
                            Key::Delete => close_tab(s, tx, id),
                            Key::Left => adjacent(s, tx, -1),
                            Key::Right => adjacent(s, tx, 1),
                            _ => return false,
                        }
                        true
                    }),
                )
                .child(
                    icon(
                        s,
                        &format!("m25-tab-close-{id}"),
                        "close",
                        "关闭此页签",
                        true,
                    )
                    .size(21., 21.)
                    .mr(3.)
                    .radius(11.)
                    .on_press(move |s: &mut State, tx: &mut Tx| close_tab(s, tx, id)),
                ),
        );
    }
    let top = row()
        .w_full()
        .h(44.)
        .window_drag()
        .pl(8.)
        .pr(crate::shell::caption_span(s) + 10.)
        .gap(3.)
        .center_y()
        .fill(p.chrome.alpha(0.86))
        .backdrop_blur(16.)
        .child(
            el().key("m25-tabs-scroll")
                .shrink()
                .min_w(0.)
                .scroll_x()
                .scroll_x_wheel(true)
                .child(tabs),
        )
        .child(
            icon(
                s,
                "m25-link-add",
                "plus",
                "从历史链接打开页签",
                catalog(s).any(|(_, links)| !links.is_empty()),
            )
            .on_press(|s: &mut State, tx: &mut Tx| {
                popup(s, tx, Popup::History, "m25-link-popup-close")
            }),
        )
        .child(el().grow(1.).min_w(0.))
        .child(
            icon(
                s,
                "m25-link-prev",
                "chevron-left",
                "上一个页签 (Alt+←)",
                reader.active > 0,
            )
            .on_press(|s: &mut State, tx: &mut Tx| adjacent(s, tx, -1)),
        )
        .child(
            icon(
                s,
                "m25-link-next",
                "chevron-right",
                "下一个页签 (Alt+→)",
                reader.active + 1 < reader.tabs.len(),
            )
            .on_press(|s: &mut State, tx: &mut Tx| adjacent(s, tx, 1)),
        )
        .children((!narrow).then(|| {
            icon(
                s,
                "m25-link-expand",
                if reader.expanded {
                    "restore"
                } else {
                    "maximize"
                },
                if reader.expanded {
                    "还原抽屉大小"
                } else {
                    "放大阅读抽屉"
                },
                true,
            )
            .on_press(|s: &mut State| {
                if s.ui.stage() > NARROW
                    && let Some(reader) = self::reader(s)
                {
                    reader.expanded = !reader.expanded;
                }
            })
        }))
        .child(icon(s, "m25-link-close", "close", "关闭阅读抽屉 (Esc)", true).on_press(close));
    let has_headings = !tab.is_html()
        && !tab.raw
        && tab.source().is_some_and(|src| {
            parse_cached(src).iter().any(
            |block| matches!(block, Block::Heading(_, heading) if !heading.text.trim().is_empty()),
        )
        });
    let controls = if let TabContent::Html { id: html_id, title, source } = &tab.content {
        let blocked = s
            .live
            .links
            .webview
            .as_ref()
            .filter(|_| tab.webview)
            .map_or(0, webview::Host::blocked_count);
        let copy_src = Rc::clone(source);
        let copy_key = format!("m25-html-copy-{html_id:x}");
        let copied = s.ui.copying.as_ref().is_some_and(|(k, _)| k == &copy_key);
        let badge = row()
            .h(22.)
            .px(7.)
            .gap(4.)
            .center_y()
            .radius(11.)
            .fill(if blocked > 0 {
                Color::srgb(0xe5bf6f).alpha(if s.ui.dark { 0.16 } else { 0.14 })
            } else {
                p.control
            })
            .border(1., p.line)
            .child(glyph(
                if blocked > 0 {
                    "shield-alert"
                } else {
                    "shield-check"
                },
                12.,
                if blocked > 0 {
                    Color::srgb(if s.ui.dark { 0xe5bf6f } else { 0x8c5a00 })
                } else {
                    p.cyan
                },
            ))
            .child(label(
                if blocked > 0 {
                    format!("已拦截 {blocked}")
                } else {
                    "离线沙箱".to_owned()
                },
                11.,
                500.,
                if blocked > 0 {
                    Color::srgb(if s.ui.dark { 0xe5bf6f } else { 0x8c5a00 })
                } else {
                    p.secondary
                },
            ));
        row()
            .w_full()
            .h(40.)
            .pl(if w <= 455. { 7. } else { 12. })
            .pr(if w <= 455. { 4. } else { 8. })
            .gap(if w <= 455. { 4. } else { 6. })
            .center_y()
            .fill(p.popover)
            .child(
                row()
                    .grow(1.)
                    .shrink()
                    .min_w(0.)
                    .gap(6.)
                    .center_y()
                    .child(glyph("code", 13., p.cyan))
                    .child(
                        label(title.as_str(), 12., 500., p.ink)
                            .shrink()
                            .min_w(0.)
                            .truncate(),
                    )
                    .child(badge),
            )
            .child(
                row()
                    .px(2.)
                    .py(2.)
                    .gap(1.)
                    .center_y()
                    .radius(7.)
                    .border(1., p.line)
                    .child(
                        button(s, "m25-link-preview", "沙箱页面", !tab.raw)
                            .h(22.)
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, false)),
                    )
                    .child(
                        button(s, "m25-link-raw", "源码", tab.raw)
                            .h(22.)
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, true)),
                    ),
            )
            .child(
                icon(
                    s,
                    "m25-html-copy",
                    if copied { "check" } else { "copy" },
                    if copied { "已复制" } else { "复制源码" },
                    true,
                )
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    let root = s.ui.current.clone();
                    let key = copy_key.clone();
                    tx.copy_then(copy_src.to_string(), move |s: &mut State, result, tx| {
                        if s.ui.current != root {
                            return;
                        }
                        if result.is_ok() {
                            let due = tx.clock() + 1.6;
                            s.ui.copying = Some((key, due));
                            tx.wake_at_key(rune::WakeKey::new(0x434f5059), due);
                        } else {
                            s.live.notice = "未能写入剪贴板，请重试。".into();
                        }
                    });
                }),
            )
    } else {
        let link = tab.link().unwrap();
        let mut path = row()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .gap(5.)
            .center_y()
            .help(link.address.as_str());
        if w > 570.
            && let Some(host) = link.address.0.host_str()
        {
            path = path
                .child(
                    label(host, 12., 400., p.secondary)
                        .max_w_frac(0.48)
                        .truncate(),
                )
                .child(glyph("chevron-right", 12., p.faint));
        }
        row()
            .w_full()
            .h(40.)
            .pl(if w <= 455. { 7. } else { 12. })
            .pr(if w <= 455. { 4. } else { 8. })
            .gap(if w <= 455. { 1. } else { 3. })
            .center_y()
            .fill(p.popover)
            .child(
                path.child(glyph("file-text", 13., p.cyan)).child(
                    label(link.title.as_str(), 12., 400., p.ink)
                        .shrink()
                        .min_w(0.)
                        .truncate(),
                ),
            )
            .child(
                row()
                    .px(2.)
                    .py(2.)
                    .gap(1.)
                    .center_y()
                    .radius(7.)
                    .border(1., p.line)
                    .child(
                        button(s, "m25-link-preview", "预览", !tab.raw && !tab.webview)
                            .h(22.)
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, false)),
                    )
                    .child(
                        button(s, "m25-link-raw", "原文", tab.raw && !tab.webview)
                            .h(22.)
                            .disabled(tab.source().is_none())
                            .opacity(if tab.source().is_some() { 1. } else { 0.48 })
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, true)),
                    )
                    .children(tab.webview.then(|| {
                        button(s, "m25-link-webview-badge", "网页", true)
                            .h(22.)
                            .disabled(true)
                    })),
            )
            .child(
                icon(s, "m25-link-toc", "overview", "目录", has_headings).on_press(
                    |s: &mut State, tx: &mut Tx| popup(s, tx, Popup::Contents, "m25-link-popup-close"),
                ),
            )
            .child(
                icon(
                    s,
                    "m25-link-external",
                    "external-link",
                    "打开外部链接（抽屉或系统浏览器）",
                    cfg!(windows),
                )
                .on_press(|s: &mut State, tx: &mut Tx| {
                    popup(s, tx, Popup::External, "m25-link-cancel-external")
                }),
            )
    };
    let id = tab.id;
    let is_raw = tab.raw;
    let document = col()
        .key(DOCUMENT)
        .w_full()
        .grow(1.)
        .shrink()
        .min_h(0.)
        .items_center()
        .fill(p.popover)
        .focusable(true)
        .focus_ring(1., -2., p.cyan)
        .role("document")
        .label("阅读内容")
        .scroll(ScrollSpec::default())
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            if let Some(reader) = self::reader(s)
                && let Some(tab) = reader.tabs.iter_mut().find(|tab| tab.id == id)
            {
                tab.offsets[is_raw as usize] = pos.offset;
            }
            tx.live_only();
        })
        .child(document_body(s, p, tab, w));
    let mut drawer = col()
        .w(w)
        .h_full()
        .label("阅读抽屉")
        .on_key_preview(|s: &mut State, event, tx| {
            if event.key == Key::Escape
                && !event.mods.alt
                && !event.mods.ctrl
                && !event.mods.logo
                && !event.mods.shift
                && !tx.key_repeat()
                && s.live
                    .links
                    .open
                    .as_ref()
                    .is_some_and(|(_, panel)| matches!(panel, Panel::Reader(r) if r.popup.is_none()))
            {
                escape(s, tx);
                return true;
            }
            if !event.mods.alt
                || event.mods.ctrl
                || event.mods.logo
                || event.mods.shift
                || tx.key_repeat()
            {
                return false;
            }
            match event.key {
                Key::Left => adjacent(s, tx, -1),
                Key::Right => adjacent(s, tx, 1),
                _ => return false,
            }
            true
        });
    if docked {
        drawer = drawer.child(el().absolute(0., 0.).w(1.).h_full().fill(p.line).inert());
    } else {
        drawer = drawer.absolute(s.ui.width - w, 0.);
    }
    drawer = drawer
        .child(top)
        .child(el().h(1.).w_full().fill(p.line))
        .child(controls)
        .child(el().h(1.).w_full().fill(p.line))
        .child(document);
    if !narrow && !reader.expanded {
        drawer = drawer.child(resize(p));
    }
    if let Some(popup) = reader.popup {
        drawer = drawer.child(popup_view(s, p, tab, popup, w));
    }
    drawer
}

fn document_body(s: &State, p: Palette, tab: &Tab, w: f32) -> El {
    let (h1, h2) = if w <= 455. { (21., 18.) } else { (23., 20.) };
    let mut body = col()
        .w_full()
        .max_w(960.)
        .px(if tab.raw {
            16.
        } else {
            (s.ui.width * 0.0215).clamp(16., 28.)
        })
        .pt(if tab.raw { 18. } else { 24. })
        .pb(if tab.raw { 32. } else { 34. })
        .gap(10.);
    if let TabContent::Html { id: html_id, source, .. } = &tab.content {
        if tab.raw {
            return body.child(
                text(source.as_ref())
                    .font(font(12., 400.).family(Family::Named(MONO)).lh(20.4))
                    .color(p.ink)
                    .wrap_anywhere()
                    .selectable(true),
            );
        }
        let kit = Kit::neutral(s.ui.dark);
        let status = if tab.webview {
            s.live.links.webview.as_ref().map(webview::Host::status)
        } else {
            None
        };
        let fallback_err = match s.live.links.open.as_ref() {
            Some((_, Panel::Reader(r))) => r.webview_error.as_deref(),
            _ => None,
        };
        let retry_src = Rc::clone(source);
        let copy_src = Rc::clone(source);
        let html_id = *html_id;
        return match status {
            Some(webview::Status::Failed(reason)) => body
                .items_center()
                .pt(56.)
                .gap(12.)
                .child(glyph("shield-alert", 24., Color::srgb(if s.ui.dark { 0xf28b82 } else { 0xb3261e })))
                .child(label(reason, 13., 500., p.ink).wrap())
                .child(
                    row()
                        .gap(8.)
                        .child(
                            button(s, "m25-html-retry", "重试", false)
                                .on_press(move |s: &mut State, _: &mut Tx| {
                                    open_html_webview(s, html_id, Rc::clone(&retry_src), true);
                                }),
                        )
                        .child(
                            button(s, "m25-html-open-source", "查看源码", true)
                                .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, true)),
                        )
                        .child(
                            button(s, "m25-html-copy-fallback", "复制源码", false).on_press(
                                move |_s: &mut State, tx: &mut Tx| {
                                    tx.copy_then(copy_src.to_string(), |s: &mut State, result, _| {
                                        if result.is_err() {
                                            s.live.notice = "未能写入剪贴板，请重试。".into();
                                        }
                                    });
                                },
                            ),
                        ),
                ),
            None => body
                .items_center()
                .pt(56.)
                .gap(12.)
                .child(glyph("shield-alert", 24., p.muted))
                .child(label(fallback_err.unwrap_or("预览未启动"), 13., 500., p.ink).wrap())
                .child(
                    row()
                        .gap(8.)
                        .child(
                            button(s, "m25-html-retry", "预览页面", true)
                                .on_press(move |s: &mut State, _: &mut Tx| {
                                    open_html_webview(s, html_id, Rc::clone(&retry_src), true);
                                }),
                        )
                        .child(
                            button(s, "m25-html-open-source", "查看源码", false)
                                .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, true)),
                        ),
                ),
            Some(webview::Status::LoadingHtml | webview::Status::ReadyHtml { .. } | _) => body
                .items_center()
                .pt(72.)
                .gap(10.)
                .child(Spinner::new().color(p.cyan).size(20.).build(&kit))
                .child(label("加载中", 12., 400., p.muted)),
        };
    }
    let link = tab.link().unwrap();
    if tab.webview {
        let (title, detail) = match s.live.links.webview.as_ref().map(webview::Host::status) {
            Some(webview::Status::Loading(url)) => (
                "正在隔离视图中加载网页…".to_owned(),
                url,
            ),
            Some(webview::Status::Ready(url)) => (
                "隔离网页视图已就绪".to_owned(),
                url,
            ),
            Some(webview::Status::Blocked(url)) => (
                "已拦截不安全的跳转地址".to_owned(),
                url,
            ),
            Some(webview::Status::Failed(reason)) => (
                "内嵌网页未能加载".to_owned(),
                reason,
            ),
            Some(webview::Status::LoadingHtml | webview::Status::ReadyHtml { .. })
            | Some(webview::Status::Idle)
            | None => (
                "内嵌网页视图已暂停".to_owned(),
                link.address.as_str().to_owned(),
            ),
        };
        return body
            .child(label(title, h1, 700., p.ink).wrap_anywhere())
            .child(
                label(detail, 13., 450., p.secondary)
                    .wrap_anywhere()
                    .selectable(true),
            )
            .child(
                label("该视图使用独立临时目录，不暴露宿主 IPC、凭据或本地文件。", 12., 400., p.muted)
                    .wrap(),
            )
            .child(
                row()
                    .gap(6.)
                    .pt(6.)
                    .child(
                        button(s, "m25-link-exit-webview", "返回预览", false)
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, false)),
                    )
                    .child(
                        button(s, "m25-link-webview-browser", "在系统浏览器打开", true)
                            .on_press(open_current_in_browser),
                    ),
            );
    }
    let Some(source) = tab.source().map(Rc::as_ref) else {
        return body
            .child(label(link.title.as_str(), h1, 700., p.ink).wrap_anywhere())
            .child(
                label(link.address.as_str(), 13., 450., p.secondary)
                    .wrap_anywhere()
                    .selectable(true),
            )
            .child(label("尚未访问网页。可在抽屉隔离视图或系统浏览器打开。", 14., 400., p.muted).wrap());
    };
    body = body.child(label("链接所在的会话消息 · 离线", 12., 500., p.muted));
    if tab.raw {
        body.child(
            text(source)
                .font(font(12., 400.).family(Family::Named(MONO)).lh(20.4))
                .color(p.ink)
                .wrap_anywhere()
                .selectable(true),
        )
    } else {
        let source = Rc::clone(tab.source().unwrap());
        let style = MarkdownStyle::neutral(s.ui.dark)
            .body_font(font(14., 400.).lh(21.7))
            .text(p.ink)
            .muted(p.muted)
            .link(p.cyan)
            .heading_font(1, font(h1, 700.).lh(h1 * 1.35))
            .heading_font(2, font(h2, 700.).lh(h2 * 1.4))
            .heading_margin(1, 0., 10.)
            .heading_margin(2, 35., 10.)
            .paragraph_margin(0., 10.)
            .list(19., 3.)
            .list_markers_outside(true)
            .quote(p.cyan, 3., 13., p.ink)
            .inline_code_bg(p.control)
            .inline_code_text(p.secondary)
            .inline_code_font(0.87, 400.)
            .code_block(p.chrome, p.line)
            .code_block_padding(11., 9.)
            .code_block_radius(7.);
        body.child(
            Markdown::new(source.as_ref())
                .key("m25-source")
                .selectable(true)
                .copy_source(true)
                .link_menu(false)
                .link_targets(allowed)
                .on_link_tx(move |s: &mut State, url, tx| {
                    if !reader_available(s) {
                        return;
                    }
                    let Some(address) = Address::parse(url) else {
                        return;
                    };
                    let link = extract(&source)
                        .iter()
                        .find(|link| link.address == address)
                        .cloned()
                        .unwrap_or_else(|| Link {
                            title: address.as_str().into(),
                            address,
                        });
                    show(s, tx, link, Some(Rc::clone(&source)));
                })
                .render(&style),
        )
    }
}

fn plain_enter(event: &KeyEvent, tx: &Tx) -> bool {
    event.key == Key::Enter
        && !event.mods.alt
        && !event.mods.ctrl
        && !event.mods.logo
        && !event.mods.shift
        && !tx.key_repeat()
}

fn popup_view(s: &State, p: Palette, tab: &Tab, popup: Popup, w: f32) -> El {
    let show_history = popup == Popup::History;
    let width = (w - 16.).min(match popup {
        Popup::History | Popup::Contents => 260.,
        Popup::External | Popup::Failed => 392.,
    });
    let head = match popup {
        Popup::History => "打开历史链接",
        Popup::Contents => "目录",
        Popup::External => "打开外部链接？",
        Popup::Failed => {
            if matches!(
                s.live.links.open.as_ref(),
                Some((_, Panel::Reader(Reader { webview_error: Some(_), .. })))
            ) {
                "未能打开内嵌网页"
            } else {
                "未能打开系统浏览器"
            }
        }
    };
    let close_key = if matches!(popup, Popup::External | Popup::Failed) {
        "m25-link-cancel-external"
    } else {
        "m25-link-popup-close"
    };
    let pane = col()
        .key("m25-link-popup")
        .absolute(
            if show_history { 8. } else { w - width - 8. },
            if show_history { 39. } else { 82. },
        )
        .w(width)
        .px(6.)
        .pb(6.)
        .role("dialog")
        .label(head)
        .modal_tx(false, escape)
        .modal_scope(SCOPE);
    let pane = if matches!(popup, Popup::External | Popup::Failed) {
        // 确认目标不能与背后另一个地址混在一起。
        pane.radius(10.)
            .fill(p.popover.alpha(1.))
            .border(1., p.border)
    } else {
        glass(pane, s.ui.frost(), width, 12., Glass::Popover)
    };
    let pane = pane.child(
        row()
            .h(34.)
            .w_full()
            .px(7.)
            .center_y()
            .child(label(head, 11., 600., p.secondary).grow(1.))
            .child(icon(s, close_key, "close", "取消 (Esc)", true).on_press(escape)),
    );
    match popup {
        Popup::History => pane.child(history(s, None, (s.ui.height * 0.46).max(70.))),
        Popup::Contents => {
            let mut list = col()
                .w_full()
                .max_h((s.ui.height * 0.46).max(70.))
                .scroll(ScrollSpec::default());
            for (i, level, title) in directory(tab.source().map_or("", |s| s.as_ref())) {
                list = list.child(
                    action(
                        s,
                        row()
                            .key(format!("m25-heading-{i}"))
                            .w_full()
                            .h(26.)
                            .center_y()
                            .pl(7. + 9. * f32::from(level - 1))
                            .pr(6.)
                            .gap(5.)
                            .radius(6.),
                        title.as_str(),
                    )
                    .child(glyph(
                        if level == 1 {
                            "file-text"
                        } else {
                            "chevron-right"
                        },
                        12.,
                        p.secondary,
                    ))
                    .child(
                        label(title, 12., 400., p.secondary)
                            .shrink()
                            .min_w(0.)
                            .truncate(),
                    )
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        if let Some(reader) = reader(s) {
                            reader.popup = None;
                            reader.popup_ring = false;
                            let ring = crate::shell::keep_ring(tx);
                            tx.focus(DOCUMENT, ring);
                            tx.scroll_key_to(format!("m25-source/b{i}"), 12.);
                        }
                    }),
                );
            }
            pane.child(list)
        }
        Popup::External => pane
            .child(
                label(tab.link().map_or("", |l| l.address.as_str()), 13., 500., p.ink)
                    .wrap_anywhere()
                    .px(7.)
                    .py(6.),
            )
            .child(
                label("将访问此地址。可在右侧抽屉的隔离视图打开，或交给系统浏览器。", 12., 400., p.muted)
                    .wrap()
                    .px(7.),
            )
            .child(
                row()
                    .w_full()
                    .flex_wrap()
                    .justify_end()
                    .gap(6.)
                    .mt(8.)
                    .child(
                        button(s, "m25-link-deny", "取消", false)
                            .on_press(escape)
                            .on_key_preview(|s: &mut State, event, tx| {
                                if plain_enter(event, tx) {
                                    escape(s, tx);
                                    return true;
                                }
                                false
                            }),
                    )
                    .child(
                        button(s, "m25-link-confirm", "打开浏览器", false)
                            .on_press(confirm)
                            .on_key_preview(|s: &mut State, event, tx| {
                                if plain_enter(event, tx) {
                                    confirm(s, tx);
                                    return true;
                                }
                                false
                            }),
                    )
                    .child(
                        button(s, "m25-link-confirm-webview", "在抽屉打开", true)
                            .on_press(confirm_webview)
                            .on_key_preview(|s: &mut State, event, tx| {
                                if plain_enter(event, tx) {
                                    confirm_webview(s, tx);
                                    return true;
                                }
                                false
                            }),
                    ),
            ),
        Popup::Failed => {
            let webview_err = match s.live.links.open.as_ref() {
                Some((_, Panel::Reader(r))) => r.webview_error.as_deref(),
                _ => None,
            };
            let detail = webview_err.unwrap_or("请检查是否已设置默认浏览器。");
            let mut card = pane.child(label(detail, 13., 400., p.muted).px(7.).wrap());
            if webview_err.is_some() {
                card = card.child(
                    row()
                        .w_full()
                        .justify_end()
                        .gap(6.)
                        .mt(8.)
                        .child(button(s, "m25-link-deny", "关闭", false).on_press(escape))
                        .child(
                            button(s, "m25-link-fallback-browser", "打开浏览器", true)
                                .on_press(open_current_in_browser),
                        ),
                );
            }
            card
        }
    }
}

pub(super) fn accept_external(s: &mut State) -> Option<&Address> {
    let reader = reader(s)?;
    if reader.popup != Some(Popup::External) {
        return None;
    }
    reader.popup = None;
    reader.popup_ring = false;
    Some(&reader.current().link()?.address)
}

pub(super) fn open_current_in_browser(s: &mut State, tx: &mut Tx) {
    let ring = crate::shell::keep_ring(tx);
    let Some(address) = reader(s).and_then(|r| r.current().link().map(|l| l.address.clone())) else {
        return;
    };
    if let Some(reader) = reader(s) {
        reader.popup = None;
        reader.popup_ring = false;
        reader.webview_error = None;
    }
    if launch(&address) {
        tx.focus("m25-link-external", ring);
    } else if let Some(reader) = reader(s) {
        reader.popup = Some(Popup::Failed);
        reader.popup_ring = ring;
        tx.focus("m25-link-cancel-external", ring);
    }
}

pub(super) fn confirm(s: &mut State, tx: &mut Tx) {
    let ring = crate::shell::keep_ring(tx);
    let Some(address) = accept_external(s) else {
        return;
    };
    if launch(address) {
        tx.focus("m25-link-external", ring);
    } else if let Some(reader) = reader(s) {
        reader.popup = Some(Popup::Failed);
        reader.popup_ring = ring;
        tx.focus("m25-link-cancel-external", ring);
    }
}

pub(super) fn open_html_webview(s: &mut State, html_id: u64, source: Rc<str>, retry: bool) {
    let Some(hwnd) = window_hwnd(s) else {
        if let Some(reader) = reader(s) {
            reader.tabs[reader.active].webview = false;
            reader.webview_error = Some("当前窗口不支持隔离预览".to_owned());
        }
        return;
    };
    let rect = {
        let stage = s.ui.stage();
        let narrow = stage <= NARROW;
        let Some((_, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
            return;
        };
        let w = width(reader, stage);
        let logical =
            webview::drawer_body_rect(s.ui.width, s.ui.height, w, !narrow && !reader.expanded);
        webview::logical_to_physical(logical, webview::Host::window_dpi(hwnd))
    };
    let bg = popover_rgb(s.ui.dark);
    let result = if let Some(host) = s.live.links.webview.as_mut() {
        if host.owner_hwnd() == hwnd && !host.needs_reopen() {
            host.set_background(bg);
            host.set_bounds(rect);
            if retry {
                host.retry_navigate_html(html_id, source);
            } else {
                host.navigate_html(html_id, source);
            }
            host.set_visible(webview::should_show_webview(true, &host.status()));
            Ok(())
        } else {
            drop_webview(s);
            webview::Host::open_html(hwnd, html_id, source, rect, bg).map(|host| {
                s.live.links.webview = Some(host);
            })
        }
    } else {
        webview::Host::open_html(hwnd, html_id, source, rect, bg).map(|host| {
            s.live.links.webview = Some(host);
        })
    };
    match result {
        Ok(()) => {
            if let Some(reader) = reader(s) {
                let tab = &mut reader.tabs[reader.active];
                tab.webview = true;
                tab.raw = false;
                reader.webview_error = None;
            }
        }
        Err(reason) => {
            if let Some(reader) = reader(s) {
                reader.tabs[reader.active].webview = false;
                reader.webview_error = Some(reason);
            }
        }
    }
}

pub(super) fn confirm_webview(s: &mut State, tx: &mut Tx) {
    let ring = crate::shell::keep_ring(tx);
    let Some(address) = accept_external(s).cloned() else {
        return;
    };
    let Some(hwnd) = window_hwnd(s) else {
        if let Some(reader) = reader(s) {
            reader.webview_error = Some("当前窗口不支持内嵌网页视图，请在系统浏览器打开。".to_owned());
            reader.popup = Some(Popup::Failed);
            reader.popup_ring = ring;
            tx.focus("m25-link-cancel-external", ring);
        }
        return;
    };
    let rect = {
        let stage = s.ui.stage();
        let narrow = stage <= NARROW;
        let Some((_, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
            return;
        };
        let w = width(reader, stage);
        let logical =
            webview::drawer_body_rect(s.ui.width, s.ui.height, w, !narrow && !reader.expanded);
        webview::logical_to_physical(logical, webview::Host::window_dpi(hwnd))
    };
    let bg = popover_rgb(s.ui.dark);
    let result = if let Some(host) = s.live.links.webview.as_mut() {
        if host.owner_hwnd() == hwnd && !host.needs_reopen() {
            host.set_background(bg);
            host.set_bounds(rect);
            host.retry_navigate(address.as_str());
            host.set_visible(webview::should_show_webview(true, &host.status()));
            Ok(())
        } else {
            drop_webview(s);
            webview::Host::open(hwnd, address.as_str(), rect, bg).map(|host| {
                s.live.links.webview = Some(host);
            })
        }
    } else {
        webview::Host::open(hwnd, address.as_str(), rect, bg).map(|host| {
            s.live.links.webview = Some(host);
        })
    };
    match result {
        Ok(()) => {
            if let Some(reader) = reader(s) {
                let tab = &mut reader.tabs[reader.active];
                tab.webview = true;
                tab.raw = false;
                reader.webview_error = None;
                tx.focus(DOCUMENT, ring);
            }
        }
        Err(reason) => {
            if let Some(reader) = reader(s) {
                reader.tabs[reader.active].webview = false;
                reader.webview_error = Some(reason);
                reader.popup = Some(Popup::Failed);
                reader.popup_ring = ring;
                tx.focus("m25-link-cancel-external", ring);
            }
        }
    }
}

#[cfg(windows)]
pub(super) fn launch(address: &Address) -> bool {
    use std::{ffi::c_void, ptr::null};
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *const c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    let verb = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
    let target = address
        .as_str()
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
    // The shell receives only the validated URL; never a command, workspace or inherited stdio.
    unsafe { ShellExecuteW(null(), verb.as_ptr(), target.as_ptr(), null(), null(), 1) > 32 }
}

#[cfg(not(windows))]
pub(super) fn launch(_: &Address) -> bool {
    false
}
