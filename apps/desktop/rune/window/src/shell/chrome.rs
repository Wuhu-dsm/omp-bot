//! 原生标题栏的拖动区域、系统按钮和底部状态信息。
use super::*;
use rune::{Icon, icon};

pub(super) fn win_buttons(s: &State, p: Palette, maximized: bool) -> El {
    let w = if s.ui.width <= 540. { 30. } else { 42. };
    let button = |name: &str, caption: &str| {
        let closing = name == "close";
        let item = action(s, row().key(name).size(w, 37.).center(), caption)
            .hover_group()
            .child(glyph(name, 11., p.secondary).group_color(if closing {
                Color::WHITE
            } else {
                p.ink
            }));
        if closing {
            item.hover(Color::srgb(0xe81123))
        } else {
            item
        }
    };
    row()
        .ml(2.)
        .h(37.)
        .child(button("minimize", "最小化").on_press(|_: &mut State, tx: &mut Tx| tx.minimize()))
        .child(
            button(
                if maximized { "restore" } else { "maximize" },
                if maximized {
                    "还原窗口"
                } else {
                    "最大化"
                },
            )
            .on_press(|_: &mut State, tx: &mut Tx| tx.toggle_maximized()),
        )
        .child(button("close", "关闭").on_press(|_: &mut State, tx: &mut Tx| tx.close_window()))
}

pub(super) fn titlebar(s: &State, p: Palette, maximized: bool) -> El {
    static PI: Icon = Icon::svg(
        "pi",
        r##"<svg viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#ff4fa3"/><stop offset="50%" stop-color="#b25cff"/><stop offset="100%" stop-color="#1ae8f6"/></linearGradient></defs><path fill="url(#g)" d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9zM19 39h9v3h-9zM19 43h9v2.5h-9z"/></svg>"##,
    );
    let tiny = s.ui.width <= 540.;
    let left = if tiny {
        102.
    } else if s.ui.width <= 720. {
        124.
    } else if s.ui.width > 850. && !s.ui.collapsed {
        s.ui.sidebar.min(s.ui.maximum())
    } else {
        268.
    };
    let side = if s.ui.collapsed {
        "sidebar"
    } else {
        "sidebar-open"
    };
    let start = row()
        .w(left)
        .h(37.)
        .center_y()
        .px(if tiny { 5. } else { 12. })
        .gap(if tiny { 2. } else { 6. })
        .child(
            action(
                s,
                row().key("home").size(28., 28.).mr(4.).radius(5.).center(),
                "返回欢迎页",
            )
            .child(icon(&PI, 18.))
            .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx)),
        )
        .child(
            icon_button(
                s,
                side,
                16.,
                if s.ui.collapsed {
                    "展开左侧栏  Ctrl+B"
                } else {
                    "收起左侧栏  Ctrl+B"
                },
            )
            .key("toggle")
            .on_press(|s: &mut State| s.ui.toggle_sidebar()),
        )
        .child(
            icon_button(s, "search", 14., "全局搜索会话  Ctrl+K")
                .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Search, tx)),
        );
    let mut center = row()
        .key("crumb")
        .center_y()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .px(if tiny { 4. } else { 14. })
        .gap(7.)
        .clip_x();
    if s.page.is_some() {
        center = center.child(conversation::search(s).key("history-search"));
    } else {
        if !tiny {
            center = center
                .child(
                    label(
                        if s.ui.project.is_empty() {
                            "无项目"
                        } else {
                            &s.ui.project
                        },
                        13.,
                        400.,
                        p.muted,
                    )
                    .key("crumb-project")
                    .truncate()
                    .max_w_frac(0.45),
                )
                .child(label("/", 13., 400., p.faint).key("crumb-divider"));
        }
        let title = if s.welcome() || s.ui.title().is_empty() {
            "新建会话"
        } else {
            s.ui.title()
        };
        center = center.child(
            label(title, 13., 500., p.ink)
                .key("crumb-title")
                .truncate()
                .min_w(0.)
                .shrink(),
        );
    }
    let mut end = row()
        .h(37.)
        .center_y()
        .pl(if tiny { 0. } else { 8. })
        .gap(if tiny { 0. } else { 6. });
    if s.ui.width > 580. {
        let mut overview = icon_button(
            s,
            "overview",
            16.,
            if s.ui.overview {
                "隐藏概览"
            } else {
                "显示概览"
            },
        );
        if s.ui.overview {
            overview = overview.fill(p.hover);
        }
        let shortcuts = row()
            .center_y()
            .gap(4.)
            .child(
                icon_button(s, "layers", 17., "模型角色")
                    .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Models, tx)),
            )
            .child(
                icon_button(s, "agents", 17., "子代理设置")
                    .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Agents, tx)),
            )
            .child(overview.on_press(|s: &mut State| {
                s.ui.overview = !s.ui.overview;
                s.ui.panel = None;
            }))
            .child(
                icon_button(s, "drawer", 16., "切换右侧抽屉")
                    .disabled(s.welcome())
                    .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Drawer, tx)),
            )
            .child(el().ml(4.).size(1., 14.).fill(p.line));
        end = end.child(shortcuts);
    }
    end = end
        .child(
            icon_button(s, "mountain", 16., "探索背景")
                .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Explore, tx)),
        )
        .child(
            icon_button(
                s,
                if s.ui.dark { "sun" } else { "moon" },
                14.,
                if s.ui.dark {
                    "切换浅色主题"
                } else {
                    "切换深色主题"
                },
            )
            .key("theme")
            .on_press(|s: &mut State| s.ui.dark = !s.ui.dark),
        )
        .child(win_buttons(s, p, maximized));
    row()
        .key("top")
        .window_drag()
        .h(38.)
        .pb(1.)
        .w_full()
        .center_y()
        .fill(p.chrome.alpha(0.8))
        .backdrop_blur(8.)
        .child(start)
        .child(center)
        .child(end)
        .child(el().absolute(0., 37.).h(1.).w_full().fill(p.line).inert())
}

pub(super) fn beam(s: &State, p: Palette) -> El {
    let bright = controls::stopping(s) || s.show_approval;
    el().absolute(0., 0.)
        .w_full()
        .h(2.)
        .linear_gradient(std::f32::consts::FRAC_PI_2, [(0., p.pink), (1., p.violet)])
        .opacity(if bright { 0.96 } else { 0.45 })
        .inert()
}
