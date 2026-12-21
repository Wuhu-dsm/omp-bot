//! 同时供 OMP 入口和 Rune 窗口使用的 TSP 挂载树。初次绑定后只传变动操作。
pub use crate::mounted_panel;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io;

pub const KEEP_SETTLED_MAIN: usize = 128;
pub const EVICT_SETTLED_HIGH: usize = 160;
pub const GONE_BATCH_SIZE: usize = 256;
const MAX_EVICTED_TOP: usize = 4096;
const MAX_EVICTED_DESCENDANTS: usize = 16384;
const MAX_CHAIN_WALK: usize = 64;

#[derive(Clone, Debug)]
struct EvictedEntry {
    next: Option<String>,
    prompts: usize,
}

#[derive(Clone, Debug, Default)]
struct Eviction {
    top: HashMap<String, EvictedEntry>,
    top_order: VecDeque<String>,
    descendants: HashSet<String>,
    desc_order: VecDeque<String>,
    pending_gone: Vec<String>,
}

impl Eviction {
    fn record_top(&mut self, id: String, next: Option<String>, prompts: usize) {
        if !self.top.contains_key(&id) {
            self.top_order.push_back(id.clone());
        }
        self.top.insert(id, EvictedEntry { next, prompts });
        while self.top_order.len() > MAX_EVICTED_TOP {
            if let Some(old) = self.top_order.pop_front() {
                self.top.remove(&old);
            }
        }
    }

    fn record_descendant(&mut self, id: String) {
        if self.descendants.insert(id.clone()) {
            self.desc_order.push_back(id);
            while self.desc_order.len() > MAX_EVICTED_DESCENDANTS {
                if let Some(old) = self.desc_order.pop_front() {
                    self.descendants.remove(&old);
                }
            }
        }
    }

    fn contains(&self, id: &str) -> bool {
        self.top.contains_key(id) || self.descendants.contains(id)
    }

