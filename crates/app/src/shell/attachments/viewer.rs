//! R8 image viewer, measured inside the client area below the Windows caption.
use super::*;
use crate::shell::{TOPBAR_HEIGHT, tokens::ShellTokens};
use rune::{Color, ColorScheme, El, SurfaceFit, TextStyle, col, el, icon, row, spacer, text};
use rune_kit::{ScrollBar, ScrollBarStyle, glyphs};

const ZOOMS: [u16; 5] = [50, 75, 100, 150, 200];
const ZOOM: &str = "image-preview-zoom";
const TOOLBAR: f32 = 48.;
const FOOT: f32 = 30.;
const INK: u32 = 0xefefef;
const BACKGROUND: u32 = 0x0b0b0b;
const SELECT: u32 = 0x1c1c1c;
const EDGE: u32 = 0x686868;
const HOVER: u32 = 0x404040;
const MUTED: u32 = 0xa8a8a8;

fn basename(title: &str) -> &str {
    let name = title.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if name.is_empty() || name == "." || name == ".." || title.starts_with("data:") || title.starts_with("blob:") {
        "图片"
    } else {
        name
    }
}

fn zoom_key(index: usize) -> String {
    format!("{ZOOM}-{}", ZOOMS[index])
}

fn control(t: &ShellTokens, key: impl Into<String>, label: &str) -> El {
    button(t, key, label)
        .focus_ring(1.5, 1., Color::srgb(INK))
        .hover_fill(Color::srgb(HOVER))
        .press_fill(Color::srgb(EDGE))
}

impl OmpAppShell {
    pub(in crate::shell) fn preview_images(&mut self, images: Vec<(String, Image)>, page: usize, tx: &mut Tx) {
        if page >= images.len() {
            return;
        }
        self.attachments.preview = images;
        self.attachments.return_to = tx.focused().map(str::to_owned);
        self.attachments.page = page;
        self.attachments.zoom = 2;
        self.attachments.zoom_menu = None;
        self.show_panel(Panel::Image, tx);
        tx.set_color_scheme(ColorScheme::Dark);
        tx.focus_when_shown("image-preview-close", false);
    }

    fn flip_image(&mut self, next: bool) {
        let n = self.attachments.preview.len().max(1);
        self.attachments.page = (self.attachments.page + if next { 1 } else { n - 1 }) % n;
    }

    fn zoom_options(&mut self, open: bool, tx: &mut Tx) {
        let index = self.attachments.zoom;
        self.attachments.zoom_menu = open.then_some(index);
        if open { tx.focus_when_shown(zoom_key(index), true) } else { tx.focus_when_shown(ZOOM, false) }
    }

    fn choose_zoom(&mut self, index: usize, tx: &mut Tx) {
        self.attachments.zoom = index;
        self.zoom_options(false, tx)
    }

