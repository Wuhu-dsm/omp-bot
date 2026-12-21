//! 停驻区只呈现当前表面的内容。取消、继续和错误动作均交还 OMP。
use super::{State, role, span_text};
use crate::{
    Intent, dock,
    mounted::{Node, accepts_input, mounted_panel::PanelAction},
    shell::{action, label},
    skin::{Palette, glyph, palette},
};
use rune::{
    Color, Cursor, El, Family, Icon, Key, KeyEvent, LoopSpec, Mods, ScrollSpec, TextStyle,
    Transition, Tx, col, el, icon, row, text,
};
use rune_conversation::replay::offset;
use serde_json::Value;

#[derive(Default)]
pub(super) struct Panels {
    loader: Option<(String, String)>,
    pause: Option<Pause>,
    banner: Option<Banner>,
    toast: Option<String>,
    pub(super) hotkeys: Option<HotkeysSheet>,
    pub(super) history: Option<HistoryPicker>,
}

struct Pause {
    session: String,
    counts: String,
    resume: Option<String>,
}

struct Banner {
    body: String,
    expanded: bool,
    details: Option<String>,
    dismiss: Option<String>,
}

pub(super) struct HotkeysSheet {
    head: String,
    pub(super) groups: Vec<HotkeyGroup>,
    close: Option<HotkeyClose>,
}

struct HotkeyClose {
    id: String,
    label: String,
    title: String,
    keys: Vec<String>,
}

pub(super) struct HotkeyGroup {
    id: String,
    pub(super) title: String,
    cols: Vec<(String, String, bool)>,
    pub(super) rows: Vec<HotkeyRow>,
}

pub(super) struct HotkeyRow {
    id: String,
    pub(super) cells: Vec<(String, Vec<SpanRun>)>,
}

pub(super) struct SpanRun {
    pub(super) text: String,
    style: String,
}

pub(super) struct HistoryPicker {
    id: String,
    query: String,
    cursor: u64,
    placeholder: String,
    selected: Option<String>,
    empty: String,
    items: Vec<HistoryItem>,
    can_insert: bool,
    can_close: bool,
    can_clear: bool,
}

struct HistoryItem {
    id: String,
    label: String,
    detail: Option<String>,
    when: Option<String>,
    title: Option<String>,
    hits: Vec<(usize, usize)>,
    enabled: bool,
}

