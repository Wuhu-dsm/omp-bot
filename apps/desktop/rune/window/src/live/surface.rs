//! 根据当前表面的语义角色排版，动作标识始终使用上游原值。只保留正在显示的内容。
use super::State;
use crate::mounted::{accepts_input, path_allows};
mod effects;
pub(super) use effects::apply;
mod messages;
mod panels;
mod reading;
pub(crate) use panels::{editor_blocked, notices, panel_key, pause_bar, resume_button};
#[cfg(all(test, feature = "snapshot"))]
mod message_tests;
#[cfg(all(test, feature = "snapshot"))]
mod panel_tests;
pub(crate) use reading::render;
use rune::{Mark, MarkRange, TextEdit};
use rune_conversation::replay::offset;

use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Timeline {
    rows: Vec<Line>,
    reveal_end: Option<usize>,
    chips: Vec<String>,
    draft_chips: Vec<(String, String)>,
    panels: panels::Panels,
}

pub(crate) fn draft_chips(s: &State) -> &[(String, String)] {
    &s.live.timeline.draft_chips
}

enum Line {
    User(String, String),
    Answer(String),
    Item(String, String),
    Message(messages::Message),
}

fn role(node: &Value) -> &str {
    node["p"]["role"].as_str().unwrap_or("")
}

fn span_text(p: &Value) -> String {
    p["spans"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| {
            if span["href"].is_string() {
                Some("〔图片〕")
            } else {
                span["t"].as_str()
            }
        })
        .collect()
}

fn status(v: &Value) -> &'static str {
    match v.as_str() {
        Some("running" | "pending") => "进行中",
        Some("done" | "success" | "complete" | "completed") => "已完成",
        Some("error" | "failed") => "未成功",
        Some("cancelled" | "canceled" | "aborted") => "已取消",
        _ => "工具调用",
    }
}

/// 只使用上游给出的图片原子范围。显示标签不写回 OMP，不从正文识别图标。
fn compose(props: &Value) -> TextEdit {
    let text = props["text"].as_str().unwrap_or_default();
    let mut rendered = String::new();
    let mut marks = Vec::new();
    let mut cursor = 0;
    for item in props["decor"].as_array().into_iter().flatten() {
        let atom = &item["richAtom"];
        if item["atom"] == true
            && atom["type"] == "image"
            && let (Some(from), Some(to), Some(n)) = (
                item["from"].as_u64(),
                item["to"].as_u64(),
                atom["n"].as_u64(),
            )
            && let (Ok(start), Ok(end)) = (offset(text, from), offset(text, to))
            && cursor <= start
            && start < end
        {
            rendered.push_str(&text[cursor..start]);
            let begin = rendered.len();
            rendered.push_str(&format!("图片 {n}"));
            marks.push(MarkRange::new(
                begin..rendered.len(),
                Mark::Pill(text[start..end].into()),
            ));
            cursor = end;
        }
    }
    rendered.push_str(&text[cursor..]);
    let mut edit = TextEdit::new(rendered);
    if !marks.is_empty() {
        edit.set_marks(marks);
    }
    edit
}

/// 原子随 Rune 的原生编辑一起移动或删除。仅在提交及比较宿主回显时还原。
pub(crate) fn original(edit: &TextEdit) -> String {
    let mut text = String::new();
    let mut cursor = 0;
    for (range, original) in edit.pills() {
        text.push_str(&edit.text[cursor..range.start]);
        text.push_str(original);
        cursor = range.end;
    }
    text.push_str(&edit.text[cursor..]);
    text
}

