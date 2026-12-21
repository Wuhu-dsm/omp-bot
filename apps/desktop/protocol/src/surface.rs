//! 同时供 OMP 入口和 Rune 窗口使用的 TSP 挂载树。初次绑定后只传变动操作。
pub use crate::mounted_panel;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io;

#[derive(Clone, Debug, Default)]
pub struct Surface {
    pub id: String,
    pub last: Option<u64>,
    pub nodes: HashMap<String, Node>,
    pub suspended: bool,
    /// 当前批的原始 TSP 操作。只投递一次，不作为下次重绑的状态。
    pub effects: Vec<Value>,
    /// 已从本地挂载树驱逐的 `omp.user` 节点数，保证 `prompt_count()` 精确且只扫描保留窗口。
    pub evicted_prompts: usize,
}

#[derive(Clone, Debug, Default)]
pub struct Node {
    pub data: Value,
    children: Vec<String>,
}

pub fn malformed() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "OMP 表面数据无效")
}

pub fn string(v: &Value) -> io::Result<&str> {
    v.as_str().ok_or_else(malformed)
}

/// disabled 也可携带文字原因。只有未设置或显式 false 才表示解除限制。
pub fn accepts_input(props: &Value) -> bool {
    ["hidden", "readonly", "busy", "disabled"]
        .into_iter()
        .all(|key| props[key].is_null() || props[key] == false)
}

/// 窗口按投影行查找祖先，写入端按原始挂载树查找。两端共用判定。
pub fn path_allows<'a>(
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
    pub fn interactive(&self, node: &Node) -> bool {
        path_allows(
            &node.data,
            |id| Some(&self.nodes.get(id)?.data),
            accepts_input,
        )
    }

    pub fn new(id: &str) -> Self {
        Self {
            id: id.into(),
            last: None,
            nodes: HashMap::from([(id.into(), Node::default())]),
            ..Self::default()
        }
    }

    /// 旧回放的快照没有序号，不会接收增量。产品管道只接受有序、同一表面的更新。
    pub fn update<'a>(&'a mut self, msg: &'a Value) -> io::Result<Vec<&'a Value>> {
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

    pub fn apply_patch(&mut self, msg: &Value) -> io::Result<()> {
        if msg["op"] != "patch" {
            return Err(malformed());
        }
        self.apply_packet(msg).map(drop)
    }

    pub fn rows(&self) -> Vec<&Value> {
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

    pub fn prompt_count(&self) -> usize {
        self.evicted_prompts
            + self
                .nodes
                .values()
                .filter(|n| n.data["p"]["role"] == "omp.user")
                .count()
    }

    fn count_role_in_subtree(&self, id: &str, role: &str) -> usize {
        let Some(node) = self.nodes.get(id) else {
            return 0;
        };
        let self_hit = usize::from(node.data["p"]["role"] == role);
        self_hit
            + node
                .children
                .iter()
                .map(|child| self.count_role_in_subtree(child, role))
                .sum::<usize>()
    }

    /// 驱逐 `main` 下最早已 `settle` 的顶层历史块，仅保留最新 `keep` 个。
    /// 返回 `(被驱逐节点 ID, 其后首个保留兄弟 ID)`，供上游 `gone` 与在途帧重映射使用。
    pub fn evict_settled_main(
        &mut self,
        keep: usize,
        high_water: usize,
    ) -> Vec<(String, Option<String>)> {
        if self.id == "main" {
            return Vec::new();
        }
        let Some(main) = self.nodes.get("main") else {
            return Vec::new();
        };
        let flags: Vec<(String, bool)> = main
            .children
            .iter()
            .map(|id| {
                let settled = self
                    .nodes
                    .get(id)
                    .is_some_and(|n| n.data["settled"] == true);
                (id.clone(), settled)
            })
            .collect();
        let settled_count = flags.iter().filter(|(_, s)| *s).count();
        if settled_count <= high_water {
            return Vec::new();
        }
        let mut remaining_evict = settled_count.saturating_sub(keep);
        let mut mark_evict = Vec::with_capacity(flags.len());
        for (_, settled) in &flags {
            if *settled && remaining_evict > 0 {
                remaining_evict -= 1;
                mark_evict.push(true);
            } else {
                mark_evict.push(false);
            }
        }
        let mut next_surviving: Option<String> = None;
        let mut evicted_rev = Vec::new();
        for ((id, _), drop_it) in flags.iter().zip(mark_evict.iter()).rev() {
            if *drop_it {
                evicted_rev.push((id.clone(), next_surviving.clone()));
            } else {
                next_surviving = Some(id.clone());
            }
        }
        evicted_rev.reverse();
        let drop_set: std::collections::HashSet<&str> =
            evicted_rev.iter().map(|(id, _)| id.as_str()).collect();
        if let Some(main) = self.nodes.get_mut("main") {
            main.children.retain(|id| !drop_set.contains(id.as_str()));
        }
        for (id, _) in &evicted_rev {
            self.evicted_prompts += self.count_role_in_subtree(id, "omp.user");
            self.remove(id);
        }
        evicted_rev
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

    pub fn apply(&mut self, op: &Value) -> io::Result<()> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evict_settled_main_keeps_tail_unsettled_and_prompt_count() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        for i in 1..=6 {
            let id = format!("m{i}");
            let role = if i % 2 == 1 { "omp.user" } else { "omp.assistant" };
            surface.apply(&json!(["add",id,"main",null,{"id":id,"k":"card","p":{"role":role},"c":[
                {"id":format!("{id}/t"),"k":"md","p":{"text":format!("msg {i}")}}
            ]}]))?;
            if i != 3 {
                surface.apply(&json!(["settle", id]))?;
            }
        }
        // Only 5 settled (m1,m2,m4,m5,m6); high_water=5 does not evict yet.
        assert!(surface.evict_settled_main(2, 5).is_empty());
        // high_water=4 evicts first 3 settled (m1,m2,m4) and keeps m5,m6 + unsettled m3.
        let evicted = surface.evict_settled_main(2, 4);
        assert_eq!(
            evicted,
            vec![
                ("m1".into(), Some("m3".into())),
                ("m2".into(), Some("m3".into())),
                ("m4".into(), Some("m5".into())),
            ]
        );
        assert_eq!(surface.evicted_prompts, 1);
        assert_eq!(surface.prompt_count(), 3);
        assert!(!surface.nodes.contains_key("m1"));
        assert!(!surface.nodes.contains_key("m1/t"));
        assert!(surface.nodes.contains_key("m3"));
        assert!(surface.nodes.contains_key("m5"));
        assert!(surface.nodes.contains_key("m6"));
        // Synthetic root named "main" is never evicted.
        let mut synth = Surface::new("main");
        synth.apply(&json!(["add","main","main",null,{"id":"x","k":"md","p":{}}])).ok();
        assert!(synth.evict_settled_main(0, 0).is_empty());
        Ok(())
    }
}
