//! 漫游与工作台共用同一幅景。所有会话跳转仍由 shell::switch 交给宿主。
use super::*;
use rune::{ScrollSpec, Transition, text_input};

#[cfg(feature = "native")]
#[path = "reading_search.rs"]
pub(super) mod reading_search;

#[path = "panel_icons.rs"]
mod panel_icons;
use panel_icons::symbol;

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
#[derive(Clone)]
enum Destination {
    Session(String),
    File(String),
    #[cfg(feature = "native")]
    Passage(String, String),
    Settings(usize),
    Tool(Panel),
    Theme,
    Sidebar,
    Scenery,
    Minimize,
    #[cfg(feature = "native")]
    Reading,
    #[cfg(feature = "native")]
    Links,
    Project,
}
struct ResultRow {
    kind: usize,
    title: String,
    icon: &'static str,
    detail: String,
    tail: String,
    link: Destination,
}

fn results(s: &State) -> Vec<ResultRow> {
    let ui = &s.ui;
    let query = ui.search.text.trim().to_lowercase();
    let recent = ui.search_kind == 0 && query.is_empty() && !ui.project_filter;
    let mut matches = Vec::new();
    let mut add = |kind, icon, title: &str, detail: &str, tail: String, link| {
        #[cfg(feature = "native")]
        let body = matches!(link, Destination::Passage(..));
        #[cfg(not(feature = "native"))]
        let body = false;
        if (kind == ui.search_kind || ui.search_kind == 0)
            && (!ui.project_filter || matches!(kind, 1 | 3))
            && (body
                || title.to_lowercase().contains(&query)
                || detail.to_lowercase().contains(&query)
                || tail.to_lowercase().contains(&query))
        {
            matches.push(ResultRow {
                kind,
                icon,
                title: title.to_owned(),
                detail: detail.to_owned(),
                tail,
                link,
            });
        }
    };
    if matches!(ui.search_kind, 0 | 1) {
        #[cfg(feature = "native")]
        if !query.is_empty()
            && let Some((key, body)) = s.live.search(&query)
        {
            let title = if ui.title().is_empty() {
                "当前会话"
            } else {
                ui.title()
            };
            let at = body.to_lowercase().find(&query).unwrap_or_default();
            let before = body
                .get(..at)
                .map_or(0, |s| s.chars().count())
                .saturating_sub(18);
            let excerpt = body
                .chars()
                .skip(before)
                .take(96)
                .collect::<String>()
                .replace(['\r', '\n'], " ");
            add(
                1,
                "message",
                title,
                &excerpt,
                String::new(),
                Destination::Passage(ui.current.clone(), key),
            );
        }
        for item in ui.sessions.iter().take(if recent { 5 } else { usize::MAX }) {
            add(
                1,
                "message",
                item.label(),
                &ui.project,
                sidebar::age(item.updated),
                Destination::Session(item.id.clone()),
            );
        }
    }
    if matches!(ui.search_kind, 0 | 3) {
        for path in ui.files.iter().take(if recent { 2 } else { usize::MAX }) {
            let (dir, title) = path.rsplit_once(['/', '\\']).unwrap_or((&ui.project, path));
            add(
                3,
                "review",
                title,
                dir,
                String::new(),
                Destination::File(path.clone()),
            );
        }
    }
    if !recent && !ui.project.is_empty() {
        add(
            4,
            "folder",
            &ui.project,
            "",
            format!("{} 个会话", ui.sessions.len()),
            Destination::Project,
        );
    }
    add(
        2,
        "settings",
        "打开设置",
        "",
        "Ctrl+,".into(),
        Destination::Settings(0),
    );
    add(
        2,
        "sidebar",
        "切换左侧栏",
        "",
        "Ctrl+B".into(),
        Destination::Sidebar,
    );
    if chrome::compact(s) {
        #[cfg(feature = "native")]
        if !s.welcome() {
            add(
                2,
                "search",
                "搜索当前对话",
                "",
                "Alt+/".into(),
                Destination::Reading,
            );
            if s.live.client
                && s.live.attached()
                && !crate::live::side::detail_open(s)
                && crate::live::links::has_links(s)
            {
                add(
                    2,
                    "link",
                    "查看链接",
                    "",
                    "Alt+O".into(),
                    Destination::Links,
                );
            }
        }
        add(
            2,
            "minimize",
            "最小化窗口",
            "",
            String::new(),
            Destination::Minimize,
        );
    }
    if chrome::compact_tools(s) {
        add(
            2,
            "mountain",
            "切换风景背景",
            if ui.show_scenery {
                "改用纯底"
            } else {
                "显示风景"
            },
            String::new(),
            Destination::Scenery,
        );
        if !recent {
            for (icon, label, panel) in [
                ("mountain", "探索背景", Panel::Explore),
                ("layers", "模型角色", Panel::Models),
                ("agents", "子代理设置", Panel::Agents),
            ] {
                add(2, icon, label, "", String::new(), Destination::Tool(panel));
            }
        }
    }
    if !recent {
        let (name, icon) = if ui.dark {
            ("切换到浅色主题", "sun")
        } else {
            ("切换到深色主题", "moon")
        };
        add(2, icon, name, "", String::new(), Destination::Theme);
        for (i, &title) in PAGES.iter().enumerate() {
            add(
                5,
                "settings",
                title,
                match i {
                    1 => "外观主题 · 动态背景",
                    4 => &ui.model,
                    5 => "发送快捷键",
                    _ => "",
                },
                String::new(),
                Destination::Settings(i),
            );
        }
    }
    if recent {
        matches.sort_by_key(|m| match m.kind {
            2 => 0,
            1 => 1,
            _ => 2,
        });
    }
    matches
}

fn activate(s: &mut State, link: &Destination, tx: &mut Tx) {
    if s.ui.search.is_composing() {
        return;
    }
    match link {
        #[cfg(feature = "native")]
        Destination::Passage(root, key) => {
            if *root == s.ui.current {
                close(s, tx);
                tx.scroll_center_in_instant("stream", key);
            }
        }
        Destination::File(path) => {
            if let Some(index) = s.ui.files.iter().position(|f| f == path) {
                open(s, Panel::Drawer, tx);
                tx.focus_when_shown(format!("workspace-file-{index}"), true);
                tx.scroll_into_view(format!("workspace-file-{index}"));
            }
        }
        Destination::Session(id) => {
            if s.ui.sessions.iter().any(|r| r.id == *id) {
                switch(s, Some(id), tx);
            }
        }
        Destination::Settings(page) => {
            go_page(s, *page, tx);
        }
        Destination::Tool(panel) => open(s, *panel, tx),
        Destination::Scenery => {
            s.ui.show_scenery = !s.ui.show_scenery;
            close(s, tx);
        }
        Destination::Minimize => {
            close(s, tx);
            tx.minimize();
        }
        #[cfg(feature = "native")]
        Destination::Reading => {
            close(s, tx);
            reading_search::start(s, tx);
        }
        #[cfg(feature = "native")]
        Destination::Links => {
            close(s, tx);
            crate::live::links::toggle(s, tx);
        }
        Destination::Sidebar => {
            close(s, tx);
            toggle_sidebar(s, tx);
        }
        Destination::Theme => {
            s.ui.dark = !s.ui.dark;
            close(s, tx);
        }
        Destination::Project => {
            s.ui.search = TextEdit::default();
            choose_scope(s, 1, true, tx);
        }
    }
}

