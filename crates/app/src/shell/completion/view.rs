use super::*;
use crate::shell::tokens::ShellTokens;
use rune::{Align, Color, El, ScrollSpec, Side, TextStyle, col, el, icon, row, spacer, text};
use rune_kit::glyphs;

use super::models::levels;

impl OmpAppShell {
    pub(in crate::shell) fn completion_layer(
        &self,
        t: &ShellTokens,
        caret: impl FnOnce() -> Option<[f32; 4]>,
    ) -> Option<El> {
        let c = &self.completion;
        let width = self.last_viewport_width.get();
        if self.input_locked()
            || self.panels.kind != Panel::None
            || self.active_composer().is_composing()
            || self.welcome.auth_prompt_open
            || self.scenery.cinema()
            || self.scenery.zen
        {
            return None;
        }
        if c.kind == Kind::Model {
            return Some(self.model_view(t, width));
        }
        if c.stamp != Stamp::at(self.active_composer()) {
            return None;
        }
        if c.kind == Kind::Once {
            return Some(self.model_view(t, width));
        }
        if c.kind == Kind::Closed {
            let (_, suffix) = c.ghost.as_ref()?;
            // Rune subscribes the view to edits in the focused field on a caret read.
            // Keep other fields (especially asynchronous search) out of that layout pass.
            let rect = caret()?;
            return Some(
                text(suffix.clone())
                    .key("composer-prediction")
                    .font(t.composer_style())
                    .color(t.muted)
                    .max_w((width - rect[0] - 26.).max(0.))
                    .truncate()
                    .inert()
                    .anchored_rect(rect, Side::Right, Align::Center, 0.)
                    .anchored_flip(false)
                    .anchored_shift(false),
            );
        }
        let wide = width >= 850. && c.kind == Kind::Reference;
        let command = c.kind == Kind::Command;
        let popup_width = if command { self.command_width() } else { (width - 34.).min(if wide { 786. } else { 614. }) };
        let mut popup = card(t)
            .key("completion-panel")
            .role("listbox")
            .label("输入建议")
            .w(popup_width)
            .pl(if command { 5. } else { 7. })
            .pr(if command { 6. } else { 7. })
            .py(if command { 5. } else { 7. })
            .gap(6.)
            .hit()
            .anchored("composer-card", Side::Top, Align::Center, if command { 4. } else { 6. })
            .anchored_flip(false);
        if c.kind == Kind::Reference {
            let mut tabs = row().w_full().items_center().gap(2.);
            let icons = [
                &glyphs::FOLDER,
                &glyphs::SPARKLE,
                &glyphs::FILE_TEXT,
                &glyphs::FILE_CODE,
                &glyphs::FIT,
                &glyphs::KEYBOARD,
                &glyphs::LOCK,
            ];
            for (i, label) in NAMES.iter().enumerate() {
                let selected = i == c.scope;
                let fg = if selected { t.accent } else { t.secondary };
                let key = if selected { format!("completion-active-{i}") } else { format!("completion-tab-{i}") };
                let mut tab = button(t, key, label)
                    .min_w(0.)
                    .grow(1.)
                    .shrink()
                    .px(5.)
                    .fill(if selected { t.picked } else { Color::TRANSPARENT })
                    .a11y_selected(selected)
                    .child(icon(icons[i], 14.).color(fg))
                    .on_press(move |s: &mut Self, tx: &mut Tx| s.change_scope(i, tx));
                if selected || width > 600. {
                    tab = tab.child(text(*label).font(t.small_style()).color(fg))
                }
                tabs = tabs.child(tab);
            }
            popup = popup.child(tabs)
        }
        let mut body = row().w_full().gap(8.);
        if wide && let Some(item) = c.items.get(c.selected) {
            let mut preview = col().w(212.).min_h(92.).px(13.).py(14.).radius(11.).gap(8.).fill(t.control);
            preview = preview
                .child(text(NAMES[c.scope]).font(t.small_style()).color(t.secondary))
                .child(text(item.label.clone()).font(t.body_style()).color(t.ink).wrap())
                .child(text(item.detail.clone()).font(t.small_style()).color(t.secondary).wrap());
            if c.scope != 6 {
                preview = preview.child(text(item.insert.clone()).font(t.small_style()).color(t.accent).wrap())
            }
            body = body.child(preview)
        }
        Some(popup.child(body.child(self.completion_rows(t))))
    }

    fn command_width(&self) -> f32 {
        let available = self.last_viewport_width.get() - 34.;
        let editor = self.scenery.glass_rects[0][2];
        available.min(if editor > 0. { editor } else { available }).min(680.)
    }

