//! TSP holds the source. Rendering never resolves image paths or fetches URLs.
use super::State;
use crate::{
    conversation::{markdown_style, message_font, mono_font},
    dock::IMAGE_LIMIT,
    shell::{action, label},
    skin::{Frost, Glass, glass, glyph, palette},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use rune::{El, Image, ImageCache, ImageLimits, Tx, Waker, col, el, row, text};
use rune_kit_core::{
    AnsiLog, AnsiLogView, BarChart, InputEdit, InputTransform, Kit, LineChart, Markdown,
    MarkdownRenderers, Progress, Spinner, markdown::StreamSourceKey,
};
use serde_json::Value;
use std::{cell::OnceCell, num::NonZeroU8, rc::Rc, sync::Arc};

pub(super) struct Media {
    images: Rc<ImageCache>,
    renderers: [[OnceCell<MarkdownRenderers>; 2]; 2],
}

thread_local! {
    static OFFSCREEN_MEDIA: Media = Media::new(Arc::new(|| {}));
}

impl Media {
    pub(super) fn new(wake: Waker) -> Self {
        Self {
            images: Rc::new(
                ImageCache::new(wake)
                    .with_default_limits(ImageLimits::new().with_gpu_only(true)),
            ),
            renderers: Default::default(),
        }
    }

    fn markdown_parts(&self, frost: Frost) -> (Rc<ImageCache>, MarkdownRenderers) {
        let slot = &self.renderers[frost.dark as usize][frost.scenery as usize];
        let renderers = slot.get_or_init(|| {
            let svg = self.images.clone();
            let html = self.images.clone();
            MarkdownRenderers::new()
                .with_fence("svg", move |src, ctx| {
                    if ctx.open {
                        Some(svg_streaming_card(frost, ctx.available_width.unwrap_or(820.)))
                    } else {
                        svg_image(&svg, src)
                    }
                })
                .with_fence("omp-svg", move |src, ctx| {
                    if ctx.open {
                        Some(svg_streaming_card(frost, ctx.available_width.unwrap_or(820.)))
                    } else {
                        svg_image(&html, src)
                    }
                })
                .with_fence("omp-embed", {
                    let images = self.images.clone();
                    move |src, ctx| embed(&images, frost, ctx.available_width.unwrap_or(820.), src)
                })
                .with_fence("omp-html", move |src, ctx| {
                    Some(html_card(
                        frost,
                        ctx.available_width.unwrap_or(820.),
                        src,
                        ctx.open,
                    ))
                })
                .with_fence("omp-html-streaming", move |src, ctx| {
                    Some(html_card(frost, ctx.available_width.unwrap_or(820.), src, true))
                })
                .with_fence("html", move |src, ctx| {
                    if is_html_document(src) {
                        Some(html_card(
                            frost,
                            ctx.available_width.unwrap_or(820.),
                            src,
                            ctx.open,
                        ))
                    } else if ctx.open && is_html_stream_prefix(src) {
                        Some(html_card(frost, ctx.available_width.unwrap_or(820.), src, true))
                    } else {
                        None
                    }
                })
                .with_fence("htm", move |src, ctx| {
                    if is_html_document(src) {
                        Some(html_card(
                            frost,
                            ctx.available_width.unwrap_or(820.),
                            src,
                            ctx.open,
                        ))
                    } else if ctx.open && is_html_stream_prefix(src) {
                        Some(html_card(frost, ctx.available_width.unwrap_or(820.), src, true))
                    } else {
                        None
                    }
                })
                .with_fence("chart", move |src, ctx| {
                    chart(
                        frost,
                        ctx.available_width.unwrap_or(820.),
                        &serde_json::from_str(src).ok()?,
                    )
                })
                .with_fence("ansi", move |src, _| Some(ansi(frost.dark, src)))
        });
        (self.images.clone(), renderers.clone())
    }
}

pub(crate) fn body(s: &State, source: &str) -> El {
    segment(s, source, false, None)
}

pub(super) fn segment(s: &State, source: &str, stream: bool, key: Option<StreamSourceKey>) -> El {
    markdown(s, stream, key).render_str(&markdown_style(s), source)
}

pub(super) fn markdown(s: &State, stream: bool, key: Option<StreamSourceKey>) -> Markdown {
    let parts = |media: &Media| media.markdown_parts(s.ui.frost());
    let (images, renderers) = match &s.live.timeline.media {
        Some(media) => parts(media),
        None => OFFSCREEN_MEDIA.with(parts),
    };
    let mut view = Markdown::borrowed()
        .streaming(stream)
        .streaming_motion(!s.ui.reduced)
        .stable_block_paths(true)
        .selectable(true)
        .copy_source(true)
        .copy_html(false)
        .mono_tab_columns(NonZeroU8::new(2).unwrap())
        .scroll_wide(true)
        .wrap_anywhere(true)
        .html_as_text(true)
        .input_transform(InputTransform::new(markup_edits))
        .renderers(renderers)
        .images(move |src| data_image(&images, src))
        .link_menu(false)
        .link_targets(crate::live::links::allowed)
        .on_link_tx(|s: &mut State, url, tx| crate::live::links::open(s, tx, url, url))
        .on_link_key("transcript-links");
    if stream && !s.ui.reduced {
        view = view.reveal_graphemes(0.14);
    }
    if let Some(key) = key {
        view = view.stream_key(key);
    }
    view
}

fn strip_svg_preamble(mut src: &str) -> &str {
    src = src.trim_start().trim_start_matches('\u{feff}');
    for _ in 0..8 {
        src = src.trim_start();
        if let Some(rest) = src.strip_prefix("<?") {
            let Some(end) = rest.find("?>") else {
                break;
            };
            src = &rest[end + 2..];
        } else if let Some(rest) = src.strip_prefix("<!--") {
            let Some(end) = rest.find("-->") else {
                break;
            };
            src = &rest[end + 3..];
        } else {
            break;
        }
    }
    src.trim()
}

fn svg_has_drawable_shape(svg: &str) -> bool {
    const SHAPES: &[&str] = &[
        "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "image", "use",
    ];
    SHAPES.iter().any(|tag| contains_tag(svg, tag))
}

fn svg_streaming_card(frost: Frost, width: f32) -> El {
    let p = palette(frost.dark);
    let kit = Kit::neutral(frost.dark);
    let body = row()
        .w_full()
        .px(14.)
        .py(11.)
        .gap(10.)
        .center_y()
        .child(
            el().size(32., 32.)
                .radius(8.)
                .fill(p.control)
                .border(1., p.line)
                .center()
                .child(Spinner::new().color(p.cyan).size(15.).build(&kit)),
        )
        .child(label("SVG", 13.5, 600., p.ink))
        .child(
            row()
                .h(22.)
                .px(8.)
                .gap(5.)
                .center_y()
                .radius(11.)
                .fill(p.picked)
                .child(Spinner::new().color(p.cyan).size(10.).build(&kit))
                .child(label("生成中", 11., 500., p.secondary)),
        );
    glass(body, frost, width, 12., Glass::Card)
}

fn svg_image(cache: &ImageCache, svg: &str) -> Option<El> {
    let svg = strip_svg_preamble(svg);
    if svg.len() > IMAGE_LIMIT || !starts_tag(svg, "svg") || !svg_has_drawable_shape(svg) {
        return None;
    }
    // 栅格缓存按设备像素分配，不能把其宽度当成图中声明的 CSS 宽度。
    let width = attribute(&svg[..tag_end(svg)?], "width")
        .map(str::trim)
        .and_then(|v| v.strip_suffix("px").unwrap_or(v).parse::<f32>().ok())
        .filter(|v| v.is_finite() && *v > 0.)
        .unwrap_or(780.)
        .min(780.);
    let image = cache.svg(Arc::<[u8]>::from(svg.as_bytes()), 780., 1.5);
    Some(picture(image, "SVG")?.max_w(width).self_center())
}

fn data_image(cache: &ImageCache, src: &str) -> Option<Image> {
    let (mime, payload) = src.strip_prefix("data:")?.split_once(',')?;
    let (mime, base64) = mime
        .strip_suffix(";base64")
        .map_or((mime, false), |mime| (mime, true));
    let essence = mime.split(';').next()?;
    if !matches!(
        essence,
        "image/png" | "image/webp" | "image/gif" | "image/jpeg" | "image/svg+xml"
    ) || payload.len()
        > if base64 {
            IMAGE_LIMIT.div_ceil(3) * 4
        } else {
            IMAGE_LIMIT * 3
        }
    {
        return None;
    }
    let bytes = if base64 {
        STANDARD.decode(payload).ok()?
    } else {
        let mut decoded = Vec::with_capacity(payload.len().min(IMAGE_LIMIT));
        let mut chars = payload.bytes();
        while let Some(byte) = chars.next() {
            decoded.push(if byte == b'%' {
                ((chars.next()? as char).to_digit(16)? * 16
                    + (chars.next()? as char).to_digit(16)?) as u8
            } else {
                byte
            });
            if decoded.len() > IMAGE_LIMIT {
                return None;
            }
        }
        decoded
    };
    (bytes.len() <= IMAGE_LIMIT).then(|| cache.load_mime(bytes, essence, 780., 1.5))
}

fn picture(image: Image, alt: &str) -> Option<El> {
    if image.error().is_some() {
        return None;
    }
    Some(
        el().role("image")
            .label(alt)
            .w_full()
            .max_w(image.size().map_or(780., |[w, _]| w as f32))
            .radius(8.)
            .pixels(image.pixels()),
    )
}

fn embed(cache: &ImageCache, frost: Frost, width: f32, source: &str) -> Option<El> {
    let head = source.trim_start();
    let end = tag_end(head)?;
    let tag = &head[..end];
    if starts_tag(tag, "iframe") {
        let url = attribute(tag, "src").unwrap_or_default();
        let title = attribute(tag, "title")
            .filter(|v| !v.is_empty())
            .unwrap_or("内嵌网页");
        return Some(link_card(frost, width, title, url, "会话内不加载网页"));
    }
    let alt = attribute(tag, "alt")
        .or_else(|| attribute(tag, "title"))
        .filter(|v| !v.is_empty())
        .unwrap_or("内嵌图片");
    let url = attribute(tag, "src").unwrap_or_default();
    Some(
        data_image(cache, url)
            .and_then(|img| picture(img, alt))
            .unwrap_or_else(|| link_card(frost, width, alt, url, "图片未内嵌，未读取外部资源")),
    )
}

fn link_card(frost: Frost, width: f32, title: &str, url: &str, note: &str) -> El {
    let p = palette(frost.dark);
    let external = crate::live::links::allowed(url);
    let mut card = col()
        .px(16.)
        .py(14.)
        .gap(3.)
        .w_full()
        .child(label(title, 13.5, 600., p.ink).wrap_anywhere())
        .child(label(note, 12.5, 400., p.secondary).wrap_anywhere());
    if external {
        let (url, title) = (url.to_owned(), title.to_owned());
        card = card
            .child(
                text(url.clone())
                    .font(mono_font(11.5, 17.25))
                    .color(p.muted)
                    .mt(2.)
                    .px(7.)
                    .py(2.)
                    .radius(5.)
                    .fill(p.hover)
                    .border(1., p.line)
                    .self_start()
                    .max_w_frac(1.)
                    .wrap_anywhere()
                    .selectable(true),
            )
            .child(
                row()
                    .role("button")
                    .cursor(rune::Cursor::Pointer)
                    .focusable(true)
                    .focus_ring(1.5, -2., p.glass_focus)
                    .radius(6.)
                    .fill(p.control)
                    .border(1., p.border)
                    .hover(p.hover)
                    .press(p.picked)
                    .mt(7.)
                    .px(11.)
                    .h(28.)
                    .gap(5.)
                    .center_y()
                    .self_start()
                    .child(glyph("external-link", 13., p.secondary))
                    .child(label("打开链接", 12., 400., p.ink))
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        crate::live::links::open(s, tx, &url, &title)
                    }),
            );
    }
    glass(card, frost, width, 12., Glass::Card)
}

