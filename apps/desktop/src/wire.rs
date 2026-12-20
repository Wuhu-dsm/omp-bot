//! OMP TSP v1 的桌面端。只保存挂载树，不从屏幕文字推断模型状态或审批结论。
use crate::surface::{
    Node, Surface, accepts_input, malformed,
    mounted_panel::{PanelAction, PanelControl},
    string,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{self, Write};

const START: &[u8] = b"\x1b_tsp;";
const END: &[u8] = b"\x1b\\";

#[path = "window_events.rs"]
mod window_events;

#[path = "composer_events.rs"]
mod composer_events;

pub(crate) use composer_events::{ComposerAction, ComposerReceipt};
use composer_events::editor_edit;

pub(crate) enum Submitted<'a> {
    Legacy,
    Composer(ComposerAction<'a>),
}

#[derive(Default)]
pub(crate) struct Wire {
    pending: Vec<u8>,
    chunks: HashMap<String, String>,
    surfaces: Vec<Surface>,
    setup: Option<String>,
    published: Option<u64>,
    changes: Vec<Value>,
    lost: Vec<String>,
}

pub(crate) fn packet(input: &mut impl Write, header: &str, payload: &Value) -> io::Result<()> {
    input.write_all(format!("\x1b_tsp;{header};{payload}\x1b\\").as_bytes())?;
    input.flush()
}

pub(crate) fn bound_header(verb: &str, binding: &Value) -> Option<String> {
    let mut header = String::from(verb);
    for key in ["host", "root", "window", "epoch", "approval"] {
        let value = binding[key].as_str()?;
        if (key != "approval" && value.is_empty()) || value.contains([';', '\x1b', '\r', '\n']) {
            return None;
        }
        header.push_str(&format!(";{key}={value}"));
    }
    Some(header)
}

impl Wire {
    /// 保留跨读取边界的 APC 和 UTF-8 字符。每个完整帧单独回执，窗口可合并重绘。
    pub(crate) fn feed(&mut self, bytes: &[u8], input: &mut impl Write) -> io::Result<bool> {
        self.pending.extend_from_slice(bytes);
        let mut changed = false;
        let mut used = 0;
        loop {
            let rest = &self.pending[used..];
            let Some(skip) = rest.windows(START.len()).position(|s| s == START) else {
                used += rest.len().saturating_sub(START.len() - 1);
                break;
            };
            used += skip;
            let message = &self.pending[used + START.len()..];
            let Some(end) = message.windows(END.len()).position(|s| s == END) else {
                break;
            };
            used += START.len() + end + END.len();
            let raw = std::str::from_utf8(&message[..end]).map_err(|_| malformed())?;
            let (verb, mut body) = raw.split_once(';').ok_or_else(malformed)?;
            if !matches!(verb, "q" | "f" | "o" | "x") {
                continue;
            }
            let mut chunk = None;
            let mut more = false;
            while let Some((field, rest)) = body.split_once(';') {
                let Some((key, value)) = field.split_once('=') else {
                    break;
                };
                if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                    break;
                }
                match key {
                    "c" => chunk = Some(value),
                    "m" => more = value == "1",
                    _ => (),
                }
                body = rest;
            }
            let joined;
            if let Some(id) = chunk {
                let mut part = self.chunks.remove(id).unwrap_or_default();
                part.push_str(body);
                if more {
                    self.chunks.insert(id.into(), part);
                    continue;
                }
                joined = part;
                body = &joined;
            }
            let mut data: Value = serde_json::from_str(body)?;
            match verb {
                "q" => match data["q"].as_str() {
                    Some("hello") => packet(
                        input,
                        "r",
                        &json!({
                            "r":"hello","v":1,"term":"omp-bot","features":["settle"],
                            "credits":12,"cols":132,"dark":false,
                            "kinds":["col","row","text","md","editor","button","kbd","tool","overlay","card","list","item","picker","rule","section","table","spacer"]
                        }),
                    )?,
                    Some("blobs") => packet(input, "r", &json!({"r":"blobs","have":[]}))?,
                    _ => (),
                },
                "o" | "x" => {
                    let id = string(&data["id"])?;
                    self.lost.retain(|v| v != id);
                    self.published = None;
                    self.changes.clear();
                    if let Some(current) = self.surfaces.last_mut() {
                        current.effects.clear();
                    }
                    self.surfaces.retain(|s| s.id != id);
                    if self.setup.as_deref() == Some(id) {
                        self.setup = None;
                    }
                    if verb == "o" {
                        if data["role"] == "omp.app.setup" {
                            self.setup = Some(id.to_owned());
                        }
                        self.surfaces.push(Surface::new(id));
                    }
                    changed = true;
                }
                "f" => {
                    let sf = string(&data["sf"])?;
                    // 请求新表面时旧增量可能已在管道内。不接收也不确认。
                    if self.lost.iter().any(|id| id == sf) {
                        continue;
                    }
                    let s = data["s"].as_u64().ok_or_else(malformed)?;
                    let active = self.surfaces.last().is_some_and(|v| v.id == sf);
                    let surface = self
                        .surfaces
                        .iter_mut()
                        .find(|v| v.id == sf)
                        .ok_or_else(malformed)?;
                    if surface
                        .last
                        .is_some_and(|last| last.checked_add(1) != Some(s))
                    {
                        return Err(malformed());
                    }
                    for op in data["ops"].as_array().ok_or_else(malformed)? {
                        surface.apply(op)?;
                    }
                    surface.last = Some(s);
                    packet(input, "e", &json!({"ev":"ack","sf":sf,"s":s}))?;
                    if !active {
                        surface.effects.clear();
                    } else if self.published.is_some() {
                        self.changes.append(data["ops"].as_array_mut().unwrap());
                    }
                    changed = true;
                }
                _ => unreachable!(),
            }
        }
        self.pending.drain(..used);
        Ok(changed)
    }

    pub(crate) fn reset_view(&mut self) {
        self.published = None;
        self.changes.clear();
    }

    pub(crate) fn surface(&self) -> Option<&Surface> {
        if !self.lost.is_empty() {
            return None;
        }
        self.surfaces.last().filter(|s| s.last.is_some())
    }

    pub(crate) fn in_setup(&self) -> bool {
        self.surface()
            .is_some_and(|s| self.setup.as_deref() == Some(&s.id))
    }

    /// 一次读取可能合并多个连续帧。Rune 校验接收端上一帧的序号。
    pub(crate) fn view(&mut self, binding: &Value) -> Option<Value> {
        self.surface()?;
        let surface = self.surfaces.last_mut()?;
        let seq = surface.last?;
        let mut result = json!({"window":"main","binding":binding,"sf":surface.id,
            "s":seq,"sync_draft":false});
        if let Some(previous) = self.published.replace(seq) {
            result["op"] = "patch".into();
            result["from"] = previous.into();
            result["ops"] = Value::Array(std::mem::take(&mut self.changes));
        } else {
            result["op"] = "bind".into();
            result["nodes"] = json!(surface.rows());
            result["suspended"] = surface.suspended.into();
            if !surface.effects.is_empty() {
                result["effects"] = Value::Array(std::mem::take(&mut surface.effects));
            }
        }
        // patch 已携带原始操作。后续重挂或空更新不再触发前一批的焦点与滚动。
        surface.effects.clear();
        Some(result)
    }

    /// 授权来自意图产生时的窗口。只比较当前值，不改签，不重送未知结果。
    pub(crate) fn submit(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
    ) -> io::Result<bool> {
        Ok(self.submit_with_files(intent, binding, input, "")?.is_some())
    }

    /// attachments::Files 独占生成附件引用；用户正文不能自带类似引用。
    pub(crate) fn submit_with_files(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
        refs: &str,
    ) -> io::Result<Option<Submitted<'_>>> {
        let captured = &intent["binding"];
        let event = &intent["event"];
        let Some(surface) = self.surface() else {
            return Ok(None);
        };
        if captured != binding
            || captured["window"] != "main"
            || intent["window"] != "main"
            || event["sf"] != surface.id
            || intent.get("level").is_some()
        {
            return Ok(None);
        }
        let Some(header) = bound_header("e", captured) else {
            return Ok(None);
        };
        if intent.get("composer").is_some() {
            if captured["approval"] != "" || !refs.is_empty() || !intent["files"].is_null() {
                return Ok(None);
            }
            let Some(action) = surface.composer_action(intent) else {
                return Ok(None);
            };
            if event["ev"] == "raw" {
                let Some(raw_header) = bound_header("raw", captured) else {
                    return Ok(None);
                };
                packet(input, &raw_header, &event["raw"])?;
            } else {
                packet(input, &header, event)?;
            }
            return Ok(Some(Submitted::Composer(action)));
        }
        let count = event.as_object().map_or(0, |fields| fields.len());
        if refs.is_empty() && count == 3 && surface.window_event(event, captured) {
            packet(input, &header, event)?;
            return Ok(Some(Submitted::Legacy));
        }
        if refs.is_empty() && count == 3 && event["ev"] == "raw" {
            if surface.suspended
                || captured["approval"] != ""
                || surface.blocking_panel()
            {
                return Ok(None);
            }
            let Some(raw) = event["raw"].as_str() else {
                return Ok(None);
            };
            if !surface.raw_permitted(raw) {
                return Ok(None);
            }
            let Some(raw_header) = bound_header("raw", captured) else {
                return Ok(None);
            };
            packet(input, &raw_header, &event["raw"])?;
            return Ok(Some(Submitted::Legacy));
        }
        let expected_fields = match event["ev"].as_str() {
            Some("edit") => 8,
            Some("undo") => 3,
            Some("action") if event["act"] == "confirm-level" => 5,
            _ => 4,
        };
        if surface.suspended
            || count != expected_fields
            || !event["target"].is_null()
            || !surface.permitted(event, string(&captured["approval"])?, !refs.is_empty())
        {
            return Ok(None);
        }
        if refs.is_empty() {
            packet(input, &header, event)?;
        } else {
            let mut event = event.clone();
            let text = string(&event["text"])?;
            event["text"] = if text.trim().is_empty() {
                refs.into()
            } else {
                format!("{text}\n{refs}").into()
            };
            packet(input, &header, &event)?;
        }
        Ok(Some(Submitted::Legacy))
    }
}

