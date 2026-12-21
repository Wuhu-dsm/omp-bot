use super::*;
use crate::{
    live::{
        links,
        surface::{self, Author},
    },
    skin::{Glass, MONO, font, glass},
};
use rune::{GrowthSpec, ScrollAnchor, Span};
use rune_kit_core::{
    markdown::{self, Block},
    search::{Fold, FoldScratch, FoldSearcher},
};
use std::{collections::HashSet, ops::Range, rc::Rc, time::Duration};

const SCOPES: [&str; 7] = ["全部", "聊天", "操作", "资料空间", "文件", "文本", "用户"];
const GROUPS: [&str; 7] = [
    "",
    "聊天",
    "快捷操作",
    "资料空间",
    "文件",
    "会话文本",
    "用户",
];
const FIELD: &str = "reading-search-field";
const LIST: &str = "reading-search-results";
pub(crate) const HIT: &str = "reading-hit";

struct Origin {
    focus: Option<String>,
    kept: Option<Hit>,
    follow: bool,
    anchor: Option<ScrollAnchor>,
    offset: f32,
}

#[derive(Clone, PartialEq, Eq)]
struct Hit {
    key: String,
    range: Option<Range<usize>>,
    // Checked against current source just before jumping or painting a streaming row.
    matched: String,
}

#[derive(Clone)]
enum Destination {
    Passage(Hit),
    Session(String),
    Link {
        key: String,
        url: String,
        title: String,
    },
    File(String),
    Hints,
    Reader,
    Top,
    End,
    Editor,
}

struct ResultRow {
    group: usize,
    title: String,
    emphasis: Range<usize>,
    detail: String,
    link: Destination,
}

struct Build {
    due: f64,
    revision: (u64, u64),
    cursor: usize,
    count: usize,
    rows: Vec<ResultRow>,
    seen: HashSet<String>,
    authors: [Option<ResultRow>; 2],
    needle: FoldSearcher,
    scratch: FoldScratch,
}

#[derive(Default)]
pub(crate) struct View {
    query: TextEdit,
    version: u64,
    scope: usize,
    selected: usize,
    preview: bool,
    origin: Option<Origin>,
    build: Option<Build>,
    rows: Vec<ResultRow>,
    // A group heading is represented by (group, None); a result by its absolute row ordinal.
    items: Vec<(usize, Option<usize>)>,
    active: Option<Hit>,
}

impl View {
    fn passage_group(&self) -> Range<usize> {
        // 正文在所有组之前，作者定位在末尾。资料链接等快捷动作不属于命中。
        match self.rows[self.selected].group {
            5 => 0..self.rows.partition_point(|r| r.group == 5),
            6 => self.rows.partition_point(|r| r.group != 6)..self.rows.len(),
            _ => self.selected..self.selected + 1,
        }
    }
}

fn entries(s: &State) -> usize {
    #[cfg(feature = "snapshot")]
    if let Some(p) = &s.page {
        return p.borrow().rows.len();
    }
    surface::reading_count(s)
}

fn with_entry<R>(
    s: &State,
    i: usize,
    f: impl FnOnce(&str, Option<Author>, &str) -> R,
) -> Option<R> {
    #[cfg(feature = "snapshot")]
    if let Some(p) = &s.page {
        let page = p.borrow();
        let row = page.rows.get(i)?;
        return Some(f(&row.id, None, &row.text));
    }
    surface::with_reading_entry(s, i, |key, who, text| f(key, Some(who), text))
}

