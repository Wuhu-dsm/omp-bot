mod drawer;
mod extract;
mod hints;
mod policy;
#[cfg(test)]
mod tests;

pub(crate) use drawer::{Placement, docked_width};
pub(crate) use drawer::{panel, trigger};
use drawer::*;
pub(in crate::live) use extract::{extract, might_contain_links};
pub(crate) use hints::{archived_message_links, decorate, decorate_archive, key};
pub(in crate::live) use hints::message_links;
use hints::*;
pub(crate) use policy::{Link, allowed};
use policy::Address;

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
use rune_kit_core::{InlineDecorations, Markdown, MarkdownStyle};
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
    ring: bool,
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

enum TabContent {
    Link {
        link: Link,
        source: Option<Rc<str>>,
    },
    Html {
        id: u64,
        title: String,
        source: Rc<str>,
    },
}

struct Tab {
    id: usize,
    content: TabContent,
    raw: bool,
    webview: bool,
    offsets: [[f32; 2]; 2],
}

impl Tab {
    fn title(&self) -> &str {
        match &self.content {
            TabContent::Link { link, .. } => link.title.as_str(),
            TabContent::Html { title, .. } => title.as_str(),
        }
    }

    fn source(&self) -> Option<&Rc<str>> {
        match &self.content {
            TabContent::Link { source, .. } => source.as_ref(),
            TabContent::Html { source, .. } => Some(source),
        }
    }

    fn link(&self) -> Option<&Link> {
        match &self.content {
            TabContent::Link { link, .. } => Some(link),
            TabContent::Html { .. } => None,
        }
    }

    fn is_html(&self) -> bool {
        matches!(self.content, TabContent::Html { .. })
    }
}

struct Reader {
    tabs: Vec<Tab>,
    active: usize,
    next: usize,
    popup: Option<Popup>,
    popup_ring: bool,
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
            popup_ring: false,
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
            .position(|t| t.link().is_some_and(|existing| existing.address == link.address))
        {
            self.active = index;
            if source.is_some() && self.tabs[index].source() != source.as_ref() {
                let tab = &mut self.tabs[index];
                tab.content = TabContent::Link { link, source };
                tab.webview = false;
                tab.offsets = [[0.; 2]; 2];
            }
        } else {
            self.active = self.tabs.len();
            self.tabs.push(Tab {
                id: self.next,
                content: TabContent::Link { link, source },
                raw: false,
                webview: false,
                offsets: [[0.; 2]; 2],
            });
            self.next += 1;
        }
    }

    fn select_html(&mut self, html_id: u64, title: String, source: Rc<str>, show_source: bool) {
        self.popup = None;
        self.webview_error = None;
        if let Some(index) = self.tabs.iter().position(|t| {
            matches!(&t.content, TabContent::Html { id, .. } if *id == html_id)
        }) {
            self.active = index;
            let tab = &mut self.tabs[index];
            tab.raw = show_source;
            tab.webview = !show_source;
        } else {
            self.active = self.tabs.len();
            self.tabs.push(Tab {
                id: self.next,
                content: TabContent::Html {
                    id: html_id,
                    title,
                    source,
                },
                raw: show_source,
                webview: !show_source,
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

fn reader_available(s: &State) -> bool {
    s.live.is_client()
        && s.live.attached()
        && !s.has_page()
        && !s.live.tree.suspended
        && !s.live.tree.blocking_panel()
        && !s.live.has_guide()
        && s.live.setup.is_none()
        && !s.live.has_resources()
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
}

fn available(s: &State) -> bool {
    reader_available(s)
        && !s.draft.is_composing()
        && !s.ui.search.is_composing()
        && !s.controls.filter.is_composing()
}

fn popover_rgb(dark: bool) -> [u8; 3] {
    let ch = palette(dark).popover.alpha(1.).premul_srgb(1.);
    [
        (ch[0].clamp(0., 1.) * 255.).round() as u8,
        (ch[1].clamp(0., 1.) * 255.).round() as u8,
        (ch[2].clamp(0., 1.) * 255.).round() as u8,
    ]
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
        ring: crate::shell::keep_ring(tx),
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
    let ring = crate::shell::restore_ring(tx, origin.ring);
    match origin.focus {
        Some(ReturnFocus::Element(key)) => tx.return_focus(key, ring),
        Some(ReturnFocus::Link(scope, url)) => tx.focus_in(scope, url, ring),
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
    reader.popup_ring = false;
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
    let stale = s.live.links.open.as_ref().is_some_and(|(origin, panel)| {
        !origin.owner.current(s)
            || match panel {
                Panel::Reader(_) => !reader_available(s),
                Panel::Hints(_) => !available(s),
            }
    });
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
            || !reader_available(s)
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
    let (show, rect, target) = {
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
        let target = tab.webview.then(|| match &tab.content {
            TabContent::Link { link, .. } => webview::Target::Url(link.address.as_str().to_owned()),
            TabContent::Html { id, source, .. } => webview::Target::Html {
                id: *id,
                html: Rc::clone(source),
            },
        });
        (show, rect, target)
    };
    let bg = popover_rgb(s.ui.dark);
    let Some(host) = s.live.links.webview.as_mut() else {
        return false;
    };
    let changed = host.poll();
    host.set_background(bg);
    match target {
        Some(webview::Target::Url(url)) => host.navigate(&url),
        Some(webview::Target::Html { id, html }) => host.navigate_html(id, html),
        None => {}
    }
    host.set_bounds(rect);
    let ready_to_show = webview::should_show_webview(show, &host.status());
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
        let ring = crate::shell::restore_ring(tx, origin.ring);
        s.live.links.open = Some((origin, Panel::Hints(hints)));
        tx.focus("m25-links-close", ring);
    }
}

pub(crate) fn saved_reader(s: &State) -> bool {
    s.live.links.saved.as_ref().is_some_and(|(owner, _)| owner.current(s))
}

pub(crate) fn can_toggle_reader(s: &State) -> bool {
    reader_available(s) && (active(s) || saved_reader(s) || has_links(s))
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
    if !reader_available(s) {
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
    if reader_available(s)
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

pub(crate) fn open_html(
    s: &mut State,
    tx: &mut Tx,
    title: &str,
    source: Rc<str>,
    show_source: bool,
) {
    if !reader_available(s) {
        return;
    }
    let html_id = surface::rich::html_content_id(&source);
    let (origin, mut reader) = match take_panel(s, tx) {
        Some((origin, Panel::Reader(reader))) => (origin, reader),
        Some((origin, Panel::Hints(_))) => (origin, take_reader(s).unwrap_or_else(Reader::new)),
        None => (origin(s, tx), take_reader(s).unwrap_or_else(Reader::new)),
    };
    reader.select_html(html_id, title.to_owned(), Rc::clone(&source), show_source);
    focus_tab(&reader, tx, DOCUMENT);
    s.live.links.open = Some((origin, Panel::Reader(reader)));
    if show_source {
        hide_webview(s);
    } else {
        open_html_webview(s, html_id, source, false);
    }
}
