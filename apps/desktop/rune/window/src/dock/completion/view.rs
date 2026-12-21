use super::{Matches, candidates, change_scope, enabled, entries, scope_strip};
use crate::dock::{actionable, bound_press, caption};
use crate::skin::{Frost, Glass, glass, glyph, palette};
use crate::{State, shell::Suggestion};
use rune::{
    Align, BackdropBlur, Color, El, Icon, OverscrollBehavior, ScrollSpec, Side, Span, col, el, row,
};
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
            }
        } else {
            Self {
                sheet: c(0xffffff),
                hair: c(0x1d1a2a).alpha(0.095),
                selected: c(0xf1f1f3),
                ink: c(0x29292d),
                muted: c(0x87868c),
                accent,
            }
        }
    }

    fn command(self, dark: bool) -> Self {
        let c = Color::srgb;
        if dark {
            Self {
                sheet: c(0x1e2028),
                hair: palette(dark).border,
                selected: c(0xe7edf8).alpha(0.14),
                ink: c(0xe8ecf4),
                muted: c(0xa7acb7),
                ..self
            }
        } else {
            Self {
                sheet: c(0xf0f2f6),
                hair: Color::BLACK.alpha(0.15),
                selected: Color::BLACK.alpha(0.08),
                ink: c(0x393939),
                muted: c(0x616161),
                ..self
            }
        }
    }

    fn card(self, item: El, radius: f32, dark: bool) -> El {
        let item = item
            .radius(radius)
            .fill(self.sheet.alpha(if dark { 0.97 } else { 0.978 }))
            .border(1., self.hair)
            .backdrop_blur(BackdropBlur::new(22.));
        if dark {
            item.shadow(4., 22., Color::BLACK.alpha(0.24))
                .shadow(1., 4., Color::BLACK.alpha(0.10))
        } else {
            item.shadow(3., 9., Color::srgb(0x291f20).alpha(0.05))
                .shadow(12., 35., Color::srgb(0x2d2030).alpha(0.045))
        }
    }

    fn command_card(self, item: El, frost: Frost, width: f32) -> El {
        glass(item, frost, width, 17., Glass::Popover)
            .fill(self.sheet.alpha(if frost.dark { 0.72 } else { 0.74 }))
            .border(1., self.hair)
            .backdrop_blur(frost.blur(18.))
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
        "code" | "file-code" => shape!("completion-code", "m8 5-6 7 6 7m8-14 6 7-6 7"),
        "cpu" => shape!(
            "completion-cpu",
            "M6 6h12v12H6zM10 10h4v4h-4zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"
        ),
        "spark" | "swap" | "eraser" | "pin" | "overview" => name,
        "bulb" | "lightbulb" | "skill" => "bulb",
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
        "folder-plus" => "folder-plus",
        "sliders" => "sliders",
        "settings" | "gear" => "settings",
        "terminal" | "square-terminal" | "shell" | "action" => "square-terminal",
        "plus" | "circle-plus" => "plus",
        "model" | "brain" => "memory",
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
        "trash" | "trash-2" => "trash",
        "alert" | "warning" => "warning",
        "arrow-left" => "arrow-left",
        "arrow-right" | "chevron-right" | "share" | "handoff" => "chevron-right",
        "check" | "check-circle" | "todo" => "check",
        "shield" => "shield-check",
        "prompt" | "plan" | "session" => "overview",
        "jobs" | "stats" | "gauge" | "wave" | "broadcast" => "activity",
        "mic" | "microphone" => "mic",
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

fn marked(value: Cow<'_, str>, query: &str, hits: &Value, p: Style, size: f32) -> El {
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
    let text = line(value.into_owned(), size, 400., p.ink);
    if spans.is_empty() {
        text
    } else {
        text.spans(spans)
    }
}

fn file_item(item: &Value) -> bool {
    item["id"].as_str().is_some_and(|id| id.starts_with("file:"))
}

fn file_group(item: &Value) -> &'static str {
    match item["facts"]["right"].as_str() {
        Some("recent") => "最近打开",
        Some("dirty") => "已修改",
        _ => "项目目录",
    }
}