impl Panels {
    pub(super) fn present(&self) -> bool {
        self.blocking() || self.overlay_open() || self.banner.is_some() || self.toast.is_some()
    }
    pub(super) fn blocking(&self) -> bool {
        self.loader.is_some() || self.pause.is_some()
    }
    pub(super) fn overlay_open(&self) -> bool {
        self.hotkeys.is_some() || self.history.is_some()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn hotkeys_summary(&self) -> Option<Value> {
        let sheet = self.hotkeys.as_ref()?;
        let groups: Vec<Value> = sheet
            .groups
            .iter()
            .map(|g| serde_json::json!({ "title": g.title, "rows": g.rows.len() }))
            .collect();
        let total_rows: usize = sheet.groups.iter().map(|g| g.rows.len()).sum();
        Some(serde_json::json!({
            "head": sheet.head,
            "groups": groups,
            "totalRows": total_rows,
            "hasClose": sheet.close.is_some(),
        }))
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn history_summary(&self) -> Option<Value> {
        let history = self.history.as_ref()?;
        let items: Vec<Value> = history
            .items
            .iter()
            .map(|item| {
                serde_json::json!({
                    "id": item.id,
                    "label": item.label,
                    "detail": item.detail,
                    "when": item.when,
                    "enabled": item.enabled,
                })
            })
            .collect();
        Some(serde_json::json!({
            "id": history.id,
            "query": history.query,
            "cursor": history.cursor,
            "selected": history.selected,
            "empty": history.empty,
            "items": items,
            "canInsert": history.can_insert,
            "canClose": history.can_close,
            "canClear": history.can_clear,
        }))
    }

    pub(super) fn project(&mut self, group: &[&Value]) {
        let root = group[0];
        let content = |n: &&Value| {
            let p = &n["p"];
            p["text"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| span_text(p))
        };
        let button_id = |act: &str| {
            group
                .iter()
                .find(|n| {
                    n["k"] == "button" && role(n) == "omp.btn" && n["p"]["actions"]["click"] == act
                })
                .and_then(|n| n["id"].as_str())
                .map(String::from)
        };
        if root["k"] == "picker" && root["p"]["noun"] == "prompts" {
            self.history = parse_history(root);
            return;
        }
        match role(root) {
            "omp.overlay.hotkeys" if root["k"] == "overlay" => {
                self.hotkeys = Some(parse_hotkeys(group));
            }
            "omp.toast.status" if root["k"] == "toast" => {
                self.toast = root["p"]["text"]
                    .as_str()
                    .filter(|t| !t.is_empty())
                    .map(String::from);
            }
            "omp.errorBanner" => {
                let body = group
                    .iter()
                    .find(|n| n["k"] == "text" && n["parent"] == root["id"])
                    .map(content)
                    .unwrap_or_default();
                self.banner = Some(Banner {
                    body,
                    expanded: root["p"]["align"] == "start",
                    details: button_id("details"),
                    dismiss: button_id("dismiss"),
                });
            }
            "omp.hook.loader" => {
                let mut message = group
                    .iter()
                    .find(|n| n["k"] == "text")
                    .map(content)
                    .unwrap_or_default();
                if message == "Sharing session..." {
                    message = "正在分享会话…".into();
                }
                self.loader = Some((root["id"].as_str().unwrap_or_default().into(), message));
            }
            "omp.overlay.pause" => {
                let part = |name: &str| {
                    group
                        .iter()
                        .find(|n| role(n) == name)
                        .map(content)
                        .unwrap_or_default()
                };
                let count =
                    |name: &str| part(name).split_whitespace().last()?.parse::<usize>().ok();
                let counts = match (
                    count("omp.pause.unsettled-turn-count"),
                    count("omp.pause.unfinished-job-count"),
                ) {
                    (Some(turns), Some(jobs)) => {
                        format!("正在等待 {turns} 轮对话和 {jobs} 个任务结束。")
                    }
                    _ => "主会话与子代理将在当前步骤完成后冻结。".into(),
                };
                self.pause = Some(Pause {
                    session: part("omp.pause.session"),
                    counts,
                    resume: button_id("resume"),
                });
            }
            _ => {}
        }
    }
}

fn parse_spans(value: &Value) -> Vec<SpanRun> {
    if let Some(s) = value.as_str() {
        return (!s.is_empty())
            .then(|| SpanRun {
                text: s.to_owned(),
                style: String::new(),
            })
            .into_iter()
            .collect();
    }
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| {
            let text = span["t"].as_str()?;
            Some(SpanRun {
                text: text.to_owned(),
                style: span["s"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

fn localize_hotkeys_head(head: &str) -> String {
    match head.trim() {
        "" | "Keyboard shortcuts" | "Keyboard Shortcuts" => "快捷键".into(),
        other => other.into(),
    }
}

fn localize_hotkeys_group(title: &str) -> String {
    match title {
        "Navigation" => "导航".into(),
        "Editing" => "编辑".into(),
        "Other" => "其他".into(),
        other => other.into(),
    }
}

fn localize_hotkeys_col(head: &str) -> String {
    match head {
        "Key" => "键位".into(),
        "Action" => "操作".into(),
        other => other.into(),
    }
}

fn parse_hotkeys(group: &[&Value]) -> HotkeysSheet {
    let root = group[0];
    let head = root["p"]["head"]
        .as_str()
        .map(localize_hotkeys_head)
        .unwrap_or_else(|| "快捷键".into());
    let mut groups = Vec::new();
    for &section in group.iter().filter(|n| {
        n["k"] == "section" && role(n) == "omp.hotkeys.group" && n["p"]["hidden"] != true
    }) {
        let section_id = section["id"].as_str().unwrap_or_default();
        let title = section["p"]["head"]
            .as_str()
            .map(localize_hotkeys_group)
            .unwrap_or_default();
        let Some(table) = group.iter().find(|n| {
            n["k"] == "table"
                && role(n) == "omp.hotkeys.table"
                && n["parent"].as_str() == Some(section_id)
                && n["p"]["hidden"] != true
        }) else {
            continue;
        };
        let cols: Vec<(String, String, bool)> = table["p"]["cols"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|col| {
                let id = col["id"].as_str()?.to_owned();
                let label = col["head"]
                    .as_str()
                    .map(localize_hotkeys_col)
                    .unwrap_or_else(|| id.clone());
                let grow = col["grow"].as_f64().is_some_and(|v| v > 0.);
                Some((id, label, grow))
            })
            .collect();
        let rows: Vec<HotkeyRow> = table["p"]["rows"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let id = entry["id"].as_str().unwrap_or_default().to_owned();
                let cells_obj = entry["cells"].as_object()?;
                let cells = cols
                    .iter()
                    .map(|(col_id, _, _)| {
                        let spans = cells_obj.get(col_id).map(parse_spans).unwrap_or_default();
                        (col_id.clone(), spans)
                    })
                    .collect();
                Some(HotkeyRow { id, cells })
            })
            .collect();
        if !rows.is_empty() {
            groups.push(HotkeyGroup {
                id: section_id.to_owned(),
                title,
                cols,
                rows,
            });
        }
    }
    let close = group
        .iter()
        .find(|n| {
            n["k"] == "button"
                && role(n) == "omp.btn"
                && n["p"]["actions"]["click"] == "close"
                && n["parent"].as_str().is_some_and(|pid| {
                    group.iter().any(|p| {
                        p["id"].as_str() == Some(pid) && p["k"] == "row" && role(p) == "omp.actions"
                    })
                })
        })
        .and_then(|n| {
            let id = n["id"].as_str()?.to_owned();
            let raw_label = n["p"]["text"].as_str().unwrap_or("Close");
            let label = if raw_label == "Close" {
                "关闭".into()
            } else {
                raw_label.to_owned()
            };
            let title = n["p"]["title"].as_str().unwrap_or("关闭  Esc").to_owned();
            let keys = n["p"]["keys"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str().map(String::from))
                .collect();
            Some(HotkeyClose {
                id,
                label,
                title,
                keys,
            })
        });
    HotkeysSheet {
        head,
        groups,
        close,
    }
}

fn localize_picker_age(raw: &str) -> String {
    if raw == "now" {
        return "刚刚".into();
    }
    let trimmed = raw.trim();
    for (suffix, unit) in [
        ("mo", " 个月前"),
        ("m", " 分钟前"),
        ("h", " 小时前"),
        ("d", " 天前"),
        ("w", " 周前"),
        ("y", " 年前"),
    ] {
        if let Some(num) = trimmed.strip_suffix(suffix)
            && !num.is_empty()
            && num.chars().all(|c| c.is_ascii_digit())
        {
            return format!("{num}{unit}");
        }
    }
    raw.into()
}

fn parse_history(root: &Value) -> Option<HistoryPicker> {
    let id = root["id"].as_str()?.to_owned();
    let p = &root["p"];
    let query = p["query"].as_str().unwrap_or_default().to_owned();
    let cursor = p["cursor"].as_u64().unwrap_or_default();
    let placeholder = match p["placeholder"].as_str() {
        None | Some("") | Some("Search prompts…") => "搜索提示历史…".into(),
        Some(other) => other.to_owned(),
    };
    let selected = p["selected"].as_str().map(String::from);
    let empty = match p["empty"].as_str() {
        None | Some("") | Some("No history yet") => "暂无提示历史".into(),
        Some("No matching history") => "没有匹配的历史记录".into(),
        Some(other) => other.to_owned(),
    };
    let items = p["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let id = entry["id"].as_str()?.to_owned();
            let label = entry["label"].as_str().unwrap_or_default().to_owned();
            let detail = entry["detail"].as_str().map(String::from);
            let when = entry["facts"]["when"].as_str().map(localize_picker_age);
            let title = entry["title"].as_str().map(String::from);
            let hits = entry["hits"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|pair| {
                    let from = pair[0].as_u64()?;
                    let to = pair[1].as_u64()?;
                    let start = offset(&label, from).ok()?;
                    let end = offset(&label, to).ok()?;
                    (start < end).then_some((start, end))
                })
                .collect();
            Some(HistoryItem {
                id,
                label,
                detail,
                when,
                title,
                hits,
                enabled: accepts_input(entry),
            })
        })
        .collect();
    let actions = p["actions"].as_array();
    let has_act = |name: &str| {
        actions.is_none_or(|list| list.iter().any(|a| a["id"] == name && accepts_input(a)))
    };
    Some(HistoryPicker {
        id,
        query,
        cursor,
        placeholder,
        selected,
        empty,
        items,
        can_insert: has_act("insert"),
        can_close: has_act("close"),
        can_clear: actions
            .is_some_and(|list| list.iter().any(|a| a["id"] == "clear" && accepts_input(a))),
    })
}

fn mono_font(size: f32, weight: f32) -> TextStyle {
    TextStyle::new(size, weight)
        .family(Family::Named(crate::skin::MONO))
        .lh(size * 1.35)
}

fn overlay_base_ready(s: &State) -> bool {
    s.live.client
        && !s.live.tree.suspended
        && !s.live.tree.blocking_panel()
        && !s.read_only
        && s.intent.is_none()
        && !s.live.awaiting
        && !s.live.edit_waiting
        && s.live.binding["window"] == s.live.key
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !covered(s)
}

fn mounted_hotkeys_close(tree: &crate::mounted::Surface, id: &str) -> bool {
    let Some(node) = tree.nodes.get(id) else {
        return false;
    };
    if !tree.interactive(node)
        || node.data["k"] != "button"
        || node.data["p"]["role"] != "omp.btn"
        || node.data["p"]["actions"]["click"] != "close"
    {
        return false;
    }
    let parent = |n: &Node| tree.panel_parent(n);
    let Some(actions) = parent(node) else {
        return false;
    };
    if actions.data["k"] != "row" || actions.data["p"]["role"] != "omp.actions" {
        return false;
    }
    let Some(body) = parent(actions) else {
        return false;
    };
    if body.data["k"] != "col" {
        return false;
    }
    let Some(overlay) = parent(body) else {
        return false;
    };
    overlay.data["k"] == "overlay"
        && overlay.data["p"]["role"] == "omp.overlay.hotkeys"
        && tree.visible(overlay)
}

fn hotkeys_close_available(s: &State, id: &str) -> bool {
    overlay_base_ready(s) && mounted_hotkeys_close(&s.live.tree, id)
}

fn history_available(s: &State, id: &str) -> bool {
    if !overlay_base_ready(s) || s.live.timeline.panels.hotkeys.is_some() {
        return false;
    }
    s.live.tree.nodes.get(id).is_some_and(|node| {
        node.data["k"] == "picker"
            && node.data["p"]["noun"] == "prompts"
            && s.live.tree.interactive(node)
    })
}

pub(crate) fn editor_blocked(s: &State) -> bool {
    s.live.client && s.live.tree.last.is_some() && !s.show_approval && s.live.editor.is_null()
}

fn covered(s: &State) -> bool {
    s.ui.modal()
        || s.ui.search_menu.is_some()
        || s.ui.model_picker.is_some()
        || dock::menu_open(s)
        || s.show_approval
        || (s.ui.width <= 850. && !s.ui.collapsed)
        || s.draft.is_composing()
        || s.ui.search.is_composing()
        || s.controls.filter.is_composing()
}

fn available(s: &State, id: &str) -> Option<PanelAction> {
    if !s.live.client
        || s.read_only
        || s.intent.is_some()
        || s.live.awaiting
        || s.live.edit_waiting
        || s.live.binding["window"] != s.live.key
        || s.live.binding["approval"]
            .as_str()
            .is_some_and(|v| !v.is_empty())
        || covered(s)
    {
        return None;
    }
    s.live.tree.panel_action(id)
}

pub(super) fn button(s: &State, el: El, id: &str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    let Some(panel) = available(s, id) else {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    };
    let identity = format!("{}:{}:{panel:?}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if available(s, &panel.id).as_ref() == Some(&panel) {
            s.intent = Some(Intent::Panel(panel.clone()));
        }
    })
}

fn single_printable_char(text: &str) -> bool {
    let mut chars = text.chars();
    let Some(ch) = chars.next() else {
        return false;
    };
    chars.next().is_none() && !ch.is_control() && ch != '\x7f'
}

pub(crate) fn panel_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.live.client || covered(s) {
        return false;
    }
    let panels = &s.live.timeline.panels;
    let block_overview = s.ui.overview && !crate::controls::stopping(s);
    let escape = ev.mods == Mods::NONE && ev.key == Key::Escape;
    let target = if block_overview {
        None
    } else if let Some(pause) = &panels.pause {
        let key = ev.mods == Mods::NONE
            && (ev.key == Key::Enter || matches!(&ev.key, Key::Text(t) if t==" "));
        let ctrl_c = ev.mods.ctrl
            && !ev.mods.logo
            && !ev.mods.alt
            && !ev.mods.shift
            && (matches!(ev.key, Key::Command('c' | 'C'))
                || matches!(&ev.key,Key::Text(t) if t.eq_ignore_ascii_case("c")));
        if !(escape || key || ctrl_c) {
            return false;
        }
        pause.resume.as_deref()
    } else if escape {
        panels.loader.as_ref().map(|(id, _)| id.as_str())
    } else {
        None
    };
    if let Some(id) = target {
        if !tx.key_repeat()
            && let Some(panel) = available(s, id)
        {
            s.intent = Some(Intent::Panel(panel));
        }
        return true;
    }
    let shell_chord = ev.mods.ctrl
        && !ev.mods.alt
        && !ev.mods.shift
        && !ev.mods.logo
        && (matches!(
            &ev.key,
            Key::Command('b' | 'B' | 'k' | 'K' | ',' | 'n' | 'N' | 'r' | 'R')
        ) || matches!(
            &ev.key,
            Key::Text(t) if matches!(t.as_str(), "b" | "B" | "k" | "K" | "," | "n" | "N" | "r" | "R")
        ));
    if let Some(sheet) = &panels.hotkeys {
        if shell_chord {
            return true;
        }
        if !escape {
            return false;
        }
        if !tx.key_repeat()
            && let Some(close) = &sheet.close
            && hotkeys_close_available(s, &close.id)
        {
            s.intent = Some(Intent::Action("close", close.id.clone()));
        }
        return true;
    }
    if let Some(history) = &panels.history {
        if shell_chord {
            return true;
        }
        let picker_id = history.id.clone();
        if escape {
            if !tx.key_repeat() && history.can_close && history_available(s, &picker_id) {
                s.intent = Some(Intent::Action("close", picker_id));
            }
            return true;
        }
        let enabled_ids: Vec<String> = history
            .items
            .iter()
            .filter(|item| item.enabled)
            .map(|item| item.id.clone())
            .collect();
        let current = history
            .selected
            .as_deref()
            .and_then(|id| enabled_ids.iter().position(|other| other == id));
        match ev.key {
            Key::Enter if ev.mods == Mods::NONE => {
                if !tx.key_repeat()
                    && let Some(idx) = current
                    && history_available(s, &picker_id)
                {
                    s.live.completing = Some(crate::live::composer::Pending::capture(s));
                    s.intent = Some(Intent::Activate(picker_id, enabled_ids[idx].clone()));
                }
                return true;
            }
            Key::Up | Key::Down | Key::PageUp | Key::PageDown | Key::Home | Key::End
                if ev.mods == Mods::NONE && !enabled_ids.is_empty() =>
            {
                let last = enabled_ids.len() - 1;
                let next = match (current, ev.key.clone()) {
                    (_, Key::Home) => 0,
                    (_, Key::End) => last,
                    (None, _) => 0,
                    (Some(i), Key::Up) => i.saturating_sub(1),
                    (Some(i), Key::Down) => (i + 1).min(last),
                    (Some(i), Key::PageUp) => i.saturating_sub(8),
                    (Some(i), Key::PageDown) => (i + 8).min(last),
                    _ => unreachable!(),
                };
                if current != Some(next) && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Complete(picker_id, enabled_ids[next].clone()));
                }
                return true;
            }
            Key::Delete if ev.mods == Mods::NONE => {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw("\x1b[3~".into()));
                }
                return true;
            }
            Key::Backspace if ev.mods == Mods::NONE => {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw("\x7f".into()));
                }
                return true;
            }
            Key::Text(ref t)
                if !ev.mods.ctrl
                    && !ev.mods.alt
                    && !ev.mods.logo
                    && !ev.mods.cmd
                    && single_printable_char(t) =>
            {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw(t.clone()));
                }
                return true;
            }
            _ => return false,
        }
    }
    false
}

