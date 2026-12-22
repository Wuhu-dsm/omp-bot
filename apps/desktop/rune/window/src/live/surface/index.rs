use super::{Line, State, Timeline};
use rune::{Tx, VirtualDocumentCopyRange};
use serde_json::Value;
use std::{collections::HashMap, rc::Rc};

#[derive(Default)]
pub(super) struct Index {
    ids: Vec<String>,
    keys: Vec<String>,
    slots: HashMap<String, usize>,
    next: usize,
    pub(super) content: u64,
    pub(super) revision: u64,
    pub(super) prefix: u64,
    pub(super) archive: Archive,
    pub(super) tail: Tail,
}

impl Index {
    pub(super) fn reconcile(&mut self, ids: Vec<String>, same: bool) {
        if !same {
            self.archive = Archive::default();
            self.tail = Tail::default();
            self.ids.clear();
            self.keys.clear();
            self.slots.clear();
            self.next = 0;
            self.prefix = self.prefix.wrapping_add(1);
            self.revision = self.revision.wrapping_add(1);
        }
        if ids.starts_with(&self.ids) {
            for (i, id) in ids.iter().enumerate().skip(self.ids.len()) {
                self.slots.insert(id.clone(), i);
                self.keys.push(format!("line-{}", self.next));
                self.next += 1;
            }
        } else {
            // If head rows were evicted from the mounted window while Archive had finished,
            // mark Archive stale (keeping existing rows visible until refetched) so scrolling
            // up or searching bridges the newly evicted gap without dropping messages.
            if same
                && !self.ids.is_empty()
                && ids.first() != self.ids.first()
                && self.archive.finished
            {
                self.archive.finished = false;
                self.archive.next = None;
                self.archive.staging.clear();
            }
            let old: HashMap<_, _> = self
                .ids
                .iter()
                .map(String::as_str)
                .zip(self.keys.drain(..))
                .collect();
            let mut old = old;
            self.keys = ids
                .iter()
                .map(|id| {
                    old.remove(id.as_str()).unwrap_or_else(|| {
                        let key = format!("line-{}", self.next);
                        self.next += 1;
                        key
                    })
                })
                .collect();
            self.prefix = self.prefix.wrapping_add(1);
            self.revision = self.revision.wrapping_add(1);
            self.slots = ids
                .iter()
                .enumerate()
                .map(|(i, id)| (id.clone(), i))
                .collect();
        }
        self.ids = ids;
        self.content = self.content.wrapping_add(1);
    }

    pub(super) fn update_tail(&mut self, rows: &[Line], same_document: bool) {
        self.tail.update(rows, &self.keys, same_document);
    }

    pub(super) fn take_pending_turn_scroll(&mut self) -> Option<String> {
        self.tail.pending_scroll.take()
    }

    pub(crate) fn tail_room_active(&self) -> bool {
        self.tail.room_armed
    }

    pub(crate) fn observe_tail_scroll(&mut self, pos: rune::ScrollPos) {
        if pos.source == rune::ScrollSource::Direct {
            let at_bottom = pos.max[1] - pos.offset[1] <= 1.0;
            self.tail.manual_scroll = !at_bottom;
        } else if pos.max[1] - pos.offset[1] <= 1.0 {
            self.tail.manual_scroll = false;
        }
    }

    pub(crate) fn tail_stop_key(&self, target: f32) -> &str {
        if self.tail.room_armed && self.tail.measured().is_none_or(|h| h < target) {
            self.tail.first_key.as_deref().unwrap_or("")
        } else {
            ""
        }
    }

    pub(crate) fn tail_measured(&self) -> Option<f32> {
        self.tail.measured()
    }

    pub(super) fn source_slot(&self, id: &str) -> Option<usize> {
        self.slots.get(id).copied()
    }

    pub(super) fn key(&self, i: usize) -> Option<&str> {
        self.keys.get(i).map(String::as_str)
    }

    pub(super) fn mounted(&self, key: &str) -> Option<usize> {
        self.keys.iter().position(|candidate| candidate == key)
    }
}

