use rune::{Color, OwnedIcon, Shadow, TextStyle};
use rune_kit::Kit;

const ICON_SIDEBAR_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 2v12h4V6H5Zm6 0v12h8V6h-8Z"/></svg>"#;
const ICON_MOON_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M14.75 3.1a9 9 0 1 0 6.15 14.3 7.5 7.5 0 0 1-9.3-9.3 7.5 7.5 0 0 1 3.15-5Z"/></svg>"#;
const ICON_SUN_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0-5a1 1 0 0 1 1 1v2a1 1 0 1 1-2 0V3a1 1 0 0 1 1-1Zm0 17a1 1 0 0 1 1 1v2a1 1 0 1 1-2 0v-2a1 1 0 0 1 1-1ZM4.93 4.93a1 1 0 0 1 1.41 0l1.42 1.41a1 1 0 0 1-1.42 1.42L4.93 6.34a1 1 0 0 1 0-1.41Zm11.31 11.31a1 1 0 0 1 1.42 0l1.41 1.42a1 1 0 0 1-1.41 1.41l-1.42-1.41a1 1 0 0 1 0-1.42ZM2 12a1 1 0 0 1 1-1h2a1 1 0 1 1 0 2H3a1 1 0 0 1-1-1Zm17 0a1 1 0 0 1 1-1h2a1 1 0 1 1 0 2h-2a1 1 0 0 1-1-1ZM6.34 16.24a1 1 0 0 1 1.42 1.42l-1.42 1.41a1 1 0 1 1-1.41-1.41l1.41-1.42Zm11.32-11.31a1 1 0 0 1 1.41 1.41l-1.41 1.42a1 1 0 1 1-1.42-1.42l1.42-1.41Z"/></svg>"#;
const ICON_LANDSCAPE_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M3 18.5 9.2 7.8a1 1 0 0 1 1.72 0l3.08 5.28 2.18-2.9a1 1 0 0 1 1.63.03L21 15.6V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-.5Zm2.74-.5h12.8l-1.56-2.8-2.06 2.75a1 1 0 0 1-1.66-.1L10.06 10.6 5.74 18Z"/></svg>"#;
const ICON_SEND_UP_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M12 4.5a1 1 0 0 1 .72.3l5.5 5.6a1 1 0 1 1-1.44 1.4L13 7.96V19a1 1 0 1 1-2 0V7.96l-3.78 3.84a1 1 0 1 1-1.44-1.4l5.5-5.6a1 1 0 0 1 .72-.3Z"/></svg>"#;
const ICON_ARROW_DOWN_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M12 19.5a1 1 0 0 1-.72-.3l-5.5-5.6a1 1 0 1 1 1.44-1.4L11 16.04V5a1 1 0 1 1 2 0v11.04l3.78-3.84a1 1 0 1 1 1.44 1.4l-5.5 5.6a1 1 0 0 1-.72.3Z"/></svg>"#;
const ICON_LOCK_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M7 10V8a5 5 0 0 1 10 0v2h1a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h1Zm2-2a3 3 0 0 1 6 0v2H9V8Zm-3 4v7h12v-7H6Z"/></svg>"#;
const ICON_LOCAL_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7v2h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 2v9h16V7H4Z"/></svg>"#;
const ICON_FOLDER_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M4 5h5.2a2 2 0 0 1 1.4.58L12.03 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 4v9h16V9H4Z"/></svg>"#;
const ICON_PLUS_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M12 5a1 1 0 0 1 1 1v5h5a1 1 0 1 1 0 2h-5v5a1 1 0 1 1-2 0v-5H6a1 1 0 1 1 0-2h5V6a1 1 0 0 1 1-1Z"/></svg>"#;
const ICON_BRANCH_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M7 3a3 3 0 0 1 1 5.83v6.34a3.001 3.001 0 1 1-2 0V8.83A3 3 0 0 1 7 3Zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm0 12a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm10-12a3 3 0 1 1-1 5.83V12a4 4 0 0 1-4 4H9v-2h3a2 2 0 0 0 2-2v-1.17A3 3 0 0 1 17 5Zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"/></svg>"#;
const ICON_CHEVRON_RIGHT_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M9.3 6.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 1 1-1.4-1.4L13.58 12 9.3 7.7a1 1 0 0 1 0-1.4Z"/></svg>"#;
const ICON_CHEVRON_DOWN_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M6.3 9.3a1 1 0 0 1 1.4 0L12 13.58l4.3-4.29a1 1 0 1 1 1.4 1.42l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 0 1 0-1.42Z"/></svg>"#;

