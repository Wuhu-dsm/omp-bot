//! R8 的语义色。保留 dev 控件使用的键名。
use rune::{BackdropBlur, Color, El, Icon, Shadow, el, icon};

const SANS: &str = "Geist, PingFang SC, Microsoft YaHei UI, Microsoft YaHei, Noto Sans CJK SC";
pub(crate) const MONO: &str = "Ioskeley Mono, Cascadia Mono, Consolas, Microsoft YaHei UI";

pub(crate) fn app(
    mut spec: rune::AppSpec<crate::State>,
    init: impl FnOnce() -> crate::State + 'static,
) -> rune::App<crate::State> {
    spec.fonts = &[
        include_bytes!("fonts/Geist.ttf"),
        include_bytes!("fonts/IoskeleyMono.ttf"),
    ];
    spec.families = (SANS, MONO);
    let app = spec.with_init(init);
    #[cfg(windows)]
    let app = app.font_smoothing(rune::FontSmoothing::DirectWrite);
    app
}

pub fn font(size: f32, weight: f32) -> rune::TextStyle {
    rune::TextStyle::new(size, weight).family(rune::Family::Named(SANS))
}

/// CSS 的 color-mix、brightness 和 contrast 使用 sRGB 通道。
pub(crate) fn srgb(c: Color, transform: impl Fn(usize, f32) -> f32) -> Color {
    let channels = c.alpha(1.).premul_srgb(1.);
    let byte = |i| (transform(i, channels[i]).clamp(0., 1.) * 255.).round() as u8;
    Color::srgb_u8(byte(0), byte(1), byte(2)).alpha(c.a)
}

