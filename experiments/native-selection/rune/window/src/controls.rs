//! 只发当前控件允许的操作。审批执行权和最终绑定由原宿主核对。
use crate::{Intent, State};
use rune::{Key, KeyEvent, Tx};
use rune_conversation::{Action, Key as Chord, composer};

#[derive(Default)]
pub(crate) struct Controls {
    /// 只保存已挂载且超出 6.5 行的气泡，布尔值表示用户是否展开。
    pub expanded: std::collections::HashMap<std::rc::Rc<str>, bool>,
    /// 宿主允许当前目标接收本地停止快捷键。
    pub local_escape: bool,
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
    s.sample["actions"][name]
        .as_str()
        .filter(|id| !id.is_empty())
}

/// 仅显示本次原生请求实际提供的选项，按显示顺序分配数字快捷键。
pub(crate) fn options(s: &State) -> impl Iterator<Item = (&'static str, &'static str)> + '_ {
    [("approve", "仅允许本次"), ("deny", "拒绝")]
        .into_iter()
        .filter(move |(name, _)| action(s, name).is_some())
}

/// 失权或等待回执时，所有写入入口共用此条件。
pub(crate) fn active(s: &State) -> bool {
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
    tx.focus(if s.choice.folded { "fold" } else { "approval" }, true);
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
pub(crate) fn stopping(s: &State) -> bool {
    action(s, "stop").is_some()
}

/// 输入法合成期间不提交草稿或停止操作。
pub(crate) fn send(s: &mut State) {
    if !active(s) || s.draft.is_composing() {
        return;
    }
    if let Some(stop) = action(s, "stop") {
        s.intent = Some(Intent::Action("interrupt", stop.to_owned()));
    } else if !s.draft.text.trim().is_empty() {
        #[cfg(feature = "native")]
        let text = crate::live::surface::original(&s.draft);
        #[cfg(not(feature = "native"))]
        let text = s.draft.text.clone();
        s.intent = Some(Intent::Send(text));
    }
}

/// Rune 先处理输入法确认，再分派预览按键。换行、撤销和文本选择交给 TextEdit。
pub(crate) fn editor_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let name = match ev.key {
        Key::Enter => "Enter",
        Key::Escape => "Escape",
        _ => return false,
    };
    let mut key = chord(ev, tx);
    key.composing = s.draft.is_composing();
    #[cfg(feature = "native")]
    let local_escape = if s.live.client {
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