pub struct ShellIcons {
    pub sidebar: Option<OwnedIcon>,
    pub moon: Option<OwnedIcon>,
    pub sun: Option<OwnedIcon>,
    pub landscape: Option<OwnedIcon>,
    pub send_up: Option<OwnedIcon>,
    pub arrow_down: Option<OwnedIcon>,
    pub lock: Option<OwnedIcon>,
    pub local: Option<OwnedIcon>,
    pub folder: Option<OwnedIcon>,
    pub plus: Option<OwnedIcon>,
    pub branch: Option<OwnedIcon>,
    pub chevron_right: Option<OwnedIcon>,
    pub chevron_down: Option<OwnedIcon>,
}

impl ShellIcons {
    pub fn load() -> Self {
        Self {
            sidebar: OwnedIcon::from_restricted_svg("ui-sidebar", ICON_SIDEBAR_SVG).ok(),
            moon: OwnedIcon::from_restricted_svg("ui-moon", ICON_MOON_SVG).ok(),
            sun: OwnedIcon::from_restricted_svg("ui-sun", ICON_SUN_SVG).ok(),
            landscape: OwnedIcon::from_restricted_svg("ui-landscape", ICON_LANDSCAPE_SVG).ok(),
            send_up: OwnedIcon::from_restricted_svg("ui-send-up", ICON_SEND_UP_SVG).ok(),
            arrow_down: OwnedIcon::from_restricted_svg("ui-arrow-down", ICON_ARROW_DOWN_SVG).ok(),
            lock: OwnedIcon::from_restricted_svg("ui-lock", ICON_LOCK_SVG).ok(),
            local: OwnedIcon::from_restricted_svg("ui-local", ICON_LOCAL_SVG).ok(),
            folder: OwnedIcon::from_restricted_svg("ui-folder", ICON_FOLDER_SVG).ok(),
            plus: OwnedIcon::from_restricted_svg("ui-plus", ICON_PLUS_SVG).ok(),
            branch: OwnedIcon::from_restricted_svg("ui-branch", ICON_BRANCH_SVG).ok(),
            chevron_right: OwnedIcon::from_restricted_svg("ui-chevron-right", ICON_CHEVRON_RIGHT_SVG).ok(),
            chevron_down: OwnedIcon::from_restricted_svg("ui-chevron-down", ICON_CHEVRON_DOWN_SVG).ok(),
        }
    }
}

pub use super::gallery::LandscapeId;

#[derive(Debug, Clone, Copy)]
pub struct ShellTokens {
    pub dark: bool,
    pub landscape: LandscapeId,
    pub high_contrast: bool,
    pub stock: Color,
    pub chrome: Color,
    pub rail_surface: Color,
    pub status_bar: Color,
    pub control: Color,
    pub control_hover: Color,
    pub popover: Color,
    pub hover: Color,
    pub picked: Color,
    pub ink: Color,
    pub secondary: Color,
    pub muted: Color,
    pub faint: Color,
    pub cta_ink: Color,
    pub send_fg: Color,
    pub line: Color,
    pub border: Color,
    pub border_strong: Color,
    pub glass_border: Color,
    pub rule: Color,
    pub glass_focus: Color,
    pub accent: Color,
    pub secondary_accent: Color,
    pub primary_button: Color,
    pub user_bubble: Color,
    pub surface_card: Color,
    pub scenery_scrim: Color,
    pub ok: Color,
    pub warn: Color,
    pub err: Color,
}

// 与 sRGB 调色板的颜色比例保持一致。Rune 的 Color::mix 在线性光空间混合。
fn text_on(ink: u32, paper: u32, amount: f32) -> Color {
    let channel = |shift: u32| {
        let a = ((ink >> shift) & 255) as f32;
        let b = ((paper >> shift) & 255) as f32;
        (a + (b-a)*amount).round() as u8
    };
    Color::srgb_u8(channel(16),channel(8),channel(0))
}