fn choose_scope(s: &mut State, scope: usize, project: bool, tx: &mut Tx) {
    s.ui.search_menu = None;
    s.ui.search_kind = scope;
    s.ui.project_filter = project && matches!(scope, 0 | 1 | 3);
    s.ui.selected_search = 0;
    tx.focus("search-field", false);
}

fn key_search(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if s.ui.search.is_composing() {
        return false;
    }
    if key.key == Key::Escape && s.ui.search_menu.take().is_some() {
        tx.focus("search-field", false);
        return true;
    }
    if !matches!(key.key, Key::Up | Key::Down) || tx.focused() != Some("search-field") {
        return false;
    }
    let len = results(s).len();
    let next = if key.key == Key::Down {
        s.ui.selected_search.saturating_add(1)
    } else {
        s.ui.selected_search.saturating_sub(1)
    };
    s.ui.selected_search = next.min(len.saturating_sub(1));
    tx.scroll_into_view_in("results", format!("result-{}", s.ui.selected_search));
    true
}

fn scope_menu(s: &State, p: Palette, width: f32, top: f32, project: bool) -> El {
    let ui = &s.ui;
    let w = if project {
        224_f32.min(width - 18.)
    } else {
        168.
    };
    let mut popup = col()
        .key("scope-menu")
        .absolute(if project { width - w - 9. } else { 9. }, top - 2.)
        .w(w)
        .padding(5.)
        .max_h((ui.height - 105.).clamp(70., 414.))
        .radius(13.)
        .border(1., p.border)
        .fill(p.popover)
        .shadow(8., 24., Color::BLACK.alpha(0.22))
        .scroll(ScrollSpec::default())
        .raise();
    let options = if project {
        vec![("全部项目", "layers"), (&ui.project, "folder")]
    } else {
        SCOPES.iter().map(|&(name, icon, _)| (name, icon)).collect()
    };
    for (i, (name, icon)) in options.into_iter().enumerate() {
        let value = if project {
            i == ui.project_filter as usize
        } else {
            i == ui.search_kind
        };
        let mut item = row()
            .key(format!("scope-{i}"))
            .w_full()
            .h(34.)
            .px(10.)
            .gap(10.)
            .center_y()
            .radius(6.)
            .child(symbol(icon, 15., p.secondary))
            .child(
                label(name, 13.5, 400., if value { p.ink } else { p.secondary })
                    .truncate()
                    .shrink(),
            );
        if value {
            item = item
                .fill(p.hover)
                .child(spacer())
                .child(glyph("check", 14., p.ink));
        }
        item = {
            action(s, item, name).on_press(move |s: &mut State, tx: &mut Tx| {
                if project {
                    choose_scope(s, s.ui.search_kind, i != 0, tx);
                } else {
                    choose_scope(s, i, s.ui.project_filter, tx);
                }
            })
        };
        popup = popup.child(item);
    }
    popup
}