    fn resolve_before(&mut self, before: &str, nodes: &HashMap<String, Node>) -> Option<String> {
        let mut visited = Vec::new();
        let mut cur = before.to_owned();
        let resolved = loop {
            if visited.len() >= MAX_CHAIN_WALK {
                break None;
            }
            let Some(entry) = self.top.get(&cur) else {
                break nodes.contains_key(&cur).then_some(cur);
            };
            visited.push(cur.clone());
            match &entry.next {
                Some(next) => cur = next.clone(),
                None => break None,
            }
        };
        for id in visited {
            if let Some(entry) = self.top.get_mut(&id) {
                entry.next = resolved.clone();
            }
        }
        resolved
    }
}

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
    eviction: Option<Box<Eviction>>,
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
        if let Some(ev) = &mut self.eviction {
            ev.descendants.remove(id);
        }
        for child in node["c"].as_array().into_iter().flatten() {
            self.mount(child, id, None)?;
        }
        Ok(())
    }

    fn collect_descendants(&self, id: &str, out: &mut Vec<String>) {
        if let Some(node) = self.nodes.get(id) {
            for child in &node.children {
                out.push(child.clone());
                self.collect_descendants(child, out);
            }
        }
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

    /// 镜像 OMP `backend.ts#forget` 的在途帧收敛规则：跳过已驱逐节点及子孙操作，
    /// 重映射 `before` 兄弟，并在被驱逐的顶层块因状态变更被 `add` 重建时扣除原 `evicted_prompts`。
    /// 返回 `Ok(true)` 表示已应用，`Ok(false)` 表示被驱逐集合安全跳过。
    pub fn apply_with_eviction(&mut self, op: &mut Value) -> io::Result<bool> {
        if let Some(ev) = self.eviction.as_deref_mut()
            && let Some(kind) = op[0].as_str()
        {
            match kind {
                "del" | "settle" | "set" | "text" | "splice" => {
                    if op[1].as_str().is_some_and(|id| ev.contains(id)) {
                        return Ok(false);
                    }
                }
                "add" => {
                    if op[2].as_str().is_some_and(|p| ev.contains(p)) {
                        return Ok(false);
                    }
                    if let Some(id) = op[1].as_str()
                        && let Some(entry) = ev.top.remove(id)
                    {
                        self.evicted_prompts = self.evicted_prompts.saturating_sub(entry.prompts);
                        ev.pending_gone.retain(|queued| queued != id);
                    }
                    if let Some(before) = op[3].as_str()
                        && ev.top.contains_key(before)
                    {
                        op[3] = match ev.resolve_before(before, &self.nodes) {
                            Some(next) => Value::String(next),
                            None => Value::Null,
                        };
                    }
                }
                "move" => {
                    if op[1].as_str().is_some_and(|id| ev.contains(id))
                        || op[2].as_str().is_some_and(|p| ev.contains(p))
                    {
                        return Ok(false);
                    }
                    if let Some(before) = op[3].as_str()
                        && ev.top.contains_key(before)
                    {
                        op[3] = match ev.resolve_before(before, &self.nodes) {
                            Some(next) => Value::String(next),
                            None => Value::Null,
                        };
                    }
                }
                _ => (),
            }
        }
        self.apply(op)?;
        Ok(true)
    }

    /// 驱逐最早已 `settle` 的 `main` 顶层块，并记录有界在途映射、子孙集合与待发送 `gone` 队列。
    pub fn evict_settled_main_queued(&mut self, keep: usize, high_water: usize) -> Vec<String> {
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
        let drop_set: HashSet<&str> = evicted_rev.iter().map(|(id, _)| id.as_str()).collect();
        if let Some(main) = self.nodes.get_mut("main") {
            main.children.retain(|id| !drop_set.contains(id.as_str()));
        }
        let mut records = Vec::with_capacity(evicted_rev.len());
        let mut descendants = Vec::new();
        let mut ids = Vec::with_capacity(evicted_rev.len());
        for (id, next) in evicted_rev {
            let prompts = self.count_role_in_subtree(&id, "omp.user");
            self.collect_descendants(&id, &mut descendants);
            self.evicted_prompts += prompts;
            self.remove(&id);
            ids.push(id.clone());
            records.push((id, next, prompts));
        }
        let ev = self.eviction.get_or_insert_with(Box::default);
        for (id, next, prompts) in records {
            ev.record_top(id.clone(), next, prompts);
            ev.pending_gone.push(id);
        }
        for desc in descendants {
            ev.record_descendant(desc);
        }
        ids
    }

    pub fn has_pending_gone(&self) -> bool {
        self.eviction
            .as_deref()
            .is_some_and(|ev| !ev.pending_gone.is_empty())
    }

    pub fn take_pending_gone_chunks(&mut self, batch_size: usize) -> Vec<Vec<String>> {
        let Some(ev) = self.eviction.as_deref_mut() else {
            return Vec::new();
        };
        if ev.pending_gone.is_empty() {
            return Vec::new();
        }
        let ids = std::mem::take(&mut ev.pending_gone);
        ids.chunks(batch_size.max(1)).map(<[String]>::to_vec).collect()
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

    #[test]
    fn readd_decrements_evicted_prompts_and_descendants_are_filtered_and_bounded() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        for i in 1..=3 {
            let id = format!("m{i}");
            surface.apply(&json!(["add",id,"main",null,{"id":id,"k":"card","p":{"role":"omp.user"},"c":[
                {"id":format!("{id}/t"),"k":"md","p":{"text":format!("msg {i}")}}
            ]}]))?;
            surface.apply(&json!(["settle", id]))?;
        }
        let evicted = surface.evict_settled_main_queued(1, 2);
        assert_eq!(evicted, vec!["m1".to_owned(), "m2".to_owned()]);
        assert_eq!(surface.evicted_prompts, 2);
        assert_eq!(surface.prompt_count(), 3);
        assert!(surface.has_pending_gone());

        // Descendant ops targeting evicted m1/t are skipped safely without error.
        assert!(!surface.apply_with_eviction(&mut json!(["set","m1/t",{"text":"stale"}]))?);
        assert!(!surface.apply_with_eviction(&mut json!(["add","new-child","m1/t",null,{"id":"new-child","k":"text","p":{}}]))?);

        // Re-adding evicted m1 decrements evicted_prompts instead of double counting.
        assert!(surface.apply_with_eviction(&mut json!(["add","m1","main",null,{"id":"m1","k":"card","p":{"role":"omp.user"},"c":[
            {"id":"m1/t","k":"md","p":{"text":"updated"}}
        ]}]))?);
        assert_eq!(surface.evicted_prompts, 1);
        assert_eq!(surface.prompt_count(), 3);
        // Re-mounted child is no longer filtered as an evicted descendant.
        assert!(surface.apply_with_eviction(&mut json!(["set","m1/t",{"text":"live"}]))?);
        assert_eq!(surface.nodes["m1/t"].data["p"]["text"], "live");
        let chunks = surface.take_pending_gone_chunks(GONE_BATCH_SIZE);
        assert_eq!(chunks, vec![vec!["m2".to_owned()]]);
        assert!(!surface.has_pending_gone());

        // FIFO cap bounds eviction metadata and dangling `before` resolves to None.
        let mut ev = Eviction::default();
        for i in 0..(MAX_EVICTED_TOP + 10) {
            let id = format!("k{i}");
            let next = Some(format!("k{}", i + 1));
            ev.record_top(id, next, 0);
        }
        assert_eq!(ev.top.len(), MAX_EVICTED_TOP);
        assert_eq!(ev.resolve_before(&format!("k{}", MAX_EVICTED_TOP + 9), &surface.nodes), None);
        for i in 0..(MAX_EVICTED_DESCENDANTS + 10) {
            ev.record_descendant(format!("d{i}"));
        }
        assert_eq!(ev.descendants.len(), MAX_EVICTED_DESCENDANTS);
        Ok(())
    }
}
