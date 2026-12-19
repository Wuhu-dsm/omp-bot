//! OMP TSP v1 的桌面端。只保存挂载树，不从屏幕文字推断模型状态或审批结论。
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{self, Write};

const START: &[u8] = b"\x1b_tsp;";
const END: &[u8] = b"\x1b\\";

#[derive(Default)]
pub(crate) struct Wire {
    pending: Vec<u8>,
    chunks: HashMap<String, String>,
    surfaces: Vec<Surface>,
}

struct Surface {
    id: String,
    last: Option<u64>,
    nodes: HashMap<String, Node>,
}

#[derive(Default)]
struct Node {
    data: Value,
    children: Vec<String>,
}

fn malformed() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "OMP 表面数据无效")
}

fn string(v: &Value) -> io::Result<&str> {
    v.as_str().ok_or_else(malformed)
}

fn packet(input: &mut impl Write, header: &str, payload: &Value) -> io::Result<()> {
    input.write_all(format!("\x1b_tsp;{header};{payload}\x1b\\").as_bytes())?;
    input.flush()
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
            let data: Value = serde_json::from_str(body)?;
            match verb {
                "q" => match data["q"].as_str() {
                    Some("hello") => packet(
                        input,
                        "r",
                        &json!({
                            "r":"hello","v":1,"term":"omp-bot","features":["settle"],
                            "credits":12,"cols":132,"dark":false,
                            "kinds":["col","row","text","md","editor","button","kbd","tool","overlay","card","list"]
                        }),
                    )?,
                    Some("blobs") => packet(input, "r", &json!({"r":"blobs","have":[]}))?,
                    _ => (),
                },
                "o" | "x" => {
                    let id = string(&data["id"])?;
                    self.surfaces.retain(|s| s.id != id);
                    if verb == "o" {
                        self.surfaces.push(Surface {
                            id: id.into(),
                            last: None,
                            nodes: HashMap::from([(id.into(), Node::default())]),
                        });
                    }
                    changed = true;
                }
                "f" => {
                    let sf = string(&data["sf"])?;
                    let s = data["s"].as_u64().ok_or_else(malformed)?;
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
                    changed = true;
                }
                _ => unreachable!(),
            }
        }
        self.pending.drain(..used);
        Ok(changed)
    }

    pub(crate) fn view(&self, binding: &Value) -> Option<Value> {
        let surface = self.surfaces.last()?;
        surface.last?;
        let mut nodes = Vec::new();
        surface.walk(&surface.id, &mut nodes);
        Some(
            json!({"op":"bind","window":"main","binding":binding,"sf":surface.id,
            "nodes":nodes,"sync_draft":false}),
        )
    }

    /// 授权来自意图产生时的窗口。只比较当前值，不改签，不重送未知结果。
    pub(crate) fn submit(
        &self,
        intent: &Value,
        binding: &Value,
        input: &mut impl Write,
    ) -> io::Result<bool> {
        let captured = &intent["binding"];
        let event = &intent["event"];
        let Some(surface) = self.surfaces.last() else {
            return Ok(false);
        };
        if captured != binding
            || captured["window"] != "main"
            || intent["window"] != "main"
            || event["sf"] != surface.id
            || !event["target"].is_null()
        {
            return Ok(false);
        }
        let mut header = String::from("e");
        for key in ["host", "root", "window", "epoch", "approval"] {
            let Some(value) = captured[key].as_str() else {
                return Ok(false);
            };
            if (key != "approval" && value.is_empty()) || value.contains([';', '\x1b', '\r', '\n'])
            {
                return Ok(false);
            }
            header.push_str(&format!(";{key}={value}"));
        }
        if !surface.permitted(event, string(&captured["approval"])?) {
            return Ok(false);
        }
        packet(input, &header, event)?;
        Ok(true)
    }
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