fn search(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let small = ui.width < 540.;
    let short = ui.height <= 420.;
    let w = (ui.width - 36.).clamp(220., 680.);
    let left = (ui.width - w) / 2.;
    let top = (ui.height * 0.5 - 265.).max(25.);
    let h = if short {
        48.
    } else if small {
        51.
    } else {
        56.
    };
    let footer_h = if short {
        0.
    } else if small {
        40.
    } else {
        42.
    };
    let scope = ui.search_kind;
    let rows = results(s);
    let mut groups = 0;
    let mut prev = None;
    for item in &rows {
        if prev != Some(item.kind) {
            groups += 1;
            prev = Some(item.kind);
        }
    }
    let content = if rows.is_empty() {
        150.
    } else {
        13. + 36. * rows.len() as f32 + 26. * groups as f32 + 6. * (groups - 1) as f32
    };
    let total = (h + content + footer_h).min((ui.height - 52.).clamp(110., 528.));
    let mut card = dialog(
        s,
        p,
        "global-search",
        [left - 1., top, w + 2., total + 2.],
        18.,
    )
    .on_key_preview(key_search);
    let button = action(
        s,
        row()
            .key("scope")
            .h(if small { 30. } else { 33. })
            .pl(if small { 11. } else { 15. })
            .pr(if small { 9. } else { 12. })
            .gap(7.)
            .radius(20.)
            .center_y()
            .fill(p.ink.alpha(0.06)),
        "搜索范围",
    )
    .child(label(
        SCOPES[scope].0,
        if small { 13. } else { 14. },
        500.,
        p.ink,
    ))
    .child(glyph("chevron-down", 12., p.secondary))
    .on_press(|s: &mut State| s.ui.search_menu = Some(false));
    let input = text_input(
        &ui.search,
        crate::skin::font(if small { 14. } else { 16. }, 400.),
    )
    .key("search-field")
    .label("搜索内容")
    .single_line()
    .grow(1.)
    .shrink()
    .min_w(0.)
    .h(40.)
    .px(2.)
    .cursor(Cursor::Text)
    .caret_color(p.violet)
    .py(10.)
    .color(p.ink)
    .placeholder(SCOPES[scope].2, p.secondary)
    .on_edit(|s: &mut State| &mut s.ui.search)
    .on_input_change(|s: &mut State, tx| {
        s.ui.selected_search = 0;
        tx.scroll_to_instant("results", 0., 0.);
    })
    .on_submit(|s: &mut State, tx| {
        let rows = results(s);
        if let Some(item) = rows.get(s.ui.selected_search) {
            activate(s, &item.link, tx);
        }
    });
    let mut bar = row()
        .h(h - 1.)
        .center_y()
        .px(if small { 8. } else { 12. })
        .gap(if small { 5. } else { 9. })
        .child(button)
        .child(input);
    if !ui.search.text.is_empty() {
        bar = bar.child(
            icon_button(s, "close", 14., "清除搜索")
                .key("clear-search")
                .size(24., 24.)
                .radius(12.)
                .on_press(|s: &mut State, tx: &mut Tx| {
                    s.ui.search = TextEdit::default();
                    s.ui.selected_search = 0;
                    tx.focus("search-field", false);
                }),
        );
    }
    if ui.project_filter {
        bar = bar.child(
            action(
                s,
                row()
                    .key("project-filter")
                    .center_y()
                    .gap(5.)
                    .px(8.)
                    .h(26.)
                    .radius(6.)
                    .fill(p.hover),
                "移除项目筛选",
            )
            .child(
                label(&ui.project, 12., 500., p.violet)
                    .max_w(w * 0.18)
                    .truncate(),
            )
            .child(glyph("close", 11., p.violet))
            .on_press(|s: &mut State, tx: &mut Tx| choose_scope(s, s.ui.search_kind, false, tx)),
        );
    }
    if matches!(scope, 0 | 1 | 3) && !ui.project.is_empty() {
        bar = bar.child(
            action(
                s,
                row().key("filter").size(30., 30.).center().radius(6.),
                "按项目筛选",
            )
            .child(symbol(
                "filter",
                18.,
                if ui.project_filter {
                    p.violet
                } else {
                    p.secondary
                },
            ))
            .on_press(|s: &mut State| s.ui.search_menu = Some(true)),
        );
    }
    card = card.child(bar).child(rule(p));
    let list_h = total - h - footer_h;
    let mut list = col()
        .key("results")
        .h(list_h)
        .w_full()
        .pt(5.)
        .px(7.)
        .pb(8.)
        .scroll(ScrollSpec::default());
    if rows.is_empty() {
        let reset = action(s, row().key("reset").px(8.).h(26.).radius(6.), "搜索全部")
            .child(label(
                if ui.project_filter {
                    "取消项目筛选"
                } else if !ui.search.text.is_empty() {
                    "清除关键词"
                } else {
                    "搜索全部"
                },
                13.,
                400.,
                p.violet,
            ))
            .on_press(|s: &mut State, tx: &mut Tx| {
                if s.ui.project_filter {
                    choose_scope(s, s.ui.search_kind, false, tx);
                } else if !s.ui.search.text.is_empty() {
                    s.ui.search = TextEdit::default();
                    tx.focus("search-field", false);
                } else {
                    choose_scope(s, 0, false, tx);
                }
            });
        list = list.child(
            col()
                .h(134.)
                .center()
                .gap(5.)
                .child(glyph("search", 23., p.secondary))
                .child(label("没有匹配的结果", 14., 500., p.ink).mt(7.))
                .child(reset),
        );
    }
    prev = None;
    let selected = ui.selected_search.min(rows.len().saturating_sub(1));
    for (i, r) in rows.iter().enumerate() {
        let kind = r.kind;
        if prev != Some(kind) {
            let name = match (ui.search.text.is_empty(), kind) {
                (true, 2) => "快捷操作",
                (true, 1) => "最近会话",
                (true, 3) => "最近文件",
                _ => SCOPES[kind].0,
            };
            let head = row()
                .key(format!("group-{kind}"))
                .h(26.)
                .center_y()
                .gap(3.)
                .px(11.)
                .mt(if i == 0 { 0. } else { 6. })
                .child(label(name, 12., 500., p.secondary));
            list = list.child(if scope == 0 {
                action(s, head, name)
                    .child(glyph("chevron-right", 10., p.muted))
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        choose_scope(s, kind, s.ui.project_filter, tx)
                    })
            } else {
                head
            });
            prev = Some(kind);
        }
        let link = r.link.clone();
        let mut result = action(
            s,
            row()
                .key(format!("result-{i}"))
                .center_y()
                .h(36.)
                .px(if small { 8. } else { 11. })
                .gap(10.)
                .radius(9.),
            &r.title,
        )
        .preserve_focus_on_press(true)
        .child(symbol(
            r.icon,
            16.,
            if selected == i { p.ink } else { p.secondary },
        ))
        .child(
            label(&r.title, if small { 13.5 } else { 14. }, 400., p.ink)
                .min_w(0.)
                .shrink()
                .truncate(),
        )
        .on_hover(move |s: &mut State| s.ui.selected_search = i)
        .on_press(move |s: &mut State, tx: &mut Tx| activate(s, &link, tx));
        if selected == i {
            result = result.fill(p.pink.alpha(0.135));
        }
        if !r.detail.is_empty() {
            if kind == 1 && !small {
                result = result.child(glyph("folder", 12., p.secondary));
            }
            result = result.child(
                label(&r.detail, 13., 400., p.secondary)
                    .max_w(w * 0.32)
                    .truncate(),
            );
        }
        result = result.child(spacer());
        if !r.tail.is_empty() {
            result = result.child(if kind == 2 {
                cap(p, &r.tail)
            } else {
                label(&r.tail, 12.5, 400., p.muted)
            });
        }
        list = list.child(result);
    }
    card = card.child(list);
    if !short {
        let mut foot = row()
            .h(footer_h - 1.)
            .px(if small { 14. } else { 18. })
            .center_y()
            .gap(4.)
            .child(cap(p, "↑"))
            .child(cap(p, "↓"))
            .child(label("选择", 12., 400., p.secondary))
            .child(
                action(
                    s,
                    row()
                        .key("search-close")
                        .gap(4.)
                        .center_y()
                        .ml(14.)
                        .h(28.)
                        .radius(5.),
                    "关闭搜索",
                )
                .child(cap(p, "Esc"))
                .child(label("关闭", 12., 400., p.secondary))
                .on_press(close),
            )
            .child(spacer());
        if let Some(item) = rows.get(selected) {
            let name = match item.kind {
                1 => "打开会话",
                2 => "执行",
                3 => "查看文件",
                4 => "查看会话",
                _ => "打开设置",
            };
            let link = item.link.clone();
            foot = foot.child(
                action(
                    s,
                    row()
                        .key("confirm-result")
                        .h(28.)
                        .center_y()
                        .gap(7.)
                        .radius(5.),
                    name,
                )
                .child(label(name, 12., 400., p.secondary))
                .child(cap(p, "↵"))
                .on_press(move |s: &mut State, tx: &mut Tx| activate(s, &link, tx)),
            );
        }
        card = card.child(rule(p)).child(foot);
    }
    if let Some(project) = ui.search_menu {
        card = card
            .child(
                el().absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .key("scope-shield")
                    .cursor(Cursor::Default)
                    .on_press(|s: &mut State, tx: &mut Tx| {
                        s.ui.search_menu = None;
                        tx.focus("search-field", false);
                    }),
            )
            .child(scope_menu(s, p, w, h, project));
    }
    card
}

fn cap(p: Palette, title: &str) -> El {
    row()
        .px(5.)
        .min_w(19.)
        .h(19.)
        .radius(5.)
        .center()
        .fill(p.pink.alpha(0.14))
        .child(label(title, 11.5, 450., p.secondary))
}