pub(crate) fn start(s: &mut State, tx: &mut Tx) {
    if (links::active(s) && !links::hinting(s))
        || crate::dock::files_modal(s)
        || crate::dock::paste::deciding(s)
    {
        return;
    }
    if s.ui.panel == Some(Panel::ReadingSearch) {
        let find = &mut s.ui.reading_search;
        if !find.query.is_composing() {
            find.preview = false;
            find.query.set_selection(0, find.query.text.len());
            tx.focus(FIELD, false);
            crate::live::reading_input(s, tx, "search-refocus");
        }
        return;
    }
    if s.show_approval
        || s.welcome()
        || s.draft.is_composing()
        || s.ui.modal()
        || crate::dock::menu_open(s)
        || crate::live::surface::editor_blocked(s)
    {
        return;
    }
    let focus = if links::hinting(s) {
        links::leave_hints(s, tx)
    } else {
        crate::shell::reading_return_focus(s, tx).map(str::to_owned)
    };
    tx.instant();
    let follow = !s.is_far();
    let find = &mut s.ui.reading_search;
    *find = View {
        origin: Some(Origin {
            focus,
            kept: find.active.take(),
            follow,
            anchor: None,
            offset: 0.,
        }),
        version: find.version.wrapping_add(1),
        ..View::default()
    };
    s.ui.panel = Some(Panel::ReadingSearch);
    crate::live::reading_input(s, tx, "search-open");
    let scope = if s.has_page() {
        "rows"
    } else {
        "reading-rows"
    };
    tx.read_anchors(scope, 1, move |s: &mut State, anchors, tx| {
        if let Some(origin) = &mut s.ui.reading_search.origin {
            origin.anchor = anchors.into_iter().next().map(|anchor| {
                ScrollAnchor::new(format!("{scope}/{}", anchor.key), anchor.local_offset)
            });
        }
        tx.live_only();
    });
    tx.read_scroll_offset("stream", |s: &mut State, pos, tx| {
        if let (Some(origin), Some(pos)) = (&mut s.ui.reading_search.origin, pos) {
            origin.offset = pos.offset[1];
            origin.follow = pos.max[1] - pos.offset[1] <= 5.;
        }
        tx.live_only();
    });
    tx.focus(FIELD, false);
    restart(s, tx);
}

pub(crate) fn invalidate(ui: &mut crate::shell::Ui) {
    let version = ui.reading_search.version.wrapping_add(1);
    ui.reading_search = View {
        version,
        ..View::default()
    };
    if ui.panel == Some(Panel::ReadingSearch) {
        ui.panel = None;
    }
}

pub(crate) fn cancel(s: &mut State, tx: &mut Tx) {
    let origin = s.ui.reading_search.origin.take();
    invalidate(&mut s.ui);
    if let Some(origin) = origin {
        s.ui.reading_search.active = origin.kept;
        tx.instant();
        if origin.follow {
            tx.scroll_to_bottom_instant("stream");
        } else if let Some(anchor) = origin.anchor {
            tx.release_stick_bottom("stream");
            tx.scroll_to_anchor(anchor);
        } else {
            tx.scroll_to_y("stream", origin.offset);
        }
        if let Some(focus) = origin.focus {
            tx.focus(focus, false);
        }
    }
}

fn restart(s: &mut State, tx: &mut Tx) {
    let count = entries(s);
    let revision = surface::reading_revision(s);
    let find = &mut s.ui.reading_search;
    let query = find.query.text.trim();
    let search_history =
        matches!(find.scope, 0 | 1 | 3 | 5 | 6) && (!query.is_empty() || find.scope != 0);
    let scan = matches!(find.scope, 0 | 1 | 3 | 5 | 6);
    find.build = Some(Build {
        due: tx.clock() + if query.is_empty() { 0. } else { 0.18 },
        revision,
        cursor: 0,
        count: if scan { count } else { 0 },
        rows: Vec::new(),
        seen: HashSet::new(),
        authors: [None, None],
        needle: FoldSearcher::new(Fold::default(), query),
        scratch: FoldScratch::default(),
    });
    find.version = find.version.wrapping_add(1);
    find.selected = 0;
    find.rows.clear();
    find.items.clear();
    find.active = None;
    if search_history && !s.has_page() {
        surface::request_reading(s);
    }
    tx.scroll_to_y(LIST, 0.);
    tx.wake_at(find_due(s));
}

fn find_due(s: &State) -> f64 {
    s.ui.reading_search
        .build
        .as_ref()
        .map_or(0., |build| build.due)
}

fn result(
    group: usize,
    title: impl Into<String>,
    detail: impl Into<String>,
    link: Destination,
) -> ResultRow {
    ResultRow {
        group,
        title: title.into(),
        emphasis: 0..0,
        detail: detail.into(),
        link,
    }
}

