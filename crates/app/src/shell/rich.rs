//! Rune Markdown, diagrams, native images and per-block controls shared by the
//! conversation, side topics and the document reader.
mod markup;
mod media;

use super::{
    OmpAppShell, reader,
    tokens::ShellTokens,
    transcript::{markdown, selectable_text},
    widgets::*,
};
use media::{Decoder, Media};
use omp_protocol::RenderBlockCategory;
use rune::{Cursor, El, SurfaceFit, Tx, col, el, icon, row, spacer, text};
use rune_kit::{Markdown, glyphs};
use rune_kit_core::{AnsiLog, AnsiPalette, BarChart, LineChart};
use std::collections::HashSet;

#[derive(Default)]
pub(super) struct Rich {
    media: Media,
    math: std::cell::OnceCell<rune_kit_core::math::Client>,
    source: HashSet<String>,
    pub folded: HashSet<String>,
}

pub(super) fn user_markdown(content: &str) -> bool {
    content.contains("://") || content.contains(".html") || content.contains("](")
}

pub(super) fn is_diff(kind: RenderBlockCategory, body: &str) -> bool {
    kind == RenderBlockCategory::FileEdit
        && (body.starts_with("diff --git") || body.contains("\n@@ ") || body.starts_with("@@ "))
}

pub(super) fn tool_markdown(kind: RenderBlockCategory, body: &str) -> bool {
    !body.contains('\u{1b}') && !is_diff(kind, body) && (body.contains("://") || body.contains("]("))
}

pub(super) use markup::normalize as normalized_markdown;

fn surface(t: &ShellTokens) -> El {
    col().w_full().min_w(0.).radius(12.).fill(t.surface_card).border(1., t.border)
}
fn code(t: &ShellTokens, id: String, lang: &str, source: &str, card: El) -> El {
    let copy = source.to_string();
    let raw = lang.to_string();
    surface(t)
        .key(&id)
        .child(
            row()
                .w_full()
                .h(36.)
                .px(10.)
                .gap(6.)
                .items_center()
                .child(text(raw).font(t.mono_small_style()).color(t.secondary).truncate())
                .child(spacer())
                .child(
                    button(t, format!("{id}-copy"), "复制")
                        .px(5.)
                        .child(icon(&glyphs::COPY, 14.).color(t.secondary))
                        .child(text("复制").color(t.secondary).font(t.small_style()))
                        .on_press(move |_: &mut OmpAppShell, tx: &mut Tx| tx.copy(copy.clone())),
                ),
        )
        .child(card)
}

fn svg(t: ShellTokens, id: String, source: &str, raw: bool, decoder: &Decoder) -> El {
    let mut head = row()
        .w_full()
        .h(38.)
        .items_center()
        .px(10.)
        .gap(2.)
        .child(text("SVG").font(t.mono_style()).color(t.secondary))
        .child(spacer());
    for (want, label) in [(false, "预览"), (true, "代码")] {
        let key = id.clone();
        head = head.child(
            button(&t, format!("{id}-{want}"), label)
                .px(10.)
                .a11y_selected(want == raw)
                .fill(if raw == want { t.picked } else { rune::Color::TRANSPARENT })
                .child(text(label).font(t.small_style()).color(if want == raw { t.ink } else { t.secondary }))
                .on_press(move |s: &mut OmpAppShell| {
                    if want {
                        s.rich.source.insert(key.clone());
                    } else {
                        s.rich.source.remove(&key);
                    }
                    s.turn_version = s.turn_version.wrapping_add(1);
                }),
        )
    }
    let copy = source.to_string();
    head = head.child(
        tool(&t, format!("{id}-copy"), "复制 SVG", &glyphs::COPY)
            .on_press(move |_: &mut OmpAppShell, tx: &mut Tx| tx.copy(copy.clone())),
    );
    let body = if raw {
        markdown(&t, &t.rune_kit(), Markdown::new(markup::fence("xml", source)).selectable(true).scroll_wide(true))
    } else if let Some(image) = decoder.svg(source)
        && image.error().is_none()
    {
        let [w, h] = image.size().unwrap_or([640, 240]);
        let height = (560. * h as f32 / w.max(1) as f32).clamp(86., 316.);
        el().key(format!("{id}-picture"))
            .w_full()
            .h(height)
            .pixels_fit(image.pixels(), SurfaceFit::Fit)
            .role("button")
            .label("放大 SVG")
            .focusable(true)
            .cursor(Cursor::Pointer)
            .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
                s.preview_images(vec![("SVG".into(), image.clone())], 0, tx)
            })
    } else {
        text("图形无法显示，可切换至代码查看").py(16.).px(12.).font(t.label_style()).color(t.muted)
    };
    surface(&t).key(id).child(head).child(el().w_full().h(1.).fill(t.line)).child(body)
}

