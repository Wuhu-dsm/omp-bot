//! 与 dev 的 Vice 样式变量同名。透明层保留背景，文字只从当前配色取色。
use rune::{Color, El, Icon, icon};

/// Chromium 在本机的首个已安装西文字体及简体中文回退。
pub fn font(size: f32, weight: f32) -> rune::TextStyle {
    rune::TextStyle::new(size, weight).family(rune::Family::Named(
        "Segoe UI Variable Text, Segoe UI, DengXian, Microsoft YaHei UI",
    ))
}

#[derive(Clone, Copy)]
pub struct Palette {
    pub ink: Color,
    pub secondary: Color,
    pub muted: Color,
    pub faint: Color,
    pub stock: Color,
    pub foil: Color,
    pub groove: Color,
    pub chrome: Color,
    pub hover: Color,
    pub control: Color,
    pub popover: Color,
    pub line: Color,
    pub border: Color,
    pub focus: Color,
    pub pink: Color,
    pub violet: Color,
    pub cyan: Color,
    pub cta_ink: Color,
    pub picked: Color,
    pub rule: Color,
    pub active: Color,
}
pub fn palette(dark: bool) -> Palette {
    let c = Color::srgb;
    if dark {
        Palette {
            ink: c(0xf5effa),
            secondary: c(0xb9adc9),
            muted: c(0xa198b0),
            faint: c(0x5e5274),
            stock: c(0x151522),
            foil: c(0x9fb9cc),
            groove: c(0x39354b),
            chrome: c(0x130b22),
            hover: c(0xff60b8).alpha(0.09),
            control: c(0x1e1334),
            popover: c(0x170e29),
            line: c(0xff80ce).alpha(0.13),
            border: c(0xff80ce).alpha(0.19),
            focus: c(0xc6d1e1),
            pink: c(0xff4fa3),
            violet: c(0xb25cff),
            cyan: c(0x1ae8f6),
            cta_ink: c(0x0b1519),
            picked: c(0x2a2e3c),
            rule: c(0x565a6f),
            active: c(0x1ae8f6),
        }
    } else {
        Palette {
            ink: c(0x1b1322),
            secondary: c(0x58465d),
            muted: c(0x635466),
            faint: c(0xa494ab),
            stock: c(0xf7efec),
            foil: c(0x99675f),
            groove: c(0xc7b7b8),
            chrome: c(0xfaf0ee),
            hover: c(0xf43f7f).alpha(0.06),
            control: c(0xf2e2df),
            popover: c(0xfffaf8),
            line: c(0x944062).alpha(0.11),
            border: c(0x944062).alpha(0.16),
            focus: c(0x604144),
            pink: c(0xf43f7f),
            violet: c(0x9353f4),
            cyan: c(0x00a3b4),
            cta_ink: Color::WHITE,
            picked: c(0xe9dbd7),
            rule: c(0xbaa19f),
            active: c(0x00a3b4),
        }
    }
}

/// 只嵌入本窗口实际绘制的轮廓。用 Rune 的 SVG 图标缓存，避免字体回退造成错位。
pub fn glyph(name: &str, size: f32, color: Color) -> El {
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
        "chevron-down"=>"M6 9l6 6 6-6",
        "chevron-up"=>"M6 15l6-6 6 6",
        "chevron-right"=>"M9 6l6 6-6 6",
        "arrow-up"=>"M12 20V4m-8 8 8-8 8 8",
        "arrow-left"=>"M20 12H4m8 8-8-8 8-8",
        "sliders"=>"M21 4H9m-4 0H3m18 8h-2m-4 0H3m18 8H9m-4 0H3M9 2v4m6 4v4m-6 4v4",
        "arrow-down"=>"M12 4v16m-8-8 8 8 8-8",
        "activity"=>"M2 12h5l3-9 4 18 3-9h5",
        "corner-down-left"=>"M20 4v9q0 2-2 2H4l5 5m-5-5 5-5",
        "check"=>"M4 12l5 5L20 6",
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
        "pin"=>"M8 4h8l-1 5 3 4H6l3-4-1-5M12 13v8",
        "hide"=>"M3 3l18 18M9 10a3 3 0 0 0 5 5M6 6.5Q3 8 2 12q4 8 14 6M9 5q10-2 13 7l-3 4",
        "trash"=>"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
        "clock"=>"M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 7v5l3 2",
        "copy"=>"M10 8h10q2 0 2 2v10q0 2-2 2H10q-2 0-2-2V10q0-2 2-2M4 16q-2 0-2-2V4q0-2 2-2h10q2 0 2 2",
        "thumb-up"=>"M7 10 11 2q4-1 3 7h5q3 0 2.5 3l-1.4 7q-.4 2-2.6 2H7zM7 10H3v11h4",
        "thumb-down"=>"M7 14l4 8q4 1 3-7h5q3 0 2.5-3l-1.4-7q-.4-2-2.6-2H7zM7 14H3V3h4",
        "branch"=>"M7 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M23 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M15 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M4 8q0 4 8 4t8-4M12 12v4",
    }
}
