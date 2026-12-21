//! 编辑器纯文本编辑原语：词边界、跳转、KillRing、清空回溯、分页、撤销/重做别名与挂起/拼写无操作。
//! 与窗口、宿主和协议解耦，仅依赖标准库与 `rune::TextEdit` 公开方法。

use rune::{Key, KeyEvent, Mods, TextEdit};
use std::collections::VecDeque;
use std::time::{Duration, Instant};

pub(crate) const KILL_RING_LIMIT: usize = 60;
pub(crate) const CLEAR_RECALL_LIMIT: usize = 100;
pub(crate) const CTRL_C_EXIT_WINDOW: Duration = Duration::from_millis(500);
pub(crate) const CTRL_C_EXIT_NOTICE: &str = "再按一次 Ctrl+C 退出";
pub(crate) const CTRL_C_ATTACHMENTS_NOTICE: &str = "请先移除附件再退出";
pub(crate) const SUSPEND_UNSUPPORTED_NOTICE: &str = "当前平台不支持挂起（Ctrl+Z）";
const COMPOSER_MAX_VISIBLE_LINES: usize = 7;

/// 词分类，对齐锁定的 OMP `editor.ts:59-65`。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WordClass {
    Blank,
    Cjk,
    Word,
    Delimiter,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KillMerge {
    Append,
    Prepend,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum JumpDirection {
    Forward,
    Backward,
}

/// 绑定文本版本、内容摘要、选区与当前会话根，防止焦点切换或外部修改后误用旧状态。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Snapshot {
    revision: u64,
    text_len: usize,
    text_hash: u64,
    anchor: usize,
    focus: usize,
    root: String,
}

impl Snapshot {
    pub(crate) fn capture(draft: &TextEdit, root: &str) -> Self {
        Self {
            revision: draft.content_revision(),
            text_len: draft.text.len(),
            text_hash: fnv1a_64(draft.text.as_bytes()),
            anchor: draft.anchor,
            focus: draft.focus,
            root: root.to_owned(),
        }
    }

    pub(crate) fn matches(&self, draft: &TextEdit, root: &str) -> bool {
        self.matches_content(draft, root)
            && self.anchor == draft.anchor
            && self.focus == draft.focus
    }