fn fact(item: &Value) -> Cow<'_, str> {
    let right = plain(&item["facts"]["right"]);
    if file_item(item) {
        match right.as_ref() {
            "dir" => return Cow::Borrowed("目录"),
            "dirty" | "recent" => return Cow::Borrowed(file_group(item)),
            _ => {}
        }
    }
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
    files_only: bool,
) -> El {
    let scopes = entries(props, "scopes");
    let active = props["scope"].as_str();
    let wide = width > 610.;
    let gap = if wide { 7. } else { 4. };
    let height: f32 = if wide { 40. } else { 34. };
    let buttons = SCOPE_ICONS.len() as f32;
    let show_preview = width > 415.;
    let inset = if show_preview { 0. } else { 2. };
    let button_width = height.min(((width - inset * 2. - gap * (buttons - 1.)) / buttons).max(0.));
    let mut bar = row().w_full().h(height).center_y().gap(gap).px(inset);
    let dark = s.ui.dark;
    if show_preview {
        let current = scopes.iter().find(|scope| scope["id"].as_str() == active);
        let status = selected
            .map(fact)
            .filter(|v| !v.is_empty())
            .or_else(|| current.map(scope_label));
        let (head, icon) = if let Some(item) = selected {
            (plain(&item["label"]), model_icon(item, 18., p.ink))
        } else if let Some(scope) = current {
            (
                scope_label(scope),
                icon(
                    scope["icon"].as_str().unwrap_or_default(),
                    18.,
                    p.ink,
                    "file-text",
                ),
            )
        } else {
            (Cow::Borrowed("引用"), glyph("paperclip", 18., p.ink))
        };
        let mut preview = row()
            .key("mention-preview")
            .h(height)
            .min_w(0.)
            .grow(1.)
            .center_y()
            .gap(9.)
            .px(if wide { 15. } else { 10. })
            .child(icon)
            .child(line(head.into_owned(), if wide { 15. } else { 13. }, 400., p.ink).grow(1.));
        if wide && let Some(status) = status {
            preview = preview.child(line(status.into_owned(), 12., 400., p.muted).max_w_frac(0.36));
        }
        bar = bar.child(p.card(preview, height * 0.5, dark));
    } else {
        bar = bar.justify_between();
    }
    for (id, name, fallback) in SCOPE_ICONS {
        let scope = scopes.iter().find(|scope| scope["id"] == id);
        let live = scope.is_some_and(enabled);
        let previewing = active.is_none() && files_only && id == "files" && live;
        let selected = active == Some(id) || previewing;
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
            .help(if previewing {
                "正在显示文件，按 Tab 锁定分类".to_owned()
            } else if live {
                name.to_owned()
            } else {
                format!("{name}不可用")
            })
            .child(icon(name_of_icon, 18., color, "file-text"));
        button = p.card(button, height * 0.5, dark).a11y_selected(active == Some(id));
        button = if selected {
            button.fill(p.ink).press_fill(p.ink).press_scale(0.96)
        } else if live {
            button
                .hover_fill(p.selected)
                .press_fill(p.hair)
                .press_scale(0.96)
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

const COMMAND_ROW: f32 = 32.;
const COMMAND_INSET: f32 = 6.;

fn command_details(row: El, detail: &str, status: &str, p: Style, width: f32) -> El {
    let row = if width <= 300. && !status.is_empty() {
        row.child(el().grow(1.))
    } else {
        row.child(line(detail, 13., 400., p.muted).grow(1.))
    };
    if status.is_empty() {
        row
    } else {
        let max = if width <= 300. {
            0.36
        } else if width <= 475. {
            0.26
        } else {
            0.38
        };
        row.child(line(status, 12., 400., p.muted).max_w_frac(max))
    }
}

fn command_name_width(width: f32) -> f32 {
    if width <= 475. { 0.51 } else { 0.60 }
}

fn list_row(item: &Suggestion, selected: bool, p: Style, width: f32) -> El {
    let name = item.command.as_deref().unwrap_or(&item.label);
    let icon_name = match item.command.as_deref() {
        Some("advisor" | "modelpreset") => "spark",
        Some("live") => "mic",
        Some("clear") => "eraser",
        Some("switch") => "swap",
        Some("goal") => "pin",
        Some("plan-review") => "overview",
        Some("wt" | "worktree") => "folder-plus",
        Some("git") => "git-branch",
        _ => &item.icon,
    };
    let fallback = match item.command.as_deref() {
        Some("new") => "plus",
        Some("hotkeys") => "sliders",
        Some("exit" | "quit" | "q") => "close",
        _ => "square-terminal",
    };
    let fg = if selected { p.ink } else { p.muted };
    let status = match item.status.as_str() {
        "off" => "已关闭",
        "on" => "已开启",
        "plan mode inactive" => "非计划模式",
        other => other,
    };
    let name = single_line(Cow::Borrowed(name.trim_start_matches('/')));
    let detail = single_line(Cow::Borrowed(&item.detail));
    let status = single_line(Cow::Borrowed(status));
    command_details(
        row()
            .child(icon(icon_name, 15., fg, fallback))
            .child(line(name.into_owned(), 13., 400., p.ink).max_w_frac(command_name_width(width))),
        &detail,
        &status,
        p,
        width,
    )
}

fn mention_row(
    props: &Value,
    item: &Value,
    p: Style,
    width: f32,
    slash: bool,
    selected: bool,
) -> El {
    let label = plain(&item["label"]);
    let query = props["query"].as_str().unwrap_or_default();
    let hits = if let Some(id) = item["id"].as_str() {
        props["hits"].get(id).unwrap_or(&item["hits"])
    } else {
        &item["hits"]
    };
    let detail = plain(&item["detail"]);
    let size = if !slash && width > 610. { 15. } else { 13. };
    let icon_color = if slash && !selected { p.muted } else { p.ink };
    let content = row()
        .child(model_icon(item, if slash { 15. } else { 16. }, icon_color))
        .child(marked(label, query, hits, p, size).max_w_frac(if slash {
            command_name_width(width)
        } else if width <= 415. {
            0.62
        } else {
            0.53
        }));
    if slash {
        return command_details(content, &detail, &fact(item), p, width);
    }
    let mut content =
        content.child(line(detail.into_owned(), size.min(14.), 400., p.muted).grow(1.));
    if width > 610. {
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
    selected: bool,
) -> El {
    let live = list.enabled(i);
    let item = actionable(s, item, live)
        .role("option")
        .a11y_selected(selected)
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
    if s.live.is_client()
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

pub(in crate::dock) fn popup(s: &State) -> Option<El> {
    let list = candidates(s)?;
    let dark = s.ui.dark;
    let slash = s.draft.text.trim_start().starts_with('/');
    let mention = !slash && matches!(list, Matches::Mention(..));
    let file = matches!(list, Matches::Files(..));
    let mut p = Style::new(s);
    let mut width = s.column_width();
    if slash {
        p = p.command(dark);
        width = width.min(680.);
    }
    let inner_width = if slash { width - 2. } else { width };
    let selected = list.selected(s);
    let node = list.node().map(Rc::<str>::from);
    let radius = if slash { 17. } else { 18. };
    let panel = |item| {
        if slash {
            p.command_card(item, s.ui.frost(), width)
        } else {
            p.card(item, radius, dark)
        }
    };
    let notice = |text: &str| {
        row()
            .key("completion-notice")
            .role("status")
            .w_full()
            .h(if slash {
                COMMAND_ROW + 2. * COMMAND_INSET
            } else {
                43.
            })
            .center_y()
            .px(if slash { COMMAND_INSET + 12. } else { 16. })
            .child(line(text, if slash { 13. } else { 14. }, 400., p.ink))
    };
    let message_panel = |item| {
        if slash {
            panel(item)
        } else {
            p.card(item, 20., dark)
        }
    };
    let mut popup = col()
        .key("completions")
        .w(width)
        .min_h(0.)
        .gap(7.)
        .anchored_fit(
            "composer",
            Side::Top,
            Align::Center,
            if slash { 4. } else { 7. },
        )
        .anchored_flip(false)
        .anchored_margin(8.)
        .raise();
    if slash {
        popup = popup.anchored_in("conversation");
    }
    let mut file_sections = None;
    if let Matches::Mention(_, props) = &list {
        let items = entries(props, "items");
        // 只给未分组的文件列表加标题，不改宿主索引，也不把缺少的历史补成一个组。
        if mention && props["query"] == "" && !items.is_empty()
            && items.iter().all(file_item)
            && !entries(props, "order").iter().any(Value::is_object)
        {
            file_sections = Some(items);
        }
        #[cfg(feature = "native")]
        let hovered = s
            .controls
            .completion_pointer
            .hovered
            .as_deref()
            .and_then(|id| items.iter().position(|item| item["id"] == id));
        #[cfg(not(feature = "native"))]
        let hovered = None;
        if mention
            && props["state"] != "error"
            && (!items.is_empty() || props["query"] == "")
            && !entries(props, "scopes").is_empty()
            && scope_strip(s)
        {
            popup = popup.child(scope_header(
                s,
                p,
                node.as_ref()?,
                props,
                hovered.or(selected).and_then(|i| items.get(i)),
                width,
                file_sections.is_some(),
            ));
        }
        if props["state"] == "error" {
            if !entries(props, "actions")
                .iter()
                .any(|action| action["id"] == "retry-completion" && enabled(action))
            {
                return Some(popup.child(message_panel(notice("未能加载候选项"))));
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
                    .press_scale(0.96)
                    .child(line("重试", 13., 500., p.ink)),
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
            return Some(popup.child(message_panel(
                notice("未能加载候选项").justify_between().child(retry),
            )));
        }
        if let Some(message) = match props["state"].as_str() {
            Some("loading") => Some("正在查找候选项…"),
            _ if items.is_empty() => Some("没有匹配的结果"),
            _ => None,
        } {
            return Some(popup.child(message_panel(notice(message))));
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
                        dark,
                    ),
                );
            }
        }
    } else if list.len() == 0 {
        return Some(popup.child(message_panel(notice(if file {
            "没有匹配的项目文件"
        } else {
            "没有匹配的结果"
        }))));
    }
    let mut results = col()
        .key("completion-list")
        .role("listbox")
        .label(if slash {
            "指令与技能"
        } else {
            "补全候选"
        })
        .w_full()
        .min_h(0.)
        .shrink()
        .scroll(ScrollSpec::default())
        .overscroll_behavior(OverscrollBehavior::Contain);
    results = if slash {
        results
            .max_h(10. * COMMAND_ROW + 2. * COMMAND_INSET)
            .scroll_margin(COMMAND_INSET)
            .pl(COMMAND_INSET)
            .pr(COMMAND_INSET + 1.)
            .py(COMMAND_INSET)
    } else {
        results
            .max_h((s.ui.height * 0.43).min(280.) - 2.)
            .px(if mention { 7. } else { 0. })
            .py(if mention { 7. } else { 4. })
    };
    let (left, right, gap) = match (slash, inner_width) {
        (true, w) if w <= 475. => (8., 8., 7.),
        (true, _) => (12., 10., 10.),
        (false, w) if w <= 610. => (7., 7., 7.),
        (false, _) => (11., 11., 10.),
    };
    let mut order = match &list {
        Matches::Mention(_, props) => entries(props, "order").iter().peekable(),
        _ => [].iter().peekable(),
    };
    let heading = |name: Cow<'_, str>| {
        let color = if slash {
            p.muted
        } else {
            Color::srgb(if dark { 0xa198b0 } else { 0x635466 })
        };
        line(name.into_owned(), 13., 550., color)
            .role("heading")
            .px(11.)
            .pt(7.)
            .pb(3.)
            .h(30.)
    };
    let mut last_group = None;
    for i in 0..list.len() {
        let is_selected = selected == Some(i);
        if let Some(items) = file_sections {
            let group = file_group(&items[i]);
            if last_group != Some(group) {
                results = results.child(heading(Cow::Borrowed(group)));
                last_group = Some(group);
            }
        }
        while let Some(group) = order.next_if(|entry| entry.is_object()) {
            results = results.child(heading(plain(&group["label"])));
        }
        order.next();
        let content =
            match &list {
                Matches::List(_, rows) => list_row(&rows[i], is_selected, p, inner_width),
                Matches::Mention(_, props) => mention_row(
                    props,
                    &entries(props, "items")[i],
                    p,
                    inner_width,
                    slash,
                    is_selected,
                ),
                Matches::Files(_, paths) => row()
                    .child(glyph("file-text", 16., p.muted))
                    .child(line(paths[i].as_str(), 13., 400., p.ink)),
            };
        let live = list.enabled(i);
        let mut item = content
            .key(format!("completion-{i}"))
            .w_full()
            .h(if slash { COMMAND_ROW } else { 34. })
            .center_y()
            .pl(left)
            .pr(right)
            .gap(gap)
            .radius(if slash {
                10.
            } else if mention {
                11.
            } else {
                0.
            });
        if is_selected {
            item = item.fill(p.selected);
        }
        if !live {
            item = item.opacity(if slash { 0.70 } else { 0.48 });
        } else if slash {
            item = item
                .border(1., Color::TRANSPARENT)
                .hover_border(p.ink.alpha(0.22))
                .hover_fill(p.ink.alpha(0.05))
                .press_fill(p.selected);
        } else {
            if !is_selected {
                item = item.hover_fill(p.hair);
            }
            item = item.press_fill(p.hair);
        }
        results = results.child(bind_row(s, item, &list, node.as_ref(), i, is_selected));
    }
    Some(
        popup.child(panel(
            col()
                .w_full()
                .min_h(0.)
                .shrink()
                .child(results.clip_rounded(radius - 1.)),
        )),
    )
}
