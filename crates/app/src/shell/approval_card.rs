use std::cell::OnceCell;
use std::sync::atomic::Ordering;

use omp_protocol::{ApprovalScope, PendingApprovalView, ResolveApprovalCmd, SwitchGate};
use omp_supervisor::ApprovalPresentation;
use rune::{Cursor, El, Key, KeyEvent, ScrollSpec, Tx, col, el, icon, row, spacer, text};
use rune_kit::glyphs;

use super::OmpAppShell;
use super::tokens::ShellTokens;
use super::widgets::{self, symbols};

#[derive(Debug)]
pub struct PendingApprovalCard {
    pub view: PendingApprovalView,
    pub gate: SwitchGate,
    pub shown_at_ms: u64,
    presentation: OnceCell<ApprovalPresentation>,
    id: u64,
    expanded: bool,
}

impl PendingApprovalCard {
    pub(super) fn new(view: PendingApprovalView, gate: SwitchGate, shown_at_ms: u64) -> Self {
        Self {
            view,
            gate,
            shown_at_ms,
            presentation: OnceCell::new(),
            id: OmpAppShell::next_sequence(),
            expanded: false,
        }
    }

    pub fn allow_ready(&self, now_ms: u64) -> bool {
        SwitchGate::is_guard_elapsed(self.shown_at_ms, now_ms)
    }

    pub fn remaining_guard_ms(&self, now_ms: u64) -> u64 {
        SwitchGate::remaining_guard_ms(self.shown_at_ms, now_ms)
    }

    fn command(&self, scope: ApprovalScope, decided_at_ms: u64) -> ResolveApprovalCmd {
        ResolveApprovalCmd {
            session_id: self.view.session_id.clone(),
            worker_incarnation: self.view.worker_incarnation,
            gate: self.gate.clone(),
            request_id: self.view.request_id.clone(),
            tool_call_id: self.view.tool_call_id.clone(),
            approved: scope != ApprovalScope::Deny,
            scope,
            shown_at_ms: self.shown_at_ms,
            decided_at_ms,
        }
    }
}

impl OmpAppShell {
    pub fn resolve_active_approval(&mut self, approved: bool) {
        let Some(card) = &self.pending_approval else {
            return;
        };
        self.answer_card(
            card.id,
            if approved {
                ApprovalScope::AllowOnce
            } else {
                ApprovalScope::Deny
            },
        );
    }

    // The callback belongs to the rendered card, even if the same button key
    // has since been reused by the next question or by a different window.
    fn answer_card(&mut self, id: u64, scope: ApprovalScope) {
        let Some(card) = &self.pending_approval else {
            return;
        };
        let Some(shown) = card.presentation.get() else {
            return;
        };
        let now = self.now_ms();
        if card.id != id
            || self.input_locked()
            || self.active_session_id != card.view.session_id
            || self.windows.get(&self.active_window_id) != Some(&card.gate)
            || self.active_root_id != card.gate.root_id
            || scope != ApprovalScope::Deny && !card.allow_ready(now)
            || scope == ApprovalScope::AllowSession && !(card.view.allows_session_grant && card.expanded)
        {
            return;
        }
        match self.boundary.submit_approval(shown, card.command(scope, now)) {
            Ok(()) => {
                self.pending_approval = None;
                self.approval_guard_rendered_ready = false;
                self.approval_wake_gen.fetch_add(1, Ordering::SeqCst);
                self.poll_supervisor();
            }
            Err(err) => self.last_error = Some(err),
        }
    }

    pub(super) fn approval_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(card) = &self.pending_approval else {
            return false;
        };
        if ev.mods.shift || ev.mods.alt {
            return false;
        }
        match ev.key {
            Key::Escape => self.answer_card(card.id, ApprovalScope::Deny),
            Key::Enter if ev.mods.ctrl || ev.mods.cmd => self.answer_card(card.id, ApprovalScope::AllowOnce),
            // Keep drafts intact. Enter may still activate a focused card control.
            Key::Enter => return !tx.focused().is_some_and(|key| key.starts_with("approval-")),
            _ => return false,
        }
        true
    }
}

