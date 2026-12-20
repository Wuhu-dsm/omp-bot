use super::{Matches, candidates, change_scope, enabled, entries, scope_strip};
use crate::dock::{actionable, bound_press, caption};
use crate::skin::{glyph, palette};
use crate::{State, shell::Suggestion};
use rune::{Align, Color, El, Icon, ScrollSpec, Side, Span, col, el, row};
use serde_json::Value;
use std::borrow::Cow;
use std::rc::Rc;

#[derive(Clone, Copy)]
struct Style {
    sheet: Color,
    hair: Color,
    selected: Color,
    ink: Color,
    muted: Color,
    accent: Color,
    shadow: Color,
}

impl Style {
    fn new(s: &State) -> Self {
        let c = Color::srgb;
        let accent = palette(s.ui.dark).violet;
        if s.ui.dark {
            Self {
                sheet: c(0x1a1229),
                hair: c(0xdccff3).alpha(0.13),
                selected: c(0x3a324a),
                ink: c(0xf2eef7),
                muted: c(0xafa7bd),
                accent,
                shadow: Color::BLACK.alpha(0.24),
            }
        } else {
            Self {
                sheet: c(0xffffff),
                hair: c(0x1d1a2a).alpha(0.095),
                selected: c(0xf1f1f3),
                ink: c(0x29292d),
                muted: c(0x87868c),
                accent,
                shadow: c(0x2d2030).alpha(0.075),
            }
        }
    }

    fn card(self, item: El, radius: f32) -> El {
        item.radius(radius)
            .fill(self.sheet)
            .border(1., self.hair)
            .shadow(4., 22., self.shadow)
    }
}

fn single_line(value: Cow<'_, str>) -> Cow<'_, str> {
    if value.chars().any(char::is_control) {
        Cow::Owned(
            value
                .chars()
                .filter_map(|c| {
                    if c.is_whitespace() && c.is_control() {
                        Some(' ')
                    } else {
                        (!c.is_control()).then_some(c)
                    }
                })
                .collect(),
        )
    } else {
        value
    }
}

fn plain(value: &Value) -> Cow<'_, str> {
    single_line(if let Some(text) = value.as_str() {
        Cow::Borrowed(text)
    } else if let Some(spans) = value.as_array() {
        Cow::Owned(spans.iter().filter_map(|span| span["t"].as_str()).collect())
    } else if let Some(n) = value.as_number() {
        Cow::Owned(n.to_string())
    } else {
        Cow::Borrowed("")
    })
}

// R2 keeps every category visible. A category absent from the mounted scope bar
// is disabled; names and fallback icons here never become OMP input.
const SCOPE_ICONS: [(&str, &str, &str); 7] = [
    ("files", "文件", "file"),
    ("models", "模型", "cpu"),
    ("chat", "会话与代理", "message"),
    ("git", "Git", "git-branch"),
    ("integrations", "集成", "link"),
    ("ssh", "SSH", "host"),
    ("secrets", "密钥", "lock"),
];

fn scope_label(scope: &Value) -> Cow<'_, str> {
    SCOPE_ICONS
        .iter()
        .find(|(id, _, _)| scope["id"] == *id)
        .map_or_else(
            || plain(&scope["label"]),
            |(_, label, _)| Cow::Borrowed(*label),
        )
}

