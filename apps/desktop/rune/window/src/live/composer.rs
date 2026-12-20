//! 只同步当前输入框中可补全的短前缀。候选、模型列表和最终文本来自已授权的 OMP 表面。
use super::{State, Value, json};
use crate::shell::Suggestion;

const COMMANDS: [(&str, &str); 6] = [
    ("new", "新建会话"),
    ("resume", "继续会话"),
    ("hotkeys", "快捷键"),
    ("quit", "退出"),
    ("q", "退出"),
    ("exit", "退出"),
];

fn prefix(text: &str) -> bool {
    text.strip_prefix('/')
        .is_some_and(|part| COMMANDS.iter().any(|(id, _)| id.starts_with(part)))
}

pub(super) fn edit_event(s: &State) -> Option<Value> {
    if !s.live.client
        || s.read_only
        || s.live.awaiting
        || s.live.edit_waiting
        || s.show_approval
        || s.intent.is_some()
        || s.ui.model_picker.is_some()
        || s.draft.is_composing()
        || !s.ui.attachments.is_empty()
        || crate::controls::stopping(s)
        || s.live.editor.is_null()
    {
        return None;
    }
    let source = &s.ui.editor_text;
    let text = &s.draft.text;
    if !source.is_empty() && !prefix(source) {
        return None;
    }
    let (text, cursor) = if prefix(text) {
        let head = text.get(..s.draft.focus)?;
        (text.as_str(), head.encode_utf16().count())
    } else if !source.is_empty() {
        ("", 0)
    } else {
        return None;
    };
    if (source == text && s.ui.editor_cursor == cursor)
        || s.live.refused_edit.as_deref() == Some(text)
    {
        return None;
    }
    let old = source.encode_utf16().count();
    Some(
        json!({"ev":"edit","sf":s.live.surface,"id":s.live.editor,"from":0,"to":old,
        "text":text,"cursor":cursor,"len":old}),
    )
}

pub(super) fn completion(ui: &mut crate::shell::Ui, node: &Value) {
    let Some(item) = node["id"].as_str() else {
        return;
    };
    if node["parent"].as_str() != ui.completion.as_deref() {
        return;
    }
    let Some((id, detail)) = COMMANDS
        .iter()
        .find(|(id, _)| item.rsplit('/').next() == Some(*id))
    else {
        return;
    };
    let label = format!("/{id}");
    if ui.editor_text.is_empty() || !label.starts_with(&ui.editor_text) {
        return;
    }
    ui.suggestions.push(Suggestion {
        id: item.into(),
        label,
        detail: (*detail).into(),
    });
}

pub(super) fn picker(ui: &mut crate::shell::Ui, node: &Value) {
    let Some(id) = node["id"].as_str() else {
        return;
    };
    let Some(items) = node["p"]["items"].as_array() else {
        return;
    };
    ui.model_picker = Some(id.into());
    ui.models = items
        .iter()
        .filter(|item| crate::mounted::accepts_input(item))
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

/// 完成补全时，新键入的文字、IME 预编辑和已移交会话都优先于迟到的回显。
pub(super) fn accept(s: &mut State, editor: &Value) {
    let Some(before) = s.live.completing.take() else {
        return;
    };
    if s.read_only || s.draft.is_composing() || s.draft.text != before {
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
    s.draft.replace_text_recorded(next);
    s.draft.set_caret(cursor);
}