pub(crate) fn exit(text: &str) -> bool {
    matches!(text, "/exit" | "/quit" | "/q")
}

/// 只有明确接入的原生操作可使用斜杠。恢复目标还须由 Bridge 核对资料目录。
fn supported(text: &str) -> bool {
    let text = text.trim_end_matches(' ');
    plain(text)
        || exit(text)
        || matches!(text, "/new" | "/hotkeys")
        || text
            .strip_prefix("/resume ")
            .is_some_and(crate::sessions::valid)
}

/// 单对话阶段不接入本地命令、文件引用和排队。普通邮箱与变量名仍是正文。
fn plain(text: &str) -> bool {
    let space = |c: char| c.is_whitespace() || c == '\u{feff}';
    let value = text.trim_start_matches(space);
    if value.is_empty()
        || ["/", "!", "->", "=>", "agent://"]
            .iter()
            .any(|prefix| value.starts_with(prefix))
        || value
            .strip_prefix('?')
            .is_some_and(|s| !s.is_empty() && !s.starts_with('?'))
        || ["$", "$$"].iter().any(|p| {
            value
                .strip_prefix(p)
                .is_some_and(|s| s.starts_with([' ', '\t', '\r', '\n']))
        })
    {
        return false;
    }
    !value.match_indices('@').any(|(at, _)| {
        let left = value[..at].chars().next_back();
        let right = value[at + 1..].chars().next();
        left.is_none_or(|ch| space(ch) || "([{<\"'`".contains(ch))
            && right.is_some_and(|ch| !ch.is_whitespace() && ch != '@')
    })
}