#[derive(Default)]
pub(super) struct Tail {
    first: usize,
    count: usize,
    room_armed: bool,
    manual_scroll: bool,
    first_key: Option<String>,
    pending_scroll: Option<String>,
    seen: u64,
    heights: HashMap<String, (f32, u64)>,
    total: f32,
}

fn line_key_seq(key: &str) -> Option<usize> {
    key.strip_prefix("line-")?.parse().ok()
}

impl Tail {
    pub(super) fn update(&mut self, rows: &[Line], keys: &[String], same_document: bool) {
        let user = rows.iter().rposition(|row| matches!(row, Line::User(..)));
        let first = user.unwrap_or(0);
        let first_key = keys.get(first).cloned();
        if self.first_key != first_key {
            let newer = same_document
                && user.is_some()
                && match (
                    self.first_key.as_deref().and_then(line_key_seq),
                    first_key.as_deref().and_then(line_key_seq),
                ) {
                    (Some(old), Some(new)) => new > old,
                    (None, Some(_)) => true,
                    _ => false,
                };
            self.heights.clear();
            self.total = 0.;
            self.pending_scroll = if newer { first_key.clone() } else { None };
            self.room_armed = newer;
            self.manual_scroll = false;
            self.first_key = first_key;
        }
        if user.is_none() {
            self.room_armed = false;
        }
        self.first = first;
        self.count = rows.len().saturating_sub(first);
        self.seen = self.seen.wrapping_add(1);
        if !self.heights.is_empty() {
            for key in keys.get(first..).into_iter().flatten() {
                if let Some((_, stamp)) = self.heights.get_mut(key) {
                    *stamp = self.seen;
                }
            }
            let seen = self.seen;
            self.heights.retain(|_, (_, stamp)| *stamp == seen);
            self.total = self.heights.values().map(|(h, _)| *h).sum();
        }
    }

    pub(super) fn contains(&self, i: usize) -> bool {
        (self.first..self.first + self.count).contains(&i)
    }

    pub(super) fn measure(&mut self, key: &str, height: f32) -> bool {
        if !height.is_finite() || height < 0. {
            return false;
        }
        if let Some((old, _)) = self.heights.get_mut(key) {
            if (*old - height).abs() < 0.01 {
                return false;
            }
            *old = height;
        } else {
            self.heights.insert(key.to_owned(), (height, self.seen));
        }
        self.total = self.heights.values().map(|(h, _)| *h).sum();
        true
    }

    pub(super) fn disarm_room(&mut self) {
        self.room_armed = false;
    }

    pub(super) fn manual_scroll(&self) -> bool {
        self.manual_scroll
    }

    pub(super) fn measured(&self) -> Option<f32> {
        (!self.heights.is_empty()).then_some(self.total)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Author {
    User,
    Assistant,
}

impl Author {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::User => "你",
            Self::Assistant => "助手",
        }
    }
}

pub(super) fn message(line: &Line) -> Option<(Author, &str)> {
    match line {
        Line::User(_, body, _) => Some((Author::User, body)),
        Line::Answer(body) => Some((Author::Assistant, body)),
        _ => None,
    }
}

pub(super) struct Archived {
    pub(super) key: String,
    pub(super) author: Author,
    pub(super) body: String,
    node: Option<String>,
}

#[derive(Default)]
pub(super) struct Archive {
    pub(super) rows: Rc<Vec<Archived>>,
    staging: Vec<Archived>,
    next: Option<String>,
    wanted: bool,
    pending: bool,
    finished: bool,
    failed: bool,
    top: bool,
}

pub(crate) fn request(s: &mut State) {
    let archive = &mut s.live.timeline.index.archive;
    if !archive.finished {
        archive.wanted = true;
        archive.failed = false;
    }
}

pub(crate) fn request_top(s: &mut State) {
    request(s);
    let archive = &mut s.live.timeline.index.archive;
    archive.top = archive.wanted;
}

pub(crate) fn incomplete(s: &State) -> bool {
    s.live.timeline.index.archive.failed
}

pub(crate) fn loading(s: &State) -> bool {
    let a = &s.live.timeline.index.archive;
    s.live.is_client()
        && s.live.attached()
        && a.wanted
        && !a.finished
        && !a.failed
        && !s.read_only
        && !crate::controls::stopping(s)
}