fn icon(name: &str, size: f32, color: Color, fallback: &str) -> El {
    macro_rules! shape {
        ($id:literal, $path:literal) => {{
            static ICON: Icon = Icon {
                name: $id,
                view: 24.,
                body: concat!(r#"<path fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" d=""#, $path, r#""/>"#),
            };
            return rune::icon(&ICON, size).color(color);
        }};
    }
    let glyph_name = match name {
        "keyboard" => shape!(
            "completion-keyboard",
            "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 13h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 16h8"
        ),
        "message" | "messages" | "chat" => shape!(
            "completion-message",
            "M20 4H4a2 2 0 0 0-2 2v11l4-3h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"
        ),
        "link" | "link-2" => shape!(
            "completion-link",
            "M10 13a4 4 0 0 0 6 .5l4-4a4 4 0 1 0-5.7-5.7L12 6m0 12-2.3 2.3A4 4 0 1 1 4 14.6l4-4a4 4 0 0 1 6 .5"
        ),
        "power" => shape!("completion-power", "M12 2v10m-5.5-7a9 9 0 1 0 11 0"),
        "restart" | "loop" => shape!("completion-restart", "M4 11a8 8 0 1 1 1.9 6M4 5v6h6"),
        "tag" => shape!("completion-tag", "M3 4h8l10 9-8 8L3 12zm4 3v.1"),
        "host" | "server" => shape!(
            "completion-host",
            "M3 4h18v7H3zm0 9h18v7H3zm4-6h.1M7 16h.1m4-9h6m-6 9h6"
        ),
        "file" | "file-text" | "diff" | "export" | "news" => "file-text",
        "folder" | "folder-open" => "folder",
        "sliders" => "sliders",
        "settings" | "gear" => "settings",
        "terminal" | "square-terminal" | "shell" | "action" => "square-terminal",
        "plus" | "circle-plus" => "plus",
        "cpu" | "model" | "brain" => "memory",
        "git" | "git-branch" | "branch" | "commit" | "git-pull-request" => "branch",
        "lock" | "key" | "lock-keyhole" => "lock-keyhole",
        "layers" | "stack" | "compress" => "layers",
        "users" | "user" | "agent" | "agents" | "advisor" => "agents",
        "extension" | "mcp" | "plug" | "package" => "box",
        "monitor" => "monitor",
        "search" | "filter" | "precise" => "search",
        "clock" | "history" | "pause" => "clock",
        "copy" | "clipboard" => "copy",
        "close" | "exit" | "log-out" | "signOut" | "x" => "close",
        "trash" | "trash-2" | "eraser" => "trash",
        "alert" | "warning" => "warning",
        "arrow-left" => "arrow-left",
        "arrow-right" | "chevron-right" | "share" | "handoff" => "chevron-right",
        "check" | "check-circle" | "todo" => "check",
        "shield" => "shield-check",
        "prompt" | "plan" | "session" => "overview",
        "jobs" | "stats" | "gauge" | "wave" | "broadcast" => "activity",
        "skill" => "pencil",
        _ if name.starts_with("provider:") => "memory",
        _ => fallback,
    };
    glyph(glyph_name, size, color)
}

fn model_icon(item: &Value, size: f32, color: Color) -> El {
    let name = item["mark"]["icon"]
        .as_str()
        .or_else(|| item["icon"].as_str())
        .unwrap_or_default();
    let model = item["id"]
        .as_str()
        .is_some_and(|id| id.starts_with("model:"));
    icon(
        name,
        size,
        color,
        if model { "memory" } else { "file-text" },
    )
}

fn line(value: impl Into<String>, size: f32, weight: f32, color: Color) -> El {
    caption(value, size, weight, color)
        .min_w(0.)
        .truncate()
        .shrink()
}

fn marked(value: Cow<'_, str>, query: &str, hits: &Value, p: Style) -> El {
    let mut spans: Vec<_> = hits
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|hit| {
            let from = rune_conversation::replay::offset(&value, hit[0].as_u64()?).ok()?;
            let to = rune_conversation::replay::offset(&value, hit[1].as_u64()?).ok()?;
            (from < to).then(|| Span::new(from, to).bg(p.accent.alpha(0.16), 0.))
        })
        .collect();
    if spans.is_empty()
        && !query.is_empty()
        && value
            .get(..query.len())
            .is_some_and(|first| first.eq_ignore_ascii_case(query))
    {
        spans.push(Span::new(0, query.len()).bg(p.accent.alpha(0.16), 0.));
    }
    let text = line(value.into_owned(), 13., 450., p.ink);
    if spans.is_empty() {
        text
    } else {
        text.spans(spans)
    }
}

fn fact(item: &Value) -> Cow<'_, str> {
    let right = plain(&item["facts"]["right"]);
    if right.is_empty() {
        plain(&item["facts"]["meta"])
    } else {
        right
    }
}