    fn model_room(&self) -> f32 {
        let top = self.scenery.glass_rects[0][1];
        if self.completion.kind == Kind::Once && (top > 0.) {
            (top - 56.).clamp(222., 380.)
        } else {
            (self.viewport_height.get() - 100.).clamp(222., 380.)
        }
    }

    fn completion_rows(&self, t: &ShellTokens) -> El {
        let c = &self.completion;
        let limit = if c.model_picker() {
            (self.model_room() - 169.).max(60.)
        } else {
            (self.viewport_height.get() - 222.).clamp(94., 320.)
        };
        let list = col().key("completion-list").min_w(0.).max_h(limit).scroll(ScrollSpec::default());
        let mut list = if c.model_picker() { list.w_full().h(limit).shrink_by(0.) } else { list.grow(1.) };
        if c.items.is_empty() {
            let msg = if c.error.is_some() {
                "查询失败 · 按 Enter 重试"
            } else if c.awaiting.is_some() {
                "正在查询…"
            } else {
                "没有匹配项"
            };
            return list.child(text(msg).font(t.label_style()).color(t.muted).px(11.).py(6.));
        }
        for i in c.visible() {
            let item = &c.items[i];
            let picked = i == c.selected;
            let command = c.kind == Kind::Command;
            let sym = if command {
                super::icons::command_icon(&item.insert)
            } else if item.directory {
                &glyphs::FOLDER
            } else if c.scope == 1 {
                &glyphs::SPARKLE
            } else {
                &glyphs::FILE
            };
            let mut leading = icon(sym, 15.).shrink_by(0.).color(if picked { t.ink } else { t.secondary });
            if command {
                leading = leading.key(format!("command-icon-{i}"));
            }
            let label = if command { &item.insert } else { &item.label };
            let name = if command { label.trim_start_matches('/') } else { label };
            let compact = command && self.command_width() <= 475.;
            let query = c.query.trim_matches('"').to_lowercase();
            let mut caption = text(name.to_owned())
                .font(TextStyle::new(13., if command { 400. } else { 550. }).lh(18.))
                .color(if picked && !command { t.accent } else { t.ink })
                .min_w(0.)
                .max_w_frac(if compact { 0.51 } else { 0.60 })
                .shrink()
                .truncate();
            if !query.is_empty()
                && let Some(start) = name.to_lowercase().find(&query)
                && name.get(start..start + query.len()).is_some()
            {
                caption =
                    caption.spans(vec![rune::Span::new(start, start + query.len()).weight(680.).color(t.accent)]);
            }
            let mut cell = button(t, format!("completion-item-{i}"), label)
                .w_full()
                .h(32.)
                .pl(if compact { 8. } else if command { 12. } else { 10. })
                .pr(if compact { 8. } else { 10. })
                .radius(if command { 10. } else { 7. })
                .gap(if compact { 7. } else { 10. })
                .focusable(false)
                .a11y_selected(picked)
                .fill(if picked { t.picked } else { Color::TRANSPARENT })
                .hover_fill(t.hover)
                .child(leading)
                .child(caption);
            if c.model_picker() {
                if !item.roles.is_empty() {
                    cell = cell.child(
                        text(item.roles.join(" · "))
                            .font(t.small_style())
                            .color(t.accent)
                            .min_w(0.)
                            .shrink()
                            .truncate()
                            .px(5.)
                            .py(1.)
                            .radius(5.)
                            .fill(t.picked),
                    );
                }
                cell = cell.child(spacer());
                for value in [item.score, item.speed] {
                    cell = cell.child(
                        text(value.map_or_else(|| "—".into(), |n| format!("{n:.0}")))
                            .w(34.)
                            .font(t.mono_small_style())
                            .color(t.secondary),
                    )
                }
            } else if !command && c.scope == 1 && picked {
                cell = cell.child(spacer()).child(levels(t, &item.levels, c.level));
            } else {
                cell = cell.child(
                    text(item.detail.clone())
                        .font(TextStyle::new(13., 400.).lh(18.))
                        .color(t.secondary)
                        .grow(1.)
                        .min_w(0.)
                        .truncate(),
                );
            }
            if item.disabled {
                cell =
                    cell.disabled(true).opacity(0.64).child(text("不可用").font(t.small_style()).color(t.muted));
            } else {
                if item.children && !command {
                    cell = cell.child(icon(&glyphs::CHEVRON_RIGHT, 14.).color(t.muted))
                }
                cell = cell.on_press(move |s: &mut Self, tx: &mut Tx| s.click_suggestion(i, tx));
            }
            list = list.child(cell)
        }
        list
    }

