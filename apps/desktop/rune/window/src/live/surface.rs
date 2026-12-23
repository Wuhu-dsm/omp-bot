//! 根据当前表面的语义角色排版，动作标识始终使用上游原值。只保留正在显示的内容。
use super::State;
use crate::mounted::{accepts_input, path_allows};
mod effects;
pub(super) use effects::apply;
mod index;
pub(crate) use index::{
    Author, count as reading_count, incomplete as reading_incomplete, loading as reading_loading,
    page, request as request_reading, request_top as request_reading_top,
    revision as reading_revision, with_entry as with_reading_entry,
};
mod messages;
mod panels;
mod reading;
pub(crate) mod rich;
pub(crate) use panels::{editor_blocked, notices, panel_key, pause_bar, resume_button};
pub(crate) use reading::{observe_tail_scroll, render, rich_key, tail_stop_key};
#[cfg(all(test, feature = "snapshot"))]
mod message_tests;
#[cfg(all(test, feature = "snapshot"))]
mod panel_tests;
use rune::{Mark, MarkRange, TextEdit};
use rune_conversation::replay::offset;

#[cfg(test)]
use serde_json::json;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
};

#[derive(Default)]
pub(super) struct Timeline {
    rows: std::rc::Rc<std::cell::RefCell<Vec<Line>>>,
    index: index::Index,
    mounted_messages: usize,
    reveal_end: Option<usize>,
    chips: Vec<String>,
    draft_chips: Vec<(String, String)>,
    link_rows: BTreeMap<usize, Rc<[super::links::Link]>>,
    panels: panels::Panels,
    sources: HashMap<usize, Source>,
    thinking_sources: HashMap<String, Source>,
    folds: messages::Folds,
    media: Option<Rc<rich::Media>>,
}

pub(crate) fn setup_rich(s: &mut State, wake: rune::Waker) {
    s.live.timeline.media = Some(Rc::new(rich::Media::new(wake)));
}

struct Source {
    id: String,
    owner: String,
    stream: bool,
    tail: bool,
    serial: u64,
    epoch: u64,
}

impl Source {
    fn key(&self, len: usize) -> rune_kit_core::markdown::StreamSourceKey {
        rune_kit_core::markdown::StreamSourceKey::new(self.serial, self.epoch, len)
    }

    fn update(
        old: Option<(Self, String)>,
        id: &str,
        owner: &str,
        text: &str,
        stream: bool,
    ) -> (Self, String) {
        static SERIAL: AtomicU64 = AtomicU64::new(1);
        let (mut source, mut content) =
            old.filter(|(s, _)| s.owner == owner).unwrap_or_else(|| {
                (
                    Self {
                        id: id.into(),
                        owner: owner.into(),
                        stream,
                        tail: true,
                        serial: SERIAL.fetch_add(1, Ordering::Relaxed),
                        epoch: 1,
                    },
                    String::new(),
                )
            });
        if let Some(tail) = text.strip_prefix(content.as_str()) {
            content.push_str(tail);
        } else {
            // Reuse the buffer, but invalidate Rune's append-only proof on a TSP splice.
            let common = content
                .bytes()
                .zip(text.bytes())
                .take_while(|(a, b)| a == b)
                .count();
            let common = text.floor_char_boundary(common);
            content.truncate(common);
            content.push_str(&text[common..]);
            source.epoch = source.epoch.wrapping_add(1);
        }
        source.stream = stream;
        source.tail = true;
        (source, content)
    }
}

pub(super) fn poll_reading(s: &mut State) {
    index::poll(s);
}

pub(crate) fn reading_messages(s: &State) -> usize {
    let t = &s.live.timeline;
    t.index.archive.rows.len() + t.mounted_messages
}

pub(crate) fn reading_content_version(s: &State) -> u64 {
    s.live.timeline.index.content
}

pub(crate) fn reading_lookup<R>(s: &State, key: &str, f: impl FnOnce(&str) -> R) -> Option<R> {
    let t = &s.live.timeline;
    if let Some(i) = t.index.mounted(key) {
        let rows = t.rows.borrow();
        return index::message(rows.get(i)?).map(|(_, body)| f(body));
    }
    t.index
        .archive
        .rows
        .iter()
        .find(|row| row.key == key)
        .map(|row| f(&row.body))
}

pub(crate) fn reading_prompt(s: &State, anchor: &str, forward: bool) -> Option<String> {
    let t = &s.live.timeline;
    let archive = &t.index.archive.rows;
    let i = archive
        .iter()
        .position(|r| r.key == anchor)
        .or_else(|| t.index.mounted(anchor).map(|i| i + archive.len()));
    let range = if forward {
        i.map_or(0, |n| n + 1)..reading_count(s)
    } else {
        0..i.unwrap_or_else(|| reading_count(s))
    };
    let prompt = |i| {
        with_reading_entry(s, i, |key, who, _| {
            (who == Author::User).then(|| key.to_owned())
        })
        .flatten()
    };
    if forward {
        range.filter_map(prompt).next()
    } else {
        range.rev().filter_map(prompt).next()
    }
}

pub(crate) fn draft_chips(s: &State) -> &[(String, String)] {
    &s.live.timeline.draft_chips
}

pub(crate) fn links(s: &State) -> impl DoubleEndedIterator<Item = (usize, &Rc<[super::links::Link]>)> {
    s.live.timeline.link_rows.iter().map(|(&i, links)| (i, links))
}

pub(crate) fn with_link_source<T>(
    s: &State,
    i: usize,
    use_source: impl FnOnce(&str, &[super::links::Link]) -> T,
) -> Option<T> {
    let timeline = &s.live.timeline;
    let rows = timeline.rows.borrow();
    let (_, body) = index::message(rows.get(i)?)?;
    Some(use_source(body, timeline.link_rows.get(&i)?.as_ref()))
}

pub(super) fn message_link_refs(s: &State, i: usize) -> Option<&Rc<[super::links::Link]>> {
    s.live.timeline.link_rows.get(&i)
}

enum Line {
    User(String, String, Vec<std::ops::Range<usize>>),
    Answer(String),
    Item(String, String),
    FileMention(String, String),
    Gallery(Vec<crate::dock::FilePicture>),
    Message(messages::Message),
    Thinking(messages::Thinking),
    Diagnostic(messages::Diagnostic),
    Rich(rich::Block),
}

fn role(node: &Value) -> &str {
    node["p"]["role"].as_str().unwrap_or("")
}

fn user_pills(p: &Value, source: &str) -> Vec<std::ops::Range<usize>> {
    let Some(marks) = p["marks"].as_array() else {
        return Vec::new();
    };
    let mut pills = Vec::new();
    for item in marks {
        let (Some(from), Some(to)) = (item["from"].as_u64(), item["to"].as_u64()) else {
            continue;
        };
        if let (Ok(start), Ok(end)) = (offset(source, from), offset(source, to))
            && start < end
            && source.is_char_boundary(start)
            && source.is_char_boundary(end)
        {
            pills.push(start..end);
        }
    }
    pills
}

fn span_text(p: &Value) -> String {
    p["spans"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| span["t"].as_str())
        .collect()
}

fn status(v: &Value) -> &'static str {
    match v.as_str() {
        Some("running" | "pending") => "进行中",
        Some("done" | "success" | "complete" | "completed") => "已完成",
        Some("error" | "failed") => "未成功",
        Some("cancelled" | "canceled" | "aborted") => "已取消",
        _ => "工具调用",
    }
}