fn dialog(s: &State, p: Palette, key: &str, [x, y, w, h]: [f32; 4], radius: f32) -> El {
    col()
        .key(key)
        .absolute(x, y)
        .size(w, h)
        .radius(radius)
        .border(1., p.cyan.alpha(0.19))
        .fill(p.popover.alpha(0.96))
        .backdrop_blur(20.)
        .shadow(10., 30., Color::BLACK.alpha(0.26))
        .modal_tx(true, close)
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        })
}

fn dismiss(s: &State, key: &str) -> El {
    icon_button(s, "close", 16., "关闭")
        .key(key)
        .radius(16.)
        .size(32., 32.)
        .on_press(close)
}

fn preferences(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let small = ui.width < 720.;
    let (w, h) = if small {
        (ui.width - 20., (ui.height - 20.).min(780.))
    } else {
        (
            (ui.width - if ui.width < 960. { 36. } else { 64. }).min(1080.),
            if ui.height <= 740. {
                ui.height - 36.
            } else {
                (ui.height - 64.).min(684.)
            },
        )
    };
    let page = ui.settings_page;
    let mut card = dialog(
        s,
        p,
        "settings-panel",
        [(ui.width - w) * 0.5, (ui.height - h) * 0.5, w, h],
        if small { 18. } else { 24. },
    )
    .fill(p.popover)
    .clip_rounded(if small { 18. } else { 24. })
    .padding(1.)
    .on_key_preview(|s: &mut State, key, tx| {
        #[cfg(feature = "native")]
        if key.key == Key::Escape && !s.ui.search.is_composing() && setup::escape(s, tx) {
            return true;
        }
        if !s.ui.search.is_composing()
            && key.mods.ctrl
            && matches!(&key.key,Key::Text(t) if t.eq_ignore_ascii_case("f"))
        {
            tx.focus("settings-search", false);
            tx.select_all_text("settings-search");
            return true;
        }
        false
    });
    let rail_w = if small {
        w - 2.
    } else {
        (w * 0.2).clamp(184., 216.)
    };
    let mut rail = col()
        .w(rail_w)
        .pt(if small { 12. } else { 16. })
        .fill(p.chrome)
        .child(
            row()
                .mx(12.)
                .mr(if small { 52. } else { 12. })
                .h(if small { 34. } else { 36. })
                .px(11.)
                .center_y()
                .gap(7.)
                .radius(24.)
                .border(1., p.line)
                .fill(p.hover)
                .child(glyph("search", 15., p.secondary))
                .child(field(s, p, "settings-search", "搜索设置").on_input_change(
                    |#[cfg_attr(not(feature = "native"), allow(unused_variables))] s: &mut State, _| {
                        #[cfg(feature = "native")]
                        if !s.ui.search.text.is_empty() {
                            setup::leave(s);
                        }
                    },
                )),
        );
    let mut links = if small {
        row()
            .key("setting-tabs")
            .scroll_x()
            .scroll_x_wheel(true)
            .gap(2.)
            .pt(7.)
            .pb(8.)
            .px(12.)
    } else {
        col()
            .grow(1.)
            .shrink()
            .min_h(0.)
            .pt(13.)
            .px(10.)
            .scroll(ScrollSpec::default())
            .child(label("设置", 13., 400., p.secondary).h(25.).pl(10.))
    };
    let query = ui.search.text.trim().to_lowercase();
    for (i, title) in PAGES.iter().enumerate() {
        if !query.is_empty() && !matches_setting(i, &query) {
            continue;
        }
        let selected = page == i;
        let item = row()
            .key(format!("page-{i}"))
            .h(if small { 31. } else { 36. })
            .px(if small { 13. } else { 11. })
            .mt(if i > 0 && !small { 2. } else { 0. })
            .radius(10.)
            .center_y()
            .child(label(
                *title,
                14.,
                if selected { 500. } else { 400. },
                p.ink,
            ));
        links = links.child(
            action(
                s,
                if selected {
                    item.fill(p.pink.alpha(0.14))
                } else {
                    item
                },
                *title,
            )
            .on_press(move |s: &mut State, tx: &mut Tx| go_page(s, i, tx)),
        );
    }
    rail = rail.child(links);
    if !small && ui.height > 380. {
        rail = rail.child(rule(p)).child(
            row()
                .h(58.)
                .px(20.)
                .gap(9.)
                .center_y()
                .child(label("π", 19., 500., p.violet))
                .child(label("omp-bot", 14., 500., p.secondary)),
        );
    }
    let main_w = (w - 2. - if small { 0. } else { rail_w }).max(0.);
    let margin = if page == 3 {
        if small { 12. } else { 24. }
    } else if small {
        18.
    } else if page == 6 {
        28.
    } else if ui.width < 960. {
        44.
    } else {
        (ui.width * 0.052).clamp(36., 64.)
    };
    let width = (main_w - 2. * margin).clamp(0., 688.);
    let pad = if page == 3 {
        if small { 13. } else { 20. }
    } else if small {
        18.
    } else if ui.height <= 740. || page == 6 {
        23.
    } else {
        34.
    };
    let mut body = col()
        .key(format!("settings-page-{page}"))
        .w(width)
        .pt(pad)
        .pb(40.);
    #[cfg(feature = "native")]
    let provider = s
        .live
        .setup
        .as_ref()
        .filter(|_| page == 3 && query.is_empty())
        .map(|setup| setup.view(s, p, small));
    #[cfg(not(feature = "native"))]
    let provider: Option<El> = None;
    if let Some(content) = provider {
        body = body.child(content);
    } else if query.is_empty() {
        body = body
            .child(label(PAGES[page], if small { 19. } else { 22. }, 600., p.ink).h(31.))
            .child(label(SUMMARY[page], 14., 400., p.secondary).mt(7.).wrap());
        body = body.child(section(s, p, page, width).key(format!("section-{page}")));
    } else {
        let mut any = false;
        for (i, &title) in PAGES.iter().enumerate() {
            if matches_setting(i, &query) {
                any = true;
                body = body.child(
                    action(s, row().h(42.).center_y().px(10.).radius(9.), title)
                        .child(label(title, 14., 500., p.ink))
                        .child(spacer())
                        .child(glyph("chevron-right", 14., p.muted))
                        .on_press(move |s: &mut State, tx: &mut Tx| go_page(s, i, tx)),
                );
            }
        }
        if !any {
            body = body.child(label("没有匹配的设置", 14., 400., p.muted));
        }
    }
    let main = col()
        .key("settings-scroll")
        .w(main_w)
        .grow(1.)
        .min_h(0.)
        .shrink()
        .items_center()
        .scroll(ScrollSpec::default())
        .child(body);
    let content = if small { col() } else { row() }
        .w_full()
        .h_full()
        .child(rail)
        .child(main);
    card = card
        .child(content)
        .child(dismiss(s, "settings-close").absolute(w - 50., 17.));
    card
}