pub(crate) fn html_content_id(source: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in source.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn contains_tag(src: &str, name: &str) -> bool {
    let bytes = src.as_bytes();
    let mut i = 0;
    while i + name.len() + 1 < bytes.len() {
        if bytes[i] == b'<'
            && bytes[i + 1..i + 1 + name.len()].eq_ignore_ascii_case(name.as_bytes())
            && bytes
                .get(i + 1 + name.len())
                .is_some_and(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))
        {
            return true;
        }
        i += 1;
    }
    false
}

fn starts_doctype_html(src: &str) -> bool {
    let trimmed = src.trim_start().trim_start_matches('\u{feff}');
    trimmed
        .get(..14)
        .is_some_and(|p| p.eq_ignore_ascii_case("<!doctype html"))
        && trimmed
            .as_bytes()
            .get(14)
            .is_none_or(|b| b.is_ascii_whitespace() || *b == b'>')
}

fn is_html_stream_prefix(src: &str) -> bool {
    let trimmed = src.trim_start().trim_start_matches('\u{feff}');
    if trimmed.len() < 2 {
        return false;
    }
    let prefix: String = trimmed.chars().take(24).collect::<String>().to_ascii_lowercase();
    "<!doctype html".starts_with(&prefix)
        || prefix.starts_with("<!doctype")
        || "<html".starts_with(&prefix)
        || prefix.starts_with("<html")
}