fn scope_header(
    s: &State,
    p: Style,
    node: &Rc<str>,
    props: &Value,
    selected: Option<&Value>,
    width: f32,
) -> El {
    let scopes = entries(props, "scopes");
    let active = props["scope"].as_str();
    let wide = width > 610.;
    let gap = if wide { 7. } else { 4. };
    let height: f32 = if wide { 40. } else { 34. };
    let buttons = SCOPE_ICONS.len() as f32;
    let button_width = height.min(((width - gap * (buttons - 1.)) / buttons).max(0.));
    let mut bar = row().w_full().h(height).center_y().gap(gap);
    if width > 415. {
        let current = scopes.iter().find(|scope| scope["id"].as_str() == active);
        let status = selected
            .map(fact)
            .filter(|v| !v.is_empty())
            .or_else(|| current.map(scope_label));
        let (head, icon) = if let Some(item) = selected {
            (plain(&item["label"]), model_icon(item, 17., p.muted))
        } else if let Some(scope) = current {
            (
                scope_label(scope),
                icon(
                    scope["icon"].as_str().unwrap_or_default(),
                    17.,
                    p.muted,
                    "file-text",
                ),
            )
        } else {
            (Cow::Borrowed("引用"), glyph("paperclip", 17., p.muted))
        };
        let mut preview = row()
            .key("mention-preview")
            .h(height)
            .min_w(0.)
            .grow(1.)
            .center_y()
            .gap(8.)
            .px(if wide { 14. } else { 10. })
            .child(icon)
            .child(line(head.into_owned(), 13., 450., p.ink).grow(1.));
        if wide && let Some(status) = status {
            preview = preview.child(line(status.into_owned(), 12., 400., p.muted).max_w_frac(0.36));
        }
        bar = bar.child(p.card(preview, height * 0.5));
    } else {
        bar = bar.justify_between();
    }
    for (id, name, fallback) in SCOPE_ICONS {
        let scope = scopes.iter().find(|scope| scope["id"] == id);
        let selected = active == Some(id);
        let live = scope.is_some_and(enabled);
        let name_of_icon = scope
            .and_then(|scope| scope["icon"].as_str())
            .unwrap_or(fallback);
        let color = if !live {
            p.muted.alpha(0.48)
        } else if selected {
            p.sheet
        } else {
            p.ink
        };
        let mut button = row()
            .key(format!("mention-scope-{id}"))
            .w(button_width)
            .h(height)
            .center()
            .label(name)
            .help(if live {
                name.to_owned()
            } else {
                format!("{name}不可用")
            })
            .child(icon(name_of_icon, 18., color, "file-text"));
        button = p.card(button, height * 0.5);
        button = if selected {
            button.fill(p.ink).press_fill(p.ink.alpha(0.8))
        } else if live {
            button.hover_fill(p.selected).press_fill(p.hair)
        } else {
            button
        };
        let button = actionable(s, button, live)
            .focusable(false)
            .preserve_focus_on_press(true);
        if let Some(scope) = scope.filter(|_| live).and_then(|row| row["id"].as_str()) {
            let node = Rc::clone(node);
            let target = format!("{node}/{scope}");
            let scope = scope.to_owned();
            bar = bar.child(bound_press(button, &target, move |s, _, _| {
                change_scope(s, &node, &scope)
            }));
        } else {
            bar = bar.child(button);
        }
    }
    bar
}

fn notice(text: impl Into<String>, p: Style) -> El {
    p.card(
        row()
            .key("completion-notice")
            .role("status")
            .w_full()
            .h(43.)
            .center_y()
            .px(15.)
            .child(line(text, 13., 400., p.muted)),
        18.,
    )
}

fn list_row(s: &State, item: &Suggestion, selected: bool, p: Style) -> El {
    let name = item.label.trim_start_matches('/');
    let color = if item.disabled { p.muted } else { p.ink };
    let fallback = match item.command.as_deref() {
        Some("new") => "plus",
        Some("hotkeys") => "sliders",
        Some("exit" | "quit" | "q") => "close",
        _ => "square-terminal",
    };
    let mut content = row()
        .child(icon(&item.icon, 14., color, fallback))
        .child(
            line(name, 13., 500., color).max_w_frac(if s.column_width() < 415. {
                0.62
            } else {
                0.53
            }),
        )
        .child(line(&item.detail, 13., 400., p.muted).grow(1.));
    if (selected || s.draft.text.trim() != "/")
        && let Some(command) = &item.command
    {
        content = content.child(line(format!("/{command}"), 12., 400., p.muted).max_w_frac(0.30));
    }
    if !item.status.is_empty() {
        let status = match item.status.as_str() {
            "off" => "已关闭",
            "on" => "已开启",
            "plan mode inactive" => "未开启计划模式",
            other => other,
        };
        content = content.child(line(status, 12., 400., p.muted).max_w_frac(0.24));
    }
    content
}