const SUMMARY: [&str; 9] = [
    "调整工作台外观、动态背景和消息发送方式。",
    "选择工作台配色，预览四种地景的昼夜变化。",
    "电脑操作权限与接管。",
    "登录供应商、退出账号或配置自定义供应商。",
    "查找模型、刷新目录或管理扩展插件。",
    "设置消息发送键，查看常用的键盘操作。",
    "查看近期 Token 消耗、每日热力图与供应商配额。",
    "模型角色",
    "子代理",
];
fn matches_setting(i: usize, q: &str) -> bool {
    PAGES[i].contains(q)
        || SUMMARY[i].to_lowercase().contains(q)
        || matches!(i, 0 | 1)
            && ["深色", "浅色", "外观主题", "背景", "潮汐大道"]
                .iter()
                .any(|v| v.contains(q))
}
fn go_page(s: &mut State, i: usize, tx: &mut Tx) {
    #[cfg(feature = "native")]
    if s.ui.settings_page == 3 && i != 3 {
        setup::leave(s);
    }
    match i {
        7 => open(s, Panel::Models, tx),
        8 => open(s, Panel::Agents, tx),
        _ => {
            s.ui.search = TextEdit::default();
            s.ui.panel = Some(Panel::Settings);
            s.ui.settings_page = i;
            tx.scroll_to_instant("settings-scroll", 0., 0.);
        }
    }
}

fn section(s: &State, p: Palette, page: usize, w: f32) -> El {
    let ui = &s.ui;
    let caption = |name: &str| label(name, 14., 500., p.ink).mt(30.).h(35.);
    let mut body = col().w_full();
    match page {
        0 | 1 => {
            let columns = if w < 390. { 1 } else { 2 };
            let width = if columns == 2 { (w - 14.) / 2. } else { w };
            let mut themes = row().w_full().flex_wrap().gap(14.);
            for dark in [false, true] {
                themes = themes.child(theme_card(s, p, width, dark));
            }
            let mut scenes = row().w_full().flex_wrap().gap(14.);
            for i in 0..4 {
                scenes = scenes.child(scene_card(s, p, width, i));
            }
            body = body
                .child(caption("外观主题"))
                .child(themes)
                .child(caption("动态背景"))
                .child(scenes);
            if page == 0 {
                body = body
                    .child(caption("输入框"))
                    .child(info(p, "发送快捷键", "Enter"))
                    .child(info(p, "插入换行", "Shift+Enter"))
                    .child(
                        action(s, row().h(36.).center_y().radius(8.).px(10.), "查看快捷键")
                            .child(label("查看快捷键", 14., 400., p.violet))
                            .on_press(|s: &mut State, tx: &mut Tx| go_page(s, 5, tx)),
                    );
            }
        }
        2 => {
            body = body
                .child(caption("操作权限"))
                .child(info(p, "电脑操作", "当前仅支持文本对话"))
        }
        3 => {
            body = body
                .child(caption("供应商"))
                .child(info(p, "当前供应商", "localtest · 本机兼容服务"))
                .child(info(p, "连接配置", "由启动环境提供，仅查看连接信息"))
        }
        4 => {
            body = body.child(caption("模型"));
            if ui.available_models.is_empty() {
                body = body.child(info(
                    p,
                    "当前模型",
                    if ui.model.is_empty() {
                        "未连接"
                    } else {
                        &ui.model
                    },
                ));
            }
            for model in &ui.available_models {
                body = body.child(info(
                    p,
                    model,
                    if *model == ui.model {
                        "当前模型"
                    } else {
                        ""
                    },
                ));
            }
            if !ui.context_label.is_empty() {
                body = body.child(info(p, "上下文", &ui.context_label));
            }
            if !ui.context_limit.is_empty() {
                body = body.child(info(p, "上下文窗口", &ui.context_limit));
            }
        }
        5 => {
            for (title, key) in [
                ("发送消息", "Enter"),
                ("插入换行", "Shift+Enter"),
                ("全局搜索", "Ctrl+K"),
                ("切换左侧栏", "Ctrl+B"),
                ("打开设置", "Ctrl+,"),
                ("在设置中搜索", "Ctrl+F"),
                ("关闭弹窗", "Esc"),
            ] {
                body = body.child(info(p, title, key));
            }
        }
        6 => {
            let mut ranges = row().gap(2.).mt(14.).flex_wrap();
            for title in [
                "今日",
                "近 7 天",
                "近 30 天",
                "近 90 天",
                "全部",
                "年度回顾",
                "刷新",
            ] {
                let chip = row().h(32.).center().px(11.).radius(8.).child(label(
                    title,
                    12.,
                    500.,
                    if title == "今日" { p.ink } else { p.muted },
                ));
                ranges = ranges.child(if title == "今日" {
                    chip.fill(p.hover)
                } else {
                    disabled(chip, "当前只接收宿主推送的今日用量")
                });
            }
            body = body.child(ranges).child(rule(p).mt(14.)).child(
                col()
                    .w_full()
                    .pt(68.)
                    .items_center()
                    .gap(10.)
                    .child(symbol("chart", 31., p.secondary))
                    .child(label(
                        ui.usage
                            .map_or_else(|| "暂无今日用量".into(), |v| format!("今日 {v} Token")),
                        14.,
                        500.,
                        p.ink,
                    ))
                    .child(label("当前仅显示本机宿主提供的用量", 12., 400., p.muted)),
            );
        }
        _ => {}
    }
    body
}

fn info(p: Palette, title: &str, detail: &str) -> El {
    col()
        .w_full()
        .child(
            row()
                .min_h(46.)
                .center_y()
                .gap(12.)
                .px(8.)
                .child(label(title, 14., 400., p.ink).shrink().truncate())
                .child(spacer())
                .child(label(detail, 13., 400., p.secondary).shrink().wrap()),
        )
        .child(rule(p))
}

fn mark(s: &State, p: Palette, on: bool) -> El {
    let accent = Color::srgb(if s.ui.dark { 0x80b4ff } else { 0x2c73c9 });
    let disk = row().center().size(17., 17.).radius(9.);
    if on {
        disk.fill(accent).child(glyph("check", 12., p.stock))
    } else {
        disk.border(1., p.rule)
    }
}

fn tile(s: &State, p: Palette, w: f32, on: bool) -> El {
    let accent = Color::srgb(if s.ui.dark { 0x80b4ff } else { 0x2c73c9 });
    let e = col().w(w).radius(16.).clip_rounded(16.);
    if on {
        e.border(1.3, accent).fill(accent.alpha(0.09))
    } else {
        e.border(1., p.border)
    }
}