fn amber(s: &State) -> Color {
    Color::srgb(if s.ui.dark { 0xf59e0b } else { 0xd97706 })
}

pub(crate) fn pause_bar(s: &State, mut view: El) -> El {
    let panels = &s.live.timeline.panels;
    if !panels.blocking() {
        if let Some(sheet) = &panels.hotkeys {
            view = view.child(hotkeys_overlay(s, sheet));
        } else if let Some(history) = &panels.history {
            view = view.child(history_overlay(s, history));
        }
    }
    let Some(pause) = &panels.pause else {
        return view;
    };
    let p = palette(s.ui.dark);
    let color = amber(s);
    let text = format!("{}点击底栏的继续按钮即可恢复运行。", pause.counts);
    static PAUSE: Icon = Icon {
        name: "pause",
        view: 24.,
        body: r#"<path fill="currentColor" d="M5 3h5v18H5zM14 3h5v18h-5z"/>"#,
    };
    view.child(
        row()
            .key("pause-notice")
            .w_full()
            .min_h(32.)
            .py(5.)
            .px(16.)
            .center()
            .gap(8.)
            .fill(color.alpha(0.12))
            .help(format!("{}  {text}", pause.session))
            .child(
                row()
                    .center_y()
                    .gap(4.)
                    .child(icon(&PAUSE, 12.).color(color))
                    .child(label("已全局暂停", 12., 640., color)),
            )
            .child(
                label(text, 12., 400., p.secondary)
                    .min_w(0.)
                    .shrink()
                    .truncate_fade(),
            ),
    )
}