    pub(super) fn viewer_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        let activate = e.key == Key::Enter || matches!(&e.key, Key::Text(s) if s==" ");
        if let Some(i) = self.attachments.zoom_menu {
            let next = match e.key {
                Key::Escape | Key::Tab => {
                    self.zoom_options(false, tx);
                    return true;
                }
                Key::Up | Key::Left => i.saturating_sub(1),
                Key::Down | Key::Right => (i + 1).min(ZOOMS.len() - 1),
                Key::Home => 0,
                Key::End => ZOOMS.len() - 1,
                _ if activate => {
                    self.choose_zoom(i, tx);
                    return true;
                }
                _ => return false,
            };
            self.attachments.zoom_menu = Some(next);
            tx.focus_when_shown(zoom_key(next), true);
            return true;
        }
        if tx.focused() == Some(ZOOM) {
            let i = self.attachments.zoom;
            match e.key {
                Key::Left | Key::Up => self.choose_zoom(i.saturating_sub(1), tx),
                Key::Right | Key::Down => self.choose_zoom((i + 1).min(ZOOMS.len() - 1), tx),
                Key::Home => self.choose_zoom(0, tx),
                Key::End => self.choose_zoom(ZOOMS.len() - 1, tx),
                _ if activate => self.zoom_options(true, tx),
                _ => return false,
            }
            return true;
        }
        if matches!(e.key, Key::Left | Key::Right) {
            self.flip_image(e.key == Key::Right);
            return true;
        }
        false
    }

    fn zoom_list(&self, t: &ShellTokens, offset: f32) -> El {
        let font = TextStyle::new(12., 400.).lh(16.);
        let mut list = col()
            .key("image-preview-zoom-menu")
            .role("listbox")
            .label("缩放比例")
            .pin(None, Some(41.), Some(offset + 38.), None)
            .w(92.)
            .padding(4.)
            .radius(7.)
            .fill(Color::srgb(SELECT))
            .border(1., Color::srgb(EDGE));
        for (index, level) in ZOOMS.iter().enumerate() {
            let label = format!("{level}%");
            let current = self.attachments.zoom == index;
            let row = control(t, zoom_key(index), &label)
                .role("option")
                .checked(current)
                .w_full()
                .h(27.)
                .px(7.)
                .radius(4.)
                .child(text(label).font(font).color(Color::srgb(INK)))
                .child(spacer())
                .children(current.then(|| icon(&glyphs::CHECK, 13.).color(Color::srgb(INK))))
                .on_press(move |s: &mut Self, tx: &mut Tx| s.choose_zoom(index, tx));
            list = list.child(if current { row.fill(Color::srgb(HOVER)) } else { row })
        }
        list
    }

    pub(super) fn image_viewer(&self, t: &ShellTokens, height: f32) -> Option<El> {
        let a = &self.attachments;
        let (name, img) = a.preview.get(a.page)?;
        let title = basename(name);
        let n = a.preview.len();
        let width = self.last_viewport_width.get();
        let inset = (width * 0.03).clamp(10., 44.);
        let zoom = ZOOMS[a.zoom];
        let level = format!("{zoom}%");
        let font = TextStyle::new(12., 400.).lh(16.);
        let bar = row()
            .key("image-preview-toolbar")
            .w_full()
            .h(TOOLBAR)
            .items_center()
            .px(inset)
            .gap(10.)
            .child(
                row()
                    .items_center()
                    .gap(8.)
                    .min_w(0.)
                    .shrink()
                    .child(
                        text(title.to_owned())
                            .key("image-preview-name")
                            .help(title)
                            .font(TextStyle::new(12., 500.).lh(16.))
                            .color(Color::srgb(INK))
                            .min_w(0.)
                            .truncate(),
                    )
                    .child(
                        text(format!("{} / {n}", a.page + 1))
                            .key("image-preview-count")
                            .font(font)
                            .color(Color::srgb(MUTED))
                            .shrink_by(0.),
                    ),
            )
            .child(spacer())
            .child(
                control(t, ZOOM, &format!("缩放比例 {level}"))
                    .has_popup(rune::HasPopup::Listbox)
                    .expanded(a.zoom_menu.is_some())
                    .controls("image-preview-zoom-menu")
                    .w(64.)
                    .radius(6.)
                    .px(4.)
                    .fill(Color::srgb(SELECT))
                    .border(1., Color::srgb(EDGE))
                    .child(text(level).font(font).color(Color::srgb(INK)))
                    .child(icon(&glyphs::CHEVRON_DOWN, 12.).color(Color::srgb(INK)))
                    .on_press(|s: &mut Self, tx: &mut Tx| s.zoom_options(true, tx)),
            )
            .child(
                control(t, "image-preview-close", "关闭预览")
                    .w(28.)
                    .child(icon(&glyphs::CLOSE, 14.).color(Color::srgb(INK)))
                    .on_press(Self::close_panel),
            );

        // Zoom is relative to the fit, including small images. Use the existing
        // decoded pixels at every level and a two-axis Rune scroll viewport.
        let panel_h = height - TOPBAR_HEIGHT;
        let area = (panel_h - TOOLBAR - FOOT).max(1.);
        let gutter = (width * 0.11).min(86.);
        let [w, h] = img.size().unwrap_or([1, 1]);
        let aspect = w.max(1) as f32 / h.max(1) as f32;
        let fit = (width - 2. * gutter - 2.).min((area - 8.) * aspect).max(1.);
        let pw = fit * f32::from(zoom) / 100.;
        let ph = pw / aspect;
        let cw = (pw + 2. * gutter).max(width);
        let ch = (ph + 8.).max(area);
        // The content moves on every wheel event. Recenter only on a new
        // page/zoom, or when the fixed viewport changes size.
        let center = move |tx: &mut Tx| {
            tx.scroll_to_instant("image-preview-art", (cw - width) / 2., (ch - area) / 2.);
        };
        let canvas = el()
            .key(format!("viewer-canvas-{}-{zoom}", a.page))
            .size(cw, ch)
            .shrink_by(0.)
            .center()
            .child(
                el().key("image-preview-pixels")
                    .role("img")
                    .label(title)
                    .size(pw, ph)
                    .pixels_fit(img.pixels(), SurfaceFit::Fit),
            )
            .on_mount(move |_: &mut Self, tx| center(tx));
        let style = ScrollBarStyle::native(Color::srgb(EDGE), Color::srgb(MUTED)).inside();
        let art = col()
            .key("image-preview-art")
            .w_full()
            .h(area)
            .min_h(0.)
            .scroll_xy()
            .on_layout_tx(move |_: &mut Self, _, tx| center(tx))
            .child(canvas)
            .scroll_bars_xy_styled(style, style);
        let mut panel = col()
            .key("image-preview")
            .role("dialog")
            .label("图片预览")
            .pin(Some(0.), Some(TOPBAR_HEIGHT), Some(0.), Some(0.))
            .fill(Color::srgb(BACKGROUND))
            .modal_tx(true, Self::close_panel)
            .child(bar)
            .child(art);
        if n > 1 {
            let edge = (width * 0.015).clamp(6., 24.);
            for (next, key, label, arrow) in [
                (false, "photo-prev", "上一张", &glyphs::CHEVRON_LEFT),
                (true, "photo-next", "下一张", &glyphs::CHEVRON_RIGHT),
            ] {
                panel = panel.child(
                    control(t, key, label)
                        .pin((!next).then_some(edge), Some(panel_h / 2. - 16.), next.then_some(edge), None)
                        .size(32., 32.)
                        .radius(16.)
                        .fill(Color::srgb(0x272727))
                        .child(icon(arrow, 14.).color(Color::srgb(INK)))
                        .on_press(move |s: &mut Self| s.flip_image(next)),
                )
            }
        }
        if a.zoom_menu.is_some() {
            panel = panel
                .child(
                    el().pin(Some(0.), Some(0.), Some(0.), Some(0.))
                        .on_background_press(|s: &mut Self, tx: &mut Tx| s.zoom_options(false, tx)),
                )
                .child(self.zoom_list(t, inset))
        }
        Some(
            col()
                .key("image-preview-layer")
                .pin(Some(0.), Some(0.), Some(0.), Some(0.))
                .fill(Color::srgb(BACKGROUND))
                .child(el().w_full().h(TOPBAR_HEIGHT).window_drag())
                .child(panel),
        )
    }
}