fn chart(t: ShellTokens, id: String, source: &str) -> Option<El> {
    let doc: serde_json::Value = serde_json::from_str(source).ok()?;
    let data = doc.get("data").unwrap_or(&doc);
    let first = data["datasets"].get(0);
    let series = first.and_then(|v| v.get("data")).or_else(|| data.get("values")).unwrap_or(data).as_array()?;
    if series.is_empty() || series.len() > 4096 {
        return None;
    }
    let mut labels = Vec::new();
    let mut values = Vec::new();
    for (i, entry) in series.iter().enumerate() {
        let value = entry.get("value").unwrap_or(entry).as_f64()? as f32;
        if !value.is_finite() {
            return None;
        }
        values.push(value);
        labels.push(
            entry
                .get("label")
                .or_else(|| data["labels"].get(i))
                .or_else(|| doc["labels"].get(i))
                .and_then(|n| n.as_str())
                .map(str::to_owned)
                .unwrap_or_else(|| (i + 1).to_string()),
        );
    }
    let label = doc["title"].as_str().or_else(|| first?.get("label")?.as_str()).unwrap_or("图表");
    let chart = if doc["type"] == "line" {
        LineChart::new(&id)
            .label(label)
            .labels(labels)
            .series_colored(label, values, t.accent)
            .height(162.)
            .build(&t.rune_kit())
    } else {
        BarChart::new(&id)
            .label(label)
            .bars(labels.into_iter().zip(values))
            .color(t.accent)
            .height(162.)
            .build(&t.rune_kit())
    };
    Some(
        surface(&t)
            .px(12.)
            .py(10.)
            .gap(6.)
            .child(text(label.to_owned()).font(t.label_style()).color(t.ink))
            .child(chart),
    )
}

pub(super) fn ansi(t: &ShellTokens, src: &str) -> El {
    let mut log = AnsiLog::with_max_lines(src.lines().count().saturating_add(1));
    log.push(src);
    log.finish();
    let kit = t.rune_kit();
    let (plain, style) = log.resolve(&AnsiPalette::from_kit(&kit));
    selectable_text(&kit, &plain).spans(style.spans).w_full().min_w(0.).font(t.mono_style()).color(t.ink).wrap()
}

fn iframe(t: ShellTokens, id: String, src: &str) -> Option<El> {
    let mut lines = src.lines();
    let url = lines.next()?.to_string();
    let title = lines.next().unwrap_or("嵌入网页").to_string();
    let valid = reader::resources::allowed_link(&url);
    Some(
        surface(&t)
            .key(id)
            .px(13.)
            .py(10.)
            .gap(4.)
            .role("link")
            .label(format!("{title} {url}"))
            .focusable(valid)
            .cursor(Cursor::Pointer)
            .hover_fill(t.hover)
            .disabled(!valid)
            .child(
                row()
                    .items_center()
                    .gap(7.)
                    .child(icon(&glyphs::FILE_TEXT, 15.).color(t.accent))
                    .child(text(title).font(t.label_style()).color(t.ink).min_w(0.).grow(1.).truncate())
                    .child(icon(&glyphs::ARROW_RIGHT, 14.).color(t.secondary)),
            )
            .child(text(url.clone()).font(t.small_style()).color(t.accent).truncate())
            .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| s.open_document(&url, tx)),
    )
}