fn excerpt(body: &str, range: Range<usize>) -> (String, Range<usize>) {
    let left = body[..range.start]
        .char_indices()
        .rev()
        .nth(17)
        .map_or(0, |(i, _)| i);
    let right = body[range.end..]
        .char_indices()
        .nth(62)
        .map_or(body.len(), |(i, _)| range.end + i);
    let mut out = String::new();
    if left > 0 {
        out.push('…');
    }
    let flat = |c: char| if c.is_whitespace() { ' ' } else { c };
    out.extend(body[left..range.start].chars().map(flat));
    let from = out.len();
    out.extend(body[range.clone()].chars().map(flat));
    let emphasis = from..out.len();
    out.extend(body[range.end..right].chars().map(flat));
    if right < body.len() {
        out.push('…');
    }
    (out, emphasis)
}

fn visit_links(blocks: &[Block], emit: &mut impl FnMut(&str, &str)) {
    for block in blocks {
        match block {
            Block::Para(line) | Block::Heading(_, line) => {
                for (a, b, url) in &line.links {
                    emit(url, line.text.get(*a..*b).unwrap_or(url));
                }
            }
            Block::Quote(blocks) => visit_links(blocks, emit),
            Block::List { items, .. } => {
                for item in items {
                    visit_links(item, emit);
                }
            }
            _ => {}
        }
    }
}

fn scan(s: &State, build: &mut Build) {
    let find = &s.ui.reading_search;
    let query = find.query.text.trim();
    let scope = find.scope;
    let include = |group| scope == 0 || scope == group;
    let end = (build.cursor + 192).min(build.count);
    let mut ranges = Vec::new();
    for i in build.cursor..end {
        with_entry(s, i, |key, who, body| {
            let label = who.map_or("消息", Author::label);
            if !query.is_empty() && (include(5) || scope == 1) {
                build
                    .needle
                    .find_into(body, &mut build.scratch, &mut ranges);
                for range in ranges.drain(..) {
                    let (title, emphasis) = excerpt(body, range.clone());
                    build.rows.push(ResultRow {
                        group: 5,
                        title,
                        emphasis,
                        detail: format!("{label} · #{}", i + 1),
                        link: Destination::Passage(Hit {
                            key: key.into(),
                            matched: body[range.clone()].into(),
                            range: Some(range),
                        }),
                    });
                }
            } else if query.is_empty() && matches!(scope, 1 | 5) && i + 20 >= build.count {
                build.rows.push(result(
                    5,
                    excerpt(body, 0..0).0,
                    format!("{label} · #{}", i + 1),
                    Destination::Passage(Hit {
                        key: key.into(),
                        range: None,
                        matched: String::new(),
                    }),
                ));
            }
            if include(6)
                && let Some(who) = who
                && (query.is_empty() || build.needle.contains(label, &mut build.scratch))
            {
                build.authors[(who == Author::Assistant) as usize] = Some(result(
                    6,
                    label,
                    format!("最近消息 · #{}", i + 1),
                    Destination::Passage(Hit {
                        key: key.into(),
                        range: None,
                        matched: String::new(),
                    }),
                ));
            }
            if include(3)
                && body.contains("://")
                && (query.is_empty() || build.needle.contains(body, &mut build.scratch))
            {
                visit_links(
                    &markdown::parse_cached_with(body, markdown::Dialect::new().autolink(true)),
                    &mut |url, title| {
                        let Some((scheme, rest)) = url.split_once("://") else {
                            return;
                        };
                        if !matches!(scheme, "http" | "https" | "local") {
                            return;
                        }
                        if (query.is_empty()
                            || build.needle.contains(title, &mut build.scratch)
                            || build.needle.contains(url, &mut build.scratch))
                            && build.seen.insert(url.to_owned())
                        {
                            build.rows.push(result(
                                3,
                                title,
                                rest.split('/').next().unwrap_or(rest),
                                Destination::Link {
                                    key: key.into(),
                                    url: url.into(),
                                    title: title.into(),
                                },
                            ));
                        }
                    },
                );
            }
        });
    }
    build.cursor = end;
}

