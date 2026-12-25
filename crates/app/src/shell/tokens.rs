use rune::{Color, TextStyle};
use rune_kit::Kit;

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
    pub status_bar: Color,
    pub control: Color,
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
    pub rule: Color,
    pub glass_focus: Color,
    pub accent: Color,
    pub secondary_accent: Color,
    pub primary_button: Color,
    pub user_bubble: Color,
    pub surface_card: Color,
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
                status_bar: Color::srgb(0x17191e),
                control: Color::srgb(0x272932),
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
                border: Color::srgb(0xe0e6f5).alpha(0.12),
                border_strong: Color::srgb(0xe0e6f5).alpha(0.28),
                rule: Color::srgb(0x383b43),
                glass_focus: Color::srgb(0xa0a5b0),
                accent: Color::srgb(0x56c6ea),
                secondary_accent: Color::srgb(0xc8a5f7),
                primary_button: Color::srgb(0xe8ecf4),
                user_bubble: Color::srgb(0x252834),
                surface_card: Color::srgb(0x1d2029).alpha(0.92),
                ok: Color::srgb(0x4cc38a),
                warn: Color::srgb(0xeab16b),
                err: Color::srgb(0xf26d6d),
            }
        } else {
            Self {
                dark: false,
                landscape,
                high_contrast,
                stock: Color::srgb(0xf6eee2),
                chrome: Color::srgb(0xf8efe2),
                status_bar: Color::srgb(0xeee5d8),
                control: Color::srgb(0xefe7da),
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
                border: Color::srgb(0x43331f).alpha(0.12),
                border_strong: Color::srgb(0x43331f).alpha(0.28),
                rule: Color::srgb(0xdfd6c8),
                glass_focus: Color::srgb(0x796e63),
                accent: Color::srgb(0x337772),
                secondary_accent: Color::srgb(0x87476d),
                primary_button: Color::srgb(0x3b2f25),
                user_bubble: Color::srgb(0xefe5d6),
                surface_card: Color::srgb(0xfbf2e6).alpha(0.94),
                ok: Color::srgb(0x2f7a4d),
                warn: Color::srgb(0x9a6418),
                err: Color::srgb(0xb5383d),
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

        if high_contrast {
            t.border = t.ink;
            t.border_strong = t.ink;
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

    pub fn small_style(&self) -> TextStyle {
        TextStyle::new(12.0, 400.0).lh(17.0)
    }

    pub fn mono_style(&self) -> TextStyle {
        TextStyle::new(12.5, 400.0).mono().lh(18.0)
    }
}
