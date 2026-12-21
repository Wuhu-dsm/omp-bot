//! 同时供 OMP 入口和 Rune 窗口使用的 TSP 挂载树。初次绑定后只传变动操作。
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io;

#[path = "mounted_panel.rs"]
pub(crate) mod mounted_panel;

#[derive(Clone, Debug, Default)]
pub(crate) struct Surface {
    pub(crate) id: String,
    pub(crate) last: Option<u64>,
    pub(crate) nodes: HashMap<String, Node>,
    pub(crate) suspended: bool,
    /// 当前批的原始 TSP 操作。只投递一次，不作为下次重绑的状态。
    pub(crate) effects: Vec<Value>,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Node {
    pub(crate) data: Value,
    children: Vec<String>,
}

pub(crate) fn malformed() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "OMP 表面数据无效")
}

pub(crate) fn string(v: &Value) -> io::Result<&str> {
    v.as_str().ok_or_else(malformed)
}

/// disabled 也可携带文字原因。只有未设置或显式 false 才表示解除限制。
pub(crate) fn accepts_input(props: &Value) -> bool {
    ["hidden", "readonly", "busy", "disabled"]
        .into_iter()
        .all(|key| props[key].is_null() || props[key] == false)
}

/// 窗口按投影行查找祖先，写入端按原始挂载树查找。两端共用判定。
pub(crate) fn path_allows<'a>(
    node: &'a Value,
    lookup: impl Fn(&str) -> Option<&'a Value>,
    allows: fn(&Value) -> bool,
) -> bool {
    let mut current = Some(node);
    while let Some(entry) = current {
        if !allows(&entry["p"]) {
            return false;
        }
        current = entry["parent"].as_str().and_then(&lookup);
    }
    true
}

impl Surface {
    pub(crate) fn interactive(&self, node: &Node) -> bool {
        path_allows(
            &node.data,
            |id| Some(&self.nodes.get(id)?.data),
            accepts_input,
        )
    }

    pub(crate) fn new(id: &str) -> Self {
        Self {
            id: id.into(),
            last: None,
            nodes: HashMap::from([(id.into(), Node::default())]),
            ..Self::default()
        }
    }

    /// 旧回放的快照没有序号，不会接收增量。产品管道只接受有序、同一表面的更新。
    #[allow(dead_code)] // 由窗口和跨端单测调用
    pub(crate) fn update<'a>(&'a mut self, msg: &'a Value) -> io::Result<Vec<&'a Value>> {
        match self.apply_packet(msg)? {
            Some(rows) => Ok(rows.iter().collect()),
            None => Ok(self.rows()),
        }
    }