pub(crate) fn model_picker(n: &Value) -> bool {
    n["k"] == "picker" && n["p"]["noun"] == "models"
}

pub(crate) fn history_picker(n: &Value) -> bool {
    n["k"] == "picker" && n["p"]["noun"] == "prompts"
}

pub(crate) fn hotkeys_sheet(n: &Value) -> bool {
    n["k"] == "overlay" && n["p"]["role"] == "omp.overlay.hotkeys"
}

fn history_item_allowed(props: &Value, item: &str) -> bool {
    props["items"]
        .as_array()
        .is_some_and(|items| items.iter().any(|v| v["id"] == item && accepts_input(v)))
}

fn is_history_raw_key(raw: &str) -> bool {
    if matches!(
        raw,
        "\x1b"
            | "\x1b[3~"
            | "\x7f"
            | "\x08"
            | "\x1b[A"
            | "\x1b[B"
            | "\x1b[C"
            | "\x1b[D"
            | "\x1b[5~"
            | "\x1b[6~"
            | "\x1b[H"
            | "\x1b[F"
            | "\r"
    ) {
        return true;
    }
    let mut chars = raw.chars();
    let Some(ch) = chars.next() else {
        return false;
    };
    chars.next().is_none() && !ch.is_control() && ch != '\x7f'
}