fn keyboard_icon(size: f32, color: Color) -> El {
    static KEYBOARD: Icon = Icon {
        name: "keyboard",
        view: 24.,
        body: r#"<rect x="2.5" y="5.5" width="19" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6.5 9.5h1m3 0h1m3 0h1m3 0h.5M6.5 13h1m3 0h1m3 0h3.5M8 16h8"/>"#,
    };
    icon(&KEYBOARD, size).color(color)
}

fn format_key_label(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("escape") || raw.eq_ignore_ascii_case("esc") {
        "Esc".into()
    } else {
        raw.into()
    }
}

fn keycap_badge(s: &State, p: Palette, raw: &str) -> El {
    let face = if s.ui.dark {
        Color::srgb(0x251a3d)
    } else {
        Color::WHITE
    };
    let lip = if s.ui.dark {
        p.cyan.alpha(0.24)
    } else {
        p.rule.alpha(0.65)
    };
    row()
        .px(7.)
        .min_w(22.)
        .h(22.)
        .radius(6.)
        .center()
        .fill(face)
        .border(1., lip)
        .shadow(
            0.,
            1.5,
            Color::BLACK.alpha(if s.ui.dark { 0.42 } else { 0.14 }),
        )
        .child(
            text(format_key_label(raw))
                .font(mono_font(11.5, 550.))
                .color(p.ink),
        )
}

