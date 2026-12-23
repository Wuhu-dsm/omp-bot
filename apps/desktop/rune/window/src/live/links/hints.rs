use super::*;

pub(super) fn letter(key: &Key) -> Option<char> {
    let value = match key {
        Key::Command(c) => *c,
        Key::Text(t) if t.len() == 1 => t.as_bytes()[0] as char,
        _ => return None,
    };
    let value = value.to_ascii_lowercase();
    value.is_ascii_lowercase().then_some(value)
}

fn tag_width(count: usize) -> usize {
    if count <= 26 {
        1
    } else {
        ((count - 1).ilog(26) + 1) as usize
    }
}

pub(super) fn tag(index: usize, count: usize) -> String {
    let width = tag_width(count);
    let mut index = index;
    let mut chars = Vec::with_capacity(width);
    for _ in 0..width {
        chars.push((b'a' + (index % 26) as u8) as char);
        index /= 26;
    }
    chars.into_iter().rev().collect()
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    let m = event.mods;
    if m.alt && !m.ctrl && !m.shift && !m.logo && letter(&event.key) == Some('o') {
        if !available(s) {
            return false;
        }
        if !tx.key_repeat() {
            toggle(s, tx);
        }
        return true;
    }
    if m.ctrl || m.alt || m.shift || m.logo || !available(s) {
        return false;
    }
    let Some((origin, Panel::Hints(hints))) = s.live.links.open.as_mut() else {
        return false;
    };
    if origin.owner.binding != s.live.binding || origin.owner.surface != s.live.surface {
        return false;
    }
    let Some(c) = letter(&event.key) else {
        return false;
    };
    if tx.key_repeat() {
        return true;
    }
    hints.typed.push(c);
    let remaining = tag_width(hints.tags.len()) - hints.typed.len();
    let prefix = hints
        .typed
        .bytes()
        .fold(0, |n, b| n * 26 + usize::from(b - b'a'));
    if remaining == 0 {
        hints.typed.clear();
        if let Some((id, links)) = hints.tags.get(prefix) {
            let id = *id;
            let links = Rc::clone(links);
            pick(s, tx, id, &links[id.1]);
        }
    } else if prefix * 26usize.pow(remaining as u32) >= hints.tags.len() {
        hints.typed.clear();
    }
    true
}

pub(super) fn visible(s: &State, id: Which) -> bool {
    s.live
        .links
        .visible
        .range((id, 0)..=(id, usize::MAX))
        .next()
        .is_some()
}

fn visibility(s: &mut State, key: (Which, usize), shown: bool, tx: &mut Tx) {
    let links = &mut s.live.links;
    let changed = if shown {
        links.visible.insert(key)
    } else {
        links.visible.remove(&key)
    };
    // 提示栏会缩短正文视口。滚出视口的链接须能从历史列表打开。
    if changed && matches!(links.open, Some((_, Panel::Hints(_)))) {
        tx.instant();
    } else {
        tx.live_only();
    }
}

fn observed(item: El, id: Which, ordinal: usize) -> El {
    let key = (id, ordinal);
    item.on_intersection(
        IntersectionSpec::new().root("stream").threshold(0.98),
        move |s: &mut State, hit, tx| visibility(s, key, hit.intersection_ratio >= 0.98, tx),
    )
    .on_unmount(move |s: &mut State, tx| visibility(s, key, false, tx))
}

pub(super) fn hint_for(s: &State, id: Which, link: &Link) -> Option<String> {
    let Some((_, Panel::Hints(hints))) = &s.live.links.open else {
        return None;
    };
    hints.label(id, link)
}

pub(crate) fn decorate(s: &State, i: usize, md: Markdown) -> Markdown {
    let Some(links) = surface::message_link_refs(s, i).filter(|links| !links.is_empty()) else {
        return md;
    };
    decorate_row(
        s,
        Row::Mounted(i),
        format!("line-{i}"),
        Rc::clone(links),
        md,
    )
}