/// 只使用上游给出的图片原子范围。显示标签不写回 OMP，不从正文识别图标。
fn compose(props: &Value) -> TextEdit {
    let text = props["text"].as_str().unwrap_or_default();
    let mut rendered = String::new();
    let mut marks = Vec::new();
    let mut cursor = 0;
    for item in props["decor"].as_array().into_iter().flatten() {
        let atom = &item["richAtom"];
        if item["atom"] == true
            && atom["type"] == "image"
            && let (Some(from), Some(to), Some(n)) = (
                item["from"].as_u64(),
                item["to"].as_u64(),
                atom["n"].as_u64(),
            )
            && let (Ok(start), Ok(end)) = (offset(text, from), offset(text, to))
            && cursor <= start
            && start < end
        {
            rendered.push_str(&text[cursor..start]);
            let begin = rendered.len();
            rendered.push_str(&format!("图片 {n}"));
            marks.push(MarkRange::new(
                begin..rendered.len(),
                Mark::Pill(text[start..end].into()),
            ));
            cursor = end;
        }
    }
    rendered.push_str(&text[cursor..]);
    let mut edit = TextEdit::new(rendered);
    if !marks.is_empty() {
        edit.set_marks(marks);
    }
    edit
}

/// 原子随 Rune 的原生编辑一起移动或删除。仅在提交及比较宿主回显时还原。
pub(crate) fn original(edit: &TextEdit) -> String {
    let mut text = String::new();
    let mut cursor = 0;
    for (range, original) in edit.pills() {
        text.push_str(&edit.text[cursor..range.start]);
        if crate::dock::attachment_pill(original) {
            text.push_str(&edit.text[range.clone()]);
        } else {
            text.push_str(original);
        }
        cursor = range.end;
    }
    text.push_str(&edit.text[cursor..]);
    text
}

enum Projection {
    Full,
    Applied,
    Updated,
}

fn needs_link_rescan(body: &str, prev_len: usize, had_links: bool) -> bool {
    let delta = &body[prev_len..];
    if delta.is_empty() {
        return false;
    }
    // Check an overlap across the append boundary for split schemes like "ht" + "tp://".
    let overlap_start = body.floor_char_boundary(prev_len.saturating_sub(12));
    if super::links::might_contain_links(&body[overlap_start..]) {
        return true;
    }
    let before = &body[..prev_len];
    let trailing_token = !before.ends_with(char::is_whitespace);
    if trailing_token {
        let word_start = before
            .rfind(char::is_whitespace)
            .map_or(0, |at| at + before[at..].chars().next().map_or(1, char::len_utf8));
        if super::links::might_contain_links(&before[word_start..]) {
            return true;
        }
    }
    if had_links {
        delta
            .as_bytes()
            .iter()
            .any(|&b| matches!(b, b'[' | b']' | b'(' | b')' | b'<' | b'>' | b'`' | b'~' | b'\n'))
    } else {
        delta.as_bytes().iter().any(|&b| matches!(b, b'`' | b'~'))
    }
}

// A packet that only edits already projected answer bodies cannot affect tree structure,
// approval, visibility, composer props or focus. All mixed batches use the full projector.
fn text_patch(s: &mut State, msg: &Value) -> std::io::Result<Projection> {
    if msg["op"] != "patch"
        || msg["binding"] != s.live.binding
        || msg["sf"] != s.live.surface
        || msg["sync_draft"] == true
        || s.live.tree.suspended
        || s.live.has_guide()
    {
        return Ok(Projection::Full);
    }
    let t = &mut s.live.timeline;
    let mut rows = t.rows.borrow_mut();
    let Some(ops) = msg["ops"].as_array().filter(|ops| !ops.is_empty()) else {
        return Ok(Projection::Full);
    };
    let mut edits = Vec::with_capacity(ops.len());
    let mut append_only = true;
    for op in ops {
        if !matches!(op[0].as_str(), Some("text" | "splice")) {
            return Ok(Projection::Full);
        }
        let Some(id) = op[1].as_str() else {
            return Ok(Projection::Full);
        };
        let Some(i) = t.index.source_slot(id) else {
            return Ok(Projection::Full);
        };
        if !matches!(rows.get(i), Some(Line::Answer(_)))
            || s.live
                .tree
                .nodes
                .get(id)
                .is_some_and(|node| node.data["p"]["source"].is_string())
        {
            return Ok(Projection::Full);
        }
        append_only &= op[0] == "text" && op[2] == "append";
        edits.push((id, i));
    }
    // Sequence numbers and text ranges are checked by the same applier as full projection.
    s.live.tree.apply_patch(msg)?;
    if edits.iter().any(|(id, _)| {
        s.live
            .tree
            .nodes
            .get(*id)
            .and_then(|n| n.data["p"]["text"].as_str())
            .is_none_or(str::is_empty)
    }) {
        // The packet was already applied; an emptied block changes the row count and needs
        // normal projection of the updated tree, not a second application of the packet.
        return Ok(Projection::Applied);
    }
    for (id, i) in edits {
        if let Line::Answer(body) = &mut rows[i] {
            let next = s.live.tree.nodes[id].data["p"]["text"]
                .as_str()
                .unwrap_or_default();
            let prev_len = body.len();
            let had_links = t.link_rows.contains_key(&i);
            let rescan = if append_only {
                body.push_str(&next[prev_len..]);
                needs_link_rescan(body, prev_len, had_links)
            } else {
                if let Some(source) = t.sources.get_mut(&i) {
                    source.epoch = source.epoch.wrapping_add(1);
                }
                next.clone_into(body);
                true
            };
            if rescan {
                if super::links::might_contain_links(body) {
                    let extracted = super::links::extract(body);
                    if extracted.is_empty() {
                        t.link_rows.remove(&i);
                    } else {
                        t.link_rows.insert(i, extracted);
                    }
                } else {
                    t.link_rows.remove(&i);
                }
            }
        }
    }
    t.index.content = t.index.content.wrapping_add(1);
    s.ui.bind(msg);
    Ok(Projection::Updated)
}

fn stash_draft_if_switching(s: &mut State, message: &Value) {
    if s.live.is_client()
        && let Some(next) = message["binding"]["root"].as_str()
        && !s.ui.current.is_empty()
        && s.ui.current != next
    {
        // 仅暂存仍在输入框里的视图草稿。历史、已发送命令和文件选择不随草稿转移。
        if !s.draft.is_composing() {
            crate::dock::discard_file_pills(&mut s.draft);
        }
        if !s.draft.text.is_empty()
            && !s.draft.is_composing()
            && !omp_protocol::commands::is_session_switch(&s.draft.text)
        {
            s.ui.drafts
                .insert(s.ui.current.clone(), std::mem::take(&mut s.draft));
        }
        s.draft = s.ui.drafts.remove(next).unwrap_or_default();
    }
}

