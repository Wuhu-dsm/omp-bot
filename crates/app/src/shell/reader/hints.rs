use super::*;
use crate::shell::tokens::ShellTokens;
use rune::{El, ScrollSpec, col, text};
use rune_kit_core::markdown::{Block, Inline, TextLink, parse_cached};
use std::collections::HashSet;

fn plain_links(source: &str) -> Vec<(std::ops::Range<usize>, String)> {
    let mut result = Vec::new();
    for part in source.split(|c: char| c.is_whitespace() || "<>【】[]()（）\"'，。！？、".contains(c)) {
        let target = part.trim_matches(['`', ',', ';', '!', '.']);
        if target.is_empty() {
            continue;
        }
        if target.starts_with("local://")
            || target.starts_with("file:///")
            || matches!(resources::extension(target).to_ascii_lowercase().as_str(), "htm" | "html")
                && allowed_link(target)
        {
            let start = target.as_ptr() as usize - source.as_ptr() as usize;
            result.push((start..start + target.len(), target.to_string()));
        }
    }
    result
}

pub(in crate::shell) fn text_links(source: &str) -> Vec<TextLink> {
    plain_links(source).into_iter().map(|(r, target)| TextLink::new(r, target)).collect()
}

fn walk_blocks(blocks: &[Block], add: &mut impl FnMut(&str, &str)) {
    fn inline(i: &Inline, add: &mut impl FnMut(&str, &str)) {
        for (start, end, url) in &i.links {
            add(i.text.get(*start..*end).unwrap_or(url), url);
        }
        for (r, url) in plain_links(&i.text) {
            if !i.links.iter().any(|(a, b, _)| *a < r.end && r.start < *b) {
                add(&url, &url)
            }
        }
    }
    for b in blocks {
        match b {
            Block::Heading(_, i) | Block::Para(i) => inline(i, add),
            Block::Quote(blocks) => walk_blocks(blocks, add),
            Block::List { items, .. } => {
                for item in items {
                    walk_blocks(item, add)
                }
            }
            Block::Table(table) => {
                for i in table.head.iter().chain(table.rows.iter().flatten()) {
                    inline(i, add)
                }
            }
            Block::Image { src, alt, .. } => add(alt, src),
            _ => {}
        }
    }
}

// All codes have equal length. A prefix can never accidentally activate a shorter code.
fn code(mut i: usize, n: usize) -> String {
    let mut digits = Vec::new();
    let mut limit = 1;
    loop {
        digits.push(char::from(b'a' + (i % 26) as u8));
        limit *= 26;
        i /= 26;
        if limit >= n {
            break;
        }
    }
    digits.into_iter().rev().collect()
}

