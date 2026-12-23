//! Files are selected separately from body text. Only their Rune Pill positions enter the send layout.
use super::{actionable, bound_press, mix};
use crate::{
    State, controls,
    skin::{Glass, Palette, font, glass, glyph, palette},
};
use rune::{Color, El, Icon, Key, KeyEvent, Tx, col, el, icon, row, text};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const PILL: &str = "omp-file:";
#[cfg(feature = "native")]
pub(crate) use native::IMAGE_LIMIT;

const FILE: Icon = Icon {
    name: "attachment-file",
    view: 36.,
    body: r#"<path d="M8 4a3 3 0 0 1 3-3h12l8 8v22a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3Z" fill="currentColor" fill-opacity=".13" stroke="currentColor" stroke-opacity=".42"/><path d="M23 1v6a2 2 0 0 0 2 2h6" fill="currentColor" fill-opacity=".28"/><path d="M13 11h6m-6 4h12" fill="none" stroke="currentColor" stroke-opacity=".55" stroke-linecap="round"/>"#,
};

#[derive(Default)]
pub(crate) struct View {
    files: BTreeMap<String, Item>,
    number: u64,
    slots: Value,
    pictures: Option<bool>,
    viewer: Option<Viewer>,
    highlighted: Option<u64>,
    nonvisual: bool,
    hover: bool,
    #[cfg(feature = "native")]
    native: native::Import,
    #[cfg(feature = "native")]
    blobs: BTreeMap<String, rune::Image>,
    #[cfg(feature = "native")]
    cache: Option<rune::ImageCache>,
}

struct Item {
    number: u64,
    name: String,
    detail: Option<String>,
    is_image: bool,
    image: Option<rune::Image>,
    invalid: Option<String>,
}

#[derive(Clone)]
pub(crate) struct Picture {
    pub id: String,
    pub title: String,
}

#[derive(Clone)]
struct Preview {
    title: String,
    image: rune::Image,
}

struct Viewer {
    images: Vec<Preview>,
    index: usize,
    origin: String,
    origin_ring: bool,
}

fn available(s: &State) -> bool {
    controls::active(s)
        && !s.show_approval
        && !s.draft.is_composing()
        && s.ui.model_picker.is_none()
        && !s.ui.modal()
        && !modal(s)
}

pub(crate) fn can_attach(s: &State, path: &str) -> bool {
    #[cfg(feature = "native")]
    if s.ui.attachment_view.native.busy() {
        return false;
    }
    available(s)
        && !s.ui.attachments.iter().any(|file| file == path)
        && s.ui.files.iter().any(|file| file == path)
}

pub(crate) fn is_pill(id: &str) -> bool {
    id.starts_with(PILL)
}

#[cfg(feature = "native")]
pub(crate) fn discard_pills(draft: &mut rune::TextEdit) {
    let ranges: Vec<_> = draft
        .pills()
        .filter_map(|(r, id)| is_pill(id).then_some(r))
        .collect();
    if ranges.is_empty() {
        return;
    }
    let (anchor, focus) = (draft.anchor, draft.focus);
    let retained = |at: usize| {
        at - ranges
            .iter()
            .map(|r| at.saturating_sub(r.start).min(r.len()))
            .sum::<usize>()
    };
    let (anchor, focus) = (retained(anchor), retained(focus));
    draft.undo_group(|draft| {
        for range in ranges.into_iter().rev() {
            draft.set_selection(range.start, range.end);
            draft.insert("");
        }
    });
    draft.set_selection(anchor, focus);
}

pub(super) fn number_of(pill: &str) -> Option<u64> {
    let (number, _) = pill.strip_prefix(PILL)?.split_once(':')?;
    number.parse().ok()
}

pub(super) fn highlighted(s: &State) -> Option<u64> {
    s.ui.attachment_view.highlighted
}

#[cfg(feature = "native")]
pub(super) fn highlight_pill(s: &mut State, number: Option<u64>) {
    s.ui.attachment_view.highlighted = number;
}

#[cfg(feature = "native")]
pub(super) fn reference_face(pill: &str) -> Option<(u64, bool)> {
    let (number, id) = pill.strip_prefix(PILL)?.split_once(':')?;
    Some((number.parse().ok()?, image_name(id)))
}

pub(super) fn supports_pictures(s: &State) -> bool {
    s.ui.attachment_view.pictures == Some(true)
}

#[cfg(feature = "native")]
pub(super) fn picture_warning(s: &State) -> Option<Color> {
    (s.ui.attachment_view.pictures == Some(false)).then(|| warning_color(s.ui.dark))
}