fn code_chip(p: Palette, raw: &str) -> El {
    row()
        .px(6.)
        .h(21.)
        .radius(5.)
        .center()
        .fill(p.cyan.alpha(0.11))
        .border(1., p.cyan.alpha(0.24))
        .child(
            text(raw.to_owned())
                .font(mono_font(11.5, 500.))
                .color(p.ink),
        )
}

fn hotkey_spans(s: &State, p: Palette, runs: &[SpanRun], is_key_col: bool) -> El {
    let mut wrap = row().w_full().flex_wrap().center_y().gap(4.);
    for run in runs {
        let style = run.style.as_str();
        if style.split_whitespace().any(|tok| tok == "key") {
            wrap = wrap.child(keycap_badge(s, p, &run.text));
        } else if style.split_whitespace().any(|tok| tok == "code") {
            wrap = wrap.child(code_chip(p, &run.text));
        } else if style.split_whitespace().any(|tok| tok == "dim") {
            let txt = if is_key_col && run.text == "Disabled" {
                "未绑定"
            } else {
                &run.text
            };
            wrap = wrap.child(label(txt, 12., 400., p.muted));
        } else if !run.text.is_empty() {
            wrap = wrap.child(label(&run.text, 12.5, 400., p.ink).wrap_anywhere());
        }
    }
    wrap
}

fn hotkeys_close_button(s: &State, el: El, id: &str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    if !hotkeys_close_available(s, id) {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    }
    let id = id.to_owned();
    let identity = format!("{}:{}:hotkeys-close:{id}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if hotkeys_close_available(s, &id) {
            s.intent = Some(Intent::Action("close", id.clone()));
        }
    })
}