impl OmpAppShell {
    pub(in crate::shell) fn collect_links(&mut self) {
        let mut hints = Vec::new();
        let mut known = HashSet::new();
        let mut add = |label: &str, url: &str| {
            if allowed_link(url) && known.insert(url.to_string()) {
                let title = if label.trim().is_empty() { url } else { label };
                hints.push((title.to_string(), url.to_owned()));
            }
        };
        for turn in self.active_turns.iter().rev() {
            if turn.blocks.is_empty() {
                walk_blocks(&parse_cached(&turn.preview_text), &mut add)
            }
            for b in &turn.blocks {
                if b.segment_id.starts_with("image-") {
                    continue;
                }
                let body = self.block_bodies.get(&b.block_id).unwrap_or(&b.summary);
                if body.contains([':', '.', ']']) {
                    walk_blocks(&parse_cached(body), &mut add);
                }
            }
        }
        let n = hints.len();
        self.reader.codes =
            std::rc::Rc::new(hints.iter().enumerate().map(|(i, (_, url))| (url.clone(), code(i, n))).collect());
        self.reader.hints = hints;
        self.reader.letters.clear();
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub(in crate::shell) fn clear_link_hints(&mut self) {
        self.reader.codes = Default::default();
        self.reader.hints.clear();
        self.reader.letters.clear();
        self.turn_version = self.turn_version.wrapping_add(1);
    }

    pub(in crate::shell) fn annotate_links(&self, t: &ShellTokens, md: rune_kit::Markdown) -> rune_kit::Markdown {
        use rune::{InlineAlign, InlineBox, row};
        use rune_kit_core::{InlineBoxItem, InlineDecorations};
        if self.panels.kind != Panel::Links {
            return md;
        }
        let codes = self.reader.codes.clone();
        let t = *t;
        md.on_inline_text(move |ctx, source| {
            let mut decorations = InlineDecorations::new();
            let mut mark = |at: usize, url: &str| {
                let Some(letter) = codes.get(url) else { return };
                let w = 11. + letter.len() as f32 * 8.;
                let badge = row()
                    .key(format!("link-hint-{letter}"))
                    .center()
                    .w(w - 3.)
                    .h(17.)
                    .radius(4.)
                    .fill(t.primary_button)
                    .child(text(letter.to_uppercase()).color(t.cta_ink).font(t.mono_small_style()));
                let slot = InlineBox::new(w, 17.).align(InlineAlign::TextCenter);
                decorations.push_inline_box(InlineBoxItem::at(at, slot, badge));
            };
            for (at, _, url) in ctx.links() {
                mark(*at, url)
            }
            for (range, url) in plain_links(source) {
                if !ctx.links().iter().any(|(a, b, _)| *a < range.end && range.start < *b) {
                    mark(range.start, &url)
                }
            }
            decorations
        })
        .on_inline_text_key((self.turn_version, t.dark))
    }

    pub(super) fn show_links(&mut self, tx: &mut Tx) {
        self.close_completion();
        self.fetch_history();
        self.collect_links();
        self.show_panel(Panel::Links, tx)
    }

    fn choose_link(&mut self, i: usize, tx: &mut Tx) {
        if let Some((_, url)) = self.reader.hints.get(i).cloned() {
            self.close_panel(tx);
            self.open_document(&url, tx)
        }
    }

    pub(super) fn hint_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        let n = self.reader.hints.len();
        if e.key == Key::Escape {
            self.close_panel(tx);
            return true;
        }
        if n == 0 {
            return false;
        }
        match &e.key {
            Key::Up | Key::Down => {
                self.panels.selected = (self.panels.selected + if e.key == Key::Up { n - 1 } else { 1 }) % n;
                tx.scroll_into_view_in("links-list", format!("link-choice-{}", self.panels.selected));
            }
            Key::Enter => self.choose_link(self.panels.selected, tx),
            Key::Backspace => {
                self.reader.letters.pop();
            }
            Key::Text(s) if !e.mods.ctrl && !e.mods.cmd && s.chars().all(|c| c.is_ascii_alphabetic()) => {
                self.reader.letters.push_str(&s.to_lowercase());
                if let Some(i) = (0..n).find(|&i| code(i, n).starts_with(&self.reader.letters)) {
                    self.panels.selected = i;
                    if code(i, n) == self.reader.letters {
                        self.choose_link(i, tx)
                    } else {
                        tx.scroll_into_view_in("links-list", format!("link-choice-{i}"))
                    }
                } else {
                    self.reader.letters.clear()
                }
            }
            _ => return false,
        }
        true
    }

    pub(in crate::shell) fn link_panel(&self, t: &ShellTokens, h: f32) -> El {
        let n = self.reader.hints.len();
        let mut list =
            col().key("links-list").w_full().h((h - 218.).clamp(100., 360.)).scroll(ScrollSpec::default());
        if n == 0 {
            list = list.center().child(text("当前对话没有可打开的链接").font(t.body_style()).color(t.secondary))
        } else {
            list = list.child(
                col()
                    .key("links-rows")
                    .w_full()
                    .growth(rune::GrowthSpec::default())
                    .virtual_rows_version((self.turn_version, self.panels.selected))
                    .virtual_rows::<Self>(
                        n,
                        52.,
                        |_, i| std::borrow::Cow::Owned(format!("link-choice-{i}")),
                        |s, i| {
                            let t = s.tokens();
                            let (name, url) = &s.reader.hints[i];
                            let letter = code(i, s.reader.hints.len()).to_uppercase();
                            button(&t, format!("link-choice-{i}"), &format!("{letter} {name} {url}"))
                                .h(52.)
                                .w_full()
                                .px(8.)
                                .gap(9.)
                                .fill(if s.panels.selected == i { t.picked } else { rune::Color::TRANSPARENT })
                                .child(
                                    text(letter)
                                        .font(t.mono_small_style())
                                        .color(t.accent)
                                        .px(6.)
                                        .py(3.)
                                        .radius(6.)
                                        .fill(t.control),
                                )
                                .child(
                                    col()
                                        .min_w(0.)
                                        .grow(1.)
                                        .child(text(name.clone()).font(t.label_style()).color(t.ink).truncate())
                                        .child(text(url.clone()).font(t.small_style()).color(t.muted).truncate()),
                                )
                                .on_press(move |s: &mut Self, tx: &mut Tx| s.choose_link(i, tx))
                        },
                    ),
            )
        }
        dialog(t, "link-hints", &format!("对话链接  ·  {n}"), 530., list)
    }
}