pub(super) fn bound_file<'a>(s: &State, pill: &'a str) -> Option<&'a str> {
    let (number, id) = pill.strip_prefix(PILL)?.split_once(':')?;
    let item = s.ui.attachment_view.files.get(id)?;
    (number.parse::<u64>().ok()? == item.number).then_some(id)
}

pub(super) fn press_pill(s: &mut State, pill: &str, _: rune::PointerPress, tx: &mut Tx) -> bool {
    let Some(id) = bound_file(s, pill) else {
        return false;
    };
    let Some(index) = s.ui.attachments.iter().position(|picked| picked == id) else {
        return false;
    };
    tx.scroll_into_view_in("attachments", format!("attachment-{index}"));
    false
}

fn item_pill(id: &str, number: u64) -> String {
    format!("{PILL}{number}:{id}")
}

fn has_images(s: &State) -> bool {
    s.ui.attachments.iter().any(|id| attachment_is_image(s, id))
}

fn attachment_is_image(s: &State, id: &str) -> bool {
    s.ui.attachment_view
        .files
        .get(id)
        .map_or_else(|| image_name(id), |item| item.is_image)
}

fn image_name(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, ext)| {
        matches!(
            ext.to_ascii_lowercase().as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp"
        )
    })
}

pub(crate) fn attach(s: &mut State, path: &str, tx: &mut Tx) -> bool {
    if !can_attach(s, path) {
        return false;
    }
    if image_name(path) && s.ui.attachment_view.pictures == Some(false) {
        nonvisual(s, tx);
        return false;
    }
    super::dismiss(s, tx);
    tx.focus("editor", false);
    #[cfg(feature = "native")]
    if s.live.is_client() {
        native::enqueue(s, native::Source::Known(path.to_owned()), tx);
        return true;
    }
    insert(
        s,
        path.to_owned(),
        path.to_owned(),
        None,
        image_name(path),
        None,
        tx,
    );
    true
}

fn insert(
    s: &mut State,
    id: String,
    name: String,
    detail: Option<String>,
    is_image: bool,
    image: Option<rune::Image>,
    tx: &mut Tx,
) {
    let view = &mut s.ui.attachment_view;
    if let Some(item) = view.files.get_mut(&id)
        && s.ui.attachments.contains(&id)
    {
        item.invalid = None;
        item.detail = detail;
        item.image = image;
        return;
    }
    #[cfg(feature = "native")]
    let next =
        s.ui.attachment_view
            .number
            .max(super::paste::last_number(s))
            + 1;
    #[cfg(not(feature = "native"))]
    let next = view.number + 1;
    let view = &mut s.ui.attachment_view;
    view.number = next;
    let number = view.number;
    let caret = s.draft.focus;
    s.draft
        .replace_with_pill(caret..caret, item_pill(&id, number), &format!("#{number}"));
    view.files.insert(
        id.clone(),
        Item {
            number,
            name,
            detail,
            is_image,
            image,
            invalid: None,
        },
    );
    s.ui.attachments.push(id);
    tx.scroll_into_view_in(
        "attachments",
        format!("attachment-{}", s.ui.attachments.len() - 1),
    );
}

/// Drop authorization when the user edits away its atom. The same ID can't be resurrected by typing or pasting.
pub(crate) fn sync(s: &mut State, _: &mut Tx) {
    let view = &mut s.ui.attachment_view;
    s.ui.attachments.retain(|id| {
        view.files.get(id).is_none_or(|item| {
            let key = item_pill(id, item.number);
            s.draft.pills().any(|(_, pill)| pill == key)
        })
    });
    view.files.retain(|id, _| s.ui.attachments.contains(id));
}

pub(crate) fn capture(s: &mut State) -> Vec<String> {
    let view = &mut s.ui.attachment_view;
    let mut slots = Vec::new();
    let mut ordered = Vec::with_capacity(s.ui.attachments.len());
    let mut projected = 0;
    let mut prior = 0;
    for (range, mark) in s.draft.pills() {
        projected += range.start - prior;
        #[cfg(feature = "native")]
        {
            projected += s.draft.text[prior..range.start]
                .matches("omp-paste:")
                .count();
        }
        if let Some((number, id)) = mark
            .strip_prefix(PILL)
            .and_then(|rest| rest.split_once(':'))
        {
            let end = projected + range.len();
            if !ordered.iter().any(|earlier| earlier == id)
                && s.ui.attachments.iter().any(|picked| picked == id)
                && view
                    .files
                    .get(id)
                    .is_some_and(|item| number.parse::<u64>().ok() == Some(item.number))
            {
                slots.push(json!({"start":projected,"end":end,"id":id}));
                ordered.push(id.to_owned());
            }
            projected = end;
        } else {
            projected += mark.len();
        }
        prior = range.end;
    }
    for id in &s.ui.attachments {
        if !view.files.contains_key(id) && !ordered.contains(id) {
            ordered.push(id.clone());
        }
    }
    view.slots = Value::Array(slots);
    ordered
}

