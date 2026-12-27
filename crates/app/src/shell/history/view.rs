use super::*;
use crate::shell::widgets::*;
use rune::{ScrollSpec, col, row, text};
use std::borrow::Cow;

const HIT_HEIGHT: f32 = 35.;

impl OmpAppShell {
    fn hit_row(&self, i: usize) -> El {
        let Some(m) = self.history.matches.get(i) else { return row() };
        let t = self.tokens();
        let selected = i == self.panels.selected;
        let Snippet { text: content, hit, source } = &m.snippet;
        let glyph = match source {
            snippet::Source::Link => &symbols::LINK,
            snippet::Source::Code => &symbols::CODE,
            snippet::Source::Prose => &symbols::OVERVIEW,
        };
        button(&t, format!("reader-match-{i}"), &format!("{} {}", m.title, content))
            .w_full()
            .h(HIT_HEIGHT)
            .px(10.)
            .gap(9.)
            .a11y_selected(selected)
            .fill(if selected { t.picked } else { rune::Color::TRANSPARENT })
            .child(rune::icon(glyph, 15.).color(t.secondary).shrink_by(0.))
            .child(
                text(content.clone())
                    .font(t.label_style())
                    .color(t.ink)
                    .spans(vec![rune::Span::new(hit.start, hit.end).weight(700.)])
                    .min_w(0.)
                    .grow(1.)
                    .truncate(),
            )
            .child(text(m.title.clone()).font(t.small_style()).color(t.secondary).shrink_by(0.))
            .on_press(move |s: &mut Self, tx: &mut Tx| s.reveal_hit(i, true, tx))
    }
    pub(in crate::shell) fn search_view(&self, t: &ShellTokens, h: f32) -> El {
        let input = field(t, "reader-search", &self.panels.filter, "搜索当前对话")
            .autofocus()
            .on_edit(|s: &mut Self| &mut s.panels.filter)
            .on_input_change(|s: &mut Self, _| s.search_changed());
        let mut filters = row().w_full().items_center().gap(3.).flex_wrap();
        for (i, name) in SCOPES.iter().enumerate() {
            let on = i == self.history.scope;
            filters = filters.child(
                button(t, format!("reader-scope-{i}"), name)
                    .px(9.)
                    .fill(if on { t.primary_button } else { rune::Color::TRANSPARENT })
                    .a11y_selected(on)
                    .on_press(move |s: &mut Self| {
                        s.history.scope = i;
                        s.search_changed()
                    })
                    .child(text(*name).font(t.small_style()).color(if on { t.cta_ink } else { t.secondary })),
            )
        }
        let num = self.history.matches.len();
        let mut results =
            col().key("reader-results").w_full().h((h - 240.).clamp(110., 345.)).scroll(ScrollSpec::default());
        if num == 0 {
            let msg = if self.history.pending.is_some() || self.history.answer.is_some() {
                "正在搜索…"
            } else if self.panels.filter.text.is_empty() {
                "输入关键词搜索对话"
            } else {
                "没有匹配项"
            };
            results = results.center().child(text(msg).font(t.body_style()).color(t.muted));
        } else if num <= 32 {
            // A short result set fits in a single small scroll column. Avoid replacing
            // a virtual viewport as the first async answer arrives under an active edit.
            for i in 0..num {
                results = results.child(self.hit_row(i));
            }
        } else {
            results = results.child(
                col()
                    .key("search-rows")
                    .w_full()
                    .growth(rune::GrowthSpec::default())
                    .virtual_rows_version((self.history.query_revision, self.panels.selected, num))
                    .virtual_rows::<Self>(
                        num,
                        HIT_HEIGHT,
                        |_, i| Cow::Owned(format!("reader-match-{i}")),
                        Self::hit_row,
                    ),
            );
        }
        let busy = self.history.pending.is_some() || self.history.answer.is_some();
        let spinner = busy.then(|| {
            rune_kit_core::Loader::new().size(16.).color(t.accent).build(&t.rune_kit()).key("reader-progress")
        });
        dialog_with_header(
            t,
            "reader-search-modal",
            &format!("搜索对话  ·  {num}"),
            608.,
            col().w_full().gap(10.).child(input).child(results).child(filters),
            Some(row().key("reader-status").w(18.).h(18.).center().children(spinner)),
        )
    }
}