pub(super) fn is_html_document(src: &str) -> bool {
    let trimmed = src.trim_start().trim_start_matches('\u{feff}');
    if starts_doctype_html(trimmed) || starts_tag(trimmed, "html") {
        return true;
    }
    (contains_tag(trimmed, "html")
        && (contains_tag(trimmed, "head")
            || contains_tag(trimmed, "body")
            || contains_tag(trimmed, "script")
            || contains_tag(trimmed, "style")))
        || (contains_tag(trimmed, "head") && contains_tag(trimmed, "body"))
}

fn decode_html_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

pub(super) fn extract_html_title(src: &str) -> Option<String> {
    let bytes = src.as_bytes();
    let mut i = 0;
    while i + 7 < bytes.len() {
        if bytes[i] == b'<'
            && bytes[i + 1..i + 6].eq_ignore_ascii_case(b"title")
            && bytes
                .get(i + 6)
                .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
            && let Some(open_len) = tag_end(&src[i..])
        {
            let body_start = i + open_len;
            let close = src.as_bytes()[body_start..]
                .windows(8)
                .position(|w| w.eq_ignore_ascii_case(b"</title>"))?;
            let inner = decode_html_entities(&src[body_start..body_start + close]);
            let collapsed = inner.split_whitespace().collect::<Vec<_>>().join(" ");
            if collapsed.is_empty() {
                return None;
            }
            return Some(collapsed.chars().take(80).collect());
        }
        i += 1;
    }
    None
}