pub(crate) fn decorate_archive(s: &State, i: usize, md: Markdown) -> Markdown {
    let Some(row) = archive(s).and_then(|a| a.rows.get(&i)) else {
        return md;
    };
    decorate_row(
        s,
        Row::Archived(i),
        row.key.clone(),
        Rc::clone(&row.links),
        md,
    )
}

fn decorate_row(s: &State, row: Row, scope: String, links: Rc<[Link]>, md: Markdown) -> Markdown {
    let dark = s.ui.dark;
    let p = palette(dark);
    let labels = match s.live.links.open {
        Some((_, Panel::Hints(_))) => links
            .iter()
            .enumerate()
            .map(|(j, link)| hint_for(s, Which(row, j), link))
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let ordinal = Cell::new(0usize);
    md.on_link_tx(move |s: &mut State, url, tx| {
        if !available(s) {
            return;
        }
        let Some(address) = Address::parse(url) else {
            return;
        };
        let found = with_row(s, row, |source, links| {
            links
                .iter()
                .find(|link| link.address == address)
                .map(|link| (Rc::from(source), link.clone()))
        })
        .flatten();
        if let Some((source, link)) = found {
            let returning = !active(s);
            show(s, tx, link, Some(source));
            if returning && let Some((origin, _)) = s.live.links.open.as_mut() {
                origin.focus = Some(ReturnFocus::Link(scope.clone(), url.to_owned()));
            }
        } else {
            open(s, tx, url, "");
        }
    })
    .on_link_key(("m25-transcript-link", row))
    .on_inline_text(move |ctx, _| {
        let mut decorated = InlineDecorations::new();
        for (_, end, url) in ctx.links() {
            let Some(address) = Address::parse(url) else {
                continue;
            };
            let Some(j) = links.iter().position(|link| link.address == address) else {
                continue;
            };
            let n = ordinal.get();
            ordinal.set(n + 1);
            let id = Which(row, j);
            let marker = match labels.get(j).and_then(Option::as_deref) {
                Some(value) => keycap(p, value),
                None => glyph("link", 11., p.cyan),
            };
            let marker = el()
                .key(format!("m25-inline-{n}"))
                .size(23., 16.)
                .center()
                .child(marker);
            decorated = decorated.with_box_at(
                *end,
                InlineBox::new(23., 16.)
                    .align(InlineAlign::TextCenter)
                    .keep_with_prev(true),
                observed(marker, id, n),
            );
        }
        decorated
    })
}

pub(in crate::live) fn message_links(s: &State, i: usize) -> Option<El> {
    buttons_for(s, Row::Mounted(i), surface::message_link_refs(s, i)?)
}

pub(crate) fn archived_message_links(s: &State, i: usize) -> Option<El> {
    buttons_for(s, Row::Archived(i), &archive(s)?.rows.get(&i)?.links)
}

fn buttons_for(s: &State, source: Row, links: &[Link]) -> Option<El> {
    if links.is_empty() {
        return None;
    }
    let p = palette(s.ui.dark);
    let enabled = available(s);
    let mut list = col().key("message-links").w_full().pt(3.).gap(2.);
    for (j, link) in links.iter().enumerate() {
        let id = Which(source, j);
        let key = format!("m25-link-{}-{j}", source.key());
        let hint = hint_for(s, id, link);
        let start = if let Some(hint) = hint {
            keycap(p, &hint)
        } else {
            glyph("link", 12., p.cyan)
        };
        let button = action(
            s,
            row().key(key).h(24.).px(2.).gap(5.).center_y().radius(6.),
            link.address.as_str(),
        )
        .disabled(!enabled)
        .opacity(if enabled { 1. } else { 0.48 })
        .child(el().size(20., 20.).center().child(start))
        .child(
            label(link.title.as_str(), 14., 400., p.cyan)
                .min_w(0.)
                .max_lines(1)
                .truncate_fade(),
        );
        list = list.child(observed(bound_link(button, id, link), id, 0));
    }
    Some(list)
}
