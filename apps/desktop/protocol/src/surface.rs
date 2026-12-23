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

#[derive(Clone, Debug)]
struct EvictedEntry {
    next: Option<String>,
    prompts: usize,
}

#[derive(Clone, Debug, Default)]
struct Eviction {
    top: HashMap<String, EvictedEntry>,
    top_order: VecDeque<String>,
    descendants: HashMap<String, u64>,
    desc_order: VecDeque<(String, u64)>,
    next_desc_gen: u64,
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

    fn remove_top(&mut self, id: &str) -> Option<EvictedEntry> {
        let entry = self.top.remove(id)?;
        self.top_order.retain(|queued| queued != id);
        Some(entry)
    }

    fn record_descendant(&mut self, id: String) {
        let generation = self.next_desc_gen;
        self.next_desc_gen = self.next_desc_gen.wrapping_add(1);
        self.descendants.insert(id.clone(), generation);
        self.desc_order.push_back((id, generation));
        while self.descendants.len() > MAX_EVICTED_DESCENDANTS {
            let Some((old, old_gen)) = self.desc_order.pop_front() else {
                break;
            };
            if self.descendants.get(&old) == Some(&old_gen) {
                self.descendants.remove(&old);
            }
        }
        if self.desc_order.len() > MAX_EVICTED_DESCENDANTS.saturating_mul(2) {
            self.desc_order
                .retain(|(k, g)| self.descendants.get(k) == Some(g));
        }
    }

    fn contains(&self, id: &str) -> bool {
        self.top.contains_key(id) || self.descendants.contains_key(id)
    }

    fn trace_before(
        &self,
        before: &str,
        nodes: &HashMap<String, Node>,
    ) -> (Option<String>, Vec<String>) {
        let mut visited = Vec::new();
        let mut seen = HashSet::new();
        let mut cur = before;
        let resolved = loop {
            let Some(entry) = self.top.get(cur) else {
                break nodes.contains_key(cur).then(|| cur.to_owned());
            };
            if !seen.insert(cur) {
                break None;
            }
            visited.push(cur.to_owned());
            match entry.next.as_deref() {
                Some(next) => cur = next,
                None => break None,
            }
        };
        (resolved, visited)
    }

    fn compress_before(&mut self, visited: Vec<String>, resolved: Option<&String>) {
        for id in visited {
            if let Some(entry) = self.top.get_mut(&id) {
                entry.next = resolved.cloned();
            }
        }
    }