impl ShellTokens {
    pub fn resolve(dark: bool, landscape: LandscapeId, high_contrast: bool) -> Self {
        let mut t = if dark {
            Self {
                dark: true,
                landscape,
                high_contrast,
                stock: Color::srgb(0x1b1d20),
                chrome: Color::srgb(0x20222a),
                rail_surface: Color::srgb(0x17191e),
                status_bar: Color::srgb(0x17191e),
                control: Color::srgb(0x272932),
                control_hover: Color::srgb(0x33353e),
                popover: Color::srgb(0x171921),
                hover: Color::srgb(0xe7edf8).alpha(0.07),
                picked: Color::srgb(0xe7edf8).alpha(0.14),
                ink: Color::srgb(0xe8ecf4),
                secondary: Color::srgb(0xbec3cd),
                muted: Color::srgb(0xa0a5b0),
                faint: Color::srgb(0x878d99),
                cta_ink: Color::srgb(0x1b1d20),
                send_fg: Color::srgb(0x171921),
                line: Color::srgb(0xe0e6f5).alpha(0.07),
                border: Color::srgb(0xe0e6f5).alpha(0.10),
                border_strong: Color::srgb(0xe0e6f5).alpha(0.19),
                glass_border: Color::srgb(0xe0e6f5).alpha(0.10),
                rule: Color::srgb(0x383b43),
                glass_focus: Color::srgb(0xa0a5b0),
                accent: Color::srgb(0x56c6ea),
                secondary_accent: Color::srgb(0xc8a5f7),
                primary_button: Color::srgb(0xe8ecf4),
                user_bubble: Color::srgb(0x272932).alpha(0.73),
                surface_card: Color::srgb(0x1a1d24).alpha(0.70),
                scenery_scrim: Color::srgb(0x12141a).alpha(0.66),
                ok: Color::srgb(0x40dc99),
                warn: Color::srgb(0xe5bf6f),
                err: Color::srgb(0xff7e85),
            }
        } else {
            Self {
                dark: false,
                landscape,
                high_contrast,
                stock: Color::srgb(0xf6eee2),
                chrome: Color::srgb(0xf8efe2),
                rail_surface: Color::srgb(0xeee5d8),
                status_bar: Color::srgb(0xeee5d8),
                control: Color::srgb(0xefe7da),
                control_hover: Color::srgb(0xe8dfd0),
                popover: Color::srgb(0xfbf2e6),
                hover: Color::srgb(0x3b2f25).alpha(0.052),
                picked: Color::srgb(0x3b2f25).alpha(0.09),
                ink: Color::srgb(0x3b2f25),
                secondary: Color::srgb(0x685444),
                muted: Color::srgb(0x77604d),
                faint: Color::srgb(0x887460),
                cta_ink: Color::srgb(0xf6eee2),
                send_fg: Color::srgb(0xf1e9dc),
                line: Color::srgb(0x43331f).alpha(0.07),
                border: Color::srgb(0x43331f).alpha(0.10),
                border_strong: Color::srgb(0x43331f).alpha(0.18),
                glass_border: Color::srgb(0x4f3a1d).alpha(0.16),
                rule: Color::srgb(0xdfd6c8),
                glass_focus: Color::srgb(0x796e63),
                accent: Color::srgb(0x337772),
                secondary_accent: Color::srgb(0x87476d),
                primary_button: Color::srgb(0x3b2f25),
                user_bubble: Color::srgb(0xefe7da).alpha(0.73),
                surface_card: Color::srgb(0xf8eddc).alpha(0.64),
                scenery_scrim: Color::srgb(0xf6eee2).alpha(0.61),
                ok: Color::srgb(0x61711a),
                warn: Color::srgb(0x975e00),
                err: Color::srgb(0xac4338),
            }
        };

        if let Some(scene) = landscape.scene() {
            let [stock, chrome, ink, accent, alt, primary, fg] = scene.palette.map(Color::srgb);
            t.stock = stock;
            t.chrome = chrome;
            t.ink = ink;
            t.accent = accent;
            t.secondary_accent = alt;
            t.primary_button = primary;
            t.send_fg = fg;
            t.cta_ink = fg;
            t.status_bar = chrome;
            t.rail_surface = chrome.alpha(if dark { 0.62 } else { 0.67 });
            t.scenery_scrim = stock.alpha(0.70);
            t.secondary = text_on(scene.palette[2], scene.palette[1], 0.17);
            t.muted = text_on(scene.palette[2], scene.palette[0], 0.17);
            t.faint = text_on(scene.palette[2], scene.palette[0], 0.36);
            t.hover = accent.alpha(0.09);
            t.picked = accent.alpha(0.15);
            t.line = ink.alpha(0.13);
            t.rule = chrome.mix(ink, 0.13);
            t.border = ink.alpha(0.21);
            t.border_strong = ink.alpha(0.34);
            t.glass_border = ink.alpha(0.13);
            t.glass_focus = accent;
            t.control = chrome.mix(stock, 0.35);
            t.control_hover = chrome.mix(accent, 0.12);
            t.surface_card = stock.alpha(if dark { 0.81 } else { 0.77 });
            t.popover = stock.alpha(0.95);
            t.user_bubble = chrome.alpha(0.82);
        }

        if high_contrast {
            t.border = t.ink;
            t.border_strong = t.ink;
            t.glass_border = t.ink;
            t.glass_focus = t.accent;
        }
        t
    }