#[cfg(feature = "native")]
pub(crate) fn slots(s: &State) -> &Value {
    &s.ui.attachment_view.slots
}

pub(crate) fn blocked(s: &State) -> bool {
    #[cfg(feature = "native")]
    if s.ui.attachment_view.native.busy() {
        return true;
    }
    let view = &s.ui.attachment_view;
    view.pictures == Some(false) && has_images(s)
        || s.ui.attachments.iter().any(|id| {
            view.files
                .get(id)
                .is_some_and(|item| item.invalid.is_some())
        })
}

pub(crate) fn modal(s: &State) -> bool {
    s.ui.attachment_view.nonvisual || s.ui.attachment_view.viewer.is_some()
}

fn nonvisual(s: &mut State, tx: &mut Tx) {
    s.ui.attachment_view.nonvisual = true;
    let ring = crate::shell::keep_ring(tx);
    tx.focus("keep-image-draft", ring);
}

fn remove(s: &mut State, tx: &mut Tx, id: &str) {
    if !available(s) {
        return;
    }
    s.ui.attachments.retain(|item| item != id);
    if let Some(item) = s.ui.attachment_view.files.remove(id) {
        let key = item_pill(id, item.number);
        let ranges: Vec<_> = s
            .draft
            .pills()
            .filter_map(|(r, p)| (p == key).then_some(r))
            .collect();
        s.draft.undo_group(|draft| {
            for r in ranges.into_iter().rev() {
                draft.set_selection(r.start, r.end);
                draft.insert("");
            }
        });
    }
    tx.focus("editor", false);
}

#[cfg(feature = "native")]
use crate::live::surface::draft_chips;
#[cfg(not(feature = "native"))]
fn draft_chips(_: &State) -> &[(String, String)] {
    &[]
}

pub(super) fn empty(s: &State) -> bool {
    #[cfg(feature = "native")]
    if !s.ui.attachment_view.native.errors.is_empty() {
        return false;
    }
    s.ui.attachments.is_empty() && draft_chips(s).is_empty()
}

#[cfg(feature = "native")]
fn display_size(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} 字节")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KiB", bytes as f64 / 1024.)
    } else {
        format!("{:.1} MiB", bytes as f64 / (1024. * 1024.))
    }
}

pub(super) fn tray(s: &State, key: &'static str, tiles: El) -> El {
    row()
        .key(key)
        .w_full()
        .h(61.)
        .mt(-6.)
        .scroll_x()
        .scroll_x_wheel(true)
        .px(8.)
        .pt(6.)
        .pb(11.)
        .child(tiles.gap(if s.column_width() - 20. <= 430. {
            6.
        } else {
            9.
        }))
}

fn chip_fill(dark: bool, p: Palette, highlight: bool) -> Color {
    let base = if dark {
        Color::srgb(0xc3cde0).alpha(0.09)
    } else {
        Color::srgb(0x5a4a2f).alpha(0.065)
    };
    if highlight {
        let tint = 0.12;
        let alpha = tint + base.a * (1. - tint);
        mix(base, p.active, tint / alpha).alpha(alpha)
    } else {
        base
    }
}

pub(super) fn chip_surface(pane: El, s: &State, highlight: bool, radius: f32) -> El {
    let p = palette(s.ui.dark);
    pane.radius(radius)
        .fill(chip_fill(s.ui.dark, p, highlight))
        .border(
            1.,
            if highlight {
                p.active.alpha(0.41)
            } else {
                p.border
            },
        )
        .backdrop_blur(s.ui.frost().blur(8.))
        .box_shadow(rune::Shadow {
            inset: true,
            y: 1.,
            color: if s.ui.dark {
                Color::WHITE.alpha(1. / 15.)
            } else {
                Color::srgb(0x705221).alpha(5. / 255.)
            },
            ..Default::default()
        })
}

