//! 仅此面板使用的描边图标。
use super::*;
use rune::{Icon, icon};
pub(super) fn symbol(name: &str, size: f32, c: Color) -> El {
    macro_rules! symbols{
        ($($n:literal => $p:literal),*)=>{match name{
            $($n=>{
                static ICON:Icon=Icon{name:$n,view:24.,body:concat!(r#"<path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d=""#,$p,r#""/>"#)};
                icon(&ICON,size).color(c)
            },)*
            _=>glyph(name,size,c)
        }}
    }
    symbols! {
        "review"=>"M5 2h9l6 6v12q0 2-2 2H6q-2 0-2-2V4q0-2 1-2M9 11h6M12 8v6M9 18h6",
        "globe"=>"M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M2 12h20M12 2C6 8 6 16 12 22C18 16 18 8 12 2",
        "plugin"=>"M9 5h3a3 3 0 1 1 5 0h2v5a3 3 0 1 1 0 5v5h-6a3 3 0 1 0-5 0H3v-6a3 3 0 1 0 0-5V5z",
        "filter"=>"M3 3h18q1 0 0 2l-7 8v7q0 2-2 1l-2-1v-7L3 5q-1-2 0-2",
        "eye"=>"M2 12Q12-3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
        "chart"=>"M3 3v18h18M8 17v-5m5 5V6m5 11V9",
        "message"=>"M3 20V5q0-2 2-2h14q2 0 2 2v12q0 2-2 2H7l-4 3z"
    }
}