pub(super) fn poll(s: &mut State) {
    let awaiting = s.live.is_awaiting();
    let a = &mut s.live.timeline.index.archive;
    if a.pending && s.intent.is_none() && !awaiting {
        a.pending = false;
        a.staging.clear();
        a.next = None;
        a.wanted = false;
        a.failed = true;
        a.top = false;
    }
    if !s.live.is_client()
        || s.has_page()
        || !s.live.attached()
        || !s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        || s.show_approval
        || s.read_only
        || s.live.is_waiting()
        || s.intent.is_some()
        || crate::controls::stopping(s)
        || s.draft.is_composing()
    {
        return;
    }
    let a = &mut s.live.timeline.index.archive;
    if a.wanted && !a.pending && !a.finished && !a.failed {
        a.pending = true;
        s.intent = Some(crate::Intent::Messages {
            before: a.next.clone(),
            limit: 256,
        });
    }
}

pub(crate) fn page(s: &mut State, tx: &mut Tx, data: &Value) {
    let timeline = &mut s.live.timeline;
    let a = &mut timeline.index.archive;
    if !a.pending {
        return;
    }
    a.pending = false;
    let Some(rows) = data["rows"].as_array() else {
        a.staging.clear();
        a.next = None;
        a.wanted = false;
        a.failed = true;
        a.top = false;
        return;
    };
    a.staging.extend(rows.iter().filter_map(|row| {
        Some(Archived {
            key: format!("history-{}", row["id"].as_str()?),
            author: match row["role"].as_str()? {
                "user" => Author::User,
                "assistant" => Author::Assistant,
                _ => return None,
            },
            body: row["text"].as_str()?.to_owned(),
            node: row["node"].as_str().map(str::to_owned),
        })
    }));
    if let Some(next) = data["nextCursor"].as_str() {
        a.next = Some(next.to_owned());
        tx.wake_at(0.);
        return;
    }
    a.finished = true;
    a.wanted = false;
    let top = std::mem::take(&mut a.top);
    // A page starts at the root. Find where the first mounted message occurs in that
    // ordered history. Never discard a repeated prompt merely because its text is equal.
    let mut staged = std::mem::take(&mut a.staging);
    let mounted_rows = timeline.rows.borrow();
    let mounted = mounted_rows
        .iter()
        .enumerate()
        .filter_map(|(i, r)| {
            let (author, body) = message(r)?;
            Some((timeline.index.ids.get(i)?.as_str(), author, body))
        })
        .collect::<Vec<_>>();
    if !mounted.is_empty() && !staged.is_empty() {
        let Some(prefix) = overlap(&staged, &mounted) else {
            a.failed = true;
            a.finished = false;
            return;
        };
        staged.truncate(prefix);
    }
    if !staged.is_empty() {
        a.rows = Rc::new(staged);
        timeline.index.prefix = timeline.index.prefix.wrapping_add(1);
        timeline.index.content = timeline.index.content.wrapping_add(1);
        s.live.links.set_archive(
            &s.live.binding,
            &s.live.surface,
            a.rows
                .iter()
                .map(|row| (row.key.as_str(), row.body.as_str())),
        );
        if top {
            tx.read_scroll_offset("stream", |_: &mut State, pos, tx| {
                if pos.is_some_and(|pos| pos.offset[1] <= 5.) {
                    tx.scroll_to_y("stream", 0.);
                }
                tx.live_only();
            });
        }
    }
}

fn overlap(archive: &[Archived], mounted: &[(&str, Author, &str)]) -> Option<usize> {
    let (node, _, _) = *mounted.first()?;
    if let Some(i) = archive
        .iter()
        .position(|row| row.node.as_deref() == Some(node))
    {
        return Some(i);
    }
    let signature = |i: usize| (mounted[i].1, mounted[i].2);
    matching_prefix(
        archive.len(),
        mounted.len(),
        |i, j| signature(i) == signature(j),
        |i, j| (archive[i].author, archive[i].body.as_str()) == signature(j),
    )
    .or_else(|| {
        // A finished assistant entry may have been split into several TSP Markdown nodes.
        // In that case only a unique sequence of at least two user turns can establish a join.
        if mounted[0].1 != Author::User {
            return None;
        }
        let prompts: Vec<_> = mounted
            .iter()
            .filter_map(|(_, author, text)| (*author == Author::User).then_some(*text))
            .collect();
        if prompts.len() < 2 {
            return None;
        }
        let durable: Vec<_> = archive
            .iter()
            .enumerate()
            .filter_map(|(i, row)| (row.author == Author::User).then_some((i, row.body.as_str())))
            .collect();
        let at = matching_prefix(
            durable.len(),
            prompts.len(),
            |i, j| prompts[i] == prompts[j],
            |i, j| durable[i].1 == prompts[j],
        )?;
        (durable.len() - at >= 2).then_some(durable[at].0)
    })
}