pub(super) fn tile(s: &State, pane: El, highlighted: bool) -> El {
    let p = palette(s.ui.dark);
    let available = (s.column_width() - 20.).max(0.);
    let cap = if available <= 430. {
        178_f32.min(available * 0.68)
    } else {
        235_f32.min(available * 0.82)
    };
    chip_surface(pane.h(44.).max_w(cap).shrink_by(0.), s, highlighted, 11.)
        .hover_fill(chip_fill(s.ui.dark, p, true))
        .hover_border(p.active.alpha(0.41))
        .focus_within_ring(1., -1., p.active.alpha(0.41))
        .layer_opacity(if s.read_only { 0.78 } else { 1. })
}

pub(super) fn file_face(name: &str, p: Palette) -> El {
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let ext = name
        .rsplit_once('.')
        .filter(|(stem, ext)| !stem.is_empty() && !ext.is_empty())
        .map_or("FILE", |(_, ext)| ext);
    let ext: String = ext.chars().take(4).flat_map(char::to_uppercase).collect();
    let color = match ext.as_str() {
        "PPTX" => Color::srgb(0xed6826),
        "TXT" => Color::srgb(0x078d97),
        "INI" | "LOCK" => Color::srgb(0x647a9a),
        _ => mix(p.secondary, p.active, 0.65),
    };
    el().size(35., 36.)
        .inert()
        .child(icon(&FILE, 36.).color(color))
        .child(
            text(ext)
                .font(font(9., 700.).lh(10.))
                .color(Color::WHITE)
                .pin(Some(1.), None, None, Some(4.))
                .px(3.)
                .py(2.)
                .radius(4.)
                .border(1., Color::BLACK.alpha(1. / 15.))
                .fill(mix(Color::srgb(0x031226), color, 0.78))
                .shadow(1., 2., Color::srgb(0x142236).alpha(0.10)),
        )
}

pub(super) fn error_color(dark: bool) -> Color {
    Color::srgb(if dark { 0xff7e85 } else { 0xac4338 })
}

fn warning_color(dark: bool) -> Color {
    Color::srgb(if dark { 0xe5bf6f } else { 0x975e00 })
}

