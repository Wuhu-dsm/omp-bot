use std::borrow::Cow;

use crate::{
    Intent, State, controls,
    skin::{Palette, glyph, palette},
};
use rune::{Cursor, El, Key, KeyEvent, Tx, col, el, row, text_input};
use serde_json::Value;

use super::{Menu, dismiss, effort, frontier, open};
use crate::dock::{actionable, bound_press, caption};

// Rune's composer column is capped at 840 points, even in a wide window.
pub(super) const TWO_PANES: f32 = 766.;

pub(super) fn props(s: &State) -> &Value {
    s.ui.model_props.as_ref().unwrap_or(&Value::Null)
}

fn entries(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn wire_text(value: &Value) -> Cow<'_, str> {
    if let Some(text) = value.as_str() {
        return Cow::Borrowed(text);
    }
    if let Some(value) = value.as_number() {
        return Cow::Owned(value.to_string());
    }
    if value.is_array() {
        Cow::Owned(
            entries(value)
                .filter_map(|span| span["t"].as_str())
                .collect(),
        )
    } else {
        Cow::Borrowed("")
    }
}

pub(super) fn provider(id: &str) -> &str {
    id.split_once('/').map_or("", |(provider, _)| provider)
}

fn search_label(id: &str) -> &str {
    id.split_once('/').map_or(id, |(_, name)| name)
}

struct Model<'a> {
    id: &'a str,
    data: &'a Value,
}

impl Model<'_> {
    fn label(&self) -> Cow<'_, str> {
        let label = wire_text(&self.data["label"]);
        if label.is_empty() {
            Cow::Borrowed(search_label(self.id))
        } else {
            label
        }
    }

    fn matches(&self, scope: &str, query: &str, provider_label: &str) -> bool {
        if !scope.is_empty() && provider(self.id) != scope {
            return false;
        }
        let roles = || entries(&self.data["chips"]).filter_map(|chip| chip["text"].as_str());
        if let Some(role_query) = query.strip_prefix('@') {
            return roles().any(|role| role.to_lowercase().starts_with(role_query));
        }
        query.is_empty()
            || self.id.to_lowercase().contains(query)
            || self.label().to_lowercase().contains(query)
            || provider_label.to_lowercase().contains(query)
            || roles().any(|role| role.to_lowercase().contains(query))
    }
}

struct Scope<'a> {
    id: &'a str,
    data: &'a Value,
}

impl Scope<'_> {
    fn label(&self) -> Cow<'_, str> {
        let label = wire_text(&self.data["label"]);
        if self.id.is_empty() {
            Cow::Borrowed("全部模型")
        } else if label.is_empty() {
            Cow::Borrowed(self.id)
        } else {
            label
        }
    }
}

fn scopes(s: &State) -> Vec<Scope<'_>> {
    let mut scopes = vec![Scope {
        id: "",
        data: &Value::Null,
    }];
    if s.ui.model_picker.is_none() {
        return scopes;
    }
    for id in &s.ui.models {
        let name = provider(id);
        if name.is_empty() || scopes.iter().any(|scope| scope.id == name) {
            continue;
        }
        let data = entries(&props(s)["scopes"])
            .find(|scope| {
                scope["id"]
                    .as_str()
                    .and_then(|id| id.strip_prefix("provider:"))
                    == Some(name)
            })
            .unwrap_or(&Value::Null);
        scopes.push(Scope { id: name, data });
    }
    scopes
}

fn models(s: &State) -> Vec<Model<'_>> {
    if s.ui.model_picker.is_none() {
        return Vec::new();
    }
    // The metadata is display-only. All row IDs come from the existing local allowlist.
    let query = s.controls.filter.text.trim().to_lowercase();
    let scopes = scopes(s);
    let scope = s.controls.provider.as_str();
    let scope = if scopes.iter().any(|entry| entry.id == scope) {
        scope
    } else {
        ""
    };
    let props = props(s);
    s.ui.models
        .iter()
        .filter_map(|id| {
            if entries(&props["itemsDel"]).any(|deleted| deleted == id.as_str()) {
                return None;
            }
            let data = entries(&props["itemsAdd"])
                .chain(entries(&props["items"]))
                .find(|item| item["id"] == id.as_str())
                .unwrap_or(&Value::Null);
            if data["disabled"] == true || data["disabled"].is_string() {
                return None;
            }
            let model = Model { id, data };
            let name = if query.is_empty() {
                Cow::Borrowed("")
            } else {
                scopes
                    .iter()
                    .find(|entry| entry.id == provider(id))
                    .map(Scope::label)
                    .unwrap_or_default()
            };
            model.matches(scope, &query, &name).then_some(model)
        })
        .collect()
}

