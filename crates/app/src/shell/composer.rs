use rune::{BackdropBlur, Color, Cursor, El, Key, KeyEvent, Tx, auto_grow, col, icon, row, spacer, text, text_input};
use rune_edit::TextEdit;

use super::OmpAppShell;
use super::tokens::{ShellIcons, ShellTokens};

#[derive(Debug, Clone)]
pub struct ComposerStatus {
    pub read_only: bool,
    pub is_streaming: bool,
    pub abort_requested: bool,
    pub needs_reconcile: bool,
    pub has_pending_approval: bool,
    pub model_label: String,
    pub permission_label: String,
    pub placeholder: String,
}

pub fn build_composer(
    tok: &ShellTokens,
    icons: &ShellIcons,
    draft: &TextEdit,
    status: &ComposerStatus,
    pre_submit_pills: Option<El>,
) -> El {
    let locked = status.read_only || status.needs_reconcile;
    let can_send = !locked && !status.is_streaming && !draft.text.trim().is_empty();

    let mut input = text_input(draft, tok.composer_style())
        .key("composer-input")
        .label(if status.read_only { "只读消息框" } else { "消息输入框" })
        .w_full()
        .min_h(26.0)
        .color(tok.ink)
        .placeholder(status.placeholder.clone(), tok.faint)
        .read_only(locked)
        .on_edit(|s: &mut OmpAppShell| s.active_composer_mut())
        .on_input_key(|s: &mut OmpAppShell, ev, tx: &mut Tx| {
            if s.active_composer().is_composing() {
                return false;
            }
            if ev.key == Key::Enter && !ev.mods.shift && !ev.mods.alt && !ev.mods.ctrl && !ev.mods.cmd {
                if !s.is_active_read_only() && !s.is_active_streaming() {
                    let from_welcome = s.screen() == super::ShellScreen::Welcome;
                    s.submit_active_prompt();
                    if from_welcome && s.screen() == super::ShellScreen::Conversation { tx.settle(); }
                    if s.is_active_streaming() { tx.scroll_to_bottom(s.transcript_scroll_key()); }
                }
                return true;
            }
            false
        })
        .on_submit(|s: &mut OmpAppShell, tx: &mut Tx| {
            if s.active_composer().is_composing() {
                return;
            }
            if !s.is_active_read_only() && !s.is_active_streaming() {
                let from_welcome = s.screen() == super::ShellScreen::Welcome;
                s.submit_active_prompt();
                if from_welcome && s.screen() == super::ShellScreen::Conversation { tx.settle(); }
                if s.is_active_streaming() { tx.scroll_to_bottom(s.transcript_scroll_key()); }
            }
        });

    if locked {
        input = input.opacity(0.62);
    }

    let grown = auto_grow(input, 1, 12);

    let action_btn = if status.is_streaming {
        let stop_bg = if tok.dark { Color::srgb(0x4a1d24) } else { Color::srgb(0xfde8e8) };
        let stop_hover = if tok.dark { Color::srgb(0x5c242d) } else { Color::srgb(0xfad4d4) };
        let stop_fg = if tok.dark { Color::srgb(0xffb4b8) } else { tok.err };
        let mut btn = row()
            .key("composer-stop")
            .role("button")
            .label(if status.abort_requested { "中断中" } else { "中断" })
            .help(if status.abort_requested { "正在中断生成…" } else { "中断生成 (Esc)" })
            .focusable(!status.abort_requested)
            .shrink_by(0.0)
            .h(32.0)
            .px(12.0)
            .center()
            .radius(999.0)
            .fill(stop_bg)
            .border(1.0, tok.err.alpha(0.45))
            .child(
                text(if status.abort_requested { "中断中…" } else { "中断" })
                    .font(tok.small_style())
                    .color(stop_fg),
            );
        if status.abort_requested {
            btn = btn.opacity(0.72).disabled(true).cursor(Cursor::Default);
        } else {
            btn = btn
                .cursor(Cursor::Pointer)
                .hover_fill(stop_hover)
                .press_scale(0.95)
                .on_press(|s: &mut OmpAppShell| s.abort_active_turn());
        }
        btn
    } else {
        let fg = if can_send { tok.send_fg } else { tok.secondary };
        let glyph = if status.read_only {
            icons
                .lock
                .as_ref()
                .map(|ic| icon(ic, 14.0).color(fg))
                .unwrap_or_else(|| text("锁").font(tok.small_style()).color(fg))
        } else {
            icons
                .send_up
                .as_ref()
                .map(|ic| icon(ic, 15.0).color(fg))
                .unwrap_or_else(|| text("↑").font(tok.body_style()).color(fg))
        };
        let mut btn = row()
            .key("composer-send")
            .role("button")
            .label(if status.read_only { "已锁定" } else { "发送" })
            .help(if status.read_only { "只读会话" } else { "发送 (Enter)" })
            .focusable(can_send)
            .shrink_by(0.0)
            .size(32.0, 32.0)
            .center()
            .radius(999.0)
            .fill(if can_send { tok.primary_button } else { tok.hover })
            .child(glyph);
        if can_send {
            btn = btn
                .cursor(Cursor::Pointer)
                .hover_brightness(1.08)
                .press_scale(0.95)
                .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
                    let from_welcome = s.screen() == super::ShellScreen::Welcome;
                    s.submit_active_prompt();
                    if from_welcome && s.screen() == super::ShellScreen::Conversation { tx.settle(); }
                    if s.is_active_streaming() { tx.scroll_to_bottom(s.transcript_scroll_key()); }
                });
        } else {
            btn = btn.opacity(0.74).disabled(true).cursor(Cursor::Default);
        }
        btn
    };

    let footer = row()
        .w_full()
        .items_center()
        .gap(6.0)
        .child(
            row()
                .min_w(0.0)
                .shrink()
                .h(28.0)
                .px(10.0)
                .items_center()
                .radius(999.0)
                .fill(Color::TRANSPARENT)
                .border(1.0, tok.border)
                .child(
                    text(status.model_label.clone())
                        .font(tok.label_style())
                        .color(tok.secondary)
                        .truncate(),
                ),
        )
        .child(spacer())
        .child(
            text(status.permission_label.clone())
                .font(tok.label_style())
                .color(tok.secondary)
                .shrink_by(0.0)
                .px(4.0),
        )
        .child(action_btn);

    let [s1, s2] = tok.elevated_shadow();
    let blur = if tok.landscape != super::tokens::LandscapeId::None {
        BackdropBlur::new(16.0).saturate(1.12)
    } else {
        BackdropBlur::new(16.0)
    };
    let card = col()
        .key("composer-card")
        .w_full()
        .px(14.0)
        .pt(12.0)
        .pb(9.0)
        .gap(8.0)
        .radius(24.0)
        .fill(tok.surface_card)
        .backdrop_blur(blur)
        .border(1.0, tok.glass_border)
        .hover_border(tok.border_strong)
        .focus_within_ring(2.0, 0.0, tok.hover)
        .box_shadow(tok.glass_glow())
        .box_shadow(s1)
        .box_shadow(s2)
        .child(grown)
        .child(footer);

    if pre_submit_pills.is_none() && !status.read_only {
        return card.max_w(736.0);
    }

    let mut tray = col()
        .key("composer-tray")
        .w_full()
        .max_w(736.0)
        .px(2.0)
        .pt(4.0)
        .pb(2.0)
        .gap(4.0)
        .radius(26.0)
        .fill(tok.tray_fill())
        .backdrop_blur(blur)
        .border(1.0, tok.glass_border)
        .box_shadow(tok.glass_glow())
        .box_shadow(tok.subtle_shadow());

    if status.read_only {
        tray = tray.child(
            row()
                .key("composer-readonly-banner")
                .w_full()
                .px(12.0)
                .py(4.0)
                .radius(12.0)
                .items_center()
                .justify_between()
                .child(
                    text("只读 · 当前会话正被其他进程写入（只读模式）")
                        .font(tok.small_style())
                        .color(tok.warn)
                        .min_w(0.0)
                        .shrink()
                        .wrap(),
                ),
        );
    }

    if let Some(pills) = pre_submit_pills {
        tray = tray.child(row().w_full().px(10.0).py(2.0).child(pills));
    }

    tray.child(card)
}