pub(super) fn strip(s: &State) -> El {
    let p = palette(s.ui.dark);
    let error = error_color(s.ui.dark);
    let warn = warning_color(s.ui.dark);
    let blocked = s.ui.attachment_view.pictures == Some(false);
    let mut list = row();
    let explicit = s.ui.attachments.iter().map(|name| (name, None));
    let mounted = draft_chips(s)
        .iter()
        .map(|(name, detail)| (name, Some(detail.as_str())));
    for (index, (id, native_detail)) in explicit.chain(mounted).enumerate() {
        let found = s.ui.attachment_view.files.get(id);
        let name = found.map_or(id.as_str(), |item| &item.name);
        let number = found.map_or(index as u64 + 1, |item| item.number);
        let image = found.and_then(|item| item.image.as_ref());
        let invalid = found.and_then(|item| item.invalid.as_deref());
        let available = native_detail.is_some() || found.is_some() || s.ui.files.contains(id);
        let failed = invalid.is_some() || !available;
        let basename = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let preview = el().size(36., 36.).radius(7.).center().fill(p.hover);
        let image_tile = image.is_some() && !failed;
        let preview = if failed {
            preview.child(glyph("warning", 16., error))
        } else if let Some(image) = image {
            preview
                .pixels_fit(image.pixels(), rune::SurfaceFit::Fit)
                .clip_rounded(7.)
        } else if found.is_some_and(|item| item.is_image) {
            preview.child(glyph("image", 16., p.secondary))
        } else {
            file_face(basename, p)
        };
        let detail = if let Some(reason) = invalid {
            format!("#{number} · {reason}")
        } else if let Some(detail) = native_detail {
            format!("#{number} · {detail}")
        } else if let Some([w, h]) = image.filter(|_| image_tile).and_then(rune::Image::size) {
            format!("{w} × {h}")
        } else if let Some(detail) = found.and_then(|item| item.detail.as_deref()) {
            format!("#{number} · {detail}")
        } else if available {
            format!("#{number} · 工作区文件")
        } else {
            format!("#{number} · 文件已不可用")
        };
        let title = if image_tile {
            row()
                .gap(5.)
                .center_y()
                .child(glyph("image", 12., if blocked { warn } else { p.active }))
                .child(
                    text(format!("#{number}"))
                        .font(font(11., 600.).lh(16.))
                        .color(p.secondary),
                )
        } else {
            text(basename)
                .font(font(13., 500.).lh(16.))
                .color(p.ink)
                .truncate()
        };
        let key = format!("attachment-{index}");
        let mut description = row()
            .grow(1.)
            .min_w(0.)
            .h(42.)
            .pl(4.)
            .pr(10.)
            .gap(8.)
            .center_y()
            .child(preview)
            .child(
                col().shrink().child(title).child(
                    text(&detail)
                        .font(font(11., 400.).lh(16.))
                        .truncate()
                        .color(if failed { error } else { p.secondary }),
                ),
            );
        if image.is_some() || invalid.is_some() {
            let origin = key.clone();
            description = bound_press(
                actionable(s, description.radius(10.).press_scale(0.97), true)
                    .key(format!("view-{key}"))
                    .label(format!("{name}，{detail}")),
                id,
                move |s, tx, id| {
                    #[cfg(feature = "native")]
                    if s.ui
                        .attachment_view
                        .files
                        .get(id)
                        .is_some_and(|item| item.invalid.is_some())
                    {
                        native::enqueue(s, native::Source::Known(id.to_owned()), tx);
                        return;
                    }
                    let mut pictures: Vec<_> =
                        s.ui.attachments
                            .iter()
                            .filter_map(|id| {
                                let item = s.ui.attachment_view.files.get(id)?;
                                Some((
                                    id,
                                    Preview {
                                        title: item.name.clone(),
                                        image: item.image.clone()?,
                                    },
                                ))
                            })
                            .collect();
                    if let Some(at) = pictures.iter().position(|(file, _)| file.as_str() == id) {
                        let images = pictures.drain(..).map(|(_, p)| p).collect();
                        open(s, tx, images, at, format!("view-{origin}"));
                    }
                },
            );
        }
        let paired = s.ui.attachment_view.highlighted == Some(number) && found.is_some();
        let mut item = tile(s, row(), paired)
            .key(key)
            .hover_group()
            .center_y()
            .help(format!("{name} · {detail}"))
            .child(description);
        if image_tile {
            item = item.min_w(110.);
        }
        if native_detail.is_none() && found.is_some() {
            item = item.on_hover_change(move |s: &mut State, over, _| {
                let current = &mut s.ui.attachment_view.highlighted;
                if over {
                    *current = Some(number);
                } else if *current == Some(number) {
                    *current = None;
                }
            });
        }
        if !s.read_only && native_detail.is_none() {
            let remove_button = glass(
                el().key(format!("remove-attachment-{index}"))
                    .label(format!("移除 {name}"))
                    .pin(None, Some(-5.), Some(-5.), None)
                    .size(20., 20.)
                    .center()
                    .group_opacity(if available && !paired { 0. } else { 1. }, 1.)
                    .group_motion(super::tween(s, 0.14), super::tween(s, 0.14))
                    .press_scale(0.97)
                    .child(glyph(
                        "close",
                        11.,
                        if paired { p.ink } else { p.secondary },
                    )),
                s.ui.frost(),
                20.,
                10.,
                Glass::Card,
            )
            .hover_fill(p.popover)
            .hover_border(error.alpha(0.45));
            item = item.child(bound_press(
                actionable(s, remove_button, available).preserve_focus_on_press(true),
                id,
                remove,
            ));
        }
        list = list.child(item);
    }
    let mut strip = col().w_full();
    if !s.ui.attachments.is_empty() || !draft_chips(s).is_empty() {
        strip = strip.child(tray(s, "attachments", list));
    }
    #[cfg(feature = "native")]
    if !s.ui.attachment_view.native.errors.is_empty() {
        strip = strip.child(
            glass(
                row().w_full().center_y().gap(8.).pl(12.).pr(7.).py(5.),
                s.ui.frost(),
                (s.column_width() - 20.).max(0.),
                16.,
                Glass::Card,
            )
            .mb(6.)
            .child(glyph("warning", 14., warn))
            .child(
                col()
                    .key("attachment-errors")
                    .grow(1.)
                    .min_w(0.)
                    .max_h(62.)
                    .scroll(rune::ScrollSpec::default())
                    .gap(2.)
                    .children(s.ui.attachment_view.native.errors.iter().map(|detail| {
                        text(detail.as_str())
                            .font(font(12., 400.).lh(18.))
                            .wrap_anywhere()
                            .color(error)
                    })),
            )
            .child(
                actionable(
                    s,
                    row()
                        .h(32.)
                        .center()
                        .px(8.)
                        .radius(10.)
                        .hover_fill(p.hover)
                        .child(text("清除提示").font(font(13., 400.)).color(p.secondary)),
                    true,
                )
                .on_press(|s: &mut State| s.ui.attachment_view.native.errors.clear()),
            ),
        );
    }
    strip
}