fn html_card(frost: Frost, width: f32, source: &str, streaming: bool) -> El {
    let p = palette(frost.dark);
    let kit = Kit::neutral(frost.dark);
    let title = extract_html_title(source).unwrap_or_else(|| "HTML 页面".to_owned());
    let id = html_content_id(source);
    let shared: Rc<str> = Rc::from(source);
    let raw_for_copy = Rc::clone(&shared);
    let raw_for_source = Rc::clone(&shared);
    let raw_for_preview = shared;
    let title_for_source = title.clone();
    let title_for_preview = title.clone();
    let narrow = width <= 455.;
    let badge = if streaming {
        el().size(32., 32.)
            .radius(8.)
            .fill(p.control)
            .border(1., p.line)
            .center()
            .child(Spinner::new().color(p.cyan).size(15.).build(&kit))
    } else {
        el().size(32., 32.)
            .radius(8.)
            .fill(p.control)
            .border(1., p.line)
            .center()
            .child(glyph("code", 15., p.cyan))
    };
    let mut header = row()
        .gap(10.)
        .center_y()
        .min_w(0.)
        .grow(1.)
        .shrink()
        .child(badge)
        .child(
            label(title.clone(), 13.5, 600., p.ink)
                .min_w(0.)
                .shrink()
                .max_lines(1)
                .truncate_fade(),
        );
    if streaming {
        header = header.child(
            row()
                .h(22.)
                .px(8.)
                .gap(5.)
                .center_y()
                .radius(11.)
                .fill(p.picked)
                .child(Spinner::new().color(p.cyan).size(10.).build(&kit))
                .child(label("生成中", 11., 500., p.secondary)),
        );
    }
    let copy_btn = row()
        .key(format!("html-copy-{id:x}"))
        .role("button")
        .label("复制源码")
        .cursor(rune::Cursor::Pointer)
        .focusable(true)
        .focus_ring(1.5, -2., p.glass_focus)
        .radius(6.)
        .size(28., 28.)
        .center()
        .fill(p.control)
        .border(1., p.line)
        .hover(p.hover)
        .press(p.picked)
        .child(glyph("copy", 13.5, p.secondary))
        .on_press(move |s: &mut State, tx: &mut Tx| {
            let root = s.ui.current.clone();
            let done_key = format!("html-copy-{id:x}");
            tx.copy_then(raw_for_copy.to_string(), move |s: &mut State, result, tx| {
                if s.ui.current != root {
                    return;
                }
                if result.is_ok() {
                    let due = tx.clock() + 1.6;
                    s.ui.copying = Some((done_key, due));
                    tx.wake_at_key(rune::WakeKey::new(0x434f5059), due);
                } else {
                    s.live.notice = "未能写入剪贴板，请重试。".into();
                }
            });
        });
    let source_btn = row()
        .key(format!("html-source-{id:x}"))
        .role("button")
        .label("查看源码")
        .cursor(rune::Cursor::Pointer)
        .focusable(true)
        .focus_ring(1.5, -2., p.glass_focus)
        .radius(6.)
        .h(28.)
        .px(10.)
        .center_y()
        .fill(p.control)
        .border(1., p.border)
        .hover(p.hover)
        .press(p.picked)
        .child(label("查看源码", 12., 400., p.ink))
        .on_press(move |s: &mut State, tx: &mut Tx| {
            crate::live::links::open_html(s, tx, &title_for_source, Rc::clone(&raw_for_source), true);
        });
    let mut preview_btn = row()
        .key(format!("html-preview-{id:x}"))
        .role("button")
        .label("预览页面")
        .focus_ring(1.5, -2., p.glass_focus)
        .radius(6.)
        .h(28.)
        .px(11.)
        .gap(5.)
        .center_y()
        .disabled(streaming)
        .opacity(if streaming { 0.48 } else { 1. })
        .fill(if streaming { p.control } else { p.cyan })
        .child(glyph(
            "eye",
            13.,
            if streaming { p.muted } else { p.cta_ink },
        ))
        .child(label(
            "预览页面",
            12.,
            500.,
            if streaming { p.muted } else { p.cta_ink },
        ));
    if !streaming {
        preview_btn = preview_btn
            .cursor(rune::Cursor::Pointer)
            .focusable(true)
            .hover(p.cyan.alpha(0.86))
            .press(p.cyan.alpha(0.74))
            .on_press(move |s: &mut State, tx: &mut Tx| {
                crate::live::links::open_html(s, tx, &title_for_preview, Rc::clone(&raw_for_preview), false);
            });
    }
    let actions = row()
        .gap(6.)
        .center_y()
        .child(copy_btn)
        .child(source_btn)
        .child(preview_btn);
    let body = if narrow {
        col()
            .w_full()
            .px(14.)
            .py(11.)
            .gap(10.)
            .child(header)
            .child(row().w_full().justify_end().child(actions))
    } else {
        row()
            .w_full()
            .px(14.)
            .py(11.)
            .gap(12.)
            .center_y()
            .child(header)
            .child(actions)
    };
    glass(body, frost, width, 12., Glass::Card)
}

fn starts_tag(src: &str, name: &str) -> bool {
    src.strip_prefix('<')
        .and_then(|src| src.get(..name.len()))
        .is_some_and(|start| start.eq_ignore_ascii_case(name))
        && src
            .as_bytes()
            .get(name.len() + 1)
            .is_some_and(|c| c.is_ascii_whitespace() || matches!(c, b'>' | b'/'))
}

fn tag_end(tag: &str) -> Option<usize> {
    let mut quote = None;
    for (i, b) in tag.bytes().enumerate() {
        match quote {
            Some(q) if b == q => quote = None,
            None if matches!(b, b'\'' | b'"') => quote = Some(b),
            None if b == b'>' => return Some(i + 1),
            _ => {}
        }
    }
    None
}

fn attribute<'a>(tag: &'a str, key: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let mut i = 1;
    while bytes.get(i).is_some_and(u8::is_ascii_alphanumeric) {
        i += 1;
    }
    while i < bytes.len() {
        while bytes.get(i).is_some_and(u8::is_ascii_whitespace) {
            i += 1;
        }
        let start = i;
        while bytes
            .get(i)
            .is_some_and(|b| !b.is_ascii_whitespace() && !matches!(b, b'=' | b'>' | b'/'))
        {
            i += 1;
        }
        if i == start {
            break;
        }
        let name = &tag[start..i];
        while bytes.get(i).is_some_and(u8::is_ascii_whitespace) {
            i += 1;
        }
        if bytes.get(i) != Some(&b'=') {
            continue;
        }
        i += 1;
        while bytes.get(i).is_some_and(u8::is_ascii_whitespace) {
            i += 1;
        }
        let quote = bytes.get(i).copied().filter(|b| matches!(b, b'"' | b'\''));
        i += usize::from(quote.is_some());
        let start = i;
        while bytes.get(i).is_some_and(|b| match quote {
            Some(q) => q != *b,
            None => !b.is_ascii_whitespace() && *b != b'>',
        }) {
            i += 1;
        }
        if name.eq_ignore_ascii_case(key) {
            return Some(&tag[start..i]);
        }
        i += usize::from(quote.is_some());
    }
    None
}