pub struct ComposerDockInput<'a> {
    pub tok: &'a ShellTokens,
    pub icons: &'a ShellIcons,
    pub draft: &'a TextEdit,
    pub approval: Option<El>,
    pub pre_submit_pills: Option<El>,
    pub read_only: bool,
    pub is_streaming: bool,
    pub abort_requested: bool,
    pub needs_reconcile: bool,
    pub is_welcome: bool,
    pub embedded: bool,
    pub model_label: String,
}

pub fn build_composer_dock(input: ComposerDockInput<'_>) -> El {
    let status = ComposerStatus {
        read_only: input.read_only,
        is_streaming: input.is_streaming,
        abort_requested: input.abort_requested,
        needs_reconcile: input.needs_reconcile,
        has_pending_approval: input.approval.is_some(),
        model_label: input.model_label,
        permission_label: if input.read_only { "只读".into() } else { "需确认".into() },
        placeholder: if input.read_only {
            "只读会话不可输入…".into()
        } else if input.is_welcome {
            "输入你的问题…".into()
        } else {
            "输入后续问题…".into()
        },
    };
    let mut dock = col()
        .key("composer-dock")
        .w_full()
        .gap(8.0)
        .items_center();
    if !input.embedded {
        dock = dock.px(16.0).pt(10.0).pb(14.0);
    }
    dock.children(input.approval)
        .child(build_composer(input.tok, input.icons, input.draft, &status, input.pre_submit_pills))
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


