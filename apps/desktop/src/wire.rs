//! OMP TSP v1 的桌面端。只保存挂载树，不从屏幕文字推断模型状态或审批结论。
use omp_protocol::{
    ipc::valid_window_id,
    surface::{
        Node, Surface, accepts_input, malformed,
        mounted_panel::{PanelAction, PanelControl},
        string,
    },
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{self, Write};

const START: &[u8] = b"\x1b_tsp;";
const END: &[u8] = b"\x1b\\";
const MAX_PENDING_BYTES: usize = 8 * 1024 * 1024;
const MAX_CHUNK_BYTES: usize = 8 * 1024 * 1024;
const MAX_ACTIVE_CHUNKS: usize = 64;

#[path = "window_events.rs"]
mod window_events;

#[path = "composer_events.rs"]
mod composer_events;

#[path = "paste_events.rs"]
mod paste_events;

use composer_events::editor_edit;
pub(crate) use composer_events::{ComposerAction, ComposerReceipt};

pub(crate) enum Submitted<'a> {
    Legacy,
    Composer(ComposerAction<'a>),
}

struct BlobChunk {
    id: String,
    mime: String,
    data: String,
}

const KEEP_SETTLED_MAIN: usize = 128;
const EVICT_SETTLED_HIGH: usize = 160;
const GONE_BATCH_SIZE: usize = 256;

#[derive(Default)]
pub(crate) struct Wire {
    pending: Vec<u8>,
    chunks: HashMap<String, String>,
    blob_chunks: HashMap<String, BlobChunk>,
    image_blobs: Vec<Value>,
    surfaces: Vec<Surface>,
    setup: Option<String>,
    published: Option<u64>,
    changes: Vec<Value>,
    lost: Vec<String>,
    /// 各表面已驱逐顶层 `main` 块 -> 其后首个保留兄弟 ID（用于重映射在途帧）。
    evicted: HashMap<String, HashMap<String, Option<String>>>,
    /// 等待借当前有效 `grant` 以 `bound_header("e", grant)` 回传给 OMP 的 `gone` 批次。
    pending_gone: HashMap<String, Vec<String>>,
}

fn resolve_surviving_before(
    before: &str,
    evicted: &HashMap<String, Option<String>>,
) -> Option<String> {
    let mut cur = before;
    for _ in 0..=evicted.len() {
        let Some(next) = evicted.get(cur) else {
            return Some(cur.to_owned());
        };
        cur = next.as_deref()?;
    }
    None
}

/// 镜像 OMP `backend.ts#forget` 的在途帧收敛规则：跳过已驱逐节点操作，重映射 `before` 兄弟，
/// 若已驱逐的块因状态变更被 `add` 重建，则将其移出驱逐集合。
fn filter_evicted_op(
    op: &mut Value,
    evicted: &mut HashMap<String, Option<String>>,
    pending_gone: &mut Vec<String>,
) -> bool {
    if evicted.is_empty() {
        return true;
    }
    let Some(kind) = op[0].as_str() else {
        return true;
    };
    match kind {
        "del" | "settle" | "set" | "text" | "splice" => {
            if op[1].as_str().is_some_and(|id| evicted.contains_key(id)) {
                return false;
            }
        }
        "add" => {
            if op[2].as_str().is_some_and(|p| evicted.contains_key(p)) {
                return false;
            }
            if let Some(id) = op[1].as_str()
                && evicted.remove(id).is_some()
            {
                pending_gone.retain(|queued| queued != id);
            }
            if let Some(before) = op[3].as_str()
                && evicted.contains_key(before)
            {
                op[3] = match resolve_surviving_before(before, evicted) {
                    Some(next) => Value::String(next),
                    None => Value::Null,
                };
            }
        }
        "move" => {
            if op[1].as_str().is_some_and(|id| evicted.contains_key(id))
                || op[2].as_str().is_some_and(|p| evicted.contains_key(p))
            {
                return false;
            }
            if let Some(before) = op[3].as_str()
                && evicted.contains_key(before)
            {
                op[3] = match resolve_surviving_before(before, evicted) {
                    Some(next) => Value::String(next),
                    None => Value::Null,
                };
            }
        }
        _ => (),
    }
    true
}

pub(crate) fn packet(
    input: &mut (impl Write + ?Sized),
    header: &str,
    payload: &Value,
) -> io::Result<()> {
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
        if key == "window" && !valid_window_id(value) {
            return None;
        }
        header.push_str(&format!(";{key}={value}"));
    }
    Some(header)
}