/// 只从上游的节点角色和动作字段获取语义，绝不按回复顺序判断作者。
pub(super) fn bind(s: &mut State, message: &Value) -> std::io::Result<effects::Targets> {
    let mut targets = effects::Targets::requested(message);
    let nodes = s.live.tree.update(message)?;
    if s.live.client
        && let Some(next) = message["binding"]["root"].as_str()
        && !s.ui.current.is_empty()
        && s.ui.current != next
    {
        // 仅暂存仍在输入框里的视图草稿。历史、已发送命令和文件选择不随草稿转移。
        if !s.draft.text.is_empty()
            && !s.draft.is_composing()
            && !matches!(s.draft.text.trim(), "/new" | "/quit" | "/q" | "/exit")
            && !s.draft.text.starts_with("/resume ")
        {
            s.ui.drafts
                .insert(s.ui.current.clone(), std::mem::take(&mut s.draft));
        }
        s.draft = s.ui.drafts.remove(next).unwrap_or_default();
    }
    s.ui.bind(message);
    s.live.guide = None;
    let binding = &message["binding"];
    let current = &s.live.binding;
    let input_changed = current != binding;
    if ["host", "root", "window", "epoch"]
        .iter()
        .any(|&k| current[k] != binding[k])
    {
        s.live.agents = Default::default();
    }
    if input_changed || s.live.surface != message["sf"] || message["op"] == "bind" {
        s.controls.completion_pointer = Default::default();
        s.controls.pressed_item = None;
        s.controls.highlighted = 0;
        s.controls.completion_hidden = false;
        s.controls.model_highlight = None;
        s.controls.model_effort = None;
        s.controls.model_plot = false;
        s.live.completing = None;
    }
    if input_changed
        || (s.live.surface != message["sf"] && matches!(s.intent, Some(crate::Intent::Panel(_))))
    {
        s.controls.pending_picker = None;
        s.live.edit_waiting = false;
        s.live.completing = None;
        s.live.refused_edit = None;
        s.choice = Default::default();
        s.live.awaiting = false;
        s.intent = None;
    }
    let by_id: HashMap<_, _> = nodes
        .iter()
        .copied()
        .filter_map(|n| Some((n["id"].as_str()?, n)))
        .collect();
    let ancestor = |node: &Value, choices: &[&str]| {
        let mut next = node["parent"].as_str();
        while let Some(item) = next.and_then(|id| by_id.get(id)) {
            if choices.contains(&role(item)) {
                return Some(*item);
            }
            next = item["parent"].as_str();
        }
        None
    };
    let old_picker = s.ui.model_picker.take();
    let old_props = s.ui.model_props.take();
    s.ui.model_chart = None;
    s.ui.models.clone_from(&s.ui.available_models);
    let previous = s.ui.mention.take();
    s.ui.completion = None;
    s.ui.suggestions.clear();
    s.ui.ghost.clear();
    s.ui.context = None;
    s.ui.context_label.clear();
    s.ui.context_limit.clear();
    let mut data = Timeline::default();
    let mut sample = json!({"actions":{}});
    let mut model_trigger = false;
    let mut editor = Value::Null;
    let mut draft = &Value::Null;
    let mut tool = None;
    let mut consumed = 0;
    for (index, &n) in nodes.iter().enumerate() {
        if index < consumed {
            continue;
        }
        let first = data.rows.len();
        let p = &n["p"];
        let interactive = || path_allows(n, |id| by_id.get(id).copied(), accepts_input);
        let visible = || path_allows(n, |id| by_id.get(id).copied(), |p| p["hidden"] != true);
        if role(n) == "omp.composer.chip"
            || s.live.client
                && (matches!(
                    role(n),
                    "omp.advisor"
                        | "omp.skill"
                        | "omp.notice.info"
                        | "omp.error"
                        | "omp.errorBanner"
                        | "omp.overlay.pause"
                        | "omp.overlay.hotkeys"
                        | "omp.hook.loader"
                        | "omp.toast.status"
                ) || (n["k"] == "picker" && p["noun"] == "prompts"))
        {
            // rows() 保证先序。只收本节点的子树，不能把标题、链接或提示词当普通消息再次显示。
            let mut end = index + 1;
            while let Some(next) = nodes.get(end) {
                let mut current = next["parent"].as_str();
                while current.is_some() && current != n["id"].as_str() {
                    current = current
                        .and_then(|id| by_id.get(id))
                        .and_then(|v| v["parent"].as_str());
                }
                if current.is_none() {
                    break;
                }
                end += 1;
            }
            consumed = end;
            if !visible() {
                continue;
            }
            let group = &nodes[index..end];
            if role(n) == "omp.composer.chip" {
                if ancestor(n, &["omp.composer.chips"]).is_some()
                    && ancestor(n, &["omp.editor", "omp.user", "omp.assistant"]).map(role)
                        == Some("omp.editor")
                {
                    data.draft_chips.extend(messages::chip(group));
                } else if p["kind"] == "image" {
                    data.chips.push("已附加图片".into());
                }
            } else if let Some(row) = messages::project(group) {
                data.rows.push(row);
                for &child in group {
                    targets.remember(child, &by_id, first..data.rows.len());
                }
            } else {
                data.panels.project(group);
            }
            continue;
        }
        let text = p["text"].as_str().unwrap_or("");
        if n["k"] == "editor" && p["sendable"] == true && interactive() {
            editor = n["id"].clone();
            if let Some(composer) = ancestor(n, &["omp.editor"]) {
                sample["actions"]["dismiss-ghost"] = composer["id"].clone();
                if let Some(menu) = composer["p"]["actions"]["menu"].as_array() {
                    for item in menu {
                        if let Some(act @ ("history-previous" | "history-next")) = item.as_str() {
                            sample["actions"][act] = composer["id"].clone();
                        }
                    }
                }
            }
            text.clone_into(&mut s.ui.editor_text);
            s.ui.editor_cursor = p["cursor"].as_u64().unwrap_or_default() as usize;
            draft = p;
        }
        if n["k"] == "effort"
            && (role(n) == "omp.composer.model.effort"
                || ancestor(n, &["omp.composer.effort"]).is_some())
            && visible()
        {
            sample["model_effort"] = p["level"].clone();
        }
        if n["k"] == "picker"
            && role(n) == "omp.mention-picker"
            && p["modal"] == false
            && interactive()
        {
            super::composer::mentions(&mut s.ui, n);
            if previous
                .as_ref()
                .is_none_or(|old| old["selected"] != p["selected"] || old["query"] != p["query"])
            {
                s.controls.highlighted = p["items"]
                    .as_array()
                    .and_then(|items| items.iter().position(|item| p["selected"] == item["id"]))
                    .unwrap_or_default();
            }
        }
        if n["k"] == "chart"
            && p["kind"] == "scatter"
            && p["frontier"] == "up-left"
            && s.ui
                .model_picker
                .as_deref()
                .is_some_and(|id| n["parent"] == id)
            && visible()
        {
            s.ui.model_chart = Some(p.clone());
        }
        if n["k"] == "picker" && p["noun"] == "models" {
            if interactive() {
                super::composer::picker(&mut s.ui, n);
            } else {
                sample["model_blocked"] = true.into();
            }
        }
        if n["k"] == "list" && ancestor(n, &["omp.autocomplete"]).is_some() && interactive() {
            s.ui.completion = n["id"].as_str().map(String::from);
        }
        if n["k"] == "item" && s.ui.completion.is_some() && interactive() {
            super::composer::completion(&mut s.ui, n);
        }
        if n["k"] == "md" && !text.is_empty() {
            match ancestor(
                n,
                &[
                    "omp.user",
                    "omp.assistant",
                    "omp.thinking",
                    "omp.thinking.live",
                    "omp.thinking.extension",
                ],
            )
            .map(role)
            {
                Some("omp.user") => data
                    .rows
                    .push(Line::User(n["id"].as_str().unwrap().into(), text.into())),
                Some("omp.assistant") => data.rows.push(Line::Answer(text.into())),
                Some("omp.thinking.live") => {
                    data.rows.push(Line::Item("思考中".into(), String::new()))
                }
                _ => (),
            }
        }
        if n["k"] == "tool" {
            let name = p["name"]
                .as_str()
                .or_else(|| role(n).strip_prefix("omp.tool."))
                .unwrap_or("工具");
            let target = p["target"].as_str().unwrap_or("");
            data.rows.push(Line::Item(
                format!("{name} · {}", status(&p["status"])),
                target.into(),
            ));
            if p["status"] == "running" {
                tool = Some((name, target));
            }
        }
        match role(n) {
            "omp.composer.context" => {
                s.ui.context = p["value"].as_f64().map(|v| v.clamp(0., 1.) as f32);
                p["label"]
                    .as_str()
                    .unwrap_or_default()
                    .clone_into(&mut s.ui.context_label);
                if let Some(total) = p["total"].as_str() {
                    total.clone_into(&mut s.ui.context_limit);
                } else if let Some(total) = p["total"].as_array() {
                    s.ui.context_limit = total.iter().filter_map(|i| i["t"].as_str()).collect();
                }
            }
            "omp.composer.model" if p["actions"]["click"] == "status.model" => {
                model_trigger = true;
                if interactive() {
                    sample["actions"]["status.model"] = n["id"].clone();
                }
            }
            "omp.composer.stop" | "omp.working.stop"
                if (s.live.local || s.live.client)
                    && p["actions"]["click"] == "interrupt"
                    && visible() =>
            {
                if !interactive() {
                    // 暂时失效的停止按钮不能变成可发送草稿的按钮。
                    sample["stop_blocked"] = true.into();
                } else if role(n) == "omp.composer.stop" || sample["actions"]["stop"].is_null() {
                    sample["actions"]["stop"] = n["id"].clone();
                }
            }
            "omp.assistant.abort" if s.live.client => data
                .rows
                .push(Line::Item("已停止生成".into(), String::new())),
            "omp.fleet.receipt" => data.rows.push(Line::Item(
                format!("后台任务 · {}", status(&p["status"])),
                p["ref"].as_str().unwrap_or("").into(),
            )),
            "omp.approval.title" => sample["name"] = text.into(),
            _ => {}
        }
        if p["spans"]
            .as_array()
            .is_some_and(|a| a.iter().any(|v| v["href"].is_string()))
            && ancestor(n, &["omp.user", "omp.assistant", "omp.tool.bash"]).is_none()
        {
            data.chips.push(format!("排队中 · {}", span_text(p)));
        }
        if let Some(act @ ("approve" | "deny")) = p["actions"]["click"].as_str()
            && let Some(request) = ancestor(n, &["omp.approval"])
            && (!s.live.client
                || binding["approval"].as_str().is_some_and(|token| {
                    !token.is_empty()
                        && request["id"]
                            .as_str()
                            .is_some_and(|id| id.rsplit('/').next() == Some(token))
                }))
            && interactive()
        {
            sample["actions"][act] = n["id"].clone();
        }
        if first < data.rows.len() {
            targets.remember(n, &by_id, first..data.rows.len());
        }
    }
    if let Some((name, target)) = tool {
        sample["file"] = target.into();
        sample["prompt"] = if name == "write" && !target.is_empty() {
            format!("允许写入 {target} 吗？")
        } else {
            format!("允许执行 {name} 吗？")
        }
        .into();
    }
    if model_trigger && sample["actions"]["status.model"].is_null() {
        sample["model_blocked"] = true.into();
    }
    // 同一个原生草稿回显不应重建 TextEdit，避免清掉组合输入、选区和撤销栈。
    if !s.live.client
        && (input_changed || message["sync_draft"] == true)
        && (!editor.is_null() || current["root"] != binding["root"])
        && !s.draft.is_composing()
        && original(&s.draft) != draft["text"].as_str().unwrap_or_default()
    {
        s.draft = compose(draft);
    }
    if s.ui.completion.is_none()
        && !s.ui.editor_text.trim_start().starts_with('/')
        && let Some(ghost) = draft["ghost"].as_str()
        && !(ghost.ends_with(" more")
            && ghost
                .trim_start()
                .get(..4)
                .is_some_and(|s| s.eq_ignore_ascii_case("tab ")))
    {
        ghost.clone_into(&mut s.ui.ghost);
    }
    let reply = (message["sync_draft"] == true && s.live.client && s.live.completing.is_some())
        .then(|| draft.clone());
    if (data.panels.blocking() && s.live.tree.blocking_panel()) || data.panels.overlay_open() {
        editor = Value::Null;
        sample["actions"] = json!({});
        sample["model_blocked"] = true.into();
        s.ui.model_picker = None;
    }
    s.show_approval =
        sample["actions"]["deny"].is_string() || sample["actions"]["approve"].is_string();
    s.read_only = s.live.tree.suspended
        || binding["window"] != s.live.key
        || (s.live.client
            && !s.show_approval
            && binding["approval"]
                .as_str()
                .is_some_and(|id| !id.is_empty()))
        || (!s.show_approval
            && editor.is_null()
            && sample["actions"]["stop"].is_null()
            && !data.panels.present()
            && !data.rows.iter().any(|l| matches!(l, Line::Message(_))));
    if editor.is_null() {
        s.ui.suggestions.clear();
        s.ui.completion = None;
        s.ui.mention = None;
        s.ui.editor_text.clear();
        s.ui.editor_cursor = 0;
        s.ui.ghost.clear();
    }
    if old_picker != s.ui.model_picker
        || old_props.as_ref().map(|p| &p["level"]) != s.ui.model_props.as_ref().map(|p| &p["level"])
    {
        s.controls.model_effort = None;
    }
    if editor != s.live.editor {
        s.controls.completion_pointer = Default::default();
        s.controls.pressed_item = None;
    }
    if let Some(crate::Intent::Panel(target)) = s.intent.as_ref()
        && !s.live.awaiting
        && s.live.tree.panel_action(&target.id).as_ref() != Some(target)
    {
        s.intent = None;
    }
    if s.live.tree.suspended {
        s.intent = None;
        s.live.completing = None;
        s.live.edit_waiting = false;
    }
    s.live.editor = editor;
    if let Some(reply) = reply {
        super::composer::accept(s, &reply);
    }
    s.live.binding = binding.clone();
    s.live.surface = message["sf"].clone();
    if s.ui.last_title.is_empty()
        && let Some(Line::User(_, text)) = data.rows.iter().find(|r| matches!(r, Line::User(..)))
    {
        s.ui.last_title = text
            .lines()
            .next()
            .unwrap_or_default()
            .chars()
            .take(80)
            .collect();
    }
    s.live.timeline = data;
    s.sample = sample;
    Ok(targets)
}

