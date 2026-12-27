//! Keep the 50-entry switch fast. Only an explicit scroll/search requests older rows.
use super::{OmpAppShell, ShellScreen, panels::Panel, tokens::ShellTokens, transcript::turn_row_key};
use omp_protocol::{RenderBlockCategory as Kind, SessionViewSnapshot, TurnProjection};
use rune::{El, Key, KeyEvent, Tx};
use std::{
    collections::HashMap,
    sync::{Arc, mpsc},
};

mod snippet;
use snippet::{SearchText, Snippet};

const SCOPES: [&str; 7] = ["全部", "聊天", "操作", "资料空间", "文件", "文本", "用户"];

/// Remember the row as well as the pixel offset. Extending the prefix and changing
/// the width of the conversation may both invalidate an absolute scroll offset.
pub(super) enum ReadingPosition {
    Following,
    Detached { y: f32, anchor: Option<(String, f32)> },
}

impl ReadingPosition {
    pub(super) fn restore(self, tx: &mut Tx) {
        match self {
            Self::Following => tx.scroll_to_bottom_instant("transcript-scroll"),
            Self::Detached { y, anchor } => {
                tx.release_stick_bottom("transcript-scroll");
                if let Some((key, at)) = anchor {
                    tx.scroll_key_to(key, at)
                } else {
                    tx.scroll_to_instant("transcript-scroll", 0., y)
                }
            }
        }
    }
}

struct Line {
    key: String,
    title: String,
    scope: usize,
    block: Option<String>,
    body: SearchText,
}

struct Hit {
    key: String,
    title: String,
    snippet: Snippet,
    block: Option<String>,
}

struct Highlight {
    key: String,
    query: String,
    block: Option<String>,
}

struct Query {
    index: Arc<Vec<Line>>,
    text: String,
    scope: usize,
    result: mpsc::Sender<Vec<Hit>>,
}

fn search_queue(waker: Option<rune::Waker>) -> mpsc::Sender<Query> {
    let (sender, requests) = mpsc::channel::<Query>();
    std::thread::spawn(move || {
        while let Ok(first) = requests.recv() {
            // One worker per open search. Coalesce input while a previous scan runs.
            let job = requests.try_iter().last().unwrap_or(first);
            let hits = matches(&job.index, &job.text, job.scope);
            if job.result.send(hits).is_ok()
                && let Some(w) = &waker
            {
                w()
            }
        }
    });
    sender
}

#[derive(Default)]
pub(super) struct History {
    pending: Option<mpsc::Receiver<Result<SessionViewSnapshot, String>>>,
    loaded: bool,
    scope: usize,
    index: Arc<Vec<Line>>,
    indexed: Option<u64>,
    queue: Option<mpsc::Sender<Query>>,
    matches: Vec<Hit>,
    answer: Option<mpsc::Receiver<Vec<Hit>>>,
    original: Option<ReadingPosition>,
    query_revision: u64,
    highlight: Option<Highlight>,
}

fn index_rows(turns: &[TurnProjection], bodies: &HashMap<String, String>) -> Vec<Line> {
    let mut lines = Vec::new();
    for turn in turns {
        if turn.role == "user" || turn.blocks.is_empty() {
            lines.push(Line {
                key: turn_row_key(turn),
                title: if turn.role == "user" { "用户" } else { "回复" }.into(),
                scope: if turn.role == "user" { 6 } else { 1 },
                block: Some(format!(
                    "{}-{}",
                    if turn.role == "user" { "user" } else { "md-preview" },
                    turn.entry_id
                )),
                body: SearchText::new(
                    turn.preview_text.clone(),
                    turn.role != "user" || super::rich::user_markdown(&turn.preview_text),
                ),
            });
            continue;
        }
        for b in &turn.blocks {
            if b.segment_id.starts_with("image-") {
                continue;
            }
            let scope = match b.category {
                Kind::MarkdownText => 1,
                Kind::Thinking => 5,
                Kind::FileRead | Kind::FileEdit => 4,
                Kind::MemoryAndMeta | Kind::WebAndSearch => 3,
                _ => 2,
            };
            let body = bodies.get(&b.block_id).unwrap_or(&b.summary);
            let mention = b.segment_id.starts_with("mention-");
            let markdown = !mention
                && (b.category == Kind::MarkdownText
                    || (b.category != Kind::Thinking && super::rich::tool_markdown(b.category, body)));
            let body = if mention { format!("{} · {body}", b.title) } else { body.clone() };
            lines.push(Line {
                key: turn_row_key(turn),
                scope,
                block: Some(b.block_id.clone()),
                title: super::transcript::category_badge(b.category).into(),
                body: SearchText::new(body, markdown),
            })
        }
    }
    lines
}

