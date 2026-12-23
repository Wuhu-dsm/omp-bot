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

impl super::Session {
    pub(crate) fn paste_editor(&self) -> Option<&str> {
        self.editor
            .as_str()
            .filter(|_| self.binding["approval"] == "" && !self.tree.suspended)
    }
}

pub(super) fn edit_event(s: &State) -> Option<Value> {
    if !s.live.is_client()
        || crate::dock::paste::shield_draft(s)
        || !crate::controls::active(s)
        || s.live.is_waiting()
        || s.show_approval
        || s.ui.modal()
        || s.ui.model_picker.is_some()
        || s.draft.is_composing()
        || s.draft
            .pills()
            .any(|(range, original)| &s.draft.text[range] != original)
        || !s.ui.attachments.is_empty()
        || s.draft.has_extra_carets()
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
        Intent::ActionValue(
            act @ ("dismiss-ghost" | "history-previous" | "history-next"),
            id,
            _,
        ) => s.action_target(act) == Some(id.as_str()),
        Intent::Complete(id, _)
        | Intent::Activate(id, _)
        | Intent::Action(_, id)
        | Intent::ActionValue(_, id, _) => Some(id) == s.ui.completion.as_ref(),
        Intent::Raw(key) if !s.live.editor.is_null() && s.ui.model_picker.is_none() => {
            match key.as_str() {
                "\t" => true,
                "\x1b[C" => !s.ui.ghost.is_empty(),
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
        "setup" | "providers" => ("配置供应商", "连接模型供应商"),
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
        "move" | "cd" => ("切换项目", "将当前会话移到另一个目录"),
        "wt" | "worktree" => ("工作树", "在独立工作树中继续当前会话"),
        "fast" => ("快速", "切换到优先服务，可能增加用量"),
        "effort" => ("思考档位", "调整当前模型的推理深度"),
        "model" | "models" => ("模型", "选择模型和思考档位"),
        "compact" => ("压缩上下文", "保留重要信息，腾出对话空间"),
        "plan" => ("计划模式", "先制定计划，确认后再修改文件"),
        "settings" => ("设置", "调整主题、输入和代理偏好"),
        "skills" => ("技能", "搜索、安装或更新技能"),
        "schedule" => ("定时发送", "设置时间或等额度恢复后发送"),
        "browser" => ("浏览器", "切换可见和无头浏览模式"),
        "context" => ("上下文", "查看用量分布和详细内容"),
        "agents" => ("代理中心", "配置代理的模型和顾问"),
        "help" => ("帮助", "查看使用说明"),
        "ultrafast" => ("极速服务", "在支持的模型上切换极速服务"),
        "slow" => ("低优先级服务", "切换弹性或低优先级服务"),
        "skillful" => ("技能列表", "切换在本会话的系统提示中列出技能"),
        "extended-context" => ("扩展上下文", "切换更长的上下文窗口"),
        "computer" => ("电脑操作", "允许或停用本会话的电脑操作"),
        "ratchet" => ("自动优化", "用评测反复改进模型工作流"),
        "prewalk" => ("模型交接", "设置、重启或取消一次性交接"),
        "modelpreset" => ("模型预设", "保存或切换角色模型和思考档位"),
        "sampling" => ("采样参数", "查看或调整本会话的采样参数"),
        "advisor" => ("顾问", "切换由第二个模型逐轮审阅并补充建议"),
        "export" => ("导出会话", "将会话保存为 HTML 文件"),
        "trace" => ("会话追踪", "在统计面板查看本次会话的运行轨迹"),
        "dump" => ("复制会话记录", "复制到剪贴板，并将请求 JSON 写入临时目录"),
        "share" => ("分享会话", "生成加密的会话链接"),
        "collab" => ("发起协作", "通过中继实时共享当前会话"),
        "join" => ("加入协作", "加入已共享的会话"),
        "leave" => ("离开协作", "退出当前协作会话"),
        "copy" => ("复制内容", "选择对话中的文字或代码进行复制"),
        "open" => ("打开链接", "在浏览器中打开对话里的最后一个链接"),
        "secrets" => ("密钥", "管理已保存和仅本会话可用的密钥"),
        "todo" => ("待办事项", "查看或修改代理的任务清单"),
        "session" => ("会话管理", "查看和管理当前会话"),
        "jobs" => ("后台任务", "查看异步任务的进度和状态"),
        "stats" => ("统计面板", "打开本地统计面板"),
        "perf" => ("性能分析", "查看 CPU 占用与长时间停顿"),
        "changelog" => ("更新日志", "查看版本更新记录"),
        "tools" => ("可用工具", "列出代理目前可使用的工具"),
        "extensions" | "status" => ("扩展管理", "打开扩展控制中心"),
        "git" => ("版本控制", "查看变更、暂存文件或撰写提交说明"),
        "local" => ("本地文件", "用编辑器打开会话中的 local:// 文件"),
        "hub" | "subagents" => ("子代理", "查看运行中和已结束的子代理"),
        "branch" | "rewind" => ("回退到消息", "保留旧分支，从之前的消息继续"),
        "fork" => ("派生会话", "复制当前会话或在独立窗格中打开"),
        "tree" => ("会话树", "浏览和切换会话分支"),
        "login" => ("登录", "使用 OAuth 登录模型供应商"),
        "logout" => ("退出登录", "退出供应商的 OAuth 登录"),
        "commit" => ("提交更改", "只提交本代理和子代理所做的修改"),
        "ssh" => ("SSH 主机", "添加、查看或移除远程主机"),
        "fresh" => ("重置连接", "重置供应商的流状态，保留本地记录"),
        "clear" => ("清空上下文", "清除对话上下文，保留当前会话"),
        "delete" => ("删除会话", "删除当前会话并开始新会话"),
        "reload" | "refresh" => ("重新加载", "重新加载插件和相关资源"),
        "shake" => ("精简上下文", "移除工具结果和大段内容"),
        "handoff" => ("移交会话", "生成摘要继续工作，或导出本地交接说明"),
        "pin" => ("会话置顶", "切换会话在恢复列表中的置顶状态"),
        "unpin" => ("取消置顶", "从恢复列表顶部移除置顶会话"),
        "tan" => ("并行任务", "让后台代理独立处理另一项任务"),
        "omfg" => ("生成纠偏规则", "根据反馈创建防止问题重复的规则"),
        "cleanse" => ("修复项目问题", "让多个子代理并行诊断和修复项目"),
        "retry" => ("重试", "重新执行上次失败的回复"),
        "debug" => ("调试工具", "选择要使用的调试工具"),
        "memory" => ("记忆管理", "查看和维护记忆"),
        "rename" => ("重命名会话", "设置新标题，留空则自动生成"),
        "add-dir" => ("添加目录", "为本会话添加工作区目录"),
        "remove-dir" => ("移除目录", "从本会话的工作区移除目录"),
        "dirs" => ("工作区目录", "列出本会话使用的目录"),
        "restart" => ("重启 OMP", "按原参数重启并恢复会话和子代理"),
        "marketplace" => ("插件市场", "管理插件来源和已安装的插件"),
        "plugins" | "plugin" => ("插件管理", "查看和管理已安装的插件"),
        "force" | "force:" => ("指定工具", "要求下一轮使用特定工具"),
        "live" => ("实时语音", "开始实时语音对话"),
        "record" => ("录制屏幕", "开始或停止录制可回放的屏幕文件"),
        "pause" => ("暂停所有代理", "暂停主代理、子代理和顾问，直到恢复"),
        "forget-approvals" => ("清除授权记录", "忘记已保存的所有文件和目录授权"),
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
        if key == "skill:"
            && let Some(count) = p["omp"]["skillCount"].as_u64().or_else(|| {
                let (count, "skill" | "skills") = item.detail.split_once(' ')? else {
                    return None;
                };
                count.parse::<u64>().ok()
            })
        {
            "选择技能".clone_into(&mut item.label);
            item.detail = format!("共 {count} 项技能");
        } else if let Some((label, detail)) = command_copy(key) {
            label.clone_into(&mut item.label);
            detail.clone_into(&mut item.detail);
        }
        item.disabled |= matches!(key, "open" | "copy");
    }
    if ui.editor_text.contains('#') {
        let action = match p["omp"]["actionKind"].as_str() {
            Some("cursor-message-start") => Some(("移至草稿开头", "整篇", false)),
            Some("cursor-message-end") => Some(("移至草稿末尾", "整篇", false)),
            Some("cursor-line-start") => Some(("移至行首", "当前行", false)),
            Some("cursor-line-end") => Some(("移至行尾", "当前行", false)),
            Some("undo") => Some(("撤销", "请使用编辑器撤销", true)),
            Some("copy-line") => Some(("复制当前行", "请在编辑器中选择复制", true)),
            Some("copy-prompt") => Some(("复制整篇", "请在编辑器中选择复制", true)),
            _ => match key {
                "Move cursor to message start" => Some(("移至草稿开头", "整篇", false)),
                "Move cursor to message end" => Some(("移至草稿末尾", "整篇", false)),
                "Move cursor to line start" => Some(("移至行首", "当前行", false)),
                "Move cursor to line end" => Some(("移至行尾", "当前行", false)),
                "Undo" => Some(("撤销", "请使用编辑器撤销", true)),
                "Copy current line" => Some(("复制当前行", "请在编辑器中选择复制", true)),
                "Copy whole prompt" => Some(("复制整篇", "请在编辑器中选择复制", true)),
                _ => None,
            },
        };
        if let Some((name, detail, disabled)) = action {
            name.clone_into(&mut item.label);
            detail.clone_into(&mut item.detail);
            item.disabled |= disabled;
        }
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
        let mut marks = Vec::new();
        for atom in editor["decor"].as_array().into_iter().flatten() {
            if atom["atom"] == true
                && atom["richAtom"].is_object()
                && let (Some(a), Some(b)) = (atom["from"].as_u64(), atom["to"].as_u64())
                && let (Ok(from), Ok(to)) = (
                    rune_conversation::replay::offset(next, a),
                    rune_conversation::replay::offset(next, b),
                )
                && from < to
            {
                marks.push(rune::MarkRange::new(
                    from..to,
                    rune::Mark::Pill(next[from..to].into()),
                ));
            }
        }
        s.draft.set_marks(marks);
        s.controls.completion_hidden = false;
        if s.ui.mention.is_none() {
            s.controls.highlighted = 0;
        }
    }
    s.draft.set_caret(cursor);
}