impl Surface {
    pub(crate) fn has_hotkeys_sheet(&self) -> bool {
        self.nodes
            .values()
            .any(|node| hotkeys_sheet(&node.data) && self.visible(node))
    }

    pub(crate) fn has_history_picker(&self) -> bool {
        self.nodes
            .values()
            .any(|node| history_picker(&node.data) && self.visible(node))
    }

    /// 严格匹配 OMP `reportSheetView` + `HotkeysSheet` 的关闭按钮层级：
    /// `overlay[role=omp.overlay.hotkeys] > col > row[role=omp.actions] > button[role=omp.btn, click=close]`。
    pub(crate) fn hotkeys_close_button(&self, node: &Node) -> bool {
        if node.data["k"] != "button"
            || node.data["p"]["role"] != "omp.btn"
            || node.data["p"]["actions"]["click"] != "close"
        {
            return false;
        }
        let Some(actions) = self.panel_parent(node) else {
            return false;
        };
        if actions.data["k"] != "row" || actions.data["p"]["role"] != "omp.actions" {
            return false;
        }
        let Some(body) = self.panel_parent(actions) else {
            return false;
        };
        if body.data["k"] != "col" {
            return false;
        }
        let Some(overlay) = self.panel_parent(body) else {
            return false;
        };
        hotkeys_sheet(&overlay.data) && self.visible(overlay)
    }

    /// `raw` 通道仅放行与当前挂载状态匹配的最小按键集合，防止任意按键穿透归属校验。
    fn raw_permitted(&self, raw: &str) -> bool {
        let hotkeys = self
            .nodes
            .values()
            .find(|node| hotkeys_sheet(&node.data) && self.visible(node));
        let history = self
            .nodes
            .values()
            .find(|node| history_picker(&node.data) && self.visible(node));
        if let Some(sheet) = hotkeys {
            return raw == "\x1b" && self.interactive(sheet);
        }
        if let Some(picker) = history {
            return self.interactive(picker) && is_history_raw_key(raw);
        }
        if raw == "\x12" {
            let model_open = self
                .nodes
                .values()
                .any(|node| model_picker(&node.data) && self.visible(node));
            return !model_open
                && self.nodes.values().any(|node| {
                    node.data["k"] == "editor"
                        && node.data["p"]["sendable"] == true
                        && self.interactive(node)
                });
        }
        false
    }

    pub(crate) fn panel_event(&self, event: &Value) -> Option<PanelAction> {
        if event["ev"] != "toggle" && event["ev"] != "action" {
            return None;
        }
        let action = self.panel_action(event["id"].as_str()?)?;
        (action.event(&self.id) == *event).then_some(action)
    }

    /// 文本流或时钟的无关补帧不能当作点击成功。撤下按钮或原位展开以实际节点为准。
    pub(crate) fn panel_resolved(&self, action: &PanelAction) -> bool {
        use PanelControl::*;
        let Some(node) = self.nodes.get(&action.id) else {
            return matches!(action.control, Dismiss | Resume | Cancel);
        };
        match action.control {
            Toggle { collapsed } => node.data["p"]["collapsed"] == !collapsed,
            Details { expanded } => self.panel_parent(node).is_some_and(|n| {
                n.data["p"]["role"] == "omp.errorBanner"
                    && n.data["p"]["align"] == if expanded { "center" } else { "start" }
            }),
            _ => false,
        }
    }