    #[cfg(test)]
    fn resolve_before(&mut self, before: &str, nodes: &HashMap<String, Node>) -> Option<String> {
        let (resolved, visited) = self.trace_before(before, nodes);
        self.compress_before(visited, resolved.as_ref());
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

    /// 镜像 OMP `backend.ts#forget` 的在途帧收敛规则：跳过已驱逐节点及子孙操作，
    /// 重映射 `before` 兄弟，并在被驱逐的顶层块因状态变更被 `add` 重建时扣除原 `evicted_prompts`。
    /// 仅在 `self.apply(op)` 成功后提交驱逐元数据与 `op[3]` 改写。
    /// 返回 `Ok(true)` 表示已应用，`Ok(false)` 表示被驱逐集合安全跳过。
    pub fn apply_with_eviction(&mut self, op: &mut Value) -> io::Result<bool> {
        let mut readd_id = None;
        let mut remapped_before = None;
        if let Some(ev) = self.eviction.as_deref()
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
                    readd_id = op[1]
                        .as_str()
                        .filter(|id| ev.top.contains_key(*id))
                        .map(str::to_owned);
                    remapped_before = op[3]
                        .as_str()
                        .filter(|before| ev.top.contains_key(*before))
                        .map(|before| ev.trace_before(before, &self.nodes));
                }
                "move" => {
                    if op[1].as_str().is_some_and(|id| ev.contains(id))
                        || op[2].as_str().is_some_and(|p| ev.contains(p))
                    {
                        return Ok(false);
                    }
                    remapped_before = op[3]
                        .as_str()
                        .filter(|before| ev.top.contains_key(*before))
                        .map(|before| ev.trace_before(before, &self.nodes));
                }
                _ => (),
            }
        }
        let orig_before = remapped_before.as_ref().map(|(resolved, _)| {
            let next = resolved.clone().map_or(Value::Null, Value::String);
            std::mem::replace(&mut op[3], next)
        });
        if let Err(err) = self.apply(op) {
            if let Some(orig) = orig_before {
                op[3] = orig;
            }
            return Err(err);
        }
        if let Some(ev) = self.eviction.as_deref_mut() {
            if let Some(id) = readd_id
                && let Some(entry) = ev.remove_top(&id)
            {
                self.evicted_prompts = self.evicted_prompts.saturating_sub(entry.prompts);
                ev.pending_gone.retain(|queued| queued != &id);
            }
            if let Some((resolved, visited)) = remapped_before {
                ev.compress_before(visited, resolved.as_ref());
            }
        }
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
        assert!(surface.evict_settled_main_queued(2, 5).is_empty());
        // high_water=4 evicts first 3 settled (m1,m2,m4) and keeps m5,m6 + unsettled m3.
        let evicted = surface.evict_settled_main_queued(2, 4);
        assert_eq!(evicted, vec!["m1", "m2", "m4"]);
        let ev = surface.eviction.as_deref().unwrap();
        assert_eq!(ev.top["m1"].next.as_deref(), Some("m3"));
        assert_eq!(ev.top["m2"].next.as_deref(), Some("m3"));
        assert_eq!(ev.top["m4"].next.as_deref(), Some("m5"));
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
        assert!(synth.evict_settled_main_queued(0, 0).is_empty());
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

    #[test]
    fn reevicted_top_id_does_not_drop_live_entry_from_stale_queue_slot() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        surface.apply(&json!(["add","m1","main",null,{"id":"m1","k":"card","p":{"role":"omp.user"}}]))?;
        surface.apply(&json!(["settle","m1"]))?;
        surface.apply(&json!(["add","m2","main",null,{"id":"m2","k":"card","p":{"role":"omp.assistant"}}]))?;
        surface.apply(&json!(["settle","m2"]))?;
        surface.evict_settled_main_queued(1, 1);
        assert_eq!(surface.evicted_prompts, 1);

        // Re-add m1, then evict m1 a second time.
        surface.apply_with_eviction(&mut json!(["add","m1","main","m2",{"id":"m1","k":"card","p":{"role":"omp.user"}}]))?;
        surface.apply(&json!(["settle","m1"]))?;
        surface.evict_settled_main_queued(1, 1);

        let ev = surface.eviction.as_deref_mut().unwrap();
        // Fill past MAX_EVICTED_TOP - 1 so the stale m1 queue slot reaches the front and pops.
        for i in 0..(MAX_EVICTED_TOP - 1) {
            ev.record_top(format!("f{i}"), None, 0);
        }
        assert!(ev.top.contains_key("m1"), "stale top_order slot must not evict live m1");
        assert_eq!(ev.top.len(), MAX_EVICTED_TOP);
        assert_eq!(ev.top_order.len(), ev.top.len());
        Ok(())
    }

    #[test]
    fn reevicted_descendant_does_not_drop_live_entry_from_stale_queue_slot() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        surface.apply(&json!(["add","m1","main",null,{"id":"m1","k":"card","p":{"role":"omp.user"},"c":[
            {"id":"m1/t","k":"md","p":{"text":"v1"}}
        ]}]))?;
        surface.apply(&json!(["settle","m1"]))?;
        surface.apply(&json!(["add","m2","main",null,{"id":"m2","k":"card","p":{"role":"omp.assistant"}}]))?;
        surface.apply(&json!(["settle","m2"]))?;
        surface.evict_settled_main_queued(1, 1);

        // Re-mount m1/t via re-add, then evict m1 (and m1/t) a second time.
        surface.apply_with_eviction(&mut json!(["add","m1","main","m2",{"id":"m1","k":"card","p":{"role":"omp.user"},"c":[
            {"id":"m1/t","k":"md","p":{"text":"v2"}}
        ]}]))?;
        surface.apply(&json!(["settle","m1"]))?;
        surface.evict_settled_main_queued(1, 1);

        let ev = surface.eviction.as_deref_mut().unwrap();
        for i in 0..(MAX_EVICTED_DESCENDANTS - 1) {
            ev.record_descendant(format!("fd{i}"));
        }
        assert!(ev.contains("m1/t"), "stale desc_order slot must not evict live m1/t");
        assert_eq!(ev.descendants.len(), MAX_EVICTED_DESCENDANTS);
        Ok(())
    }

    #[test]
    fn resolve_before_handles_long_chains_and_cycles_without_breaking_links() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        surface.apply(&json!(["add","live","main",null,{"id":"live","k":"card","p":{}}]))?;
        let mut ev = Eviction::default();
        let chain_len = 80;
        for i in 0..chain_len {
            let next = if i + 1 == chain_len {
                "live".to_owned()
            } else {
                format!("c{}", i + 1)
            };
            ev.record_top(format!("c{i}"), Some(next), 0);
        }
        assert_eq!(ev.resolve_before("c0", &surface.nodes), Some("live".into()));
        assert_eq!(ev.top["c0"].next.as_deref(), Some("live"));
        assert_eq!(ev.top["c1"].next.as_deref(), Some("live"));

        // Cycles terminate cleanly and resolve to None.
        ev.record_top("loop-a".into(), Some("loop-b".into()), 0);
        ev.record_top("loop-b".into(), Some("loop-a".into()), 0);
        assert_eq!(ev.resolve_before("loop-a", &surface.nodes), None);
        assert_eq!(ev.top["loop-a"].next, None);
        assert_eq!(ev.top["loop-b"].next, None);
        Ok(())
    }

    #[test]
    fn failed_apply_with_eviction_leaves_eviction_state_and_op_unchanged() -> io::Result<()> {
        let mut surface = Surface::new("s:1");
        surface.apply(&json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}]))?;
        surface.apply(&json!(["add","m1","main",null,{"id":"m1","k":"card","p":{"role":"omp.user"}}]))?;
        surface.apply(&json!(["settle","m1"]))?;
        surface.apply(&json!(["add","m2","main",null,{"id":"m2","k":"card","p":{"role":"omp.assistant"}}]))?;
        surface.apply(&json!(["settle","m2"]))?;
        surface.apply(&json!(["add","m3","main",null,{"id":"m3","k":"card","p":{"role":"omp.assistant"}}]))?;
        surface.apply(&json!(["settle","m3"]))?;
        surface.evict_settled_main_queued(1, 2);
        // m1 -> m3, m2 -> m3 evicted; m3 survives.
        assert_eq!(surface.evicted_prompts, 1);
        // Point m1 -> m2 -> m3 so premature path compression on error would be observable.
        surface.eviction.as_deref_mut().unwrap().top.get_mut("m1").unwrap().next =
            Some("m2".to_owned());

        // Malformed add targeting evicted m1 with remapped before=m1 must not mutate state.
        let mut bad_add = json!(["add", "m1", "main", "m1", {"id": "wrong", "k": "card", "p": {}}]);
        assert!(surface.apply_with_eviction(&mut bad_add).is_err());
        assert_eq!(bad_add[3], "m1");
        assert_eq!(surface.evicted_prompts, 1);
        let ev = surface.eviction.as_deref().unwrap();
        assert!(ev.top.contains_key("m1"));
        assert!(ev.top_order.iter().any(|id| id == "m1"));
        assert_eq!(ev.top["m1"].next.as_deref(), Some("m2"));
        assert!(ev.pending_gone.iter().any(|id| id == "m1"));

        // Malformed move with evicted before=m1 and missing target id must not mutate op[3] or links.
        let mut bad_move = json!(["move", "missing", "main", "m1"]);
        assert!(surface.apply_with_eviction(&mut bad_move).is_err());
        assert_eq!(bad_move[3], "m1");
        assert_eq!(surface.eviction.as_deref().unwrap().top["m1"].next.as_deref(), Some("m2"));
        Ok(())
    }
}