impl OmpAppShell {
    pub(super) fn poll_media(&mut self) -> bool {
        let ready = self.rich.math.get().is_some_and(|client| client.changed());
        if !self.rich.media.poll(&self.assets.media_cache()) && !ready {
            return false;
        }
        self.turn_version = self.turn_version.wrapping_add(1);
        true
    }

    pub(super) fn gallery(
        &self,
        t: &ShellTokens,
        photos: &[&omp_protocol::RenderBlock],
        siblings: &[omp_protocol::RenderBlock],
    ) -> El {
        use std::rc::Rc;
        let decoder = Decoder::new(self);
        let mut images = Vec::new();
        let mut entries = Vec::new();
        for b in photos {
            let (image, failed) = decoder.gallery_image(self, b);
            let page = images.len();
            if let Some(image) = image.as_ref() {
                // File reads pair mention-N (the path) with image-N (the pixels).
                // Only use the sibling from this same entry and index.
                let name = b.segment_id.strip_prefix("image-").and_then(|index| {
                    siblings.iter().find(|m| {
                        m.entry_id == b.entry_id && m.segment_id.strip_prefix("mention-") == Some(index)
                    })
                });
                images.push((name.unwrap_or(b).title.clone(), image.clone()));
            }
            entries.push((&b.block_id, image, page, failed));
        }
        let images = Rc::new(images);
        let multi = photos.len() > 1;
        let mut grid = row().key(format!("read-gallery-{}", photos[0].block_id)).min_w(0.).max_w_full();
        if multi {
            grid = grid.w_full().grid_columns(&[rune::GridTrack::new(0., 1.); 5]).gap(3.);
        }
        let zoom = rune::Curve::tween(0.18, rune::Easing::EASE_OUT);
        for (block, image, page, failed) in entries {
            let key = format!("photo-{block}");
            let tile = if multi {
                el().w_full().min_w(0.).aspect_ratio(0.75).clip_soft(0.)
            } else {
                el().size(150., 114.).max_w_full().radius(12.)
            }
            .fill(t.control);
            let Some(image) = image else {
                let status = if failed { "图片暂不可用" } else { "正在载入图片…" };
                grid = grid.child(tile.center().child(text(status).font(t.small_style()).color(t.muted)));
                continue;
            };
            let photos = Rc::clone(&images);
            // The hit target, clip and focus ring never move. Only the inner pixels zoom.
            let tile = if multi {
                tile.hover_group_pointer().hover_motion(zoom, zoom).child(
                    el().key(format!("thumb-{block}"))
                        .w_full()
                        .h_full()
                        .min_h(0.)
                        .min_w(0.)
                        .pixels_fit(image.pixels(), SurfaceFit::Fill)
                        .group_scale(1.075),
                )
            } else {
                tile.pixels_fit(image.pixels(), SurfaceFit::Fit)
            };
            grid = grid.child(
                tile.key(key.clone())
                    .role("button")
                    .label("放大图片")
                    .focusable(true)
                    .press_on_return()
                    .cursor(Cursor::ZoomIn)
                    .focus_ring(1.5, 0., t.glass_focus)
                    .on_press(move |s: &mut Self, tx: &mut Tx| {
                        s.preview_images((*photos).clone(), page, tx);
                        s.attachments.return_to = Some(key.clone());
                    }),
            );
        }
        grid
    }

    pub(super) fn mention_row(&self, t: &ShellTokens, block: &omp_protocol::RenderBlock) -> El {
        let path = block.title.clone();
        let mut file = row()
            .key(format!("file-mention-{}", block.block_id))
            .max_w_full()
            .min_w(0.)
            .gap(6.)
            .items_center()
            .py(4.)
            .px(8.)
            .radius(7.)
            .child(icon(&glyphs::FILE_TEXT, 14.).color(t.secondary))
            .child(text(path.clone()).font(t.label_style()).color(t.secondary).min_w(0.).truncate())
            .child(text(block.summary.clone()).font(t.small_style()).color(t.muted).shrink_by(0.));
        if reader::resources::allowed_link(&path) && !block.summary.starts_with("已跳过") {
            file = file
                .role("link")
                .label(&path)
                .cursor(Cursor::Pointer)
                .hover_fill(t.hover)
                .focusable(true)
                .press_on_return()
                .focus_ring(1.5, 0., t.glass_focus)
                .on_press(move |s: &mut Self, tx: &mut Tx| s.open_document(&path, tx));
        }
        file
    }

