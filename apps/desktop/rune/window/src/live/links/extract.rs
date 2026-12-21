use super::policy::{Address, Link};
use rune_kit_core::markdown::{Block, Inline, parse_cached};
use std::rc::Rc;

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

pub(in crate::live) fn extract(source: &str) -> Rc<[Link]> {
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

pub(in crate::live) fn might_contain_links(source: &str) -> bool {
    source
        .as_bytes()
        .windows(4)
        .any(|part| part.eq_ignore_ascii_case(b"http") || part.eq_ignore_ascii_case(b"www."))
}