pub fn build_approval_card(tok: &ShellTokens, card: &PendingApprovalCard, now_ms: u64, height: f32) -> El {
    card.presentation
        .get_or_init(|| ApprovalPresentation::new(card.gate.clone(), &card.view));
    let ready = card.allow_ready(now_ms);
    let id = card.id;
    let v = &card.view;
    let bash = v.tool_name.eq_ignore_ascii_case("bash");
    let tool = if bash { "Bash" } else { v.tool_name.as_str() };
    let title = if bash {
        "允许运行这条命令吗？".to_string()
    } else {
        format!("允许执行 {tool} 吗？")
    };
    let header = row()
        .w_full()
        .items_center()
        .gap(6.)
        .px(6.)
        .shrink_by(0.)
        .child(icon(&symbols::SHIELD_CHECK, 17.).color(tok.secondary))
        .child(
            text(title)
                .font(tok.label_style())
                .color(tok.ink)
                .min_w(0.)
                .wrap(),
        );
    let mut body = col()
        .key("approval-body")
        .w_full()
        .min_w(0.)
        .gap(7.)
        .max_h((height * 0.25).clamp(92., 240.))
        .scroll(ScrollSpec::default());
    if !v.compact_summary.is_empty() {
        body = body.child(
            text(v.compact_summary.clone())
                .font(tok.small_style())
                .color(tok.secondary)
                .w_full()
                .min_w(0.)
                .wrap()
                .selectable(true),
        );
    }
    if let Some(cmd) = &v.shell_command {
        body = body.child(
            col()
                .key("approval-shell-cmd")
                .w_full()
                .min_w(0.)
                .radius(12.)
                .fill(tok.control)
                .shrink_by(0.)
                .child(
                    row()
                        .w_full()
                        .px(12.)
                        .h(31.)
                        .gap(6.)
                        .items_center()
                        .child(icon(&symbols::TERMINAL, 14.).color(tok.secondary))
                        .child(text(tool.to_owned()).font(tok.label_style()).color(tok.ink)),
                )
                .child(el().w_full().h(1.).fill(tok.border))
                .child(
                    row()
                        .w_full()
                        .min_w(0.)
                        .px(12.)
                        .py(9.)
                        .gap(8.)
                        .child(text("$").font(tok.mono_style()).color(tok.accent))
                        .child(
                            text(cmd.clone())
                                .key("approval-shell-cmd-text")
                                .font(tok.mono_style())
                                .color(tok.ink)
                                .grow(1.)
                                .min_w(0.)
                                .wrap()
                                .selectable(true),
                        ),
                ),
        );
    }
    let mut actions = row()
        .w_full()
        .min_w(0.)
        .gap(6.)
        .items_center()
        .shrink_by(0.)
        .flex_wrap();
    let mut panel = widgets::card(tok)
        .key("approval-card")
        .role("group")
        .label("工具审批")
        .w_full()
        .max_w(736.)
        .min_w(0.)
        .px(12.)
        .pt(12.)
        .pb(8.)
        .gap(8.)
        .radius(22.)
        .child(header)
        .child(body);
    if v.allows_session_grant {
        let label = if card.expanded {
            "收起范围"
        } else {
            "更多范围"
        };
        let arrow = if card.expanded {
            &glyphs::CHEVRON_UP
        } else {
            &glyphs::CHEVRON_DOWN
        };
        actions = actions.child(
            widgets::button(tok, "approval-more", label)
                .px(6.)
                .child(text(label).font(tok.small_style()).color(tok.secondary))
                .child(icon(arrow, 13.).color(tok.secondary))
                .on_press(move |s: &mut OmpAppShell| {
                    if let Some(active) = &mut s.pending_approval
                        && active.id == id
                    {
                        active.expanded = !active.expanded;
                    }
                }),
        );
        if card.expanded {
            let label = if bash {
                "本次会话允许 Bash 执行命令".to_owned()
            } else {
                format!("本次会话允许执行 {tool}")
            };
            panel = panel.child(
                widgets::button(tok, "approval-allow-session", &label)
                    .w_full()
                    .min_w(0.)
                    .px(9.)
                    .h(32.)
                    .disabled(!ready)
                    .focusable(ready)
                    .opacity(if ready { 1. } else { 0.46 })
                    .child(icon(&symbols::TERMINAL, 15.).color(tok.secondary))
                    .child(
                        text(label)
                            .font(tok.label_style())
                            .color(tok.secondary)
                            .min_w(0.)
                            .truncate(),
                    )
                    .child(spacer())
                    .child(icon(&glyphs::CHEVRON_RIGHT, 14.).color(tok.secondary))
                    .on_press(move |s: &mut OmpAppShell| s.answer_card(id, ApprovalScope::AllowSession)),
            );
        }
    }
    actions = actions
        .child(spacer())
        .child(
            widgets::button(tok, "approval-deny", "拒绝")
                .help("拒绝 (Esc)")
                .px(10.)
                .h(31.)
                .radius(16.)
                .child(text("拒绝").font(tok.label_style()).color(tok.secondary))
                .on_press(move |s: &mut OmpAppShell| s.answer_card(id, ApprovalScope::Deny)),
        )
        .child(
            widgets::action(tok, "approval-allow-once", "允许一次", true)
                .help("允许一次 (Ctrl+Enter)")
                .radius(16.)
                .focusable(ready)
                .disabled(!ready)
                .opacity(if ready { 1. } else { 0.46 })
                .on_press(move |s: &mut OmpAppShell| s.answer_card(id, ApprovalScope::AllowOnce)),
        );
    panel.child(el().w_full().h(1.).fill(tok.border)).child(actions)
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
