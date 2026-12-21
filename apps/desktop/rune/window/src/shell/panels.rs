//! 漫游与工作台共用同一幅景。所有会话跳转仍由 shell::switch 交给宿主。
use super::*;
use rune::{ScrollSpec, Transition, text_input};

#[cfg(feature = "native")]
#[path = "reading_search.rs"]
pub(super) mod reading_search;

#[path = "panel_icons.rs"]
mod panel_icons;
use panel_icons::symbol;


mod roles;
mod search;
mod settings;
#[cfg(test)]
mod tests;
use roles::{drawer, project, roles};
use search::search;
use settings::preferences;

fn rule(p: Palette) -> El {
    el().h(1.).w_full().fill(p.line).inert()
}

pub(super) fn explore(s: &State, mut p: Palette, maximized: bool) -> El {
    let narrow = s.ui.width < 640.;
    let h = if narrow { 36. } else { 40. };
    let pane = || {
        row()
            .radius(10.)
            .border(1., Color::WHITE.alpha(0.30))
            .fill(Color::BLACK.alpha(0.8))
    };
    let button = |key: &str, title: &str| {
        action(s, pane().key(key).px(14.).h(h).gap(6.).center(), title)
            .hover(Color::BLACK.alpha(0.95))
            .focus_ring(2., 2., Color::WHITE)
    };
    let back = button("explore-return", "返回工作台")
        .absolute(
            if narrow { 12. } else { 20. },
            if narrow { 12. } else { 16. },
        )
        .child(glyph("chevron-right", 16., Color::WHITE).rotate(std::f32::consts::PI))
        .child(label("返回工作台", 13., 500., Color::WHITE))
        .on_press(close);
    let mut actions = row().w_full().justify_center().flex_wrap().gap(8.);
    for (key, title) in [
        ("car", "跟拍街角的车"),
        ("bridge", "请求通船"),
        ("coast", "选沿岸"),
        ("canal", "选过桥"),
        ("rain", "切换雨势"),
    ] {
        actions = actions.child(
            button(key, title)
                .child(label(title, 13., 500., Color::WHITE))
                .on_press(move |s: &mut State| s.scenery.action(key)),
        );
    }
    p.secondary = Color::WHITE;
    p.ink = Color::WHITE;
    let controls = pane()
        .absolute(
            s.ui.width - if s.ui.width <= 540. { 106. } else { 142. },
            12.,
        )
        .h(36.)
        .center()
        .clip_rounded(6.)
        .child(chrome::win_buttons(s, p, maximized));
    let pan = s
        .scenery
        .receptive(el().key("explore-pan").absolute(0., 0.).w_full().h_full());
    col()
        .key("explore")
        .w_full()
        .h_full()
        .px(12.)
        .pb(if narrow { 12. } else { 20. })
        .justify_end()
        .modal_tx(false, close)
        .child(pan)
        .child(back)
        .child(controls)
        .child(actions)
}

fn disabled(item: El, reason: &str) -> El {
    item.disabled(true).help(reason).cursor(Cursor::NotAllowed)
}

#[cfg(feature = "native")]
pub(super) fn side_overview(s: &State, p: Palette) -> El {
    crate::live::side::overview_view(s, p)
}