fn matches(index: &[Line], query: &str, scope: usize) -> Vec<Hit> {
    let mut hits = Vec::new();
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return hits;
    }
    for item in index {
        if !(scope == 0
            || item.scope == scope
            || scope == 1 && item.scope == 6
            || scope == 5 && item.scope == 1
            || scope == 2 && matches!(item.scope, 3 | 4))
        {
            continue;
        }
        if let Some(snippet) = item.body.find(&q) {
            hits.push(Hit {
                key: item.key.clone(),
                block: item.block.clone(),
                title: item.title.clone(),
                snippet,
            });
        }
    }
    hits
}

impl OmpAppShell {
    pub(super) fn save_position(&mut self, tx: &mut Tx, slot: fn(&mut Self) -> &mut Option<ReadingPosition>) {
        if !self.transcript_far_from_bottom {
            *slot(self) = Some(ReadingPosition::Following);
            return;
        }
        let y = self.scenery.scroll_y;
        *slot(self) = Some(ReadingPosition::Detached { y, anchor: None });
        tx.read_anchor("transcript-rows", move |s: &mut Self, anchor, _| {
            if let Some(ReadingPosition::Detached { anchor: prior, .. }) = slot(s) {
                *prior = anchor
            }
        });
    }

    pub(super) fn fetch_history(&mut self) {
        if self.history.pending.is_some() || self.history.loaded || self.screen != ShellScreen::Conversation {
            return;
        }
        let count = self
            .session_items
            .iter()
            .find(|s| s.summary.session_id == self.active_session_id)
            .map(|i| i.summary.turn_count as usize)
            .unwrap_or(0);
        if self.active_turns.len() < 50 && count <= self.active_turns.len() {
            return;
        }
        let sid = self.active_session_id.clone();
        let boundary = self.supervisor_handle();
        let waker = self.waker.clone();
        let (tx, rx) = mpsc::channel();
        self.history.pending = Some(rx);
        std::thread::spawn(move || {
            let res = boundary.read_history(&sid, count.max(10_000)).map_err(|e| e.to_string());
            if tx.send(res).is_ok()
                && let Some(w) = waker
            {
                w()
            }
        });
    }

    pub(super) fn poll_history(&mut self) -> bool {
        let mut changed = false;
        if let Some(result) = self.history.pending.as_ref().and_then(|r| r.try_recv().ok()) {
            self.history.pending = None;
            match result {
                Ok(mut snapshot) => {
                    // Never replace live state, pending approvals, or an in-flight request with
                    // a background snapshot. The receiver itself is dropped on every switch.
                    let (mut older, mut bodies) = super::notifications::project_entries(self, &mut snapshot);
                    if let Some(first) = self.active_turns.first()
                        && let Some(cut) = older.iter().position(|t| t.entry_id == first.entry_id)
                    {
                        older.truncate(cut);
                        older.append(&mut self.active_turns);
                        bodies.extend(self.block_bodies.drain());
                        self.active_turns = older;
                        self.block_bodies = bodies;
                        self.turn_version = self.turn_version.wrapping_add(1);
                    }
                    self.history.loaded = true;
                    if self.panels.kind == Panel::Links {
                        self.collect_links()
                    }
                    if self.panels.kind == Panel::Reading {
                        self.index_history()
                    }
                }
                Err(e) => self.last_error = Some(format!("无法读取历史记录 · {e}")),
            }
            changed = true;
        }
        if let Some(hits) = self.history.answer.as_ref().and_then(|r| r.try_recv().ok()) {
            self.history.matches = hits;
            self.history.answer = None;
            changed = true;
        }
        changed
    }

    pub(super) fn open_search(&mut self, tx: &mut Tx) {
        self.save_position(tx, |s| &mut s.history.original);
        self.show_panel(Panel::Reading, tx);
        self.search_focus(true);
        self.fetch_history();
        if self.history.pending.is_none() {
            self.index_history()
        }
    }

    fn index_history(&mut self) {
        self.history.indexed = None;
        self.search_changed();
    }

    fn search_changed(&mut self) {
        self.panels.selected = 0;
        self.clear_search_highlight();
        self.history.matches.clear();
        // Each edit replaces the receiving endpoint so stale answers cannot be published.
        self.history.answer = None;
        self.history.query_revision = self.history.query_revision.wrapping_add(1);
        if self.history.pending.is_some() || self.panels.filter.text.trim().is_empty() {
            return;
        }
        if self.history.indexed != Some(self.turn_version) {
            self.history.index = Arc::new(index_rows(&self.active_turns, &self.block_bodies));
            self.history.indexed = Some(self.turn_version);
        }
        let (tx, rx) = mpsc::channel();
        let query = Query {
            index: self.history.index.clone(),
            text: self.panels.filter.text.clone(),
            scope: self.history.scope,
            result: tx,
        };
        let sender = self.history.queue.get_or_insert_with(|| search_queue(self.waker.clone()));
        if sender.send(query).is_ok() {
            self.history.answer = Some(rx)
        } else {
            self.history.queue = None;
            self.last_error = Some("搜索未完成，请重新输入".into())
        }
    }

