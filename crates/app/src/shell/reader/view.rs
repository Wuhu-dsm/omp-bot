use super::*;
use crate::shell::{tokens::ShellTokens, transcript::selectable_text};
use rune::{Color, Cursor, El, Icon, ScrollSpec, SurfaceFit, col, el, icon, row, spacer, text};
use rune_kit::glyphs;

static EXPAND: Icon = Icon {
    name: "expand-page",
    view: 20.,
    body: r#"<path d="M11 3h6v6m0-6-6 6m-2 8H3v-6m0 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static SHRINK: Icon = Icon {
    name: "shrink-page",
    view: 20.,
    body: r#"<path d="M11 3v6h6m0-6-6 6m-2 8v-6H3m0 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static CONTENTS: Icon = Icon {
    name: "contents",
    view: 20.,
    body: r#"<path d="M3 5h2m3 0h9M3 10h2m3 0h9M3 15h2m3 0h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>"#,
};
static RELOAD: Icon = Icon {
    name: "reload-page",
    view: 20.,
    body: r#"<path d="M17 4v5h-5m5 0A7 7 0 1 0 16 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

pub(in crate::shell) fn headings(body: &str) -> Vec<(usize, &str)> {
    let mut at = 0;
    let mut in_code = false;
    let mut out = Vec::new();
    for chunk in body.split_inclusive('\n') {
        let l = chunk.trim();
        if l.starts_with("~~~") || l.starts_with("```") {
            in_code = !in_code
        }
        if !in_code
            && l.starts_with('#')
            && let Some(title) = l.trim_start_matches('#').strip_prefix(' ')
        {
            out.push((at, title.trim_end_matches('#').trim()));
        }
        at += chunk.len();
    }
    out
}

impl OmpAppShell {
    fn reader_tabs(&self, t: &ShellTokens, inset: f32) -> El {
        let mut tabs =
            row().key("reader-tabs").min_w(0.).grow(1.).items_center().gap(4.).scroll(ScrollSpec::default());
        for (i, tab) in self.reader.tabs.iter().enumerate() {
            let active = i == self.reader.active;
            let mut chip = button(t, format!("reader-tab-{i}"), &tab.title)
                .max_w(194.)
                .gap(4.)
                .px(7.)
                .a11y_selected(active)
                .radius(13.)
                .child(icon(&glyphs::FILE_TEXT, 14.).color(t.accent))
                .child(text(tab.title.clone()).font(t.small_style()).color(t.ink).min_w(0.).shrink().truncate())
                .on_press(move |s: &mut Self, tx: &mut Tx| s.choose_tab(i, tx));
            if active {
                chip = chip.fill(t.picked)
            }
            let mut item = row().key(format!("reader-chip-{i}")).shrink_by(0.).items_center().child(chip);
            if self.reader.tabs.len() > 1 {
                item = item.child(
                    tool(t, format!("reader-remove-{i}"), &format!("关闭 {}", tab.title), &glyphs::CLOSE)
                        .size(22., 22.)
                        .on_press(move |s: &mut Self, tx: &mut Tx| s.close_tab(i, tx)),
                );
            }
            tabs = tabs.child(item)
        }
        let (label, symbol) = if self.reader.enlarged { ("还原", &SHRINK) } else { ("放大", &EXPAND) };
        row()
            .w_full()
            .h(43.)
            .shrink_by(0.)
            .pl(8.)
            .pr(8. + inset)
            .items_center()
            .window_drag()
            .gap(2.)
            .child(tabs)
            .child(tool(t, "reader-add", "选择历史链接", &glyphs::PLUS).on_press(Self::show_links))
            .child(
                tool(t, "reader-expand", label, symbol)
                    .on_press(|s: &mut Self| s.reader.enlarged = !s.reader.enlarged),
            )
            .child(tool(t, "reader-close", "关闭阅读抽屉", &glyphs::CLOSE).on_press(Self::close_reader))
    }

    fn reader_controls(&self, t: &ShellTokens, tab: &Tab) -> El {
        let n = self.reader.active;
        let mut bar = row().w_full().h(39.).shrink_by(0.).items_center().px(8.).gap(2.).child(
            text(tab.url.clone())
                .font(t.small_style())
                .color(t.secondary)
                .grow(1.)
                .min_w(0.)
                .truncate()
                .help(&tab.url),
        );
        if let Page::Text(_) = &tab.page {
            for (source, label) in [(false, "预览"), (true, "原文")] {
                let selected = source == tab.source;
                bar = bar.child(
                    button(t, if source { "reader-source" } else { "reader-preview" }, label)
                        .a11y_selected(selected)
                        .px(7.)
                        .radius(6.)
                        .fill(if selected { t.control } else { Color::TRANSPARENT })
                        .child(text(label).font(t.small_style()).color(t.ink))
                        .on_press(move |s: &mut Self, tx: &mut Tx| {
                            s.reader.tabs[n].source = source;
                            s.reader.tabs[n].contents = false;
                            s.choose_tab(n, tx);
                        }),
                )
            }
        }
        bar.child(tool(t, "reader-copy", "复制文档或网址", &glyphs::COPY).on_press(
            move |s: &mut Self, tx: &mut Tx| {
                let tab = &s.reader.tabs[n];
                tx.copy(if let Page::Text(source) = &tab.page { source.clone() } else { tab.url.clone() })
            },
        ))
        .child(tool(t, "reader-reload", "重新加载", &RELOAD).on_press(Self::reload_tab))
        .child(
            tool(t, "reader-contents", "目录", &CONTENTS)
                .disabled(tab.source || !matches!(tab.page, Page::Text(_)) || tab.target().is_some())
                .expanded(tab.contents)
                .on_press(move |s: &mut Self| s.reader.tabs[n].contents = !s.reader.tabs[n].contents),
        )
    }

    pub(in crate::shell) fn reader_view(&self, t: &ShellTokens, width: f32, inset: f32) -> El {
        let tab = &self.reader.tabs[self.reader.active];
        let mut drawer = col()
            .key("reader-drawer")
            .w(width)
            .h_full()
            .min_h(0.)
            .shrink_by(0.)
            .fill(t.rail_surface)
            .border(1., t.line)
            .child(self.reader_tabs(t, inset))
            .child(el().w_full().h(1.).fill(t.line))
            .child(self.reader_controls(t, tab))
            .child(el().w_full().h(1.).fill(t.line));
        if tab.target().is_some() {
            let slot = col().key("reader-web").w_full().min_h(0.).grow(1.).center().on_layout_tx(
                |s: &mut Self, _, tx| {
                    if let Some(wake) = &s.waker {
                        wake()
                    }
                    tx.live_only();
                },
            );
            let slot = if self.webview.loaded() {
                slot.label("网页加载完成")
            } else {
                slot.child(text("正在加载网页…").font(t.label_style()).color(t.muted))
            };
            let content = self.webview.attach(slot).unwrap_or_else(|error| {
                col()
                    .w_full()
                    .min_h(0.)
                    .grow(1.)
                    .center()
                    .px(16.)
                    .gap(12.)
                    .child(text(error).font(t.label_style()).color(t.secondary).wrap())
                    .child(action(t, "web-retry", "重试", false).on_press(Self::reload_tab))
            });
            return drawer.child(content);
        }
        let kit = t.rune_kit();
        let page = match &tab.page {
            Page::Loading(_) => text("正在读取文档…").font(t.body_style()).color(t.secondary),
            Page::Error(message) => col()
                .w_full()
                .gap(10.)
                .items_start()
                .child(text("文档不可用").font(t.body_style()).color(t.ink))
                .child(text(message.clone()).font(t.label_style()).color(t.secondary).wrap())
                .child(action(t, "reader-retry", "重试", false).on_press(Self::reload_tab)),
            Page::Text(body) if tab.source => {
                selectable_text(&kit, body).w_full().font(t.mono_style()).color(t.ink).wrap()
            }
            Page::Text(body) => {
                let hs = headings(body);
                if tab.contents {
                    let mut list = col()
                        .key("reader-toc")
                        .w_full()
                        .max_h(214.)
                        .scroll(ScrollSpec::default())
                        .fill(t.popover)
                        .gap(3.)
                        .px(10.)
                        .py(5.);
                    if hs.is_empty() {
                        list = list.child(text("本文没有标题").font(t.small_style()).color(t.muted))
                    }
                    for (index, &(offset, name)) in hs.iter().enumerate() {
                        list = list.child(
                            button(t, format!("reader-section-{index}"), name)
                                .w_full()
                                .gap(8.)
                                .px(5.)
                                .child(
                                    text(name.to_owned()).min_w(0.).truncate().font(t.label_style()).color(t.ink),
                                )
                                .child(spacer())
                                .on_press(move |s: &mut Self, tx: &mut Tx| {
                                    s.reader.tabs[s.reader.active].contents = false;
                                    tx.scroll_into_view_in("reader-page", format!("heading-{offset}"));
                                }),
                        );
                    }
                    drawer = drawer.child(list)
                }
                self.document(t, "reader-article", body, false)
            }
            Page::Image(img) if img.error().is_some() => text("图片无法解码").font(t.body_style()).color(t.err),
            Page::Image(img) => {
                let pair = (tab.title.clone(), img.clone());
                el().key("reader-image")
                    .w_full()
                    .h((self.viewport_height.get() - 180.).max(90.))
                    .pixels_fit(img.pixels(), SurfaceFit::Fit)
                    .role("button")
                    .label(&tab.title)
                    .focusable(true)
                    .cursor(Cursor::Pointer)
                    .on_press(move |s: &mut Self, tx: &mut Tx| s.preview_images(vec![pair.clone()], 0, tx))
            }
            Page::Remote => return drawer,
        };
        drawer.child(
            col()
                .key("reader-page")
                .w_full()
                .min_h(0.)
                .grow(1.)
                .px(19.)
                .py(18.)
                .selection_group(true)
                .scroll(ScrollSpec::default())
                .child(page)
                .on_scroll_offset_state(|s: &mut Self, pos, tx| {
                    if let Some(tab) = s.reader.tabs.get_mut(s.reader.active) {
                        tab.y = pos.offset[1]
                    }
                    tx.live_only();
                }),
        )
    }
}