fn reset_turn_state(s: &mut State, message: &Value, input_changed: bool) {
    let binding = &message["binding"];
    let current = &s.live.binding;
    if ["host", "root", "window", "epoch"]
        .iter()
        .any(|&k| current[k] != binding[k])
    {
        s.live.agents = Default::default();
    }
    if input_changed || s.live.surface != message["sf"] || message["op"] == "bind" {
        s.controls.completion_pointer = Default::default();
        s.controls.pressed_item = None;
        s.controls.highlighted = 0;
        s.controls.completion_hidden = false;
        s.controls.model_highlight = None;
        s.controls.model_effort = None;
        s.controls.model_plot = false;
        s.live.completing = None;
    }
    if input_changed
        || (s.live.surface != message["sf"]
            && matches!(
                s.intent,
                Some(
                    crate::Intent::Panel(_)
                        | crate::Intent::Queue(_)
                        | crate::Intent::Usage(_)
                        | crate::Intent::Side(_)
                        | crate::Intent::Paste(_)
                        | crate::Intent::Messages { .. }
                )
            ))
    {
        s.controls.pending_picker = None;
        s.live.clear_waiting();
        s.live.completing = None;
        s.live.refused_edit = None;
        s.choice = Default::default();
        s.intent = None;
    }
}

struct Projected<'a> {
    data: Timeline,
    meta: super::LiveMeta,
    rows: Vec<Line>,
    ids: Vec<String>,
    editor: Value,
    draft: &'a Value,
    tool: Option<(&'a str, &'a str)>,
    model_trigger: bool,
}

fn insert_action(meta: &mut super::LiveMeta, name: &str, id: &Value) {
    if let Some(id) = id.as_str() {
        meta.actions.insert(name.to_owned(), id.to_owned());
    }
}

