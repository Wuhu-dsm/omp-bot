//! 同根 OMP 管侧问记录，窗口只保留每个主题未提交的输入和阅读位置。
use crate::{
    Intent, State, controls,
    shell::{action, label},
    skin::{Glass, Palette, font, glass, glyph, send_face},
};
use rune::{
    Anim, Color, Cursor, El, Key, KeyEvent, LineHeightMode, Mods, ScrollSpec, TextEdit, Tx, col,
    el, row, text, text_input,
};
use serde_json::{Value, json};
use std::collections::HashMap;

const NEW: &str = "";
const EDITOR: &str = "side-editor-";
const COMPACT: f32 = 655.;
const DETAIL_HEAD: f32 = 38.;

fn narrow(s: &State) -> bool {
    s.ui.width <= 600.
}

#[derive(Debug, PartialEq)]
pub(crate) struct Submission {
    id: String,
    text: String,
    paths: Vec<String>,
    revision: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct TurnTarget {
    id: String,
    turn: String,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Action {
    Submit(Submission),
    Stop(TurnTarget),
    Retry(TurnTarget),
    Inject(TurnTarget),
    Branch(TurnTarget),
}
impl Action {
    pub(crate) fn request(&self) -> Value {
        let (kind, target) = match self {
            Self::Submit(draft) if draft.id == NEW => {
                return json!({"kind":"start","text":draft.text});
            }
            Self::Submit(draft) => return json!({"kind":"follow","id":draft.id,"text":draft.text}),
            Self::Stop(target) => ("stop", target),
            Self::Retry(target) => ("retry", target),
            Self::Inject(target) => ("inject", target),
            Self::Branch(target) => ("branch", target),
        };
        json!({"kind":kind,"id":target.id,"turn":target.turn})
    }

    pub(crate) fn files(&self) -> &[String] {
        match self {
            Self::Submit(draft) => &draft.paths,
            _ => &[],
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Running,
    Complete,
    Stopped,
    Error,
    Interrupted,
}
impl Status {
    fn from(value: &Value) -> Option<Self> {
        Some(match value.as_str()? {
            "running" => Self::Running,
            "complete" => Self::Complete,
            "cancelled" => Self::Stopped,
            "error" => Self::Error,
            "interrupted" => Self::Interrupted,
            _ => return None,
        })
    }
    fn label(self) -> &'static str {
        match self {
            Self::Running => "工作中",
            Self::Complete => "已回答",
            Self::Stopped => "已停止",
            Self::Error => "回答失败",
            Self::Interrupted => "已中断",
        }
    }
    fn retryable(self) -> bool {
        matches!(self, Self::Stopped | Self::Error | Self::Interrupted)
    }
}
struct Turn {
    question: String,
    answer: String,
    status: Status,
    created_at: Option<i64>,
}
struct Topic {
    id: String,
    title: String,
    aside: bool,
    turn: String,
    transferred: bool,
    transfer: Option<String>,
    can_branch: bool,
    turns: Vec<Turn>,
}
impl Topic {
    fn from(value: &Value) -> Option<Self> {
        let turns = value["turns"]
            .as_array()?
            .iter()
            .map(|item| {
                Some(Turn {
                    question: item["question"].as_str()?.into(),
                    answer: item["answer"].as_str()?.into(),
                    status: Status::from(&item["status"])?,
                    created_at: item["createdAt"].as_i64(),
                })
            })
            .collect::<Option<Vec<_>>>()?;
        if turns.is_empty() {
            return None;
        }
        Some(Self {
            id: value["id"].as_str()?.into(),
            title: value["title"].as_str()?.into(),
            aside: value["aside"] == true,
            turn: value["turn"].as_str()?.into(),
            transferred: value["transferred"] == true,
            transfer: value["transfer"].as_str().map(str::to_owned),
            can_branch: value["canBranch"] == true,
            turns,
        })
    }
    fn target(&self) -> TurnTarget {
        TurnTarget {
            id: self.id.clone(),
            turn: self.turn.clone(),
        }
    }
    fn status(&self) -> Status {
        self.turns.last().expect("topic has a turn").status
    }
}

#[derive(Default)]
struct Draft {
    edit: TextEdit,
    paths: Vec<String>,
    revision: u64,
    offset: Option<f32>,
    editor_offset: f32,
}
impl Draft {
    fn has_input(&self) -> bool {
        !(self.edit.text.trim().is_empty() && self.paths.is_empty())
    }
}
#[derive(PartialEq, Eq, Default)]
enum Pane {
    #[default]
    Closed,
    Overview,
    Detail,
}
struct Confirmation {
    target: TurnTarget,
    text: String,
}
#[derive(Default)]
struct Root {
    pane: Pane,
    selected: Option<String>,
    tabs: Vec<String>,
    drafts: HashMap<String, Draft>,
    topics: Vec<Topic>,
    files: Option<TextEdit>,
    confirm: Option<Confirmation>,
    can_ask: bool,
    loading: bool,
    failed: bool,
    model: String,
    opened: Option<u64>,
    feedback: Option<&'static str>,
    return_focus: Option<String>,
}
impl Root {
    fn topic(&self, id: &str) -> Option<&Topic> {
        self.topics.iter().find(|item| item.id == id)
    }
    fn selected(&self) -> Option<&str> {
        self.selected.as_deref()
    }
}

#[derive(Default)]
pub(crate) struct View {
    root: String,
    current: Root,
    parked: HashMap<String, Root>,
    pressed: Option<(Value, Option<String>, String)>,
    composer_focused: bool,
}

pub(crate) fn snapshot(s: &mut State, tx: &mut Tx, data: &Value) {
    let Some(root) = data["root"].as_str() else {
        return;
    };
    if s.live.binding["root"] != root || !data["topics"].is_array() {
        return;
    }
    let side = &mut s.live.side;
    let switched = side.root != root;
    let first = side.root.is_empty();
    if switched {
        let old = std::mem::replace(&mut side.root, root.into());
        let next = side.parked.remove(root).unwrap_or_default();
        let mut leaving = std::mem::replace(&mut side.current, next);
        leaving.pane = Pane::Closed;
        leaving.confirm = None;
        leaving.files = None;
        leaving.topics = Vec::new();
        if !old.is_empty() && (!leaving.tabs.is_empty() || !leaving.drafts.is_empty()) {
            side.parked.insert(old, leaving);
        }
        side.pressed = None;
    }
    let view = &mut side.current;
    let topics = data["topics"].as_array().expect("validated topics");
    view.topics = topics.iter().filter_map(Topic::from).collect();
    view.can_ask = data["canAsk"] == true;
    view.loading = data["loading"] == true;
    view.failed = data["failed"] == true;
    data["model"]
        .as_str()
        .unwrap_or_default()
        .clone_into(&mut view.model);
    let open = &data["open"];
    let sequence = open["sequence"].as_u64();
    if sequence.is_some() && view.opened != sequence {
        view.opened = sequence;
        // A binding replay on another root is history, not a new command from this window.
        if switched && !first || s.show_approval || s.read_only {
            return;
        }
        if open["kind"] == "overview" {
            overview(s, tx);
        } else if let Some(id) = open["id"].as_str()
            && let Some(topic) = s.live.side.current.topic(id)
        {
            let focus = !topic.aside || compact(s);
            show(s, tx, id, focus);
        }
    }
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, result: &Value) {
    if result["ok"] != true {
        s.live.side.current.feedback = Some("操作未完成，草稿已保留。");
        return;
    }
    let view = &mut s.live.side.current;
    match action {
        Action::Submit(submitted) => {
            let Some(id) = result["id"].as_str() else {
                return;
            };
            let still_visible =
                view.pane == Pane::Detail && view.selected() == Some(submitted.id.as_str());
            if let Some(draft) = view.drafts.get_mut(&submitted.id)
                && draft.revision == submitted.revision
                && !draft.edit.is_composing()
            {
                draft.edit.replace_text("");
                draft.paths.clear();
                draft.offset = None;
                draft.editor_offset = 0.;
            }
            if submitted.id == NEW && !view.drafts[NEW].has_input() {
                view.tabs.retain(|tab| tab != NEW);
            }
            if still_visible {
                show(s, tx, id, true);
            } else if !view.tabs.iter().any(|tab| tab == id) {
                view.tabs.push(id.into());
            }
        }
        Action::Inject(_) => view.feedback = Some("已带回主线。"),
        Action::Branch(_) => close(s, tx),
        _ => {}
    }
}

fn visible(s: &State) -> bool {
    enabled(s)
        && !s.show_approval
        && !s.ui.modal()
        && s.page.is_none()
        && !s.live.tree.blocking_panel()
}
pub(crate) fn enabled(s: &State) -> bool {
    s.live.client
        && s.live.attached()
        && s.live.binding["root"].as_str() == Some(s.live.side.root.as_str())
}
pub(crate) fn compact(s: &State) -> bool {
    s.ui.stage() <= COMPACT
}
pub(crate) fn width(s: &State) -> f32 {
    let stage = s.ui.stage();
    if compact(s) {
        stage
    } else {
        (2. * (stage * 0.455 / 2.).round()).clamp(338., 544.)
    }
}
pub(crate) fn detail_open(s: &State) -> bool {
    s.live.side.current.pane == Pane::Detail && enabled(s)
}
pub(crate) fn showing(s: &State) -> bool {
    s.live.side.current.pane == Pane::Detail && visible(s)
}
pub(crate) fn overviewing(s: &State) -> bool {
    visible(s) && s.live.side.current.pane == Pane::Overview
}
fn writable(s: &State) -> bool {
    visible(s)
        && !s.read_only
        && !s.live.awaiting
        && s.intent.is_none()
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !s.live.tree.suspended
}
fn editing(s: &State) -> bool {
    s.live
        .side
        .current
        .selected()
        .and_then(|id| s.live.side.current.drafts.get(id))
        .is_some_and(|d| d.edit.is_composing())
}

/// The main editor keeps its mounted callback (and any native image or paste atoms).
pub(crate) fn main_submit(s: &mut State, _tx: &mut Tx) -> bool {
    if !s.live.client || !controls::active(s) || s.show_approval || s.draft.is_composing() {
        return false;
    }
    let body = s.draft.text.trim_start();
    let command = body
        .strip_prefix("/btw")
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace))
        || body
            .strip_prefix('?')
            .is_some_and(|rest| !rest.starts_with('?') && !rest.trim().is_empty());
    if !command {
        return false;
    }
    let text = crate::dock::paste::outbound(&s.draft);
    s.intent = Some(if s.ui.attachments.is_empty() {
        Intent::Send(text)
    } else {
        Intent::SendWithFiles(text, crate::dock::capture_files(s))
    });
    true
}

fn remember_focus(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    if view.pane == Pane::Closed {
        view.return_focus = tx.focused().map(str::to_owned);
    }
}
fn close(s: &mut State, tx: &mut Tx) {
    let view = &mut s.live.side.current;
    view.pane = Pane::Closed;
    view.files = None;
    view.confirm = None;
    if !s.show_approval && !s.read_only {
        let focus = view
            .return_focus
            .take()
            .filter(|key| !key.starts_with("side-"));
        tx.focus(focus.unwrap_or_else(|| "editor".into()), false);
    }
}
pub(crate) fn toggle_overview(s: &mut State, tx: &mut Tx) {
    if overviewing(s) {
        close(s, tx);
    } else {
        overview(s, tx);
    }
}
fn overview(s: &mut State, tx: &mut Tx) {
    if !visible(s) || editing(s) || super::links::active(s) {
        return;
    }
    remember_focus(s, tx);
    crate::dock::dismiss(s, tx);
    s.ui.collapsed |= s.ui.width <= 850.;
    let view = &mut s.live.side.current;
    view.confirm = None;
    view.files = None;
    view.pane = Pane::Overview;
    let target = view
        .topics
        .iter()
        .find(|topic| Some(topic.id.as_str()) != view.selected())
        .or_else(|| view.topics.first())
        .map_or_else(
            || {
                if s.read_only {
                    "side-overview-main".into()
                } else {
                    "side-overview-new".into()
                }
            },
            |topic| format!("side-overview-{}", topic.id),
        );
    tx.focus(target, true);
}
pub(crate) fn toggle_detail(s: &mut State, tx: &mut Tx) {
    if editing(s) || super::links::active(s) {
        return;
    }
    if showing(s) {
        close(s, tx);
        return;
    }
    let view = &s.live.side.current;
    if let Some(id) = view
        .selected()
        .or_else(|| view.topics.first().map(|t| t.id.as_str()))
        .map(str::to_owned)
    {
        show(s, tx, &id, !s.read_only);
    } else if s.read_only {
        overview(s, tx);
    } else {
        show(s, tx, NEW, true);
    }
}
fn show(s: &mut State, tx: &mut Tx, id: &str, focus: bool) {
    if !visible(s) || editing(s) || super::links::active(s) {
        return;
    }
    remember_focus(s, tx);
    if focus || compact(s) {
        crate::dock::dismiss(s, tx);
    }
    s.ui.collapsed |= s.ui.width <= 850.;
    let view = &mut s.live.side.current;
    if !view.tabs.iter().any(|tab| tab == id) {
        view.tabs.push(id.into());
    }
    view.selected = Some(id.into());
    view.pane = Pane::Detail;
    view.confirm = None;
    view.files = None;
    view.feedback = None;
    let draft = view.drafts.entry(id.into()).or_default();
    let scroller = reader_key(id);
    if let Some(offset) = draft.offset {
        tx.scroll_to_instant(scroller, 0., offset);
    }
    if focus {
        tx.focus(
            if s.read_only {
                tab_key(id)
            } else {
                editor_key(id)
            },
            false,
        );
    }
    tx.scroll_into_view_in("side-tabs", tab_key(id));
}
fn close_tab(s: &mut State, tx: &mut Tx) {
    if editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    if let Some(index) = view
        .tabs
        .iter()
        .position(|id| Some(id.as_str()) == view.selected())
    {
        view.tabs.remove(index);
        if let Some(id) = view
            .tabs
            .get(index.min(view.tabs.len().saturating_sub(1)))
            .cloned()
        {
            show(s, tx, &id, !s.read_only);
            return;
        }
        view.selected = None;
    }
    close(s, tx);
}
fn submit(s: &mut State, _: &mut Tx) {
    if !writable(s) || editing(s) || !s.live.side.current.can_ask {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(id) = view.selected() else { return };
    let Some(draft) = view.drafts.get(id).filter(|d| d.has_input()) else {
        return;
    };
    s.intent = Some(Intent::Side(Action::Submit(Submission {
        id: id.into(),
        text: draft.edit.text.clone(),
        paths: draft.paths.clone(),
        revision: draft.revision,
    })));
    view.feedback = None;
}
fn dispatch(s: &mut State, action: Action) {
    if writable(s) && !editing(s) {
        s.live.side.current.feedback = None;
        s.intent = Some(Intent::Side(action));
    }
}
fn ask_confirm(s: &mut State, tx: &mut Tx) {
    if !writable(s) || editing(s) {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(topic) = view.selected().and_then(|id| view.topic(id)) else {
        return;
    };
    let Some(text) = &topic.transfer else { return };
    view.confirm = Some(Confirmation {
        target: topic.target(),
        text: text.clone(),
    });
    tx.focus("side-confirm-cancel", true);
}
fn cancel_confirm(s: &mut State, tx: &mut Tx) {
    s.live.side.current.confirm = None;
    tx.focus("side-inject", true);
}
fn inject(s: &mut State, tx: &mut Tx) {
    if !writable(s) {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(confirmation) = view.confirm.take() else {
        return;
    };
    let eligible = view.selected() == Some(confirmation.target.id.as_str())
        && view.topic(&confirmation.target.id).is_some_and(|topic| {
            topic.turn == confirmation.target.turn
                && topic.transfer.as_ref() == Some(&confirmation.text)
        });
    if eligible {
        dispatch(s, Action::Inject(confirmation.target));
    }
    tx.focus("side-close", true);
}

fn tab_key(id: &str) -> String {
    format!("side-tab-{id}")
}
fn reader_key(id: &str) -> String {
    format!("side-reader-{id}")
}
fn editor_key(id: &str) -> String {
    format!("{EDITOR}{id}")
}
fn editor_scroll_key(id: &str) -> String {
    format!("side-edit-scroll-{id}")
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if !visible(s) || editing(s) || super::links::active(s) {
        return false;
    }
    if event.key == Key::Escape && event.mods == Mods::NONE {
        if s.live.side.current.confirm.is_some() {
            cancel_confirm(s, tx);
            return true;
        }
        if s.live.side.current.files.take().is_some() {
            tx.focus("side-files", true);
            return true;
        }
        if overviewing(s) || showing(s) && tx.focused().is_some_and(|key| key.starts_with("side-"))
        {
            close(s, tx);
            return true;
        }
    }
    let Some(focus) = tx.focused() else {
        return false;
    };
    let current = &s.live.side.current;
    if overviewing(s)
        && focus.starts_with("side-overview-")
        && event.mods == Mods::NONE
        && matches!(event.key, Key::Up | Key::Down | Key::Home | Key::End)
    {
        let mut rows = vec!["side-overview-main".to_owned()];
        if current.selected.is_some() {
            rows.push("side-overview-return".into());
        }
        if !s.read_only {
            rows.push("side-overview-new".into());
        }
        rows.extend(
            current
                .topics
                .iter()
                .map(|topic| format!("side-overview-{}", topic.id)),
        );
        let position = rows.iter().position(|row| row == focus);
        let i = match event.key {
            Key::Home => 0,
            Key::End => rows.len() - 1,
            Key::Down => position.map_or(0, |i| (i + 1) % rows.len()),
            _ => position.map_or(rows.len() - 1, |i| (i + rows.len() - 1) % rows.len()),
        };
        let key = rows.swap_remove(i);
        tx.scroll_into_view_in("side-overview-records", key.clone());
        tx.focus(key, true);
        return true;
    }
    if !showing(s) || !focus.starts_with("side-") || current.confirm.is_some() {
        return false;
    }
    if focus.starts_with("side-tab-")
        && event.mods == Mods::NONE
        && let Some(index) = current
            .tabs
            .iter()
            .position(|id| Some(id.as_str()) == current.selected())
    {
        let i = match event.key {
            Key::Left => (index + current.tabs.len() - 1) % current.tabs.len(),
            Key::Right => (index + 1) % current.tabs.len(),
            Key::Home => 0,
            Key::End => current.tabs.len() - 1,
            _ => index,
        };
        if matches!(event.key, Key::Left | Key::Right | Key::Home | Key::End) {
            let id = current.tabs[i].clone();
            show(s, tx, &id, false);
            tx.focus(tab_key(&id), true);
            return true;
        }
    }
    if event.mods.logo || event.mods.shift || tx.key_repeat() {
        return false;
    }
    let ch = match &event.key {
        Key::Command(ch) => ch.to_ascii_lowercase(),
        Key::Text(text) if text.len() == 1 => text.chars().next().unwrap().to_ascii_lowercase(),
        _ => return false,
    };
    if ch == 'i' && (event.mods.alt ^ event.mods.ctrl) {
        ask_confirm(s, tx);
        return true;
    }
    if event.mods != Mods::NONE || focus.starts_with(EDITOR) || focus == "side-file-filter" {
        return false;
    }
    let Some(id) = current.selected() else {
        return false;
    };
    if ch == 'f' && !s.read_only {
        tx.focus(editor_key(id), false);
        return true;
    }
    let Some(topic) = current.topic(id) else {
        return false;
    };
    match ch {
        'b' if topic.can_branch => dispatch(s, Action::Branch(topic.target())),
        'x' if topic.status() == Status::Running => dispatch(s, Action::Stop(topic.target())),
        'c' => {
            let id = id.to_owned();
            let i = topic.turns.len() - 1;
            copy(s, tx, &id, i, true);
        }
        _ => return false,
    }
    true
}

fn button(s: &State, item: El, key: &str, title: &str, enabled: bool) -> El {
    let item = action(s, item.key(key), title);
    if enabled {
        item
    } else {
        item.disabled(true).cursor(Cursor::Default)
    }
}
fn icon(s: &State, p: Palette, key: &str, name: &str, title: &str, enabled: bool) -> El {
    button(
        s,
        row().size(27., 27.).center().radius(6.),
        key,
        title,
        enabled,
    )
    .child(glyph(name, 14., p.secondary))
    .opacity(if enabled { 1. } else { 0.4 })
}

fn primary(s: &State, p: Palette, key: &str, title: &str, stop: bool, enabled: bool) -> El {
    send_face(
        button(s, row(), key, title, enabled)
            .hover(Color::TRANSPARENT)
            .press(Color::TRANSPARENT)
            .preserve_focus_on_press(true),
        &s.ui,
        p,
        stop,
        enabled,
    )
    .opacity(if enabled { 1. } else { 0.74 })
}

fn bound(s: &State, item: El, key: &str, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let key = key.to_owned();
    let press = key.clone();
    let root = s.live.binding.clone();
    let selected = s.live.side.current.selected.clone();
    item.on_pressing_change(move |s: &mut State, down, tx| {
        if down {
            s.live.side.pressed = Some((
                s.live.binding.clone(),
                s.live.side.current.selected.clone(),
                press.clone(),
            ));
        }
        tx.live_only();
    })
    .on_press(move |s: &mut State, tx: &mut Tx| {
        if !visible(s) || root != s.live.binding || selected != s.live.side.current.selected {
            return;
        }
        let valid = tx.press_clicks() == 0
            || tx.press_clicks() == 1
                && s.live
                    .side
                    .pressed
                    .take()
                    .is_some_and(|(binding, topic, id)| {
                        binding == root && topic == selected && id == key
                    });
        if valid {
            f(s, tx);
        }
    })
}

pub(crate) fn overview_view(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let w = (s.ui.stage() - 24.).clamp(0., 320.);
    let mut list = col()
        .key("side-overview-records")
        .min_h(0.)
        .shrink()
        .scroll(ScrollSpec::default())
        .py(3.);
    let slot = |key: &str, name: &str, title: &str, detail: &str| {
        button(
            s,
            row().h(34.).w_full().px(10.).gap(8.).center_y().radius(9.),
            key,
            title,
            true,
        )
        .child(row().w(17.).center_y().child(glyph(name, 14., p.secondary)))
        .child(label(title, 14., 400., p.ink).grow(1.).min_w(0.).truncate())
        .child(label(detail, 12., 400., p.secondary))
    };
    list = list.child(slot("side-overview-main", "overview", "查看主会话", "").on_press(close));
    if view.selected.is_some() {
        list = list.child(
            slot(
                "side-overview-return",
                "drawer",
                "返回侧问",
                &format!("{} 个标签", view.tabs.len()),
            )
            .on_press(toggle_detail),
        );
    }
    if !s.read_only {
        list = list.child(
            slot(
                "side-overview-new",
                "plus",
                "新建侧问",
                if view.drafts.get(NEW).is_some_and(Draft::has_input) {
                    "有草稿"
                } else {
                    ""
                },
            )
            .on_press(|s: &mut State, tx: &mut Tx| show(s, tx, NEW, true)),
        );
    }
    list = list
        .child(el().h(1.).w_full().fill(p.line).mt(7.).mb(8.))
        .child(
            row()
                .px(10.)
                .mb(4.)
                .gap(7.)
                .center_y()
                .child(label("侧问", 13., 500., p.secondary))
                .child(
                    label(view.topics.len().to_string(), 11., 400., p.secondary)
                        .px(6.)
                        .radius(10.)
                        .fill(p.hover),
                ),
        );
    for topic in &view.topics {
        let key = format!("side-overview-{}", topic.id);
        let mut item = slot(
            &key,
            if topic.aside { "branch" } else { "message" },
            &topic.title,
            if topic.status() == Status::Running {
                "工作中"
            } else if view.drafts.get(&topic.id).is_some_and(Draft::has_input) {
                "有草稿"
            } else if topic.transferred {
                "已带回"
            } else if view.tabs.contains(&topic.id) && topic.status() == Status::Complete {
                "已打开"
            } else if topic.status() == Status::Complete {
                "可重开"
            } else {
                topic.status().label()
            },
        );
        if view.selected() == Some(topic.id.as_str()) {
            item = item.fill(p.picked);
        }
        let id = topic.id.clone();
        list = list.child(bound(s, item, &key, move |s, tx| {
            show(s, tx, &id, !s.read_only)
        }));
    }
    if view.topics.is_empty() {
        let empty = col().w_full().px(10.).py(8.).gap(5.);
        list = list.child(if view.loading || view.failed {
            empty.child(
                label(
                    if view.loading {
                        "正在读取侧问历史…"
                    } else {
                        "无法读取侧问历史。可用 /btw 重新打开。"
                    },
                    12.,
                    400.,
                    p.muted,
                )
                .wrap(),
            )
        } else {
            empty
                .child(label("当前会话还没有侧问", 13., 600., p.ink))
                .child(label("在主输入框输入 /btw 问题 或 ? 问题。", 12., 400., p.muted).wrap())
        });
    }
    let panel = col()
        .key("side-overview")
        .absolute(s.ui.stage() - w - 12., 2.)
        .w(w)
        .max_h((s.ui.height - 86.).max(0.))
        .padding(7.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(
            row()
                .h(27.)
                .center_y()
                .pl(10.)
                .pr(3.)
                .child(label("概览", 13., 500., p.secondary).grow(1.))
                .child(
                    icon(s, p, "side-overview-close", "close", "关闭概览", true).on_press(close),
                ),
        )
        .child(list);
    col()
        .key("side-overview-layer")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .child(
            el().absolute(0., 0.)
                .w_full()
                .h_full()
                .hit()
                .on_press(close),
        )
        .child(glass(panel, s.ui.frost(), w, 17., Glass::Popover))
}

fn copy(s: &mut State, tx: &mut Tx, id: &str, index: usize, answer: bool) {
    let view = &s.live.side.current;
    let Some(turn) = view.topic(id).and_then(|topic| topic.turns.get(index)) else {
        return;
    };
    let body = if answer { &turn.answer } else { &turn.question };
    if body.trim().is_empty() {
        return;
    }
    let binding = s.live.binding.clone();
    let id = id.to_owned();
    tx.copy_then(body.clone(), move |s: &mut State, result, _| {
        if s.live.binding == binding && s.live.side.current.selected() == Some(id.as_str()) {
            s.live.side.current.feedback = Some(if result.is_ok() {
                "已复制"
            } else {
                "无法复制，请选择正文后重试。"
            });
        }
    });
}

fn reader(s: &State, p: Palette, id: &str, draft: &Draft, topic: Option<&Topic>) -> El {
    let key = reader_key(id);
    let tracked = id.to_owned();
    let narrow = narrow(s);
    let mut pane = col()
        .key(key)
        .w_full()
        .min_h(0.)
        .grow(1.)
        .shrink()
        .px(if narrow { 12. } else { 24. })
        .pt(if narrow { 14. } else { 20. })
        .pb(if narrow { 10. } else { 12. })
        .gap(14.)
        .scroll(ScrollSpec::stick_bottom())
        .scroll_anchor()
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            let view = &mut s.live.side.current;
            if view.selected() == Some(tracked.as_str())
                && let Some(draft) = view.drafts.get_mut(&tracked)
            {
                let old = draft.offset.is_some();
                draft.offset = (pos.max[1] - pos.offset[1] > 4.).then_some(pos.offset[1]);
                if old == draft.offset.is_some() {
                    tx.live_only();
                }
            } else {
                tx.live_only();
            }
        });
    if let Some(topic) = topic {
        for (i, turn) in topic.turns.iter().enumerate() {
            let q = format!("side-copy-q-{i}");
            let a = format!("side-copy-a-{i}");
            let topic_id = id.to_owned();
            let mut actions = row().center_y().gap(2.);
            if let Some(ms) = turn.created_at {
                let local = rune::LocalTime::at(ms);
                actions = actions.child(
                    text(format!("{:02}:{:02}", local.hour, local.minute))
                        .font(font(11., 400.).lh(16.).features("'tnum' 1"))
                        .px(4.)
                        .color(p.muted),
                );
            }
            pane = pane.child(
                col()
                    .key(format!("side-q-{i}"))
                    .w_full()
                    .items_end()
                    .gap(6.)
                    .child(
                        text(&turn.question)
                            .font(font(14., 400.).lh(20.44))
                            .color(p.ink)
                            .wrap_anywhere()
                            .selectable(true)
                            .max_w_frac(if narrow { 0.92 } else { 0.8 })
                            .px(if narrow { 15. } else { 18. })
                            .py(if narrow { 12. } else { 13. })
                            .fill(p.control.alpha(0.73))
                            .border(1., p.line)
                            .backdrop_blur(14.)
                            .shadow(2., 6., Color::srgb(0x21180d).alpha(8. / 255.))
                            .radius(21.),
                    )
                    .child(actions.child(bound(
                        s,
                        icon(s, p, &q, "copy", "复制问题", true).size(28., 28.),
                        &q,
                        move |s, tx| copy(s, tx, &topic_id, i, false),
                    ))),
            );
            if !turn.answer.trim().is_empty() {
                let topic_id = id.to_owned();
                pane = pane.child(
                    col()
                        .key(format!("side-a-{i}"))
                        .w_full()
                        .gap(6.)
                        .child(super::surface::rich::body(s, &turn.answer))
                        .child(bound(
                            s,
                            icon(s, p, &a, "copy", "复制回答", true).size(28., 28.),
                            &a,
                            move |s, tx| copy(s, tx, &topic_id, i, true),
                        )),
                );
            }
            if turn.status != Status::Complete {
                let color = if turn.status == Status::Error {
                    Color::srgb(if s.ui.dark { 0xff7e85 } else { 0xac4338 })
                } else {
                    p.muted
                };
                pane = pane.child(
                    label(turn.status.label(), 13., 400., color).key(format!("side-status-{i}")),
                );
            }
        }
    } else {
        pane = pane.child(
            col()
                .w_full()
                .px(2.)
                .py(8.)
                .gap(5.)
                .child(label("问一个临时问题", 13., 600., p.ink))
                .child(label("这段问答单独保留，不会打断主回复。", 12., 400., p.muted).wrap()),
        );
    }
    let mut body = col().grow(1.).shrink().min_h(0.).w_full().child(pane);
    if draft.offset.is_some() {
        let key = reader_key(id);
        body = body.child(
            col()
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .justify_end()
                .items_center()
                .pb(4.)
                .child(
                    icon(s, p, "side-bottom", "arrow-down", "回到末尾", true)
                        .radius(14.)
                        .fill(p.popover)
                        .border(1., p.border)
                        .on_press(move |_: &mut State, tx: &mut Tx| {
                            tx.scroll_to_bottom_instant(key.clone())
                        }),
                ),
        );
    }
    body
}

fn pick_file(s: &mut State, tx: &mut Tx, path: &str) {
    if !writable(s)
        || s.live.side.current.files.is_none()
        || !s.ui.files.iter().any(|file| file == path)
    {
        return;
    }
    let view = &mut s.live.side.current;
    let Some(draft) = view
        .selected
        .as_ref()
        .and_then(|id| view.drafts.get_mut(id))
    else {
        return;
    };
    if !draft.paths.iter().any(|file| file == path) {
        draft.paths.push(path.to_owned());
        draft.revision += 1;
    }
    view.files = None;
    if let Some(id) = &view.selected {
        tx.focus(editor_key(id), false);
    }
}
fn file_picker(
    s: &State,
    p: Palette,
    draft: &Draft,
    filter: &TextEdit,
    w: f32,
    results_h: f32,
) -> El {
    let find = filter.text.to_lowercase();
    let mut list = col()
        .key("side-file-results")
        .w_full()
        .min_h(0.)
        .shrink()
        .max_h(results_h)
        .scroll(ScrollSpec::default());
    let paths = s.ui.files.iter().filter(|path| {
        !draft.paths.contains(path) && (find.is_empty() || path.to_lowercase().contains(&find))
    });
    for file in paths {
        let key = format!("side-file-{file}");
        let path = file.clone();
        list = list.child(bound(
            s,
            button(
                s,
                row()
                    .w_full()
                    .px(6.)
                    .h(28.)
                    .center_y()
                    .radius(6.)
                    .child(label(file, 12., 400., p.ink).truncate()),
                &key,
                file,
                writable(s),
            ),
            &key,
            move |s, tx| pick_file(s, tx, &path),
        ));
    }
    let panel = col()
        .key("side-file-picker")
        .w_full()
        .padding(7.)
        .gap(4.)
        .child(
            text_input(filter, font(13., 400.))
                .key("side-file-filter")
                .w_full()
                .h(27.)
                .color(p.ink)
                .placeholder("搜索工作区文件", p.muted)
                .on_edit(|s: &mut State| {
                    s.live
                        .side
                        .current
                        .files
                        .as_mut()
                        .expect("file filter is mounted")
                }),
        )
        .child(list);
    glass(panel, s.ui.frost(), w, 12., Glass::Popover)
}

fn composer(s: &State, p: Palette, id: &str, draft: &Draft) -> El {
    let view = &s.live.side.current;
    let can_write = writable(s);
    let narrow = narrow(s);
    let inset = if narrow { 10. } else { 20. };
    let bottom = if narrow { 10. } else { 14. };
    let w = width(s) - 2. * inset;
    let mut dock = col()
        .key("side-compose")
        .frame_motion(Anim::INSTANT)
        .w_full()
        .px(inset)
        .pb(bottom)
        .gap(8.);
    if let Some(feedback) = view.feedback {
        dock = dock.child(label(feedback, 12., 400., p.secondary).px(7.).wrap());
    }
    let frame = glass(
        col()
            .key("side-composer-glass")
            .w_full()
            .padding(1.)
            .frame_motion(Anim::INSTANT)
            .hover_motion(crate::dock::tween(s, 0.16), crate::dock::tween(s, 0.16))
            .on_focus_within_change(|s: &mut State, within, tx: &mut Tx| {
                s.live.side.composer_focused = within;
                tx.motion_curve(crate::dock::tween(s, 0.16));
            }),
        s.ui.frost(),
        w,
        24.,
        Glass::Composer {
            focused: !s.read_only && s.live.side.composer_focused,
        },
    );
    let mut content = col()
        .w_full()
        .frame_motion(Anim::INSTANT)
        .px(9.)
        .pt(13.)
        .pb(9.)
        .gap(3.);
    if s.read_only {
        return dock.child(
            frame.child(content.child(label("此会话只读", 14., 400., p.muted).px(8.).min_h(26.))),
        );
    }
    // 标题栏、状态栏、侧问标题以及阅读区至少留 48 px。输入区只滚动正文。
    let mut room = s.ui.height
        - 44.
        - 30.
        - DETAIL_HEAD
        - 48.
        - bottom
        - 59.
        - if view.feedback.is_some() { 27. } else { 0. }
        - if draft.paths.is_empty() { 0. } else { 28. };
    if let Some(filter) = &view.files {
        // 附件面板的边距、搜索框和间隔固定，过短时先缩列表。
        let picker_chrome = 7. * 2. + 4. + 27. + 8.;
        let results_h = (room - 26. - picker_chrome).clamp(0., 184.);
        room -= picker_chrome + results_h;
        dock = dock.child(file_picker(s, p, draft, filter, w, results_h));
    }
    let input = text_input(&draft.edit, font(14., 400.).lh(22.))
        .key(editor_key(id))
        .label("侧问输入")
        .w_full()
        .px(8.)
        .min_h(26.)
        .frame_motion(Anim::INSTANT)
        .line_height_mode(LineHeightMode::Absolute)
        .wrap_anywhere()
        .color(p.ink)
        .cursor(Cursor::Text)
        .caret_color(p.active)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .placeholder(
            if id == NEW {
                "输入侧问…"
            } else {
                "继续追问…"
            },
            p.muted.alpha(0.9),
        )
        .on_edit(|s: &mut State| {
            let view = &mut s.live.side.current;
            &mut view
                .drafts
                .get_mut(view.selected.as_ref().expect("side editor has a tab"))
                .expect("side tab has a draft")
                .edit
        })
        .on_input_change(|s: &mut State, _: &mut Tx| {
            let view = &mut s.live.side.current;
            if let Some(draft) = view
                .selected
                .as_ref()
                .and_then(|id| view.drafts.get_mut(id))
            {
                draft.revision += 1;
            }
        })
        .on_key_preview(|s: &mut State, event: &KeyEvent, tx: &mut Tx| {
            if event.key == Key::Enter && event.mods == Mods::NONE && !editing(s) {
                if !tx.key_repeat() {
                    submit(s, tx);
                }
                return true;
            }
            false
        });
    let can_attach = can_write && !s.ui.files.is_empty();
    let files = button(
        s,
        row().size(30., 30.).center().radius(15.),
        "side-files",
        "添加附件",
        can_attach,
    )
    .child(glyph("plus", 18., p.secondary))
    .opacity(if can_attach { 1. } else { 0.4 });
    let send = if let Some(topic) = view
        .topic(id)
        .filter(|topic| topic.status() == Status::Running)
    {
        let target = topic.target();
        let stop = primary(
            s,
            p,
            "side-stop-bottom",
            "停止回答",
            true,
            can_write && !draft.edit.is_composing(),
        );
        bound(s, stop, "side-stop-bottom", move |s, _| {
            dispatch(s, Action::Stop(target.clone()))
        })
    } else {
        let send = primary(
            s,
            p,
            "side-send",
            "发送侧问",
            false,
            can_write && view.can_ask && draft.has_input() && !draft.edit.is_composing(),
        );
        bound(s, send, "side-send", submit)
    };
    let tools = row()
        .w_full()
        .center_y()
        .gap(if w <= 410. { 1. } else { 3. })
        .child(bound(s, files, "side-files", |s, tx| {
            if !writable(s) || editing(s) {
                return;
            }
            let view = &mut s.live.side.current;
            if view.files.take().is_none() {
                view.files = Some(TextEdit::default());
                tx.focus("side-file-filter", false);
            } else if let Some(id) = &view.selected {
                tx.focus(editor_key(id), false);
            }
        }));
    let tools = crate::dock::side_status(s, tools, w - 20., &view.model)
        .children((w - 20. > 335.).then(|| {
            crate::dock::speech_hint(s, "side-dictate", can_write && !draft.edit.is_composing())
        }))
        .child(send.ml(if w <= 410. { 2. } else { 4. }));
    if !draft.paths.is_empty() {
        let mut chips = row().gap(5.);
        for file in &draft.paths {
            let key = format!("side-remove-{file}");
            let path = file.clone();
            let item = row()
                .h(25.)
                .center_y()
                .px(6.)
                .gap(4.)
                .radius(8.)
                .fill(p.control)
                .child(glyph("paperclip", 11., p.secondary))
                .child(label(file, 11., 450., p.ink).max_w(148.).truncate())
                .child(glyph("close", 10., p.muted));
            chips = chips.child(bound(
                s,
                button(s, item, &key, &format!("移除附件 {file}"), can_write),
                &key,
                move |s, tx| {
                    if !writable(s) {
                        return;
                    }
                    let view = &mut s.live.side.current;
                    if let Some(draft) = view
                        .selected
                        .as_ref()
                        .and_then(|id| view.drafts.get_mut(id))
                    {
                        draft.paths.retain(|file| file != &path);
                        draft.revision += 1;
                        if let Some(id) = &view.selected {
                            tx.focus(editor_key(id), false);
                        }
                    }
                },
            ));
        }
        content = content.child(row().w_full().scroll_x().scroll_x_wheel(true).child(chips));
    }
    let scroll_key = editor_scroll_key(id);
    let restore = scroll_key.clone();
    let watch = id.to_owned();
    let field = crate::dock::grow(input, room)
        .key(scroll_key)
        .on_mount(move |s: &mut State, tx: &mut Tx| {
            if let Some(draft) = s
                .live
                .side
                .current
                .selected()
                .and_then(|id| s.live.side.current.drafts.get(id))
                && draft.editor_offset > 0.
            {
                tx.scroll_to_instant(restore.clone(), 0., draft.editor_offset);
            }
            tx.live_only();
        })
        .on_scroll_offset_state(move |s: &mut State, pos, tx| {
            let view = &mut s.live.side.current;
            if view.selected() == Some(watch.as_str())
                && let Some(draft) = view.drafts.get_mut(&watch)
            {
                draft.editor_offset = pos.offset[1];
            }
            tx.live_only();
        });
    dock.child(frame.child(content.child(field).child(tools)))
}

fn confirmation_view(s: &State, p: Palette, confirm: &Confirmation) -> El {
    let topic = s.live.side.current.topic(&confirm.target.id);
    let title = if topic.is_some_and(|item| item.aside) {
        "转交主线"
    } else {
        "注入主线"
    };
    let allowed = writable(s)
        && topic.is_some_and(|t| {
            t.turn == confirm.target.turn && t.transfer.as_ref() == Some(&confirm.text)
        });
    let w = (width(s) - 18.).clamp(0., 304.);
    let dialog = col()
        .key("side-confirm")
        .absolute(width(s) - w - 9., DETAIL_HEAD + 6.)
        .w(w)
        .max_h((s.ui.height - 126.).max(90.))
        .padding(14.)
        .gap(6.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .child(label(format!("确认{title}？"), 13., 600., p.ink))
        .child(
            label(
                "只将下面这段内容加入主对话，不发送新的主回复。",
                12.,
                400.,
                p.muted,
            )
            .w_full()
            .wrap(),
        )
        .child(
            col()
                .min_h(0.)
                .shrink()
                .max_h(96.)
                .scroll(ScrollSpec::default())
                .radius(6.)
                .fill(p.hover)
                .child(
                    label(&confirm.text, 12., 400., p.ink)
                        .w_full()
                        .px(8.)
                        .py(6.)
                        .wrap_anywhere()
                        .selectable(true),
                ),
        )
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(6.)
                .child(
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .child(label("取消", 12., 500., p.ink)),
                        "side-confirm-cancel",
                        "取消",
                        true,
                    )
                    .on_press(cancel_confirm),
                )
                .child(bound(
                    s,
                    button(
                        s,
                        row()
                            .h(27.)
                            .px(9.)
                            .center()
                            .radius(6.)
                            .fill(p.ink)
                            .child(label(title, 12., 500., p.stock)),
                        "side-confirm-send",
                        title,
                        allowed,
                    ),
                    "side-confirm-send",
                    inject,
                )),
        );
    glass(dialog, s.ui.frost(), w, 12., Glass::Popover)
}

pub(crate) fn tabs(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let id = view.selected().expect("open side detail has a tab");
    let mut tabs = row()
        .key("side-tabs")
        .shrink()
        .min_w(0.)
        .h(32.)
        .scroll_x()
        .scroll_x_wheel(true)
        .center_y();
    for tab in &view.tabs {
        let key = tab_key(tab);
        let topic = view.topic(tab);
        let name = topic.map_or("新侧问", |t| t.title.as_str());
        let active = tab == id;
        let working = topic.is_some_and(|topic| topic.status() == Status::Running);
        let unsent = view.drafts.get(tab).is_some_and(Draft::has_input);
        let mut item = row()
            .h(28.)
            .min_w(58.)
            .max_w(158.)
            .radius(7.)
            .px(8.)
            .gap(5.)
            .center_y()
            .child(glyph(
                "message",
                14.,
                if active { p.ink } else { p.secondary },
            ))
            .child(
                label(
                    name,
                    12.,
                    if active { 600. } else { 400. },
                    if active { p.ink } else { p.secondary },
                )
                .min_w(0.)
                .shrink()
                .truncate(),
            );
        if active {
            item = item.fill(p.picked);
        }
        if working || unsent {
            item = item.child(el().size(5., 5.).radius(2.5).fill(if working {
                p.secondary
            } else {
                p.active
            }));
        }
        let tab = tab.clone();
        tabs = tabs.child(bound(
            s,
            button(s, item, &key, name, true).role("tab"),
            &key,
            move |s, tx| {
                if !editing(s) {
                    show(s, tx, &tab, false);
                    tx.focus(tab_key(&tab), true);
                }
            },
        ));
    }
    row()
        .key("side-title-tabs")
        .min_w(0.)
        .center_y()
        .gap(5.)
        .h_full()
        .child(tabs)
        .child(
            icon(s, p, "side-new", "plus", "新建侧问", !s.read_only)
                .on_press(|s: &mut State, tx: &mut Tx| show(s, tx, NEW, true)),
        )
}

pub(crate) fn drawer(s: &State, p: Palette) -> El {
    let view = &s.live.side.current;
    let id = view.selected().expect("open side detail has a tab");
    let draft = &view.drafts[id];
    let topic = view.topic(id);
    let mut tools = row()
        .w_full()
        .pl(13.)
        .pr(9.)
        .h(DETAIL_HEAD)
        .center_y()
        .gap(1.);
    if let Some(topic) = topic {
        tools = tools.child(
            label(
                if topic.aside { "旁支" } else { "侧问" },
                11.,
                500.,
                p.muted,
            )
            .mr(4.),
        );
    }
    tools = tools.child(
        label(topic.map_or("新侧问", |t| &t.title), 13., 650., p.ink)
            .grow(1.)
            .min_w(0.)
            .mr(4.)
            .truncate(),
    );
    let write = writable(s) && !editing(s);
    if let Some(topic) = topic {
        if topic.status() == Status::Running {
            let target = topic.target();
            tools = tools.child(bound(
                s,
                icon(s, p, "side-stop", "stop", "停止回答", write),
                "side-stop",
                move |s, _| dispatch(s, Action::Stop(target.clone())),
            ));
        } else if topic.status().retryable() {
            let target = topic.target();
            tools = tools.child(bound(
                s,
                icon(
                    s,
                    p,
                    "side-retry",
                    "retry",
                    "重试侧问",
                    write && view.can_ask,
                ),
                "side-retry",
                move |s, _| dispatch(s, Action::Retry(target.clone())),
            ));
        }
        if topic.status() == Status::Complete {
            let inject_title = if topic.aside {
                "转交主线"
            } else {
                "注入主线"
            };
            tools = tools.child(bound(
                s,
                icon(
                    s,
                    if topic.transferred {
                        Palette {
                            secondary: Color::srgb(if s.ui.dark { 0x40dc99 } else { 0x61711a }),
                            ..p
                        }
                    } else {
                        p
                    },
                    "side-inject",
                    if topic.transferred {
                        "check"
                    } else {
                        "arrow-right"
                    },
                    if topic.transferred {
                        "已带回主线"
                    } else {
                        inject_title
                    },
                    write && topic.transfer.is_some(),
                )
                .opacity(
                    if topic.transferred || write && topic.transfer.is_some() {
                        1.
                    } else {
                        0.4
                    },
                ),
                "side-inject",
                ask_confirm,
            ));
            let target = topic.target();
            let copy_id = id.to_owned();
            tools = tools
                .child(bound(
                    s,
                    icon(
                        s,
                        p,
                        "side-branch",
                        "branch",
                        "转为会话分支",
                        write && topic.can_branch,
                    ),
                    "side-branch",
                    move |s, _| dispatch(s, Action::Branch(target.clone())),
                ))
                .child(bound(
                    s,
                    icon(
                        s,
                        p,
                        "side-copy",
                        "copy",
                        "复制当前回答",
                        topic
                            .turns
                            .last()
                            .is_some_and(|t| !t.answer.trim().is_empty()),
                    ),
                    "side-copy",
                    move |s, tx| {
                        if let Some(index) = s
                            .live
                            .side
                            .current
                            .topic(&copy_id)
                            .and_then(|item| item.turns.len().checked_sub(1))
                        {
                            copy(s, tx, &copy_id, index, true);
                        }
                    },
                ));
        }
    }
    tools = tools
        .child(icon(s, p, "side-history", "clock", "查看侧问历史", true).on_press(overview))
        .child(icon(s, p, "side-close", "close", "关闭当前标签", true).on_press(close_tab));
    let mut panel = col()
        .key("side-drawer")
        .w(width(s))
        .h_full()
        .min_h(0.)
        .fill(if s.ui.show_scenery {
            p.chrome.alpha(0.79)
        } else {
            Color::srgb(if s.ui.dark { 0x191b22 } else { 0xf2eadf })
        })
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        // 编辑器默认处理 Escape 时会清除焦点，抽屉必须先处理自己的关闭键。
        .on_key_preview(|s: &mut State, event, tx| event.key == Key::Escape && key(s, event, tx))
        .on_layout_tx(|s: &mut State, _, tx| {
            if compact(s)
                && matches!(tx.focused(), Some("editor" | "stream"))
                && let Some(id) = s.live.side.current.selected()
            {
                tx.focus(
                    if s.read_only {
                        tab_key(id)
                    } else {
                        editor_key(id)
                    },
                    false,
                );
            }
            tx.live_only();
        })
        .child(tools)
        .child(reader(s, p, id, draft, topic))
        .child(composer(s, p, id, draft));
    if let Some(confirm) = &view.confirm {
        panel = panel
            .child(
                el().key("side-confirm-shade")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .fill(if s.ui.dark {
                        Color::srgb(0x03050b).alpha(0.31)
                    } else {
                        Color::srgb(0x2b2216).alpha(0.11)
                    })
                    .on_press(cancel_confirm),
            )
            .child(confirmation_view(s, p, confirm));
    }
    panel
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mounted() -> rune::Runtime<State> {
        let mut state = State::default();
        state.live.client = true;
        state.live.binding = json!({"root":"main","host":"host","window":"main","epoch":1});
        let mut rt = rune::Runtime::new(state, |_, _| el(), (960., 760.), rune::Env::new(true, 1.));
        rt.update(|s, tx| {
            snapshot(
                s,
                tx,
                &json!({"root":"main","canAsk":true,"topics":[{
                    "id":"side","title":"主题","turn":"side:0","transfer":"可以带回的内容",
                    "turns":[{"question":"问题","answer":"回答","status":"complete"}]
                }]}),
            );
            show(s, tx, "side", false);
        });
        rt
    }

    #[test]
    fn side_send_receipt_preserves_main_and_a_newer_side_draft() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            s.draft.replace_text("主草稿");
            let view = &mut s.live.side.current;
            let draft = view.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("先发送");
            draft.paths.push("notes.txt".into());
            submit(s, tx);
            let Some(Intent::Side(sent)) = s.intent.take() else {
                panic!("未发起侧问")
            };
            let draft = s.live.side.current.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("等待回执时继续输入");
            draft.revision += 1;
            reply(s, tx, &sent, &json!({"ok":true,"id":"side"}));
        });
        assert_eq!(rt.state.draft.text, "主草稿");
        let draft = &rt.state.live.side.current.drafts["side"];
        assert_eq!(draft.edit.text, "等待回执时继续输入");
        assert_eq!(draft.paths, ["notes.txt"]);
    }

    #[test]
    fn cancel_and_superseded_confirmation_do_not_create_a_main_write() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            ask_confirm(s, tx);
            cancel_confirm(s, tx);
            inject(s, tx);
            assert!(s.intent.is_none());

            ask_confirm(s, tx);
            s.live.side.current.topics[0].turn = "side:1".into();
            inject(s, tx);
            assert!(s.intent.is_none());
        });
    }
}
