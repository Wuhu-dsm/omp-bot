use rune::{Align, BackdropBlur, Cursor, El, Icon, TextStyle, SurfaceFit, Tx, col, el, icon, row, spacer, text};

use super::scenery::{GAMES, SceneFrame};
use super::tokens::{LandscapeId, ShellTokens};
use super::{BrandAssets, OmpAppShell};

macro_rules! glyph {
    ($name:ident, $body:literal) => {
        static $name: Icon = Icon {
            name: concat!("landscape-", stringify!($name)),
            view: 24.0,
            body: concat!(r#"<g stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none">"#, $body, "</g>"),
        };
    };
}

glyph!(STARS, r#"<path d="M10 4c1.4 6.3 2.5 7.5 8.5 8.7C12.4 14 11.6 15 10 21.5 8.7 15.3 7.6 14.1 1.7 12.7 7.8 11.3 8.8 10.1 10 4ZM18.5 2v6m-3-3h6"/>"#);
glyph!(MOUNTAINS, r#"<path d="m2 19 7-13 5 9 3-5 5 9z"/><circle cx="15.5" cy="5" r="1.8"/>"#);
glyph!(PAUSE, r#"<path d="M8 5v14m8-14v14" stroke-width="2.8"/>"#);
glyph!(PLAY, r#"<path d="m7 4 13 8-13 8Z"/>"#);
glyph!(EXPAND, r#"<path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/>"#);
glyph!(SHRINK, r#"<path d="M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"/>"#);
glyph!(DRAWER, r#"<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16m3-12v4"/>"#);
glyph!(SETTINGS, r#"<path d="m10 3 .8-1h2.4l1 2.4 2.3.9 2.4-1 1.8 2-1 2.2.9 2.1L23 12l-.5 2-2.4.8-.9 2.3 1 2-2 1.8-2.3-1-2.2.9L12.5 23l-2.5-.5-.6-2.3-2.3-1-2.2 1-1.8-2 1-2.1-.9-2.3-2.2-.9.1-2.4 2.4-.9 1-2.2-1-2.3 2-1.7 2.2 1 2-.7Z" transform="translate(1.1 1.1)scale(.9)"/><circle cx="12" cy="12" r="3.25"/>"#);
glyph!(PREV, r#"<path d="m15 5-7 7 7 7"/>"#);
glyph!(NEXT, r#"<path d="m9 5 7 7-7 7"/>"#);
glyph!(TOUSSAINT, r#"<path d="M10 8C11 4 15 1 18 1M12 6Q6 1 3 3q1 6 8 4M13 5q7-3 9 4-6 2-9-4"/><circle cx="7.4" cy="11" r="2.4"/><circle cx="12.2" cy="11" r="2.4"/><circle cx="17" cy="11" r="2.4"/><circle cx="9.8" cy="15.5" r="2.4"/><circle cx="14.6" cy="15.5" r="2.4"/><circle cx="12.2" cy="20" r="2.25"/>"#);
glyph!(COMMONWEALTH, r#"<circle cx="12" cy="12" r="1.5" fill="currentColor"/><ellipse cx="12" cy="12" rx="10.7" ry="4"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(120 12 12)"/>"#);
glyph!(WULIN, r#"<path d="m4 2 12 13-1 1L5 7 4 2Zm16 0L8 15l1 1L19 7l1-5ZM4 13l7 7m2 0 7-7M3 21l4-4m10 0 4 4M12 2v5"/>"#);
glyph!(UNITY, r#"<path d="M3 21V4h6v6h6V4h6v17Zm0-11h18M6 6v1m12-1v1M6 21v-5m12 0v5m-8 0v-2l2-1.8 2 1.8v2M12 10V3m-1 2h2"/><circle cx="12" cy="13.6" r="1.9"/>"#);

fn button(tok: &ShellTokens, key: &'static str, label: &'static str, glyph: &'static Icon) -> El {
    row().key(key).role("button").label(label).help(label)
        .focusable(true).press_on_return().cursor(Cursor::Pointer).no_window_drag()
        .shrink_by(0.0).size(28.0, 28.0).radius(8.0).gap(5.0).center()
        .hover_fill(tok.popover.alpha(0.88)).press_scale(0.96)
        .child(icon(glyph, 17.0).color(tok.secondary))
}

fn motion(tok: &ShellTokens, frame: SceneFrame, key: &'static str) -> El {
    let (ic, label) = if frame.motion.paused { (&PLAY, "播放动效") } else { (&PAUSE, "暂停动效") };
    button(tok, key, label, ic).on_press(OmpAppShell::toggle_motion)
}

fn egg(tok: &ShellTokens, frame: SceneFrame, compact: bool) -> El {
    let name = tok.landscape.egg_name();
    let mut b = button(tok, "landscape-egg", name, &STARS)
        .help(format!("{name} (E)"))
        .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
            s.trigger_egg();
            if s.scenery.cinema() { tx.blur(); }
        });
    if frame.motion.lit() { b = b.fill(tok.picked); }
    if !compact {
        b = b.w(91.0).child(text(name).font(tok.small_style()).color(tok.accent));
    }
    b
}

pub(super) fn toolbar(tok: &ShellTokens, frame: SceneFrame, compact: bool) -> El {
    let mut items = row().key("landscape-actions").items_center().shrink_by(0.0).no_window_drag().gap(4.0);
    if tok.landscape != LandscapeId::None {
        items = items.child(egg(tok, frame, compact))
            .child(motion(tok, frame, "landscape-motion"))
            .child(button(tok, "landscape-view", "纯风景 (F)", &EXPAND).on_press(OmpAppShell::toggle_view));
    }
    let mut settings = button(tok, "landscape-settings", "外观设置", &DRAWER).on_press(OmpAppShell::toggle_drawer);
    if frame.motion.drawer { settings = settings.fill(tok.picked); }
    items.child(settings)
}

pub(super) fn filmstrip(tok: &ShellTokens, assets: &BrandAssets, frame: SceneFrame) -> El {
    let mut panel = col().key("sidebar-landscapes").w_full().gap(8.0).shrink_by(0.0);
    let id = tok.landscape;
    if id != LandscapeId::None && frame.viewport[1] > 515.0 {
        let crest = match id {
            LandscapeId::Toussaint => &TOUSSAINT,
            LandscapeId::Commonwealth => &COMMONWEALTH,
            LandscapeId::Wulin => &WULIN,
            LandscapeId::Unity => &UNITY,
            _ => &MOUNTAINS,
        };
        let title = row().key("scene-title").role("button").label(id.label()).focusable(true)
            .cursor(Cursor::Pointer).grow(1.0).items_center().gap(8.0).h(48.0)
            .on_press(OmpAppShell::toggle_drawer)
            .child(icon(crest, 27.0).color(tok.accent))
            .child(col().grow(1.0).min_w(0.0)
                .child(text(id.label()).font(TextStyle::new(17.0,620.0).lh(23.0)).color(tok.ink))
                .child(text(id.game().unwrap_or("经典风景")).font(tok.small_style()).color(tok.secondary).truncate()));
        panel = panel.child(row().w_full().items_center().child(title)
            .child(motion(tok, frame, "sidebar-motion"))
            .child(button(tok, "sidebar-view", "纯风景 (F)", &EXPAND).on_press(OmpAppShell::toggle_view)));
        let mut strip = row().w_full().gap(8.0).h(38.0);
        for game in GAMES {
            if let Some(img) = assets.landscape_preview(game) {
                let thumb = el().key(format!("film-{}", game.id_str())).role("button")
                    .label(game.label()).help(game.label()).focusable(true).cursor(Cursor::Pointer)
                    .a11y_selected(game == id).grow(1.0).min_w(0.0).w(0.0).h(38.0)
                    .radius(8.0).clip_rounded(8.0).hover_scale(1.045)
                    .surface_anchor(if game == LandscapeId::Unity { Align::Start } else { Align::End }, Align::Center)
                    .pixels_fit(img.pixels(), SurfaceFit::Fill)
                    .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
                        s.set_landscape(game);
                        tx.set_color_scheme(s.color_scheme());
                    });
                strip = strip.child(if game == id { thumb.border(2.0,tok.accent) } else { thumb });
            }
        }
        panel = panel.child(strip);
    }
    let link = |key, label: &'static str, glyph| {
        button(tok, key, label, glyph).w_full().h(32.0).px(7.0).gap(9.0)
            .child(text(label).font(tok.label_style()).color(tok.secondary)).child(spacer())
    };
    if id != LandscapeId::None && frame.viewport[1] > 515.0 {
        panel = panel.child(link("sidebar-all-scenes", "全部风景", &MOUNTAINS)
            .child(text("11").font(tok.small_style()).color(tok.muted))
            .child(icon(&NEXT, 12.0).color(tok.muted)).on_press(OmpAppShell::toggle_landscape_picker));
    }
    panel.child(link("sidebar-appearance", "外观设置", &SETTINGS)
        .child(icon(&NEXT, 12.0).color(tok.muted)).on_press(OmpAppShell::toggle_drawer))
}

pub(super) fn panorama(tok: &ShellTokens, frame: SceneFrame) -> El {
    let nav = |key, label, glyph, step| {
        button(tok, key, label, glyph).on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
            s.step_scene(step);
            tx.set_color_scheme(s.color_scheme());
        })
    };
    let name = tok.landscape.label();
    let bar = row().key("landscape-panorama").h(48.0).gap(5.0).px(10.0).items_center()
        .radius(24.0).fill(tok.popover.alpha(0.84)).border(1.0,tok.glass_border)
        .backdrop_blur(BackdropBlur::new(18.0)).box_shadow(tok.elevated_shadow()[1])
        .child(nav("landscape-prev","上一景",&PREV,-1))
        .child(button(tok,"landscape-picker-toggle",name,&MOUNTAINS).w(96.0)
            .child(text(name).font(tok.label_style()).color(tok.ink)).on_press(OmpAppShell::toggle_landscape_picker))
        .child(nav("landscape-next","下一景",&NEXT,1))
        .child(motion(tok,frame,"landscape-motion"))
        .child(egg(tok,frame,true))
        .child(button(tok,"landscape-return","返回工作台 (Esc)",&SHRINK).on_press(OmpAppShell::toggle_view));
    row().pin(Some(0.0), None, Some(0.0), Some(24.0)).h(48.0).center().child(bar)
}