fn theme_card(s: &State, p: Palette, w: f32, dark: bool) -> El {
    let name = if dark { "深色" } else { "浅色" };
    let icon = if dark { "moon" } else { "sun" };
    let selected = s.ui.dark == dark;
    let ink = if dark { Color::WHITE } else { Color::BLACK };
    let bg = Color::srgb(if dark { 0x0d0e12 } else { 0xffffff });
    let rail = Color::srgb(if dark { 0x131417 } else { 0xf7f8fa });
    let line = |w| el().w(w).h(4.).radius(2.).fill(ink.alpha(0.16));
    let mini = row()
        .w_full()
        .h((w - 26.) * 0.359)
        .radius(8.)
        .clip_rounded(8.)
        .border(1., ink.alpha(0.08))
        .fill(bg)
        .child(
            col()
                .w_frac(0.23)
                .h_full()
                .pt(7.)
                .px(9.)
                .gap(7.)
                .fill(rail)
                .child(label("π", 13., 500., p.violet))
                .child(line(42.))
                .child(line(32.))
                .child(line(38.)),
        )
        .child(
            col()
                .grow(1.)
                .h_full()
                .px(20.)
                .pt(14.)
                .gap(6.)
                .child(
                    row()
                        .justify_end()
                        .child(el().size(70., 14.).radius(8.).fill(ink.alpha(0.08))),
                )
                .child(line(132.))
                .child(line(90.))
                .child(spacer())
                .child(
                    row()
                        .h(20.)
                        .w_full()
                        .mb(10.)
                        .pr(4.)
                        .justify_end()
                        .center_y()
                        .radius(9.)
                        .border(1., ink.alpha(0.11))
                        .fill(rail)
                        .child(
                            row()
                                .size(12., 12.)
                                .center()
                                .radius(6.)
                                .fill(p.violet)
                                .child(glyph("arrow-up", 9., Color::WHITE)),
                        ),
                ),
        )
        .child(el().absolute(0., 0.).w_full().h(2.).linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [(0., p.pink), (0.5, p.violet), (1., p.cyan)],
        ));
    action(
        s,
        tile(s, p, w, selected)
            .key(format!("theme-{icon}"))
            .px(12.)
            .pt(12.),
        name,
    )
    .child(mini)
    .child(
        row()
            .h(44.)
            .center_y()
            .px(4.)
            .gap(8.)
            .child(glyph(icon, 16., p.ink))
            .child(label(name, 14., 500., p.ink))
            .child(spacer())
            .child(mark(s, p, selected)),
    )
    .on_press(move |s: &mut State| s.ui.dark = dark)
}

fn preview(i: usize, dark: bool) -> rune::Pixels {
    use std::sync::{Arc, OnceLock};
    static THUMBS: [OnceLock<rune::Pixels>; 8] = [const { OnceLock::new() }; 8];
    macro_rules! pair {
        ($id:literal) => {
            if dark {
                &include_bytes!(concat!("../scenery/previews/", $id, "-dark.webp"))[..]
            } else {
                &include_bytes!(concat!("../scenery/previews/", $id, "-light.webp"))[..]
            }
        };
    }
    THUMBS[i * 2 + dark as usize]
        .get_or_init(|| {
            let bytes = match i {
                0 => pair!("vice"),
                1 => pair!("kingdom"),
                2 => pair!("hyrule"),
                _ => pair!("gameboy"),
            };
            // 首帧必须可画，临时缓存销毁后没有其他重绘通知。
            let source = rune::ImageCache::new(Arc::new(|| {})).load(bytes);
            source.wait().expect("设置页背景预览解码");
            source.pixels().clone()
        })
        .clone()
}

fn scene_card(s: &State, p: Palette, w: f32, i: usize) -> El {
    let (name, badge, description) = [
        (
            "潮汐大道",
            "海滨插画",
            "会话望向海湾，探索时沿岸跟车，等桥升起让船通过。",
        ),
        (
            "风车邮路",
            "像素田园",
            "轻点栈道齿轮，让小信使跳上梯田，送达邮章点亮风车。",
        ),
        (
            "云脊旷野",
            "山野绘景",
            "掠过草坡惊起鸟群，轻点营火，让远方的石塔亮起信标。",
        ),
        (
            "掌机星海",
            "四色液晶",
            "扫描矿带，派飞船采集，沿着轨道追踪回传的信号。",
        ),
    ][i];
    let thumb = el()
        .w_full()
        .h((w - 2.) * 9. / 16.)
        .pixels(&preview(i, s.ui.dark))
        .child(
            label(badge, 11., 500., Color::WHITE)
                .absolute(w - 71., 8.)
                .px(8.)
                .py(3.)
                .radius(12.)
                .fill(Color::BLACK.alpha(0.65))
                .border(1., Color::WHITE.alpha(0.18)),
        );
    let card = tile(s, p, w, i == 0).child(thumb).child(
        col()
            .w_full()
            .px(13.)
            .py(11.)
            .gap(5.)
            .child(
                row()
                    .center_y()
                    .child(label(name, 13.5, 500., p.ink))
                    .child(spacer())
                    .child(mark(s, p, i == 0)),
            )
            .child(label(description, 12., 400., p.secondary).wrap()),
    );
    if i == 0 {
        action(s, card.key("explore-scenery"), "探索潮汐大道")
            .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Explore, tx))
    } else {
        disabled(card, "本版仅开放潮汐大道")
    }
}

fn field(s: &State, p: Palette, key: &str, hint: &str) -> El {
    text_input(&s.ui.search, crate::skin::font(13., 400.))
        .key(key)
        .label(hint)
        .single_line()
        .min_w(0.)
        .grow(1.)
        .shrink()
        .cursor(Cursor::Text)
        .placeholder(hint, p.muted)
        .caret_color(p.violet)
        .color(p.ink)
        .on_edit(|s: &mut State| &mut s.ui.search)
}