    fn permitted(&self, event: &Value, approval: &str, attached: bool) -> bool {
        let Some(node) = event["id"].as_str().and_then(|id| self.nodes.get(id)) else {
            return false;
        };
        let props = &node.data["p"];
        if !self.interactive(node) || (attached && event["ev"] != "send") {
            return false;
        }
        if event["ev"] == "toggle"
            || (event["ev"] == "action"
                && matches!(
                    event["act"].as_str(),
                    Some("details" | "dismiss" | "cancel" | "resume")
                ))
        {
            return approval.is_empty() && self.panel_event(event).is_some();
        }
        if self.blocking_panel() {
            return false;
        }
        let hotkeys_open = self.has_hotkeys_sheet();
        let history_open = self.has_history_picker();
        match event["ev"].as_str() {
            Some("send") if !hotkeys_open && !history_open => {
                approval.is_empty()
                    && node.data["k"] == "editor"
                    && props["sendable"] == true
                    && event["text"].as_str().is_some_and(|text| {
                        if attached {
                            text.trim().is_empty() || plain(text)
                        } else {
                            supported(text)
                        }
                    })
            }
            Some("edit") if approval.is_empty() && !hotkeys_open && !history_open => {
                node.data["k"] == "editor"
                    && props["sendable"] == true
                    && editor_edit(props["text"].as_str().unwrap_or_default(), event)
            }
            Some("undo") if approval.is_empty() && !hotkeys_open && !history_open => {
                node.data["k"] == "editor" && props["sendable"] == true
            }
            Some("select")
                if approval.is_empty() && !hotkeys_open && history_picker(&node.data) =>
            {
                event["item"]
                    .as_str()
                    .is_some_and(|item| history_item_allowed(props, item))
            }
            Some("activate")
                if approval.is_empty() && !hotkeys_open && history_picker(&node.data) =>
            {
                event["item"]
                    .as_str()
                    .is_some_and(|item| history_item_allowed(props, item))
            }
            Some("select" | "activate")
                if approval.is_empty()
                    && !hotkeys_open
                    && !history_open
                    && model_picker(&node.data) =>
            {
                event["item"].as_str().is_some_and(|id| {
                    id.starts_with("localtest/") && composer_events::picker_item(props, id).is_some()
                })
            }
            Some("action")
                if event["act"] == "confirm-level"
                    && approval.is_empty()
                    && !hotkeys_open
                    && !history_open
                    && model_picker(&node.data) =>
            {
                let Some((id, level)) = event["value"].as_str()
                    .and_then(|s| serde_json::from_str::<(String, String)>(s).ok())
                else {
                    return false;
                };
                id.starts_with("localtest/")
                    && props["selected"] == id
                    && props["level"]["detail"] == id
                    && composer_events::picker_item(props, &id).is_some()
                    && composer_events::has_step(props, &level)
            }
            Some("action") if event["act"] == "close" => {
                approval.is_empty()
                    && (self.hotkeys_close_button(node)
                        || (!hotkeys_open && history_picker(&node.data))
                        || (!hotkeys_open && !history_open && model_picker(&node.data)))
            }
            Some("action")
                if matches!(event["act"].as_str(), Some("insert" | "clear")) =>
            {
                approval.is_empty() && !hotkeys_open && history_picker(&node.data)
            }
            Some("action")
                if !hotkeys_open
                    && !history_open
                    && props["actions"]["click"] == event["act"] =>
            {
                match event["act"].as_str() {
                    Some("status.model") => {
                        approval.is_empty() && props["role"] == "omp.composer.model"
                    }
                    Some("interrupt") => matches!(
                        props["role"].as_str(),
                        Some("omp.composer.stop" | "omp.working.stop")
                    ),
                    Some("approve" | "deny") if !approval.is_empty() => {
                        let mut current = node;
                        while let Some(parent) = current.data["parent"]
                            .as_str()
                            .and_then(|p| self.nodes.get(p))
                        {
                            if parent.data["p"]["role"] == "omp.approval" {
                                return parent.data["id"]
                                    .as_str()
                                    .is_some_and(|path| path.rsplit('/').next() == Some(approval));
                            }
                            current = parent;
                        }
                        false
                    }
                    _ => false,
                }
            }
            _ => false,
        }
    }
}

#[cfg(test)]
#[path = "wire_tests.rs"]
mod tests;