fn current(s: &State, id: &str) -> bool {
    if let Some(current) = props(s)["current"].as_array() {
        return current.iter().any(|value| value == id);
    }
    // Snapshot fixtures and older mounts can carry the current label but not a distinct selector.
    s.ui.model == id
        || (s.ui.model == search_label(id)
            && s.ui
                .models
                .iter()
                .filter(|model| search_label(model) == s.ui.model)
                .take(2)
                .count()
                == 1)
}

fn selected(s: &State, rows: &[Model<'_>]) -> Option<usize> {
    s.controls
        .model_highlight
        .as_deref()
        .and_then(|id| rows.iter().position(|model| model.id == id))
        .or_else(|| {
            props(s)["selected"]
                .as_str()
                .and_then(|id| rows.iter().position(|model| model.id == id))
        })
        .or_else(|| rows.iter().position(|model| current(s, model.id)))
        .or_else(|| (!rows.is_empty()).then_some(0))
}

fn allowed(s: &State, node: &str, item: &str) -> bool {
    s.controls.menu == Some(Menu::ModelList)
        && s.ui.model_picker.as_deref() == Some(node)
        && !s.read_only
        && !s.show_approval
        && !s.controls.filter.is_composing()
        && !s.draft.is_composing()
        && s.ui.models.iter().any(|id| id == item)
}

pub(super) fn highlight(s: &mut State, tx: &mut Tx, node: &str, id: &str) {
    if let Some(index) = models(s).iter().position(|model| model.id == id) {
        highlight_at(s, tx, node, id.to_owned(), index);
    }
}

fn highlight_at(s: &mut State, tx: &mut Tx, node: &str, id: String, index: usize) {
    if !allowed(s, node, &id) {
        return;
    }
    s.controls.model_plot = false;
    tx.focus("picker-filter", true);
    tx.scroll_into_view_in("picker-options", format!("picker-item-{index}"));
    if s.ui.model_props.is_some() && props(s)["selected"] != id.as_str() && controls::active(s) {
        s.intent = Some(Intent::Complete(node.to_owned(), id.clone()));
    }
    s.controls.model_highlight = Some(id);
}

fn activate(s: &mut State, tx: &mut Tx, node: &str, id: &str) {
    if !allowed(s, node, id) || !controls::active(s) {
        return;
    }
    s.intent = Some(Intent::Activate(node.to_owned(), id.to_owned()));
    s.controls.pending_picker = None;
    dismiss(s, tx);
    tx.focus("editor", false);
}

fn query_changed(s: &mut State, tx: &mut Tx) {
    if s.controls.filter.is_composing() {
        return;
    }
    s.controls.model_plot = false;
    tx.scroll_to_y("picker-options", 0.);
    let rows = models(s);
    if let Some(node) = s.ui.model_picker.clone()
        && let Some(i) = selected(s, &rows)
    {
        let id = rows[i].id.to_owned();
        highlight_at(s, tx, &node, id, i);
    }
}

fn set_scope(s: &mut State, tx: &mut Tx, scope: &str) {
    if s.controls.menu == Some(Menu::ModelList)
        && !s.controls.filter.is_composing()
        && scopes(s).iter().any(|entry| entry.id == scope)
    {
        s.controls.provider.clear();
        s.controls.provider.push_str(scope);
        query_changed(s, tx);
        tx.focus("picker-filter", true);
    }
}

pub(super) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if s.controls.filter.is_composing() {
        return false;
    }
    let focused = tx.focused();
    match event.key {
        Key::Escape => {
            if s.controls.model_plot {
                s.controls.model_plot = false;
                tx.focus("picker-filter", true);
            } else {
                open(s, tx, Menu::Model);
            }
            return true;
        }
        Key::Enter
            if matches!(focused, Some("backToEffort" | "model-plot"))
                || focused.is_some_and(|key| {
                    key.starts_with("provider-") || key.starts_with("frontier-point-")
                }) =>
        {
            return false;
        }
        Key::Down if event.mods.alt && frontier::available(s) && width(s) < TWO_PANES => {
            if !tx.key_repeat() {
                toggle_plot(s, tx);
            }
            return true;
        }
        Key::Tab if !event.mods.ctrl && !event.mods.cmd && !event.mods.alt && !event.mods.logo => {
            let scopes = scopes(s);
            if scopes.len() > 1 {
                let index = scopes
                    .iter()
                    .position(|scope| scope.id == s.controls.provider)
                    .unwrap_or(0);
                let index = (index
                    + if event.mods.shift {
                        scopes.len() - 1
                    } else {
                        1
                    })
                    % scopes.len();
                let id = scopes[index].id.to_owned();
                set_scope(s, tx, &id);
                tx.scroll_into_view_in("provider-rail", format!("provider-{index}"));
                return true;
            }
            return false;
        }
        _ => (),
    }
    let rows = models(s);
    let Some(index) = selected(s, &rows) else {
        return event.key == Key::Enter;
    };
    let last = rows.len() - 1;
    let next = match event.key {
        Key::Enter => index,
        Key::Down => (index + 1).min(last),
        Key::Up => index.saturating_sub(1),
        Key::PageDown => (index + 7).min(last),
        Key::PageUp => index.saturating_sub(7),
        Key::Home if focused != Some("picker-filter") => 0,
        Key::End if focused != Some("picker-filter") => last,
        _ => return false,
    };
    let id = rows[next].id.to_owned();
    if let Some(node) = s.ui.model_picker.clone() {
        if event.key == Key::Enter {
            if !tx.key_repeat() {
                activate(s, tx, &node, &id);
            }
        } else {
            highlight_at(s, tx, &node, id, next);
        }
    }
    true
}

