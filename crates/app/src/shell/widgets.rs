//! Shared keyboard, pointer and glass treatment for transient conversation surfaces.
pub(super) mod symbols;

use rune::{BackdropBlur, Cursor, El, Icon, Key, KeyEvent, Tx, col, icon, row, text};
use rune_kit::glyphs;

use super::{OmpAppShell, tokens::ShellTokens};

pub(crate) fn letter(ev: &KeyEvent, c: char) -> bool {
    ev.is_command(c)
        || matches!(&ev.key, Key::Text(s) if s.len()==1 && s.starts_with(|x:char| x.eq_ignore_ascii_case(&c)))
}

pub(crate) fn button(t: &ShellTokens, key: impl Into<String>, label: &str) -> El {
    row()
        .key(key.into())
        .role("button")
        .label(label)
        .help(label)
        .focusable(true)
        .press_on_return()
        .focus_ring(1.5, 1., t.glass_focus)
        .no_window_drag()
        .shrink_by(0.)
        .cursor(Cursor::Pointer)
        .h(28.)
        .radius(7.)
        .center()
        .gap(5.)
        .hover_fill(t.hover)
        .press_fill(t.picked)
        .press_scale(0.97)
}

pub(crate) fn tool(t: &ShellTokens, key: impl Into<String>, label: &str, symbol: &'static Icon) -> El {
    button(t, key, label).w(28.).child(icon(symbol, 16.).color(t.secondary))
}

pub(crate) fn action(t: &ShellTokens, key: impl Into<String>, label: &str, primary: bool) -> El {
    let mut b = button(t, key, label).px(11.).h(32.).radius(9.);
    if primary {
        b = b.fill(t.primary_button).hover_fill(t.primary_button.alpha(0.86))
    } else {
        b = b.border(1., t.border)
    }
    b.child(text(label).font(t.label_style()).color(if primary { t.cta_ink } else { t.ink }))
}

pub(crate) fn card(t: &ShellTokens) -> El {
    let [a, b] = t.elevated_shadow();
    let c = col().radius(16.).fill(t.popover).border(1., t.border_strong).box_shadow(a).box_shadow(b);
    if t.high_contrast { c.fill(t.stock) } else { c.backdrop_blur(BackdropBlur::new(20.).saturate(1.12)) }
}

pub(crate) fn dialog(t: &ShellTokens, key: &str, title: &str, width: f32, content: El) -> El {
    dialog_with_header(t, key, title, width, content, None)
}

pub(crate) fn dialog_with_header(
    t: &ShellTokens,
    key: &str,
    title: &str,
    width: f32,
    content: El,
    status: Option<El>,
) -> El {
    let head = row()
        .w_full()
        .items_center()
        .gap(10.)
        .shrink_by(0.)
        .child(text(title).font(rune::TextStyle::new(15., 600.).lh(22.)).color(t.ink).grow(1.).truncate())
        .children(status)
        .child(tool(t, "dialog-close", "关闭", &glyphs::CLOSE).on_press(OmpAppShell::close_panel));
    col()
        .key("dialog-layer")
        .pin(Some(0.), Some(0.), Some(0.), Some(0.))
        .center()
        .px(14.)
        .py(20.)
        .fill(t.ink.alpha(0.16))
        .on_background_press(OmpAppShell::close_panel)
        .child(
            card(t)
                .key(key)
                .role("dialog")
                .label(title)
                .w(width)
                .max_w_full()
                .max_h_full()
                .px(16.)
                .py(16.)
                .gap(12.)
                .hit()
                .modal_tx(true, OmpAppShell::close_panel)
                .child(head)
                .child(content),
        )
}

pub(crate) fn field(t: &ShellTokens, key: &str, edit: &rune_edit::TextEdit, placeholder: &str) -> El {
    rune::text_input(edit, t.body_style())
        .key(key)
        .label(placeholder)
        .placeholder(placeholder, t.muted)
        .color(t.ink)
        .caret(t.accent, t.accent.alpha(0.2))
        .w_full()
        .min_h(36.)
        .shrink_by(0.)
        .fill(t.stock)
        .px(10.)
        .py(7.)
        .radius(9.)
        .border(1., if edit.focused { t.accent } else { t.border })
        .focus_within_ring(2., 0., t.accent.alpha(0.15))
}

pub(crate) fn return_input(tx: &mut Tx) {
    tx.focus_when_shown("composer-input", false);
}