fn mention_row(props: &Value, item: &Value, p: Style, width: f32) -> El {
    let label = plain(&item["label"]);
    let query = props["query"].as_str().unwrap_or_default();
    let hits = if let Some(id) = item["id"].as_str() {
        props["hits"].get(id).unwrap_or(&item["hits"])
    } else {
        &item["hits"]
    };
    let detail = plain(&item["detail"]);
    let mut content = row()
        .child(model_icon(item, 16., p.muted))
        .child(marked(label, query, hits, p).max_w_frac(0.57))
        .child(line(detail.into_owned(), 13., 400., p.muted).grow(1.));
    if width > 415. {
        let status = fact(item);
        if !status.is_empty() {
            content = content.child(line(status.into_owned(), 12., 400., p.muted).max_w_frac(0.24));
        }
    }
    content
}

fn bind_row(
    s: &State,
    item: El,
    list: &Matches<'_>,
    node: Option<&Rc<str>>,
    i: usize,
    p: Style,
) -> El {
    let live = list.enabled(i);
    let item = actionable(s, item.press_fill(p.hair), live)
        .focusable(false)
        .preserve_focus_on_press(true);
    let Some(id) = list.id(i).filter(|_| live) else {
        return item;
    };
    let item = if matches!(list, Matches::List(..)) {
        // 仅实际的指针移动更新高亮。滚动或弹窗在静止指针下出现时保留键盘选择。
        item.on_pointer_move_local(move |s: &mut State, _, tx| {
            if s.controls.highlighted != i {
                s.controls.highlighted = i;
            } else {
                tx.live_only();
            }
        })
    } else {
        item
    };
    #[cfg(feature = "native")]
    if s.live.client
        && let Some(node) = node
    {
        let id = Rc::<str>::from(id);
        let mut item = item;
        if matches!(list, Matches::Mention(..)) {
            let moving = id.clone();
            let leaving = id.clone();
            item = item
                .on_pointer_move_local(move |s: &mut State, _, tx| {
                    let hover = &mut s.controls.completion_pointer.hovered;
                    if hover.as_deref() != Some(moving.as_ref()) {
                        *hover = Some(moving.clone());
                    } else {
                        tx.live_only();
                    }
                })
                .on_hover_change(move |s: &mut State, inside, tx| {
                    let hover = &mut s.controls.completion_pointer.hovered;
                    if !inside && hover.as_deref() == Some(leaving.as_ref()) {
                        *hover = None;
                    } else {
                        tx.live_only();
                    }
                });
        }
        return super::mount_press(item, node.clone(), id, i, list.can_run(s, i));
    }
    let _ = node;
    bound_press(item, id, move |s, tx, id| {
        super::accept(s, tx, i, Some(id), false)
    })
}

fn slash_rows(height: f32) -> f32 {
    ((height * 0.51 - 10.) / 28.).floor().clamp(1., 13.)
}

