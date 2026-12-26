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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum LandscapeId {
    #[default]
    None,
    Neon,
    Lunar,
    Rooftops,
    Farm,
    Wild,
    Mushroom,
    Frontier,
}

impl LandscapeId {
    pub const ALL_SCENES: [Self; 7] = [
        Self::Neon,
        Self::Lunar,
        Self::Rooftops,
        Self::Farm,
        Self::Wild,
        Self::Mushroom,
        Self::Frontier,
    ];

    pub const fn id_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Neon => "neon",
            Self::Lunar => "lunar",
            Self::Rooftops => "rooftops",
            Self::Farm => "farm",
            Self::Wild => "wild",
            Self::Mushroom => "mushroom",
            Self::Frontier => "frontier",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::None => "无背景",
            Self::Neon => "霓虹港",
            Self::Lunar => "月球表面",
            Self::Rooftops => "暮色穹顶",
            Self::Farm => "春日农场",
            Self::Wild => "风之旷野",
            Self::Mushroom => "蘑菇浅滩",
            Self::Frontier => "西部牧场",
        }
    }

    pub const fn is_dark(self) -> Option<bool> {
        match self {
            Self::None => None,
            Self::Neon | Self::Lunar | Self::Rooftops => Some(true),
            Self::Farm | Self::Wild | Self::Mushroom | Self::Frontier => Some(false),
        }
    }

    pub const fn shader_index(self) -> Option<usize> {
        match self {
            Self::None => None,
            Self::Neon => Some(0),
            Self::Lunar => Some(1),
            Self::Rooftops => Some(2),
            Self::Farm => Some(3),
            Self::Wild => Some(4),
            Self::Mushroom => Some(5),
            Self::Frontier => Some(6),
        }
    }

    pub const fn welcome_prism(self, dark: bool) -> [[f32; 3]; 3] {
        match self {
            Self::Neon => [[1.0, 0.322, 0.671], [0.557, 0.384, 1.0], [0.071, 0.929, 0.937]],
            Self::Lunar => [[0.902, 0.949, 1.0], [0.525, 0.722, 0.969], [0.392, 0.863, 1.0]],
            Self::Rooftops => [[1.0, 0.882, 0.631], [0.855, 0.518, 0.231], [0.949, 0.737, 0.455]],
            Self::Farm => [[0.569, 0.784, 0.176], [0.259, 0.576, 0.161], [0.031, 0.455, 0.314]],
            Self::Wild => [[0.196, 0.761, 0.541], [0.0, 0.533, 0.420], [0.031, 0.392, 0.631]],
            Self::Mushroom => [[1.0, 0.565, 0.369], [0.867, 0.216, 0.282], [0.624, 0.153, 0.400]],
            Self::Frontier => [[0.961, 0.627, 0.204], [0.725, 0.310, 0.149], [0.533, 0.208, 0.141]],
            Self::None if dark => [[0.784, 0.647, 0.969], [0.337, 0.776, 0.918], [0.565, 0.847, 1.0]],
            Self::None => [[0.980, 0.753, 0.678], [0.200, 0.467, 0.447], [0.576, 0.749, 0.898]],
        }
    }

    pub fn from_str_id(raw: &str) -> Self {
        match raw.trim() {
            "neon" => Self::Neon,
            "lunar" => Self::Lunar,
            "rooftops" => Self::Rooftops,
            "farm" => Self::Farm,
            "wild" => Self::Wild,
            "mushroom" => Self::Mushroom,
            "frontier" => Self::Frontier,
            _ => Self::None,
        }
    }
}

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

        match landscape {
            LandscapeId::None => {}
            LandscapeId::Neon => {
                t.stock = Color::srgb(0x17162f);
                t.chrome = Color::srgb(0x211f42);
                t.accent = Color::srgb(0x49e3ef);
                t.secondary_accent = Color::srgb(0xff80bd);
                t.primary_button = Color::srgb(0x52def2);
            }
            LandscapeId::Lunar => {
                t.stock = Color::srgb(0x181e26);
                t.chrome = Color::srgb(0x252e39);
                t.accent = Color::srgb(0xa2d6ff);
                t.secondary_accent = Color::srgb(0xe3eefa);
                t.primary_button = Color::srgb(0x92cfff);
            }
            LandscapeId::Rooftops => {
                t.stock = Color::srgb(0x151b31);
                t.chrome = Color::srgb(0x212c47);
                t.accent = Color::srgb(0xf6c579);
                t.secondary_accent = Color::srgb(0xf99d79);
                t.primary_button = Color::srgb(0xeab16b);
            }
            LandscapeId::Farm => {
                t.stock = Color::srgb(0xfff9e6);
                t.chrome = Color::srgb(0xfff6d9);
                t.accent = Color::srgb(0x396818);
                t.secondary_accent = Color::srgb(0x936010);
                t.primary_button = Color::srgb(0x467e20);
            }
            LandscapeId::Wild => {
                t.stock = Color::srgb(0xedfbf5);
                t.chrome = Color::srgb(0xd9f6ef);
                t.accent = Color::srgb(0x006653);
                t.secondary_accent = Color::srgb(0x186f93);
                t.primary_button = Color::srgb(0x007961);
            }
            LandscapeId::Mushroom => {
                t.stock = Color::srgb(0xf3faff);
                t.chrome = Color::srgb(0xddefff);
                t.accent = Color::srgb(0xb73241);
                t.secondary_accent = Color::srgb(0x216da1);
                t.primary_button = Color::srgb(0xcc3c41);
            }
            LandscapeId::Frontier => {
                t.stock = Color::srgb(0xfff2dd);
                t.chrome = Color::srgb(0xf9e5c9);
                t.accent = Color::srgb(0x983b24);
                t.secondary_accent = Color::srgb(0x86551e);
                t.primary_button = Color::srgb(0xaf4b2c);
            }
        }

        if landscape != LandscapeId::None {
            t.status_bar = t.chrome;
            t.rail_surface = t.chrome.alpha(0.76);
            t.scenery_scrim = t.stock.alpha(if t.dark { 0.36 } else { 0.42 });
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
        Kit::neutral(self.dark)
    }

    pub fn body_style(&self) -> TextStyle {
        TextStyle::new(14.0, 400.0).lh(21.0)
    }

    pub fn composer_style(&self) -> TextStyle {
        TextStyle::new(14.0, 400.0).lh(22.0)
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
        self.surface_card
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