fn buttons(s: &State) -> bool {
    controls::active(s) && !s.show_approval && !s.controls.filter.is_composing()
}

fn mark(data: &Value, size: f32, p: Palette) -> El {
    if let Some(text) = data["mark"]["text"]
        .as_str()
        .filter(|text| !text.is_empty())
    {
        return row()
            .size(size + 3., size + 3.)
            .radius(5.)
            .center()
            .fill(p.violet.alpha(0.12))
            .child(caption(text, 10., 600., p.violet));
    }
    let name = match data["icon"].as_str() {
        Some("cpu" | "model") => "box",
        Some("users") => "agents",
        _ => "box",
    };
    glyph(name, size, p.violet)
}

fn scope_button(s: &State, scope: &Scope<'_>, index: usize, width: f32) -> El {
    let p = palette(s.ui.dark);
    let label = scope.label();
    let id = scope.id.to_owned();
    let chosen = id == s.controls.provider;
    let visual = if id.is_empty() {
        glyph("layers", 17., p.secondary)
    } else {
        mark(scope.data, 17., p)
    };
    actionable(
        s,
        row()
            .key(format!("provider-{index}"))
            .size(width, 32.)
            .center()
            .radius(8.)
            .label(label.as_ref())
            .help(label.as_ref())
            .a11y_selected(chosen)
            .fill(if chosen {
                p.ink.alpha(0.08)
            } else {
                rune::Color::TRANSPARENT
            })
            .hover_fill(p.hover)
            .press_fill(p.picked)
            .child(visual),
        true,
    )
    .preserve_focus_on_press(true)
    .on_press(move |s: &mut State, tx: &mut Tx| {
        let next = if id == s.controls.provider { "" } else { &id };
        set_scope(s, tx, next);
    })
}

fn chip(data: &Value, p: Palette) -> Option<El> {
    let text = data["text"].as_str()?;
    let color = match data["tone"].as_str() {
        Some("warning") => rune::Color::srgb(0xbd8137),
        Some("success") => rune::Color::srgb(0x7e964b),
        Some("accent") => p.violet,
        _ => p.secondary,
    };
    let mut chip = row()
        .h(17.)
        .gap(4.)
        .center_y()
        .px(5.)
        .radius(5.)
        .fill(color.alpha(0.10));
    if data["dot"].is_string() {
        chip = chip.child(el().size(5., 5.).radius(3.).fill(color));
    }
    Some(chip.child(caption(text, 11., 400., color).truncate()))
}