fn hotkeys_overlay(s: &State, sheet: &HotkeysSheet) -> El {
    let p = palette(s.ui.dark);
    let compact = s.ui.stage() < 580.;
    let card_w = (s.ui.stage() - 48.).clamp(300., 760.);
    let card_max_h = (s.ui.height - 96.).clamp(220., 640.);
    let key_col_w = if compact { (card_w - 56.) * 0.42 } else { 228. };
    let total_rows: usize = sheet.groups.iter().map(|g| g.rows.len()).sum();
    let close_id_dismiss = sheet.close.as_ref().map(|c| c.id.clone());
    let mut card = col()
        .key("hotkeys-sheet")
        .w(card_w)
        .max_h(card_max_h)
        .radius(18.)
        .border(1., p.cyan.alpha(0.22))
        .fill(p.popover)
        .backdrop_blur(20.)
        .shadow(
            12.,
            34.,
            Color::BLACK.alpha(if s.ui.dark { 0.46 } else { 0.20 }),
        )
        .clip_rounded(18.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });

    let mut header = row()
        .w_full()
        .px(18.)
        .py(14.)
        .center_y()
        .gap(10.)
        .fill(p.chrome.alpha(0.65))
        .child(
            row()
                .size(30., 30.)
                .radius(9.)
                .center()
                .fill(p.violet.alpha(0.14))
                .border(1., p.violet.alpha(0.28))
                .child(keyboard_icon(16., p.violet)),
        )
        .child(label(&sheet.head, 16., 600., p.ink))
        .child(
            row()
                .px(8.)
                .h(20.)
                .radius(10.)
                .center()
                .fill(p.hover)
                .child(label(
                    format!("{} 组 · {total_rows} 项", sheet.groups.len()),
                    11.5,
                    500.,
                    p.secondary,
                )),
        )
        .child(el().grow(1.).min_w(0.));
    if let Some(close) = &sheet.close {
        let icon_btn = row()
            .key("hotkeys-close-icon")
            .size(28., 28.)
            .radius(8.)
            .center()
            .child(glyph("close", 14., p.secondary));
        header = header.child(hotkeys_close_button(s, icon_btn, &close.id, &close.title));
    }
    card = card.child(header).child(el().w_full().h(1.).fill(p.line));

    let mut body = col()
        .key("hotkeys-body")
        .w_full()
        .min_h(0.)
        .shrink()
        .px(18.)
        .py(14.)
        .gap(16.)
        .scroll(ScrollSpec::default());
    if sheet.groups.is_empty() {
        body = body.child(row().w_full().py(24.).center().child(label(
            "当前无已挂载快捷键",
            13.,
            400.,
            p.muted,
        )));
    }
    for (gi, group) in sheet.groups.iter().enumerate() {
        let mut sec = col()
            .key(format!("hotkeys-group-{gi}"))
            .w_full()
            .gap(6.)
            .child(
                row()
                    .w_full()
                    .center_y()
                    .gap(7.)
                    .child(el().w(3.).h(12.).radius(2.).fill(p.violet))
                    .child(label(&group.title, 12.5, 600., p.secondary)),
            );
        let mut table = col()
            .key(format!("hotkeys-table-{}", group.id))
            .w_full()
            .radius(12.)
            .border(1., p.line)
            .fill(if s.ui.dark {
                p.stock.alpha(0.78)
            } else {
                Color::WHITE.alpha(0.72)
            })
            .clip_rounded(12.);
        let mut head_row = row()
            .w_full()
            .px(12.)
            .py(7.)
            .center_y()
            .gap(12.)
            .fill(p.chrome.alpha(0.55));
        for (ci, (_, col_head, grow)) in group.cols.iter().enumerate() {
            let cell = label(col_head, 11.5, 500., p.muted);
            head_row = head_row.child(if *grow || ci > 0 {
                cell.min_w(0.).grow(1.)
            } else {
                cell.w(key_col_w)
            });
        }
        table = table.child(head_row);
        for (ri, item) in group.rows.iter().enumerate() {
            table = table.child(el().w_full().h(1.).fill(p.line.alpha(p.line.a * 0.7)));
            let mut tr = row()
                .key(format!("hotkeys-row-{gi}-{}", item.id))
                .w_full()
                .px(12.)
                .py(7.)
                .center_y()
                .gap(12.);
            if ri % 2 == 1 {
                tr = tr.fill(p.ink.alpha(if s.ui.dark { 0.03 } else { 0.024 }));
            }
            for (ci, (col_id, spans)) in item.cells.iter().enumerate() {
                let is_key_col = col_id == "keys" || ci == 0;
                let content = hotkey_spans(s, p, spans, is_key_col);
                let is_grow = group.cols.get(ci).is_some_and(|c| c.2);
                tr = tr.child(if is_grow || ci > 0 {
                    content.min_w(0.).grow(1.)
                } else {
                    content.w(key_col_w)
                });
            }
            table = table.child(tr);
        }
        sec = sec.child(table);
        body = body.child(sec);
    }
    card = card.child(body).child(el().w_full().h(1.).fill(p.line));

    let mut footer = row()
        .w_full()
        .px(18.)
        .py(11.)
        .center_y()
        .gap(8.)
        .fill(p.chrome.alpha(0.55))
        .child(keycap_badge(s, p, "Esc"))
        .child(label("关闭", 12., 400., p.secondary))
        .child(el().grow(1.).min_w(0.));
    if let Some(close) = &sheet.close {
        let mut btn = row()
            .key("hotkeys-close")
            .h(30.)
            .px(12.)
            .radius(8.)
            .center_y()
            .gap(6.)
            .fill(p.control)
            .border(1., p.border)
            .child(label(&close.label, 12.5, 500., p.ink));
        if let Some(first_key) = close.keys.first() {
            btn = btn.child(
                label(format_key_label(first_key), 11., 500., p.muted)
                    .px(5.)
                    .py(1.)
                    .radius(4.)
                    .fill(p.hover),
            );
        }
        footer = footer.child(hotkeys_close_button(s, btn, &close.id, &close.title));
    }
    card = card.child(footer);
    if let Some(id) = close_id_dismiss.clone() {
        card = card.modal_tx(true, move |s: &mut State, _| {
            if hotkeys_close_available(s, &id) {
                s.intent = Some(Intent::Action("close", id.clone()));
            }
        });
    } else {
        card = card.modal_tx(true, |_: &mut State, tx: &mut Tx| tx.live_only());
    }

    let mut scrim = col()
        .key("hotkeys-overlay")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .center()
        .fill(Color::BLACK.alpha(if s.ui.dark { 0.48 } else { 0.26 }))
        .raise();
    if let Some(id) = close_id_dismiss {
        scrim = scrim.on_press(move |s: &mut State| {
            if hotkeys_close_available(s, &id) {
                s.intent = Some(Intent::Action("close", id.clone()));
            }
        });
    }
    scrim.child(card)
}

fn highlighted_label(p: Palette, body: &str, hits: &[(usize, usize)]) -> El {
    if hits.is_empty() {
        return label(body, 13.5, 450., p.ink).truncate().shrink().min_w(0.);
    }
    let mut wrap = row().min_w(0.).shrink().center_y().clip_x();
    let mut pos = 0;
    for &(start, end) in hits {
        if start > body.len() || end > body.len() || start < pos {
            continue;
        }
        if start > pos {
            wrap = wrap.child(label(&body[pos..start], 13.5, 450., p.ink));
        }
        wrap = wrap.child(
            row()
                .px(2.)
                .radius(3.)
                .fill(p.pink.alpha(0.24))
                .child(label(&body[start..end], 13.5, 600., p.ink)),
        );
        pos = end;
    }
    if pos < body.len() {
        wrap = wrap.child(label(&body[pos..], 13.5, 450., p.ink));
    }
    wrap
}

fn history_action_button(s: &State, el: El, picker_id: &str, act: &'static str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    if !history_available(s, picker_id) {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    }
    let id = picker_id.to_owned();
    let identity = format!("{}:{}:history-{act}:{id}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if history_available(s, &id) {
            if act == "insert" {
                s.live.completing = Some(crate::live::composer::Pending::capture(s));
            }
            s.intent = Some(Intent::Action(act, id.clone()));
        }
    })
}