// Find a unique occurrence of the whole mounted prefix, or extend only the durable suffix
// that matches it. Repeated prompts still take linear time.
fn matching_prefix(
    durable: usize,
    mounted: usize,
    same: impl Fn(usize, usize) -> bool,
    matches: impl Fn(usize, usize) -> bool,
) -> Option<usize> {
    let mut failure = vec![0; mounted];
    for i in 1..mounted {
        let mut j = failure[i - 1];
        while j > 0 && !same(i, j) {
            j = failure[j - 1];
        }
        if same(i, j) {
            j += 1;
        }
        failure[i] = j;
    }
    let mut length = 0;
    let mut complete = None;
    for i in 0..durable {
        while length > 0 && !matches(i, length) {
            length = failure[length - 1];
        }
        if matches(i, length) {
            length += 1;
        }
        if length == mounted {
            if complete.replace(i + 1 - length).is_some() {
                return None;
            }
            length = failure[length - 1];
        }
    }
    complete.or_else(|| (length > 0).then(|| durable - length))
}

pub(crate) fn count(s: &State) -> usize {
    let t = &s.live.timeline;
    t.index.archive.rows.len() + t.rows.borrow().len()
}

pub(crate) fn with_entry<R>(
    s: &State,
    i: usize,
    f: impl FnOnce(&str, Author, &str) -> R,
) -> Option<R> {
    let t = &s.live.timeline;
    let a = &t.index.archive.rows;
    if let Some(row) = a.get(i) {
        return Some(f(&row.key, row.author, &row.body));
    }
    let i = i.checked_sub(a.len())?;
    let rows = t.rows.borrow();
    let (author, body) = message(rows.get(i)?)?;
    Some(f(t.index.key(i)?, author, body))
}

pub(crate) fn revision(s: &State) -> (u64, u64) {
    let index = &s.live.timeline.index;
    (index.revision, index.prefix)
}

fn source_offset(
    source: &str,
    point: &rune::VirtualDocumentEndpoint,
    first: bool,
) -> Option<usize> {
    let path = point.child_path();
    if path.rsplit('/').next() == Some("raw-body") {
        return Some(point.byte_offset());
    }
    let path = path.strip_prefix("reading-content/").unwrap_or(path);
    let block = path
        .strip_prefix("markdown-body/b")?
        .split('/')
        .next()?
        .parse::<usize>()
        .ok()?;
    let blocks = rune_kit_core::markdown::parse_cached(source);
    let rendered = rune_kit_core::markdown::Rendered::new(source);
    // The Kit exposes a flat rendered-text map. Only apply it to text-only documents
    // whose native block sequence matches it; tables, diagrams and lists fall back to Rune.
    if !blocks.iter().all(|b| {
        matches!(
            b,
            rune_kit_core::markdown::Block::Para(_) | rune_kit_core::markdown::Block::Heading(..)
        )
    }) || blocks.len() != rendered.texts().count()
    {
        return None;
    }
    let direct = match blocks.get(block)? {
        rune_kit_core::markdown::Block::Para(text)
        | rune_kit_core::markdown::Block::Heading(_, text) => &text.text,
        _ => return None,
    };
    let shown = rendered.texts().nth(block)?;
    let offset = point.byte_offset();
    if shown != direct || !shown.is_char_boundary(offset) || shown.is_empty() {
        return None;
    }
    if first && offset == 0 && block == 0 {
        return Some(0);
    }
    if !first && offset == shown.len() && block + 1 == blocks.len() {
        return Some(source.len());
    }
    if first && offset < shown.len() {
        let next = offset + shown[offset..].chars().next()?.len_utf8();
        rendered
            .source_ranges(source, block, offset..next)
            .first()
            .map(|r| r.start)
    } else if offset > 0 {
        let prev = shown[..offset].char_indices().next_back()?.0;
        rendered
            .source_ranges(source, block, prev..offset)
            .last()
            .map(|r| r.end)
    } else {
        rendered
            .source_ranges(source, block, 0..shown.chars().next()?.len_utf8())
            .first()
            .map(|r| r.start)
    }
}

