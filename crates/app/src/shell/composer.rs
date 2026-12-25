use rune::{El, Key, KeyEvent, auto_grow, col, row, spacer, text, text_input};
use rune_edit::TextEdit;

use super::OmpAppShell;
use super::tokens::ShellTokens;

#[derive(Debug, Clone)]
pub struct ComposerStatus {
    pub read_only: bool,
    pub is_streaming: bool,
    pub needs_reconcile: bool,
    pub has_pending_approval: bool,
    pub model_label: String,
    pub permission_label: String,
    pub placeholder: String,
}

pub fn build_composer(
    tok: &ShellTokens,
    draft: &TextEdit,
    status: &ComposerStatus,
    pre_submit_pills: Option<El>,
) -> El {
    let locked = status.read_only || status.needs_reconcile;
    let can_send = !locked && !status.is_streaming && !draft.text.trim().is_empty();

    let mut input = text_input(draft, tok.composer_style())
        .key("composer-input")
        .w_full()
        .color(tok.ink)
        .placeholder(status.placeholder.clone(), tok.faint)
        .read_only(locked)
        .on_edit(|s: &mut OmpAppShell| s.active_composer_mut())
        .on_input_key(|s: &mut OmpAppShell, ev, _| {
            if s.active_composer().is_composing() {
                return false;
            }
            if ev.key == Key::Enter && !ev.mods.shift && !ev.mods.alt && !ev.mods.ctrl && !ev.mods.cmd {
                if !s.is_active_read_only() && !s.is_active_streaming() {
                    s.submit_active_prompt();
                }
                return true;
            }
            false
        })
        .on_submit(|s: &mut OmpAppShell, _| {
            if s.active_composer().is_composing() {
                return;
            }
            if !s.is_active_read_only() && !s.is_active_streaming() {
                s.submit_active_prompt();
            }
        });

    if locked {
        input = input.opacity(0.62);
    }

    let grown = auto_grow(input, 1, 12);

    let action_btn = if status.is_streaming {
        row()
            .key("composer-stop")
            .role("button")
            .label("中断")
            .focusable(true)
            .px(12.0)
            .py(6.0)
            .radius(999.0)
            .fill(tok.err)
            .hover_brightness(1.08)
            .press_scale(0.95)
            .on_press(|s: &mut OmpAppShell| s.abort_active_turn())
            .child(
                text("中断")
                    .font(tok.small_style())
                    .color(tok.cta_ink),
            )
    } else {
        let mut btn = row()
            .key("composer-send")
            .role("button")
            .label(if status.read_only { "已锁定" } else { "发送" })
            .focusable(can_send)
            .px(12.0)
            .py(6.0)
            .radius(999.0)
            .fill(if can_send { tok.primary_button } else { tok.control })
            .border(1.0, tok.border)
            .child(
                text(if status.read_only { "已锁定" } else { "发送" })
                    .font(tok.small_style())
                    .color(if can_send { tok.cta_ink } else { tok.muted }),
            );
        if can_send {
            btn = btn
                .hover_brightness(1.08)
                .press_scale(0.95)
                .on_press(|s: &mut OmpAppShell| s.submit_active_prompt());
        } else {
            btn = btn.opacity(0.52).disabled(true);
        }
        btn
    };

    let footer = row()
        .w_full()
        .items_center()
        .gap(8.0)
        .child(
            row()
                .px(8.0)
                .py(4.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .child(
                    text(status.model_label.clone())
                        .font(tok.small_style())
                        .color(tok.secondary),
                ),
        )
        .child(spacer())
        .child(
            text(status.permission_label.clone())
                .font(tok.small_style())
                .color(tok.muted),
        )
        .child(action_btn);

    let mut card = col()
        .key("composer-card")
        .w_full()
        .max_w(720.0)
        .px(14.0)
        .py(10.0)
        .gap(8.0)
        .radius(16.0)
        .fill(tok.surface_card)
        .border(1.0, tok.border_strong)
        .hover_border(tok.accent);

    if status.read_only {
        card = card.child(
            row()
                .key("composer-readonly-banner")
                .w_full()
                .px(10.0)
                .py(5.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .items_center()
                .justify_between()
                .child(
                    text("只读 · 当前会话由其他窗口持有写入权限")
                        .font(tok.small_style())
                        .color(tok.warn),
                ),
        );
    }

    if let Some(pills) = pre_submit_pills {
        card = card.child(pills);
    }

    card.child(grown).child(footer)
}

pub fn build_composer_dock(
    tok: &ShellTokens,
    draft: &TextEdit,
    approval: Option<El>,
    pre_submit_pills: Option<El>,
    read_only: bool,
    is_streaming: bool,
    needs_reconcile: bool,
    is_welcome: bool,
    model_label: String,
) -> El {
    let status = ComposerStatus {
        read_only,
        is_streaming,
        needs_reconcile,
        has_pending_approval: approval.is_some(),
        model_label,
        permission_label: if read_only { "只读".into() } else { "需确认".into() },
        placeholder: if read_only {
            "只读会话不可输入…".into()
        } else if is_welcome {
            "输入问题开始对话（Enter 发送，Shift+Enter 换行）…".into()
        } else {
            "输入后续问题…".into()
        },
    };
    col()
        .w_full()
        .px(20.0)
        .pb(14.0)
        .gap(8.0)
        .items_center()
        .children(approval)
        .child(build_composer(tok, draft, &status, pre_submit_pills))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellShortcut {
    ToggleSidebar,
    ToggleThinking,
    Escape,
}

pub fn match_shell_shortcut(ev: &KeyEvent, composing: bool) -> Option<ShellShortcut> {
    if composing {
        return None;
    }
    let primary = ev.mods.ctrl || ev.mods.cmd;
    let is_ch = |ch: char| {
        matches!(&ev.key, Key::Command(c) if c.eq_ignore_ascii_case(&ch))
            || (primary
                && matches!(&ev.key, Key::Text(t) if t.len() == 1 && t.chars().next().is_some_and(|c| c.eq_ignore_ascii_case(&ch))))
    };
    if is_ch('b') && !ev.mods.alt && !ev.mods.shift {
        return Some(ShellShortcut::ToggleSidebar);
    }
    if is_ch('t') && !ev.mods.alt && !ev.mods.shift {
        return Some(ShellShortcut::ToggleThinking);
    }
    if ev.key == Key::Escape {
        return Some(ShellShortcut::Escape);
    }
    None
}


