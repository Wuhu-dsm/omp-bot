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


mod controls;
mod overlays;
mod parse;
pub(crate) use controls::{editor_blocked, notices, panel_key, pause_bar, resume_button};
pub(in crate::live::surface) use controls::button;
use controls::*;
use overlays::*;
use parse::*;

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
                let omp = &root["p"]["omp"];
                if omp["state"] == "sharing"
                    || omp["loaderKind"] == "sharing"
                    || message == "Sharing session..."
                {
                    message = "正在分享会话…".into();
                }
                self.loader = Some((root["id"].as_str().unwrap_or_default().into(), message));
            }
            "omp.overlay.pause" => {
                let part_node = |name: &str| group.iter().find(|n| role(n) == name).copied();
                let part = |name: &str| part_node(name).map(|n| content(&n)).unwrap_or_default();
                let count = |name: &str| {
                    let node = part_node(name)?;
                    node["p"]["omp"]["count"]
                        .as_u64()
                        .and_then(|n| usize::try_from(n).ok())
                        .or_else(|| content(&node).split_whitespace().last()?.parse::<usize>().ok())
                };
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


pub(super) fn mono_font(size: f32, weight: f32) -> TextStyle {
    TextStyle::new(size, weight)
        .family(Family::Named(crate::skin::MONO))
        .lh(size * 1.35)
}