#[cfg(feature = "native")]
pub(super) fn overview(s: &State, p: Palette) -> El {
    let w = (s.ui.stage() - 24.).clamp(0., 356.);
    let h = (s.ui.height - 264.).clamp(0., 294.);
    let mut panel = col()
        .key("session-overview")
        .absolute(s.ui.stage() - w - 12., 10.)
        .w(w)
        .max_h(h)
        .radius(13.)
        .border(1., p.rule.alpha(0.6))
        .fill(p.stock.alpha(0.96))
        .linear_gradient(
            3.002,
            [(0., p.foil.alpha(0.038)), (1., p.foil.alpha(0.008))],
        )
        .shadow(5., 19., p.ink.alpha(0.08))
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(
            row()
                .h(32.)
                .px(10.)
                .center_y()
                .gap(7.)
                .child(glyph("overview", 15., p.violet))
                .child(label("概览", 12., 600., p.secondary)),
        );
    if !s.ui.project.is_empty() {
        let mut project = row()
            .h(26.)
            .px(10.)
            .center_y()
            .gap(7.)
            .fill(p.chrome.alpha(0.48))
            .child(glyph("folder", 12., p.secondary))
            .child(
                label(&s.ui.project, 12., 400., p.secondary)
                    .truncate()
                    .shrink(),
            )
            .child(spacer());
        if let Some(git) = s.ui.git {
            project = project.child(row().h(16.).px(6.).center().radius(8.).fill(p.hover).child(
                label(if git { "Git" } else { "非 Git" }, 11., 500., p.secondary),
            ));
        }
        panel = panel.child(rule(p)).child(project);
    }
    let mut body = col()
        .key("overview-sections")
        .w_full()
        .min_h(0.)
        .shrink()
        .pt(4.)
        .px(6.)
        .pb(6.)
        .scroll(ScrollSpec::default());
    for (index, (name, caption)) in [
        ("review", "审阅"),
        ("folder", "文件"),
        ("square-terminal", "终端"),
        ("globe", "浏览器"),
        ("plugin", "插件"),
        ("goal", "目标"),
    ]
    .into_iter()
    .enumerate()
    {
        let mut entry = row()
            .key(format!("overview-{name}"))
            .px(8.)
            .gap(7.)
            .h(if index == 0 { 34. } else { 33. })
            .center_y()
            .radius(7.);
        if index != 5 {
            entry = entry.child(symbol(name, 15., p.ink));
        }
        entry = entry.child(label(caption, 12., 600., p.ink));
        if matches!(index, 0 | 1 | 3 | 4) {
            entry = entry.child(spacer());
        }
        if index == 0 {
            entry = entry.child(label("暂无法审阅", 12., 400., p.muted));
        }
        if matches!(index, 0 | 1 | 3 | 4) {
            entry = entry.child(glyph("chevron-right", 13., p.secondary));
        }
        if index == 5 {
            entry = entry.child(
                label("—", 11., 500., p.muted)
                    .px(6.)
                    .radius(9.)
                    .fill(p.hover),
            );
        }
        if index > 0 {
            body = body.child(rule(p).mt(4.));
        }
        body = body.child(if index == 1 {
            action(s, entry, "文件")
                .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Drawer, tx))
        } else {
            disabled(entry, "当前为仅文本会话，未启用工作区工具")
        });
    }
    panel.child(rule(p)).child(body)
}

const SCOPES: [(&str, &str, &str); 6] = [
    ("全部", "layers", "搜索会话、文件或操作…"),
    ("会话", "message", "搜索会话标题或当前正文…"),
    ("操作", "square-terminal", "搜索快捷操作…"),
    ("文件", "review", "搜索文件名或路径…"),
    ("项目", "folder", "搜索项目…"),
    ("设置", "settings", "搜索设置…"),
];
const PAGES: [&str; 9] = [
    "常规",
    "外观",
    "电脑操作",
    "供应商",
    "模型",
    "快捷键",
    "用量统计",
    "模型角色",
    "子代理",
];
pub(super) fn view(s: &State, p: Palette, panel: Panel) -> El {
    if matches!(panel, Panel::Resources | Panel::Usage | Panel::Context) {
        return status::popover(s, p, panel);
    }
    if panel == Panel::Drawer {
        return drawer(s, p);
    }
    let body = match panel {
        Panel::Project => project(s, p),
        Panel::Agents | Panel::Models => roles(s, p, panel == Panel::Agents),
        Panel::Search => search(s, p),
        #[cfg(feature = "native")]
        Panel::ReadingSearch => reading_search::view(s, p),
        Panel::Explore => unreachable!("探索覆盖整个窗口"),
        _ => preferences(s, p),
    };
    let (scrim, blur) = match panel {
        #[cfg(feature = "native")]
        Panel::ReadingSearch => (
            if s.ui.dark {
                Color::srgb(0x03050b).alpha(0.31)
            } else {
                Color::srgb(0x2b2216).alpha(0.11)
            },
            0.,
        ),
        _ => (
            Color::BLACK.alpha(if s.ui.dark { 0.48 } else { 0.24 }),
            if matches!(panel, Panel::Agents | Panel::Models) {
                4.
            } else {
                1.5
            },
        ),
    };
    el().key("panel-overlay")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .child(
            el().absolute(0., 0.)
                .w_full()
                .h_full()
                .fill(scrim)
                .backdrop_blur(blur)
                .inert(),
        )
        .child(body)
}