pub(super) fn image_notice(s: &State) -> Option<El> {
    (s.ui.attachment_view.pictures == Some(false) && has_images(s)).then(|| {
        text("图片仍在草稿中。切换模型或移除图片后可发送。")
            .key("image-notice")
            .role("status")
            .font(font(12., 400.).lh(18.))
            .mt(4.)
            .px(7.)
            .color(warning_color(s.ui.dark))
            .wrap_anywhere()
    })
}

fn open(s: &mut State, tx: &mut Tx, images: Vec<Preview>, index: usize, origin: String) {
    if images.get(index).is_none() || s.show_approval {
        return;
    }
    let ring = crate::shell::keep_ring(tx);
    s.ui.attachment_view.viewer = Some(Viewer {
        images,
        index,
        origin,
        origin_ring: ring,
    });
    tx.focus("close-image-preview", ring);
}

fn close(s: &mut State, tx: &mut Tx) {
    if let Some(viewer) = s.ui.attachment_view.viewer.take() {
        let ring = crate::shell::restore_ring(tx, viewer.origin_ring);
        tx.focus(viewer.origin, ring);
    } else if std::mem::take(&mut s.ui.attachment_view.nonvisual) {
        tx.focus("editor", false);
    }
}

fn step(s: &mut State, direction: isize) {
    if let Some(viewer) = &mut s.ui.attachment_view.viewer {
        viewer.index = viewer
            .index
            .saturating_add_signed(direction)
            .min(viewer.images.len() - 1);
    }
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if !modal(s) {
        return false;
    }
    match event.key {
        Key::Escape => close(s, tx),
        Key::Left => step(s, -1),
        Key::Right => step(s, 1),
        _ => return false,
    }
    true
}