fn model_row(
    s: &State,
    model: &Model<'_>,
    i: usize,
    selected: bool,
    wide: bool,
    scored: bool,
    timed: bool,
) -> El {
    let p = palette(s.ui.dark);
    let current = current(s, model.id);
    let label = model.label();
    let node = s.ui.model_picker.clone().unwrap_or_default();
    let hover_node = node.clone();
    let id = model.id.to_owned();
    let mut name = caption(
        label.as_ref(),
        13.5,
        if selected { 550. } else { 400. },
        p.ink,
    )
    .min_w(0.)
    .shrink()
    .truncate();
    let query = s.controls.filter.text.trim();
    if !query.is_empty()
        && !query.starts_with('@')
        && let Some(start) = label
            .as_bytes()
            .windows(query.len())
            .position(|word| word.eq_ignore_ascii_case(query.as_bytes()))
    {
        name = name.text_highlight(rune::TextHighlight::new(
            start..start + query.len(),
            p.violet.alpha(0.23),
        ));
    }
    let mut content = row()
        .grow(1.)
        .min_w(0.)
        .gap(6.)
        .center_y()
        .clip_x()
        .child(name);
    for entry in entries(&model.data["chips"])
        .chain(entries(&model.data["badges"]))
        .take(if wide { 3 } else { 1 })
    {
        if let Some(view) = chip(entry, p) {
            content = content.child(view);
        }
    }
    let mut help = model.id.to_owned();
    for field in [&model.data["title"], &model.data["detail"]] {
        let value = wire_text(field);
        if !value.is_empty() && value != model.id {
            help.push_str(" · ");
            help.push_str(&value);
        }
    }
    for field in entries(&model.data["chips"]).chain(entries(&model.data["badges"])) {
        if let Some(label) = field["title"].as_str().or_else(|| field["text"].as_str()) {
            help.push_str(" · ");
            help.push_str(label);
        }
    }
    let mut item = row()
        .key(format!("picker-item-{i}"))
        .w_full()
        .h(33.)
        .min_h(33.)
        .center_y()
        .gap(7.)
        .px(8.)
        .radius(9.)
        .a11y_selected(selected)
        .help(help)
        .fill(if selected || current {
            p.ink.alpha(if selected { 0.08 } else { 0.036 })
        } else {
            rune::Color::TRANSPARENT
        })
        .hover_fill(p.hover)
        .press_fill(p.picked)
        .child(mark(model.data, 16., p))
        .child(content);
    for (shown, field) in [(scored, "int"), (timed, "speed")] {
        if shown {
            let value = wire_text(&model.data["facts"][field]);
            item = item.child(
                row()
                    .w(40.)
                    .center()
                    .child(caption(value.as_ref(), 12., 400., p.secondary).truncate()),
            );
        }
    }
    let status = if current {
        glyph("check", 15., p.cyan).label("当前模型")
    } else {
        el().w(15.)
    };
    item = actionable(s, item.child(status), buttons(s))
        .preserve_focus_on_press(true)
        .on_hover_change(move |s: &mut State, inside, tx| {
            if inside && allowed(s, &hover_node, &id) {
                // A hover must not race a click by taking the host's one pending event.
                s.controls.model_highlight = Some(id.clone());
            } else {
                tx.live_only();
            }
        });
    bound_press(item, model.id, move |s, tx, id| {
        if models(s).get(i).is_some_and(|model| model.id == id) {
            activate(s, tx, &node, id);
        }
    })
}

fn toggle_plot(s: &mut State, tx: &mut Tx) {
    s.controls.model_plot = !s.controls.model_plot;
    tx.focus("picker-filter", true);
}

pub(super) fn width(s: &State) -> f32 {
    let available = (s.column_width() - 14.).max(250.).min(s.ui.width - 20.);
    if frontier::available(s) && available >= TWO_PANES {
        available
    } else {
        available.min(590.)
    }
}