pub(crate) fn poll(s: &mut State, tx: &mut Tx) -> bool {
    if s.ui.panel != Some(Panel::ReadingSearch) {
        return false;
    }
    let Some(mut build) = s.ui.reading_search.build.take() else {
        return false;
    };
    if tx.clock() < build.due
        || (!s.has_page()
            && surface::reading_loading(s)
            && matches!(s.ui.reading_search.scope, 0 | 1 | 3 | 5 | 6))
    {
        s.ui.reading_search.build = Some(build);
        return false;
    }
    let revision = surface::reading_revision(s);
    if build.revision != revision {
        build.cursor = 0;
        build.count = entries(s);
        build.revision = revision;
        build.rows.clear();
        build.seen.clear();
        build.authors = [None, None];
    }
    scan(s, &mut build);
    if build.cursor < build.count {
        s.ui.reading_search.build = Some(build);
        tx.wake_after(Duration::from_millis(1));
        return false;
    }
    let scope = s.ui.reading_search.scope;
    let include = |group| scope == 0 || scope == group;
    let empty = build.needle.is_empty();
    let recent = empty && scope == 0;
    let mut matches = |text: &str| empty || build.needle.contains(text, &mut build.scratch);
    if include(2) {
        if s.live.is_client()
            && s.live.attached()
            && !s.has_page()
            && !crate::live::side::detail_open(s)
        {
            if (matches("查看历史链接") || matches("Alt+O")) && links::has_links(s) {
                build
                    .rows
                    .push(result(2, "查看历史链接", "Alt+O", Destination::Hints));
            }
            if matches("打开文档预览") && links::saved_reader(s) {
                build
                    .rows
                    .push(result(2, "打开文档预览", "", Destination::Reader));
            }
        }
        for (name, shortcut, action) in [
            ("跳到第一条消息", "Ctrl+Home", Destination::Top),
            ("回到最后一条消息", "Ctrl+End", Destination::End),
            ("继续写草稿", "", Destination::Editor),
        ] {
            if matches(name) || matches(shortcut) {
                build.rows.push(result(2, name, shortcut, action));
            }
        }
    }
    if include(1) {
        for session in
            s.ui.sessions
                .iter()
                .take(if recent { 5 } else { usize::MAX })
        {
            if matches(session.label()) || matches(&s.ui.project) {
                let action = if session.id == s.ui.current {
                    Destination::End
                } else {
                    Destination::Session(session.id.clone())
                };
                build
                    .rows
                    .push(result(1, session.label(), &s.ui.project, action));
            }
        }
    }
    if include(4) {
        for path in s.ui.files.iter().take(if recent { 8 } else { usize::MAX }) {
            if matches(path) {
                let (dir, name) = path.rsplit_once(['/', '\\']).unwrap_or(("", path));
                build
                    .rows
                    .push(result(4, name, dir, Destination::File(path.clone())));
            }
        }
    }
    build.rows.extend(build.authors.into_iter().flatten());
    let priority = [0, 2, 1, 4, 3, 0, 5];
    build.rows.sort_by_key(|r| priority[r.group]);
    let mut prev = 0;
    let find = &mut s.ui.reading_search;
    for (i, r) in build.rows.iter().enumerate() {
        if prev != r.group {
            find.items.push((r.group, None));
            prev = r.group;
        }
        find.items.push((r.group, Some(i)));
    }
    find.rows = build.rows;
    true
}

fn result_item_key(s: &State, row: usize) -> String {
    format!("reading-result-{}-{row}", s.ui.reading_search.version)
}

pub(crate) fn highlight(s: &State, key: &str, source: &str) -> Option<Range<usize>> {
    let hit = s.ui.reading_search.active.as_ref()?;
    let range = hit.range.clone()?;
    (hit.key == key && source.get(range.clone()) == Some(hit.matched.as_str())).then_some(range)
}