    fn model_view(&self, t: &ShellTokens, width: f32) -> El {
        let c = &self.completion;
        let narrow = width < 800.;
        let once = c.kind == Kind::Once;
        let mut providers = row().key("model-providers").w_full().h(30.).gap(3.).scroll(ScrollSpec::default());
        let mut names = vec![String::new()];
        for item in &c.items {
            if !names.contains(&item.provider) {
                names.push(item.provider.clone())
            }
        }
        for (i, name) in names.into_iter().enumerate() {
            let display = if name.is_empty() { "全部" } else { &name };
            let selected = name == c.provider;
            providers = providers.child(
                button(t, format!("provider-{i}"), display)
                    .px(9.)
                    .fill(if selected { t.picked } else { t.control })
                    .a11y_selected(selected)
                    .child(text(display.to_owned()).font(t.label_style()).color(if selected {
                        t.accent
                    } else {
                        t.ink
                    }))
                    .on_press(move |s: &mut Self, tx: &mut Tx| s.model_filter(Some(name.clone()), None, tx)),
            );
        }
        let input = if once {
            // Keep the caret and all following text in the real composer.
            row()
                .min_w(0.)
                .grow(1.)
                .gap(6.)
                .items_center()
                .child(icon(&glyphs::SEARCH, 15.).color(t.secondary))
                .child(
                    text(if c.query.is_empty() { "输入模型或 @角色".into() } else { c.query.clone() })
                        .font(t.label_style())
                        .color(t.secondary)
                        .min_w(0.)
                        .truncate(),
                )
        } else {
            field(t, "model-filter", &c.filter, "搜索模型，输入 @ 查找角色")
                .autofocus()
                .w(100.)
                .min_w(0.)
                .grow(1.)
                .on_edit(|s: &mut Self| &mut s.completion.filter)
                .on_input_change(|s: &mut Self, _| {
                    s.completion.query = s.completion.filter.text.clone();
                    s.completion.provider.clear();
                    s.lookup_completion();
                })
        };
        let mut head = row()
            .w_full()
            .gap(9.)
            .items_center()
            .child(
                text(if once { "本次指定" } else { "选择模型" }).font(t.body_style()).color(t.ink).shrink_by(0.),
            )
            .child(input);
        if narrow {
            head = head.child(
                action(t, "toggle-frontier", if c.chart { "列表" } else { "Frontier" }, false).on_press(
                    |s: &mut Self, tx: &mut Tx| {
                        s.completion.chart = !s.completion.chart;
                        s.align_model(tx)
                    },
                ),
            )
        }
        head = head.child(tool(t, "model-cancel", "关闭", &glyphs::CLOSE).on_press(Self::cancel_models));
        let mut main = row().key("model-details").w_full().gap(14.).min_h(106.).items_start();
        if !narrow || !c.chart {
            let mut caption = row()
                .w_full()
                .items_center()
                .pr(4.)
                .child(
                    text(if c.query.is_empty() { "可用模型" } else { "搜索结果" })
                        .font(t.small_style())
                        .color(t.secondary),
                )
                .child(spacer());
            for (key, sort, label, help) in
                [("sort-score", false, "Int", "按智能指数排序"), ("sort-speed", true, "t/s", "按输出速度排序")]
            {
                caption = caption.child(
                    button(t, key, &format!("{label} · {help}"))
                        .w(43.)
                        .h(24.)
                        .a11y_selected(c.sort == Some(sort))
                        .child(text(label).font(t.mono_small_style()).color(if c.sort == Some(sort) {
                            t.accent
                        } else {
                            t.muted
                        }))
                        .on_press(move |s: &mut Self, tx: &mut Tx| s.model_filter(None, Some(sort), tx)),
                )
            }
            main = main
                .child(col().key("model-table").min_w(0.).grow(1.).child(caption).child(self.completion_rows(t)))
        }
        if !narrow || c.chart {
            main = main.child(self.frontier(t, narrow))
        }
        let mut footer = row().w_full().items_center().gap(7.);
        if let Some(item) = c.items.get(c.selected) {
            let label = if item.vision == Some(true) { "支持图片" } else { "文本模型" };
            footer = footer.child(text(label).font(t.small_style()).color(t.secondary));
            if item.levels.len() > 1 {
                footer = footer.child(levels(t, &item.levels, c.level));
                for (i, up) in [false, true].into_iter().enumerate() {
                    footer = footer.child(
                        tool(
                            t,
                            format!("effort-{i}"),
                            if up { "提高思考强度" } else { "降低思考强度" },
                            if up { &glyphs::PLUS } else { &glyphs::MINUS },
                        )
                        .on_press(move |s: &mut Self| s.adjust_level(up)),
                    );
                }
            }
            if !narrow && let Some(n) = item.context {
                footer = footer.child(text(format!("{n} 上下文")).font(t.small_style()).color(t.muted))
            }
        }
        footer = footer.child(spacer()).child(
            action(t, "model-confirm", if once { "插入" } else { "确认切换" }, true)
                .disabled(c.items.is_empty() || (!once && self.is_streaming))
                .on_press(Self::confirm_model),
        );
        let modal = card(t)
            .key(if once { "completion-panel" } else { "model-picker" })
            .role("dialog")
            .label(if once { "本次指定模型" } else { "选择模型" })
            .w((width - 28.).min(872.))
            .max_h_full()
            .px(16.)
            .py(12.)
            .gap(9.)
            .hit()
            .child(head)
            .child(providers)
            .child(main)
            .child(footer);
        if once {
            return modal.anchored("composer-card", Side::Top, Align::Center, 6.).anchored_flip(false);
        }
        col()
            .pin(Some(0.), Some(0.), Some(0.), Some(0.))
            .center()
            .fill(t.ink.alpha(0.18))
            .on_background_press(Self::cancel_models)
            .child(modal.modal_tx(true, Self::cancel_models))
    }
    fn cancel_models(&mut self, tx: &mut Tx) {
        self.close_completion();
        return_input(tx)
    }

