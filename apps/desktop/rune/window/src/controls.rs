//! 只发当前控件允许的操作。审批执行权和最终绑定由原宿主核对。
use crate::{Intent, State};
use rune::{Key, KeyEvent, Tx};
use rune_conversation::{Action, Key as Chord, composer};

#[derive(Default)]
pub(crate) struct Controls {
    /// 一次只挂载一个输入器弹层，查询内容仅在当前弹层可见。
    pub menu: Option<crate::dock::Menu>,
    pub menu_ring: bool,
    /// 打开模型窗口后立即退出时，只清理本窗口请求的选择器。
    pub pending_picker: Option<String>,
    pub model_highlight: Option<String>,
    pub model_effort: Option<(String, String)>,
    pub model_plot: bool,
    #[cfg(feature = "native")]
    pub completion_pointer: crate::dock::CompletionPointer,
    pub completion_hidden: bool,
    pub highlighted: usize,
    pub filter: rune::TextEdit,
    pub provider: String,
    /// 保存按下时的根和目标，松开不能触发新换上的操作。
    pub pressed_item: Option<(String, String)>,
    pub editor_focus: bool,
    /// 只保存已挂载且超出 6.5 行的气泡，布尔值表示用户是否展开。
    pub expanded: std::collections::HashMap<std::rc::Rc<str>, bool>,
    /// 宿主允许当前目标接收本地停止快捷键。
    pub local_escape: bool,
    /// 输入器无冲突 M2.1 编辑状态（KillRing、跳转、列保持）。
    pub editor: crate::editor_ops::EditorOps,
    /// 选择只属于当时显示的动作。目标失效时不能拿旧序号提交新请求。
    selection: Option<String>,
}

fn chord(event: &KeyEvent, tx: &Tx) -> Chord {
    let m = event.mods;
    Chord {
        alt: m.alt,
        shift: m.shift,
        control_or_meta: m.cmd || m.ctrl || m.logo,
        repeated: tx.key_repeat(),
        ..Chord::default()
    }
}

fn action<'a>(s: &'a State, name: &str) -> Option<&'a str> {
    s.action_target(name).filter(|id| !id.is_empty())
}

/// 仅显示本次原生请求实际提供的选项，按显示顺序分配数字快捷键。
pub(crate) fn options(s: &State) -> impl Iterator<Item = (&'static str, &'static str)> + '_ {
    [("approve", "仅允许本次"), ("deny", "拒绝")]
        .into_iter()
        .filter(move |(name, _)| action(s, name).is_some())
}

/// 失权或等待回执时，所有写入入口共用此条件。
pub(crate) fn active(s: &State) -> bool {
    #[cfg(feature = "native")]
    if crate::live::surface::editor_blocked(s) {
        return false;
    }
    !s.read_only && s.intent.is_none()
}

/// 将暂存的选择同当前请求返回的动作标识核对。
pub(crate) fn selected(s: &State) -> Option<usize> {
    let i = s.choice.selected?;
    let (name, _) = options(s).nth(i)?;
    (action(s, name)? == s.controls.selection.as_deref()?).then_some(i)
}

/// 只选中当前请求的一个有效选项。
pub(crate) fn pick(s: &mut State, index: usize) {
    if !active(s) || s.choice.folded {
        return;
    }
    let Some((name, _)) = options(s).nth(index) else {
        return;
    };
    s.controls.selection = action(s, name).map(str::to_owned);
    s.choice.selected = Some(index);
}

/// 提交前再次核对选项和写入状态。
pub(crate) fn submit(s: &mut State) {
    let count = options(s).count();
    let writable = active(s) && selected(s).is_some();
    if let Some(i) = s.choice.key("Enter", &Chord::default(), count, writable) {
        let (name, _) = options(s).nth(i).unwrap();
        s.intent = Some(Intent::Action(name, action(s, name).unwrap().to_owned()));
    }
}

/// 折叠后把键盘焦点交还仍可见的控件。
pub(crate) fn fold(s: &mut State, tx: &mut Tx) {
    s.choice.folded = !s.choice.folded;
    let ring = crate::shell::keep_ring(tx);
    tx.focus(if s.choice.folded { "fold" } else { "approval" }, ring);
}