    /// Apply the same ordered packet before an incremental client projects its changed rows.
    fn apply_packet<'a>(&mut self, msg: &'a Value) -> io::Result<Option<&'a [Value]>> {
        self.effects.clear();
        let sf = string(&msg["sf"])?;
        match msg["op"].as_str() {
            Some("bind") => {
                let rows = msg["nodes"].as_array().ok_or_else(malformed)?;
                *self = Self::new(sf);
                let Some(seq) = msg["s"].as_u64() else {
                    return Ok(Some(rows));
                };
                if let Some(value) = msg.get("suspended") {
                    self.suspended = value.as_bool().ok_or_else(malformed)?;
                }
                for row in rows {
                    self.mount(row, string(&row["parent"])?, None)?;
                    if row["settled"] == true {
                        self.nodes.get_mut(string(&row["id"])?).unwrap().data["settled"] =
                            true.into();
                    }
                }
                if let Some(effects) = msg.get("effects") {
                    for op in effects.as_array().ok_or_else(malformed)? {
                        self.effect(op)?;
                    }
                }
                self.last = Some(seq);
            }
            Some("patch") => {
                let seq = msg["s"].as_u64().ok_or_else(malformed)?;
                let base = msg["from"].as_u64().ok_or_else(malformed)?;
                let ops = msg["ops"].as_array().ok_or_else(malformed)?;
                if self.id != sf
                    || self.last != Some(base)
                    || seq < base
                    || (seq == base && !ops.is_empty())
                {
                    return Err(malformed());
                }
                for op in ops {
                    self.apply(op)?;
                }
                self.last = Some(seq);
            }
            _ => return Err(malformed()),
        }
        Ok(None)
    }

    #[allow(dead_code)] // Used by the Rune client, not the bridge.
    pub(crate) fn apply_patch(&mut self, msg: &Value) -> io::Result<()> {
        if msg["op"] != "patch" {
            return Err(malformed());
        }
        self.apply_packet(msg).map(drop)
    }

    pub(crate) fn rows(&self) -> Vec<&Value> {
        if self.nodes.is_empty() {
            return Vec::new();
        }
        let mut rows = Vec::with_capacity(self.nodes.len().saturating_sub(1));
        self.walk(&self.id, &mut rows);
        rows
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
        if self.nodes.contains_key(id) {
            return Err(malformed());
        }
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
            self.effects.retain(|op| op[1] != id);
            for child in old.children {
                self.remove(&child);
            }
        }
    }

    /// settle 是稳定历史块的保留提示。子树变化后要等 OMP 再次确认。
    fn invalidate(&mut self, id: &str) {
        let mut current = Some(id.to_owned());
        while let Some(next) = current {
            let Some(node) = self.nodes.get_mut(&next) else {
                break;
            };
            if let Some(fields) = node.data.as_object_mut() {
                fields.remove("settled");
            }
            current = node.data["parent"].as_str().map(str::to_owned);
        }
    }

    fn effect(&mut self, op: &Value) -> io::Result<()> {
        let kind = string(&op[0])?;
        let len = op.as_array().ok_or_else(malformed)?.len();
        if kind != "focus" || !op[1].is_null() {
            let node = self.nodes.get(string(&op[1])?).ok_or_else(malformed)?;
            if kind == "focus" && !matches!(node.data["k"].as_str(), Some("input" | "editor")) {
                return Err(malformed());
            }
        }
        match (kind, len, op[2].as_str()) {
            ("focus", 2, _)
            | ("reveal", 3, Some("start" | "end" | "nearest"))
            | (
                "scroll",
                3,
                Some("line-up" | "line-down" | "page-up" | "page-down" | "start" | "end"),
            ) => (),
            _ => return Err(malformed()),
        }
        if !self.suspended {
            self.effects.push(op.clone());
        }
        Ok(())
    }

    pub(crate) fn apply(&mut self, op: &Value) -> io::Result<()> {
        let kind = string(&op[0])?;
        let len = op.as_array().ok_or_else(malformed)?.len();
        match (kind, len) {
            ("focus" | "reveal" | "scroll", _) => return self.effect(op),
            ("suspend" | "resume", 1) => {
                self.suspended = kind == "suspend";
                if self.suspended {
                    self.effects.clear();
                }
                return Ok(());
            }
            ("add", 5) if op[1] == op[4]["id"] && (op[3].is_null() || op[3].is_string()) => {
                let parent = string(&op[2])?;
                self.invalidate(parent);
                return self.mount(&op[4], parent, op[3].as_str());
            }
            ("move", 4) if op[3].is_null() || op[3].is_string() => {
                let mut next = Some(string(&op[2])?);
                while let Some(parent) = next {
                    if op[1] == parent {
                        return Err(malformed());
                    }
                    next = self.nodes.get(parent).ok_or_else(malformed)?.data["parent"].as_str();
                }
                self.invalidate(string(&op[2])?);
            }
            ("settle" | "del", 2) | ("set", 3) | ("text", 4) | ("splice", 5) => (),
            _ => return Err(malformed()),
        }
        let id = string(&op[1])?;
        if id == self.id {
            return Err(malformed());
        }
        if kind == "settle" {
            self.nodes.get_mut(id).ok_or_else(malformed)?.data["settled"] = true.into();
            return Ok(());
        }
        self.invalidate(id);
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