    // Update the two app-owned edits in the same transaction as the modal.
    // Otherwise Rune must discard the just-measured rich tree to sync focus
    // while removing the search rows. Keep the normal Tx request for the
    // actual keyboard target and the same undo boundary as Rune's focus sync.
    fn search_focus(&mut self, opening: bool) {
        self.panels.filter.focused = opening;
        let editor = self.active_composer_mut();
        if editor.focused == opening {
            editor.break_history_group();
            editor.focused = !opening;
        }
    }

    pub(super) fn end_search(&mut self, tx: &mut Tx) {
        self.search_focus(false);
        self.history.answer = None;
        self.history.index = Arc::default();
        self.history.queue = None;
        self.history.indexed = None;
        self.history.matches.clear();
        if let Some(position) = self.history.original.take() {
            self.clear_search_highlight();
            position.restore(tx)
        }
    }

    fn clear_search_highlight(&mut self) {
        if self.history.highlight.take().is_some() {
            self.turn_version = self.turn_version.wrapping_add(1)
        }
    }

    pub(super) fn revealing(&self, id: &str) -> bool {
        self.history.highlight.as_ref().and_then(|h| h.block.as_deref()) == Some(id)
    }

    pub(super) fn highlight_markdown(&self, id: &str, src: &str, md: rune_kit::Markdown) -> rune_kit::Markdown {
        use rune_kit_core::markdown::{Case, Highlight, find};
        let Some(hit) = &self.history.highlight else { return md };
        let Some(block) = hit.block.as_deref() else { return md };
        if id != block && !["md-", "edit-", "tool-"].iter().any(|prefix| id.strip_prefix(prefix) == Some(block)) {
            return md;
        }
        let matches = find(src, &hit.query, Case::Insensitive);
        md.highlights(matches.into_iter().enumerate().map(|(i, ranges)| {
            let style = if i == 0 {
                Highlight::new().key("reader-active-hit").current_match(true)
            } else {
                Highlight::new()
            };
            (ranges, style)
        }))
    }

    pub(super) fn highlight_row(&self, t: &ShellTokens, turn: &TurnProjection, el: El) -> El {
        let Some(h) = &self.history.highlight else { return el };
        if h.key != turn_row_key(turn) {
            return el;
        }
        let mut first = true;
        el.highlight_texts(|content| {
            let normalized = content.to_lowercase();
            normalized
                .match_indices(&h.query)
                .filter_map(|(at, m)| {
                    let range = at..at + m.len();
                    content.get(range.clone())?;
                    let highlight = rune::TextHighlight::new(range, t.warn.alpha(0.4));
                    Some(if std::mem::take(&mut first) { highlight.key("reader-active-hit") } else { highlight })
                })
                .collect::<Vec<_>>()
        })
    }

    fn reveal_hit(&mut self, i: usize, keep: bool, tx: &mut Tx) {
        let Some(hit) = self.history.matches.get(i) else { return };
        self.history.highlight = Some(Highlight {
            key: hit.key.clone(),
            block: hit.block.clone(),
            query: self.panels.filter.text.trim().to_lowercase(),
        });
        self.turn_version = self.turn_version.wrapping_add(1);
        tx.release_stick_bottom("transcript-scroll");
        tx.scroll_center_in_instant("transcript-scroll", hit.key.clone());
        tx.scroll_center_in_instant("transcript-scroll", format!("{}/reader-active-hit", hit.key));
        if keep {
            self.history.original = None;
            self.close_panel(tx);
        }
    }

    pub(super) fn search_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        let n = self.history.matches.len().max(1);
        let mut select = |prev: bool, tx: &mut Tx| {
            self.panels.selected = (self.panels.selected + if prev { n - 1 } else { 1 }) % n;
            tx.scroll_into_view_in("reader-results", format!("reader-match-{}", self.panels.selected));
        };
        match e.key {
            Key::Up | Key::Down => select(e.key == Key::Up, tx),
            Key::Tab => {
                self.history.scope = (self.history.scope + if e.mods.shift { 6 } else { 1 }) % 7;
                self.search_changed();
            }
            Key::Enter => {
                if e.mods.shift {
                    select(true, tx)
                }
                let keep = e.mods.cmd || e.mods.ctrl;
                self.reveal_hit(self.panels.selected, keep, tx);
                if !keep && !e.mods.shift && n > 1 {
                    self.panels.selected = (self.panels.selected + 1) % n;
                    tx.scroll_into_view_in("reader-results", format!("reader-match-{}", self.panels.selected));
                }
            }
            _ => return false,
        }
        true
    }
}

mod view;