    fn frontier(&self, t: &ShellTokens, narrow: bool) -> El {
        let c = &self.completion;
        let w = if narrow { (self.last_viewport_width.get() - 90.).clamp(178., 570.) } else { 305. };
        let selected = c.items.get(c.selected);
        let mut groups = HashSet::new();
        let mut points: Vec<_> = c
            .visible()
            .into_iter()
            .filter_map(|i| {
                let item = &c.items[i];
                let key = item.point.as_deref().unwrap_or(&item.label);
                let (price, score) = (item.cost?, item.score?);
                if !groups.insert(key) {
                    return None;
                }
                Some((i, item, price, score))
            })
            .collect();
        points.sort_by(|a, b| a.2.total_cmp(&b.2).then(b.3.total_cmp(&a.3)));
        let xmax = points.iter().map(|p| p.2).fold(0.01_f64, f64::max);
        let ymin = points.iter().map(|p| p.3).fold(f64::INFINITY, f64::min) - 1.;
        let ymax = points.iter().map(|p| p.3).fold(0.01_f64, f64::max) + 1.;
        let height = (self.model_room() - 220.).clamp(48., 160.);
        let mut plot = el().w(w).h(height).border(1., t.border).radius(8.).center();
        if points.is_empty() {
            plot = plot.child(text("暂无价格与智能指数").font(t.label_style()).color(t.secondary))
        }
        for j in 1..4 {
            plot = plot.child(el().w(w - 4.).h(1.).fill(t.line).pin(
                Some(2.),
                Some(j as f32 * height / 4.),
                None,
                None,
            ));
        }
        let mut best = f64::NEG_INFINITY;
        for (i, item, x, y) in points {
            let active =
                c.selected == i || item.point.is_some() && selected.is_some_and(|s| s.point == item.point);
            let frontier = y > best;
            best = best.max(y);
            let size = if active { 13. } else { (6. + (item.speed.unwrap_or(0.) as f32).sqrt() * 0.3).min(11.) };
            let caption = format!("{}  ·  Int {y:.1}  ·  US$ {x:.2} / M", item.label);
            let dot = if active {
                t.accent
            } else if frontier {
                t.ok
            } else {
                t.secondary_accent.alpha(0.6)
            };
            plot = plot.child(
                button(t, format!("frontier-{i}"), &caption)
                    .size(size, size)
                    .radius(20.)
                    .fill(dot)
                    .a11y_selected(active)
                    .hover_fill(t.accent)
                    .hover_scale(1.25)
                    .pin(
                        Some((w - 22.) * (x / xmax).clamp(0., 1.) as f32 + 5.),
                        Some(4. + ((ymax - y) / (ymax - ymin)) as f32 * (height - 22.)),
                        None,
                        None,
                    )
                    .on_press(move |s: &mut Self, tx: &mut Tx| {
                        s.completion.selected = i;
                        s.completion.level = None;
                        s.align_model(tx)
                    }),
            )
        }
        let caption = selected
            .and_then(|i| Some(format!("Int {:.1}  ·  US$ {:.3} / 百万 Token", i.score?, i.cost?)))
            .unwrap_or_else(|| "暂无可用指标".into());
        col()
            .key("frontier-plot")
            .w(w + 20.)
            .shrink_by(0.)
            .px(10.)
            .py(10.)
            .gap(7.)
            .fill(t.control)
            .radius(12.)
            .child(text("Frontier · 智能指数与价格").font(t.label_style()).color(t.ink))
            .child(plot)
            .child(text(caption).font(t.small_style()).color(t.secondary))
    }
}