pub(in crate::dock) fn popup(s: &State) -> Option<El> {
    let list = candidates(s)?;
    let p = Style::new(s);
    let width = s.column_width();
    let selected = list.selected(s);
    let node = list.node().map(Rc::<str>::from);
    let mention = matches!(list, Matches::Mention(..));
    let file = matches!(list, Matches::Files(..));
    let mut popup = col()
        .key("completions")
        .w(width)
        .gap(7.)
        .anchored("composer", Side::Top, Align::Start, 7.)
        .anchored_margin(8.)
        .raise();
    if let Matches::Mention(_, props) = &list {
        let items = entries(props, "items");
        #[cfg(feature = "native")]
        let hovered = s
            .controls
            .completion_pointer
            .hovered
            .as_deref()
            .and_then(|id| items.iter().position(|item| item["id"] == id));
        #[cfg(not(feature = "native"))]
        let hovered = None;
        if scope_strip(s) && !entries(props, "scopes").is_empty() {
            popup = popup.child(scope_header(
                s,
                p,
                node.as_ref()?,
                props,
                hovered.or(selected).and_then(|i| items.get(i)),
                width,
            ));
        }
        if props["state"] == "error" {
            if !entries(props, "actions")
                .iter()
                .any(|action| action["id"] == "retry-completion" && enabled(action))
            {
                return Some(popup.child(notice("未能加载候选项", p)));
            }
            let target = node.as_ref()?.to_string();
            let retry = actionable(
                s,
                row()
                    .key("completion-retry")
                    .label("重试")
                    .h(29.)
                    .px(10.)
                    .radius(10.)
                    .center()
                    .hover_fill(p.selected)
                    .press_fill(p.hair)
                    .child(line("重试", 13., 500., p.accent)),
                true,
            )
            .focusable(false)
            .preserve_focus_on_press(true);
            let retry = bound_press(retry, &target, |s, tx, id| {
                if let Some(Matches::Mention(current, props)) = candidates(s)
                    && current == id
                    && props["state"] == "error"
                {
                    s.intent = Some(crate::Intent::Action("retry-completion", id.to_owned()));
                    tx.focus("editor", false);
                }
            });
            return Some(popup.child(notice("未能加载候选项", p).justify_between().child(retry)));
        }
        if let Some(message) = match props["state"].as_str() {
            Some("loading") => Some(Cow::Borrowed("正在查找候选项…")),
            _ if items.is_empty() => Some(Cow::Borrowed("没有匹配的结果")),
            _ => None,
        } {
            return Some(popup.child(notice(message, p)));
        }
        let level = &props["level"];
        if let Some(current) = level["value"].as_str() {
            let steps: Vec<_> = entries(level, "steps")
                .iter()
                .filter_map(|step| step["id"].as_str())
                .collect();
            #[cfg(feature = "native")]
            let meter = super::effort_slider(s, node.as_ref()?, props, &steps, current);
            #[cfg(not(feature = "native"))]
            let meter = None;
            if let Some(meter) =
                meter.or_else(|| crate::dock::picker::effort_meter(s, &steps, current))
            {
                popup = popup.child(
                    p.card(
                        row()
                            .key("mention-effort")
                            .w_full()
                            .gap(9.)
                            .center_y()
                            .px(12.)
                            .py(7.)
                            .child(line("思考档位", 13., 500., p.ink))
                            .child(meter.w_frac(0.52).shrink())
                            .child(el().grow(1.))
                            .child(line("Shift+←/→", 12., 400., p.muted)),
                        18.,
                    ),
                );
            }
        }
    } else if list.len() == 0 {
        return Some(popup.child(notice(
            if file {
                "没有匹配的项目文件"
            } else {
                "没有匹配的结果"
            },
            p,
        )));
    }
    let height = if mention || file {
        (s.ui.height * 0.43).min(280.)
    } else {
        28. * slash_rows(s.ui.height) + 10.
    };
    let mut results = col()
        .key("completion-list")
        .w_full()
        .max_h(height)
        .scroll(ScrollSpec::default())
        .px(if mention { 7. } else { 0. })
        .py(if mention { 7. } else { 4. });
    let mut order = match &list {
        Matches::Mention(_, props) => entries(props, "order").iter().peekable(),
        _ => [].iter().peekable(),
    };
    for i in 0..list.len() {
        let is_selected = selected == Some(i);
        if let Matches::Mention(_, _) = &list {
            while let Some(group) = order.next_if(|entry| entry.is_object()) {
                let name = plain(&group["label"]);
                results = results.child(line(name.into_owned(), 13., 550., p.muted).px(9.).h(24.));
            }
            order.next();
        }
        let content = match &list {
            Matches::List(_, rows) => list_row(s, &rows[i], is_selected, p),
            Matches::Mention(_, props) => mention_row(props, &entries(props, "items")[i], p, width),
            Matches::Files(_, paths) => row().child(glyph("file-text", 16., p.muted)).child(line(
                paths[i].as_str(),
                13.,
                400.,
                p.ink,
            )),
        };
        let narrow = width <= 610.;
        let mut item = content
            .key(format!("completion-{i}"))
            .w_full()
            .h(if mention || file { 34. } else { 28. })
            .center_y()
            .px(if narrow { 7. } else { 11. })
            .gap(if mention && !narrow { 10. } else { 8. });
        if mention {
            item = item.radius(11.);
        }
        if is_selected {
            item = item.fill(p.selected);
        } else if (mention || file) && list.enabled(i) {
            item = item.hover_fill(p.hair);
        }
        results = results.child(bind_row(s, item, &list, node.as_ref(), i, p));
    }
    Some(popup.child(p.card(results, 18.).clip_rounded(18.)))
}

#[cfg(test)]
mod tests {
    use super::slash_rows;

    #[test]
    fn signed_sizes_fit_whole_slash_rows() {
        assert_eq!(slash_rows(880.), 13.);
        assert_eq!(slash_rows(620.), 10.);
    }
}