    pub(crate) fn matches_content(&self, draft: &TextEdit, root: &str) -> bool {
        self.revision == draft.content_revision()
            && self.text_len == draft.text.len()
            && self.root == root
            && self.text_hash == fnv1a_64(draft.text.as_bytes())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct JumpState {
    pub(crate) direction: JumpDirection,
    snapshot: Snapshot,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct YankRange {
    from: usize,
    to: usize,
    index: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct LastKillAction {
    snapshot: Snapshot,
    yank: Option<YankRange>,
}

/// 独立 KillRing（上限 60）：连续前删前置合并，连续后删追加合并；`yankPop` 仅在紧跟有效 `yank` 后生效。
#[derive(Clone, Debug, Default)]
pub(crate) struct KillRing {
    entries: Vec<String>,
    last: Option<LastKillAction>,
}

impl KillRing {
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    pub(crate) fn entries(&self) -> &[String] {
        &self.entries
    }

    pub(crate) fn break_chain(&mut self) {
        self.last = None;
    }

    fn record_kill(
        &mut self,
        draft_after: &TextEdit,
        root: &str,
        before: &Snapshot,
        deleted: &str,
        merge: KillMerge,
    ) {
        if deleted.is_empty() {
            return;
        }
        let can_merge = self
            .last
            .as_ref()
            .is_some_and(|last| last.yank.is_none() && last.snapshot == *before);
        if can_merge && let Some(tail) = self.entries.last_mut() {
            match merge {
                KillMerge::Append => tail.push_str(deleted),
                KillMerge::Prepend => {
                    let mut combined = String::with_capacity(deleted.len() + tail.len());
                    combined.push_str(deleted);
                    combined.push_str(tail);
                    *tail = combined;
                }
            }
        } else {
            self.entries.push(deleted.to_owned());
            if self.entries.len() > KILL_RING_LIMIT {
                self.entries.remove(0);
            }
        }
        self.last = Some(LastKillAction {
            snapshot: Snapshot::capture(draft_after, root),
            yank: None,
        });
    }

    /// 粘贴最近一条 kill 记录并武装 `Alt+Y`（`tui.editor.yankPop`）。
    pub(crate) fn yank(&mut self, draft: &mut TextEdit, root: &str) -> bool {
        let Some(entry) = self.entries.last().cloned() else {
            return false;
        };
        let index = self.entries.len() - 1;
        let (a, b) = draft.range();
        let (from, to) = snap_range_for_pills(draft, a, b);
        replace_range_recorded(draft, from, to, &entry);
        let cursor = draft.focus;
        self.last = Some(LastKillAction {
            snapshot: Snapshot::capture(draft, root),
            yank: Some(YankRange {
                from,
                to: cursor,
                index,
            }),
        });
        true
    }

    pub(crate) fn yank_pop(&mut self, draft: &mut TextEdit, root: &str) -> bool {
        let Some(last) = self.last.as_ref() else {
            return false;
        };
        let Some(yank) = last.yank.as_ref() else {
            return false;
        };
        if self.entries.is_empty()
            || !last.snapshot.matches(draft, root)
            || draft.text.get(yank.from..yank.to) != self.entries.get(yank.index).map(String::as_str)
        {
            self.last = None;
            return false;
        }
        if self.entries.len() == 1 {
            return true;
        }
        let next_index = (yank.index + self.entries.len() - 1) % self.entries.len();
        let entry = self.entries[next_index].clone();
        let (from, to) = snap_range_for_pills(draft, yank.from, yank.to);
        replace_range_recorded(draft, from, to, &entry);
        let cursor = draft.focus;
        self.last = Some(LastKillAction {
            snapshot: Snapshot::capture(draft, root),
            yank: Some(YankRange {
                from,
                to: cursor,
                index: next_index,
            }),
        });
        true
    }
}

#[derive(Clone, Debug)]
struct StashedDraft {
    edit: TextEdit,
}

impl StashedDraft {
    fn capture(draft: &TextEdit) -> Self {
        Self {
            edit: draft.clone(),
        }
    }

    fn restore(mut self, draft: &mut TextEdit) {
        self.edit.focused = draft.focused;
        *draft = self.edit;
    }
}

#[derive(Clone, Debug)]
struct RecallSession {
    index: usize,
    stashed: StashedDraft,
    snapshot: Snapshot,
}

/// `Ctrl+C` 清空草稿回溯环（上限 100，对齐 OMP `composer.tsx:378,1857-1878,2011-2066`）。
#[derive(Clone, Debug, Default)]
pub(crate) struct ClearRecall {
    entries: VecDeque<String>,
    active: Option<RecallSession>,
}

impl ClearRecall {
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    pub(crate) fn entries(&self) -> &VecDeque<String> {
        &self.entries
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub(crate) fn push(&mut self, text: &str) {
        if text.trim().is_empty() {
            return;
        }
        self.entries.push_front(text.to_owned());
        if self.entries.len() > CLEAR_RECALL_LIMIT {
            self.entries.pop_back();
        }
    }

    pub(crate) fn cancel(&mut self) {
        self.active = None;
    }

    fn ensure_active(&mut self, draft: &TextEdit, root: &str) {
        if self
            .active
            .as_ref()
            .is_some_and(|session| !session.snapshot.matches_content(draft, root))
        {
            self.active = None;
        }
    }

    pub(crate) fn is_browsing(&mut self, draft: &TextEdit, root: &str) -> bool {
        self.ensure_active(draft, root);
        self.active.is_some()
    }

    pub(crate) fn recall_up(&mut self, draft: &mut TextEdit, root: &str) -> bool {
        self.ensure_active(draft, root);
        if self.entries.is_empty() {
            return false;
        }
        let (next_idx, stashed) = match self.active.take() {
            Some(session) => {
                if session.index + 1 >= self.entries.len() {
                    self.active = Some(session);
                    return true;
                }
                (session.index + 1, session.stashed)
            }
            None => (0, StashedDraft::capture(draft)),
        };
        let entry = self.entries[next_idx].clone();
        let caret = if entry.contains('\n') { 0 } else { entry.len() };
        draft.replace_text(entry);
        draft.set_caret(caret);
        self.active = Some(RecallSession {
            index: next_idx,
            stashed,
            snapshot: Snapshot::capture(draft, root),
        });
        true
    }

    pub(crate) fn recall_down(&mut self, draft: &mut TextEdit, root: &str) -> bool {
        self.ensure_active(draft, root);
        let Some(session) = self.active.take() else {
            return false;
        };
        if session.index == 0 {
            session.stashed.restore(draft);
            return true;
        }
        let next_idx = session.index - 1;
        let entry = self.entries[next_idx].clone();
        let caret = entry.len();
        draft.replace_text(entry);
        draft.set_caret(caret);
        self.active = Some(RecallSession {
            index: next_idx,
            stashed: session.stashed,
            snapshot: Snapshot::capture(draft, root),
        });
        true
    }
}

/// 编辑器 M2.1 瞬态状态集合（对齐锁定版 OMP `2447d2b`）。
#[derive(Clone, Debug, Default)]
pub(crate) struct EditorOps {
    pub(crate) kill_ring: KillRing,
    pub(crate) clear_recall: ClearRecall,
    pub(crate) jump: Option<JumpState>,
    preferred_col: Option<(Snapshot, usize)>,
    last_ctrl_c: Option<Instant>,
    notice: Option<&'static str>,
    #[cfg(test)]
    test_now: Option<Instant>,
}

/// 已识别的 M2.1 编辑动作（对齐锁定版 OMP `2447d2b` 默认键位，不含 `Ctrl+C`/`Ctrl+D` 应用级流程）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EditAction {
    SelectAll,
    CursorLeft { extend: bool },
    CursorRight { extend: bool },
    CursorWordLeft { extend: bool },
    CursorWordRight { extend: bool },
    CursorLineStart { extend: bool },
    CursorLineEnd { extend: bool },
    PageUp { extend: bool },
    PageDown { extend: bool },
    JumpStart(JumpDirection),
    DeleteWordBackward { record_only: bool },
    DeleteWordForward { record_only: bool },
    DeleteToLineStart,
    DeleteToLineEnd,
    Yank,
    YankPop,
    Undo,
    Redo,
    SuspendNoop,
    SpellingSuggestions,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct CtrlCOutcome {
    pub(crate) exit: bool,
    pub(crate) mutated: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum JumpOutcome {
    NotArmed,
    Consumed,
    Cancelled,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct ApplyOutcome {
    pub(crate) mutated: bool,
    pub(crate) hide_completion: bool,
}

impl EditorOps {
    pub(crate) fn clear_transient(&mut self) {
        self.jump = None;
        self.preferred_col = None;
        self.last_ctrl_c = None;
        self.notice = None;
        self.kill_ring.break_chain();
    }

    pub(crate) fn notice(&self) -> Option<&'static str> {
        self.notice
    }

    #[cfg(test)]
    pub(crate) fn set_test_now(&mut self, now: Instant) {
        self.test_now = Some(now);
    }

    fn now(&self) -> Instant {
        #[cfg(test)]
        if let Some(now) = self.test_now {
            return now;
        }
        Instant::now()
    }

    /// 清空草稿（经 `undo_group` 记录）并将非空白文本写入 `clear_recall`（上限 100）。
    pub(crate) fn clear_draft(&mut self, draft: &mut TextEdit, _root: &str) -> bool {
        self.clear_recall.cancel();
        if draft.text.is_empty() {
            return false;
        }
        let cleared = draft.text.clone();
        self.clear_recall.push(&cleared);
        replace_range_recorded(draft, 0, draft.text.len(), "");
        true
    }

    /// 对齐 OMP `input-controller.ts:2318-2366`（默认 `confirmClear = "off"`）：
    /// 非空草稿先清空并入回溯环；空闲、无附件、非长按且距上次 `< 500ms` 时请求退出。
    pub(crate) fn handle_ctrl_c(
        &mut self,
        draft: &mut TextEdit,
        root: &str,
        can_exit: bool,
        has_attachments: bool,
        repeat: bool,
    ) -> CtrlCOutcome {
        self.jump = None;
        self.preferred_col = None;
        self.kill_ring.break_chain();
        if repeat {
            return CtrlCOutcome {
                exit: false,
                mutated: false,
            };
        }
        let now = self.now();
        let prev = self.last_ctrl_c.take();
        if let Some(prev) = prev
            && draft.text.is_empty()
            && can_exit
            && !has_attachments
            && now.saturating_duration_since(prev) < CTRL_C_EXIT_WINDOW
        {
            self.notice = None;
            return CtrlCOutcome {
                exit: true,
                mutated: false,
            };
        }
        let mutated = self.clear_draft(draft, root);
        if can_exit && !has_attachments {
            self.last_ctrl_c = Some(now);
            self.notice = Some(CTRL_C_EXIT_NOTICE);
        } else {
            self.last_ctrl_c = None;
            self.notice = if has_attachments && draft.text.is_empty() {
                Some(CTRL_C_ATTACHMENTS_NOTICE)
            } else {
                None
            };
        }
        CtrlCOutcome { exit: false, mutated }
    }

    pub(crate) fn is_jump_armed(&self) -> bool {
        self.jump.is_some()
    }

    /// 处理 `Ctrl+]` / `Ctrl+Alt+]` 后的下一个输入键；非文本键取消跳转并放行原语义。
    pub(crate) fn finish_jump(
        &mut self,
        draft: &mut TextEdit,
        root: &str,
        ev: &KeyEvent,
    ) -> JumpOutcome {
        let Some(state) = self.jump.take() else {
            return JumpOutcome::NotArmed;
        };
        if !state.snapshot.matches(draft, root) {
            return JumpOutcome::Cancelled;
        }
        if matches!(classify(ev), Some(EditAction::JumpStart(_))) {
            return JumpOutcome::Consumed;
        }
        let Some(needle) = printable_jump_target(ev) else {
            return JumpOutcome::Cancelled;
        };
        self.preferred_col = None;
        self.kill_ring.break_chain();
        let target = find_jump_target(&draft.text, draft.focus, needle, state.direction);
        let next = target.unwrap_or(draft.focus);
        let next = snap_caret_out_of_pill(draft, next, matches!(state.direction, JumpDirection::Forward));
        draft.set_caret(next);
        JumpOutcome::Consumed
    }

    pub(crate) fn apply(
        &mut self,
        draft: &mut TextEdit,
        root: &str,
        action: EditAction,
        ev: &KeyEvent,
    ) -> ApplyOutcome {
        if !matches!(action, EditAction::PageUp { .. } | EditAction::PageDown { .. }) {
            self.preferred_col = None;
        }
        self.last_ctrl_c = None;
        self.notice = None;
        if !matches!(
            action,
            EditAction::DeleteWordBackward { .. }
                | EditAction::DeleteWordForward { .. }
                | EditAction::DeleteToLineStart
                | EditAction::DeleteToLineEnd
                | EditAction::Yank
                | EditAction::YankPop
                | EditAction::SuspendNoop
                | EditAction::SpellingSuggestions
        ) {
            self.kill_ring.break_chain();
        }
        match action {
            EditAction::SelectAll => {
                draft.set_selection(0, draft.text.len());
                ApplyOutcome::default()
            }
            EditAction::CursorLeft { extend } => {
                let (a, b) = draft.range();
                if !extend && a != b {
                    let to = snap_caret_out_of_pill(draft, a, false);
                    draft.set_caret(to);
                } else {
                    let prev = prev_grapheme_boundary(&draft.text, draft.focus);
                    let to = snap_caret_out_of_pill(draft, prev, false);
                    move_caret(draft, to, extend);
                }
                ApplyOutcome::default()
            }
            EditAction::CursorRight { extend } => {
                let (a, b) = draft.range();
                if !extend && a != b {
                    let to = snap_caret_out_of_pill(draft, b, true);
                    draft.set_caret(to);
                } else {
                    let next = next_grapheme_boundary(&draft.text, draft.focus);
                    let to = snap_caret_out_of_pill(draft, next, true);
                    move_caret(draft, to, extend);
                }
                ApplyOutcome::default()
            }
            EditAction::CursorWordLeft { extend } => {
                let target = word_start_before(&draft.text, draft.focus);
                let to = snap_caret_out_of_pill(draft, target, false);
                move_caret(draft, to, extend);
                ApplyOutcome::default()
            }
            EditAction::CursorWordRight { extend } => {
                let target = word_end_after(&draft.text, draft.focus);
                let to = snap_caret_out_of_pill(draft, target, true);
                move_caret(draft, to, extend);
                ApplyOutcome::default()
            }
            EditAction::CursorLineStart { extend } => {
                let target = line_start(&draft.text, draft.focus);
                let to = snap_caret_out_of_pill(draft, target, false);
                move_caret(draft, to, extend);
                ApplyOutcome::default()
            }
            EditAction::CursorLineEnd { extend } => {
                let target = line_end(&draft.text, draft.focus);
                let to = snap_caret_out_of_pill(draft, target, true);
                move_caret(draft, to, extend);
                ApplyOutcome::default()
            }
            EditAction::PageUp { extend } => {
                self.page_move(draft, root, -1, extend);
                ApplyOutcome::default()
            }
            EditAction::PageDown { extend } => {
                self.page_move(draft, root, 1, extend);
                ApplyOutcome::default()
            }
            EditAction::JumpStart(direction) => {
                self.jump = Some(JumpState {
                    direction,
                    snapshot: Snapshot::capture(draft, root),
                });
                ApplyOutcome::default()
            }
            EditAction::DeleteWordBackward { record_only: true } => {
                let mutated = self.record_native_delete(draft, root, ev, KillMerge::Prepend);
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::DeleteWordForward { record_only: true } => {
                let mutated = self.record_native_delete(draft, root, ev, KillMerge::Append);
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::DeleteWordBackward { record_only: false } => {
                let from = word_start_before(&draft.text, draft.focus);
                let mutated = self.kill_range(draft, root, from, draft.focus, KillMerge::Prepend);
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::DeleteWordForward { record_only: false } => {
                let to = word_end_after(&draft.text, draft.focus);
                let mutated = self.kill_range(draft, root, draft.focus, to, KillMerge::Append);
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::DeleteToLineStart => {
                let start = line_start(&draft.text, draft.focus);
                let from = if start == draft.focus {
                    step_before_newline(&draft.text, draft.focus)
                } else {
                    start
                };
                let mutated = self.kill_range(draft, root, from, draft.focus, KillMerge::Prepend);
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::DeleteToLineEnd => {
                let end = line_end(&draft.text, draft.focus);
                let to = if end == draft.focus {
                    step_after_newline(&draft.text, draft.focus)
                } else {
                    end
                };
                let mutated = self.kill_range(draft, root, draft.focus, to, KillMerge::Append);
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::Yank => {
                let mutated = self.kill_ring.yank(draft, root);
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::YankPop => {
                let mutated = self.kill_ring.yank_pop(draft, root);
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::Undo => {
                let before = draft.content_revision();
                let _ = draft.key(
                    &KeyEvent {
                        key: Key::Command('z'),
                        mods: primary_ctrl_mods(false),
                    },
                    None,
                );
                let mutated = draft.content_revision() != before;
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            EditAction::Redo => {
                let before = draft.content_revision();
                let _ = draft.key(
                    &KeyEvent {
                        key: Key::Command('z'),
                        mods: primary_ctrl_mods(true),
                    },
                    None,
                );
                let mutated = draft.content_revision() != before;
                if mutated {
                    self.clear_recall.cancel();
                }
                ApplyOutcome {
                    mutated,
                    hide_completion: false,
                }
            }
            // OMP `input-controller.ts:2445-2455` 在 Windows 上显式返回不支持挂起的提示。
            EditAction::SuspendNoop => {
                self.notice = Some(SUSPEND_UNSUPPORTED_NOTICE);
                ApplyOutcome::default()
            }
            // OMP `crates/natives/src/spelling.rs:51-53` 在 Windows 上显式返回空/不可用。
            EditAction::SpellingSuggestions => ApplyOutcome::default(),
        }
    }

    fn kill_range(
        &mut self,
        draft: &mut TextEdit,
        root: &str,
        raw_from: usize,
        raw_to: usize,
        merge: KillMerge,
    ) -> bool {
        let before = Snapshot::capture(draft, root);
        let (sel_a, sel_b) = draft.range();
        let (from, to) = if sel_a != sel_b {
            (sel_a, sel_b)
        } else {
            (raw_from.min(raw_to), raw_from.max(raw_to))
        };
        let (from, to) = snap_range_for_pills(draft, from, to);
        if from >= to {
            return false;
        }
        let deleted = draft.text[from..to].to_owned();
        replace_range_recorded(draft, from, to, "");
        self.kill_ring.record_kill(draft, root, &before, &deleted, merge);
        true
    }

    /// 保持 Rune 原生 `Ctrl/Alt+Backspace/Delete` 行为不变，仅捕获精确删除切片写入 `KillRing`。
    fn record_native_delete(
        &mut self,
        draft: &mut TextEdit,
        root: &str,
        ev: &KeyEvent,
        merge: KillMerge,
    ) -> bool {
        let before = Snapshot::capture(draft, root);
        let prev_text = draft.text.clone();
        let _ = draft.key(ev, None);
        if draft.text == prev_text {
            return false;
        }
        if let Some(deleted) = deleted_slice(&prev_text, &draft.text, draft.focus) {
            self.kill_ring.record_kill(draft, root, &before, deleted, merge);
        } else {
            self.kill_ring.break_chain();
        }
        true
    }

    fn page_move(&mut self, draft: &mut TextEdit, root: &str, delta: isize, extend: bool) {
        let lines = logical_lines(&draft.text);
        let (row, cur_col) = line_and_col(&draft.text, &lines, draft.focus);
        let col = self
            .preferred_col
            .as_ref()
            .filter(|(snap, _)| snap.matches(draft, root))
            .map_or(cur_col, |(_, col)| *col);
        let step = COMPOSER_MAX_VISIBLE_LINES.min(lines.len()).saturating_sub(1).max(1) as isize;
        let max_row = lines.len().saturating_sub(1) as isize;
        let target_row = (row as isize + delta * step).clamp(0, max_row) as usize;
        let (ls, le) = lines[target_row];
        let target = offset_at_col(&draft.text, ls, le, col);
        let to = snap_caret_out_of_pill(draft, target, delta > 0);
        move_caret(draft, to, extend);
        self.preferred_col = Some((Snapshot::capture(draft, root), col));
    }
}

/// 识别对齐锁定版 OMP `2447d2b` 的 M2.1 按键（`Ctrl+C`/`Ctrl+D` 由 `controls::editor_key` 处理；2026-12-22 裁决桌面端 `Ctrl+A` 覆盖为全选，行首保留 `Home`）。
pub(crate) fn classify(ev: &KeyEvent) -> Option<EditAction> {
    let m = ev.mods;
    let ctrl = m.ctrl;
    let alt = m.alt;
    let logo = m.logo;
    let shift = m.shift;

    match &ev.key {
        Key::PageUp if !ctrl && !alt && !logo => return Some(EditAction::PageUp { extend: shift }),
        Key::PageDown if !ctrl && !alt && !logo => {
            return Some(EditAction::PageDown { extend: shift });
        }
        Key::Left if !logo && (ctrl ^ alt) => {
            return Some(EditAction::CursorWordLeft { extend: shift });
        }
        Key::Right if !logo && (ctrl ^ alt) => {
            return Some(EditAction::CursorWordRight { extend: shift });
        }
        Key::Backspace if logo && alt && !ctrl => {
            return Some(EditAction::DeleteWordBackward { record_only: false });
        }
        Key::Backspace if !logo && (ctrl ^ alt) => {
            return Some(EditAction::DeleteWordBackward { record_only: true });
        }
        Key::Delete if logo && alt && !ctrl => {
            return Some(EditAction::DeleteWordForward { record_only: false });
        }
        Key::Delete if !logo && (ctrl ^ alt) => {
            return Some(EditAction::DeleteWordForward { record_only: true });
        }
        _ => {}
    }

    let ch = single_key_char(&ev.key)?;
    if logo && !ctrl && !alt && !shift && matches!(ch, 'a' | 'A') {
        return Some(EditAction::SelectAll);
    }
    if logo && alt && !ctrl && !shift && ch.eq_ignore_ascii_case(&'d') {
        return Some(EditAction::DeleteWordForward { record_only: false });
    }
    if logo {
        return None;
    }

    if ctrl && alt && !shift && matches!(ch, ']' | '\u{1d}') {
        return Some(EditAction::JumpStart(JumpDirection::Backward));
    }

    if ctrl && !alt {
        return match ch {
            'a' | 'A' | '\u{01}' if !shift => Some(EditAction::SelectAll),
            'b' | 'B' | '\u{02}' => Some(EditAction::CursorLeft { extend: shift }),
            'f' | 'F' | '\u{06}' => Some(EditAction::CursorRight { extend: shift }),
            'e' | 'E' | '\u{05}' => Some(EditAction::CursorLineEnd { extend: shift }),
            ']' | '\u{1d}' if !shift => Some(EditAction::JumpStart(JumpDirection::Forward)),
            'w' | 'W' | '\u{17}' if !shift => {
                Some(EditAction::DeleteWordBackward { record_only: false })
            }
            'u' | 'U' | '\u{15}' if !shift => Some(EditAction::DeleteToLineStart),
            'k' | 'K' | '\u{0b}' if !shift => Some(EditAction::DeleteToLineEnd),
            'y' | 'Y' | '\u{19}' if !shift => Some(EditAction::Yank),
            '-' if !shift => Some(EditAction::Undo),
            '_' | '\u{1f}' => Some(EditAction::Undo),
            '^' | '\u{1e}' => Some(EditAction::Redo),
            '6' if shift => Some(EditAction::Redo),
            'z' | 'Z' | '\u{1a}' if !shift => Some(EditAction::SuspendNoop),
            '.' if !shift => Some(EditAction::SpellingSuggestions),
            _ => None,
        };
    }

    if alt && !ctrl {
        return match ch {
            'b' | 'B' => Some(EditAction::CursorWordLeft { extend: shift }),
            'f' | 'F' => Some(EditAction::CursorWordRight { extend: shift }),
            'd' | 'D' if !shift => Some(EditAction::DeleteWordForward { record_only: false }),
            'y' | 'Y' if !shift => Some(EditAction::YankPop),
            _ => None,
        };
    }

    None
}

fn single_key_char(key: &Key) -> Option<char> {
    match key {
        Key::Command(c) => Some(*c),
        Key::Text(s) => {
            let mut chars = s.chars();
            chars.next().filter(|_| chars.next().is_none())
        }
        _ => None,
    }
}

fn printable_jump_target(ev: &KeyEvent) -> Option<&str> {
    let m = ev.mods;
    if m.ctrl || m.alt || m.logo || m.cmd {
        return None;
    }
    match &ev.key {
        Key::Text(s) if !s.is_empty() && !s.chars().any(char::is_control) => Some(s.as_str()),
        _ => None,
    }
}

fn primary_ctrl_mods(shift: bool) -> Mods {
    if cfg!(target_os = "macos") {
        Mods {
            cmd: true,
            shift,
            ..Mods::NONE
        }
    } else {
        Mods {
            ctrl: true,
            cmd: true,
            shift,
            ..Mods::NONE
        }
    }
}

fn move_caret(draft: &mut TextEdit, target: usize, extend: bool) {
    if extend {
        draft.set_selection(draft.anchor, target);
    } else {
        draft.set_caret(target);
    }
}

fn snap_caret_out_of_pill(draft: &TextEdit, at: usize, forward: bool) -> usize {
    let at = draft.text.floor_char_boundary(at.min(draft.text.len()));
    for (r, _) in draft.pills() {
        if r.start < at && at < r.end {
            return if forward { r.end } else { r.start };
        }
    }
    at
}

/// 用 `undo_group` 包裹临时选区替换，确保撤销恢复编辑前真实的光标/选区而非 `[from, to]`。
fn replace_range_recorded(draft: &mut TextEdit, from: usize, to: usize, replacement: &str) {
    draft.undo_group(|e| {
        e.set_selection(from, to);
        e.insert(replacement);
    });
}

fn snap_range_for_pills(draft: &TextEdit, from: usize, to: usize) -> (usize, usize) {
    let mut a = draft.text.floor_char_boundary(from.min(to).min(draft.text.len()));
    let mut b = draft.text.floor_char_boundary(from.max(to).min(draft.text.len()));
    for (r, _) in draft.pills() {
        if r.start < a && a < r.end {
            a = r.start;
        }
        if r.start < b && b < r.end {
            b = r.end;
        }
    }
    (a, b)
}

fn deleted_slice<'a>(before: &'a str, after: &str, new_focus: usize) -> Option<&'a str> {
    let delta = before.len().checked_sub(after.len())?;
    if delta == 0 || !after.is_char_boundary(new_focus) {
        return None;
    }
    let end = new_focus.checked_add(delta)?;
    if end > before.len() || !before.is_char_boundary(new_focus) || !before.is_char_boundary(end) {
        return None;
    }
    (after[..new_focus] == before[..new_focus] && after[new_focus..] == before[end..])
        .then_some(&before[new_focus..end])
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325u64;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn find_jump_target(
    text: &str,
    cursor: usize,
    needle: &str,
    direction: JumpDirection,
) -> Option<usize> {
    let cursor = text.floor_char_boundary(cursor.min(text.len()));
    match direction {
        JumpDirection::Forward => {
            let start = next_grapheme_boundary(text, cursor);
            if start >= text.len() {
                return None;
            }
            text[start..].find(needle).map(|rel| start + rel)
        }
        JumpDirection::Backward => {
            if cursor == 0 {
                return None;
            }
            text[..cursor].rfind(needle)
        }
    }
}

/// 逻辑行起止（不含 `\n` / `\r\n`）。
pub(crate) fn line_start(text: &str, offset: usize) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    text[..at].rfind('\n').map_or(0, |i| i + 1)
}

pub(crate) fn line_end(text: &str, offset: usize) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
    if end > 0 && text.as_bytes()[end - 1] == b'\r' {
        end - 1
    } else {
        end
    }
}

fn step_before_newline(text: &str, offset: usize) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    if at == 0 {
        return 0;
    }
    let bytes = text.as_bytes();
    if bytes[at - 1] == b'\n' {
        if at >= 2 && bytes[at - 2] == b'\r' {
            at - 2
        } else {
            at - 1
        }
    } else {
        prev_grapheme_boundary(text, at)
    }
}

fn step_after_newline(text: &str, offset: usize) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    if at >= text.len() {
        return text.len();
    }
    let bytes = text.as_bytes();
    if bytes[at] == b'\r' && bytes.get(at + 1) == Some(&b'\n') {
        at + 2
    } else if bytes[at] == b'\n' {
        at + 1
    } else {
        next_grapheme_boundary(text, at)
    }
}

fn snap_mid_crlf(text: &str, at: usize) -> usize {
    let bytes = text.as_bytes();
    if at > 0 && bytes.get(at - 1) == Some(&b'\r') && bytes.get(at) == Some(&b'\n') {
        at - 1
    } else {
        at
    }
}

/// 词分类实现，对齐锁定版 OMP `editor.ts:59-65`（含 Bun 验证的 `\p{P}`/`\p{S}` 归类）。
pub(crate) fn word_class(grapheme: &str) -> WordClass {
    let Some(c) = grapheme.chars().next() else {
        return WordClass::Other;
    };
    if c.is_whitespace() {
        return WordClass::Blank;
    }
    if is_cjk_script(c) {
        return WordClass::Cjk;
    }
    if c == '_' || c.is_alphanumeric() {
        return WordClass::Word;
    }
    if is_delimiter(c) {
        return WordClass::Delimiter;
    }
    WordClass::Other
}

fn is_cjk_script(c: char) -> bool {
    matches!(
        c as u32,
        // Han (CJK Unified, Ext A–H, Compat, Radicals, Kangxi, iteration marks)
        0x2E80..=0x2EFF
            | 0x2F00..=0x2FDF
            | 0x3005..=0x3007
            | 0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x20000..=0x2A6DF
            | 0x2A700..=0x2B73F
            | 0x2B740..=0x2B81F
            | 0x2B820..=0x2CEAF
            | 0x2CEB0..=0x2EBEF
            | 0x2F800..=0x2FA1F
            | 0x30000..=0x323AF
            // Hiragana
            | 0x3041..=0x3096
            | 0x309D..=0x309F
            | 0x1B001..=0x1B11F
            | 0x1B132..=0x1B152
            // Katakana (exclude U+30A0 and U+30FB punctuation)
            | 0x30A1..=0x30FA
            | 0x30FC..=0x30FF
            | 0x31F0..=0x31FF
            | 0xFF66..=0xFF9F
            // Hangul
            | 0x1100..=0x11FF
            | 0x3131..=0x318E
            | 0xA960..=0xA97C
            | 0xAC00..=0xD7A3
            | 0xD7B0..=0xD7FB
            | 0xFFA0..=0xFFDC
    )
}

fn is_delimiter(c: char) -> bool {
    if c.is_ascii_punctuation() || matches!(c, '$' | '+' | '<' | '=' | '>' | '^' | '`' | '|' | '~') {
        return true;
    }
    matches!(
        c as u32,
        // Latin-1 / General punctuation / Currency / Symbols / Arrows / Math / Misc
        0x00A1..=0x00BF
            | 0x00D7
            | 0x00F7
            | 0x2010..=0x2027
            | 0x2030..=0x205E
            | 0x20A0..=0x20CF
            | 0x2100..=0x214F
            | 0x2190..=0x2BFF
            | 0x2E00..=0x2E7F
            // CJK symbols & punctuation (exclude U+3000 whitespace and U+3005..=U+3007 Han)
            | 0x3001..=0x3004
            | 0x3008..=0x3020
            | 0x3030
            | 0x303C..=0x303F
            | 0x30A0
            | 0x30FB
            // Fullwidth / Small form punctuation and symbols
            | 0xFE30..=0xFE6B
            | 0xFF01..=0xFF0F
            | 0xFF1A..=0xFF20
            | 0xFF3B..=0xFF40
            | 0xFF5B..=0xFF65
            | 0xFFE0..=0xFFEE
            // Emoji & pictographic symbols (`\p{S}` in JS / OMP `editor.ts:63`)
            | 0x1F000..=0x1FAFF
    )
}

fn is_word_joiner(grapheme: &str) -> bool {
    matches!(grapheme, "'" | "\u{2019}" | "\u{2010}" | "\u{2011}" | "-")
}

pub(crate) fn word_start_before(text: &str, offset: usize) -> usize {
    word_boundary(text, offset, false)
}

pub(crate) fn word_end_after(text: &str, offset: usize) -> usize {
    word_boundary(text, offset, true)
}

fn word_boundary(text: &str, offset: usize, forward: bool) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    let edge = if forward {
        line_end(text, at)
    } else {
        line_start(text, at)
    };
    if edge == at {
        return if forward {
            step_after_newline(text, at)
        } else {
            step_before_newline(text, at)
        };
    }
    let (slice_start, slice_end) = if forward { (at, edge) } else { (edge, at) };
    let gs = grapheme_spans(&text[slice_start..slice_end]);
    if gs.is_empty() {
        return edge;
    }
    let step: isize = if forward { 1 } else { -1 };
    let mut i: isize = if forward { 0 } else { gs.len() as isize - 1 };
    while let Some(idx) = in_bounds(i, gs.len()) {
        if word_class(gs[idx].1) != WordClass::Blank {
            break;
        }
        i += step;
    }
    let Some(first_idx) = in_bounds(i, gs.len()) else {
        return edge;
    };
    let kind = word_class(gs[first_idx].1);
    i += step;
    while kind != WordClass::Other
        && let Some(idx) = in_bounds(i, gs.len())
    {
        let g = gs[idx].1;
        if word_class(g) != kind {
            let next_is_word = in_bounds(i + step, gs.len())
                .is_some_and(|ni| word_class(gs[ni].1) == WordClass::Word);
            if kind != WordClass::Word || !is_word_joiner(g) || !next_is_word {
                break;
            }
            i += step;
        }
        i += step;
    }
    let last_idx = in_bounds(i - step, gs.len()).unwrap_or(first_idx);
    let (rel_start, g) = gs[last_idx];
    if forward {
        slice_start + rel_start + g.len()
    } else {
        slice_start + rel_start
    }
}

fn in_bounds(index: isize, len: usize) -> Option<usize> {
    (0 <= index && (index as usize) < len).then_some(index as usize)
}

pub(crate) fn at_logical_line_edge(text: &str, offset: usize, top: bool) -> bool {
    let lines = logical_lines(text);
    let (row, _) = line_and_col(text, &lines, offset);
    if top {
        row == 0
    } else {
        row + 1 >= lines.len()
    }
}

fn logical_lines(text: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = 0;
    let bytes = text.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'\n' {
            let end = if i > start && bytes[i - 1] == b'\r' {
                i - 1
            } else {
                i
            };
            out.push((start, end));
            start = i + 1;
        }
    }
    out.push((start, text.len()));
    out
}

fn line_and_col(text: &str, lines: &[(usize, usize)], offset: usize) -> (usize, usize) {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    let mut row = 0;
    for (idx, &(ls, le)) in lines.iter().enumerate() {
        if at <= le {
            row = idx;
            let col = grapheme_spans(&text[ls..at.max(ls)]).len();
            return (row, col);
        }
        row = idx;
    }
    let (ls, le) = lines[row];
    (row, grapheme_spans(&text[ls..le]).len())
}

fn offset_at_col(text: &str, line_start: usize, line_end: usize, col: usize) -> usize {
    let gs = grapheme_spans(&text[line_start..line_end]);
    gs.get(col)
        .map_or(line_end, |(rel, _)| line_start + rel)
}

/// 零外部依赖的字素边界切分：保证中文、CRLF、组合音标、变体选择符、肤色、国旗和 ZWJ emoji 不被拆分。
pub(crate) fn next_grapheme_boundary(text: &str, offset: usize) -> usize {
    let at = text.floor_char_boundary(offset.min(text.len()));
    if at >= text.len() {
        return text.len();
    }
    let mut end = at;
    let spans = grapheme_spans(&text[at..]);
    if let Some((_, g)) = spans.first() {
        end = at + g.len();
    }
    end
}

pub(crate) fn prev_grapheme_boundary(text: &str, offset: usize) -> usize {
    let at = snap_mid_crlf(text, text.floor_char_boundary(offset.min(text.len())));
    if at == 0 {
        return 0;
    }
    let bytes = text.as_bytes();
    if bytes[at - 1] == b'\n' {
        return if at >= 2 && bytes[at - 2] == b'\r' {
            at - 2
        } else {
            at - 1
        };
    }
    // 仅向前回溯当前逻辑行（足以覆盖最长 emoji ZWJ 序列）；行首跨换行已在上面处理。
    let start = line_start(text, at);
    let spans = grapheme_spans(&text[start..at]);
    spans.last().map_or(0, |(rel, _)| start + rel)
}

fn grapheme_spans(s: &str) -> Vec<(usize, &str)> {
    let mut out = Vec::new();
    let mut chars = s.char_indices().peekable();
    while let Some((start, first)) = chars.next() {
        let mut end = start + first.len_utf8();
        if first == '\r' && chars.peek().is_some_and(|&(_, next)| next == '\n') {
            let (ni, nc) = chars.next().unwrap();
            out.push((start, &s[start..ni + nc.len_utf8()]));
            continue;
        }
        if first == '\n' {
            out.push((start, &s[start..end]));
            continue;
        }
        let mut ri_count = usize::from(is_regional_indicator(first));
        let mut saw_zwj = false;
        while let Some(&(ni, next)) = chars.peek() {
            if next == '\r' || next == '\n' {
                break;
            }
            let attach = if saw_zwj {
                saw_zwj = false;
                ri_count = 0;
                true
            } else if is_grapheme_extend(next) || is_tag_spec_or_term(next) {
                true
            } else if next == '\u{200D}' {
                saw_zwj = true;
                true
            } else if ri_count == 1 && is_regional_indicator(next) {
                ri_count = 2;
                true
            } else {
                false
            };
            if !attach {
                break;
            }
            end = ni + next.len_utf8();
            chars.next();
        }
        out.push((start, &s[start..end]));
    }
    out
}

fn is_regional_indicator(c: char) -> bool {
    matches!(c as u32, 0x1F1E6..=0x1F1FF)
}

fn is_tag_spec_or_term(c: char) -> bool {
    matches!(c as u32, 0xE0020..=0xE007F)
}

fn is_grapheme_extend(c: char) -> bool {
    matches!(
        c as u32,
        0x0300..=0x036F
            | 0x0483..=0x0489
            | 0x0591..=0x05BD
            | 0x05BF
            | 0x05C1..=0x05C2
            | 0x05C4..=0x05C5
            | 0x05C7
            | 0x0610..=0x061A
            | 0x064B..=0x065F
            | 0x0670
            | 0x1AB0..=0x1AFF
            | 0x1DC0..=0x1DFF
            | 0x20D0..=0x20FF
            | 0x302A..=0x302F
            | 0x3099..=0x309A
            | 0xFE00..=0xFE0F
            | 0xFE20..=0xFE2F
            | 0x1F3FB..=0x1F3FF
            | 0xE0100..=0xE01EF
    )
}