fn fence(language: &str, source: &str) -> String {
    let depth = source.split(|c| c != '`').map(str::len).max().unwrap_or(0) + 1;
    let marker = "`".repeat(depth.max(3));
    format!("{marker}{language}\n{source}\n{marker}")
}

fn markup_edits(source: &str) -> Vec<InputEdit> {
    if !source.contains('<') {
        return Vec::new();
    }
    let mut edits = Vec::new();
    let mut at = 0;
    let mut code: Option<(u8, usize)> = None;
    let mut inline = 0;
    'lines: while at < source.len() {
        let rest = &source[at..];
        let line = rest.split_once('\n').map_or(rest, |(line, _)| line);
        let advance = (line.len() + 1).min(rest.len());
        if at == 0 || source.as_bytes()[at - 1] == b'\n' {
            let head = line.trim_start_matches(' ');
            if head.is_empty() {
                inline = 0;
            }
            if line.len() - head.len() >= 4 || head.starts_with('\t') {
                at += advance;
                continue;
            }
            if let Some(&b @ (b'`' | b'~')) = head.as_bytes().first() {
                let n = head.bytes().take_while(|c| *c == b).count();
                if n >= 3 {
                    match code {
                        None => code = Some((b, n)),
                        Some((open, len))
                            if b == open && n >= len && head[n..].trim().is_empty() =>
                        {
                            code = None
                        }
                        _ => {}
                    }
                    inline = 0;
                    at += advance;
                    continue;
                }
            }
        }
        if code.is_none() {
            let mut i = 0;
            let bytes = line.as_bytes();
            while let Some(b) = bytes.get(i).copied() {
                if b == b'`' {
                    let n = bytes[i..].iter().take_while(|&&c| c == b'`').count();
                    inline = match inline {
                        0 => n,
                        open if open == n => 0,
                        open => open,
                    };
                    i += n;
                    continue;
                }
                if b == b'\\' && inline == 0 {
                    i += 2;
                    continue;
                }
                if b == b'<' && inline == 0 {
                    let tail = &rest[i..];
                    if let Some(comment) = tail.strip_prefix("<!--") {
                        at += i + comment.find("-->").map_or(tail.len(), |end| end + 7);
                        continue 'lines;
                    }
                    if starts_doctype_html(tail) || starts_tag(tail, "html") {
                        let start = at + i;
                        if let Some(close) = tail
                            .as_bytes()
                            .windows(7)
                            .position(|w| w.eq_ignore_ascii_case(b"</html>"))
                        {
                            let end = close + 7;
                            edits.push(InputEdit::new(
                                start..start + end,
                                format!("\n\n{}\n\n", fence("omp-html", &tail[..end])),
                            ));
                            at = start + end;
                            continue 'lines;
                        }
                        edits.push(InputEdit::new(
                            start..source.len(),
                            format!("\n\n{}\n\n", fence("omp-html-streaming", tail)),
                        ));
                        break 'lines;
                    }
                    if let Some((kind, end)) = markup_block(tail) {
                        let start = at + i;
                        edits.push(InputEdit::new(
                            start..start + end,
                            format!("\n\n{}\n\n", fence(kind, &tail[..end])),
                        ));
                        at = start + end;
                        continue 'lines;
                    }
                    if (starts_tag(tail, "script") || starts_tag(tail, "style"))
                        && tag_end(tail).is_some()
                    {
                        // Unclosed raw-text element: skip body so inner backticks/tags don't trigger edits.
                        break 'lines;
                    }
                }
                i += 1;
            }
        }
        at += advance;
    }
    edits
}

fn tag_block_end(tail: &str, close: &[u8]) -> Option<usize> {
    let head = tag_end(tail)?;
    if tail[..head].trim_end_matches('>').trim_end().ends_with('/') {
        return Some(head);
    }
    tail.as_bytes()[head..]
        .windows(close.len())
        .position(|value| value.eq_ignore_ascii_case(close))
        .map(|pos| head + pos + close.len())
}

fn markup_block(tail: &str) -> Option<(&'static str, usize)> {
    if starts_tag(tail, "img") {
        return tag_end(tail).map(|n| ("omp-embed", n));
    }
    if starts_tag(tail, "iframe") {
        return tag_block_end(tail, b"</iframe>").map(|end| ("omp-embed", end));
    }
    if starts_tag(tail, "svg") {
        return tag_block_end(tail, b"</svg>").map(|end| ("omp-svg", end));
    }
    if starts_tag(tail, "script") {
        return tag_block_end(tail, b"</script>").map(|end| ("js", end));
    }
    if starts_tag(tail, "style") {
        return tag_block_end(tail, b"</style>").map(|end| ("css", end));
    }
    None
}