pub(crate) fn bound_header_with_req(verb: &str, binding: &Value, req: &str) -> Option<String> {
    if req.is_empty()
        || !req
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    let mut header = bound_header(verb, binding)?;
    header.push_str(&format!(";req={req}"));
    Some(header)
}

impl Wire {
    fn image_chunk(
        chunks: &mut HashMap<String, BlobChunk>,
        images: &mut Vec<Value>,
        id: Option<&str>,
        mime: Option<&str>,
        chunk: Option<&str>,
        more: bool,
        body: &str,
    ) -> bool {
        let part = if let (Some(id), Some(mime)) = (id, mime) {
            if id.is_empty()
                || id.len() > 128
                || !matches!(
                    mime,
                    "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml"
                )
            {
                return false;
            }
            BlobChunk {
                id: id.into(),
                mime: mime.into(),
                data: String::new(),
            }
        } else {
            // TSP supplies blob metadata on the first APC chunk only.
            let Some(part) = chunk.and_then(|key| chunks.remove(key)) else {
                return false;
            };
            part
        };
        let mut part = part;
        let limit = if part.mime == "image/svg+xml" {
            256 * 1024
        } else {
            20usize * 1024 * 1024
        };
        if part.data.len().saturating_add(body.len()) > limit.div_ceil(3) * 4 {
            return false;
        }
        part.data.push_str(body);
        if more {
            if let Some(key) = chunk {
                if !chunks.contains_key(key) && chunks.len() >= MAX_ACTIVE_CHUNKS {
                    return false;
                }
                chunks.insert(key.to_owned(), part);
            }
            return false;
        }
        let mut value = json!({"id":part.id,"mime":part.mime});
        value["data"] = Value::String(part.data);
        images.push(value);
        true
    }