fn jump(s: &mut State, tx: &mut Tx, hit: Hit, stay: bool) {
    let check = |source: &str| {
        hit.range
            .as_ref()
            .is_none_or(|r| source.get(r.clone()) == Some(hit.matched.as_str()))
    };
    let valid = {
        #[cfg(feature = "snapshot")]
        if let Some(page) = &s.page {
            page.borrow()
                .rows
                .iter()
                .find(|r| r.id == hit.key)
                .is_some_and(|r| check(&r.text))
        } else {
            surface::reading_lookup(s, &hit.key, check).unwrap_or(false)
        }
        #[cfg(not(feature = "snapshot"))]
        {
            surface::reading_lookup(s, &hit.key, check).unwrap_or(false)
        }
    };
    if !valid {
        s.ui.reading_search.preview = false;
        tx.focus(FIELD, false);
        restart(s, tx);
        return;
    }
    if hit.range.is_some() {
        tx.scroll_center_highlight_in_instant("stream", &hit.key, HIT);
    } else {
        tx.scroll_center_in_instant("stream", &hit.key);
    }
    tx.release_stick_bottom("stream");
    if stay {
        invalidate(&mut s.ui);
    } else {
        s.ui.reading_search.preview = true;
    }
    s.ui.reading_search.active = Some(hit);
    tx.focus("stream", false);
}

fn activate(s: &mut State, tx: &mut Tx, stay: bool) {
    let find = &s.ui.reading_search;
    if find.query.is_composing() || find.build.is_some() {
        return;
    }
    let Some(action) = find.rows.get(find.selected).map(|row| row.link.clone()) else {
        return;
    };
    if let Destination::Passage(hit) = action {
        jump(s, tx, hit, stay);
        return;
    }
    cancel(s, tx);
    match action {
        Destination::Top => {
            if !s.has_page() {
                surface::request_reading_top(s);
            }
            tx.scroll_to_y("stream", 0.);
            tx.focus("stream", false);
        }
        Destination::End => {
            tx.scroll_to_bottom_instant("stream");
            tx.focus("stream", false);
        }
        Destination::Hints => links::toggle(s, tx),
        Destination::Reader if links::saved_reader(s) => links::toggle_reader(s, tx),
        Destination::Reader => {}
        Destination::Editor => tx.focus("editor", false),
        Destination::Session(id) => switch(s, Some(&id), tx),
        Destination::File(path) => {
            if let Some(index) = s.ui.files.iter().position(|f| f == &path) {
                open(s, Panel::Drawer, tx);
                let ring = crate::shell::keep_ring(tx);
                tx.focus_when_shown(format!("workspace-file-{index}"), ring);
                tx.scroll_into_view(format!("workspace-file-{index}"));
            }
        }
        Destination::Link { key, url, title } => {
            let source = surface::reading_lookup(s, &key, |body| {
                let mut found = false;
                visit_links(
                    &markdown::parse_cached_with(body, markdown::Dialect::new().autolink(true)),
                    &mut |target, _| found |= target == url,
                );
                found.then(|| Rc::from(body))
            })
            .flatten();
            if let Some(source) = source {
                crate::live::links::open_source(s, tx, &url, title, source);
            }
        }
        Destination::Passage(_) => unreachable!(),
    }
}

pub(crate) fn key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if s.ui.panel != Some(Panel::ReadingSearch) || s.ui.reading_search.query.is_composing() {
        return false;
    }
    let m = ev.mods;
    if m.alt || m.logo {
        return crate::shell::reading_chord(s, ev, tx);
    }
    if ev.key == Key::Escape {
        crate::live::reading_input(s, tx, "search-restore");
        cancel(s, tx);
        return true;
    }
    let find = &mut s.ui.reading_search;
    if ev.key == Key::Enter && (!m.ctrl || !m.shift) {
        if find.rows.is_empty() {
            return true;
        }
        if !m.ctrl && (find.preview || m.shift) {
            let group = find.passage_group();
            let step = if m.shift { group.len() - 1 } else { 1 };
            find.selected = group.start + (find.selected - group.start + step) % group.len();
        }
        crate::live::reading_input(
            s,
            tx,
            if m.ctrl {
                "search-stay"
            } else if m.shift {
                "search-previous"
            } else {
                "search-next"
            },
        );
        activate(s, tx, m.ctrl);
        return true;
    }
    if !find.preview && !m.ctrl && !m.shift && matches!(ev.key, Key::Up | Key::Down) {
        if !find.rows.is_empty() {
            find.selected = if ev.key == Key::Up {
                (find.selected + find.rows.len() - 1) % find.rows.len()
            } else {
                (find.selected + 1) % find.rows.len()
            };
            tx.scroll_into_view_in(LIST, result_item_key(s, s.ui.reading_search.selected));
        }
        return true;
    }
    false
}

