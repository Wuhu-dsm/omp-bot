use super::{State, surface, webview};
use crate::{
    dock,
    shell::{action, label},
    skin::{Glass, MONO, Palette, font, glass, glyph, palette},
};
use rune::{
    Color, Cursor, Drag, El, Family, InlineAlign, InlineBox, IntersectionSpec, Key, KeyEvent,
    Phase, ScrollPos, ScrollSpec, Tx, col, el, row, text,
};
use rune_kit_core::{
    InlineDecorations, Markdown, MarkdownStyle,
    markdown::{Block, Inline, parse_cached},
};
use rune_url::{Host, Url};
use serde_json::Value;
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
};

const NARROW: f32 = 640.;
const MIN_DRAWER: f32 = 330.;
const SCOPE: &str = "m25-links";
const DOCUMENT: &str = "m25-link-document";
const TRIGGER: &str = "m25-links-toggle";

#[derive(Clone, Debug, PartialEq, Eq)]
struct Address(Url);

impl Address {
    fn parse(raw: &str) -> Option<Self> {
        let (scheme, rest) = raw.split_once("://")?;
        if !(scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            || raw.chars().any(|c| {
                c.is_control()
                    || c.is_whitespace()
                    || matches!(c, '\\' | '"' | '<' | '>' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return None;
        }
        let authority = rest.split(['/', '?', '#']).next()?;
        if authority.is_empty() || authority.contains('@') {
            return None;
        }
        let url = Url::parse(raw).ok()?;
        if !url.username().is_empty()
            || url.password().is_some()
            || url.query_pairs().any(|(key, _)| {
                [
                    "access_token",
                    "refresh_token",
                    "id_token",
                    "api_key",
                    "apikey",
                    "password",
                    "secret",
                ]
                .iter()
                .any(|name| key.eq_ignore_ascii_case(name))
            })
        {
            return None;
        }
        let public_host = match url.host()? {
            Host::Domain(host) => {
                let host = host.trim_end_matches('.');
                host.is_ascii()
                    && host.contains('.')
                    && !host.ends_with(".localhost")
                    && !host.ends_with(".local")
                    && !host.ends_with(".internal")
                    && !host.ends_with(".home.arpa")
            }
            Host::Ipv4(ip) => {
                let [a, b, _, _] = ip.octets();
                a != 0
                    && a < 224
                    && !(a == 100 && (64..=127).contains(&b))
                    && !ip.is_loopback()
                    && !ip.is_private()
                    && !ip.is_link_local()
            }
            // Public unicast only. This excludes mapped IPv4, loopback, ULA and link-local.
            Host::Ipv6(ip) => ip.segments()[0] & 0xe000 == 0x2000,
        };
        public_host.then_some(Self(url))
    }

    fn as_str(&self) -> &str {
        self.0.as_str()
    }
}

pub(crate) fn allowed(url: &str) -> bool {
    Address::parse(url).is_some()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Link {
    address: Address,
    title: String,
}

fn inline_links(links: &mut Vec<Link>, inline: &Inline) {
    for (a, b, target) in &inline.links {
        let Some(address) = Address::parse(target) else {
            continue;
        };
        if links.iter().any(|link| link.address == address) {
            continue;
        }
        let title = inline.text[*a..*b].trim_matches(['\u{2060}', '\u{a0}', ' ']);
        links.push(Link {
            title: if title.is_empty() {
                address.as_str()
            } else {
                title
            }
            .into(),
            address,
        });
    }
}

pub(super) fn extract(source: &str) -> Rc<[Link]> {
    let doc = parse_cached(source);
    let mut pending = vec![doc.iter()];
    let mut links = Vec::new();
    while let Some(blocks) = pending.last_mut() {
        match blocks.next() {
            Some(Block::Para(inline) | Block::Heading(_, inline)) => {
                inline_links(&mut links, inline)
            }
            Some(Block::Table(table)) => {
                for inline in table.head.iter().chain(table.rows.iter().flatten()) {
                    inline_links(&mut links, inline);
                }
            }
            Some(Block::Quote(blocks)) => pending.push(blocks.iter()),
            Some(Block::List { items, .. }) => {
                pending.extend(items.iter().rev().map(|item| item.iter()))
            }
            Some(_) => (),
            None => {
                pending.pop();
            }
        }
    }
    links.into()
}

pub(super) fn might_contain_links(source: &str) -> bool {
    source
        .as_bytes()
        .windows(4)
        .any(|part| part.eq_ignore_ascii_case(b"http") || part.eq_ignore_ascii_case(b"www."))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
enum Row {
    Archived(usize),
    Mounted(usize),
}

impl Row {
    fn key(self) -> String {
        match self {
            Self::Archived(i) => format!("archive-{i}"),
            Self::Mounted(i) => format!("line-{i}"),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct Which(Row, usize);

#[derive(Clone, Copy)]
enum Position {
    Tail,
    Offset([f32; 2]),
}

#[derive(Clone)]
struct Owner {
    binding: Value,
    surface: Value,
}

impl Owner {
    fn current(&self, s: &State) -> bool {
        self.binding == s.live.binding && self.surface == s.live.surface
    }

    fn same_transcript(&self, s: &State) -> bool {
        self.surface == s.live.surface
            && ["host", "root", "window", "epoch"]
                .iter()
                .all(|&key| self.binding[key] == s.live.binding[key])
    }
}

enum ReturnFocus {
    Element(String),
    Link(String, String),
}

struct Origin {
    owner: Owner,
    focus: Option<ReturnFocus>,
    anchor: Position,
}

struct Hints {
    // 打开时可见的链接优先，两段各按正文顺序排列。滚动不改变字母的归属。
    tags: Vec<(Which, Rc<[Link]>)>,
    first_history: usize,
    typed: String,
}

impl Hints {
    fn new(s: &State) -> Self {
        let mut tags = Vec::new();
        for (row, links) in catalog(s) {
            tags.extend((0..links.len()).map(|i| (Which(row, i), Rc::clone(links))));
        }
        tags.sort_by_key(|(id, _)| !visible(s, *id));
        let first_history = tags.partition_point(|(id, _)| visible(s, *id));
        Self {
            tags,
            first_history,
            typed: String::new(),
        }
    }

    fn label(&self, id: Which, link: &Link) -> Option<String> {
        let (first, rest) = self.tags.split_at(self.first_history);
        let i = first
            .binary_search_by_key(&id, |(which, _)| *which)
            .or_else(|_| {
                rest.binary_search_by_key(&id, |(which, _)| *which)
                    .map(|i| i + first.len())
            })
            .ok()?;
        (self.tags[i].1[id.1] == *link).then(|| tag(i, self.tags.len()))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Popup {
    History,
    Contents,
    External,
    Failed,
}

struct Tab {
    id: usize,
    link: Link,
    source: Option<Rc<str>>,
    raw: bool,
    webview: bool,
    offsets: [[f32; 2]; 2],
}

struct Reader {
    tabs: Vec<Tab>,
    active: usize,
    next: usize,
    popup: Option<Popup>,
    webview_error: Option<String>,
    width: Option<f32>,
    expanded: bool,
}

impl Reader {
    fn new() -> Self {
        Self {
            tabs: Vec::new(),
            active: 0,
            next: 0,
            popup: None,
            webview_error: None,
            width: None,
            expanded: false,
        }
    }

    fn select(&mut self, link: Link, source: Option<Rc<str>>) {
        self.popup = None;
        self.webview_error = None;
        if let Some(index) = self
            .tabs
            .iter()
            .position(|t| t.link.address == link.address)
        {
            self.active = index;
            if source.is_some() && self.tabs[index].source != source {
                let tab = &mut self.tabs[index];
                tab.link = link;
                tab.source = source;
                tab.webview = false;
                tab.offsets = [[0.; 2]; 2];
            }
        } else {
            self.active = self.tabs.len();
            self.tabs.push(Tab {
                id: self.next,
                link,
                source,
                raw: false,
                webview: false,
                offsets: [[0.; 2]; 2],
            });
            self.next += 1;
        }
    }

    fn current(&self) -> &Tab {
        &self.tabs[self.active]
    }
}

enum Panel {
    Hints(Hints),
    Reader(Reader),
}

struct ArchiveRow {
    key: String,
    source: Rc<str>,
    links: Rc<[Link]>,
}

struct Archive {
    owner: Owner,
    count: usize,
    rows: BTreeMap<usize, ArchiveRow>,
}

#[derive(Default)]
pub(crate) struct View {
    open: Option<(Origin, Panel)>,
    saved: Option<(Owner, Reader)>,
    visible: BTreeSet<(Which, usize)>,
    stream: ScrollPos,
    archive: Option<Archive>,
    webview: Option<webview::Host>,
}

impl View {
    pub(crate) fn set_archive<'a>(
        &mut self,
        binding: &Value,
        surface: &Value,
        sources: impl Iterator<Item = (&'a str, &'a str)>,
    ) {
        let mut count = 0;
        let mut rows = BTreeMap::new();
        for (i, (key, source)) in sources.enumerate() {
            count = i + 1;
            if might_contain_links(source) {
                let links = extract(source);
                if !links.is_empty() {
                    rows.insert(
                        i,
                        ArchiveRow {
                            key: key.into(),
                            source: Rc::from(source),
                            links,
                        },
                    );
                }
            }
        }
        self.archive = Some(Archive {
            owner: Owner {
                binding: binding.clone(),
                surface: surface.clone(),
            },
            count,
            rows,
        });
    }
}

fn archive(s: &State) -> Option<&Archive> {
    s.live
        .links
        .archive
        .as_ref()
        .filter(|archive| archive.owner.same_transcript(s))
}

fn catalog(s: &State) -> impl DoubleEndedIterator<Item = (Row, &Rc<[Link]>)> {
    archive(s)
        .into_iter()
        .flat_map(|a| {
            a.rows
                .iter()
                .map(|(&i, row)| (Row::Archived(i), &row.links))
        })
        .chain(surface::links(s).map(|(i, links)| (Row::Mounted(i), links)))
}

fn with_row<T>(s: &State, row: Row, use_row: impl FnOnce(&str, &[Link]) -> T) -> Option<T> {
    match row {
        Row::Archived(i) => archive(s)?
            .rows
            .get(&i)
            .map(|row| use_row(&row.source, &row.links)),
        Row::Mounted(i) => surface::with_link_source(s, i, use_row),
    }
}

pub(crate) fn active(s: &State) -> bool {
    s.live.links.open.is_some()
}

pub(crate) fn hinting(s: &State) -> bool {
    matches!(s.live.links.open, Some((_, Panel::Hints(_))))
}

pub(crate) fn leave_hints(s: &mut State, tx: &mut Tx) -> Option<String> {
    if hinting(s)
        && let Some((origin, _)) = take_panel(s, tx)
        && origin.owner.current(s)
        && let Some(ReturnFocus::Element(key)) = origin.focus
    {
        return Some(key);
    }
    None
}

fn available(s: &State) -> bool {
    s.live.client
        && s.live.attached()
        && s.page.is_none()
        && !s.live.tree.suspended
        && !s.live.tree.blocking_panel()
        && s.live.guide.is_none()
        && s.live.setup.is_none()
        && s.live.resources.is_empty()
        && !s.show_approval
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !s.ui.modal()
        && !super::side::showing(s)
        && !super::side::overviewing(s)
        && !dock::paste::deciding(s)
        && !dock::files_modal(s)
        && s.ui.search_menu.is_none()
        && s.ui.model_picker.is_none()
        && !dock::menu_open(s)
        && !(s.ui.width <= 850. && !s.ui.collapsed)
        && !s.draft.is_composing()
        && !s.ui.search.is_composing()
        && !s.controls.filter.is_composing()
}

fn origin(s: &State, tx: &Tx) -> Origin {
    let scroll = s.live.links.stream;
    Origin {
        owner: Owner {
            binding: s.live.binding.clone(),
            surface: s.live.surface.clone(),
        },
        focus: crate::shell::reading_return_focus(s, tx)
            .map(|key| ReturnFocus::Element(key.to_owned())),
        anchor: if scroll.max[1] - scroll.offset[1] <= 1. {
            Position::Tail
        } else {
            Position::Offset(scroll.offset)
        },
    }
}

fn hide_webview(s: &mut State) {
    if let Some(host) = s.live.links.webview.as_mut() {
        host.set_visible(false);
    }
}

pub(super) fn close_webview(s: &mut State) {
    if let Some(mut host) = s.live.links.webview.take() {
        host.close(true);
    }
}

fn drop_webview(s: &mut State) {
    if let Some(mut host) = s.live.links.webview.take() {
        host.close(false);
    }
}

// 提示栏占用正文的高度。离开提示时，正文、输入框和命中区要在同一帧归位。
fn take_panel(s: &mut State, tx: &mut Tx) -> Option<(Origin, Panel)> {
    let open = s.live.links.open.take();
    if matches!(open, Some((_, Panel::Hints(_)))) {
        tx.instant();
    }
    if matches!(open, Some((_, Panel::Reader(_)))) {
        drop_webview(s);
    }
    open
}

fn close(s: &mut State, tx: &mut Tx) {
    let Some((origin, panel)) = take_panel(s, tx) else {
        return;
    };
    if !origin.owner.current(s) {
        return;
    }
    match origin.focus {
        Some(ReturnFocus::Element(key)) => tx.return_focus(key, true),
        Some(ReturnFocus::Link(scope, url)) => tx.focus_in(scope, url, true),
        None => tx.blur(),
    }
    match origin.anchor {
        Position::Tail => tx.scroll_to_bottom_instant("stream"),
        Position::Offset([x, y]) => tx.scroll_to_instant("stream", x, y),
    }
    if let Panel::Reader(reader) = panel {
        save_reader(s, origin.owner, reader);
    }
}

fn save_reader(s: &mut State, owner: Owner, mut reader: Reader) {
    reader.popup = None;
    reader.webview_error = None;
    reader.expanded = false;
    for tab in &mut reader.tabs {
        tab.webview = false;
    }
    if !reader.tabs.is_empty() {
        s.live.links.saved = Some((owner, reader));
    }
}

fn take_reader(s: &mut State) -> Option<Reader> {
    s.live
        .links
        .saved
        .take()
        .and_then(|(owner, reader)| owner.current(s).then_some(reader))
}

pub(super) fn sync(s: &mut State) -> bool {
    if s.live
        .links
        .archive
        .as_ref()
        .is_some_and(|a| !a.owner.same_transcript(s))
    {
        s.live.links.archive = None;
    }
    if s.live
        .links
        .saved
        .as_ref()
        .is_some_and(|(owner, _)| !owner.current(s))
    {
        s.live.links.saved = None;
    }
    let stale = s
        .live
        .links
        .open
        .as_ref()
        .is_some_and(|(origin, _)| !origin.owner.current(s) || !available(s));
    if stale {
        s.live.links.open = None;
        drop_webview(s);
    }
    stale
}

pub(super) fn sync_webview(s: &mut State, window_visible: bool) -> bool {
    if s.live.links.webview.is_none() {
        return false;
    }
    let Some(hwnd) = window_hwnd(s) else {
        drop_webview(s);
        return true;
    };
    #[cfg(windows)]
    let native_visible = s
        .live
        .window
        .as_ref()
        .and_then(|(_, w)| w.native_window())
        .is_some_and(|w| w.is_visible() == Some(true) && w.is_minimized() != Some(true));
    #[cfg(not(windows))]
    let native_visible = false;
    let should_close = {
        let Some((origin, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
            return {
                drop_webview(s);
                true
            };
        };
        !origin.owner.current(s)
            || !available(s)
            || reader.tabs.iter().all(|t| !t.webview)
            || s.live
                .links
                .webview
                .as_ref()
                .is_some_and(|host| host.owner_hwnd() != hwnd)
    };
    if should_close {
        drop_webview(s);
        return true;
    }
    let (show, rect, target_url) = {
        let stage = s.ui.stage();
        let narrow = stage <= NARROW;
        let Some((_, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
            return false;
        };
        let tab = reader.current();
        let w = width(reader, stage);
        let logical =
            webview::drawer_body_rect(s.ui.width, s.ui.height, w, !narrow && !reader.expanded);
        let rect = webview::logical_to_physical(logical, webview::Host::window_dpi(hwnd));
        let show = window_visible
            && native_visible
            && tab.webview
            && !tab.raw
            && reader.popup.is_none()
            && !s.ui.modal()
            && !dock::files_modal(s);
        let target_url = tab.webview.then(|| tab.link.address.as_str().to_owned());
        (show, rect, target_url)
    };
    let Some(host) = s.live.links.webview.as_mut() else {
        return false;
    };
    let changed = host.poll();
    if let Some(url) = target_url {
        host.navigate(&url);
    }
    host.set_bounds(rect);
    let ready_to_show = show
        && !matches!(
            host.status(),
            webview::Status::Blocked(_) | webview::Status::Failed(_)
        );
    host.set_visible(ready_to_show);
    changed
}

#[cfg(windows)]
fn window_hwnd(s: &State) -> Option<usize> {
    s.live
        .window
        .as_ref()
        .and_then(|(_, window)| window.native_window())
        .map(|owner| u64::from(owner.id()) as usize)
        .filter(|&hwnd| hwnd != 0)
}

#[cfg(not(windows))]
fn window_hwnd(_: &State) -> Option<usize> {
    None
}

pub(crate) fn observe_stream(s: &mut State, pos: ScrollPos, tx: &mut Tx) {
    s.live.links.stream = pos;
    tx.live_only();
}

pub(crate) fn has_links(s: &State) -> bool {
    catalog(s).any(|(_, links)| !links.is_empty())
}

pub(crate) fn toggle(s: &mut State, tx: &mut Tx) {
    if !available(s) {
        return;
    }
    if hinting(s) {
        close(s, tx);
    } else if has_links(s) {
        tx.instant();
        let hints = Hints::new(s);
        let origin = match s.live.links.open.take() {
            Some((origin, Panel::Reader(reader))) => {
                save_reader(s, origin.owner.clone(), reader);
                origin
            }
            Some((origin, Panel::Hints(_))) => origin,
            None => origin(s, tx),
        };
        s.live.links.open = Some((origin, Panel::Hints(hints)));
        tx.focus("m25-links-close", true);
    }
}

pub(crate) fn saved_reader(s: &State) -> bool {
    s.live.links.saved.as_ref().is_some_and(|(owner, _)| owner.current(s))
}

pub(crate) fn can_toggle_reader(s: &State) -> bool {
    available(s) && (active(s) || saved_reader(s) || has_links(s))
}

pub(crate) fn toggle_reader(s: &mut State, tx: &mut Tx) {
    if !can_toggle_reader(s) {
        return;
    }
    if matches!(s.live.links.open, Some((_, Panel::Reader(_)))) {
        close(s, tx);
    } else if let Some(reader) = take_reader(s) {
        let origin = match take_panel(s, tx) {
            Some((origin, _)) => origin,
            None => origin(s, tx),
        };
        focus_tab(&reader, tx, DOCUMENT);
        s.live.links.open = Some((origin, Panel::Reader(reader)));
    } else {
        toggle(s, tx);
    }
}

fn with_entry<T>(s: &State, id: Which, use_link: impl FnOnce(&str, &Link) -> T) -> Option<T> {
    with_row(s, id.0, |source, links| {
        links.get(id.1).map(|link| use_link(source, link))
    })
    .flatten()
}

fn pick(s: &mut State, tx: &mut Tx, id: Which, expected: &Link) {
    if !available(s) {
        return;
    }
    let entry = with_entry(s, id, |source, link| {
        (link == expected).then(|| (Rc::from(source), link.clone()))
    })
    .flatten();
    if let Some((source, link)) = entry {
        show(s, tx, link, Some(source));
    }
}

fn show(s: &mut State, tx: &mut Tx, link: Link, source: Option<Rc<str>>) {
    let (origin, mut reader) = match take_panel(s, tx) {
        Some((origin, Panel::Reader(reader))) => (origin, reader),
        Some((origin, Panel::Hints(_))) => (origin, take_reader(s).unwrap_or_else(Reader::new)),
        None => (origin(s, tx), take_reader(s).unwrap_or_else(Reader::new)),
    };
    reader.select(link, source);
    focus_tab(&reader, tx, DOCUMENT);
    s.live.links.open = Some((origin, Panel::Reader(reader)));
}

pub(crate) fn open(s: &mut State, tx: &mut Tx, url: &str, title: &str) {
    if !available(s) {
        return;
    }
    let Some(address) = Address::parse(url) else {
        return;
    };
    // Inline focus identifies the pressed message, even when an older turn used the same URL.
    let active_line = tx.focused_path().and_then(|path| {
        path.split('/')
            .find_map(|part| part.strip_prefix("line-")?.parse::<usize>().ok())
    });
    let find = |(body, links): (&str, &[Link])| {
        links
            .iter()
            .find(|link| link.address == address)
            .map(|link| (Rc::<str>::from(body), link.clone()))
    };
    let found = active_line
        .and_then(|i| with_row(s, Row::Mounted(i), |body, links| find((body, links))))
        .flatten();
    if let Some((source, link)) = found {
        show(s, tx, link, Some(source));
    } else {
        let title = if title.is_empty() || title == url {
            address.as_str()
        } else {
            title
        };
        let title = title.to_owned();
        show(s, tx, Link { address, title }, None);
    }
}

pub(crate) fn open_source(s: &mut State, tx: &mut Tx, url: &str, title: String, source: Rc<str>) {
    if available(s)
        && let Some(address) = Address::parse(url)
    {
        let title = if title.is_empty() || title == url {
            address.as_str().into()
        } else {
            title
        };
        show(s, tx, Link { address, title }, Some(source));
    }
}

fn letter(key: &Key) -> Option<char> {
    let value = match key {
        Key::Command(c) => *c,
        Key::Text(t) if t.len() == 1 => t.as_bytes()[0] as char,
        _ => return None,
    };
    let value = value.to_ascii_lowercase();
    value.is_ascii_lowercase().then_some(value)
}

fn tag_width(count: usize) -> usize {
    if count <= 26 {
        1
    } else {
        ((count - 1).ilog(26) + 1) as usize
    }
}

fn tag(index: usize, count: usize) -> String {
    let width = tag_width(count);
    let mut index = index;
    let mut chars = Vec::with_capacity(width);
    for _ in 0..width {
        chars.push((b'a' + (index % 26) as u8) as char);
        index /= 26;
    }
    chars.into_iter().rev().collect()
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    let m = event.mods;
    if m.alt && !m.ctrl && !m.shift && !m.logo && letter(&event.key) == Some('o') {
        if !available(s) {
            return false;
        }
        if !tx.key_repeat() {
            toggle(s, tx);
        }
        return true;
    }
    if m.ctrl || m.alt || m.shift || m.logo || !available(s) {
        return false;
    }
    let Some((origin, Panel::Hints(hints))) = s.live.links.open.as_mut() else {
        return false;
    };
    if origin.owner.binding != s.live.binding || origin.owner.surface != s.live.surface {
        return false;
    }
    let Some(c) = letter(&event.key) else {
        return false;
    };
    if tx.key_repeat() {
        return true;
    }
    hints.typed.push(c);
    let remaining = tag_width(hints.tags.len()) - hints.typed.len();
    let prefix = hints
        .typed
        .bytes()
        .fold(0, |n, b| n * 26 + usize::from(b - b'a'));
    if remaining == 0 {
        hints.typed.clear();
        if let Some((id, links)) = hints.tags.get(prefix) {
            let id = *id;
            let links = Rc::clone(links);
            pick(s, tx, id, &links[id.1]);
        }
    } else if prefix * 26usize.pow(remaining as u32) >= hints.tags.len() {
        hints.typed.clear();
    }
    true
}

fn visible(s: &State, id: Which) -> bool {
    s.live
        .links
        .visible
        .range((id, 0)..=(id, usize::MAX))
        .next()
        .is_some()
}

fn visibility(s: &mut State, key: (Which, usize), shown: bool, tx: &mut Tx) {
    let links = &mut s.live.links;
    let changed = if shown {
        links.visible.insert(key)
    } else {
        links.visible.remove(&key)
    };
    // 提示栏会缩短正文视口。滚出视口的链接须能从历史列表打开。
    if changed && matches!(links.open, Some((_, Panel::Hints(_)))) {
        tx.instant();
    } else {
        tx.live_only();
    }
}

fn observed(item: El, id: Which, ordinal: usize) -> El {
    let key = (id, ordinal);
    item.on_intersection(
        IntersectionSpec::new().root("stream").threshold(0.98),
        move |s: &mut State, hit, tx| visibility(s, key, hit.intersection_ratio >= 0.98, tx),
    )
    .on_unmount(move |s: &mut State, tx| visibility(s, key, false, tx))
}

fn hint_for(s: &State, id: Which, link: &Link) -> Option<String> {
    let Some((_, Panel::Hints(hints))) = &s.live.links.open else {
        return None;
    };
    hints.label(id, link)
}

pub(crate) fn decorate(s: &State, i: usize, md: Markdown) -> Markdown {
    let Some(links) = surface::message_link_refs(s, i).filter(|links| !links.is_empty()) else {
        return md;
    };
    decorate_row(
        s,
        Row::Mounted(i),
        format!("line-{i}"),
        Rc::clone(links),
        md,
    )
}

pub(crate) fn decorate_archive(s: &State, i: usize, md: Markdown) -> Markdown {
    let Some(row) = archive(s).and_then(|a| a.rows.get(&i)) else {
        return md;
    };
    decorate_row(
        s,
        Row::Archived(i),
        row.key.clone(),
        Rc::clone(&row.links),
        md,
    )
}

fn decorate_row(s: &State, row: Row, scope: String, links: Rc<[Link]>, md: Markdown) -> Markdown {
    let dark = s.ui.dark;
    let p = palette(dark);
    let labels = match s.live.links.open {
        Some((_, Panel::Hints(_))) => links
            .iter()
            .enumerate()
            .map(|(j, link)| hint_for(s, Which(row, j), link))
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let ordinal = Cell::new(0usize);
    md.on_link_tx(move |s: &mut State, url, tx| {
        if !available(s) {
            return;
        }
        let Some(address) = Address::parse(url) else {
            return;
        };
        let found = with_row(s, row, |source, links| {
            links
                .iter()
                .find(|link| link.address == address)
                .map(|link| (Rc::from(source), link.clone()))
        })
        .flatten();
        if let Some((source, link)) = found {
            let returning = !active(s);
            show(s, tx, link, Some(source));
            if returning && let Some((origin, _)) = s.live.links.open.as_mut() {
                origin.focus = Some(ReturnFocus::Link(scope.clone(), url.to_owned()));
            }
        } else {
            open(s, tx, url, "");
        }
    })
    .on_link_key(("m25-transcript-link", row))
    .on_inline_text(move |ctx, _| {
        let mut decorated = InlineDecorations::new();
        for (_, end, url) in ctx.links() {
            let Some(address) = Address::parse(url) else {
                continue;
            };
            let Some(j) = links.iter().position(|link| link.address == address) else {
                continue;
            };
            let n = ordinal.get();
            ordinal.set(n + 1);
            let id = Which(row, j);
            let marker = match labels.get(j).and_then(Option::as_deref) {
                Some(value) => keycap(p, value),
                None => glyph("link", 11., p.cyan),
            };
            let marker = el()
                .key(format!("m25-inline-{n}"))
                .size(23., 16.)
                .center()
                .child(marker);
            decorated = decorated.with_box_at(
                *end,
                InlineBox::new(23., 16.)
                    .align(InlineAlign::TextCenter)
                    .keep_with_prev(true),
                observed(marker, id, n),
            );
        }
        decorated
    })
}

pub(in crate::live) fn message_links(s: &State, i: usize) -> Option<El> {
    buttons_for(s, Row::Mounted(i), surface::message_link_refs(s, i)?)
}

pub(crate) fn archived_message_links(s: &State, i: usize) -> Option<El> {
    buttons_for(s, Row::Archived(i), &archive(s)?.rows.get(&i)?.links)
}

fn buttons_for(s: &State, source: Row, links: &[Link]) -> Option<El> {
    if links.is_empty() {
        return None;
    }
    let p = palette(s.ui.dark);
    let enabled = available(s);
    let mut list = col().key("message-links").w_full().pt(3.).gap(2.);
    for (j, link) in links.iter().enumerate() {
        let id = Which(source, j);
        let key = format!("m25-link-{}-{j}", source.key());
        let hint = hint_for(s, id, link);
        let start = if let Some(hint) = hint {
            keycap(p, &hint)
        } else {
            glyph("link", 12., p.cyan)
        };
        let button = action(
            s,
            row().key(key).h(24.).px(2.).gap(5.).center_y().radius(6.),
            link.address.as_str(),
        )
        .disabled(!enabled)
        .opacity(if enabled { 1. } else { 0.48 })
        .child(el().size(20., 20.).center().child(start))
        .child(
            label(link.title.as_str(), 14., 400., p.cyan)
                .min_w(0.)
                .max_lines(1)
                .truncate_fade(),
        );
        list = list.child(observed(bound_link(button, id, link), id, 0));
    }
    Some(list)
}

fn keycap(p: Palette, value: &str) -> El {
    row()
        .h(18.)
        .min_w(18.)
        .px(4.)
        .center()
        .radius(4.)
        .fill(p.cyan)
        .child(mono(value, 11., 700., p.cta_ink))
}

fn mono(value: impl Into<String>, size: f32, weight: f32, color: Color) -> El {
    text(value.into())
        .font(font(size, weight).family(Family::Named(MONO)))
        .color(color)
}

fn button(s: &State, key: &str, title: &str, selected: bool) -> El {
    let p = palette(s.ui.dark);
    action(s, row().key(key).h(26.).px(7.).center().radius(6.), title)
        .fill(if selected {
            p.control
        } else {
            Color::TRANSPARENT
        })
        .child(label(
            title,
            12.,
            400.,
            if selected { p.ink } else { p.secondary },
        ))
}

fn icon(s: &State, key: &str, name: &str, title: &str, enabled: bool) -> El {
    let p = palette(s.ui.dark);
    action(s, row().key(key).size(26., 26.).center().radius(6.), title)
        .label(title)
        .disabled(!enabled)
        .opacity(if enabled { 1. } else { 0.48 })
        .child(glyph(name, 14., p.secondary))
}

pub(crate) fn trigger(s: &State) -> El {
    let p = palette(s.ui.dark);
    let enabled = available(s) && has_links(s);
    let expanded = hinting(s);
    let mut control = action(
        s,
        row()
            .key(TRIGGER)
            .h(26.)
            .px(7.)
            .gap(5.)
            .center_y()
            .radius(6.)
            .fill(if expanded {
                p.control
            } else {
                Color::TRANSPARENT
            }),
        "查看链接 (Alt+O)",
    )
    .preserve_focus_on_press(true)
    .label("链接")
    .disabled(!enabled)
    .opacity(if enabled { 1. } else { 0.48 })
    .keeps_text_selection()
    .focus_ring(2., 1., p.cyan)
    .press(p.control)
    .child(glyph("link", 12., if expanded { p.ink } else { p.secondary }))
    .child(label("链接", 12., 400., if expanded { p.ink } else { p.secondary }));
    if s.ui.stage() > 450. {
        control = control.child(
            mono("Alt+O", 10., 400., p.muted)
                .px(4.)
                .radius(3.)
                .border(1., p.line),
        );
    }
    control.on_press(toggle)
}

fn bound_link(button: El, id: Which, link: &Link) -> El {
    let expected = link.clone();
    dock::bound_press(
        button,
        &format!("m25-link-{}-{}:{}", id.0.key(), id.1, link.address.as_str()),
        move |s, tx, _| pick(s, tx, id, &expected),
    )
}

fn history(s: &State, hints: Option<&Hints>, height: f32) -> El {
    let entries: Rc<[Which]> = catalog(s)
        .rev()
        .flat_map(|(i, links)| (0..links.len()).map(move |j| Which(i, j)))
        .filter(|&id| hints.is_none() || !visible(s, id))
        .collect();
    let p = palette(s.ui.dark);
    if entries.is_empty() {
        let note = if hints.is_some() {
            "全部链接都在当前屏幕。"
        } else {
            "没有链接。"
        };
        return label(note, 12., 400., p.muted).py(4.);
    }
    const ROW_HEIGHT: f32 = 29.;
    let height = height.min(ROW_HEIGHT * entries.len() as f32);
    let version = rune::memo::digest(&(&*entries, surface::reading_content_version(s)));
    let keys = Rc::clone(&entries);
    let list = col()
        .key("m25-history-rows")
        .w_full()
        .growth(rune::GrowthSpec::default())
        .virtual_rows_key_with(
            entries.len(),
            ROW_HEIGHT,
            move |_: &State, i, emit| {
                let Which(a, b) = keys[i];
                emit(&format!("m25-history-{}-{b}", a.key()));
            },
            move |s: &State, index| {
                let id = entries[index];
                with_entry(s, id, |_, link| {
                    let p = palette(s.ui.dark);
                    let i = match id.0 {
                        Row::Archived(i) => i,
                        Row::Mounted(i) => i + archive(s).map_or(0, |a| a.count),
                    };
                    let button = action(
                        s,
                        row()
                            .key("history-link")
                            .w_full()
                            .h(ROW_HEIGHT)
                            .px(6.)
                            .center_y()
                            .gap(8.)
                            .radius(6.),
                        link.address.as_str(),
                    )
                    .child(match hint_for(s, id, link) {
                        Some(value) => keycap(p, &value),
                        None => glyph("link", 14., p.secondary),
                    })
                    .child(
                        label(link.title.as_str(), 12., 400., p.secondary)
                            .grow(1.)
                            .shrink()
                            .min_w(0.)
                            .max_lines(1)
                            .truncate_fade(),
                    )
                    .child(mono(format!("#{}", i + 1), 10., 400., p.muted));
                    col()
                        .h(ROW_HEIGHT)
                        .w_full()
                        .child(bound_link(button, id, link))
                })
                .unwrap_or_else(|| el().h(ROW_HEIGHT).inert())
            },
        )
        .virtual_rows_version(version);
    col()
        .key("m25-links-history")
        .w_full()
        .h(height)
        .focusable(true)
        .scroll(ScrollSpec::default())
        .child(list)
}

fn escape(s: &mut State, tx: &mut Tx) {
    if let Some((_, Panel::Reader(reader))) = s.live.links.open.as_mut() {
        if let Some(popup) = reader.popup.take() {
            reader.webview_error = None;
            tx.focus(
                match popup {
                    Popup::History => "m25-link-add",
                    Popup::Contents => "m25-link-toc",
                    Popup::External | Popup::Failed => "m25-link-external",
                },
                true,
            );
            return;
        }
        if reader.expanded && s.ui.stage() > NARROW {
            reader.expanded = false;
            tx.focus("m25-link-expand", true);
            return;
        }
    }
    close(s, tx);
}

pub(crate) enum Placement {
    Header(El),
    Overlay(El),
}

pub(crate) fn panel(s: &State) -> Option<Placement> {
    let (origin, panel) = s.live.links.open.as_ref()?;
    if !origin.owner.current(s) || !available(s) {
        return None;
    }
    let p = palette(s.ui.dark);
    let stage = s.ui.stage();
    let dialog = |pane: El| {
        pane.key(SCOPE)
            .frame_motion(rune::Anim::INSTANT)
            .role("dialog")
            .modal_tx(false, escape)
            .modal_scope("body")
            .key_layer(key)
    };
    Some(match panel {
        Panel::Hints(hints) => {
            let tip = if hints.typed.is_empty() {
                "按字母打开链接"
            } else {
                hints.typed.as_str()
            };
            let header = col()
                .w_full()
                .items_center()
                .fill(p.chrome.alpha(0.74))
                .label("历史链接")
                .child(
                    col()
                        .w(stage.min(868.))
                        .px((s.ui.width * 0.02).clamp(10., 24.))
                        .pb(4.)
                        .child(
                            row()
                                .w_full()
                                .h(34.)
                                .center_y()
                                .gap(8.)
                                .child(label("历史链接", 12., 650., p.ink))
                                .child(
                                    label(tip, 11., 400., p.muted)
                                        .grow(1.)
                                        .shrink()
                                        .min_w(0.)
                                        .truncate(),
                                )
                                .child(
                                    icon(s, "m25-links-close", "close", "退出链接提示 (Esc)", true)
                                        .focus_ring(2., 1., p.cyan)
                                        .on_press(close),
                                ),
                        )
                        .child(history(s, Some(hints), (s.ui.height * 0.23).min(146.))),
                )
                .child(el().h(1.).w_full().fill(p.line).inert());
            Placement::Header(dialog(header))
        }
        Panel::Reader(reader) => Placement::Overlay(dialog(drawer(s, p, reader, stage))),
    })
}

fn reader(s: &mut State) -> Option<&mut Reader> {
    let (origin, Panel::Reader(_)) = s.live.links.open.as_ref()? else {
        return None;
    };
    if !origin.owner.current(s) || !available(s) {
        return None;
    }
    let (_, Panel::Reader(reader)) = s.live.links.open.as_mut()? else {
        return None;
    };
    Some(reader)
}

fn focus_tab(reader: &Reader, tx: &mut Tx, focus: &str) {
    let tab = reader.current();
    let [x, y] = tab.offsets[tab.raw as usize];
    tx.focus(focus, true);
    tx.scroll_into_view_in("m25-tabs-scroll", format!("m25-tab-{}", tab.id));
    tx.scroll_to_instant(DOCUMENT, x, y);
}

fn switch(s: &mut State, tx: &mut Tx, id: usize) {
    let Some(reader) = reader(s) else { return };
    if let Some(index) = reader.tabs.iter().position(|tab| tab.id == id) {
        reader.active = index;
        reader.popup = None;
        reader.webview_error = None;
        let show_web = reader.current().webview;
        focus_tab(reader, tx, &format!("m25-tab-{id}"));
        if !show_web {
            hide_webview(s);
        }
    }
}

fn adjacent(s: &mut State, tx: &mut Tx, delta: isize) {
    let Some(reader) = reader(s) else { return };
    if let Some(index) = reader
        .active
        .checked_add_signed(delta)
        .filter(|&i| i < reader.tabs.len())
    {
        reader.active = index;
        reader.popup = None;
        reader.webview_error = None;
        let show_web = reader.current().webview;
        focus_tab(reader, tx, &format!("m25-tab-{}", reader.current().id));
        if !show_web {
            hide_webview(s);
        }
    }
}

fn close_tab(s: &mut State, tx: &mut Tx, id: usize) {
    let Some(reader) = reader(s) else { return };
    let Some(index) = reader.tabs.iter().position(|tab| tab.id == id) else {
        return;
    };
    reader.tabs.remove(index);
    if reader.tabs.is_empty() {
        close(s, tx);
        return;
    }
    if index < reader.active {
        reader.active -= 1;
    }
    reader.active = reader.active.min(reader.tabs.len() - 1);
    reader.popup = None;
    reader.webview_error = None;
    let has_web = reader.tabs.iter().any(|tab| tab.webview);
    let current_web = reader.current().webview;
    focus_tab(reader, tx, &format!("m25-tab-{}", reader.current().id));
    if !has_web {
        drop_webview(s);
    } else if !current_web {
        hide_webview(s);
    }
}

fn mode(s: &mut State, tx: &mut Tx, raw: bool) {
    let Some(reader) = reader(s) else { return };
    let tab = &mut reader.tabs[reader.active];
    if raw && tab.source.is_none() {
        return;
    }
    tab.webview = false;
    tab.raw = raw;
    reader.popup = None;
    reader.webview_error = None;
    focus_tab(
        reader,
        tx,
        if raw {
            "m25-link-raw"
        } else {
            "m25-link-preview"
        },
    );
    hide_webview(s);
}

fn popup(s: &mut State, tx: &mut Tx, next: Popup, target: &str) {
    let Some(reader) = reader(s) else { return };
    if reader.popup == Some(next) {
        escape(s, tx);
        return;
    }
    reader.popup = Some(next);
    if next != Popup::Failed {
        reader.webview_error = None;
    }
    tx.focus(target, true);
    hide_webview(s);
}

fn directory(source: &str) -> impl Iterator<Item = (usize, u8, String)> {
    let blocks = parse_cached(source);
    (0..blocks.len()).filter_map(move |i| {
        if let Block::Heading(level, heading) = &blocks[i]
            && !heading.text.trim().is_empty()
        {
            Some((i, *level, heading.text.clone()))
        } else {
            None
        }
    })
}

fn drawer_limit(stage: f32) -> f32 {
    (stage - 84.).max(MIN_DRAWER)
}

fn width(reader: &Reader, stage: f32) -> f32 {
    if reader.expanded || stage <= NARROW {
        stage
    } else {
        reader
            .width
            .unwrap_or((stage * 0.76).clamp(390., 930.))
            .clamp(MIN_DRAWER, drawer_limit(stage))
    }
}

fn resize(p: Palette) -> El {
    el().key("m25-link-resize")
        .absolute(-webview::RESIZE_INSET, 0.)
        .w(webview::RESIZE_INSET * 2.)
        .h_full()
        .focusable(true)
        .focus_ring(2., -2., p.cyan)
        .role("separator")
        .label("调整阅读抽屉宽度")
        .help("拖动调整宽度，双击还原")
        .cursor(Cursor::ResizeEw)
        .center()
        .hover_group()
        .child(el().w(2.).h_full().group_fill(p.cyan).inert())
        .on_drag(|s: &mut State, d: &mut Drag, _: &mut Tx| {
            let stage = s.ui.stage();
            let Some(reader) = reader(s) else { return };
            match d.phase {
                Phase::Down => d.data = width(reader, stage),
                Phase::Move => {
                    reader.width = Some((d.data - d.dx).clamp(MIN_DRAWER, drawer_limit(stage)))
                }
                Phase::Up if d.cancelled => {
                    reader.width = Some(d.data.clamp(MIN_DRAWER, drawer_limit(stage)))
                }
                Phase::Up if d.clicks == 2 && d.dx.abs() < 4. => reader.width = None,
                Phase::Up => (),
            }
        })
        .on_key_preview(|s: &mut State, event, _| {
            if event.mods.alt || event.mods.ctrl || event.mods.logo {
                return false;
            }
            let stage = s.ui.stage();
            let Some(reader) = reader(s) else {
                return false;
            };
            let w = width(reader, stage);
            reader.width = match event.key {
                Key::Left => Some((w + 24.).min(drawer_limit(stage))),
                Key::Right => Some((w - 24.).max(MIN_DRAWER)),
                Key::Home => Some(MIN_DRAWER),
                Key::End => Some(drawer_limit(stage)),
                Key::Enter => None,
                _ => return false,
            };
            true
        })
}

fn drawer(s: &State, p: Palette, reader: &Reader, stage: f32) -> El {
    let w = width(reader, stage);
    let narrow = stage <= NARROW;
    let tab = reader.current();
    let mut tabs = row().key("m25-link-tabs").gap(4.).center_y();
    for (index, tab) in reader.tabs.iter().enumerate() {
        let id = tab.id;
        let selected = index == reader.active;
        tabs = tabs.child(
            row()
                .key(format!("m25-tab-wrap-{id}"))
                .h(27.)
                .max_w(if w <= 455. { 165. } else { 210. })
                .center_y()
                .radius(14.)
                .fill(if selected {
                    p.control
                } else {
                    Color::TRANSPARENT
                })
                .child(
                    action(
                        s,
                        row()
                            .key(format!("m25-tab-{id}"))
                            .grow(1.)
                            .shrink()
                            .min_w(0.)
                            .h(27.)
                            .pl(9.)
                            .pr(8.)
                            .center_y()
                            .gap(5.)
                            .radius(14.),
                        tab.link.title.as_str(),
                    )
                    .label(tab.link.title.as_str())
                    .child(glyph("file-text", 13., p.cyan))
                    .child(
                        label(
                            tab.link.title.as_str(),
                            12.,
                            400.,
                            if selected { p.ink } else { p.secondary },
                        )
                        .shrink()
                        .min_w(0.)
                        .max_lines(1)
                        .truncate_fade(),
                    )
                    .on_press(move |s: &mut State, tx: &mut Tx| switch(s, tx, id))
                    .on_key_preview(move |s: &mut State, event, tx| {
                        if event.mods.alt || event.mods.ctrl || event.mods.logo || event.mods.shift
                        {
                            return false;
                        }
                        match event.key {
                            Key::Delete => close_tab(s, tx, id),
                            Key::Left => adjacent(s, tx, -1),
                            Key::Right => adjacent(s, tx, 1),
                            _ => return false,
                        }
                        true
                    }),
                )
                .child(
                    icon(
                        s,
                        &format!("m25-tab-close-{id}"),
                        "close",
                        "关闭此页签",
                        true,
                    )
                    .size(21., 21.)
                    .mr(3.)
                    .radius(11.)
                    .on_press(move |s: &mut State, tx: &mut Tx| close_tab(s, tx, id)),
                ),
        );
    }
    let top = row()
        .w_full()
        .h(44.)
        .window_drag()
        .pl(8.)
        .pr(crate::shell::caption_span(s) + 10.)
        .gap(3.)
        .center_y()
        .fill(p.chrome.alpha(0.86))
        .backdrop_blur(16.)
        .child(
            el().key("m25-tabs-scroll")
                .shrink()
                .min_w(0.)
                .scroll_x()
                .scroll_x_wheel(true)
                .child(tabs),
        )
        .child(
            icon(
                s,
                "m25-link-add",
                "plus",
                "从历史链接打开页签",
                catalog(s).any(|(_, links)| !links.is_empty()),
            )
            .on_press(|s: &mut State, tx: &mut Tx| {
                popup(s, tx, Popup::History, "m25-link-popup-close")
            }),
        )
        .child(el().grow(1.).min_w(0.))
        .child(
            icon(
                s,
                "m25-link-prev",
                "chevron-left",
                "上一个页签 (Alt+←)",
                reader.active > 0,
            )
            .on_press(|s: &mut State, tx: &mut Tx| adjacent(s, tx, -1)),
        )
        .child(
            icon(
                s,
                "m25-link-next",
                "chevron-right",
                "下一个页签 (Alt+→)",
                reader.active + 1 < reader.tabs.len(),
            )
            .on_press(|s: &mut State, tx: &mut Tx| adjacent(s, tx, 1)),
        )
        .children((!narrow).then(|| {
            icon(
                s,
                "m25-link-expand",
                if reader.expanded {
                    "restore"
                } else {
                    "maximize"
                },
                if reader.expanded {
                    "还原抽屉大小"
                } else {
                    "放大阅读抽屉"
                },
                true,
            )
            .on_press(|s: &mut State| {
                if s.ui.stage() > NARROW
                    && let Some(reader) = self::reader(s)
                {
                    reader.expanded = !reader.expanded;
                }
            })
        }))
        .child(icon(s, "m25-link-close", "close", "关闭阅读抽屉 (Esc)", true).on_press(close));
    let has_headings = !tab.raw
        && tab.source.as_deref().is_some_and(|src| {
            parse_cached(src).iter().any(
            |block| matches!(block, Block::Heading(_, heading) if !heading.text.trim().is_empty()),
        )
        });
    let mut path = row()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .gap(5.)
        .center_y()
        .help(tab.link.address.as_str());
    if w > 570.
        && let Some(host) = tab.link.address.0.host_str()
    {
        path = path
            .child(
                label(host, 12., 400., p.secondary)
                    .max_w_frac(0.48)
                    .truncate(),
            )
            .child(glyph("chevron-right", 12., p.faint));
    }
    let controls = row()
        .w_full()
        .h(40.)
        .pl(if w <= 455. { 7. } else { 12. })
        .pr(if w <= 455. { 4. } else { 8. })
        .gap(if w <= 455. { 1. } else { 3. })
        .center_y()
        .fill(p.popover)
        .child(
            path.child(glyph("file-text", 13., p.cyan)).child(
                label(tab.link.title.as_str(), 12., 400., p.ink)
                    .shrink()
                    .min_w(0.)
                    .truncate(),
            ),
        )
        .child(
            row()
                .px(2.)
                .py(2.)
                .gap(1.)
                .center_y()
                .radius(7.)
                .border(1., p.line)
                .child(
                    button(s, "m25-link-preview", "预览", !tab.raw && !tab.webview)
                        .h(22.)
                        .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, false)),
                )
                .child(
                    button(s, "m25-link-raw", "原文", tab.raw && !tab.webview)
                        .h(22.)
                        .disabled(tab.source.is_none())
                        .opacity(if tab.source.is_some() { 1. } else { 0.48 })
                        .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, true)),
                )
                .children(tab.webview.then(|| {
                    button(s, "m25-link-webview-badge", "网页", true)
                        .h(22.)
                        .disabled(true)
                })),
        )
        .child(
            icon(s, "m25-link-toc", "overview", "目录", has_headings).on_press(
                |s: &mut State, tx: &mut Tx| popup(s, tx, Popup::Contents, "m25-link-popup-close"),
            ),
        )
        .child(
            icon(
                s,
                "m25-link-external",
                "external-link",
                "打开外部链接（抽屉或系统浏览器）",
                cfg!(windows),
            )
            .on_press(|s: &mut State, tx: &mut Tx| {
                popup(s, tx, Popup::External, "m25-link-cancel-external")
            }),
        );
    let id = tab.id;
    let is_raw = tab.raw;
    let document = col()
        .key(DOCUMENT)
        .w_full()
        .grow(1.)
        .shrink()
        .min_h(0.)
        .items_center()
        .fill(p.popover)
        .focusable(true)
        .focus_ring(1., -2., p.cyan)
        .role("document")
        .label("阅读内容")
        .scroll(ScrollSpec::default())
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            if let Some(reader) = self::reader(s)
                && let Some(tab) = reader.tabs.iter_mut().find(|tab| tab.id == id)
            {
                tab.offsets[is_raw as usize] = pos.offset;
            }
            tx.live_only();
        })
        .child(document_body(s, p, tab, w));
    let mut drawer = col()
        .absolute(s.ui.width - w, 0.)
        .w(w)
        .h_full()
        .label("阅读抽屉")
        .on_key_preview(|s: &mut State, event, tx| {
            if !event.mods.alt
                || event.mods.ctrl
                || event.mods.logo
                || event.mods.shift
                || tx.key_repeat()
            {
                return false;
            }
            match event.key {
                Key::Left => adjacent(s, tx, -1),
                Key::Right => adjacent(s, tx, 1),
                _ => return false,
            }
            true
        })
        .child(top)
        .child(el().h(1.).w_full().fill(p.line))
        .child(controls)
        .child(el().h(1.).w_full().fill(p.line))
        .child(document);
    if !narrow && !reader.expanded {
        drawer = drawer.child(resize(p));
    }
    if let Some(popup) = reader.popup {
        drawer = drawer.child(popup_view(s, p, tab, popup, w));
    }
    drawer
}

fn document_body(s: &State, p: Palette, tab: &Tab, w: f32) -> El {
    let (h1, h2) = if w <= 455. { (21., 18.) } else { (23., 20.) };
    let mut body = col()
        .w_full()
        .max_w(960.)
        .px(if tab.raw {
            16.
        } else {
            (s.ui.width * 0.0215).clamp(16., 28.)
        })
        .pt(if tab.raw { 18. } else { 24. })
        .pb(if tab.raw { 32. } else { 34. })
        .gap(10.);
    if tab.webview {
        let (title, detail) = match s.live.links.webview.as_ref().map(webview::Host::status) {
            Some(webview::Status::Loading(url)) => (
                "正在隔离视图中加载网页…".to_owned(),
                url,
            ),
            Some(webview::Status::Ready(url)) => (
                "隔离网页视图已就绪".to_owned(),
                url,
            ),
            Some(webview::Status::Blocked(url)) => (
                "已拦截不安全的跳转地址".to_owned(),
                url,
            ),
            Some(webview::Status::Failed(reason)) => (
                "内嵌网页未能加载".to_owned(),
                reason,
            ),
            Some(webview::Status::Idle) | None => (
                "内嵌网页视图已暂停".to_owned(),
                tab.link.address.as_str().to_owned(),
            ),
        };
        return body
            .child(label(title, h1, 700., p.ink).wrap_anywhere())
            .child(
                label(detail, 13., 450., p.secondary)
                    .wrap_anywhere()
                    .selectable(true),
            )
            .child(
                label("该视图使用独立临时目录，不暴露宿主 IPC、凭据或本地文件。", 12., 400., p.muted)
                    .wrap(),
            )
            .child(
                row()
                    .gap(6.)
                    .pt(6.)
                    .child(
                        button(s, "m25-link-exit-webview", "返回预览", false)
                            .on_press(|s: &mut State, tx: &mut Tx| mode(s, tx, false)),
                    )
                    .child(
                        button(s, "m25-link-webview-browser", "在系统浏览器打开", true)
                            .on_press(open_current_in_browser),
                    ),
            );
    }
    let Some(source) = tab.source.as_deref() else {
        return body
            .child(label(tab.link.title.as_str(), h1, 700., p.ink).wrap_anywhere())
            .child(
                label(tab.link.address.as_str(), 13., 450., p.secondary)
                    .wrap_anywhere()
                    .selectable(true),
            )
            .child(label("尚未访问网页。可在抽屉隔离视图或系统浏览器打开。", 14., 400., p.muted).wrap());
    };
    body = body.child(label("链接所在的会话消息 · 离线", 12., 500., p.muted));
    if tab.raw {
        body.child(
            text(source)
                .font(font(12., 400.).family(Family::Named(MONO)).lh(20.4))
                .color(p.ink)
                .wrap_anywhere()
                .selectable(true),
        )
    } else {
        let source = Rc::clone(tab.source.as_ref().unwrap());
        let style = MarkdownStyle::neutral(s.ui.dark)
            .body_font(font(14., 400.).lh(21.7))
            .text(p.ink)
            .muted(p.muted)
            .link(p.cyan)
            .heading_font(1, font(h1, 700.).lh(h1 * 1.35))
            .heading_font(2, font(h2, 700.).lh(h2 * 1.4))
            .heading_margin(1, 0., 10.)
            .heading_margin(2, 35., 10.)
            .paragraph_margin(0., 10.)
            .list(19., 3.)
            .list_markers_outside(true)
            .quote(p.cyan, 3., 13., p.ink)
            .inline_code_bg(p.control)
            .inline_code_text(p.secondary)
            .inline_code_font(0.87, 400.)
            .code_block(p.chrome, p.line)
            .code_block_padding(11., 9.)
            .code_block_radius(7.);
        body.child(
            Markdown::new(source.as_ref())
                .key("m25-source")
                .selectable(true)
                .copy_source(true)
                .link_menu(false)
                .link_targets(allowed)
                .on_link_tx(move |s: &mut State, url, tx| {
                    if !available(s) {
                        return;
                    }
                    let Some(address) = Address::parse(url) else {
                        return;
                    };
                    let link = extract(&source)
                        .iter()
                        .find(|link| link.address == address)
                        .cloned()
                        .unwrap_or_else(|| Link {
                            title: address.as_str().into(),
                            address,
                        });
                    show(s, tx, link, Some(Rc::clone(&source)));
                })
                .render(&style),
        )
    }
}

fn popup_view(s: &State, p: Palette, tab: &Tab, popup: Popup, w: f32) -> El {
    let show_history = popup == Popup::History;
    let width = (w - 16.).min(match popup {
        Popup::History | Popup::Contents => 260.,
        Popup::External | Popup::Failed => 392.,
    });
    let head = match popup {
        Popup::History => "打开历史链接",
        Popup::Contents => "目录",
        Popup::External => "打开外部链接？",
        Popup::Failed => {
            if matches!(
                s.live.links.open.as_ref(),
                Some((_, Panel::Reader(Reader { webview_error: Some(_), .. })))
            ) {
                "未能打开内嵌网页"
            } else {
                "未能打开系统浏览器"
            }
        }
    };
    let close_key = if matches!(popup, Popup::External | Popup::Failed) {
        "m25-link-cancel-external"
    } else {
        "m25-link-popup-close"
    };
    let pane = col()
        .key("m25-link-popup")
        .absolute(
            if show_history { 8. } else { w - width - 8. },
            if show_history { 39. } else { 82. },
        )
        .w(width)
        .px(6.)
        .pb(6.)
        .role("dialog")
        .label(head)
        .modal_tx(false, escape)
        .modal_scope(SCOPE);
    let pane = if matches!(popup, Popup::External | Popup::Failed) {
        // 确认目标不能与背后另一个地址混在一起。
        pane.radius(10.)
            .fill(p.popover.alpha(1.))
            .border(1., p.border)
    } else {
        glass(pane, s.ui.frost(), width, 12., Glass::Popover)
    };
    let pane = pane.child(
        row()
            .h(34.)
            .w_full()
            .px(7.)
            .center_y()
            .child(label(head, 11., 600., p.secondary).grow(1.))
            .child(icon(s, close_key, "close", "取消 (Esc)", true).on_press(escape)),
    );
    match popup {
        Popup::History => pane.child(history(s, None, (s.ui.height * 0.46).max(70.))),
        Popup::Contents => {
            let mut list = col()
                .w_full()
                .max_h((s.ui.height * 0.46).max(70.))
                .scroll(ScrollSpec::default());
            for (i, level, title) in directory(tab.source.as_deref().unwrap_or_default()) {
                list = list.child(
                    action(
                        s,
                        row()
                            .key(format!("m25-heading-{i}"))
                            .w_full()
                            .h(26.)
                            .center_y()
                            .pl(7. + 9. * f32::from(level - 1))
                            .pr(6.)
                            .gap(5.)
                            .radius(6.),
                        title.as_str(),
                    )
                    .child(glyph(
                        if level == 1 {
                            "file-text"
                        } else {
                            "chevron-right"
                        },
                        12.,
                        p.secondary,
                    ))
                    .child(
                        label(title, 12., 400., p.secondary)
                            .shrink()
                            .min_w(0.)
                            .truncate(),
                    )
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        if let Some(reader) = reader(s) {
                            reader.popup = None;
                            tx.focus(DOCUMENT, true);
                            tx.scroll_key_to(format!("m25-source/b{i}"), 12.);
                        }
                    }),
                );
            }
            pane.child(list)
        }
        Popup::External => pane
            .child(
                label(tab.link.address.as_str(), 13., 500., p.ink)
                    .wrap_anywhere()
                    .px(7.)
                    .py(6.),
            )
            .child(
                label("将访问此地址。可在右侧抽屉的隔离视图打开，或交给系统浏览器。", 12., 400., p.muted)
                    .wrap()
                    .px(7.),
            )
            .child(
                row()
                    .w_full()
                    .justify_end()
                    .gap(6.)
                    .mt(8.)
                    .child(button(s, "m25-link-deny", "取消", false).on_press(escape))
                    .child(button(s, "m25-link-confirm", "打开浏览器", false).on_press(confirm))
                    .child(
                        button(s, "m25-link-confirm-webview", "在抽屉打开", true)
                            .on_press(confirm_webview),
                    ),
            ),
        Popup::Failed => {
            let webview_err = match s.live.links.open.as_ref() {
                Some((_, Panel::Reader(r))) => r.webview_error.as_deref(),
                _ => None,
            };
            let detail = webview_err.unwrap_or("请检查是否已设置默认浏览器。");
            let mut card = pane.child(label(detail, 13., 400., p.muted).px(7.).wrap());
            if webview_err.is_some() {
                card = card.child(
                    row()
                        .w_full()
                        .justify_end()
                        .gap(6.)
                        .mt(8.)
                        .child(button(s, "m25-link-deny", "关闭", false).on_press(escape))
                        .child(
                            button(s, "m25-link-fallback-browser", "打开浏览器", true)
                                .on_press(open_current_in_browser),
                        ),
                );
            }
            card
        }
    }
}

fn accept_external(s: &mut State) -> Option<&Address> {
    let reader = reader(s)?;
    if reader.popup != Some(Popup::External) {
        return None;
    }
    reader.popup = None;
    Some(&reader.current().link.address)
}

fn open_current_in_browser(s: &mut State, tx: &mut Tx) {
    let Some(address) = reader(s).map(|r| r.current().link.address.clone()) else {
        return;
    };
    if let Some(reader) = reader(s) {
        reader.popup = None;
        reader.webview_error = None;
    }
    if launch(&address) {
        tx.focus("m25-link-external", true);
    } else if let Some(reader) = reader(s) {
        reader.popup = Some(Popup::Failed);
        tx.focus("m25-link-cancel-external", true);
    }
}

fn confirm(s: &mut State, tx: &mut Tx) {
    let Some(address) = accept_external(s) else {
        return;
    };
    if launch(address) {
        tx.focus("m25-link-external", true);
    } else if let Some(reader) = reader(s) {
        reader.popup = Some(Popup::Failed);
        tx.focus("m25-link-cancel-external", true);
    }
}

fn confirm_webview(s: &mut State, tx: &mut Tx) {
    let Some(address) = accept_external(s).cloned() else {
        return;
    };
    let Some(hwnd) = window_hwnd(s) else {
        if let Some(reader) = reader(s) {
            reader.webview_error = Some("当前窗口不支持内嵌网页视图，请在系统浏览器打开。".to_owned());
            reader.popup = Some(Popup::Failed);
            tx.focus("m25-link-cancel-external", true);
        }
        return;
    };
    let rect = {
        let stage = s.ui.stage();
        let narrow = stage <= NARROW;
        let Some((_, Panel::Reader(reader))) = s.live.links.open.as_ref() else {
            return;
        };
        let w = width(reader, stage);
        let logical =
            webview::drawer_body_rect(s.ui.width, s.ui.height, w, !narrow && !reader.expanded);
        webview::logical_to_physical(logical, webview::Host::window_dpi(hwnd))
    };
    let result = if let Some(host) = s.live.links.webview.as_mut() {
        if host.owner_hwnd() == hwnd {
            host.set_bounds(rect);
            host.navigate(address.as_str());
            host.set_visible(true);
            Ok(())
        } else {
            drop_webview(s);
            webview::Host::open(hwnd, address.as_str(), rect).map(|host| {
                s.live.links.webview = Some(host);
            })
        }
    } else {
        webview::Host::open(hwnd, address.as_str(), rect).map(|host| {
            s.live.links.webview = Some(host);
        })
    };
    match result {
        Ok(()) => {
            if let Some(reader) = reader(s) {
                let tab = &mut reader.tabs[reader.active];
                tab.webview = true;
                tab.raw = false;
                reader.webview_error = None;
                tx.focus(DOCUMENT, true);
            }
        }
        Err(reason) => {
            if let Some(reader) = reader(s) {
                reader.tabs[reader.active].webview = false;
                reader.webview_error = Some(reason);
                reader.popup = Some(Popup::Failed);
                tx.focus("m25-link-cancel-external", true);
            }
        }
    }
}

#[cfg(windows)]
fn launch(address: &Address) -> bool {
    use std::{ffi::c_void, ptr::null};
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *const c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    let verb = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
    let target = address
        .as_str()
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
    // The shell receives only the validated URL; never a command, workspace or inherited stdio.
    unsafe { ShellExecuteW(null(), verb.as_ptr(), target.as_ptr(), null(), null(), 1) > 32 }
}

#[cfg(not(windows))]
fn launch(_: &Address) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_unsafe_schemes_credentials_and_local_authorities() {
        for url in [
            "file:///C:/private",
            "\\\\host\\share",
            "local://note",
            "secret://token",
            "ipc://named-pipe",
            "javascript:alert(1)",
            "https:///example.org",
            "https://user:pass@example.org",
            "https://@example.org",
            "https://example.org@evil.org",
            "https://example.org\\@evil.org",
            "http://127.1",
            "http://0x7f000001",
            "http://10.0.0.1",
            "http://[::ffff:127.0.0.1]",
            "http://foo.localhost.",
            "http://server",
            "https://example.org/\u{202e}exe",
            "https://example.org\n",
            "https://example.org/?%61ccess_token=credential",
        ] {
            assert!(!allowed(url), "{url:?}");
        }
        assert_eq!(
            Address::parse("HTTPS://EXAMPLE.ORG:443/a?x=1#b")
                .unwrap()
                .as_str(),
            "https://example.org/a?x=1#b"
        );
    }

    #[test]
    fn extracts_real_links_in_reading_order_without_code_images_or_local_targets() {
        let links = extract(
            "# [Docs][ref]\n\n`https://inline.example`\n\n```\nhttps://fence.example\n```\n\n> https://quoted.example/a\n\n- ![Image](https://image.example)\n- [skip](file:///x)\n- [Last](https://last.example/)\n\n[ref]: https://docs.example/a",
        );
        assert_eq!(
            links
                .iter()
                .map(|link| link.address.as_str())
                .collect::<Vec<_>>(),
            [
                "https://docs.example/a",
                "https://quoted.example/a",
                "https://last.example/"
            ]
        );
        assert_eq!(links[0].title, "Docs");
    }

    #[test]
    fn first_key_is_not_a_complete_command_when_tags_need_two_letters() {
        assert_eq!(tag(0, 27), "aa");
        assert_eq!(tag(25, 27), "az");
        assert_eq!(tag(26, 27), "ba");
        #[cfg(feature = "snapshot")]
        {
            let mut rt = mounted();
            let md = (0..27)
                .map(|i| format!("[P{i}](https://example.org/p{i})"))
                .collect::<Vec<_>>()
                .join("\n\n");
            rt.update(|s, tx| {
                super::super::update(s, tx, serde_json::json!({
                    "op": "bind", "s": 2, "sf": "surface",
                    "binding": {"root": "r", "window": "main", "host": "loop", "epoch": 1},
                    "nodes": [
                        {"id": "editor", "parent": "surface", "k": "editor", "p": {"text": "", "sendable": true}},
                        {"id": "answer", "parent": "surface", "k": "col", "p": {"role": "omp.assistant"}},
                        {"id": "answer-md", "parent": "answer", "k": "md", "p": {"text": md}}
                    ]
                }));
                tx.focus("editor", true);
            });
            for _ in 0..3 {
                rt.frame(0.);
            }
            let shortcut = KeyEvent {
                key: Key::Command('o'),
                mods: rune::Mods::ALT,
            };
            rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
            rt.frame(0.);
            rt.key(KeyEvent {
                key: Key::Text("a".into()),
                mods: rune::Mods::NONE,
            });
            rt.frame(0.);
            match &rt.state.live.links.open {
                Some((_, Panel::Hints(hints))) => assert_eq!(hints.typed, "a"),
                _ => panic!("expected hints panel to remain open with buffered first letter"),
            }
        }
    }

    #[cfg(feature = "snapshot")]
    fn mounted() -> rune::Runtime<State> {
        use serde_json::json;
        let mut rt = rune::Runtime::new(
            State {
                live: super::super::Session {
                    key: "main",
                    client: true,
                    ..Default::default()
                },
                ..Default::default()
            },
            crate::view,
            (960., 760.),
            rune::Env {
                system_dark: false,
                scale: 1.,
            },
        );
        rt.update(|s, tx| {
            super::super::update(s, tx, json!({
                "op":"bind","s":1,"sf":"surface",
                "binding":{"root":"r","window":"main","host":"loop","epoch":1},
                "nodes":[
                    {"id":"editor","parent":"surface","k":"editor","p":{"text":"","sendable":true}},
                    {"id":"answer","parent":"surface","k":"col","p":{"role":"omp.assistant"}},
                    {"id":"answer-md","parent":"answer","k":"md","p":{"text":"# Details\n\n[Manual](https://example.org/docs)\n\n## Next\n\n[Support](https://example.org/support)"}}
                ]
            }));
            tx.focus("editor", true);
        });
        for _ in 0..3 {
            rt.frame(0.);
        }
        rt
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn hint_shortcut_and_button_yield_during_chinese_preedit() {
        let mut rt = mounted();
        let shortcut = KeyEvent {
            key: Key::Command('o'),
            mods: rune::Mods::ALT,
        };
        rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
        rt.frame(0.);
        rt.update(|s, tx| assert!(!key(s, &shortcut, tx)));
        assert!(rt.state.draft.is_composing());
        crate::click(&mut rt, TRIGGER);
        assert!(!active(&rt.state));
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "ni");
        rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
        rt.frame(0.);
        assert!(matches!(
            rt.state.live.links.open,
            Some((_, Panel::Hints(_)))
        ));
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        assert!(!active(&rt.state));
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "ni");
        assert!(rt.state.intent.is_none());
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn visible_answer_letter_opens_the_link_without_editing_the_draft() {
        let mut rt = mounted();
        rt.update(|s, _| {
            s.draft.replace_text("未发送");
        });
        rt.frame(0.);
        let shortcut = KeyEvent {
            key: Key::Command('o'),
            mods: rune::Mods::ALT,
        };
        rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
        rt.frame(0.);
        rt.key(KeyEvent {
            key: Key::Text("a".into()),
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(tab.link.address.as_str(), "https://example.org/docs");
            assert!(tab.source.as_deref().unwrap().starts_with("# Details"));
            assert_eq!(s.draft.text, "未发送");
            assert!(s.intent.is_none());
        });
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn history_letter_follows_the_link_but_cannot_open_a_replacement() {
        for replace in [true, false] {
            let mut rt = mounted();
            rt.update(|s, tx| {
                let set_history = |s: &mut State, body| {
                    s.live.links.set_archive(
                        &s.live.binding,
                        &s.live.surface,
                        [("history-earlier", body)].into_iter(),
                    );
                };
                set_history(s, "[Guide](https://example.org/old)");
                toggle(s, tx);
                if replace {
                    set_history(s, "[Guide](https://example.org/new)");
                }
            });
            rt.frame(0.);
            if !replace {
                assert!(rt.elements().iter().any(|el| el.text.as_deref() == Some("c")));
            }
            rt.key(KeyEvent {
                key: Key::Text("c".into()),
                mods: rune::Mods::NONE,
            });
            rt.frame(0.);
            rt.update(|s, tx| {
                if replace {
                    assert!(matches!(s.live.links.open, Some((_, Panel::Hints(_)))));
                } else {
                    assert_eq!(
                        reader(s).unwrap().current().link.address.as_str(),
                        "https://example.org/old"
                    );
                }
                assert!(s.intent.is_none());
                close(s, tx);
            });
            rt.frame(0.);
        }
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn historical_link_keeps_its_source_on_reopen() {
        let mut rt = mounted();
        rt.update(|s, _| {
            s.live.links.set_archive(
                &s.live.binding,
                &s.live.surface,
                [(
                    "history-earlier",
                    "# Earlier\n\n[Guide](https://example.org/old)",
                )]
                .into_iter(),
            );
        });
        rt.frame(0.);
        crate::click(&mut rt, TRIGGER);
        let hints = rt.presented(SCOPE).unwrap().0;
        let stream = rt.presented("stream").unwrap().0;
        assert_eq!(stream[1], hints[1] + hints[3]);
        assert_eq!(rt.presented_focus_key(), Some("m25-links-close"));
        crate::click(&mut rt, "m25-history-archive-0-0/history-link");
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(
                tab.source.as_deref(),
                Some("# Earlier\n\n[Guide](https://example.org/old)")
            );
            assert_eq!(
                directory(tab.source.as_deref().unwrap()).next(),
                Some((0, 1, "Earlier".into()))
            );
        });
        crate::click(&mut rt, "m25-link-toc");
        assert!(reader(&mut rt.state).is_some_and(|r| r.popup == Some(Popup::Contents)));
        assert!(rt.find("m25-heading-0").is_some());
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        crate::click(&mut rt, "m25-link-raw");
        crate::click(&mut rt, "m25-link-close");
        crate::click(&mut rt, "m25-link-reader-toggle");
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(tab.link.address.as_str(), "https://example.org/old");
            assert!(tab.raw);
            assert!(tab.source.as_deref().unwrap().starts_with("# Earlier"));
            assert!(s.intent.is_none());
        });
    }

    #[cfg(all(windows, feature = "snapshot"))]
    #[test]
    fn external_cancel_restores_the_drawer_without_launching() {
        let mut rt = mounted();
        rt.update(|s, tx| open(s, tx, "https://example.org/docs", "Manual"));
        rt.frame(0.);
        crate::click(&mut rt, "m25-link-external");
        assert!(matches!(
            rt.state.live.links.open,
            Some((
                _,
                Panel::Reader(Reader {
                    popup: Some(Popup::External),
                    ..
                })
            ))
        ));
        crate::click(&mut rt, "m25-link-deny");
        // A delayed activation after cancellation must not cross the launch boundary.
        rt.update(|s, _| assert!(accept_external(s).is_none()));
        rt.frame(0.);
        assert!(matches!(
            rt.state.live.links.open,
            Some((_, Panel::Reader(Reader { popup: None, .. })))
        ));
        assert_eq!(rt.presented_focus_key(), Some("m25-link-external"));
        crate::click(&mut rt, "m25-link-close");
        assert_eq!(rt.presented_focus_key(), Some("editor"));
    }
}