/// 数字只选择。焦点移至另一行后，首次回车只选中该行，下一次才提交。
pub(crate) fn approval_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let key = chord(ev, tx);
    if key.control_or_meta || key.alt {
        return false;
    }
    if key.repeated && matches!(ev.key, Key::Enter | Key::Escape | Key::Text(_)) {
        return true;
    }
    if (ev.key == Key::Escape && !s.choice.folded)
        || (ev.key == Key::Enter && tx.focused() == Some("fold"))
    {
        fold(s, tx);
        return true;
    }
    if !active(s) || s.choice.folded {
        return false;
    }
    let count = options(s).count();
    if count == 0 {
        return false;
    }
    let focused = options(s).position(|(name, _)| Some(name) == tx.focused());
    match &ev.key {
        Key::Down | Key::Up => {
            let next = match (focused, &ev.key) {
                (None, Key::Down) => 0,
                (None, _) => count - 1,
                (Some(i), Key::Down) => (i + 1) % count,
                (Some(i), _) => (i + count - 1) % count,
            };
            tx.focus(options(s).nth(next).unwrap().0, true);
        }
        Key::Enter if !key.shift => {
            if let Some(i) = focused.filter(|&i| selected(s) != Some(i)) {
                pick(s, i);
            } else {
                submit(s);
            }
        }
        Key::Text(n) if matches!(n.as_bytes(), [b'1'..=b'9']) => {
            let i = usize::from(n.as_bytes()[0] - b'1');
            let Some((name, _)) = options(s).nth(i) else {
                return false;
            };
            pick(s, i);
            tx.focus(name, true);
        }
        _ => return false,
    }
    true
}

/// 停止按钮必须有当前宿主提供的操作。
pub(crate) fn stop_target(s: &State) -> Option<&str> {
    action(s, "stop")
}

pub(crate) fn stopping(s: &State) -> bool {
    #[cfg(feature = "native")]
    if crate::live::queue::running(s) {
        return true;
    }
    stop_target(s).is_some() || s.stop_blocked()
}

pub(crate) fn can_send(s: &State) -> bool {
    #[cfg(feature = "native")]
    if crate::dock::paste::deciding(s) {
        return false;
    }
    if stopping(s) {
        #[cfg(feature = "native")]
        if crate::live::queue::running(s) {
            return crate::live::queue::available(s);
        }
        // 停止是单独挂载的操作，编辑器只读时仍可用。忙碌或失权的按钮不能回退到发送。
        return stop_target(s).is_some() && !s.read_only && !s.show_approval && s.intent.is_none();
    }
    active(s)
        && !s.show_approval
        && s.ui.model_picker.is_none()
        && !crate::dock::files_modal(s)
        && !crate::dock::attachments_blocked(s)
        && (!s.draft.text.trim().is_empty() || !s.ui.attachments.is_empty())
}

pub(crate) fn usage(s: &mut State, tx: &mut Tx) -> bool {
    if s.draft.text.trim() != "/usage" || s.draft.is_composing() || s.show_approval || s.read_only {
        return false;
    }
    crate::dock::dismiss(s, tx);
    crate::shell::show_usage(s, tx);
    true
}

/// 输入法合成期间不提交草稿或停止操作。
pub(crate) fn send(s: &mut State) {
    if !can_send(s) || s.draft.is_composing() {
        return;
    }
    #[cfg(feature = "native")]
    if crate::live::queue::interrupt(s) {
        return;
    }
    if let Some(stop) = action(s, "stop") {
        s.intent = Some(Intent::Action("interrupt", stop.to_owned()));
    } else {
        #[cfg(feature = "native")]
        let text = crate::dock::paste::outbound(&s.draft);
        #[cfg(not(feature = "native"))]
        let text = s.draft.text.clone();
        let files = crate::dock::capture_files(s);
        s.intent = Some(if files.is_empty() {
            Intent::Send(text)
        } else {
            Intent::SendWithFiles(text, files)
        });
    }
}

fn can_edit_composer(s: &State) -> bool {
    active(s)
        && !s.read_only
        && s.controls.editor_focus
        && !s.draft.is_composing()
        && !s.show_approval
        && s.ui.model_picker.is_none()
        && !crate::dock::menu_open(s)
        && s.intent.is_none()
}

