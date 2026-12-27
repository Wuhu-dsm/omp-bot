//! In addition to Rune's native IME, selection, undo and grapheme navigation.
use super::super::widgets::letter;
use rune::{Key, KeyEvent};
use rune_edit::{TextEdit, next_char, next_word_in, prev_char, prev_word_in};
use std::collections::VecDeque;

#[derive(PartialEq, Eq, Clone, Copy)]
struct Position(u64, usize, usize);

impl Position {
    fn at(d: &TextEdit) -> Self {
        Self(d.content_revision(), d.anchor, d.focus)
    }
}

#[derive(Default)]
pub(in crate::shell) struct Editing {
    ring: VecDeque<String>,
    killed: Option<Position>,
    yanked: Option<(Position, usize, usize)>,
    jumping: Option<(Position, bool)>,
    history: Option<(TextEdit, usize, Position)>,
}

impl Editing {
    pub(in crate::shell) fn reset(&mut self) {
        self.history = None;
        self.killed = None;
        self.jumping = None;
        self.yanked = None;
    }

    fn recall(&mut self, d: &mut TextEdit, history: &[String], older: bool) -> bool {
        let pos = Position::at(d);
        if self.history.as_ref().is_some_and(|(_, _, p)| *p != pos) {
            self.history = None
        }
        let (backup, index) = match self.history.take() {
            None if !older || history.is_empty() => return false,
            None => (d.clone(), 0),
            Some((original, 0, _)) if !older => {
                *d = original;
                return true;
            }
            Some((original, i, _)) => {
                (original, if older { (i + 1).min(history.len().saturating_sub(1)) } else { i - 1 })
            }
        };
        if let Some(s) = history.get(index) {
            d.replace_text_recorded(s);
            d.set_caret(d.text.len());
            self.history = Some((backup, index, Position::at(d)));
        } else {
            *d = backup
        }
        true
    }

    pub(in crate::shell) fn key(
        &mut self,
        d: &mut TextEdit,
        ev: &KeyEvent,
        history: &[String],
        page: usize,
    ) -> bool {
        if d.is_composing() {
            return false;
        }
        let m = ev.mods;
        let ctrl = m.cmd || m.ctrl;
        let alt = m.alt;
        let pos = Position::at(d);
        let at = d.focus;
        let yanked = self.yanked.take();
        let merge = self.killed.take() == Some(pos);
        if let Some((p, back)) = self.jumping.take()
            && p == pos
        {
            if ev.key == Key::Escape {
                return true;
            }
            if !alt
                && !ctrl
                && let Key::Text(s) = &ev.key
                && s.chars().count() == 1
            {
                let target = if back {
                    d.text[..at].rfind(s)
                } else {
                    let after = next_char(&d.text, at);
                    d.text[after..].find(s).map(|i| i + after)
                };
                if let Some(i) = target {
                    d.set_caret(i)
                }
                return true;
            }
        }
        if ctrl && letter(ev, ']') {
            self.jumping = Some((pos, alt));
            return true;
        }
        let line_index = d.line_of_byte(at);
        let line = d.line_range(line_index);
        if !ctrl
            && !alt
            && !m.shift
            && d.anchor == at
            && ((ev.key == Key::Up && line_index == 0) || (ev.key == Key::Down && line.end == d.text.len()))
        {
            return self.recall(d, history, ev.key == Key::Up);
        }
        self.history = None;
        if ctrl && !alt {
            if letter(ev, 'j') {
                d.insert("\n");
                return true;
            }
            if letter(ev, '-') || letter(ev, '_') {
                d.undo();
                return true;
            }
            if letter(ev, '^') || (m.shift && letter(ev, '6')) {
                d.redo();
                return true;
            }
            if letter(ev, 'd') && !m.shift {
                if d.anchor == at {
                    d.set_selection(at, next_char(&d.text, at))
                }
                if !d.selected().is_empty() {
                    d.insert("")
                }
                return true;
            }
        }
        if (ctrl ^ alt) && letter(ev, 'y') && !m.shift && !self.ring.is_empty() {
            let index = if alt {
                let Some((last, a, i)) = yanked.filter(|(last, _, _)| *last == pos) else { return true };
                d.set_selection(a, last.2);
                (i + 1) % self.ring.len()
            } else {
                0
            };
            let start = d.range().0;
            d.insert(&self.ring[index]);
            self.yanked = Some((Position::at(d), start, index));
            return true;
        }
        let pills: Vec<_> = d.pills().map(|(r, _)| (r.start, r.end)).collect();
        let prev = || prev_word_in(&d.text, at, &pills);
        let next = || next_word_in(&d.text, at, &pills);
        let kill = if ctrl && !alt && letter(ev, 'u') {
            Some(if line.start == at { prev_char(&d.text, at) } else { line.start })
        } else if (ctrl && !alt && letter(ev, 'w')) || ((ctrl ^ alt) && ev.key == Key::Backspace) {
            Some(prev())
        } else if (alt && !ctrl && letter(ev, 'd')) || ((ctrl ^ alt) && ev.key == Key::Delete) {
            Some(next())
        } else {
            None
        };
        if let Some(to) = kill {
            if d.anchor == at {
                d.set_selection(at, to)
            }
            if d.selected().is_empty() {
                return true;
            }
            let cut = d.range();
            // An attachment id is scoped to its draft. Never turn one into a plain marker.
            if pills.iter().all(|&(a, b)| cut.0 >= b || cut.1 <= a) {
                if merge && let Some(last) = self.ring.front_mut() {
                    if to < at { last.insert_str(0, d.selected()) } else { last.push_str(d.selected()) }
                } else {
                    self.ring.push_front(d.selected().into());
                    self.ring.truncate(60)
                }
                d.insert("");
                self.killed = Some(Position::at(d));
            } else {
                d.insert("")
            }
            return true;
        }
        let to = if alt && !ctrl && letter(ev, 'b') {
            prev()
        } else if alt && !ctrl && letter(ev, 'f') {
            next()
        } else if ctrl && !alt && letter(ev, 'e') {
            line.end
        } else if ctrl && !alt && letter(ev, 'f') {
            next_char(&d.text, at)
        } else if matches!(ev.key, Key::PageUp | Key::PageDown) && !ctrl && !alt {
            let row = if ev.key == Key::PageUp { line_index.saturating_sub(page) } else { line_index + page };
            let dest = d.line_range(row);
            let mut i = dest.start;
            let mut k = line.start;
            while k < at && i < dest.end {
                k = next_char(&d.text, k);
                i = next_char(&d.text, i)
            }
            i
        } else {
            return false;
        };
        d.set_selection(if m.shift { d.anchor } else { to }, to);
        true
    }
}