fn item(s: &State, p: Palette, i: usize) -> El {
    let find = &s.ui.reading_search;
    let compact = s.ui.width <= 540.;
    let inset = if compact { 8. } else { 10. };
    let (group, Some(row_i)) = find.items[i] else {
        return row().h(31.).px(inset).pt(4.).center_y().child(label(
            GROUPS[find.items[i].0],
            13.,
            400.,
            p.secondary,
        ));
    };
    let version = find.version;
    let r = &find.rows[row_i];
    let icon = match (group, &r.link) {
        (2, Destination::Hints) => "link",
        (2, Destination::Reader) => "drawer",
        (2, Destination::Top) => "arrow-up",
        (2, Destination::End) => "arrow-down",
        (2, Destination::Editor) => "pencil",
        _ => [
            "search",
            "message",
            "command",
            "globe",
            "file-text",
            "overview",
            "agents",
        ][group],
    };
    let mut title = label(&r.title, 14., 400., p.ink)
        .grow(1.)
        .shrink()
        .min_w(0.)
        .truncate();
    if !r.emphasis.is_empty() {
        title = title.spans(vec![
            Span::new(r.emphasis.start, r.emphasis.end).weight(650.),
        ]);
    }
    let mut option = action(
        s,
        row()
            .h(if compact { 40. } else { 35. })
            .w_full()
            .center_y()
            .px(inset)
            .gap(if compact { 8. } else { 9. })
            .radius(9.)
            .fill(if find.selected == row_i {
                p.picked
            } else {
                Color::TRANSPARENT
            }),
        &r.title,
    )
    .keeps_text_selection()
    .child(symbol(icon, 17., p.secondary))
    .child(title);
    if !r.detail.is_empty() {
        let detail = label(&r.detail, 12., 400., p.muted)
            .font_features([(*b"tnum", 1)])
            .truncate();
        option = option.child(if group == 2 {
            row()
                .h(17.)
                .px(6.)
                .center_y()
                .radius(10.)
                .fill(p.picked)
                .child(detail)
        } else {
            detail.max_w_frac(0.36)
        });
    }
    option.on_press(move |s: &mut State, tx: &mut Tx| {
        if version == s.ui.reading_search.version {
            s.ui.reading_search.selected = row_i;
            activate(s, tx, false);
        }
    })
}

fn choose(s: &mut State, tx: &mut Tx, scope: usize) {
    if s.ui.reading_search.scope != scope && !s.ui.reading_search.query.is_composing() {
        s.ui.reading_search.scope = scope;
        restart(s, tx);
    }
    tx.focus(FIELD, false);
}

#[cfg(all(feature = "native", feature = "test-harness"))]
pub(crate) fn status(s: &State) -> serde_json::Value {
    let v = &s.ui.reading_search;
    serde_json::json!({
        "open": s.ui.panel == Some(Panel::ReadingSearch),
        "preview": v.preview, "version": v.version, "scope": v.scope,
        "loading": v.build.is_some(), "matches": v.rows.len(),
        "target": v.active.as_ref().map(|h| h.key.as_str()),
    })
}

pub(in crate::shell) fn preview(s: &State) -> bool {
    s.ui.panel == Some(Panel::ReadingSearch) && s.ui.reading_search.preview
}

pub(in crate::shell) fn has_header(s: &State) -> bool {
    s.ui.panel == Some(Panel::ReadingSearch)
        || links::hinting(s)
        || (s.ui.reading_search.active.is_some()
            && !s.welcome()
            && !s.show_approval
            && !crate::live::side::detail_open(s))
}

pub(in crate::shell) fn header(s: &State, p: Palette) -> Option<El> {
    if !has_header(s) {
        return None;
    }
    let controls = row()
        .w(s.ui.stage().min(868.))
        .h(43.)
        .px((s.ui.width * 0.02).clamp(10., 24.))
        .gap(4.)
        .center_y();
    let (key, controls) = if preview(s) {
        ("reading-search-trail", trail(s, p, controls))
    } else {
        ("reading-top", tools(s, p, controls))
    };
    Some(
        col()
            .key(key)
            .frame_motion(Anim::INSTANT)
            .w_full()
            .items_center()
            .fill(p.chrome.alpha(0.74))
            .keeps_text_selection()
            .child(controls)
            .child(rule(p)),
    )
}

