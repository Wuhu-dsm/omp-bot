//! 对照 dev 的停驻卡和编辑框。只在当前卡片内保存选择，提交后锁定。
use crate::controls::{
    self, approval_key, editor_key, fold, options, pick, selected, send, stopping, submit,
};
use crate::{State, label};
use rune::{Color, El, TextStyle, col, row, text_input};

fn panel() -> El {
    col()
        .w_full()
        .padding(14.0)
        .gap(8.0)
        .radius(22.0)
        .border(1.0, Color::srgb(0xdce0e7))
        .fill(Color::srgb(0xfcfcfe))
}

/// 展示本次挂载的原生审批，不在窗口内直接执行工具。
pub fn approval(s: &State) -> El {
    let active = controls::active(s);
    let title = s.sample["prompt"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| {
            s.sample["file"]
                .as_str()
                .map(|path| format!("允许写入 {path} 吗？"))
        })
        .unwrap_or_else(|| "是否允许本次操作？".to_owned());
    let header = row()
        .w_full()
        .center_y()
        .justify_between()
        .px(7.0)
        .h(30.0)
        .child(label(title, 15.0, 600.0, 0x202331))
        .child(
            label(
                if s.choice.folded { "展开" } else { "收起" },
                13.0,
                500.0,
                0x646b7b,
            )
            .key("fold")
            .focusable(true)
            .on_press(fold),
        );
    let mut card = panel()
        .key("approval")
        .focusable(active)
        .on_mount(|s: &mut State, tx: &mut rune::Tx| {
            if controls::active(s) {
                tx.focus("approval", true);
            }
        })
        .on_key_preview(approval_key)
        .child(header);
    if s.choice.folded {
        return card;
    }
    let current = selected(s);
    for (i, (action, caption)) in options(s).enumerate() {
        let chosen = current == Some(i);
        let option = row()
            .key(action)
            .w_full()
            .h(36.0)
            .px(10.0)
            .gap(10.0)
            .center_y()
            .radius(13.0)
            .fill(Color::srgb(if chosen { 0xeeeafa } else { 0xf3f5f8 }))
            .child(label((i + 1).to_string(), 12.0, 600.0, 0x707585))
            .child(label(caption, 14.0, 500.0, 0x222431))
            .focusable(active)
            .on_press(move |s: &mut State| {
                if active {
                    pick(s, i);
                }
            });
        card = card.child(option);
    }
    let enabled = active && current.is_some();
    let button = row()
        .key("submit")
        .size(78.0, 32.0)
        .center()
        .radius(16.0)
        .fill(Color::srgb(if enabled { 0x5445c6 } else { 0xe7e9ef }))
        .child(label(
            "提交",
            14.0,
            600.0,
            if enabled { 0xffffff } else { 0x757c89 },
        ))
        .focusable(enabled)
        .on_press(submit);
    card.child(
        row()
            .w_full()
            .justify_between()
            .center_y()
            .px(6.0)
            .child(label("选择一项后提交", 12.0, 400.0, 0x666d7e))
            .child(button),
    )
}

/// 输入偏好保存在当前 TextEdit，停止动作来自当前宿主开放的控件。
pub fn composer(s: &State) -> El {
    if s.read_only {
        #[cfg(feature = "native")]
        if s.live.demo && !s.live.attached() && !s.live.client {
            return panel().child(label("正在启动 OMP…", 14.0, 400.0, 0x6c7283));
        }
        return panel().child(label("当前窗口只读", 14.0, 400.0, 0x6c7283));
    }
    let input = text_input(&s.draft, TextStyle::new(15.0, 400.0))
        .key("editor")
        .placeholder("输入消息", Color::srgb(0x878e9c))
        .color(Color::srgb(0x1c202f))
        .w_full()
        .min_h(46.0)
        .on_edit(|s: &mut State| &mut s.draft)
        .on_key_preview(editor_key);
    // Rune 按下鼠标时就会结束合成，必须核对按下之前的合成状态。
    let composing = s.draft.is_composing();
    let button = row()
        .key("send")
        .size(64.0, 32.0)
        .radius(16.0)
        .center()
        .fill(Color::srgb(0x3f3c66))
        .child(label(
            if stopping(s) { "停止" } else { "发送" },
            14.0,
            600.0,
            0xffffff,
        ))
        .preserve_focus_on_press(true)
        .on_press(move |s: &mut State| {
            if !composing {
                send(s);
            }
        });
    panel().key("composer").child(input).child(
        row()
            .key(if composing { "preedit" } else { "commands" })
            .center_y()
            .justify_between()
            .w_full()
            .child(label(
                if stopping(s) {
                    "正在生成"
                } else if s.draft.return_inserts_newline() {
                    "Ctrl+回车发送"
                } else {
                    "回车发送"
                },
                12.0,
                400.0,
                0x777d90,
            ))
            .child(button),
    )
}

/// 通过框架的合成事件与按键接口检查编辑框，系统候选窗另验。
#[cfg(feature = "snapshot")]
pub fn exercise(rt: &mut rune::Runtime<State>) {
    use rune::{Ime, Key, KeyEvent, Mods};
    crate::click(rt, "editor");
    rt.ime(Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    rt.frame(0.0);
    assert!(rt.state.draft.is_composing() && rt.state.intent.is_none());
    rt.ime(Ime::Commit("你好".into()));
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::SHIFT,
    });
    rt.paste("第二行".to_string());
    rt.frame(0.0);
    assert!(rt.state.intent.is_none());
    assert_eq!(rt.state.draft.text, "你好\n第二行");
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::NONE,
    });
    rt.frame(0.0);
    assert_eq!(
        rt.state.intent,
        Some(crate::Intent::Send("你好\n第二行".into()))
    );
}