pub(super) fn clipboard(
    t: &Timeline,
) -> impl Fn(&VirtualDocumentCopyRange) -> Option<String> + 'static {
    let history = Rc::clone(&t.index.archive.rows);
    let mounted = Rc::clone(&t.rows);
    move |span| {
        let mounted = mounted.borrow();
        let (start, end) = (span.start(), span.end());
        let get = |i: usize| -> Option<(Author, &str)> {
            if let Some(row) = history.get(i) {
                return Some((row.author, &row.body));
            }
            message(mounted.get(i.checked_sub(history.len())?)?)
        };
        let (_, first) = get(start.row_index())?;
        let (_, last) = get(end.row_index())?;
        // For a formatted boundary, Rune knows the rendered selection and its mapping.
        // Never interpret a Markdown child's local byte offset as a source offset.
        let from = source_offset(first, start, true)?;
        let to = source_offset(last, end, false)?;
        if start.row_index() == end.row_index() {
            return first.get(from..to).map(str::to_owned);
        }
        let mut out = first.get(from..)?.to_owned();
        for i in start.row_index() + 1..end.row_index() {
            if let Some((_, body)) = get(i) {
                out.push('\n');
                out.push_str(body);
            }
        }
        out.push('\n');
        out.push_str(last.get(..to)?);
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(s: &str) -> Archived {
        Archived {
            key: s.to_owned(),
            author: Author::User,
            body: s.into(),
            node: None,
        }
    }

    #[test]
    fn repeated_messages_do_not_define_the_history_join() {
        let rows = (0..10_000)
            .map(|_| user("同文"))
            .chain([user("边界"), user("最后")])
            .collect::<Vec<_>>();
        assert_eq!(overlap(&rows, &[("new", Author::User, "同文")]), None);
        assert_eq!(
            overlap(
                &rows,
                &[
                    ("a", Author::User, "同文"),
                    ("b", Author::User, "边界"),
                    ("c", Author::User, "最后"),
                    ("live", Author::User, "继续")
                ]
            ),
            Some(9_999)
        );
    }

    #[test]
    fn cross_screen_copy_keeps_whole_hidden_raw_messages_and_partial_endpoints() {
        let t = Timeline::default();
        t.rows.borrow_mut().extend([
            Line::User("p".into(), "前🙂选".into(), Vec::new()),
            Line::Answer("**源格式**\n\n没有排版裁切".into()),
            Line::User("q".into(), "后🙂未选".into(), Vec::new()),
        ]);
        let range = VirtualDocumentCopyRange {
            revision: 0,
            backward: true,
            list_path: "".into(),
            start: rune::VirtualDocumentEndpoint::new(0, "line-0", "raw-body", "前".len()),
            end: rune::VirtualDocumentEndpoint::new(2, "line-2", "raw-body", "后🙂".len()),
        };
        assert_eq!(
            clipboard(&t)(&range).as_deref(),
            Some("🙂选\n**源格式**\n\n没有排版裁切\n后🙂")
        );
    }

    #[test]
    fn evicting_head_row_invalidates_finished_archive_without_dropping_rows() {
        let mut index = Index::default();
        index.reconcile(vec!["m1".into(), "m2".into(), "m3".into()], true);
        index.archive.finished = true;
        index.archive.rows = Rc::new(vec![user("m0")]);
        index.reconcile(vec!["m2".into(), "m3".into()], true);
        assert!(!index.archive.finished);
        assert_eq!(index.archive.rows.len(), 1);
    }

    #[test]
    fn tail_spacer_does_not_collapse_to_none_when_appending_or_reconciling_current_turn() {
        let mut index = Index::default();
        let rows_t1 = vec![
            Line::User("u1".into(), "Q1".into(), Vec::new()),
            Line::Answer("A1".into()),
        ];
        index.reconcile(vec!["u1".into(), "a1".into()], true);
        index.tail.update(&rows_t1, &index.keys, false);
        let (k0, k1) = (index.key(0).unwrap().to_owned(), index.key(1).unwrap().to_owned());
        index.tail.measure(&k0, 50.);
        index.tail.measure(&k1, 200.);
        assert_eq!(index.tail.measured(), Some(250.));
        assert!(!index.tail.room_armed);

        // User sends Q2 (row 2). Turn 2 starts and Q2 is measured.
        let rows_q2 = vec![
            Line::User("u1".into(), "Q1".into(), Vec::new()),
            Line::Answer("A1".into()),
            Line::User("u2".into(), "Q2".into(), Vec::new()),
        ];
        index.reconcile(vec!["u1".into(), "a1".into(), "u2".into()], true);
        index.tail.update(&rows_q2, &index.keys, true);
        assert!(index.tail.room_armed);
        assert_eq!(index.tail.pending_scroll.as_deref(), Some(index.key(2).unwrap()));
        let k2 = index.key(2).unwrap().to_owned();
        index.tail.measure(&k2, 50.);
        assert_eq!(index.tail.measured(), Some(50.));

        // Thinking row (row 3) arrives BEFORE on_layout_tx measures it:
        // Previously measured() returned None -> footer.min_h collapsed to 0 and flashed Q1/A1.
        let rows_think = vec![
            Line::User("u1".into(), "Q1".into(), Vec::new()),
            Line::Answer("A1".into()),
            Line::User("u2".into(), "Q2".into(), Vec::new()),
            Line::Item("思考".into(), String::new()),
        ];
        index.reconcile(
            vec!["u1".into(), "a1".into(), "u2".into(), "t2".into()],
            true,
        );
        index.tail.update(&rows_think, &index.keys, true);
        assert_eq!(
            index.tail.measured(),
            Some(50.),
            "appending unmeasured thinking row must not collapse tail height to None"
        );
        let k3 = index.key(3).unwrap().to_owned();
        index.tail.measure(&k3, 34.);
        assert_eq!(index.tail.measured(), Some(84.));

        // Non-append reconcile (e.g., transient diagnostic inserted before Q2 or removed)
        // previously wiped self.tail = Tail::default(), collapsing footer.min_h to 0.
        let rows_reconciled = vec![
            Line::User("u1".into(), "Q1".into(), Vec::new()),
            Line::Item("提示".into(), String::new()),
            Line::Answer("A1".into()),
            Line::User("u2".into(), "Q2".into(), Vec::new()),
            Line::Item("思考".into(), String::new()),
            Line::Answer("A2".into()),
        ];
        index.reconcile(
            vec![
                "u1".into(),
                "n1".into(),
                "a1".into(),
                "u2".into(),
                "t2".into(),
                "a2".into(),
            ],
            true,
        );
        index.tail.update(&rows_reconciled, &index.keys, true);
        assert_eq!(
            index.tail.measured(),
            Some(84.),
            "non-append reconcile must preserve measured heights of current turn rows"
        );

        // Removing a row from the current turn drops only that row's height.
        let rows_pruned = vec![
            Line::User("u1".into(), "Q1".into(), Vec::new()),
            Line::Item("提示".into(), String::new()),
            Line::Answer("A1".into()),
            Line::User("u2".into(), "Q2".into(), Vec::new()),
            Line::Answer("A2".into()),
        ];
        index.reconcile(
            vec!["u1".into(), "n1".into(), "a1".into(), "u2".into(), "a2".into()],
            true,
        );
        index.tail.update(&rows_pruned, &index.keys, true);
        assert_eq!(index.tail.measured(), Some(50.));

        // Switching document clears tail measurements.
        index.reconcile(vec!["new-u1".into()], false);
        index.tail.update(
            &[Line::User("new-u1".into(), "new".into(), Vec::new())],
            &index.keys,
            false,
        );
        assert_eq!(index.tail.measured(), None);
        assert!(!index.tail.room_armed);
    }
}