pub(super) fn body(s: &State, width: f32) -> El {
    let p = palette(s.ui.dark);
    let chart = frontier::available(s);
    let beside = chart && width >= TWO_PANES;
    let plot = chart && !beside && s.controls.model_plot;
    let rows = models(s);
    let selected = selected(s, &rows);
    let selected_id = selected.map(|i| rows[i].id);
    let list_width = if beside {
        (width - 20.) * 0.54
    } else {
        width - 12.
    };
    let show_stats = list_width >= 365.;
    let scored = show_stats && rows.iter().any(|m| !m.data["facts"]["int"].is_null());
    let timed = show_stats && rows.iter().any(|m| !m.data["facts"]["speed"].is_null());
    let rail_w = if list_width < 500. { 39. } else { 47. };
    let scopes = scopes(s);
    let rail = scopes.len() > 1;
    let back = actionable(
        s,
        el().key("backToEffort")
            .size(28., 29.)
            .center()
            .radius(8.)
            .label("返回当前模型")
            .help("返回当前模型")
            .hover_fill(p.hover)
            .child(glyph("arrow-left", 15., p.secondary)),
        true,
    )
    .on_press(|s: &mut State, tx: &mut Tx| open(s, tx, Menu::Model));
    let mut header = row().w_full().h(43.).gap(6.).px(6.).center_y().child(back);
    if rail {
        header = header.child(scope_button(s, &scopes[0], 0, 30.));
    }
    header = header.child(glyph("search", 15., p.muted)).child(
        text_input(&s.controls.filter, crate::skin::font(13.5, 400.))
            .key("picker-filter")
            .single_line()
            .cursor(Cursor::Text)
            .label("搜索模型或角色")
            .placeholder("搜索模型，输入 @ 按角色筛选", p.muted)
            .color(p.ink)
            .caret_color(p.violet)
            .grow(1.)
            .min_w(0.)
            .on_edit(|s: &mut State| &mut s.controls.filter)
            .on_input_change(query_changed),
    );
    for (shown, label) in [(scored, "Int"), (timed, "t/s")] {
        if shown {
            header = header.child(
                row()
                    .w(40.)
                    .center()
                    .child(caption(label, 12., 400., p.muted)),
            );
        }
    }
    if chart && !beside {
        let label = if plot {
            "显示模型列表"
        } else {
            "显示模型对比图"
        };
        header = header.child(
            actionable(
                s,
                row()
                    .key("model-plot")
                    .size(28., 28.)
                    .center()
                    .radius(7.)
                    .label(label)
                    .help(format!("{label} · Alt+↓"))
                    .a11y_selected(plot)
                    .hover_fill(p.hover)
                    .child(glyph(
                        if plot { "layers" } else { "activity" },
                        16.,
                        p.secondary,
                    )),
                true,
            )
            .on_press(toggle_plot),
        );
    }
    let budget = (s.ui.height * 0.39).clamp(132., 310.);
    let mut pane = col()
        .w(list_width)
        .min_w(0.)
        .child(header)
        .child(el().w_full().h(1.).fill(p.line));
    if plot {
        pane = pane.child(frontier::view(s, list_width, budget, selected_id, |id| {
            rows.iter().any(|m| m.id == id)
        }));
    } else {
        let mut body = row().w_full().min_w(0.).max_h(budget);
        if rail {
            let mut providers = col()
                .key("provider-rail")
                .w(rail_w)
                .max_h(budget)
                .py(4.)
                .gap(2.)
                .px((rail_w - 32.) * 0.5)
                .scroll(rune::ScrollSpec::default());
            for (i, scope) in scopes.iter().enumerate().skip(1) {
                providers = providers.child(scope_button(s, scope, i, 32.));
            }
            body = body.child(providers).child(el().w(1.).fill(p.line));
        }
        let mut list = col()
            .key("picker-options")
            .grow(1.)
            .min_w(0.)
            .max_h(budget)
            .px(4.)
            .py(4.)
            .scroll(rune::ScrollSpec::default());
        if rows.is_empty() {
            let hint = if s.controls.pending_picker.is_some() && s.ui.model_picker.is_none() {
                "正在获取模型…"
            } else if s.ui.model_picker.is_none() {
                "当前无法切换模型"
            } else {
                "没有匹配的模型"
            };
            list = list.child(caption(hint, 13., 400., p.muted).py(7.).px(8.));
        } else {
            let scope = scopes
                .iter()
                .find(|scope| !scope.id.is_empty() && scope.id == s.controls.provider);
            let heading = if !s.controls.filter.text.trim().is_empty() {
                Cow::Borrowed("搜索结果")
            } else {
                scope.map(Scope::label).unwrap_or(Cow::Borrowed("全部模型"))
            };
            list = list.child(
                caption(format!("{heading}  {}", rows.len()), 13., 400., p.muted)
                    .px(8.)
                    .py(3.),
            );
            for (i, model) in rows.iter().enumerate() {
                list = list.child(model_row(
                    s,
                    model,
                    i,
                    selected == Some(i),
                    list_width >= 500.,
                    scored,
                    timed,
                ));
            }
        }
        pane = pane.child(body.child(list));
    }
    let level = &props(s)["level"];
    if selected_id.is_some_and(|id| level["detail"] == id)
        && let Some(meter) = effort::mounted_meter(s, level)
    {
        let reason = level["disabled"].as_str().unwrap_or(
            "此处显示当前档位；为避免取消时改动会话，请在输入框的 ^ 模型候选中调整本次指定的档位。",
        );
        pane = pane.child(el().w_full().h(1.).fill(p.line)).child(
            row()
                .w_full()
                .h(48.)
                .gap(8.)
                .center_y()
                .px(8.)
                .help(reason)
                .child(glyph("activity", 16., p.muted))
                .child(meter.grow(1.)),
        );
    }
    if beside {
        let frame = |panel: El| {
            panel
                .radius(19.)
                .border(1., p.ink.alpha(0.09))
                .fill(p.popover)
                .shadow(8., 24., rune::Color::BLACK.alpha(0.22))
                .clip_rounded(19.)
        };
        row()
            .gap(8.)
            .w_full()
            .child(frame(pane))
            .child(frame(frontier::view(
                s,
                width - list_width - 20.,
                budget + 43.,
                selected_id,
                |id| rows.iter().any(|m| m.id == id),
            )))
    } else {
        pane
    }
}
