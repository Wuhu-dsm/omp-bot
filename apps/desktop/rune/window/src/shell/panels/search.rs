use super::settings::{cap, dialog, go_page};
use super::*;

#[derive(Clone)]
pub(super) enum Destination {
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
pub(super) struct ResultRow {
    kind: usize,
    title: String,
    icon: &'static str,
    detail: String,
    tail: String,
    link: Destination,
}

pub(super) fn results(s: &State) -> Vec<ResultRow> {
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
            if s.live.is_client()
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

pub(super) fn activate(s: &mut State, link: &Destination, tx: &mut Tx) {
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
                let ring = crate::shell::keep_ring(tx);
                tx.focus_when_shown(format!("workspace-file-{index}"), ring);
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

pub(super) fn choose_scope(s: &mut State, scope: usize, project: bool, tx: &mut Tx) {
    s.ui.search_menu = None;
    s.ui.search_kind = scope;
    s.ui.project_filter = project && matches!(scope, 0 | 1 | 3);
    s.ui.selected_search = 0;
    tx.focus("search-field", false);
}

pub(super) fn key_search(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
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

pub(super) fn scope_menu(s: &State, p: Palette, width: f32, top: f32, project: bool) -> El {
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

pub(super) fn search(s: &State, p: Palette) -> El {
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
