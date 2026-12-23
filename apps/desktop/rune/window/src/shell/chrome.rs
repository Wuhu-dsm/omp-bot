//! 原生标题栏的拖动区域和系统按钮。
use super::*;
use rune::{Icon, icon};

const TITLE_HEIGHT: f32 = 44.;

fn caption_width(s: &State) -> f32 {
    if s.ui.width <= 850. { 32. } else { 38. }
}

pub(super) fn compact(s: &State) -> bool {
    s.ui.width <= 600.
}

fn navigation_width(s: &State) -> f32 {
    if s.ui.width > 850. && !s.ui.collapsed {
        0.
    } else if compact(s) {
        78.
    } else {
        124.
    }
}

pub(super) fn compact_tools(s: &State) -> bool {
    #[cfg(feature = "native")]
    if crate::live::side::detail_open(s) {
        // 搜索面板暂时隐藏详情。仍按打开搜索前的主栏宽度提供折叠的操作。
        return crate::live::side::compact(s)
            || s.ui.stage() - crate::live::side::width(s) - navigation_width(s) <= 355.;
    }
    compact(s)
}

fn show_minimize(s: &State) -> bool {
    !compact(s) || s.ui.panel == Some(Panel::Explore)
}

pub(crate) fn caption_span(s: &State) -> f32 {
    caption_width(s) * if show_minimize(s) { 3. } else { 2. }
}

pub(super) fn tool(s: &State, p: Palette, name: &str, size: f32, caption: &str) -> El {
    action(
        s,
        row().key(name).size(28., 28.).center().radius(5.),
        caption,
    )
    .preserve_focus_on_press(true)
    .hover_group()
    .child(glyph(name, size, p.secondary).group_color(p.ink))
}

pub(super) fn win_buttons(s: &State, p: Palette, maximized: bool) -> El {
    let w = caption_width(s);
    let button = |name: &str, caption: &str| {
        let closing = name == "close";
        let item = action(s, row().key(name).size(w, TITLE_HEIGHT).center(), caption)
            .hover_group()
            .child(glyph(name, 13., p.secondary).group_color(if closing {
                Color::WHITE
            } else {
                p.ink
            }));
        if closing {
            item.hover(Color::srgb(0xe81123))
                .press(Color::srgb(0xc61021))
        } else {
            item
        }
    };
    let mut buttons = row().h(TITLE_HEIGHT);
    if show_minimize(s) {
        buttons = buttons.child(
            button("minimize", "最小化").on_press(|_: &mut State, tx: &mut Tx| tx.minimize()),
        );
    }
    buttons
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

pub(super) fn navigation(s: &State, p: Palette) -> El {
    macro_rules! pi {
        ($name:literal, $shot:literal, $active:literal, $ok:literal) => {
            Icon::svg($name, concat!(
                r##"<svg viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color=""##,
                $shot, r##""/><stop offset="58%" stop-color=""##, $active,
                r##""/><stop offset="100%" stop-color=""##, $ok,
                r##""/></linearGradient></defs><path fill="url(#g)" d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9zM19 39h9v3h-9zM19 43h9v2.5h-9z"/></svg>"##,
            ))
        };
    }
    static PI_LIGHT: Icon = pi!("pi-light", "#4f6f7d", "#337772", "#61711a");
    static PI_DARK: Icon = pi!("pi-dark", "#b5d7f0", "#56c6ea", "#40dc99");
    let narrow = compact(s);
    let start = row()
        .window_drag()
        .h(TITLE_HEIGHT)
        .center_y()
        .px(if narrow { 8. } else { 14. })
        .gap(6.)
        .child(
            action(
                s,
                row().key("home").size(28., 28.).radius(5.).center(),
                "返回欢迎页",
            )
            .child(icon(if s.ui.dark { &PI_DARK } else { &PI_LIGHT }, 18.))
            .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx)),
        );
    let search = tool(s, p, "search", 13., "全局搜索会话与操作  Ctrl+K")
        .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Search, tx));
    if narrow {
        return start.child(search);
    }
    let toggle = tool(
        s,
        p,
        if s.ui.collapsed {
            "sidebar"
        } else {
            "sidebar-open"
        },
        15.,
        if s.ui.collapsed {
            "展开左侧栏  Ctrl+B"
        } else {
            "收起左侧栏  Ctrl+B"
        },
    )
    .key("toggle")
    .on_press(toggle_sidebar);
    start.child(spacer()).child(toggle).child(search)
}