/// 工作区列表来自宿主。只把本次点击的相对路径交给输入器，Rune 不读取磁盘。
fn drawer(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let w = ui.stage().min(980.);
    let h = (ui.height - 74.).max(0.);
    let head = row()
        .w_full()
        .h(40.)
        .center_y()
        .px(8.)
        .fill(p.stock)
        .child(
            row()
                .h(28.)
                .px(8.)
                .radius(6.)
                .center_y()
                .gap(6.)
                .border(1., p.rule)
                .fill(p.picked)
                .child(glyph("folder", 13., p.ink))
                .child(label("文件", 12., 500., p.ink))
                .child(dismiss(s, "close-file").size(14., 14.).on_press(close)),
        )
        .child(spacer())
        .child(disabled(
            glyph("plus", 15., p.muted).mr(12.),
            "当前只开放文件附件",
        ))
        .child(el().size(1., 28.).fill(p.line))
        .child(dismiss(s, "drawer-close"));
    let nav_w = if w < 510. { w } else { 220. };
    let mut tree = col()
        .key("workspace-tree")
        .w(nav_w)
        .min_h(0.)
        .h_full()
        .scroll(ScrollSpec::default())
        .child(
            label(ui.project.to_uppercase(), 11.5, 600., p.secondary)
                .px(8.)
                .h(32.)
                .pt(7.)
                .truncate(),
        )
        .child(rule(p));
    let mut paths = ui.files.iter().enumerate().collect::<Vec<_>>();
    paths.sort_by_key(|(_, path)| path.to_lowercase());
    let mut branch = String::new();
    for (i, file) in paths {
        let (dir, title) = file.rsplit_once(['/', '\\']).unwrap_or(("", file));
        if branch != dir {
            if !dir.is_empty() {
                tree = tree.child(
                    row()
                        .key(format!("branch-{dir}"))
                        .h(28.)
                        .gap(6.)
                        .center_y()
                        .px(8.)
                        .child(glyph("folder", 13., p.muted))
                        .child(label(dir, 12., 500., p.secondary).truncate().shrink()),
                );
            }
            dir.clone_into(&mut branch);
        }
        let path = file.clone();
        let item = row()
            .key(format!("workspace-file-{i}"))
            .h(30.)
            .center_y()
            .pl(if dir.is_empty() { 8. } else { 20. })
            .pr(8.)
            .gap(6.)
            .child(glyph("file-text", 14., p.muted))
            .child(label(title, 12.5, 400., p.ink).grow(1.).shrink().truncate());
        tree = tree.child(if dock::can_attach(s, file) {
            action(s, item, format!("添加到输入 · {path}"))
                .child(glyph("plus", 13., p.secondary))
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    if dock::attach(s, &path, tx) {
                        close(s, tx);
                    }
                })
        } else if ui.attachments.contains(file) {
            disabled(item.child(glyph("check", 13., p.cyan)), "已添加到输入")
        } else {
            disabled(item, "等待当前操作完成，且编辑器可输入时才可添加附件")
        });
    }
    if ui.files.is_empty() {
        tree = tree.child(label("暂无可添加的文件", 12., 400., p.muted).padding(12.));
    }
    let mut content = row().grow(1.).min_h(0.).child(tree);
    if w > nav_w {
        content = content.child(el().w(1.).h_full().fill(p.line)).child(
            col()
                .grow(1.)
                .h_full()
                .min_w(0.)
                .child(
                    row()
                        .h(33.)
                        .px(14.)
                        .gap(12.)
                        .center_y()
                        .fill(p.chrome)
                        .child(glyph("sidebar", 14., p.secondary))
                        .child(label("从左侧文件树选择附件", 12., 400., p.muted)),
                )
                .child(
                    col()
                        .grow(1.)
                        .w_full()
                        .center()
                        .gap(9.)
                        .child(glyph("file-text", 24., p.faint))
                        .child(label("选择文件以添加到输入", 13., 600., p.ink))
                        .child(label("仅添加所选文件，发送前可以移除", 12., 400., p.muted)),
                ),
        );
    }
    col()
        .key("drawer-files")
        .absolute(ui.width - w, 44.)
        .size(w, h)
        .fill(if ui.dark {
            Color::srgb(0x0e0818)
        } else {
            p.popover
        })
        .hit()
        .child(head)
        .child(rule(p))
        .child(content)
}

fn project(s: &State, p: Palette) -> El {
    let w = (s.ui.width - 36.).clamp(220., 420.);
    dialog(
        s,
        p,
        "workspace-panel",
        [(s.ui.width - w) * 0.5, (s.ui.height - 188.) * 0.5, w, 188.],
        18.,
    )
    .padding(16.)
    .gap(12.)
    .child(
        row()
            .center_y()
            .gap(8.)
            .child(glyph("folder", 16., p.ink))
            .child(label("添加工作区", 16., 500., p.ink))
            .child(spacer())
            .child(dismiss(s, "close-workspace")),
    )
    .child(info(
        p,
        "当前工作区",
        if s.ui.project.is_empty() {
            "未连接"
        } else {
            &s.ui.project
        },
    ))
    .child(
        label(
            "当前版本仅使用启动时指定的独立工作区，无法添加其他目录。",
            13.,
            400.,
            p.secondary,
        )
        .wrap(),
    )
}