fn ansi(dark: bool, src: &str) -> El {
    let mut log = AnsiLog::new();
    log.push(src);
    log.finish();
    let mut kit = Kit::neutral(dark);
    kit.c.text_base = palette(dark).ink;
    AnsiLogView::new(&log)
        .style(mono_font(12., 12. * 1.58))
        .pad_x(14.)
        .pad_y(10.)
        .internal_scroll(false)
        .build(&kit)
}

fn chart(frost: Frost, width: f32, p: &Value) -> Option<El> {
    let dark = frost.dark;
    let kind = p["kind"].as_str()?;
    let summary = text_value(&p["summary"]);
    let kit = Kit::neutral(dark);
    let series = || {
        p["series"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|point| {
                let value = point["value"].as_f64()? as f32;
                value
                    .is_finite()
                    .then(|| (point["label"].as_str().unwrap_or_default(), value))
            })
    };
    let range = p["min"]
        .as_f64()
        .zip(p["max"].as_f64())
        .map(|(a, b)| (a as f32, b as f32));
    let view = match kind {
        "bars" => {
            let mut graph = BarChart::new("bars")
                .height(138.)
                .label(&summary)
                .bars(series());
            if let Some((a, b)) = range {
                graph = graph.range(a, b);
            }
            graph.build(&kit)
        }
        "spark" => {
            let (labels, values): (Vec<_>, Vec<_>) = series().unzip();
            let mut graph = LineChart::new("spark")
                .height(138.)
                .label(&summary)
                .labels(labels)
                .series(&summary, values);
            if let Some((a, b)) = range {
                graph = graph.range(a, b);
            }
            graph.build(&kit)
        }
        _ => return None,
    };
    let mut card = col().w_full();
    if !summary.is_empty() {
        let skin = palette(dark);
        card = card
            .child(
                row()
                    .min_h(38.)
                    .px(12.)
                    .py(5.)
                    .w_full()
                    .center_y()
                    .child(label(summary, 12., 500., skin.secondary).wrap_anywhere()),
            )
            .child(el().w_full().h(1.).fill(skin.line).inert());
    }
    Some(glass(
        card.child(col().w_full().padding(12.).child(view)),
        frost,
        width,
        12.,
        Glass::Card,
    ))
}

pub(super) fn text_value(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.to_owned();
    }
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| span["t"].as_str())
        .collect()
}

pub(super) struct Block {
    kind: Kind,
    props: Value,
    /// Derived Markdown/JSON source cached lazily on first render so frames do not re-format.
    cached_source: OnceCell<String>,
}

#[derive(Clone, Copy)]
enum Kind {
    Markdown,
    Code,
    Diff,
    Ansi,
    Math,
    Chart,
    Web,
    Table,
    Json,
    Kv,
    Progress,
    Elapsed,
    Rate,
    Text,
}

impl Block {
    pub(super) fn project(node: &Value) -> Option<Self> {
        Self::project_node(node, false)
    }

    pub(super) fn project_node(node: &Value, thought_extension: bool) -> Option<Self> {
        let kind = match node["k"].as_str()? {
            "md" if thought_extension => Kind::Markdown,
            "code" => Kind::Code,
            "diff" => Kind::Diff,
            "ansi" => Kind::Ansi,
            "math" => Kind::Math,
            "chart" => Kind::Chart,
            "web" => Kind::Web,
            "table" => Kind::Table,
            "json" => Kind::Json,
            "kv" => Kind::Kv,
            "progress" => Kind::Progress,
            "elapsed" => Kind::Elapsed,
            "rate" => Kind::Rate,
            "seg" | "shimmer" | "text" => Kind::Text,
            _ => return None,
        };
        let props = &node["p"];
        if matches!(kind, Kind::Text) && !props["text"].is_string() && !props["spans"].is_array() {
            return None;
        }
        Some(Self {
            kind,
            props: props.clone(),
            cached_source: OnceCell::new(),
        })
    }