fn tools(s: &State, p: Palette, mut controls: El) -> El {
    let selected = s.ui.panel == Some(Panel::ReadingSearch);
    let ink = if selected { p.ink } else { p.secondary };
    controls = controls.child(
        label("会话记录", 12., 600., p.ink)
            .shrink()
            .min_w(0.)
            .truncate(),
    );
    let mut search = action(
        s,
        row()
            .key("reading-search-trigger")
            .px(7.)
            .h(26.)
            .gap(5.)
            .center_y()
            .radius(6.),
        "搜索对话  Alt+/",
    )
    .focus_ring(2., 1., p.cyan)
    .fill(if selected {
        p.control
    } else {
        Color::TRANSPARENT
    })
    .press(p.control)
    .keeps_text_selection()
    .preserve_focus_on_press(true)
    .child(glyph("search", 12., ink))
    .child(label("搜索", 12., 400., ink));
    if s.ui.stage() > 450. {
        let total = {
            #[cfg(feature = "snapshot")]
            {
                s.page.as_ref().map_or_else(
                    || surface::reading_messages(s),
                    |page| page.borrow().rows.len(),
                )
            }
            #[cfg(not(feature = "snapshot"))]
            {
                surface::reading_messages(s)
            }
        };
        controls = controls.child(
            label(format!("{total} 条消息"), 11., 400., p.muted)
                .key("reading-total")
                .pl(3.),
        );
        search = search.child(
            text("Alt+/")
                .key("reading-find-keys")
                .font(font(10., 400.).family(rune::Family::Named(MONO)))
                .color(p.muted)
                .px(4.)
                .radius(3.)
                .border(1., p.line),
        );
    }
    controls
        .child(spacer())
        .child(search.on_press(start))
        .child(links::trigger(s))
}

fn trail(s: &State, p: Palette, controls: El) -> El {
    let find = &s.ui.reading_search;
    let group = find.passage_group();
    let count = format!("{} / {}", find.selected - group.start + 1, group.len());
    let mut controls = controls
        .child(
            action(
                s,
                row()
                    .h(26.)
                    .shrink()
                    .min_w(0.)
                    .px(7.)
                    .gap(5.)
                    .center_y()
                    .radius(6.),
                "返回搜索结果 (Alt+/)",
            )
            .key("reading-return")
            .child(glyph("search", 13., p.secondary))
            .child(
                label(find.query.text.trim(), 12., 400., p.secondary)
                    .shrink()
                    .min_w(0.)
                    .truncate(),
            )
            .on_press(start),
        )
        .child(el().grow(1.).min_w(0.))
        .child(
            text(count)
                .key("reading-hits")
                .font(font(12., 400.).family(rune::Family::Named(MONO)))
                .color(p.secondary)
                .px(4.),
        );
    for (previous, name, title) in [
        (true, "chevron-up", "上一个匹配项 (Shift+Enter)"),
        (false, "chevron-down", "下一个匹配项 (Enter)"),
    ] {
        controls = controls.child(
            action(s, row().size(26., 26.).center().radius(6.), title)
                .key(if previous {
                    "reading-prev"
                } else {
                    "reading-next"
                })
                .focus_ring(2., 1., p.cyan)
                .child(glyph(name, 14., p.secondary))
                .keeps_text_selection()
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    key(
                        s,
                        &KeyEvent {
                            key: Key::Enter,
                            mods: rune::Mods {
                                shift: previous,
                                ..rune::Mods::NONE
                            },
                        },
                        tx,
                    );
                }),
        );
    }
    let mut stay = action(
        s,
        row().px(7.).h(26.).center_y().gap(5.).radius(6.),
        "停在命中处  Ctrl+Enter",
    )
    .key("reading-stay")
    .child(label("留在此处", 12., 400., p.secondary));
    if s.ui.stage() > 450. {
        stay = stay.child(
            text("Ctrl+Enter")
                .font(font(10., 400.).family(rune::Family::Named(MONO)))
                .color(p.muted)
                .px(3.)
                .radius(3.)
                .border(1., p.line),
        );
    }
    controls
        .child(stay.on_press(|s: &mut State, tx: &mut Tx| activate(s, tx, true)))
        .child(
            icon_button(s, "close", 14., "回到原位  Esc")
                .key("reading-restore")
                .size(26., 26.)
                .radius(6.)
                .focus_ring(2., 1., p.cyan)
                .on_press(cancel),
        )
}