    /// 保留跨读取边界的 APC 和 UTF-8 字符。每个完整帧单独回执，窗口可合并重绘。
    pub(crate) fn feed(&mut self, bytes: &[u8], input: &mut impl Write) -> io::Result<bool> {
        if self.pending.len().saturating_add(bytes.len()) > MAX_PENDING_BYTES {
            return Err(malformed());
        }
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
            if !matches!(verb, "q" | "f" | "o" | "x" | "b") {
                continue;
            }
            let mut chunk = None;
            let mut more = false;
            let mut blob_id = None;
            let mut blob_mime = None;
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
                    "id" => blob_id = Some(value),
                    "mime" => blob_mime = Some(value),
                    _ => (),
                }
                body = rest;
            }
            if verb == "b" {
                changed |= Self::image_chunk(&mut self.blob_chunks, &mut self.image_blobs,
                    blob_id, blob_mime, chunk, more, body);
                continue;
            }
            let joined;
            if let Some(id) = chunk {
                let mut part = self.chunks.remove(id).unwrap_or_default();
                if part.len().saturating_add(body.len()) > MAX_CHUNK_BYTES {
                    return Err(malformed());
                }
                part.push_str(body);
                if more {
                    if self.chunks.len() >= MAX_ACTIVE_CHUNKS {
                        return Err(malformed());
                    }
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
                            "r":"hello","v":1,"term":"omp-bot","features":["settle","blobs"],
                            "credits":12,"cols":132,"dark":false,
                            "kinds":["col","row","text","md","editor","button","kbd","tool","overlay","card","list","item","picker","rule","section","table","spacer","image","attachment"]
                        }),
                    )?,
                    Some("blobs") => packet(input, "r", &json!({"r":"blobs","have":[]}))?,
                    _ => (),
                },
                "o" | "x" => {
                    let id = string(&data["id"])?;
                    self.lost.retain(|v| v != id);
                    self.evicted.remove(id);
                    self.pending_gone.remove(id);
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
                    let sf = string(&data["sf"])?.to_owned();
                    // 请求新表面时旧增量可能已在管道内。不接收也不确认。
                    if self.lost.iter().any(|id| id == &sf) {
                        continue;
                    }
                    let s = data["s"].as_u64().ok_or_else(malformed)?;
                    let active = self.surfaces.last().is_some_and(|v| v.id == sf);
                    let can_evict = active && self.setup.as_deref() != Some(sf.as_str());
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
                    let raw_ops = data["ops"]
                        .as_array_mut()
                        .ok_or_else(malformed)?
                        .drain(..)
                        .collect::<Vec<_>>();
                    let mut kept_ops = if active && self.published.is_some() {
                        Vec::with_capacity(raw_ops.len())
                    } else {
                        Vec::new()
                    };
                    let evicted_map = self.evicted.entry(sf.to_owned()).or_default();
                    let gone_queue = self.pending_gone.entry(sf.to_owned()).or_default();
                    for mut op in raw_ops {
                        if can_evict && !filter_evicted_op(&mut op, evicted_map, gone_queue) {
                            continue;
                        }
                        surface.apply(&op)?;
                        if active && self.published.is_some() {
                            kept_ops.push(op);
                        }
                    }
                    surface.last = Some(s);
                    packet(input, "e", &json!({"ev":"ack","sf":sf,"s":s}))?;
                    if can_evict {
                        let evicted_now =
                            surface.evict_settled_main(KEEP_SETTLED_MAIN, EVICT_SETTLED_HIGH);
                        for (id, next_surviving) in evicted_now {
                            evicted_map.insert(id.clone(), next_surviving);
                            gone_queue.push(id.clone());
                            if self.published.is_some() {
                                kept_ops.push(json!(["del", id]));
                            }
                        }
                    }
                    if evicted_map.is_empty() {
                        self.evicted.remove(&sf);
                    }
                    if gone_queue.is_empty() {
                        self.pending_gone.remove(&sf);
                    }
                    if !active {
                        surface.effects.clear();
                    } else if self.published.is_some() {
                        self.changes.append(&mut kept_ops);
                    }
                    changed = true;
                }
                _ => unreachable!(),
            }
        }
        self.pending.drain(..used);
        Ok(changed)
    }

    pub(crate) fn has_pending_gone(&self) -> bool {
        self.lost.is_empty()
            && !self.in_setup()
            && self
                .surface()
                .is_some_and(|s| self.pending_gone.contains_key(&s.id))
    }

    pub(crate) fn flush_gone(
        &mut self,
        grant: &Value,
        input: &mut (impl Write + ?Sized),
    ) -> io::Result<()> {
        if !self.lost.is_empty() || self.in_setup() {
            return Ok(());
        }
        let Some(sf) = self.surface().map(|s| s.id.clone()) else {
            return Ok(());
        };
        let Some(ids) = self.pending_gone.remove(&sf) else {
            return Ok(());
        };
        if ids.is_empty() {
            return Ok(());
        }
        let Some(header) = bound_header("e", grant) else {
            self.pending_gone.insert(sf, ids);
            return Ok(());
        };
        for chunk in ids.chunks(GONE_BATCH_SIZE) {
            packet(input, &header, &json!({"ev":"gone","sf":sf,"ids":chunk}))?;
        }
        Ok(())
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
        let window = binding["window"]
            .as_str()
            .filter(|w| valid_window_id(w))
            .unwrap_or("main");
        let mut result = json!({"window":window,"binding":binding,"sf":surface.id,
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
        if !self.image_blobs.is_empty() {
            result["image_blobs"] = Value::Array(std::mem::take(&mut self.image_blobs));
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
        Ok(self
            .submit_with_files(intent, binding, input, "")?
            .is_some())
    }

    pub(crate) fn accepts_files(&self, event: &Value, binding: &Value) -> bool {
        self.surface().is_some_and(|surface| {
            !surface.suspended
                && event["sf"] == surface.id
                && surface.permitted(
                    &json!({"ev":"send","id":event["id"],"text":"file"}),
                    binding["approval"].as_str().unwrap_or("invalid"),
                    true,
                )
        })
    }

    /// attachments::Files 独占生成附件引用；用户正文不能自带类似引用。
    pub(crate) fn submit_with_files(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
        refs: &str,
    ) -> io::Result<Option<Submitted<'_>>> {
        self.submit_rendered_files(intent, binding, input, refs, None)
    }

    pub(crate) fn submit_rendered_files(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
        refs: &str,
        rendered: Option<&str>,
    ) -> io::Result<Option<Submitted<'_>>> {
        self.submit_rendered_files_with_req(intent, binding, input, refs, rendered, None)
    }

    pub(crate) fn submit_rendered_files_with_req(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
        refs: &str,
        rendered: Option<&str>,
        req: Option<&str>,
    ) -> io::Result<Option<Submitted<'_>>> {
        let captured = &intent["binding"];
        let event = &intent["event"];
        let Some(surface) = self.surface() else {
            return Ok(None);
        };
        let valid_win = matches!(
            (captured["window"].as_str(), intent["window"].as_str()),
            (Some(cw), Some(iw)) if cw == iw && valid_window_id(cw)
        );
        if captured != binding
            || !valid_win
            || event["sf"] != surface.id
            || intent.get("level").is_some()
        {
            return Ok(None);
        }
        let build_header = |verb: &str| match req {
            Some(id) => bound_header_with_req(verb, captured, id),
            None => bound_header(verb, captured),
        };
        let Some(header) = build_header("e") else {
            return Ok(None);
        };
        if intent.get("composer").is_some() {
            if captured["approval"] != "" || !refs.is_empty() || !intent["files"].is_null() {
                return Ok(None);
            }
            let Some(action) = composer_events::composer_action(surface, intent) else {
                return Ok(None);
            };
            if event["ev"] == "raw" {
                let Some(raw_header) = build_header("raw") else {
                    return Ok(None);
                };
                packet(input, &raw_header, &event["raw"])?;
            } else {
                packet(input, &header, event)?;
            }
            return Ok(Some(Submitted::Composer(action)));
        }
        let count = event.as_object().map_or(0, |fields| fields.len());
        if refs.is_empty() && count == 3 && window_events::window_event(surface, event, captured) {
            packet(input, &header, event)?;
            return Ok(Some(Submitted::Legacy));
        }
        if refs.is_empty() && count == 3 && event["ev"] == "raw" {
            if surface.suspended || captured["approval"] != "" || surface.blocking_panel() {
                return Ok(None);
            }
            let Some(raw) = event["raw"].as_str() else {
                return Ok(None);
            };
            if !surface.raw_permitted(raw) {
                return Ok(None);
            }
            let Some(raw_header) = build_header("raw") else {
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
            event["text"] = if let Some(body) = rendered {
                body.into()
            } else if text.trim().is_empty() {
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
        || side_prompt(text)
        || queue_prompt(text)
        || exit(text)
        || matches!(text, "/new" | "/hotkeys")
        || text
            .strip_prefix("/resume ")
            .is_some_and(crate::sessions::valid)
}

pub(crate) fn side_prompt(text: &str) -> bool {
    text == "/btw"
        || text.strip_prefix("/btw ").is_some_and(plain)
        || text
            .strip_prefix('?')
            .is_some_and(|body| !body.starts_with('?') && plain(body))
}

pub(crate) fn queue_prompt(text: &str) -> bool {
    ["/queue ", "=>", "->"]
        .iter()
        .any(|prefix| text.strip_prefix(prefix).is_some_and(plain))
}

/// 普通正文不能凭空创建文件授权或调用命令。
pub(crate) fn plain(text: &str) -> bool {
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

pub(crate) trait SurfaceExt {
    fn has_hotkeys_sheet(&self) -> bool;
    fn has_history_picker(&self) -> bool;
    fn hotkeys_close_button(&self, node: &Node) -> bool;
    fn raw_permitted(&self, raw: &str) -> bool;
    fn panel_event(&self, event: &Value) -> Option<PanelAction>;
    fn panel_resolved(&self, action: &PanelAction) -> bool;
    fn permitted(&self, event: &Value, approval: &str, attached: bool) -> bool;
}

impl SurfaceExt for Surface {
    fn has_hotkeys_sheet(&self) -> bool {
        self.nodes
            .values()
            .any(|node| hotkeys_sheet(&node.data) && self.visible(node))
    }

    fn has_history_picker(&self) -> bool {
        self.nodes
            .values()
            .any(|node| history_picker(&node.data) && self.visible(node))
    }

    /// 严格匹配 OMP `reportSheetView` + `HotkeysSheet` 的关闭按钮层级：
    /// `overlay[role=omp.overlay.hotkeys] > col > row[role=omp.actions] > button[role=omp.btn, click=close]`。
    fn hotkeys_close_button(&self, node: &Node) -> bool {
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

    fn panel_event(&self, event: &Value) -> Option<PanelAction> {
        if event["ev"] != "toggle" && event["ev"] != "action" {
            return None;
        }
        let action = self.panel_action(event["id"].as_str()?)?;
        (action.event(&self.id) == *event).then_some(action)
    }

    /// 文本流或时钟的无关补帧不能当作点击成功。撤下按钮或原位展开以实际节点为准。
    fn panel_resolved(&self, action: &PanelAction) -> bool {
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
                        paste_events::projection(text)
                            && if attached {
                                text.trim().is_empty()
                                    || plain(text)
                                    || side_prompt(text)
                                    || queue_prompt(text)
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
                    id.starts_with("localtest/")
                        && composer_events::picker_item(props, id).is_some()
                })
            }
            Some("action")
                if event["act"] == "confirm-level"
                    && approval.is_empty()
                    && !hotkeys_open
                    && !history_open
                    && model_picker(&node.data) =>
            {
                let Some((id, level)) = event["value"]
                    .as_str()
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
            Some("action") if matches!(event["act"].as_str(), Some("insert" | "clear")) => {
                approval.is_empty() && !hotkeys_open && history_picker(&node.data)
            }
            Some("action")
                if !hotkeys_open && !history_open && props["actions"]["click"] == event["act"] =>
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