    fn diff_source(p: &Value) -> String {
        if let Some(source) = p["text"].as_str() {
            return fence("diff", source);
        }
        use std::fmt::Write;
        let mut source = String::new();
        for hunk in p["hunks"].as_array().into_iter().flatten() {
            let lines = || {
                hunk["lines"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
            };
            let old = lines()
                .filter(|line| !line.starts_with(['+', '\\']))
                .count();
            let new = lines()
                .filter(|line| !line.starts_with(['-', '\\']))
                .count();
            let _ = writeln!(
                source,
                "@@ -{},{old} +{},{new} @@",
                hunk["oldStart"], hunk["newStart"]
            );
            for line in lines() {
                let _ = writeln!(source, "{line}");
            }
        }
        fence("diff", &source)
    }

    fn cached_markdown(&self, build: impl FnOnce() -> String) -> &str {
        self.cached_source.get_or_init(build).as_str()
    }

    pub(super) fn render(&self, s: &State, i: usize) -> El {
        let p = &self.props;
        let dark = s.ui.dark;
        let skin = palette(dark);
        let width = || s.conversation_width() - 2. * s.conversation_inset();
        let text = || p["text"].as_str().unwrap_or_default();
        let body = match self.kind {
            Kind::Markdown => segment(s, text(), p["stream"] == true, None),
            Kind::Code => {
                let source = self.cached_markdown(|| {
                    let language = p["lang"]
                        .as_str()
                        .or_else(|| {
                            p["path"]
                                .as_str()
                                .and_then(|path| path.rsplit_once('.').map(|(_, ext)| ext))
                        })
                        .unwrap_or_default();
                    let language = language
                        .split_whitespace()
                        .next()
                        .filter(|s| {
                            s.bytes().all(|b| {
                                b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'+')
                            })
                        })
                        .unwrap_or_default();
                    fence(language, text())
                });
                segment(s, source, p["stream"] == true, None)
            }
            Kind::Diff => {
                let source = self.cached_markdown(|| Self::diff_source(p));
                segment(s, source, p["stream"] == true, None)
            }
            Kind::Ansi => ansi(dark, text()),
            Kind::Math => {
                let source = self.cached_markdown(|| {
                    if p["display"] == false {
                        format!("\\({}\\)", text())
                    } else {
                        format!("$$\n{}\n$$", text())
                    }
                });
                body(s, source)
            }
            Kind::Chart => chart(s.ui.frost(), width(), p).unwrap_or_else(|| {
                let source = self.cached_markdown(|| fence("json", &p.to_string()));
                segment(s, source, p["stream"] == true, None)
            }),
            Kind::Web => link_card(
                s.ui.frost(),
                width(),
                p["title"].as_str().unwrap_or("内嵌网页"),
                p["url"].as_str().unwrap_or_default(),
                "会话内不加载网页",
            ),
            Kind::Table => {
                let source = self.cached_markdown(|| table_source(p));
                markdown(s, false, None).render_str(&markdown_style(s).text_width(width()), source)
            }
            Kind::Json => {
                let source = self.cached_markdown(|| {
                    fence(
                        "json",
                        &serde_json::to_string_pretty(&p["value"]).unwrap_or_default(),
                    )
                });
                segment(s, source, p["stream"] == true, None)
            }
            Kind::Progress => Progress::new(p["value"].as_f64().map(|v| v.clamp(0., 1.) as f32))
                .label(text_value(&p["label"]))
                .show_value()
                .color(skin.cyan)
                .height(5.)
                .build(&Kit::neutral(dark)),
            Kind::Elapsed => label(
                duration(
                    p["stopped"]
                        .as_u64()
                        .or_else(|| p["age"].as_u64())
                        .unwrap_or_default(),
                ),
                12.,
                400.,
                skin.muted,
            ),
            Kind::Rate => label(rate(p), 12., 400., skin.muted),
            Kind::Text => span_line(s, p),
            Kind::Kv => {
                let mut table = col().w_full().gap(3.);
                for item in p["items"].as_array().into_iter().flatten() {
                    table = table.child(
                        row()
                            .w_full()
                            .gap(10.)
                            .child(
                                label(text_value(&item["k"]), 12., 500., skin.muted)
                                    .wrap_anywhere(),
                            )
                            .child(
                                label(text_value(&item["v"]), 13., 400., skin.ink)
                                    .min_w(0.)
                                    .wrap_anywhere()
                                    .selectable(true),
                            ),
                    );
                }
                table
            }
        };
        col().key(format!("line-{i}")).w_full().child(body)
    }
}

pub(super) fn duration(ms: u64) -> String {
    if ms < 60_000 {
        format!("{:.1} 秒", ms as f64 / 1000.)
    } else {
        format!("{}:{:02}", ms / 60_000, ms / 1000 % 60)
    }
}

pub(super) fn rate(p: &Value) -> String {
    p["value"].as_f64().map_or_else(String::new, |v| {
        format!("{v:.1} {}", p["unit"].as_str().unwrap_or_default())
    })
}

pub(super) fn span_line(s: &State, p: &Value) -> El {
    let skin = palette(s.ui.dark);
    if let Some(source) = p["text"].as_str() {
        return text(source.to_owned())
            .font(message_font())
            .color(skin.ink)
            .wrap_anywhere()
            .selectable(true);
    }
    let spans = p["spans"].as_array().into_iter().flatten();
    if !spans.clone().any(|span| {
        span["href"]
            .as_str()
            .is_some_and(crate::live::links::allowed)
    }) {
        return text(text_value(&p["spans"]))
            .font(message_font())
            .color(skin.ink)
            .wrap_anywhere()
            .selectable(true);
    }
    let mut line = row().w_full().wrap();
    for span in spans {
        let title = span["t"].as_str().unwrap_or_default();
        let elem = if let Some(url) = span["href"]
            .as_str()
            .filter(|url| crate::live::links::allowed(url))
        {
            let (url, title) = (url.to_owned(), title.to_owned());
            action(
                s,
                text(title.clone())
                    .font(message_font())
                    .color(skin.cyan)
                    .wrap_anywhere(),
                &title,
            )
            .on_press(move |s: &mut State, tx: &mut Tx| {
                crate::live::links::open(s, tx, &url, &title)
            })
        } else {
            text(title.to_owned())
                .font(message_font())
                .color(skin.ink)
                .wrap_anywhere()
                .selectable(true)
        };
        line = line.child(elem);
    }
    line
}