pub(super) fn view(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let find = &ui.reading_search;
    let compact = ui.width <= 540.;
    let w = if compact {
        (ui.width - 24.).min(472.)
    } else {
        (ui.width - 32.).min(768.)
    };
    let h = (ui.height - 36.).clamp(142., 504.);
    let field = text_input(&find.query, font(16., 400.).lh(23.2))
        .key(FIELD)
        .single_line()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .h(24.)
        .color(p.ink)
        .caret_color(p.ink)
        .placeholder("搜索聊天、操作或文件…", p.muted)
        .on_edit(|s: &mut State| &mut s.ui.reading_search.query)
        .on_input_change(restart);
    let mut header = row()
        .h(50.)
        .pl(16.)
        .pr(21.)
        .gap(13.)
        .center_y()
        .child(field);
    let mut body = col().key(LIST).w_full().grow(1.).min_h(0.);
    if find.build.is_some() {
        header = header.child(
            rune_kit_core::Loader::new()
                .size(16.)
                .color(p.secondary)
                .period(0.72)
                .paused(ui.reduced)
                .build(&rune_kit_core::Kit::neutral(ui.dark))
                .key("reading-search-loading")
                .label("搜索中"),
        );
    } else if find.rows.is_empty() {
        let empty = if matches!(find.scope, 0 | 1 | 3 | 5 | 6) && surface::reading_incomplete(s) {
            "已加载的消息无匹配项"
        } else {
            "无匹配项"
        };
        body = body
            .center()
            .child(label(empty, 16., 400., p.muted).key("reading-search-empty"));
    } else {
        body = body.scroll(ScrollSpec::default()).child(
            col()
                .w_full()
                .px(5.)
                .pt(1.)
                .pb(8.)
                .key("reading-result-list")
                .growth(GrowthSpec::default())
                .virtual_rows_key_with(
                    find.items.len(),
                    if compact { 40. } else { 35. },
                    |s: &State, i, emit| {
                        let (group, index) = s.ui.reading_search.items[i];
                        if let Some(index) = index {
                            emit(&result_item_key(s, index));
                        } else {
                            emit(&format!("reading-heading-{group}"));
                        }
                    },
                    |s: &State, i| item(s, palette(s.ui.dark), i),
                )
                .virtual_rows_version((find.version << 1) | u64::from(compact)),
        );
    }
    let mut filters = row()
        .h(42.)
        .center_y()
        .px(if compact { 10. } else { 5. })
        .gap(if compact { 4. } else { 1. });
    for (i, name) in SCOPES.into_iter().enumerate() {
        let selected = find.scope == i;
        filters = filters.child(
            action(
                s,
                row()
                    .key(format!("reading-scope-{i}"))
                    .h(if compact { 27. } else { 32. })
                    .center()
                    .px(if compact { 8. } else { 12. })
                    .radius(12.)
                    .fill(if selected {
                        p.picked
                    } else {
                        Color::TRANSPARENT
                    }),
                name,
            )
            .keeps_text_selection()
            .child(label(
                name,
                if compact { 12. } else { 14. },
                400.,
                if selected { p.ink } else { p.secondary },
            ))
            .on_press(move |s: &mut State, tx: &mut Tx| choose(s, tx, i)),
        );
    }
    let radius = 17.;
    glass(
        col()
            .key("reading-search")
            .absolute((ui.width - w) / 2., (ui.height - h) / 2.)
            .size(w, h)
            .modal_tx(true, cancel)
            .transition(if ui.reduced {
                Transition::none()
            } else {
                Transition::opacity()
            }),
        ui.frost(),
        w,
        radius,
        Glass::Popover,
    )
    .clip_rounded(radius)
    .keeps_text_selection()
    .on_key_preview(key)
    .child(header)
    .child(rule(p))
    .child(body)
    .child(rule(p))
    .child(
        el().w_full()
            .h(42.)
            .scroll_x()
            .scroll_x_wheel(true)
            .child(filters),
    )
}
