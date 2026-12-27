//! Search the same visible blocks as transcript highlights. Parsing happens on
//! the search thread, once per document while this search panel remains open.
use rune_kit_core::markdown::{Block, Inline, Rendered, parse_cached};
use std::{ops::Range, sync::OnceLock};

pub(super) struct SearchText {
    source: String,
    rendered: Option<OnceLock<Vec<Passage>>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Source {
    Prose,
    Link,
    Code,
}

pub(super) struct Snippet {
    pub source: Source,
    pub text: String,
    pub hit: Range<usize>,
}

impl SearchText {
    pub fn new(source: String, markdown: bool) -> Self {
        Self { source, rendered: markdown.then(OnceLock::new) }
    }

    pub fn find(&self, query: &str) -> Option<Snippet> {
        let Some(cache) = &self.rendered else { return excerpt(&self.source, query) };
        // Single-line prose with no markup is common in long histories.
        if !self.source.bytes().any(|b| b.is_ascii_punctuation() || b.is_ascii_control()) {
            return excerpt(&self.source, query);
        }
        let passages = cache.get_or_init(|| passages(&self.source));
        passages.iter().find_map(|part| part.find(query))
    }
}

// Match against the text Rune actually draws. Its cached syntax tree describes
// which ranges belong to a single link and which blocks are preformatted.
struct Passage {
    text: String,
    links: Vec<Range<usize>>,
    code: bool,
}

impl Passage {
    fn find(&self, query: &str) -> Option<Snippet> {
        let found = original_match(&self.text, query)?;
        if let Some(link) = self.links.iter().find(|r| r.start <= found.start && found.end <= r.end) {
            let local = found.start - link.start..found.end - link.start;
            return Some(crop(&self.text[link.clone()], local, Source::Link));
        }
        let kind = if self.code { Source::Code } else { Source::Prose };
        Some(crop(&self.text, found, kind))
    }
}

fn passages(source: &str) -> Vec<Passage> {
    let source = crate::shell::rich::normalized_markdown(source);
    let rendered = Rendered::new(&source);
    let mut rows = rendered
        .texts()
        .map(|text| Passage { text: text.into(), links: Vec::new(), code: false })
        .collect::<Vec<_>>();
    let mut cursor = 0;
    // Some diagrams and formulas have no searchable text. Skip them without
    // shifting the following cells or mapping a URL into the visible label.
    let mut annotate = |s: &str, inline: Option<&Inline>, code: bool| {
        let Some(row) = rows.get_mut(cursor) else { return };
        if let Some(inline) = inline {
            let Some(links) = link_ranges(inline, &row.text) else { return };
            row.links = links;
        } else if row.text != s {
            return;
        }
        row.code = code;
        cursor += 1;
    };
    visit_blocks(&parse_cached(&source), &mut annotate);
    rows
}

// Inline source offsets include layout-only padding around inline code.
// Account for those spans in both endpoints, including links after code.
fn link_ranges(inline: &Inline, visible: &str) -> Option<Vec<Range<usize>>> {
    let mut links = inline.links.iter().map(|(a, b, _)| *a..*b).collect::<Vec<_>>();
    if inline.text == visible {
        return Some(links);
    }
    let mut pads = inline
        .spans
        .iter()
        .filter(|(_, _, style)| *style == rune_kit_core::markdown::Style::CodePad)
        .map(|(start, end, _)| *start as usize..*end as usize)
        .collect::<Vec<_>>();
    pads.sort_unstable_by_key(|p| p.start);
    let mut at = 0;
    let mut rest = visible;
    for pad in &pads {
        rest = rest.strip_prefix(inline.text.get(at..pad.start)?)?;
        at = pad.end;
    }
    if rest != inline.text.get(at..)? {
        return None;
    }
    let mut pads = pads.iter().peekable();
    let mut skipped = 0;
    for range in &mut links {
        for endpoint in [&mut range.start, &mut range.end] {
            while let Some(pad) = pads.next_if(|p| p.end <= *endpoint) {
                skipped += pad.len();
            }
            *endpoint = endpoint.checked_sub(skipped)?;
        }
        visible.get(range.clone())?;
    }
    Some(links)
}

fn visit_blocks(blocks: &[Block], visit: &mut impl FnMut(&str, Option<&Inline>, bool)) {
    for block in blocks {
        match block {
            Block::Para(body) | Block::Heading(_, body) => visit(&body.text, Some(body), false),
            Block::Code(body) | Block::Mermaid(body) | Block::Diff(body) => visit(body, None, true),
            Block::List { items, .. } => {
                for list in items {
                    visit_blocks(list, visit)
                }
            }
            Block::Quote(blocks) => visit_blocks(blocks, visit),
            Block::Table(table) => {
                for cell in table.head.iter().chain(table.rows.iter().flatten()) {
                    visit(&cell.text, Some(cell), false);
                }
            }
            Block::Image { alt, .. } => visit(alt, None, false),
            Block::Rule => {}
        }
    }
}

// Lowercasing may expand one character or change its UTF-8 byte length.
// Always map the match back to the original spelling before slicing it.
fn original_match(text: &str, query: &str) -> Option<Range<usize>> {
    let lower = text.to_lowercase();
    let offset = lower.find(query)?;
    let end = offset + query.len();
    if lower == text || text.is_ascii() {
        return Some(offset..end);
    }
    let mut bytes = 0;
    let mut start = None;
    for (at, ch) in text.char_indices() {
        bytes += ch.to_lowercase().map(char::len_utf8).sum::<usize>();
        if bytes > offset && start.is_none() {
            start = Some(at);
        }
        if bytes >= end {
            return Some(start?..at + ch.len_utf8());
        }
    }
    None
}

fn excerpt(text: &str, query: &str) -> Option<Snippet> {
    Some(crop(text, original_match(text, query)?, Source::Prose))
}

fn crop(text: &str, found: Range<usize>, source: Source) -> Snippet {
    let before = &text[..found.start];
    let left = before.char_indices().rev().nth(12).map_or(0, |(at, ch)| at + ch.len_utf8());
    let after = &text[found.end..];
    let right = found.end + after.char_indices().nth(60).map_or(after.len(), |(at, _)| at);
    let mut snippet = if left == 0 { String::new() } else { "…".to_owned() };
    let start = snippet.len() + found.start - left;
    snippet.push_str(&text[left..right].replace(['\r', '\n', '\t'], " "));
    Snippet { source, text: snippet, hit: start..start + found.len() }
}

#[test]
fn m2_visible_excerpt_keeps_literal_and_unicode_content() {
    let visible = SearchText::new(
        "## **混合中文**\n\n[Link](https://example.test) 与 `a*b`\n\n~~~rs\n// C# | const Foo_Bar\n~~~".into(),
        true,
    );
    for absent in ["##", "**", "~~~", "example.test"] {
        assert!(visible.find(absent).is_none(), "{absent}");
    }
    assert_eq!(visible.find("a*b").unwrap().text, "Link 与 a*b");
    let link = visible.find("link").unwrap();
    assert_eq!((link.source, link.text.as_str()), (Source::Link, "Link"));
    assert_eq!(visible.find("foo_bar").unwrap().source, Source::Code);
    assert_eq!(visible.find("foo_bar").unwrap().text.trim(), "… C# | const Foo_Bar");
    assert_eq!(visible.find("c#").unwrap().text.trim(), "// C# | const Foo_Bar");
    let mixed = SearchText::new("`abc` 中 [后面的`代码`](doc.html) 或 [下页](next)".into(), true);
    assert_eq!(mixed.find("代码").unwrap().text, "后面的代码");
    assert_eq!(mixed.find("下页").unwrap().text, "下页");
    let user = SearchText::new("## C# *literal*".into(), false);
    assert_eq!(user.find("c#").unwrap().text, "## C# *literal*");
    let long = excerpt(&format!("{}İ TeSt{}", "前".repeat(14), "后".repeat(70)), "test").unwrap();
    assert_eq!(long.text, format!("…{}İ TeSt{}", "前".repeat(10), "后".repeat(60)));
    assert_eq!(&long.text[long.hit], "TeSt");
}