fn table_source(p: &Value) -> String {
    let Some(cols) = p["cols"].as_array() else {
        return String::new();
    };
    fn cell(out: &mut String, value: &Value) {
        out.push_str("| ");
        for ch in text_value(value).chars() {
            match ch {
                '|' | '\\' => {
                    out.push('\\');
                    out.push(ch);
                }
                '\r' | '\n' => out.push(' '),
                _ => out.push(ch),
            }
        }
        out.push(' ');
    }
    let mut out = String::new();
    for column in cols {
        cell(&mut out, &column["head"]);
    }
    out.push_str("|\n");
    for column in cols {
        out.push_str(match column["align"].as_str() {
            Some("center") => "| :---: ",
            Some("end") => "| ---: ",
            _ => "| --- ",
        });
    }
    out.push_str("|\n");
    for row in p["rows"].as_array().into_iter().flatten() {
        for column in cols {
            cell(
                &mut out,
                &row["cells"][column["id"].as_str().unwrap_or_default()],
            );
        }
        out.push_str("|\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markup_changes_only_display_and_respects_fences() {
        let source = "before\n\n```html\n<img src='x'>\n```\n\n<iframe src=\"https://example.org/?q=>\" title='页面'></iframe>\n\n<svg viewBox='0 0 8 8'>\n<path d='M0 0h8'/>\n</svg>\n\n尾段";
        let edits = markup_edits(source);
        assert_eq!(edits.len(), 2);
        assert!(source[edits[0].range.clone()].starts_with("<iframe"));
        assert!(edits[1].replacement.contains("<path d='M0 0h8'/>"));
        assert_eq!(
            attribute(
                "<iframe title = '页面' src=\"https://example.org/?q=>\">",
                "src"
            ),
            Some("https://example.org/?q=>")
        );
        assert!(markup_edits("<img src='unfinished\n\n# next").is_empty());
        let inline = "正文 `<img src='a'>` <img alt='图'> 接着 <iframe src='https://example.org'></iframe> 末尾";
        let edits = markup_edits(inline);
        assert_eq!(edits.len(), 2);
        assert_eq!(&inline[edits[0].range.clone()], "<img alt='图'>");
        assert_eq!(&inline[edits[1].range.end..], " 末尾");
        let with_script = "<svg viewBox='0 0 8 8'><path d='M0 0h8'/></svg>\n<script>const x = `<img src='a'><svg/>`; <!-- c --></script>\n<style>.a{color:red;}</style>";
        let edits = markup_edits(with_script);
        assert_eq!(edits.len(), 3);
        assert!(edits[0].replacement.starts_with("\n\n```omp-svg\n"));
        assert!(edits[1].replacement.starts_with("\n\n```js\n"));
        assert!(edits[1].replacement.contains("<img src='a'>"));
        assert!(edits[2].replacement.starts_with("\n\n```css\n"));
        let upper_svg = "<svg viewBox='0 0 8 8'><path d='M0 0h8'/></SVG>";
        let edits = markup_edits(upper_svg);
        assert_eq!(edits.len(), 1);
        assert_eq!(&upper_svg[edits[0].range.clone()], upper_svg);
        let self_close_svg = "<svg viewBox='0 0 8 8' / > 尾";
        let edits = markup_edits(self_close_svg);
        assert_eq!(edits.len(), 1);
        assert_eq!(&self_close_svg[edits[0].range.clone()], "<svg viewBox='0 0 8 8' / >");
        let unclosed_script = "<SCRIPT>const s = '<svg/><img src=\"x\">';";
        assert!(markup_edits(unclosed_script).is_empty());
    }

    #[test]
    fn data_loader_never_accepts_paths_or_external_urls() {
        let cache = ImageCache::new(Arc::new(|| {}));
        for src in [
            "https://example.org/a.png",
            "file:///secret.png",
            "local://private",
            "//host/pic.png",
            "data:text/html,<img src='https://example.org'>",
            "data:image/png;base64,invalid!",
        ] {
            assert!(data_image(&cache, src).is_none());
        }
    }

    #[test]
    fn html_document_detection_and_unfenced_splitting_work_for_complete_and_streaming() {
        let complete = "前面说明\n\n<!DOCTYPE html>\n<html><head><title>演示 &amp; 测试</title></head><body><h1>Hi</h1></body></html>\n\n后续";
        let edits = markup_edits(complete);
        assert_eq!(edits.len(), 1);
        assert!(edits[0].replacement.starts_with("\n\n```omp-html\n"));
        assert!(edits[0].replacement.contains("</html>"));
        assert_eq!(
            extract_html_title(&complete[edits[0].range.clone()]).as_deref(),
            Some("演示 & 测试")
        );

        let streaming = "输出如下：\n<!doctype html><html><head><title>生成</title></head><body><div";
        let edits = markup_edits(streaming);
        assert_eq!(edits.len(), 1);
        assert!(edits[0].replacement.starts_with("\n\n```omp-html-streaming\n"));
        assert!(edits[0].range.end == streaming.len());

        assert!(is_html_document("<!DOCTYPE html><html></html>"));
        assert!(is_html_document("<html><body>ok</body></html>"));
        assert!(!is_html_document("<img src='x'>"));
        assert!(!is_html_document("<span>inline</span>"));
        assert!(is_html_stream_prefix("<!DOC"));
        assert!(is_html_stream_prefix("<ht"));
        assert!(!is_html_stream_prefix("div"));
    }

    #[test]
    fn svg_preamble_and_drawable_shape_guards_prevent_blank_placeholders() {
        let commented = "<?xml version=\"1.0\"?>\n<!-- generated -->\n<svg viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"10\"/></svg>";
        assert!(starts_tag(strip_svg_preamble(commented), "svg"));
        assert!(svg_has_drawable_shape(commented));
        let text_only = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"200\" height=\"100\"><text x=\"10\" y=\"50\">Hi</text></svg>";
        assert!(!svg_has_drawable_shape(text_only));
        let cache = ImageCache::new(Arc::new(|| {}));
        assert!(svg_image(&cache, text_only).is_none());
    }
}