impl Timeline {
    pub(super) fn search(&self, query: &str) -> Option<(String, String)> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return None;
        }
        self.rows.iter().enumerate().find_map(|(i, line)| {
            let (Line::User(_, body) | Line::Answer(body)) = line else {
                return None;
            };
            body.to_lowercase()
                .contains(&needle)
                .then(|| (format!("line-{i}"), body.to_owned()))
        })
    }
    pub(super) fn empty(&self) -> bool {
        self.rows.is_empty() && self.chips.is_empty() && !self.panels.present()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn has_request_error(&self) -> bool {
        self.rows
            .iter()
            .rev()
            .take_while(|line| !matches!(line, Line::User(..)))
            .any(|line| matches!(line, Line::Item(title, _) if title.starts_with("请求失败")))
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn messages(&self) -> (Vec<&str>, Vec<&str>) {
        let mut users = Vec::new();
        let mut texts = Vec::new();
        for line in &self.rows {
            match line {
                Line::User(_, text) => users.push(text.as_str()),
                Line::Answer(text) => texts.push(text.as_str()),
                _ => {}
            }
        }
        (users, texts)
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn hotkeys_summary(&self) -> Option<Value> {
        self.panels.hotkeys_summary()
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn history_summary(&self) -> Option<Value> {
        self.panels.history_summary()
    }

    /// 只计已分派到正文的助手段，单独核对思考区域不会再产生回复副本。
    pub(super) fn answers(&self) -> usize {
        self.rows
            .iter()
            .filter(|r| matches!(r, Line::Answer(_)))
            .count()
    }
}
