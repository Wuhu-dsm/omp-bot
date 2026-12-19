//! 根据当前表面的语义角色排版，动作标识始终使用上游原值。只保留正在显示的内容。
use super::State;
use crate::label;
use rune::{Color, El, Mark, MarkRange, TextEdit, col, row};
use rune_conversation::replay::offset;
use rune_kit_core::{Markdown, MarkdownStyle};
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Timeline {
    rows: Vec<Line>,
    chips: Vec<String>,
}

enum Line {
    User(String, String),
    Answer(String),
    Item(String, String),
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
pub(super) fn bind(s: &mut State, message: &Value) {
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
    if input_changed {
        s.choice = Default::default();
        s.live.awaiting = false;
        s.intent = None;
    }
    let nodes = message["nodes"].as_array().expect("缺少当前表面");
    let by_id: HashMap<_, _> = nodes
        .iter()
        .filter_map(|n| Some((n["id"].as_str()?, n)))
        .collect();
    let ancestor = |node: &Value, choices: &[&str]| {
        let mut next = node["parent"].as_str();
        while let Some(item) = next.and_then(|id| by_id.get(id)) {
            if choices.contains(&role(item)) {
                return Some(role(item).to_owned());
            }
            next = item["parent"].as_str();
        }
        None
    };
    let mut data = Timeline::default();
    let mut sample = json!({"actions":{}});
    let mut editor = Value::Null;
    let mut draft = &Value::Null;
    let mut tool = None;
    for n in nodes {
        let p = &n["p"];
        let text = p["text"].as_str().unwrap_or("");
        if p["sendable"] == true {
            editor = n["id"].clone();
            draft = p;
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
            .as_deref()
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
            "omp.composer.stop" | "omp.working.stop"
                if (s.live.local || s.live.client)
                    && p["actions"]["click"] == "interrupt"
                    && (role(n) == "omp.composer.stop" || sample["actions"]["stop"].is_null()) =>
            {
                sample["actions"]["stop"] = n["id"].clone();
            }
            "omp.error" | "omp.errorBanner" if s.live.client => data.rows.push(Line::Item(
                "请求失败".into(),
                "请检查本机模型服务与配置。".into(),
            )),
            "omp.assistant.abort" if s.live.client => data
                .rows
                .push(Line::Item("已停止生成".into(), String::new())),
            "omp.fleet.receipt" => data.rows.push(Line::Item(
                format!("后台任务 · {}", status(&p["status"])),
                p["ref"].as_str().unwrap_or("").into(),
            )),
            "omp.composer.chip" if p["kind"] == "image" => data.chips.push("已附加图片".into()),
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
            && ancestor(n, &["omp.approval"]).is_some()
        {
            sample["actions"][act] = n["id"].clone();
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
    s.show_approval =
        sample["actions"]["deny"].is_string() || sample["actions"]["approve"].is_string();
    s.read_only = binding["window"] != s.live.key || (!s.show_approval && editor.is_null());
    // 同一个原生草稿回显不应重建 TextEdit，避免清掉组合输入、选区和撤销栈。
    if (input_changed || message["sync_draft"] == true)
        && (!editor.is_null() || current["root"] != binding["root"])
        && !s.draft.is_composing()
        && original(&s.draft) != draft["text"].as_str().unwrap_or_default()
    {
        s.draft = compose(draft);
    }
    s.live.binding = binding.clone();
    s.live.surface = message["sf"].clone();
    s.live.editor = editor;
    s.live.timeline = data;
    s.sample = sample;
}

impl Timeline {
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

    /// 只计已分派到正文的助手段，单独核对思考区域不会再产生回复副本。
    pub(super) fn answers(&self) -> usize {
        self.rows
            .iter()
            .filter(|r| matches!(r, Line::Answer(_)))
            .count()
    }
}

pub(crate) fn render(s: &State) -> El {
    let mut chat = col().w_full().py(8.0).gap(20.0);
    for (index, line) in s.live.timeline.rows.iter().enumerate() {
        let element = match line {
            Line::User(key, body) => crate::conversation::bubble(s, key, body),
            Line::Answer(body) => col()
                .w_full()
                .gap(8.0)
                .child(label("omp-bot", 13.0, 600.0, 0x5f6477))
                .child(
                    Markdown::new(body)
                        .selectable(true)
                        .render(&MarkdownStyle::neutral(false)),
                ),
            Line::Item(title, description) => {
                let mut card = col()
                    .w_full()
                    .padding(13.0)
                    .gap(6.0)
                    .radius(14.0)
                    .border(1.0, Color::srgb(0xe4e7ec))
                    .child(label(title, 14.0, 600.0, 0x32394c));
                if !description.is_empty() {
                    card = card.child(
                        label(description, 14.0, 400.0, 0x5f6779)
                            .wrap()
                            .selectable(true),
                    );
                }
                card
            }
        };
        chat = chat.child(element.key(format!("line-{index}")));
    }
    for chip in &s.live.timeline.chips {
        chat = chat.child(
            row()
                .px(12.0)
                .py(7.0)
                .radius(13.0)
                .fill(Color::srgb(0xf1f3f7))
                .child(label(chip, 13.0, 500.0, 0x434e64).wrap()),
        );
    }
    chat
}
