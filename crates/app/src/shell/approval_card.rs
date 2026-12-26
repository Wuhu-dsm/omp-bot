use omp_protocol::{ApprovalScope, PendingApprovalView, ResolveApprovalCmd, SwitchGate};
use omp_supervisor::APPROVAL_VISIBLE_GUARD_MS;
use rune::{Cursor, El, col, row, spacer, text};

use super::OmpAppShell;
use super::tokens::ShellTokens;

#[derive(Debug, Clone)]
pub struct PendingApprovalCard {
    pub view: PendingApprovalView,
    pub gate: SwitchGate,
    pub shown_at_ms: u64,
}

impl PendingApprovalCard {
    pub fn allow_ready(&self, now_ms: u64) -> bool {
        now_ms.saturating_sub(self.shown_at_ms) >= APPROVAL_VISIBLE_GUARD_MS
    }

    pub fn remaining_guard_ms(&self, now_ms: u64) -> u64 {
        let elapsed = now_ms.saturating_sub(self.shown_at_ms);
        APPROVAL_VISIBLE_GUARD_MS.saturating_sub(elapsed)
    }

    pub fn into_resolve_cmd(&self, gate: SwitchGate, approved: bool, decided_at_ms: u64) -> ResolveApprovalCmd {
        ResolveApprovalCmd {
            session_id: self.view.session_id.clone(),
            worker_incarnation: self.view.worker_incarnation,
            gate,
            request_id: self.view.request_id.clone(),
            tool_call_id: self.view.tool_call_id.clone(),
            approved,
            scope: if approved {
                ApprovalScope::AllowOnce
            } else {
                ApprovalScope::Deny
            },
            shown_at_ms: self.shown_at_ms,
            decided_at_ms,
        }
    }
}

pub fn build_approval_card(
    tok: &ShellTokens,
    card: &PendingApprovalCard,
    now_ms: u64,
) -> El {
    let allow_ready = card.allow_ready(now_ms);
    let remaining = card.remaining_guard_ms(now_ms);
    let title = format!("请求执行工具：{}", card.view.tool_name);
    let allow_label = if allow_ready {
        "仅允许本次".to_string()
    } else {
        format!("仅允许本次（{remaining} ms）")
    };

    let mut box_el = col()
        .key("approval-card")
        .w_full()
        .max_w(736.0)
        .min_w(0.0)
        .padding(14.0)
        .gap(10.0)
        .radius(14.0)
        .fill(tok.popover)
        .border(1.0, tok.border_strong)
        .box_shadow(tok.subtle_shadow())
        .child(
            row()
                .w_full()
                .gap(8.0)
                .flex_wrap()
                .items_center()
                .justify_between()
                .child(
                    text(title)
                        .font(tok.body_style())
                        .color(tok.ink)
                        .min_w(0.0)
                        .shrink()
                        .wrap(),
                )
                .child(
                    text("需要确认")
                        .font(tok.small_style())
                        .color(tok.warn),
                ),
        )
        .child(
            text(card.view.compact_summary.clone())
                .font(tok.body_style())
                .color(tok.secondary)
                .w_full()
                .min_w(0.0)
                .wrap(),
        );

    if let Some(cmd) = &card.view.shell_command {
        box_el = box_el.child(
            col()
                .key("approval-shell-cmd")
                .w_full()
                .min_w(0.0)
                .px(10.0)
                .py(8.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .child(
                    text(cmd.clone())
                        .key("approval-shell-cmd-text")
                        .font(tok.mono_style())
                        .color(tok.ink)
                        .w_full()
                        .min_w(0.0)
                        .wrap()
                        .selectable(true),
                ),
        );
    }

    let mut allow_btn = row()
        .key("approval-allow-once")
        .role("button")
        .label("仅允许本次")
        .focusable(allow_ready)
        .px(14.0)
        .py(8.0)
        .radius(10.0)
        .fill(tok.primary_button)
        .border(1.0, tok.border_strong)
        .child(
            text(allow_label)
                .font(tok.body_style())
                .color(tok.cta_ink),
        );

    if allow_ready {
        allow_btn = allow_btn
            .cursor(Cursor::Pointer)
            .hover_brightness(0.92)
            .press_scale(0.97)
            .on_press(|s: &mut OmpAppShell| {
                s.resolve_active_approval(true);
            });
    } else {
        allow_btn = allow_btn
            .opacity(0.46)
            .disabled(true)
            .cursor(Cursor::NotAllowed);
    }

    let deny_btn = row()
        .key("approval-deny")
        .role("button")
        .label("拒绝")
        .focusable(true)
        .cursor(Cursor::Pointer)
        .px(14.0)
        .py(8.0)
        .radius(10.0)
        .fill(tok.control)
        .border(1.0, tok.border)
        .hover_fill(tok.hover)
        .hover_border(tok.border_strong)
        .press_scale(0.97)
        .on_press(|s: &mut OmpAppShell| {
            s.resolve_active_approval(false);
        })
        .child(
            text("拒绝")
                .font(tok.body_style())
                .color(tok.ink),
        );

    box_el.child(
        row()
            .w_full()
            .gap(10.0)
            .flex_wrap()
            .items_center()
            .child(allow_btn)
            .child(deny_btn)
            .child(spacer()),
    )
}

pub fn build_error_notice(tok: &ShellTokens, message: &str) -> El {
    row()
        .key("error-notice-banner")
        .w_full()
        .max_w(736.0)
        .px(14.0)
        .py(8.0)
        .radius(12.0)
        .fill(tok.popover)
        .border(1.0, tok.err)
        .box_shadow(tok.subtle_shadow())
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(10.0)
        .child(
            text(format!("提示：{message}"))
                .font(tok.small_style())
                .color(tok.err)
                .min_w(0.0)
                .shrink()
                .wrap(),
        )
        .child(
            row()
                .key("error-notice-close")
                .role("button")
                .label("关闭")
                .focusable(true)
                .cursor(Cursor::Pointer)
                .shrink_by(0.0)
                .px(10.0)
                .py(4.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .hover_fill(tok.hover)
                .hover_border(tok.border_strong)
                .press_scale(0.96)
                .on_press(|s: &mut OmpAppShell| s.clear_last_error())
                .child(text("关闭").font(tok.small_style()).color(tok.ink)),
        )
}

