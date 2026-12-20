use super::{State, Value, json};
use crate::{
    Intent,
    mounted::accepts_input,
    shell::{Suggestion, Ui},
};

/// 仅在等待插入结果时保留。历史搜索会暂时卸载正文编辑器。
pub(super) struct Pending {
    pub(super) text: String,
    anchor: usize,
    focus: usize,
    editor: Value,
}

impl Pending {
    pub(super) fn capture(s: &State) -> Self {
        Self {
            text: s.draft.text.clone(),
            anchor: s.draft.anchor,
            focus: s.draft.focus,
            editor: s.live.editor.clone(),
        }
    }
}

pub(super) fn edit_event(s: &State) -> Option<Value> {
    if !s.live.client
        || !crate::controls::active(s)
        || s.live.awaiting
        || s.live.edit_waiting
        || s.show_approval
        || s.ui.modal()
        || s.ui.model_picker.is_some()
        || s.draft.is_composing()
        || s.draft.pills().next().is_some()
        || !s.ui.attachments.is_empty()
        || s.draft.has_extra_carets()
        || crate::controls::stopping(s)
        || s.live.editor.is_null()
    {
        return None;
    }
    let source = &s.ui.editor_text;
    let text = &s.draft.text;
    if text.len() > 64 * 1024 || s.live.refused_edit.as_ref() == Some(text) {
        return None;
    }
    let cursor = text.get(..s.draft.focus)?.encode_utf16().count();
    if source == text && s.ui.editor_cursor == cursor {
        return None;
    }
    let old = source.encode_utf16().count();
    Some(json!({"ev":"edit", "sf":s.live.surface, "id":s.live.editor,
        "from":0, "to":old, "text":text, "cursor":cursor, "len":old}))
}

pub(super) fn targets_editor(s: &State, intent: &Intent) -> bool {
    match intent {
        Intent::Complete(id, _)
        | Intent::Activate(id, _)
        | Intent::Action(_, id)
        | Intent::ActionValue(_, id, _) => Some(id) == s.ui.completion.as_ref(),
        Intent::Raw(key) if !s.live.editor.is_null() && s.ui.model_picker.is_none() => {
            match key.as_str() {
                "\t" | "\x1b[C" => !s.ui.ghost.is_empty() || s.ui.mention.is_some(),
                "\x1b[A" | "\x1b[B" | "\x1b[1;2D" | "\x1b[1;2C" => s.ui.mention.is_some(),
                _ => false,
            }
        }
        _ => false,
    }
}

fn plain(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.into();
    }
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| span["t"].as_str())
        .collect()
}

fn row(id: &str, p: &Value) -> Suggestion {
    Suggestion {
        id: id.into(),
        label: plain(&p["label"]),
        detail: plain(&p["detail"]),
        icon: p["icon"].as_str().unwrap_or_default().into(),
        status: plain(&p["facts"]["right"]),
        disabled: !accepts_input(p),
        command: None,
    }
}