fn project_rows<'a>(
    s: &mut State,
    nodes: &[&'a Value],
    binding: &Value,
    same_root: bool,
    previous: Option<Value>,
    targets: &mut effects::Targets,
) -> Projected<'a> {
    let is_client = s.live.is_client();
    let is_local = s.live.is_local();
    let by_id: HashMap<_, _> = nodes
        .iter()
        .copied()
        .filter_map(|n| Some((n["id"].as_str()?, n)))
        .collect();
    let ancestor = |node: &Value, choices: &[&str]| {
        let mut next = node["parent"].as_str();
        while let Some(item) = next.and_then(|id| by_id.get(id)) {
            if choices.contains(&role(item)) {
                return Some(*item);
            }
            next = item["parent"].as_str();
        }
        None
    };
    let mut prior = HashMap::new();
    let mut prior_thinking = HashMap::new();
    if same_root {
        let mut slots = std::mem::take(&mut s.live.timeline.sources);
        let mut thinking_slots = std::mem::take(&mut s.live.timeline.thinking_sources);
        for (i, row) in std::mem::take(&mut *s.live.timeline.rows.borrow_mut())
            .into_iter()
            .enumerate()
        {
            match row {
                Line::Answer(body) => {
                    if let Some(src) = slots.remove(&i) {
                        prior.insert(src.id.clone(), (src, body));
                    }
                }
                Line::Thinking(part) => {
                    for seg in part.into_segments() {
                        if let Some(src) = thinking_slots.remove(&seg.id) {
                            prior_thinking.insert(seg.id, (src, seg.text));
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let mut data = Timeline {
        media: s.live.timeline.media.take(),
        folds: if same_root {
            std::mem::take(&mut s.live.timeline.folds)
        } else {
            Default::default()
        },
        ..Timeline::default()
    };
    let mut answer_tails = HashMap::new();
    let mut last_user = None;
    let mut rows = Vec::new();
    let mut ids = Vec::new();
    let mut meta = super::LiveMeta::default();
    let mut model_trigger = false;
    let mut editor = Value::Null;
    let mut draft = &Value::Null;
    let mut tool = None;
    let mut consumed = 0;
    let mut galleries = HashMap::new();
    for (index, &n) in nodes.iter().enumerate() {
        if index < consumed {
            continue;
        }
        let first = rows.len();
        let p = &n["p"];
        let interactive = || path_allows(n, |id| by_id.get(id).copied(), accepts_input);
        let visible = || path_allows(n, |id| by_id.get(id).copied(), |p| p["hidden"] != true);
        if role(n) == "omp.composer.chip"
            || is_client
                && (matches!(
                    role(n),
                    "omp.advisor"
                        | "omp.btw.aside"
                        | "omp.skill"
                        | "omp.notice.info"
                        | "omp.error"
                        | "omp.errorBanner"
                        | "omp.assistant.request"
                        | "omp.thinking"
                        | "omp.thinking.live"
                        | "omp.marker.request"
                        | "omp.overlay.pause"
                        | "omp.overlay.hotkeys"
                        | "omp.hook.loader"
                        | "omp.toast.status"
                ) || (n["k"] == "picker" && p["noun"] == "prompts"))
        {
            // rows() 保证先序。只收本节点的子树，不能把标题、链接或提示词当普通消息再次显示。
            let mut end = index + 1;
            while let Some(next) = nodes.get(end) {
                let mut current = next["parent"].as_str();
                while current.is_some() && current != n["id"].as_str() {
                    current = current
                        .and_then(|id| by_id.get(id))
                        .and_then(|v| v["parent"].as_str());
                }
                if current.is_none() {
                    break;
                }
                end += 1;
            }
            consumed = end;
            if !visible() {
                continue;
            }
            let group = &nodes[index..end];
            if role(n) == "omp.notice.info"
                && ancestor(n, &["omp.status-block"]).is_some()
                && let Some(spans) = group.iter().find_map(|node| node["p"]["spans"].as_array())
                && (p["omp"]["fileMention"].is_object()
                    || spans.first().is_some_and(|span| span["t"] == "Read"))
                && let Some(path_index) = spans.iter().position(|span| span["s"] == "path")
                && let Some(path) = spans[path_index]["t"].as_str()
            {
                let detail = spans
                    .last()
                    .and_then(|span| span["t"].as_str())
                    .unwrap_or_default();
                let meta = &p["omp"]["fileMention"];
                let detail = if meta.is_object() {
                    match meta["status"].as_str() {
                        Some("read") if meta["isImage"] == true => "图片".into(),
                        Some("read") if meta["unknownLines"] == true => "行数未知".into(),
                        Some("read") if meta["lines"].is_u64() => {
                            format!("{} 行", meta["lines"].as_u64().unwrap_or_default())
                        }
                        Some("skipped") => {
                            let size = detail
                                .strip_prefix("skipped: binary, ")
                                .or_else(|| detail.strip_prefix("skipped: "))
                                .map(str::to_owned)
                                .or_else(|| {
                                    meta["byteSize"]
                                        .as_u64()
                                        .map(|bytes| format!("{bytes} B"))
                                })
                                .unwrap_or_default();
                            if meta["binary"] == true || meta["skipReason"] == "binary" {
                                if size.is_empty() {
                                    "已跳过 · 二进制文件".into()
                                } else {
                                    format!("已跳过 · 二进制文件 · {size}")
                                }
                            } else if size.is_empty() {
                                "已跳过".into()
                            } else {
                                format!("已跳过 · {size}")
                            }
                        }
                        _ => detail.to_owned(),
                    }
                } else {
                    match detail {
                        "image" => "图片".into(),
                        "unknown lines" => "行数未知".into(),
                        _ => detail
                            .strip_prefix("skipped: binary, ")
                            .map(|size| format!("已跳过 · 二进制文件 · {size}"))
                            .or_else(|| {
                                detail
                                    .strip_prefix("skipped: ")
                                    .map(|size| format!("已跳过 · {size}"))
                            })
                            .or_else(|| {
                                detail
                                    .strip_suffix(" lines")
                                    .or_else(|| detail.strip_suffix(" line"))
                                    .map(|count| format!("{count} 行"))
                            })
                            .unwrap_or_else(|| detail.to_owned()),
                    }
                };
                rows.push(Line::FileMention(path.to_owned(), detail));
                ids.push(n["id"].as_str().unwrap_or_default().to_owned());
                targets.remember(n, &by_id, first..rows.len());
            } else if role(n) == "omp.composer.chip" {
                if ancestor(n, &["omp.composer.chips"]).is_some()
                    && ancestor(n, &["omp.editor", "omp.user", "omp.assistant"]).map(role)
                        == Some("omp.editor")
                {
                    data.draft_chips.extend(messages::chip(group));
                } else if p["kind"] == "image" {
                    data.chips.push("已附加图片".into());
                }
            } else if let Some(row) =
                messages::project(group, &mut |id, owner, text, stream| {
                    let (src_meta, body) =
                        Source::update(prior_thinking.remove(id), id, owner, text, stream);
                    let key = src_meta.key(body.len());
                    data.thinking_sources.insert(id.to_owned(), src_meta);
                    (body, key)
                })
            {
                rows.push(row);
                ids.push(n["id"].as_str().unwrap_or_default().to_owned());
                for &child in group {
                    targets.remember(child, &by_id, first..rows.len());
                }
            } else {
                data.panels.project(group);
            }
            continue;
        }
        if n["k"] == "image"
            && visible()
            && let Some(id) = p["blob"].as_str()
        {
            let group = ancestor(n, &["omp.reads.images", "omp.user.images"]).unwrap_or(n)["id"]
                .as_str()
                .unwrap_or_default();
            let gallery = *galleries.entry(group).or_insert_with(|| {
                let at = rows.len();
                rows.push(Line::Gallery(Vec::new()));
                at
            });
            if let Line::Gallery(pictures) = &mut rows[gallery] {
                pictures.push(crate::dock::FilePicture {
                    id: id.to_owned(),
                    title: p["alt"]
                        .as_str()
                        .filter(|title| !title.is_empty())
                        .unwrap_or("图片")
                        .to_owned(),
                });
            }
            targets.remember(n, &by_id, gallery..gallery + 1);
        }
        if n["k"] == "attachment"
            && visible()
            && ancestor(n, &["omp.reads.files"]).is_some()
            && let Some(name) = p["name"].as_str()
        {
            rows.push(Line::FileMention(name.to_owned(), "文件".into()));
        }
        let text = p["text"].as_str().unwrap_or("");
        if n["k"] == "editor" && p["sendable"] == true && interactive() {
            editor = n["id"].clone();
            if let Some(composer) = ancestor(n, &["omp.editor"]) {
                insert_action(&mut meta, "dismiss-ghost", &composer["id"]);
                if let Some(menu) = composer["p"]["actions"]["menu"].as_array() {
                    for item in menu {
                        if let Some(act @ ("history-previous" | "history-next")) = item.as_str() {
                            insert_action(&mut meta, act, &composer["id"]);
                        }
                    }
                }
            }
            text.clone_into(&mut s.ui.editor_text);
            s.ui.editor_cursor = p["cursor"].as_u64().unwrap_or_default() as usize;
            draft = p;
        }
        if n["k"] == "effort"
            && (role(n) == "omp.composer.model.effort"
                || ancestor(n, &["omp.composer.effort"]).is_some())
            && visible()
        {
            meta.model_effort = p["level"].as_str().map(str::to_owned);
        }
        if n["k"] == "picker"
            && role(n) == "omp.mention-picker"
            && p["modal"] == false
            && interactive()
        {
            super::composer::mentions(&mut s.ui, n);
            if previous
                .as_ref()
                .is_none_or(|old| old["selected"] != p["selected"] || old["query"] != p["query"])
            {
                s.controls.highlighted = p["items"]
                    .as_array()
                    .and_then(|items| items.iter().position(|item| p["selected"] == item["id"]))
                    .unwrap_or_default();
            }
        }
        if n["k"] == "chart"
            && p["kind"] == "scatter"
            && p["frontier"] == "up-left"
            && s.ui
                .model_picker
                .as_deref()
                .is_some_and(|id| n["parent"] == id)
            && visible()
        {
            s.ui.model_chart = Some(p.clone());
        }
        if n["k"] == "picker" && p["noun"] == "models" {
            if interactive() {
                super::composer::picker(&mut s.ui, n);
            } else {
                meta.model_blocked = true;
            }
        }
        if n["k"] == "list" && ancestor(n, &["omp.autocomplete"]).is_some() && interactive() {
            s.ui.completion = n["id"].as_str().map(String::from);
        }
        if n["k"] == "item" && s.ui.completion.is_some() && interactive() {
            super::composer::completion(&mut s.ui, n);
        }
        let reply = ancestor(n, &["omp.user", "omp.assistant", "omp.assistant.rewound"]);
        let thought_extension = ancestor(n, &["omp.thinking.extension"]).is_some();
        if n["k"] == "md" && visible() && !thought_extension {
            let id = n["id"].as_str().unwrap_or_default();
            let source = p["source"].as_str().unwrap_or(text);
            match reply
                .filter(|_| !source.is_empty())
                .map(|node| (role(node), node))
            {
                Some(("omp.user", node)) => {
                    // 同一条消息的多个正文节点在树的深度优先顺序中相邻。
                    if last_user != Some(&node["id"]) {
                        data.mounted_messages += 1;
                        last_user = Some(&node["id"]);
                    }
                    rows.push(Line::User(id.into(), source.into(), user_pills(p, source)));
                }
                Some((_, node)) => {
                    let stream =
                        p["stream"] == true && n["settled"] != true && node["settled"] != true;
                    let owner = node["id"].as_str().unwrap_or_default();
                    let (src_meta, body) =
                        Source::update(prior.remove(id), id, owner, source, stream);
                    if let Some(last) = answer_tails.insert(owner, first)
                        && let Some(prev) = data.sources.get_mut(&last)
                    {
                        prev.tail = false;
                    }
                    data.sources.insert(first, src_meta);
                    rows.push(Line::Answer(body));
                }
                None => (),
            }
            if rows.get(first).and_then(index::message).is_some()
                && super::links::might_contain_links(source)
            {
                data.link_rows.insert(first, super::links::extract(source));
            }
        }
        if is_client && visible() {
            let inside_tool = ancestor(n, &["omp.tool.bash"]).is_some()
                || n["parent"]
                    .as_str()
                    .and_then(|id| by_id.get(id))
                    .is_some_and(|parent| parent["k"] == "tool");
            let file_hint = n["k"] == "text"
                && ancestor(n, &["omp.status-block"]).is_some()
                && ancestor(n, &["omp.notice.info"]).is_some();
            let semantic_text = !matches!(n["k"].as_str(), Some("text" | "seg"))
                || file_hint
                || matches!(role(n), "omp.assistant.spoken" | "omp.embed");
            if (reply.is_some()
                || inside_tool
                || file_hint
                || thought_extension
                || n["k"] == "progress")
                && semantic_text
                && let Some(block) = rich::Block::project_node(n, thought_extension)
            {
                rows.push(Line::Rich(block));
            }
        }
        if n["k"] == "tool" {
            let name = p["name"]
                .as_str()
                .or_else(|| role(n).strip_prefix("omp.tool."))
                .unwrap_or("工具");
            let target = p["target"].as_str().unwrap_or("");
            rows.push(Line::Item(
                format!("{name} · {}", status(&p["status"])),
                target.into(),
            ));
            if p["status"] == "running" {
                tool = Some((name, target));
            }
        }
        match role(n) {
            "omp.composer.context" => {
                p["label"]
                    .as_str()
                    .unwrap_or_default()
                    .clone_into(&mut s.ui.context_label);
                if let Some(total) = p["total"].as_str() {
                    total.clone_into(&mut s.ui.context_limit);
                } else if let Some(total) = p["total"].as_array() {
                    s.ui.context_limit = total.iter().filter_map(|i| i["t"].as_str()).collect();
                }
            }
            "omp.composer.model" if p["actions"]["click"] == "status.model" => {
                model_trigger = true;
                if interactive() {
                    insert_action(&mut meta, "status.model", &n["id"]);
                }
            }
            "omp.composer.stop" | "omp.working.stop"
                if (is_local || is_client)
                    && p["actions"]["click"] == "interrupt"
                    && visible() =>
            {
                if !interactive() {
                    // 暂时失效的停止按钮不能变成可发送草稿的按钮。
                    meta.stop_blocked = true;
                } else if role(n) == "omp.composer.stop" || !meta.actions.contains_key("stop") {
                    insert_action(&mut meta, "stop", &n["id"]);
                }
            }
            "omp.assistant.abort" if is_client => {
                rows.push(Line::Item("已停止生成".into(), String::new()))
            }
            "omp.fleet.receipt" => rows.push(Line::Item(
                format!("后台任务 · {}", status(&p["status"])),
                p["ref"].as_str().unwrap_or("").into(),
            )),
            "omp.approval.title" => meta.approval_name = Some(text.to_owned()),
            _ => {}
        }
        if p["spans"]
            .as_array()
            .is_some_and(|a| a.iter().any(|v| v["href"].is_string()))
            && ancestor(
                n,
                &[
                    "omp.user",
                    "omp.assistant",
                    "omp.assistant.rewound",
                    "omp.tool.bash",
                    "omp.status-block",
                ],
            )
            .is_none()
            && (!is_client || ancestor(n, &["omp.queue"]).is_none())
        {
            data.chips.push("排队中 · 〔图片〕".into());
        }
        if let Some(act @ ("approve" | "deny")) = p["actions"]["click"].as_str()
            && let Some(request) = ancestor(n, &["omp.approval"])
            && (!is_client
                || binding["approval"].as_str().is_some_and(|token| {
                    !token.is_empty()
                        && request["id"]
                            .as_str()
                            .is_some_and(|id| id.rsplit('/').next() == Some(token))
                }))
            && interactive()
        {
            insert_action(&mut meta, act, &n["id"]);
        }
        if first < rows.len() {
            let id = n["id"].as_str().unwrap_or_default();
            ids.extend((first..rows.len()).enumerate().map(|(slot, _)| {
                if slot == 0 {
                    id.to_owned()
                } else {
                    format!("{id}#{slot}")
                }
            }));
            targets.remember(n, &by_id, first..rows.len());
        }
    }
    data.mounted_messages += answer_tails.len();
    Projected {
        data,
        meta,
        rows,
        ids,
        editor,
        draft,
        tool,
        model_trigger,
    }
}

fn sync_composer(
    s: &mut State,
    message: &Value,
    input_changed: bool,
    editor: &Value,
    draft: &Value,
    old_picker: Option<String>,
    old_props: Option<Value>,
) -> Option<Value> {
    let binding = &message["binding"];
    let current = &s.live.binding;
    // 同一个原生草稿回显不应重建 TextEdit，避免清掉组合输入、选区和撤销栈。
    if !s.live.is_client()
        && (input_changed || message["sync_draft"] == true)
        && (!editor.is_null() || current["root"] != binding["root"])
        && !s.draft.is_composing()
        && original(&s.draft) != draft["text"].as_str().unwrap_or_default()
    {
        s.draft = compose(draft);
    }
    if s.ui.completion.is_none()
        && !s.ui.editor_text.trim_start().starts_with('/')
        && let Some(ghost) = draft["ghost"].as_str()
        && !(ghost.ends_with(" more")
            && ghost
                .trim_start()
                .get(..4)
                .is_some_and(|s| s.eq_ignore_ascii_case("tab ")))
    {
        ghost.clone_into(&mut s.ui.ghost);
    }
    if editor.is_null() {
        s.ui.suggestions.clear();
        s.ui.completion = None;
        s.ui.mention = None;
        s.ui.editor_text.clear();
        s.ui.editor_cursor = 0;
        s.ui.ghost.clear();
    }
    if old_picker != s.ui.model_picker
        || old_props.as_ref().map(|p| &p["level"]) != s.ui.model_props.as_ref().map(|p| &p["level"])
    {
        s.controls.model_effort = None;
    }
    if editor != &s.live.editor {
        s.controls.completion_pointer = Default::default();
        s.controls.pressed_item = None;
    }
    (message["sync_draft"] == true && s.live.is_client() && s.live.completing.is_some())
        .then(|| draft.clone())
}

fn sync_approval_and_readonly(
    s: &mut State,
    tree: &crate::mounted::Surface,
    binding: &Value,
    data: &Timeline,
    meta: &mut super::LiveMeta,
    editor: &mut Value,
) {
    if (data.panels.blocking() && tree.blocking_panel()) || data.panels.overlay_open() {
        *editor = Value::Null;
        meta.actions.clear();
        meta.model_blocked = true;
        s.ui.model_picker = None;
    }
    s.show_approval = meta.actions.contains_key("deny") || meta.actions.contains_key("approve");
    s.read_only = tree.suspended
        || binding["window"] != s.live.key
        || (s.live.is_client()
            && !s.show_approval
            && binding["approval"]
                .as_str()
                .is_some_and(|id| !id.is_empty()))
        || (!s.show_approval
            && editor.is_null()
            && !meta.actions.contains_key("stop")
            && !data.panels.present()
            && !data
                .rows
                .borrow()
                .iter()
                .any(|l| matches!(l, Line::Message(_))));
}

fn sync_surface_meta(
    s: &mut State,
    tree: &crate::mounted::Surface,
    message: &Value,
    binding: &Value,
    data: &mut Timeline,
    meta: super::LiveMeta,
    editor: Value,
    reply: Option<Value>,
) {
    if let Some(crate::Intent::Panel(target)) = s.intent.as_ref()
        && !s.live.is_awaiting()
        && tree.panel_action(&target.id).as_ref() != Some(target)
    {
        s.intent = None;
    }
    if tree.suspended {
        s.intent = None;
        s.live.completing = None;
        s.live.clear_edit_waiting();
    }
    s.live.editor = editor;
    if let Some(reply) = reply {
        super::composer::accept(s, &reply);
    }
    s.live.binding = binding.clone();
    s.live.surface = message["sf"].clone();
    if s.ui.last_title.is_empty()
        && let Some(Line::User(_, text, _)) = data
            .rows
            .borrow()
            .iter()
            .find(|r| matches!(r, Line::User(..)))
    {
        s.ui.last_title = text
            .lines()
            .next()
            .unwrap_or_default()
            .chars()
            .take(80)
            .collect();
    }
    data.folds.retain(&data.rows.borrow());
    s.live.meta = meta;
}

/// 只从上游的节点角色和动作字段获取语义，绝不按回复顺序判断作者。
pub(super) fn bind(s: &mut State, message: &Value) -> std::io::Result<effects::Targets> {
    let mut targets = effects::Targets::requested(message);
    let patched = text_patch(s, message)?;
    if matches!(patched, Projection::Updated) {
        return Ok(targets);
    }
    let mut tree = std::mem::take(&mut s.live.tree);
    let nodes = match patched {
        Projection::Full => match tree.update(message) {
            Ok(nodes) => nodes,
            Err(err) => {
                s.live.tree = tree;
                return Err(err);
            }
        },
        Projection::Applied => tree.rows(),
        Projection::Updated => unreachable!(),
    };
    stash_draft_if_switching(s, message);
    let same_document = s.live.binding["host"] == message["binding"]["host"]
        && s.live.binding["root"] == message["binding"]["root"]
        && s.live.surface == message["sf"];
    if !same_document {
        crate::shell::invalidate_reading(&mut s.ui);
        s.controls.expanded.clear();
        s.ui.copying = None;
        s.ui.feedback.clear();
    }
    s.ui.bind(message);
    s.live.clear_guide();
    let binding = &message["binding"];
    let input_changed = &s.live.binding != binding;
    let same_root = ["host", "root", "window"]
        .iter()
        .all(|&key| s.live.binding[key] == binding[key]);
    reset_turn_state(s, message, input_changed);
    let old_picker = s.ui.model_picker.take();
    let old_props = s.ui.model_props.take();
    s.ui.model_chart = None;
    s.ui.models.clone_from(&s.ui.available_models);
    let previous = s.ui.mention.take();
    s.ui.completion = None;
    s.ui.suggestions.clear();
    s.ui.ghost.clear();
    s.ui.context_label.clear();
    s.ui.context_limit.clear();
    let Projected {
        mut data,
        mut meta,
        rows,
        ids,
        mut editor,
        draft,
        tool,
        model_trigger,
    } = project_rows(s, &nodes, binding, same_root, previous, &mut targets);
    data.index = std::mem::take(&mut s.live.timeline.index);
    data.index.reconcile(ids, same_document);
    data.index.update_tail(&rows, same_document);
    *data.rows.borrow_mut() = rows;
    if let Some((name, target)) = tool {
        meta.approval_file = Some(target.to_owned());
        meta.approval_prompt = Some(if name == "write" && !target.is_empty() {
            format!("允许写入 {target} 吗？")
        } else {
            format!("允许执行 {name} 吗？")
        });
    }
    if model_trigger && !meta.actions.contains_key("status.model") {
        meta.model_blocked = true;
    }
    let reply = sync_composer(
        s,
        message,
        input_changed,
        &editor,
        draft,
        old_picker,
        old_props,
    );
    drop(nodes);
    sync_approval_and_readonly(s, &tree, binding, &data, &mut meta, &mut editor);
    sync_surface_meta(
        s, &tree, message, binding, &mut data, meta, editor, reply,
    );
    s.live.tree = tree;
    s.live.timeline = data;
    Ok(targets)
}

pub(crate) fn gallery_at(
    s: &State,
    index: usize,
) -> Option<std::cell::Ref<'_, [crate::dock::FilePicture]>> {
    std::cell::Ref::filter_map(s.live.timeline.rows.borrow(), |rows| {
        match rows.get(index)? {
            Line::Gallery(pictures) => Some(pictures.as_slice()),
            _ => None,
        }
    })
    .ok()
}

impl Timeline {
    pub(super) fn search(&self, query: &str) -> Option<(String, String)> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return None;
        }
        self.rows.borrow().iter().enumerate().find_map(|(i, line)| {
            let (_, body) = index::message(line)?;
            if !body.to_lowercase().contains(&needle) {
                return None;
            }
            Some((self.index.key(i)?.to_owned(), body.to_owned()))
        })
    }
    pub(super) fn empty(&self) -> bool {
        self.rows.borrow().is_empty()
            && self.index.archive.rows.is_empty()
            && self.chips.is_empty()
            && !self.panels.present()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn has_request_error(&self) -> bool {
        self.rows
            .borrow()
            .iter()
            .rev()
            .take_while(|line| !matches!(line, Line::User(..)))
            .any(|line| matches!(line, Line::Item(title, _) if title.starts_with("请求失败")))
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn messages(&self) -> (Vec<String>, Vec<String>) {
        let mut users = Vec::new();
        let mut texts = Vec::new();
        for line in self.rows.borrow().iter() {
            match line {
                Line::User(_, text, _) => users.push(text.clone()),
                Line::Answer(text) => texts.push(text.clone()),
                _ => {}
            }
        }
        (users, texts)
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn thought_keys(&self) -> Vec<String> {
        self.rows
            .borrow()
            .iter()
            .filter_map(|line| match line {
                Line::Thinking(part) => Some(format!("thought-{}", part.id())),
                _ => None,
            })
            .collect()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn thought_body_keys(&self) -> Vec<String> {
        self.rows
            .borrow()
            .iter()
            .filter_map(|line| match line {
                Line::Thinking(part) => Some(part.segment_keys()),
                _ => None,
            })
            .flatten()
            .collect()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn hotkeys_summary(&self) -> Option<Value> {
        self.panels.hotkeys_summary()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn history_summary(&self) -> Option<Value> {
        self.panels.history_summary()
    }

    /// 只计已分派到正文的助手段，单独核对思考区域不会再产生回复副本。
    #[cfg(any(feature = "snapshot", feature = "test-harness"))]
    pub(super) fn answers(&self) -> usize {
        self.rows
            .borrow()
            .iter()
            .filter(|r| matches!(r, Line::Answer(_)))
            .count()
    }
}

#[cfg(all(test, feature = "snapshot"))]
mod rich_projection_tests {
    use super::*;

    fn snapshot(root: &str, a: &str, b: &str, stream: bool) -> Value {
        json!({"op":"bind","sf":"surface","s":1,
        "binding":{"host":"host","root":root,"window":"main","epoch":1},
        "nodes":[
            {"id":"reply","k":"col","parent":"surface","p":{"role":"omp.assistant"}},
            {"id":"thinking","k":"section","parent":"reply","p":{"role":"omp.thinking","collapsed":true,"took":1500}},
            {"id":"thought","k":"md","parent":"thinking","p":{"text":"**独立思考**"}},
            {"id":"a","k":"md","parent":"reply","p":{"text":a}},
            {"id":"b","k":"md","parent":"reply","p":{"text":b,"stream":stream}}
        ]})
    }

    fn patch(s: &mut State, from: u64, ops: Value) {
        let frame = json!({"op":"patch","sf":"surface","from":from,"s":from+1,"binding":s.live.binding,"ops":ops});
        bind(s, &frame).unwrap();
    }

    #[test]
    fn rich_timeline_edits_and_rebind_preserve_source_segments() {
        let mut s = State::default();
        s.live.origin = super::super::Origin::Client;
        let first = " 首段 **原样**  \n\n";
        bind(&mut s, &snapshot("root", first, "末😀", true)).unwrap();
        let original_key = s.live.timeline.sources[&2].key("末😀".len());
        let thought_open = |s: &State| match &s.live.timeline.rows.borrow()[0] {
            Line::Thinking(thought) => s.live.timeline.folds.thinking_open(thought),
            _ => panic!("思考不是独立块"),
        };
        assert!(!thought_open(&s));
        let timeline = &mut s.live.timeline;
        timeline.folds.toggle_all(&timeline.rows.borrow());
        assert!(thought_open(&s));
        patch(&mut s, 1, json!([["text", "b", "append", "  \n"]]));
        assert_eq!(
            s.live.timeline.sources[&2].key("末😀  \n".len()).epoch,
            original_key.epoch
        );
        patch(&mut s, 2, json!([["splice", "b", 1, 2, "尾🌸"]]));
        assert_eq!(s.live.timeline.messages().1, [first, "末尾🌸  \n"]);
        assert_ne!(
            s.live.timeline.sources[&2].key("末尾🌸  \n".len()).epoch,
            original_key.epoch
        );
        bind(&mut s, &snapshot("root", first, "末尾🌸  \n", false)).unwrap();
        assert_eq!(s.live.timeline.messages().1, [first, "末尾🌸  \n"]);
        assert!(!s.live.timeline.sources[&2].stream && thought_open(&s));
        bind(&mut s, &snapshot("new-root", "新正文", "新结尾", false)).unwrap();
        assert_eq!(s.live.timeline.messages().1, ["新正文", "新结尾"]);
        assert!(!thought_open(&s));
        assert_ne!(
            s.live.timeline.sources[&2].key("新结尾".len()).source_id,
            original_key.source_id
        );
    }

    #[test]
    fn rich_diagnostic_is_one_row_and_does_not_survive_a_host_removal() {
        let mut s = State::default();
        s.live.origin = super::super::Origin::Client;
        let mut frame = snapshot("root", "正文", "尾段", true);
        let nodes = frame["nodes"].as_array_mut().unwrap();
        nodes.extend([
            json!({"id":"request","k":"section","parent":"reply","p":{"role":"omp.assistant.request","collapsed":true}}),
            json!({"id":"phase","k":"row","parent":"request","p":{}}),
            json!({"id":"spin","k":"spinner","parent":"phase","p":{"role":"omp.assistant.request.spin","tone":"warning"}}),
            json!({"id":"status","k":"text","parent":"phase","p":{"spans":[{"t":"no data 60s"}]}}),
            json!({"id":"detail","k":"text","parent":"request","p":{"spans":[{"t":"request req-not-a-real-id"}]}}),
        ]);
        bind(&mut s, &frame).unwrap();
        assert_eq!(s.live.timeline.rows.borrow().len(), 4);
        assert!(matches!(
            s.live.timeline.rows.borrow()[3],
            Line::Diagnostic(_)
        ));
        patch(
            &mut s,
            1,
            json!([["del", "request"], ["text", "b", "append", "恢复"]]),
        );
        assert_eq!(s.live.timeline.rows.borrow().len(), 3);
        assert_eq!(s.live.timeline.messages().1, ["正文", "尾段恢复"]);
    }

    #[test]
    fn needs_link_rescan_handles_split_tokens_and_skips_plain_prose() {
        let base = "参考 https://a.com 完成。\n\n继续";
        assert!(!needs_link_rescan(&format!("{base}输出"), base.len(), true));
        assert!(needs_link_rescan(
            "ht",
            1,
            false
        ) == false);
        assert!(needs_link_rescan("http://", 2, false));
        assert!(needs_link_rescan("www.example.com", 2, false));
        assert!(needs_link_rescan("https://example.com/path", 20, true));
        assert!(needs_link_rescan("[t](https://example.com)", 3, false));
        assert!(needs_link_rescan("```\nhttps://a.com\n```", 16, false));
    }

    #[test]
    fn text_patch_extracts_split_url_tokens_across_chunks() {
        let mut s = State::default();
        s.live.origin = super::super::Origin::Client;
        bind(&mut s, &snapshot("root", "前缀", "ht", true)).unwrap();
        assert!(s.live.timeline.link_rows.is_empty());
        patch(&mut s, 1, json!([["text", "b", "append", "tp://example.com/"]]));
        let urls = |s: &State| -> Vec<String> {
            s.live
                .timeline
                .link_rows
                .values()
                .flat_map(|list| list.iter().map(|l| l.url().to_owned()))
                .collect()
        };
        assert_eq!(urls(&s), ["http://example.com/"]);
        patch(&mut s, 2, json!([["text", "b", "append", "docs"]]));
        assert_eq!(urls(&s), ["http://example.com/docs"]);
        patch(&mut s, 3, json!([["text", "b", "append", " 普通后续文字"]]));
        assert_eq!(urls(&s), ["http://example.com/docs"]);
    }

    #[test]
    fn multi_turn_send_does_not_flash_previous_turn_when_appending_reply_rows() {
        use rune::{Env, Runtime};
        let mut s = State::default();
        s.live.origin = super::super::Origin::Client;
        s.live.key = "main";
        let frame = |seq: u64, nodes: Value| {
            json!({
                "op": "bind",
                "sf": "surface",
                "s": seq,
                "binding": {"host":"host","root":"r1","window":"main","epoch":1},
                "nodes": nodes
            })
        };
        let mut rt = Runtime::new(s, crate::view, (960., 700.), Env::new(true, 1.));
        let mut nodes = vec![
            json!({"id":"ed","k":"editor","parent":"surface","p":{"sendable":true,"text":"","cursor":0}}),
            json!({"id":"u1m","k":"col","parent":"surface","p":{"role":"omp.user"}}),
            json!({"id":"u1","k":"md","parent":"u1m","p":{"text":"第一轮问题"}}),
            json!({"id":"a1m","k":"col","parent":"surface","p":{"role":"omp.assistant"}}),
            json!({"id":"a1","k":"md","parent":"a1m","p":{"text":"第一轮回答\n\n第2段\n\n第3段\n\n第4段\n\n第5段"}}),
        ];
        rt.update(|s, tx| {
            s.ui.overview = false;
            let targets = bind(s, &frame(1, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..6 {
            rt.frame(1. / 60.);
        }
        // Send Q2
        nodes.extend([
            json!({"id":"u2m","k":"col","parent":"surface","p":{"role":"omp.user"}}),
            json!({"id":"u2","k":"md","parent":"u2m","p":{"text":"第二轮问题"}}),
        ]);
        rt.update(|s, tx| {
            let targets = bind(s, &frame(2, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        let mut settled_u2_y = None;
        for f in 0..40 {
            rt.frame(1. / 60.);
            let u2 = rt.presented("line-2").expect("u2 mounted").0;
            let expected = *settled_u2_y.get_or_insert(u2[1]);
            assert!(
                (u2[1] - expected).abs() < 0.01,
                "Q2 f={f} flashed u2_y from {expected} to {}",
                u2[1]
            );
            assert!(
                (expected - 64.0).abs() < 0.01,
                "Q2 f={f} expected pinned at stream top 64.0, got {expected}"
            );
        }
        let settled_u2_y = settled_u2_y.unwrap();
        let settled_latest_h = rt.presented("latest").expect("latest mounted").0[3];
        assert!(settled_latest_h > 200., "expected tail spacer, got {settled_latest_h}");

        // Thinking arrives for Q2
        nodes.extend([
            json!({"id":"a2m","k":"col","parent":"surface","p":{"role":"omp.assistant"}}),
            json!({"id":"t2","k":"section","parent":"a2m","p":{"role":"omp.thinking.live","collapsed":true}}),
            json!({"id":"t2m","k":"md","parent":"t2","p":{"text":"思考中","stream":true}}),
        ]);
        rt.update(|s, tx| {
            let targets = bind(s, &frame(3, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for f in 0..4 {
            rt.frame(1. / 60.);
            let u2 = rt.presented("line-2").expect("u2 mounted").0;
            assert!(
                (u2[1] - settled_u2_y).abs() < 0.01,
                "THINK f={f} jumped u2_y from {settled_u2_y} to {}",
                u2[1]
            );
        }

        // First answer token arrives for Q2
        nodes.push(json!({"id":"a2","k":"md","parent":"a2m","p":{"text":"第二轮开始回答","stream":true}}));
        rt.update(|s, tx| {
            let targets = bind(s, &frame(4, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for f in 0..4 {
            rt.frame(1. / 60.);
            let u2 = rt.presented("line-2").expect("u2 mounted").0;
            assert!(
                (u2[1] - settled_u2_y).abs() < 0.01,
                "ANS f={f} jumped u2_y from {settled_u2_y} to {}",
                u2[1]
            );
        }

        // Long answer overflowing viewport should transition cleanly back to following the bottom
        let long_ans = (1..=40).map(|n| format!("第{n}段长回复内容")).collect::<Vec<_>>().join("\n\n");
        nodes.pop();
        nodes.push(json!({"id":"a2","k":"md","parent":"a2m","p":{"text": long_ans, "stream": true}}));
        rt.update(|s, tx| {
            let targets = bind(s, &frame(5, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for f in 0..4 {
            rt.frame(1. / 60.);
            if f >= 1 {
                let stream = rt.presented("stream").expect("stream").0;
                let a2 = rt.presented("line-4").expect("a2 mounted").0;
                let latest = rt.presented("latest").expect("latest mounted").0;
                let stream_bottom = stream[1] + stream[3] - 12.0;
                assert!(
                    (a2[1] + a2[3] - stream_bottom).abs() < 0.5,
                    "LONG f={f} expected bottom {stream_bottom}, got {}",
                    a2[1] + a2[3]
                );
                assert!(latest[3] < 0.5, "LONG f={f} expected collapsed spacer, got {}", latest[3]);
            }
        }

        // Send Q3 after long answer: must land pinned at 64.0 from frame 0
        nodes.extend([
            json!({"id":"u3m","k":"col","parent":"surface","p":{"role":"omp.user"}}),
            json!({"id":"u3","k":"md","parent":"u3m","p":{"text":"第三轮问题"}}),
        ]);
        rt.update(|s, tx| {
            let targets = bind(s, &frame(6, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for f in 0..4 {
            rt.frame(1. / 60.);
            let u3 = rt.presented("line-5").expect("u3 mounted").0;
            assert!(
                (u3[1] - settled_u2_y).abs() < 0.01,
                "Q3 f={f} flashed u3_y from {settled_u2_y} to {}",
                u3[1]
            );
        }

        // Opening an already-long existing session (!same_document) must open at the bottom, not pin the last prompt.
        let mut s2 = State::default();
        s2.live.origin = super::super::Origin::Client;
        s2.live.key = "main";
        let mut rt2 = Runtime::new(s2, crate::view, (960., 700.), Env::new(true, 1.));
        rt2.update(|s, tx| {
            s.ui.overview = false;
            let targets = bind(s, &frame(1, Value::Array(nodes[..nodes.len() - 2].to_vec()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..3 {
            rt2.frame(1. / 60.);
        }
        let stream2 = rt2.presented("stream").expect("stream2").0;
        let a2_open = rt2.presented("line-4").expect("a2 open").0;
        assert!(
            (a2_open[1] + a2_open[3] - (stream2[1] + stream2[3] - 12.0)).abs() < 0.5,
            "initial long session load must open at bottom"
        );
    }

    #[test]
    fn empty_session_turn_overflowing_in_steps_resumes_bottom_follow() {
        use rune::{Env, Runtime};
        let mut s = State::default();
        s.live.origin = super::super::Origin::Client;
        s.live.key = "main";
        let frame = |seq: u64, nodes: Value| {
            json!({
                "op": "bind",
                "sf": "surface",
                "s": seq,
                "binding": {"host":"host","root":"r1","window":"main","epoch":1},
                "nodes": nodes
            })
        };
        let mut rt = Runtime::new(s, crate::view, (960., 760.), Env::new(true, 1.));
        let mut nodes = vec![
            json!({"id":"ed","k":"editor","parent":"surface","p":{"sendable":true,"text":"","cursor":0}}),
        ];
        rt.update(|s, tx| {
            s.ui.overview = false;
            let targets = bind(s, &frame(1, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..3 { rt.frame(1. / 60.); }
        // User asks Q1 in empty session + collapsed thinking arrives.
        nodes.extend([
            json!({"id":"u1m","k":"col","parent":"surface","p":{"role":"omp.user"}}),
            json!({"id":"u1","k":"md","parent":"u1m","p":{"text":"检查流式富内容"}}),
            json!({"id":"a1m","k":"col","parent":"surface","p":{"role":"omp.assistant"}}),
            json!({"id":"t1","k":"section","parent":"a1m","p":{"role":"omp.thinking.live","collapsed":true}}),
            json!({"id":"t1m","k":"md","parent":"t1","p":{"text":"先核对分式","stream":true}}),
        ]);
        rt.update(|s, tx| {
            let targets = bind(s, &frame(2, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..4 { rt.frame(1. / 60.); }
        let start = "分段起点\n\n| 通道 | 读数 |\n| :--- | ---: |\n| 温度 | 42 |\n| 速度 | 7 |\n\n```rust\nfn first() -> u32 { 42 }\n```\n\n```python\ndef second():\n";
        nodes.push(json!({"id":"a1","k":"md","parent":"a1m","p":{"text": start, "stream": true}}));
        rt.update(|s, tx| {
            let targets = bind(s, &frame(3, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..4 { rt.frame(1. / 60.); }
        eprintln!("AFTER START: room_armed={} tail={:?} target={} stream={:?}", rt.state.live.timeline.index.tail_room_active(), rt.state.live.timeline.index.tail_measured(), reading::tail_target(&rt.state), rt.presented("stream").map(|v| v.0));
        // Simulate sibling row (thinking) expanding in the same frame as answer crossing viewport height.
        let more = format!("{start}    return 1\n```\n\n{}\n\n{}", "段落\n\n".repeat(12), "<iframe title=\"网页\" src=\"https://example.invalid/\"></iframe>");
        nodes[4] = json!({"id":"t1","k":"section","parent":"a1m","p":{"role":"omp.thinking.live","collapsed":false}});
        nodes[5] = json!({"id":"t1m","k":"md","parent":"t1","p":{"text":"思考补充了更多行\n\n第二行\n\n第三行","stream":true}});
        nodes.pop();
        nodes.push(json!({"id":"a1","k":"md","parent":"a1m","p":{"text": more, "stream": true}}));
        rt.update(|s, tx| {
            let targets = bind(s, &frame(4, Value::Array(nodes.clone()))).unwrap();
            apply(s, tx, targets);
        });
        for _ in 0..4 { rt.frame(1. / 60.); }
        let stream = rt.presented("stream").expect("stream").0;
        let a1 = rt.presented("line-2").expect("a1").0;
        assert!((a1[1] + a1[3] - (stream[1] + stream[3] - 12.0)).abs() < 1.0, "expected bottom follow after sibling + answer crossed viewport");
    }
}