pub(crate) fn overlay(s: &State) -> Option<El> {
    let p = palette(s.ui.dark);
    if let Some(viewer) = &s.ui.attachment_view.viewer {
        let item = &viewer.images[viewer.index];
        let ink = Color::srgb(0xefefef);
        let gutter = (s.ui.width * 0.11).min(86.);
        let side = (s.ui.width * 0.015).clamp(6., 24.);
        let step_button = |id, label, icon, enabled, left, right| {
            actionable(
                s,
                el().key(id)
                    .label(label)
                    .pin(left, None, right, None)
                    .top_frac(0.5)
                    .mt(-16.)
                    .size(32., 32.)
                    .center()
                    .radius(16.)
                    .fill(Color::srgb(0x272727))
                    .hover_fill(Color::srgb(0x404040))
                    .layer_opacity(if enabled { 1. } else { 0.5 })
                    .child(glyph(icon, 15., ink)),
                enabled,
            )
            .focus_ring(2., -2., Color::srgb(0xa0a5b0))
        };
        return Some(
            col()
                .key("image-preview")
                .role("dialog")
                .label("图片预览")
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .fill(Color::srgb(0x0b0b0b))
                .modal_tx(false, close)
                .on_key_preview(key)
                .child(
                    row()
                        .w_full()
                        .h(48.)
                        .px((s.ui.width * 0.03).clamp(10., 44.))
                        .gap(8.)
                        .center_y()
                        .child(
                            text(&item.title)
                                .font(font(12., 500.).lh(18.))
                                .color(ink)
                                .truncate()
                                .shrink(),
                        )
                        .child(
                            text(format!("{} / {}", viewer.index + 1, viewer.images.len()))
                                .font(font(12., 400.).lh(18.))
                                .color(Color::srgb(0xa8a8a8)),
                        )
                        .child(el().grow(1.))
                        .child(
                            actionable(
                                s,
                                el().key("close-image-preview")
                                    .label("关闭图片预览")
                                    .size(28., 28.)
                                    .radius(7.)
                                    .center()
                                    .hover_fill(Color::srgb(0x272727))
                                    .child(glyph("close", 15., ink)),
                                true,
                            )
                            .focus_ring(2., -2., Color::srgb(0xa0a5b0))
                            .on_press(close),
                        ),
                )
                .child(
                    el().w_full().grow(1.).min_h(0.).px(gutter).py(4.).child(
                        el().label(&item.title)
                            .w_full()
                            .h_full()
                            .pixels_fit(item.image.pixels(), rune::SurfaceFit::Fit),
                    ),
                )
                .child(el().h(30.))
                .children((viewer.images.len() > 1).then(|| {
                    step_button(
                        "prev-image",
                        "上一张图片",
                        "chevron-left",
                        viewer.index > 0,
                        Some(side),
                        None,
                    )
                    .on_press(|s: &mut State| step(s, -1))
                }))
                .children((viewer.images.len() > 1).then(|| {
                    step_button(
                        "next-image",
                        "下一张图片",
                        "chevron-right",
                        viewer.index + 1 < viewer.images.len(),
                        None,
                        Some(side),
                    )
                    .on_press(|s: &mut State| step(s, 1))
                })),
        );
    }
    if s.ui.attachment_view.nonvisual {
        let stage = s.ui.stage();
        let narrow = s.ui.width <= 600.;
        let width = (stage - 34.).clamp(0., 510.);
        let inset = if narrow { 13. } else { 20. };
        let count =
            s.ui.attachments
                .iter()
                .filter(|id| attachment_is_image(s, id))
                .count();
        let detail = if count > 0 {
            format!("草稿中的 {count} 张图片仍保留。切换模型，或移除图片后再发送。")
        } else {
            "未添加图片。切换到支持图片的模型后，可以重新添加。".into()
        };
        let action = |key: &'static str, label: &'static str, accent| {
            actionable(
                s,
                row()
                    .key(key)
                    .label(label)
                    .h(if accent { 31. } else { 32. })
                    .px(if accent { 15. } else { 12. })
                    .center()
                    .radius(if accent { 7. } else { 10. })
                    .fill(if accent { p.active } else { Color::TRANSPARENT })
                    .hover_fill(if accent {
                        mix(p.popover, p.ink, 0.86)
                    } else {
                        p.ink.alpha(0.10)
                    })
                    .press_scale(0.97)
                    .child(
                        text(label)
                            .font(font(13., if accent { 550. } else { 400. }).lh(19.5))
                            .color(if accent { p.stock } else { p.secondary }),
                    ),
                true,
            )
            .focus_ring(2., -2., p.active)
            .press_on_return()
        };
        return Some(
            el().key("nonvisual-image")
                .role("dialog")
                .label("当前模型不支持图片")
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .pl(s.ui.width - stage)
                .pt(14.)
                .center()
                .fill(if s.ui.dark {
                    Color::srgb(0x03050b).alpha(0.31)
                } else {
                    Color::srgb(0x2b2216).alpha(0.11)
                })
                .modal_tx(false, close)
                .on_key_preview(key)
                .child(
                    glass(
                        col().w(width).padding(1.),
                        s.ui.frost(),
                        width,
                        12.,
                        Glass::Popover,
                    )
                    .child(
                        row()
                            .h(48.)
                            .px(inset)
                            .gap(8.)
                            .center_y()
                            .child(glyph("image", 16., p.active))
                            .child(
                                text("当前模型不支持图片")
                                    .font(font(14., 600.).lh(22.))
                                    .color(p.ink),
                            ),
                    )
                    .child(el().w_full().h(1.).fill(p.line))
                    .child(
                        text(detail)
                            .font(font(14., 400.).lh(21.))
                            .px(20.)
                            .py(13.)
                            .color(p.secondary)
                            .wrap_anywhere(),
                    )
                    .child(el().w_full().h(1.).fill(p.line))
                    .child(
                        row()
                            .w_full()
                            .pl(inset)
                            .pr(11.)
                            .py(9.)
                            .gap(10.)
                            .center_y()
                            .justify_end()
                            .flex_wrap()
                            .child(
                                action("keep-image-draft", "保留草稿", false)
                                    .autofocus()
                                    .focus_ring_always()
                                    .on_press(close),
                            )
                            .child(
                                action("choose-vision-model", "选择支持图片的模型", true).on_press(
                                    |s: &mut State, tx: &mut Tx| {
                                        s.ui.attachment_view.nonvisual = false;
                                        super::picker::open(s, tx, super::Menu::Model);
                                    },
                                ),
                            ),
                    ),
                ),
        );
    }
    None
}