/// 显示名称不参与筛选、排序或执行。未知扩展保留上游名称和说明。
fn command_copy(key: &str) -> Option<(&'static str, &'static str)> {
    Some(match key {
        "security" => ("安全检查", "配置、查看和比较 OMP 安全扫描"),
        "setup" => ("配置供应商", "连接模型供应商"),
        "plan-review" => ("审阅计划", "重新打开上一份计划，仅限计划模式"),
        "vibe" => ("快速模式", "切换快速模式，支持后台任务和只读工具"),
        "precise" => ("精确模式", "发现遗漏时自动继续"),
        "guided-goal" => ("引导式目标", "先讨论需求，再设置目标"),
        "loop" => ("循环执行", "每次回复结束后再次提交下一条提示"),
        "queue" => ("排队发送", "当前任务结束后再发送"),
        "switch" => ("切换模型", "按名称或供应商搜索本会话的模型"),
        "new" => ("新建会话", "保留项目，开始一段新对话"),
        "resume" => ("恢复会话", "继续之前的对话"),
        "quit" | "exit" | "q" => ("退出", "关闭 OMP"),
        "hotkeys" => ("键盘快捷键", "浏览所有快捷键"),
        "mcp" => ("MCP", "管理服务器、工具与资源"),
        "goal" => ("持续任务", "设定目标，让代理持续推进"),
        "review" => ("代码审查", "审查未提交的更改，或与某个分支进行比较"),
        "usage" => ("使用情况和计费", "查看用量与剩余额度"),
        "init" => ("初始化", "为当前项目创建 AGENTS.md 文件"),
        "btw" => ("侧问", "另起一个问题，不打断当前回复"),
        "move" => ("切换项目", "将当前会话移到另一个目录"),
        "wt" => ("工作树", "在独立工作树中继续当前会话"),
        "fast" => ("快速", "切换到优先服务，可能增加用量"),
        "effort" => ("思考档位", "调整当前模型的推理深度"),
        "model" => ("模型", "选择模型和思考档位"),
        "compact" => ("压缩上下文", "保留重要信息，腾出对话空间"),
        "plan" => ("计划模式", "先制定计划，确认后再修改文件"),
        "settings" => ("设置", "调整主题、输入和代理偏好"),
        "skills" => ("技能", "搜索、安装或更新技能"),
        "schedule" => ("定时发送", "设置时间或等额度恢复后发送"),
        "browser" => ("浏览器", "切换可见和无头浏览模式"),
        "context" => ("上下文", "查看用量分布和详细内容"),
        "agents" => ("代理中心", "配置代理的模型和顾问"),
        "help" => ("帮助", "查看使用说明"),
        _ => return None,
    })
}

pub(super) fn completion(ui: &mut Ui, node: &Value) {
    let (Some(parent), Some(id)) = (ui.completion.as_deref(), node["id"].as_str()) else {
        return;
    };
    if node["parent"] != parent || ui.mention.is_some() {
        return;
    }
    let Some(key) = id.strip_prefix(parent).and_then(|s| s.strip_prefix('/')) else {
        return;
    };
    let p = &node["p"];
    let mut item = row(id, p);
    item.status = plain(&p["value"]);
    if item.label.is_empty() {
        item.label = key.into();
    }
    if ui.editor_text.starts_with('/')
        && !ui.editor_text.contains(char::is_whitespace)
        && !key.contains('/')
        && !key.contains(char::is_whitespace)
    {
        item.command = Some(key.into());
        if let Some((label, detail)) = command_copy(key) {
            label.clone_into(&mut item.label);
            detail.clone_into(&mut item.detail);
        }
        item.disabled |= matches!(key, "open" | "copy");
    }
    ui.suggestions.push(item);
}

pub(super) fn mentions(ui: &mut Ui, node: &Value) {
    let p = &node["p"];
    let Some(id) = node["id"].as_str() else {
        return;
    };
    ui.completion = Some(id.into());
    ui.mention = Some(p.clone());
    ui.suggestions.clear();
}

pub(super) fn picker(ui: &mut Ui, node: &Value) {
    let (Some(id), Some(items)) = (node["id"].as_str(), node["p"]["items"].as_array()) else {
        return;
    };
    ui.model_picker = Some(id.into());
    ui.model_props = Some(node["p"].clone());
    ui.models = items
        .iter()
        .filter(|item| accepts_input(item))
        .filter_map(|item| item["id"].as_str())
        .filter(|id| {
            id.strip_prefix("localtest/").is_some_and(|short| {
                ui.available_models
                    .iter()
                    .any(|model| model == short || model == id)
            })
        })
        .map(String::from)
        .collect();
}

pub(super) fn accept(s: &mut State, editor: &Value) {
    let Some(before) = s.live.completing.take() else {
        return;
    };
    if s.read_only
        || s.show_approval
        || s.draft.is_composing()
        || s.draft.text != before.text
        || s.draft.anchor != before.anchor
        || s.draft.focus != before.focus
        || (!before.editor.is_null() && before.editor != s.live.editor)
    {
        return;
    }
    let Some(next) = editor["text"].as_str() else {
        return;
    };
    let Some(cursor) = editor["cursor"]
        .as_u64()
        .and_then(|i| rune_conversation::replay::offset(next, i).ok())
    else {
        return;
    };
    if next != s.draft.text {
        s.draft.replace_text_recorded(next);
        s.controls.completion_hidden = false;
        if s.ui.mention.is_none() {
            s.controls.highlighted = 0;
        }
    }
    s.draft.set_caret(cursor);
}