pub(super) fn titlebar(s: &State, p: Palette) -> El {
    let tiny = s.ui.width <= 540.;
    let nav_width = navigation_width(s);
    let extra_tools = !compact_tools(s);
    #[cfg(feature = "native")]
    let side_width = if crate::live::side::showing(s) {
        crate::live::side::width(s)
    } else {
        0.
    };
    #[cfg(feature = "native")]
    let side_compact = side_width > 0. && crate::live::side::compact(s);
    #[cfg(not(feature = "native"))]
    let side_compact = false;
    let narrow = compact(s);
    let mut bar = row().key("top").window_drag().h(TITLE_HEIGHT).center_y();
    if nav_width > 0. {
        bar = if side_compact {
            bar.pl(10.)
        } else {
            bar.child(navigation(s, p).w(nav_width))
        };
    }
    let mut center = row()
        .key("crumb")
        .center_y()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .px(if tiny { 6. } else { 14. })
        .gap(7.)
        .clip_x();
    #[cfg(feature = "snapshot")]
    let has_page = s.has_page();
    #[cfg(not(feature = "snapshot"))]
    let has_page = false;
    if has_page {
        #[cfg(feature = "snapshot")]
        {
            center = center.child(conversation::search(s).key("history-search"));
        }
    } else {
        if !narrow && s.conversation_width() - nav_width > 580. {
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
            label(title, if tiny { 12. } else { 13. }, 400., p.ink)
                .key("crumb-title")
                .truncate()
                .min_w(0.)
                .shrink(),
        );
    }
    #[cfg(feature = "native")]
    let keys_width = if crate::live::links::docked_width(s) > 0. {
        0.
    } else {
        caption_span(s)
    };
    #[cfg(not(feature = "native"))]
    let keys_width = caption_span(s);
    let mut tools = row().h(TITLE_HEIGHT).center_y().pr(8.).gap(2.);
    if !narrow {
        #[cfg(feature = "native")]
        if !s.welcome() && !panels::reading_search::has_header(s) {
            if !side_compact {
                tools = tools.child(
                    tool(s, p, "search", 13., "搜索对话  Alt+/")
                        .key("reading-search-trigger")
                        .keeps_text_selection()
                        .on_press(panels::reading_search::start),
                );
            }
            if side_width == 0. && s.live.is_client() && s.live.attached() {
                tools = tools.child(crate::live::links::trigger(s));
            }
        }
    }
    if extra_tools {
        tools = tools
            .child(
                tool(s, p, "layers", 15., "模型角色")
                    .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Models, tx)),
            )
            .child(
                tool(s, p, "agents", 15., "子代理设置")
                    .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Agents, tx)),
            );
    }
    let overview = |opened| {
        tool(
            s,
            p,
            "overview",
            15.,
            if opened {
                "隐藏概览"
            } else {
                "显示概览"
            },
        )
        .fill(if opened { p.hover } else { Color::TRANSPARENT })
    };
    let file_drawer = || {
        tool(s, p, "folder", 15., "工作区文件")
            .key("workspace-files-toggle")
            .disabled(s.welcome())
            .opacity(if s.welcome() { 0.45 } else { 1. })
            .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Drawer, tx))
    };
    let legacy = || {
        overview(s.ui.overview).on_press(|s: &mut State| {
            s.ui.overview = !s.ui.overview;
            s.ui.panel = None;
        })
    };
    #[cfg(feature = "native")]
    let (overview, drawer) = if crate::live::side::enabled(s) {
        use crate::live::side;
        (
            overview(side::overviewing(s)).on_press(side::toggle_overview),
            tool(
                s,
                p,
                "drawer",
                15.,
                if side_width > 0. {
                    "收起侧问抽屉"
                } else {
                    "展开侧问抽屉"
                },
            )
            .fill(if side_width > 0. {
                p.hover
            } else {
                Color::TRANSPARENT
            })
            .on_press(side::toggle_detail),
        )
    } else if s.live.is_client() {
        let enabled = crate::live::links::can_toggle_reader(s);
        (
            legacy(),
            tool(s, p, "drawer", 15., "打开或关闭阅读抽屉")
                .key("m25-link-reader-toggle")
                .disabled(!enabled)
                .opacity(if enabled { 1. } else { 0.45 })
                .on_press(crate::live::links::toggle_reader),
        )
    } else {
        (legacy(), file_drawer())
    };
    #[cfg(not(feature = "native"))]
    let (overview, drawer) = (legacy(), file_drawer());
    tools = tools.child(overview).child(drawer);
    if extra_tools {
        tools = tools.child(
            tool(s, p, "mountain", 15., "切换风景背景，右键探索")
                .on_press(|s: &mut State| s.ui.show_scenery = !s.ui.show_scenery)
                .on_secondary_press(|s: &mut State, _, tx: &mut Tx| open(s, Panel::Explore, tx)),
        );
    }
    tools = tools.child(
        tool(
            s,
            p,
            if s.ui.dark { "sun" } else { "moon" },
            15.,
            if s.ui.dark {
                "切换浅色主题"
            } else {
                "切换深色主题"
            },
        )
        .key("theme")
        .on_press(|s: &mut State| s.ui.dark = !s.ui.dark),
    );

    #[cfg(feature = "native")]
    if side_width > 0. {
        let tabs = crate::live::side::tabs(s, p);
        let tint = if s.ui.show_scenery {
            p.chrome.alpha(0.79)
        } else {
            Color::srgb(if s.ui.dark { 0x191b22 } else { 0xf2eadf })
        };
        if side_compact {
            bar = bar.fill(tint);
            center = tabs.grow(1.).shrink();
        } else {
            return row()
                .h(TITLE_HEIGHT)
                .w_full()
                .child(bar.grow(1.).shrink().min_w(0.).child(center).child(tools))
                .child(
                    tabs.window_drag()
                        .w(side_width)
                        .pl(12.)
                        .pr(keys_width)
                        .fill(tint),
                );
        }
    }
    bar.w_full()
        .child(center)
        .child(tools)
        .child(el().w(keys_width))
}

pub(super) fn beam(s: &State, p: Palette) -> El {
    let visible = s.show_approval;
    el().absolute(0., 0.)
        .w_full()
        .h(1.)
        .fill(if visible {
            p.active
        } else {
            Color::TRANSPARENT
        })
        .inert()
}