fn history_overlay(s: &State, history: &HistoryPicker) -> El {
    let p = palette(s.ui.dark);
    let card_w = (s.ui.stage() - 48.).clamp(300., 680.);
    let card_max_h = (s.ui.height - 150.).clamp(200., 500.);
    let close_id = history.id.clone();

    let mut card = col()
        .key("history-picker")
        .w(card_w)
        .max_h(card_max_h)
        .radius(16.)
        .border(1., p.cyan.alpha(0.22))
        .fill(p.popover)
        .backdrop_blur(20.)
        .shadow(
            12.,
            34.,
            Color::BLACK.alpha(if s.ui.dark { 0.46 } else { 0.20 }),
        )
        .clip_rounded(16.)
        .hit()
        .on_press(|_: &mut State, tx: &mut Tx| tx.live_only())
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });

    let header = row()
        .w_full()
        .px(16.)
        .py(12.)
        .center_y()
        .gap(9.)
        .fill(p.chrome.alpha(0.65))
        .child(glyph("clock", 15., p.violet))
        .child(label("搜索提示历史", 15., 600., p.ink))
        .child(
            row()
                .px(7.)
                .h(19.)
                .radius(9.)
                .center()
                .fill(p.hover)
                .child(label(
                    format!("{} 条", history.items.len()),
                    11.5,
                    500.,
                    p.secondary,
                )),
        )
        .child(el().grow(1.).min_w(0.));
    let header = if history.can_close {
        let icon_btn = row()
            .key("history-close-icon")
            .size(26., 26.)
            .radius(7.)
            .center()
            .child(glyph("close", 13., p.secondary));
        header.child(history_action_button(
            s,
            icon_btn,
            &history.id,
            "close",
            "关闭",
        ))
    } else {
        header
    };
    card = card.child(header).child(el().w_full().h(1.).fill(p.line));

    let query_content = if history.query.is_empty() {
        row()
            .center_y()
            .gap(4.)
            .child(el().w(1.5).h(15.).fill(p.violet))
            .child(label(&history.placeholder, 13.5, 400., p.muted))
    } else {
        let at = offset(&history.query, history.cursor).unwrap_or(history.query.len());
        row()
            .center_y()
            .child(label(&history.query[..at], 13.5, 450., p.ink))
            .child(el().w(1.5).h(15.).fill(p.violet))
            .child(label(&history.query[at..], 13.5, 450., p.ink))
    };
    let mut query_bar = row()
        .key("history-query")
        .w_full()
        .px(16.)
        .py(10.)
        .center_y()
        .gap(8.)
        .child(glyph("search", 15., p.muted))
        .child(query_content.min_w(0.).grow(1.));
    if !history.query.is_empty() && history.can_clear {
        let clear = row()
            .key("history-clear")
            .px(8.)
            .h(24.)
            .radius(6.)
            .center()
            .child(label("清空", 12., 500., p.secondary));
        query_bar = query_bar.child(history_action_button(
            s,
            clear,
            &history.id,
            "clear",
            "清空搜索",
        ));
    }
    card = card
        .child(query_bar)
        .child(el().w_full().h(1.).fill(p.line));

    let mut list = col()
        .key("history-list")
        .w_full()
        .min_h(0.)
        .shrink()
        .px(8.)
        .py(8.)
        .gap(2.)
        .scroll(ScrollSpec::default());
    if history.items.is_empty() {
        list = list.child(row().w_full().py(28.).center().child(label(
            &history.empty,
            13.,
            400.,
            p.muted,
        )));
    } else {
        for (i, item) in history.items.iter().enumerate() {
            let selected = history.selected.as_deref() == Some(item.id.as_str());
            let mut row_el = row()
                .key(format!("history-item-{i}"))
                .w_full()
                .px(10.)
                .py(8.)
                .radius(9.)
                .center_y()
                .gap(10.);
            if let Some(title) = &item.title {
                row_el = row_el.help(title.clone());
            }
            if selected {
                row_el = row_el.fill(p.pink.alpha(0.135));
            }
            let mut left = col().min_w(0.).grow(1.).gap(2.);
            left = left.child(highlighted_label(p, &item.label, &item.hits));
            if let Some(detail) = &item.detail {
                left = left.child(label(detail, 11.5, 400., p.muted).truncate());
            }
            row_el = row_el.child(left);
            if let Some(when) = &item.when {
                row_el = row_el.child(label(when, 11.5, 400., p.muted));
            }
            if item.enabled && history_available(s, &history.id) {
                let picker_id = history.id.clone();
                let item_id = item.id.clone();
                let identity = format!(
                    "{}:{}:history-row:{item_id}",
                    s.live.binding, s.live.tree.id
                );
                let row_btn = action(s, row_el, &item.label).preserve_focus_on_press(true);
                list = list.child(dock::bound_press(row_btn, &identity, move |s, _, _| {
                    if !history_available(s, &picker_id) {
                        return;
                    }
                    if selected {
                        s.live.completing = Some(crate::live::composer::Pending::capture(s));
                        s.intent = Some(Intent::Activate(picker_id.clone(), item_id.clone()));
                    } else {
                        s.intent = Some(Intent::Complete(picker_id.clone(), item_id.clone()));
                    }
                }));
            } else {
                list = list.child(row_el.opacity(0.45));
            }
        }
    }
    card = card.child(list).child(el().w_full().h(1.).fill(p.line));

    let hints = row()
        .min_w(0.)
        .grow(1.)
        .flex_wrap()
        .center_y()
        .gap(5.)
        .child(keycap_badge(s, p, "↑↓"))
        .child(label("选择", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Enter"))
        .child(label("插入", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Del"))
        .child(label("删除", 11.5, 400., p.secondary))
        .child(keycap_badge(s, p, "Esc"))
        .child(label("关闭", 11.5, 400., p.secondary));
    let mut footer = row()
        .w_full()
        .px(16.)
        .py(10.)
        .center_y()
        .gap(8.)
        .fill(p.chrome.alpha(0.55))
        .child(hints);
    if history.can_insert {
        let insert_btn = row()
            .key("history-insert")
            .h(28.)
            .px(11.)
            .radius(7.)
            .center()
            .fill(p.control)
            .border(1., p.border)
            .child(label("插入", 12., 500., p.ink));
        let enabled = history
            .selected
            .as_deref()
            .is_some_and(|sel| history.items.iter().any(|i| i.id == sel && i.enabled));
        footer = footer.child(if enabled {
            history_action_button(s, insert_btn, &history.id, "insert", "插入选中提示")
        } else {
            insert_btn
                .disabled(true)
                .cursor(Cursor::Default)
                .opacity(0.45)
        });
    }
    if history.can_close {
        let close_btn = row()
            .key("history-close")
            .h(28.)
            .px(11.)
            .radius(7.)
            .center()
            .fill(p.control)
            .border(1., p.border)
            .child(label("关闭", 12., 500., p.ink));
        footer = footer.child(history_action_button(
            s,
            close_btn,
            &history.id,
            "close",
            "关闭提示历史（Esc）",
        ));
    }
    card = card.child(footer);

    let can_dismiss = history.can_close;
    card = card.modal_tx(true, move |s: &mut State, tx: &mut Tx| {
        if can_dismiss && history_available(s, &close_id) {
            s.intent = Some(Intent::Action("close", close_id.clone()));
        } else {
            tx.live_only();
        }
    });
    let scrim_close = history.id.clone();
    let mut scrim = col()
        .key("history-overlay")
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .center()
        .fill(Color::BLACK.alpha(if s.ui.dark { 0.48 } else { 0.26 }))
        .raise();
    if can_dismiss {
        scrim = scrim.on_press(move |s: &mut State| {
            if history_available(s, &scrim_close) {
                s.intent = Some(Intent::Action("close", scrim_close.clone()));
            }
        });
    }
    scrim.child(card)
}

pub(crate) fn resume_button(s: &State) -> Option<El> {
    let id = s.live.timeline.panels.pause.as_ref()?.resume.as_ref()?;
    static PLAY: Icon = Icon {
        name: "play",
        view: 24.,
        body: r#"<path fill="currentColor" d="M5 4Q5 1 8 3L21 11Q23 12 21 13L8 21Q5 23 5 20z"/>"#,
    };
    let el = row()
        .key("pauseToggleBtn")
        .size(28., 28.)
        .radius(14.)
        .center()
        .fill(amber(s))
        .child(icon(&PLAY, 13.).color(Color::srgb(0x161107)));
    Some(button(s, el, id, "继续运行（释放全局暂停）"))
}

pub(crate) fn notices(s: &State, mut draft: El) -> El {
    let panels = &s.live.timeline.panels;
    if !panels.present() {
        return draft;
    }
    let p = palette(s.ui.dark);
    let bar = || {
        row()
            .w_full()
            .px(12.)
            .py(7.)
            .center_y()
            .gap(7.)
            .radius(10.)
            .mb(6.)
            .fill(p.popover.alpha(0.96))
    };
    if let Some(text) = &panels.toast {
        draft = draft.child(
            bar().key("omp-toast").child(
                label(text, 13., 450., p.ink)
                    .wrap_anywhere()
                    .selectable(true),
            ),
        );
    }
    if let Some(error) = &panels.banner {
        let color = Color::srgb(if s.ui.dark { 0xfb7185 } else { 0xe11d48 });
        let body = label(&error.body, 12., 450., color)
            .wrap_anywhere()
            .selectable(true);
        let mut msg = bar().key("error-banner").child(
            col()
                .min_w(0.)
                .grow(1.)
                .shrink()
                .max_h(s.ui.height * 0.24)
                .scroll(rune::ScrollSpec::default())
                .child(body),
        );
        if let Some(id) = &error.details {
            let hint = if error.expanded { "收起" } else { "详情" };
            let el = row()
                .key("error-details")
                .px(8.)
                .h(26.)
                .center()
                .radius(8.)
                .child(label(hint, 12., 500., p.secondary));
            msg = msg.child(button(s, el, id, hint));
        }
        if let Some(id) = &error.dismiss {
            let el = row()
                .key("error-dismiss")
                .size(26., 26.)
                .center()
                .radius(8.)
                .child(glyph("close", 14., p.secondary));
            msg = msg.child(button(s, el, id, "关闭错误提示"));
        }
        draft = draft.child(msg);
    }
    if let Some((id, message)) = &panels.loader {
        static RING: Icon = Icon {
            name: "loading",
            view: 20.,
            body: r##"<defs><linearGradient id="prism" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f43f7f"/><stop offset="50%" stop-color="currentColor"/><stop offset="100%" stop-color="#00cbe0"/></linearGradient></defs><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="2"/><circle cx="10" cy="10" r="7.5" fill="none" stroke="url(#prism)" stroke-width="2" stroke-linecap="round" stroke-dasharray="30 20"/>"##,
        };
        let mut ring = icon(&RING, 15.).key("loader-ring").color(p.violet);
        if !s.ui.reduced {
            ring = ring.looping(LoopSpec::rotation(1.1));
        }
        let cancel = row()
            .key("loader-cancel")
            .h(28.)
            .px(9.)
            .center()
            .radius(8.)
            .child(label("取消", 13., 500., p.secondary));
        draft = draft.child(
            bar()
                .key("loading-notice")
                .child(ring)
                .child(
                    label(message, 13., 450., p.secondary)
                        .min_w(0.)
                        .grow(1.)
                        .wrap_anywhere(),
                )
                .child(button(s, cancel, id, "取消等待（Esc）")),
        );
    }
    draft
}