impl Surface {
    fn permitted(&self, event: &Value, approval: &str) -> bool {
        let Some(node) = event["id"].as_str().and_then(|id| self.nodes.get(id)) else {
            return false;
        };
        let props = &node.data["p"];
        match event["ev"].as_str() {
            Some("send") => {
                approval.is_empty()
                    && node.data["k"] == "editor"
                    && props["sendable"] == true
                    && event["text"].as_str().is_some_and(plain)
            }
            Some("action") if props["actions"]["click"] == event["act"] => {
                match event["act"].as_str() {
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

    fn walk<'a>(&'a self, parent: &str, out: &mut Vec<&'a Value>) {
        for id in &self.nodes[parent].children {
            out.push(&self.nodes[id].data);
            self.walk(id, out);
        }
    }

    fn insert(&mut self, id: &str, parent: &str, before: Option<&str>) -> io::Result<()> {
        let children = &mut self.nodes.get_mut(parent).ok_or_else(malformed)?.children;
        let at = match before {
            Some(next) => children
                .iter()
                .position(|item| item == next)
                .ok_or_else(malformed)?,
            None => children.len(),
        };
        children.insert(at, id.into());
        Ok(())
    }

    fn mount(&mut self, node: &Value, parent: &str, before: Option<&str>) -> io::Result<()> {
        let id = string(&node["id"])?;
        self.insert(id, parent, before)?;
        let mut data = json!({"id":id,"k":string(&node["k"])?,"parent":parent,"p":{}});
        if node["p"].is_object() {
            data["p"] = node["p"].clone();
        }
        self.nodes.insert(
            id.into(),
            Node {
                data,
                children: Vec::new(),
            },
        );
        for child in node["c"].as_array().into_iter().flatten() {
            self.mount(child, id, None)?;
        }
        Ok(())
    }

    fn remove(&mut self, id: &str) {
        if let Some(old) = self.nodes.remove(id) {
            for child in old.children {
                self.remove(&child);
            }
        }
    }

    fn apply(&mut self, op: &Value) -> io::Result<()> {
        let kind = string(&op[0])?;
        match kind {
            "settle" | "focus" | "reveal" | "scroll" | "suspend" | "resume" => return Ok(()),
            "add" => return self.mount(&op[4], string(&op[2])?, op[3].as_str()),
            _ => (),
        }
        let id = string(&op[1])?;
        let node = self.nodes.get_mut(id).ok_or_else(malformed)?;
        let props = &mut node.data["p"];
        match kind {
            "move" | "del" => {
                let parent = string(&node.data["parent"])?.to_owned();
                self.nodes
                    .get_mut(&parent)
                    .ok_or_else(malformed)?
                    .children
                    .retain(|other| other != id);
                if kind == "del" {
                    self.remove(id);
                } else {
                    self.insert(id, string(&op[2])?, op[3].as_str())?;
                    self.nodes.get_mut(id).unwrap().data["parent"] = op[2].clone();
                }
            }
            "set" => {
                let target = props.as_object_mut().ok_or_else(malformed)?;
                for (key, value) in op[2].as_object().ok_or_else(malformed)? {
                    if value.is_null() {
                        target.remove(key);
                    } else {
                        target.insert(key.clone(), value.clone());
                    }
                }
            }
            "text" if op[2] == "replace" => props["text"] = string(&op[3])?.into(),
            "text" if op[2] == "append" => {
                let suffix = string(&op[3])?;
                if let Value::String(text) = &mut props["text"] {
                    text.push_str(suffix);
                } else {
                    props["text"] = suffix.into();
                }
            }
            "splice" => {
                // TSP 的索引按 UTF-16 单元计，包括中文和表情。
                let mut units: Vec<_> = props["text"]
                    .as_str()
                    .unwrap_or_default()
                    .encode_utf16()
                    .collect();
                let at = op[2].as_u64().ok_or_else(malformed)? as usize;
                let count = op[3].as_u64().ok_or_else(malformed)? as usize;
                let end = at
                    .checked_add(count)
                    .filter(|n| *n <= units.len())
                    .ok_or_else(malformed)?;
                units.splice(at..end, string(&op[4])?.encode_utf16());
                props["text"] = String::from_utf16(&units).map_err(|_| malformed())?.into();
            }
            _ => return Err(malformed()),
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "wire_tests.rs"]
mod tests;