/// Rune 先处理输入法确认，再分派预览按键。换行、撤销和文本选择交给 TextEdit。
pub(crate) fn editor_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    #[cfg(feature = "native")]
    if crate::dock::paste::key(s, ev, tx) || crate::dock::paste::deciding(s) {
        return true;
    }
    // 与上游 app.exit 共用前删键。长按即使删空也不能关闭会话。
    let m = ev.mods;
    if m.ctrl
        && !m.logo
        && !m.shift
        && !m.alt
        && (matches!(ev.key, Key::Command('d' | 'D'))
            || matches!(&ev.key,Key::Text(t) if t.eq_ignore_ascii_case("d")))
    {
        s.controls.editor.clear_transient();
        if !active(s)
            || s.draft.is_composing()
            || s.show_approval
            || s.ui.model_picker.is_some()
            || crate::dock::menu_open(s)
        {
            return true;
        }
        if !s.draft.text.is_empty() {
            let _ = s.draft.key(
                &KeyEvent {
                    key: Key::Delete,
                    mods: rune::Mods::NONE,
                },
                None,
            );
            crate::dock::draft_changed(s, tx);
        } else if !tx.key_repeat() && !stopping(s) && s.ui.attachments.is_empty() {
            s.intent = Some(Intent::Send("/exit".into()));
        }
        return true;
    }
    // 对齐 OMP `app.clear`（`Ctrl+C`）：清空草稿并入回溯环，500ms 内双击空闲空草稿请求退出。
    if m.ctrl
        && !m.logo
        && !m.shift
        && !m.alt
        && (matches!(ev.key, Key::Command('c' | 'C'))
            || matches!(&ev.key, Key::Text(t) if t.eq_ignore_ascii_case("c") || t == "\u{03}"))
    {
        if !can_edit_composer(s) {
            s.controls.editor.clear_transient();
            return true;
        }
        let can_exit = !stopping(s);
        let has_attachments = !s.ui.attachments.is_empty();
        let outcome = s.controls.editor.handle_ctrl_c(
            &mut s.draft,
            &s.ui.current,
            can_exit,
            has_attachments,
            tx.key_repeat(),
        );
        if outcome.mutated {
            crate::dock::draft_changed(s, tx);
            if has_attachments && s.ui.attachments.is_empty() {
                s.controls.editor.clear_transient();
            }
        }
        if outcome.exit {
            s.intent = Some(Intent::Send("/exit".into()));
        }
        return true;
    }
    if s.controls.editor.is_jump_armed() {
        if !can_edit_composer(s) {
            s.controls.editor.clear_transient();
            return crate::editor_ops::classify(ev).is_some();
        }
        match s
            .controls
            .editor
            .finish_jump(&mut s.draft, &s.ui.current, ev)
        {
            crate::editor_ops::JumpOutcome::Consumed => {
                s.controls.completion_hidden = true;
                return true;
            }
            crate::editor_ops::JumpOutcome::Cancelled
            | crate::editor_ops::JumpOutcome::NotArmed => {}
        }
    }
    if ev.key == Key::Enter
        && !m.alt
        && !m.shift
        && (!s.draft.return_inserts_newline() || m.ctrl || m.logo)
        && !tx.key_repeat()
        && s.intent.is_none()
        && usage(s, tx)
    {
        return true;
    }
    #[cfg(feature = "native")]
    let completion_allowed = !crate::dock::paste::shield_draft(s);
    #[cfg(not(feature = "native"))]
    let completion_allowed = true;
    if completion_allowed && crate::dock::completion_key(s, ev, tx) {
        s.controls.editor.clear_transient();
        return true;
    }
    let edit_action = crate::editor_ops::classify(ev);
    #[cfg(feature = "native")]
    if ((ev.mods == rune::Mods::NONE && matches!(ev.key, Key::Tab | Key::Right | Key::Escape))
        || matches!(
            edit_action,
            Some(crate::editor_ops::EditAction::CursorRight { extend: false })
        ))
        && s.live.is_client()
        && can_edit_composer(s)
        && crate::dock::visible_ghost(s).is_some()
    {
        if !tx.key_repeat() {
            s.controls.editor.clear_transient();
            match ev.key {
                Key::Escape => {
                    if let Some(target) = s.action_target("dismiss-ghost") {
                        let snapshot = serde_json::to_string(&(
                            &s.draft.text,
                            s.ui.editor_cursor,
                            &s.ui.ghost,
                        ))
                        .expect("文本和光标可以编码为 JSON");
                        s.intent = Some(Intent::ActionValue(
                            "dismiss-ghost",
                            target.into(),
                            snapshot,
                        ));
                    }
                }
                Key::Tab => s.intent = Some(Intent::Raw("\t".into())),
                _ => s.intent = Some(Intent::Raw("\x1b[C".into())),
            }
        }
        return true;
    }
    #[cfg(feature = "native")]
    if ev.key == Key::Tab
        && m == rune::Mods::NONE
        && s.live.is_client()
        && !crate::dock::paste::shield_draft(s)
        && can_edit_composer(s)
        && !stopping(s)
        && s.ui.attachments.is_empty()
        && s.ui.completion.is_none()
        && s.draft.anchor == s.draft.focus
        && s.ui.ghost.is_empty()
        && s.draft.text[..s.draft.focus]
            .rsplit(char::is_whitespace)
            .next()
            .is_some_and(|token| {
                ["./", "../", ".\\", "..\\"]
                    .into_iter()
                    .any(|prefix| token.starts_with(prefix))
            })
    {
        if !tx.key_repeat() {
            s.intent = Some(Intent::Raw("\t".into()));
        }
        return true;
    }
    if !m.ctrl && !m.alt && !m.logo && !m.shift && can_edit_composer(s) {
        match ev.key {
            Key::Up if !s.controls.editor.clear_recall.is_empty() => {
                let at_top = s.draft.text.is_empty()
                    || tx.input_at_visual_edge("editor", true).unwrap_or_else(|| {
                        crate::editor_ops::at_logical_line_edge(&s.draft.text, s.draft.focus, true)
                    });
                if at_top {
                    s.controls.editor.clear_transient();
                    if s.controls
                        .editor
                        .clear_recall
                        .recall_up(&mut s.draft, &s.ui.current)
                    {
                        crate::dock::draft_changed(s, tx);
                        return true;
                    }
                }
            }
            Key::Down
                if s.controls
                    .editor
                    .clear_recall
                    .is_browsing(&s.draft, &s.ui.current) =>
            {
                let at_bottom = tx.input_at_visual_edge("editor", false).unwrap_or_else(|| {
                    crate::editor_ops::at_logical_line_edge(&s.draft.text, s.draft.focus, false)
                });
                if at_bottom {
                    s.controls.editor.clear_transient();
                    if s.controls
                        .editor
                        .clear_recall
                        .recall_down(&mut s.draft, &s.ui.current)
                    {
                        crate::dock::draft_changed(s, tx);
                        return true;
                    }
                }
            }
            _ => {}
        }
    }
    #[cfg(feature = "native")]
    if s.live.is_client()
        && !crate::dock::paste::shield_draft(s)
        && m == rune::Mods::NONE
        && matches!(ev.key, Key::Up | Key::Down)
        && can_edit_composer(s)
        && !stopping(s)
        && s.draft.anchor == s.draft.focus
        && s.ui.attachments.is_empty()
        && s.ui.completion.is_none()
        && s.draft.text == s.ui.editor_text
    {
        let up = ev.key == Key::Up;
        let act = if up {
            "history-previous"
        } else {
            "history-next"
        };
        if let Some(target) = s.action_target(act)
            && (s.draft.text.is_empty() || tx.input_at_visual_edge("editor", up) == Some(true))
        {
            if !tx.key_repeat() {
                let value = serde_json::to_string(&(&s.draft.text, s.ui.editor_cursor))
                    .expect("文本和光标可以编码为 JSON");
                s.intent = Some(Intent::ActionValue(act, target.into(), value));
            }
            return true;
        }
    }
    #[cfg(feature = "native")]
    if crate::live::queue::editor_key(s, ev, tx) {
        s.controls.editor.clear_transient();
        return true;
    }
    if let Some(action) = edit_action {
        if !can_edit_composer(s) {
            s.controls.editor.clear_transient();
            return true;
        }
        let outcome = s
            .controls
            .editor
            .apply(&mut s.draft, &s.ui.current, action, ev);
        if outcome.mutated {
            crate::dock::draft_changed(s, tx);
        }
        if outcome.hide_completion {
            s.controls.completion_hidden = true;
        }
        return true;
    }
    s.controls.editor.clear_transient();
    let name = match ev.key {
        Key::Enter => "Enter",
        Key::Escape => "Escape",
        _ => return false,
    };
    let mut key = chord(ev, tx);
    key.composing = s.draft.is_composing();
    #[cfg(feature = "native")]
    if ev.key == Key::Enter
        && !key.shift
        && !key.alt
        && !key.composing
        && key.control_or_meta == s.draft.return_inserts_newline()
        && !key.repeated
        && crate::live::queue::submit(s, tx)
    {
        return true;
    }
    #[cfg(feature = "native")]
    let local_escape = if s.live.is_client() {
        s.draft.text.trim().is_empty()
    } else {
        s.controls.local_escape
    };
    #[cfg(not(feature = "native"))]
    let local_escape = s.controls.local_escape;
    match composer(
        name,
        &key,
        s.draft.return_inserts_newline(),
        active(s),
        stopping(s),
        local_escape,
    ) {
        Action::Submit | Action::Stop => {
            send(s);
            true
        }
        Action::Consume => true,
        Action::Native => false,
    }
}