fn roles(s: &State, p: Palette, agents: bool) -> El {
    let ui = &s.ui;
    let small = ui.width < 700.;
    let (w, h) = if small {
        (ui.width - 20., ui.height - 20.)
    } else {
        ((ui.width * 0.94).min(1096.), (ui.height * 0.92).min(748.))
    };
    let rail_width = if small { w } else { 248. };
    let mut tabs = row().h(40.).center_y().gap(6.).child(
        action(
            s,
            row()
                .key("settings-back")
                .size(28., 32.)
                .radius(6.)
                .center(),
            "返回设置",
        )
        .child(glyph("chevron-right", 15., p.secondary).rotate(std::f32::consts::PI))
        .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Settings, tx)),
    );
    for (i, title) in [(false, "模型角色"), (true, "子代理")] {
        let selected = i == agents;
        let target = if i { Panel::Agents } else { Panel::Models };
        let item = row()
            .key(format!("roles-{i}"))
            .h(36.)
            .grow(1.)
            .center()
            .radius(8.);
        tabs = tabs.child(
            action(
                s,
                if selected {
                    item.fill(p.popover).border(1., p.border)
                } else {
                    item.fill(p.control)
                },
                title,
            )
            .child(label(
                title,
                13.5,
                if selected { 500. } else { 400. },
                if selected { p.ink } else { p.secondary },
            ))
            .on_press(move |s: &mut State, tx: &mut Tx| {
                if s.ui.panel != Some(target) {
                    open(s, target, tx);
                }
                tx.focus("catalog-search", false);
            }),
        );
    }
    let hint = if agents {
        "搜索子代理"
    } else {
        "搜索模型或供应商"
    };
    let mut rail = col()
        .w(rail_width)
        .pt(20.)
        .px(16.)
        .gap(12.)
        .fill(p.chrome)
        .child(tabs.mr(if small { 34. } else { 0. }))
        .child(disabled(
            row()
                .h(37.)
                .px(11.)
                .center_y()
                .gap(8.)
                .radius(8.)
                .border(1., p.border)
                .child(symbol("eye", 15., p.secondary))
                .child(label("审阅顾问", 13., 500., p.secondary))
                .child(spacer())
                .child(glyph("chevron-right", 13., p.secondary)),
            "当前会话未启用审阅顾问",
        ))
        .child(
            row()
                .h(36.)
                .px(9.)
                .center_y()
                .gap(8.)
                .radius(8.)
                .border(1., p.violet)
                .child(glyph("search", 14., p.secondary))
                .child(field(s, p, "catalog-search", hint)),
        );
    let query = ui.search.text.trim().to_lowercase();
    if !agents {
        let mut list = col()
            .key("available-models")
            .min_h(0.)
            .scroll(ScrollSpec::default());
        for name in ui
            .available_models
            .iter()
            .filter(|m| m.to_lowercase().contains(&query))
        {
            list = list.child(
                label(name, 13., 400., p.secondary)
                    .key(format!("role-model-{name}"))
                    .h(32.)
                    .truncate(),
            );
        }
        rail = rail.child(if small {
            list.max_h(64.)
        } else {
            list.grow(1.)
        });
    } else if !small {
        rail = rail.child(spacer());
    }
    rail = rail
        .child(rule(p))
        .child(label(&ui.project, 12., 400., p.muted).h(32.).truncate());
    let mut detail = col()
        .key("role-details")
        .grow(1.)
        .min_w(0.)
        .min_h(0.)
        .padding(if small { 16. } else { 36. })
        .gap(12.)
        .scroll(ScrollSpec::default());
    if agents {
        #[cfg(feature = "native")]
        let entries = s.live.agents.listed().collect::<Vec<_>>();
        #[cfg(not(feature = "native"))]
        let entries: Vec<(&str, &str)> = Vec::new();
        if entries.is_empty() {
            detail = detail.child(label("当前会话未启用子代理。", 13., 400., p.muted).wrap());
        } else {
            let mut count = 0;
            for (id, status) in entries {
                if id.to_lowercase().contains(&query) {
                    detail = detail.child(info(p, id, status).key(format!("agent-{count}")));
                    count += 1;
                }
            }
            if count == 0 {
                detail = detail.child(label("没有匹配的子代理", 13., 400., p.muted));
            }
        }
    } else {
        detail = detail
            .child(label("当前会话使用本机模型，未启用角色配置。", 13., 400., p.muted).wrap());
    }
    if !agents && !ui.model.is_empty() {
        detail = detail.child(info(p, "当前模型", &ui.model));
    }
    let content = if small { col() } else { row() }
        .grow(1.)
        .min_h(0.)
        .child(rail)
        .child(detail);
    dialog(
        s,
        p,
        "roles",
        [(ui.width - w) / 2., (ui.height - h) / 2., w, h],
        19.,
    )
    .clip_rounded(19.)
    .child(content)
    .child(rule(p))
    .child(
        label(
            "角色设置只读，配置来自当前 OMP 宿主。",
            12.,
            400.,
            p.secondary,
        )
        .px(16.)
        .py(12.)
        .fill(p.chrome),
    )
    .child(dismiss(s, "roles-close").absolute(w - 46., 14.))
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Mods, Runtime};

    #[test]
    fn previews_are_ready_on_first_paint_in_both_themes() {
        for dark in [false, true] {
            for i in 0..4 {
                let (w, h) = preview(i, dark).size();
                assert!(w > 1 && h > 1, "scene {i}, dark={dark}, got {w}×{h}");
            }
        }
    }

    fn fixture() -> Runtime<State> {
        let mut state = State::default();
        state.ui.reduced = true;
        state.ui.panel = Some(Panel::Search);
        state.ui.current = "root".into();
        state.ui.project = "workspace".into();
        state.ui.sessions = vec![SessionItem {
            id: "root".into(),
            title: "第一项".into(),
            updated: 0,
            path: None,
        }];
        let mut rt = Runtime::new(
            state,
            |s, cx| {
                let p = palette(s.ui.dark);
                let base = el().w_full().h_full().child(
                    el().absolute(1., 1.)
                        .size(50., 50.)
                        .key("under")
                        .on_press(|s: &mut State| s.ui.dark = false),
                );
                match s.ui.panel {
                    None => base,
                    Some(Panel::Explore) => base.child(explore(s, p, cx.is_maximized())),
                    Some(panel) => base.child(view(s, p, panel)),
                }
            },
            (960., 760.),
            Env {
                system_dark: true,
                scale: 1.,
            },
        );
        rt.frame(0.);
        rt.update(|_, tx| tx.focus("search-field", false));
        rt.frame(0.);
        rt
    }

    fn key(rt: &mut Runtime<State>, key: Key) {
        rt.key(KeyEvent {
            key,
            mods: Mods::NONE,
        });
        rt.frame(1. / 60.);
    }
    fn press(rt: &mut Runtime<State>, key: &str) {
        let (x, y) = rt.find(key).expect("控件存在");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(1. / 60.);
    }

    #[test]
    fn search_is_keyboard_navigable_and_does_not_dispatch_a_message() {
        let mut rt = fixture();
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 1);
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 2);
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 2);
        key(&mut rt, Key::Up);
        assert_eq!(rt.state.ui.selected_search, 1);
        rt.paste("第一项");
        rt.frame(1. / 60.);
        assert_eq!(rt.state.ui.selected_search, 0);
        assert_eq!(results(&rt.state).len(), 1);
        key(&mut rt, Key::Enter);
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.intent.is_none());
        assert!(rt.state.draft.text.is_empty());
    }

    #[test]
    fn search_scope_and_backdrop_consume_clicks_before_the_workbench() {
        let mut rt = fixture();
        press(&mut rt, "scope");
        assert_eq!(rt.state.ui.search_menu, Some(false));
        press(&mut rt, "scope-1");
        assert_eq!(rt.state.ui.search_kind, 1);
        assert_eq!(rt.state.ui.search_menu, None);
        assert_eq!(results(&rt.state).len(), 1);
        rt.pointer_down(14., 14.);
        rt.pointer_up(14., 14.);
        rt.frame(1. / 60.);
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.ui.dark);
    }

    #[test]
    fn settings_and_read_only_panels_mount_without_crossing_the_host_boundary() {
        let mut rt = fixture();
        press(&mut rt, "result-0");
        assert!(rt.state.ui.panel == Some(Panel::Settings));
        press(&mut rt, "theme-sun");
        assert!(!rt.state.ui.dark);
        press(&mut rt, "page-7");
        assert!(rt.state.ui.panel == Some(Panel::Models));
        press(&mut rt, "roles-true");
        assert!(rt.state.ui.panel == Some(Panel::Agents));
        for panel in [Panel::Usage, Panel::Project, Panel::Drawer, Panel::Explore] {
            rt.update(|s, tx| open(s, panel, tx));
            rt.frame(1. / 60.);
        }
        press(&mut rt, "explore-return");
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.intent.is_none());
    }
}