    pub(super) fn document(&self, t: &ShellTokens, id: &str, src: &str, stream: bool) -> El {
        let kit = t.rune_kit();
        let src = markup::normalize(src);
        if rune_kit_core::math::may_have_math(&src) {
            self.rich.math.get_or_init(|| {
                let client = rune_kit_core::math::Client::default();
                if let Some(wake) = &self.waker {
                    client.set_waker(wake.clone());
                }
                client
            });
        }
        let base = if id == "reader-article" { self.document_base() } else { "" };
        let link_base = base.to_string();
        let mut md = Markdown::new(src.as_ref())
            .key(id.to_owned())
            .selectable(true)
            .streaming(stream)
            .scroll_wide(true)
            .wrap_anywhere(true)
            .on_link_tx(move |s: &mut Self, url, tx| {
                s.open_document(&reader::resources::relative_to(&link_base, url), tx)
            })
            .on_link_key(("reader", base))
            .link_targets(reader::resources::allowed_link)
            .text_links("local", reader::hints::text_links);
        if id == "reader-article" {
            md = md.block_keys(
                reader::view::headings(&src).into_iter().map(|(offset, _)| (offset, format!("heading-{offset}"))),
            );
        }
        let tokens = *t;
        if src.contains("![") {
            let media = Decoder::new(self);
            let image_base = base.to_string();
            md = md.images(move |url| media.image(&reader::resources::relative_to(&image_base, url))).image_frame(
                |el, frame| {
                    let img = frame.image.clone();
                    let alt = if frame.alt.is_empty() { "图片" } else { frame.alt }.to_string();
                    el.role("button").focusable(true).label(&alt).cursor(Cursor::Pointer).on_press(
                        move |s: &mut Self, tx: &mut Tx| s.preview_images(vec![(alt.clone(), img.clone())], 0, tx),
                    )
                },
            );
        }
        if src.contains("```") || src.contains("~~~") {
            let media = Decoder::new(self);
            let [code_id, diff_id, svg_id, chart_id, frame_id, ansi_id] = std::array::from_fn(|_| id.to_string());
            let toggled = self.rich.source.clone();
            md = md
                .code_frame(move |body, c| {
                    code(
                        &tokens,
                        format!("code-{code_id}-{}", c.index),
                        c.language.unwrap_or_default(),
                        c.source,
                        body,
                    )
                })
                .diff_frame(move |body, d| {
                    code(&tokens, format!("diff-{diff_id}-{}", d.index), "Diff", d.source, body)
                })
                .fence_renderer("svg", move |content, ctx| {
                    if ctx.open || !content.trim_end().ends_with("</svg>") && !content.trim_end().ends_with("/>") {
                        return None;
                    }
                    let key = format!("svg-{svg_id}-{}", ctx.index);
                    let raw = toggled.contains(&key);
                    Some(svg(tokens, key, content, raw, &media))
                })
                .fence_renderer("chart", move |content, ctx| {
                    chart(tokens, format!("chart-{chart_id}-{}", ctx.index), content)
                })
                .fence_renderer("ansi", move |content, ctx| {
                    Some(
                        surface(&tokens)
                            .key(format!("ansi-{ansi_id}-{}", ctx.index))
                            .px(13.)
                            .py(10.)
                            .child(ansi(&tokens, content)),
                    )
                })
                .fence_renderer("omp-iframe", move |content, ctx| {
                    iframe(tokens, format!("iframe-{frame_id}-{}", ctx.index), content)
                });
        }
        let md = self.highlight_markdown(id, &src, md);
        markdown(t, &kit, self.annotate_links(t, md))
    }
}