    pub fn rune_kit(&self) -> Kit {
        let mut kit = Kit::neutral(self.dark);
        if self.landscape != LandscapeId::None {
            kit.c.text_base = self.ink;
            kit.c.text_muted = self.muted;
            kit.c.text_accent = self.accent;
        }
        kit
    }

    pub fn body_style(&self) -> TextStyle {
        TextStyle::new(14.0, 400.0).lh(21.0)
    }

    pub fn composer_style(&self) -> TextStyle {
        if self.landscape == LandscapeId::None { TextStyle::new(14.0, 400.0).lh(22.0) }
        else { TextStyle::new(15.0, 400.0).lh(23.0) }
    }

    pub fn label_style(&self) -> TextStyle {
        TextStyle::new(13.0, 400.0).lh(18.0)
    }

    pub fn small_style(&self) -> TextStyle {
        TextStyle::new(12.0, 400.0).lh(17.0)
    }

    pub fn mono_style(&self) -> TextStyle {
        TextStyle::new(12.5, 400.0).mono().lh(18.0)
    }

    pub fn mono_small_style(&self) -> TextStyle {
        TextStyle::new(11.0, 400.0).mono().lh(15.0)
    }

    pub fn tray_fill(&self) -> Color {
        if self.landscape == LandscapeId::None { return self.surface_card; }
        self.chrome.alpha(if self.dark { 0.68 } else { 0.62 })
    }

    pub fn elevated_shadow(&self) -> [Shadow; 2] {
        if self.dark {
            [
                Shadow { x: 0.0, y: 1.0, blur: 3.0, spread: 0.0, color: Color::srgb(0x000000).alpha(0.20), inset: false },
                Shadow { x: 0.0, y: 7.0, blur: 18.0, spread: -5.0, color: Color::srgb(0x000000).alpha(0.28), inset: false },
            ]
        } else {
            [
                Shadow { x: 0.0, y: 2.0, blur: 6.0, spread: 0.0, color: Color::srgb(0x4b3a1e).alpha(0.04), inset: false },
                Shadow { x: 0.0, y: 8.0, blur: 18.0, spread: -5.0, color: Color::srgb(0x55452b).alpha(0.10), inset: false },
            ]
        }
    }

    pub fn subtle_shadow(&self) -> Shadow {
        if self.dark {
            Shadow { x: 0.0, y: 5.0, blur: 18.0, spread: -8.0, color: Color::srgb(0x000000).alpha(0.42), inset: false }
        } else {
            Shadow { x: 0.0, y: 5.0, blur: 14.0, spread: -8.0, color: Color::srgb(0x4a361d).alpha(0.09), inset: false }
        }
    }

    pub fn bubble_shadow(&self) -> Shadow {
        if self.dark {
            Shadow { x: 0.0, y: 2.0, blur: 6.0, spread: 0.0, color: Color::srgb(0x000000).alpha(0.18), inset: false }
        } else {
            Shadow { x: 0.0, y: 2.0, blur: 6.0, spread: 0.0, color: Color::srgb(0x21180d).alpha(0.04), inset: false }
        }
    }

    pub fn glass_glow(&self) -> Shadow {
        if self.dark {
            Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: Color::srgb(0xffffff).alpha(0.035), inset: true }
        } else {
            Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: Color::srgb(0xffffff).alpha(0.74), inset: true }
        }
    }
}