#[derive(Clone, Copy)]
pub struct Palette {
    pub ink: Color,
    pub secondary: Color,
    pub muted: Color,
    pub faint: Color,
    pub stock: Color,
    #[cfg(feature = "native")]
    pub foil: Color,
    pub chrome: Color,
    pub hover: Color,
    pub control: Color,
    pub popover: Color,
    pub line: Color,
    pub border: Color,
    pub glass_focus: Color,
    pub send_fg: Color,
    pub pink: Color,
    pub violet: Color,
    pub cyan: Color,
    #[cfg(feature = "native")]
    pub cta_ink: Color,
    pub picked: Color,
    pub rule: Color,
    pub active: Color,
}
pub fn palette(dark: bool) -> Palette {
    let c = Color::srgb;
    if dark {
        Palette {
            ink: c(0xe8ecf4),
            secondary: c(0xbec3cd),
            muted: c(0xa0a5b0),
            faint: c(0x878d99),
            stock: c(0x1b1d20),
            #[cfg(feature = "native")]
            foil: c(0xbac4d2),
            chrome: c(0x20222a),
            hover: c(0xe7edf8).alpha(0.07),
            control: c(0x272932),
            popover: c(0x171921),
            line: c(0xe0e6f5).alpha(0.07),
            border: c(0xe0e6f5).alpha(0.10),
            glass_focus: c(0xa0a5b0),
            send_fg: c(0x171921),
            pink: c(0xc8a5f7),
            violet: c(0x56c6ea),
            cyan: c(0x56c6ea),
            #[cfg(feature = "native")]
            cta_ink: c(0x1b1d20),
            picked: c(0xe7edf8).alpha(0.14),
            rule: c(0x383b43),
            active: c(0x56c6ea),
        }
    } else {
        Palette {
            ink: c(0x3b2f25),
            secondary: c(0x685444),
            muted: c(0x77604d),
            faint: c(0x887460),
            stock: c(0xf6eee2),
            #[cfg(feature = "native")]
            foil: c(0x705f50),
            chrome: c(0xf8efe2),
            hover: c(0x3b2f25).alpha(0.052),
            control: c(0xefe7da),
            popover: c(0xfbf2e6),
            line: c(0x43331f).alpha(0.07),
            border: c(0x43331f).alpha(0.10),
            glass_focus: c(0x796e63),
            send_fg: c(0xf1e9dc),
            pink: c(0x87476d),
            violet: c(0x337772),
            cyan: c(0x337772),
            #[cfg(feature = "native")]
            cta_ink: c(0xf6eee2),
            picked: c(0x3b2f25).alpha(0.09),
            rule: c(0xdfd6c8),
            active: c(0x337772),
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Frost {
    pub dark: bool,
    pub scenery: bool,
}

impl crate::shell::Ui {
    pub(crate) fn frost(&self) -> Frost {
        Frost {
            dark: self.dark,
            scenery: self.show_scenery,
        }
    }
}

impl Frost {
    pub(crate) fn blur(self, radius: f32) -> BackdropBlur {
        let blur = BackdropBlur::new(radius);
        if self.scenery {
            blur.saturate(1.12)
        } else {
            blur
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Glass {
    Card,
    Popover,
    JumpBottom,
    Composer { focused: bool },
}

/// 光边只接收绘制，不参加测量、命中或焦点遍历。
pub(crate) fn glass(pane: El, frost: Frost, width: f32, radius: f32, kind: Glass) -> El {
    let dark = frost.dark;
    let p = palette(dark);
    let c = Color::srgb;
    let white = Color::WHITE;
    let black = Color::BLACK;
    let clear = Color::TRANSPARENT;
    let jump = matches!(kind, Glass::JumpBottom);
    let line = if matches!(kind, Glass::Composer { focused: true }) {
        p.ink.alpha(0.22)
    } else if dark {
        p.border
    } else if jump {
        p.line
    } else {
        c(0x4f3a1d).alpha(0.16)
    };
    let (tint, glow, x, rx, ry, shine) = if dark {
        (
            c(0x1a1d24).alpha(0.70),
            8.,
            0.15,
            0.95,
            30.,
            c(0xe3edff).alpha(6. / 255.),
        )
    } else {
        (
            c(0xf8eddc).alpha(0.64),
            188.,
            0.26,
            0.92,
            26.,
            white.alpha(4. / 15.),
        )
    };
    let rim = el()
        .pin(Some(1.), Some(1.), Some(1.), Some(1.))
        .radius(radius)
        .inert();
    let rim = if dark {
        rim.border_linear_gradient(
            1.,
            164_f32.to_radians(),
            [
                (0., c(0xeff4ff).alpha(21. / 255.)),
                (0.12, c(0xedf2ff).alpha(6. / 255.)),
                (0.45, clear),
                (0.95, clear),
                (1., white.alpha(4. / 255.)),
            ],
        )
    } else {
        rim.border_linear_gradient(
            1.,
            170_f32.to_radians(),
            [
                (0., white.alpha(201. / 255.)),
                (0.13, white.alpha(84. / 255.)),
                (0.42, white.alpha(1. / 15.)),
                (0.74, clear),
                (1., white.alpha(71. / 255.)),
            ],
        )
    };
    let shadow = |y, blur, spread, color| Shadow {
        y,
        blur,
        spread,
        color,
        ..Default::default()
    };
    let pane = pane
        .radius(radius)
        .fill(tint)
        .radial_gradient([x, 0.], [width * rx, ry], [(0., shine), (1., clear)])
        .border(1., line)
        .backdrop_blur(frost.blur(if jump { 12. } else { 16. }))
        .box_shadow(Shadow {
            inset: true,
            y: 1.,
            color: white.alpha(glow / 255.),
            ..Default::default()
        })
        .child(rim);
    let (far, near) = match (kind, dark) {
        (Glass::JumpBottom, _) => return pane.box_shadow(shadow(1., 3., 0., black.alpha(5. / 255.))),
        (Glass::Card, true) => (
            shadow(5., 18., -8., black.alpha(7. / 15.)),
            shadow(1., 2., 0., black.alpha(0.2)),
        ),
        (Glass::Card, false) => (
            shadow(5., 14., -8., c(0x4a361d).alpha(21. / 255.)),
            shadow(1., 1., 0., c(0x342715).alpha(4. / 255.)),
        ),
        (Glass::Popover, true) => (
            shadow(16., 32., -10., black.alpha(10. / 15.)),
            shadow(4., 12., 0., black.alpha(0.4)),
        ),
        (Glass::Popover, false) => (
            shadow(14., 26., -8., c(0x40301b).alpha(43. / 255.)),
            shadow(4., 9., 0., c(0x332613).alpha(11. / 255.)),
        ),
        (Glass::Composer { .. }, true) => (
            shadow(7., 18., -5., black.alpha(4. / 15.)),
            shadow(1., 3., 0., black.alpha(0.2)),
        ),
        (Glass::Composer { .. }, false) => (
            shadow(8., 18., -5., c(0x55452b).alpha(25. / 255.)),
            shadow(2., 6., 0., c(0x4b3a1e).alpha(8. / 255.)),
        ),
    };
    let pane = pane.box_shadow(far).box_shadow(near);
    match kind {
        Glass::Composer { focused: true } => pane.box_shadow(shadow(0., 0., 2., p.hover)),
        Glass::Composer { focused: false } => {
            pane.hover_border(p.border.alpha(if dark { 0.19 } else { 0.18 }))
        }
        Glass::Popover if dark => pane.box_shadow(shadow(1., 3., 0., black.alpha(8. / 15.))),
        _ => pane,
    }
}

pub(crate) fn send_face(
    button: El,
    ui: &crate::shell::Ui,
    p: Palette,
    stop: bool,
    enabled: bool,
) -> El {
    let ready = stop || enabled;
    let fg = if ready { p.send_fg } else { p.secondary };
    let button = button
        .size(32., 32.)
        .center()
        .radius(16.)
        .fill(if ready { p.ink } else { p.hover })
        .child(glyph(if stop { "stop" } else { "arrow-up" }, 15., fg));
    if enabled {
        let motion = if ui.reduced {
            rune::Anim::INSTANT
        } else {
            rune::Curve::tween_proportional(0.12, rune::Easing::EASE).into()
        };
        button
            .hover_brightness(1.08)
            .hover_motion(motion, motion)
            .press_scale(0.96)
            .press_scale_snap_reduced_motion(true)
            .press_motion(motion, motion)
    } else {
        button.saturate(0.76)
    }
}

/// 只嵌入本窗口实际绘制的轮廓。用 Rune 的 SVG 图标缓存，避免字体回退造成错位。
pub fn glyph(name: &str, size: f32, color: Color) -> El {
    match name {
        "thumb-up-fill" => {
            static ICON: Icon = Icon {
                name: "thumb-up-fill",
                view: 24.,
                body: r#"<path fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M7 10 11 2q4-1 3 7h5q3 0 2.5 3l-1.4 7q-.4 2-2.6 2H7zM7 10H3v11h4z"/>"#,
            };
            return icon(&ICON, size).color(color);
        }
        "thumb-down-fill" => {
            static ICON: Icon = Icon {
                name: "thumb-down-fill",
                view: 24.,
                body: r#"<path fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M7 14l4 8q4 1 3-7h5q3 0 2.5-3l-1.4-7q-.4-2-2.6-2H7zM7 14H3V3h4z"/>"#,
            };
            return icon(&ICON, size).color(color);
        }
        _ => {}
    }
    macro_rules! paths {
        ($($id:literal => $d:literal),+ $(,)?) => {
            match name {
                $($id => {
                    static ICON:Icon=Icon{name:$id,view:24.,body:concat!(r#"<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d=""#, $d, r#""/>"#)};
                    icon(&ICON,size).color(color)
                },)+
                _=>panic!("未登记的界面图标 {name}"),
            }
        }
    }
    paths! {
        "monitor"=>"M4 3h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V5q0-2 2-2M12 18v4M8 22h8",
        "file-text"=>"M5 2h10l5 5v15H5zM14 2v6h6m-12 3h9m-9 4h9m-9 4h6",
        "warning"=>"M12 3L2 21h20zM12 9v5m0 3v.3",
        "folder"=>"M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2z",
        "folder-plus"=>"M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2zM12 10v7m-3.5-3.5h7",
        "box"=>"M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10",
        "plus"=>"M4 12h16M12 4v16",
        "mic"=>"M9 5a3 3 0 1 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4",
        "chevron-down"=>"M6 9l6 6 6-6",
        "chevron-up"=>"M6 15l6-6 6 6",
        "chevron-right"=>"M9 6l6 6-6 6",
        "chevron-left"=>"M15 6l-6 6 6 6",
        "message"=>"M5 4h14q2 0 2 2v10q0 2-2 2H9l-5 3v-3q-1 0-1-2V6q0-2 2-2zM7 9h10m-10 4h6",
        "command"=>"M9 9H6a3 3 0 1 1 3-3v12a3 3 0 1 1-3-3h12a3 3 0 1 1-3 3V6a3 3 0 1 1 3 3z",
        "link"=>"M9 15l6-6m-5 0L8 9a5 5 0 0 0-3 1l-2 3a5 5 0 0 0 7 7l3-3m1-2h2a5 5 0 0 0 3-1l2-3a5 5 0 0 0-7-7l-3 3",
        "review"=>"M4 3h16v18H4zM8 9h8m-8 5 2 2 5-5",
        "external-link"=>"M10 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-5M14 3h7v7m0-7L10 14",
        "arrow-up"=>"M12 20V4m-8 8 8-8 8 8",
        "arrow-left"=>"M20 12H4m8 8-8-8 8-8",
        "arrow-right"=>"M4 12h16m-8-8 8 8-8 8",
        "retry"=>"M20 10a8 8 0 1 0-1 7m1-13v6h-6",
        "refresh"=>"M20 6v5h-5M4 18v-5h5M5.5 9A7.5 7.5 0 0 1 18.5 6.8L20 11M18.5 15A7.5 7.5 0 0 1 5.5 17.2L4 13",
        "image"=>"M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M3 16l5-5 4 4 3-3 6 5M15 8h.1",
        "sliders"=>"M21 4H9m-4 0H3m18 8h-2m-4 0H3m18 8H9m-4 0H3M9 2v4m6 4v4m-6 4v4",
        "arrow-down"=>"M12 4v16m-8-8 8 8 8-8",
        "activity"=>"M2 12h5l3-9 4 18 3-9h5",
        "corner-down-left"=>"M20 4v9q0 2-2 2H4l5 5m-5-5 5-5",
        "check"=>"M4 12l5 5L20 6",
        "stop"=>"M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
        "search"=>"M17.6 10.8a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0M16 16l5 5",
        "paperclip"=>"m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9.3 9.3a2 2 0 0 1-2.8-2.8L15 6",
        "lock-keyhole"=>"M6 10h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2v-8q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3M12 15v2",
        "shield-check"=>"M12 2Q8 5 4 5v7q0 6 8 10 8-4 8-10V5q-4 0-8-3M8.5 12l2.5 2.5 5-5",
        "shield-alert"=>"M12 2Q8 5 4 5v7q0 6 8 10 8-4 8-10V5q-4 0-8-3M12 8v4m0 4v.1",
        "square-terminal"=>"M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M7 8l4 4-4 4m6 0h4",
        "sidebar"=>"M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M9.75 3.75v16.5",
        "sidebar-open"=>"M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M9 4v16M7 4v16M5 5v14",
        "drawer"=>"M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M14.25 3.75v16.5",
        "layers"=>"M2.7 8 12 2.7 21.3 8 12 13.3zM2.7 12l9.3 5.3 9.3-5.3M2.7 16l9.3 5.3 9.3-5.3",
        "agents"=>"M12 2.7v4H6.7v2.6H4v8h2.7V20h10.6v-2.7H20v-8h-2.7V6.7H12M1 12v2.7M23 12v2.7M9.3 12v2.7M14.7 12v2.7",
        "overview"=>"M6 3h12q2 0 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2M8 8h8M8 12h8M8 16h5",
        "mountain"=>"M8 3 2 21h20L16 8l-4 5-4-10z",
        "sun"=>"M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M12 2v2.5M12 19.5V22M2 12h2.5m15 0H22M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19",
        "moon"=>"M19.2 14.85A8.1 8.1 0 0 1 9.15 4.8a8.25 8.25 0 1 0 10.05 10.05Z",
        "minimize"=>"M3 12h18",
        "maximize"=>"M5 3.6h14q1.4 0 1.4 1.4v14q0 1.4-1.4 1.4H5q-1.4 0-1.4-1.4V5q0-1.4 1.4-1.4",
        "restore"=>"M4 7h13v13H4zM8 7V3.5h12.5V16H17",
        "close"=>"M4.4 4.4l15.2 15.2m0-15.2L4.4 19.6",
        "settings"=>"M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2.5M12 19.5V22M2 12h2.5m15 0H22M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19",
        "memory"=>"M3 4h18q1 0 1 1v10h-2v4H4v-4H2V5q0-1 1-1M6 8v3M10 8v3M14 8v3M18 8v3M4 15h16M8 15v4M12 15v4M16 15v4",
        "pencil"=>"M14 5l5 5M4 15L16.5 2.5a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-7 2z",
        "pin"=>"M6 3h12l-2 4v4l3 3v1H5v-1l3-3V7zm6 12v6",
        "spark"=>"M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z",
        "swap"=>"M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4",
        "eraser"=>"m6 19-3-3a2 2 0 0 1 0-3L13 3a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3L11 21H8zm1-9 8 8m-6 3h13",
        "bulb"=>"M9 14c0-3-3-3.5-3-7a6 6 0 1 1 12 0c0 3.5-3 4-3 7m-6 3h6m-5 4h4",
        "hide"=>"M3 3l18 18M9 10a3 3 0 0 0 5 5M6 6.5Q3 8 2 12q4 8 14 6M9 5q10-2 13 7l-3 4",
        "trash"=>"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
        "clock"=>"M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 7v5l3 2",
        "copy"=>"M10 8h10q2 0 2 2v10q0 2-2 2H10q-2 0-2-2V10q0-2 2-2M4 16q-2 0-2-2V4q0-2 2-2h10q2 0 2 2",
        "code"=>"m8 7-5 5 5 5m8-10 5 5-5 5",
        "eye"=>"M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
        "thumb-up"=>"M7 10 11 2q4-1 3 7h5q3 0 2.5 3l-1.4 7q-.4 2-2.6 2H7zM7 10H3v11h4",
        "thumb-down"=>"M7 14l4 8q4 1 3-7h5q3 0 2.5-3l-1.4-7q-.4-2-2.6-2H7zM7 14H3V3h4",
        "branch"=>"M7 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M23 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M15 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M4 8q0 4 8 4t8-4M12 12v4",
    }
}