#[cfg(feature = "native")]
pub(crate) fn gallery(s: &State, group: usize, pictures: &[Picture]) -> El {
    let p = palette(s.ui.dark);
    let mut grid = col()
        .key(format!("line-{group}"))
        .label("图片画廊")
        .gap(3.)
        .w_full();
    let columns = 5;
    let gap = 3.;
    let width = (s.conversation_width() - 2. * s.conversation_inset() - (columns - 1) as f32 * gap)
        .max(0.)
        / columns as f32;
    let height = width * (4. / 3.);
    for (line, chunk) in pictures.chunks(columns).enumerate() {
        let mut pair = row().w_full().gap(gap);
        for (index, picture) in chunk.iter().enumerate() {
            let index = line * columns + index;
            let key = format!("gallery-{group}-{index}");
            let Some(image) =
                s.ui.attachment_view
                    .blobs
                    .get(&picture.id)
                    .filter(|image| image.error().is_none())
            else {
                pair = pair.child(
                    el().size(width, height).center().fill(p.control).child(
                        text(format!("{}：图片不可用", picture.title))
                            .font(font(12., 450.).lh(18.))
                            .color(error_color(s.ui.dark))
                            .wrap_anywhere(),
                    ),
                );
                continue;
            };
            let picture_id = picture.id.clone();
            let tile = actionable(
                s,
                el().key(key.clone())
                    .label(format!("查看 {}", picture.title))
                    .help(&picture.title)
                    .size(width, height)
                    .clip_rounded(0.)
                    .hover_group()
                    .fill(p.control)
                    .child(
                        el().w_full()
                            .h_full()
                            .pixels_fit(image.pixels(), rune::SurfaceFit::Fill)
                            .group_scale(1.075)
                            .group_motion(super::tween(s, 0.18), super::tween(s, 0.18))
                            .inert(),
                    ),
                true,
            )
            .focus_ring(2., -2., p.active);
            pair = pair.child(bound_press(tile, &picture_id, move |s, tx, id| {
                let Some(current) = crate::live::surface::gallery_at(s, group) else {
                    return;
                };
                if current.get(index).is_none_or(|p| p.id != id) {
                    return;
                }
                let mut at = None;
                let images = current
                    .iter()
                    .filter_map(|picture| {
                        let image = s.ui.attachment_view.blobs.get(&picture.id)?.clone();
                        if picture.id == id {
                            at = Some(());
                        }
                        Some(Preview {
                            title: picture.title.clone(),
                            image,
                        })
                    })
                    .collect::<Vec<_>>();
                if at.is_some() {
                    let at = current[..index]
                        .iter()
                        .filter(|p| s.ui.attachment_view.blobs.contains_key(&p.id))
                        .count();
                    drop(current);
                    open(s, tx, images, at, key.clone());
                }
            }));
        }
        grid = grid.child(pair);
    }
    grid
}

#[cfg(feature = "native")]
mod native;
#[cfg(feature = "native")]
pub(crate) use native::{
    bind, cancel_pending, clipboard, drop_target, pick, receive, replace_on_pick,
};

#[cfg(not(feature = "native"))]
pub(crate) fn drop_target(_: &State, node: El) -> El {
    node
}

// The scoped View is replaced on root change; keep its serial so old editor undo never revives authority.
pub(crate) fn root_changed(s: &mut View) {
    let number = s.number;
    #[cfg(feature = "native")]
    let (blobs, cache) = (std::mem::take(&mut s.blobs), s.cache.take());
    *s = View {
        number,
        ..View::default()
    };
    #[cfg(feature = "native")]
    {
        s.blobs = blobs;
        s.cache = cache;
    }
}

#[cfg(all(test, feature = "native", feature = "snapshot"))]
mod tests {
    use super::*;

    #[test]
    fn switching_to_nonvisual_model_focuses_keep_without_losing_the_draft() {
        let mut s = State::default();
        s.ui.width = 500.;
        s.ui.height = 620.;
        s.ui.attachments.push("留存图片.png".into());
        s.draft.insert("前🎯后");
        s.draft.set_selection("前🎯".len(), "前".len());
        let mut rt = rune::Runtime::new(
            s,
            |s, _| {
                col()
                    .w_full()
                    .h_full()
                    .child(super::super::composer(s))
                    .children(overlay(s))
            },
            (500., 620.),
            rune::Env::new(false, 1.),
        );
        rt.update(|s, tx| {
            bind(s, tx, &json!({"pictures":true}));
            tx.focus("editor", false);
        });
        rt.frame(0.);
        rt.update(|s, tx| {
            bind(s, tx, &json!({"pictures":false}));
            // 宿主同帧的编辑器焦点请求不能抢过新弹窗，也不能让首焦点环依赖输入方式。
            tx.focus("editor", false);
        });
        rt.frame(0.);

        assert_eq!(rt.presented_focus_key(), Some("keep-image-draft"));
        let keep = rt
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some("keep-image-draft") && element.focused)
            .unwrap();
        let core = rt.core();
        let ring = core.node_focus_ring(core.node_index(&keep.path).unwrap(), None);
        assert!(ring.is_some());
        rt.key(KeyEvent {
            key: Key::Enter,
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        assert!(!modal(&rt.state));
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "前🎯后");
        assert_eq!(
            (rt.state.draft.anchor, rt.state.draft.focus),
            ("前🎯".len(), "前".len())
        );
        assert_eq!(rt.state.ui.attachments, ["留存图片.png"]);
        assert!(rt.state.intent.is_none());
    }
}
