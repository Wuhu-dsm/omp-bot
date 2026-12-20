//! 只保留焦点所在选项。现有值来自 OMP 的挂载树，确认后交给原生 ChoiceList。
use super::*;

pub(super) fn mounted(message: &Value) -> Option<&'static str> {
    if message["page"] != "updates" || message["names"] != json!(["auto", "notify"]) {
        return None;
    }
    match message["selected"].as_str()? {
        "auto" => Some("auto"),
        "notify" => Some("notify"),
        _ => None,
    }
}

fn key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let id = match tx.focused() {
        Some("setup-auto") => "auto",
        Some("setup-notify") => "notify",
        _ => return false,
    };
    if !visible(s) || !s.live.setup.as_ref().is_some_and(|v| v.accepts(id)) {
        return false;
    }
    if key.mods.ctrl && matches!(&key.key,Key::Text(t) if t.eq_ignore_ascii_case("c")) {
        if !tx.key_repeat() {
            send(s, "cancel");
        }
        return true;
    }
    if key.mods != rune::Mods::NONE {
        return false;
    }
    let next = match &key.key {
        Key::Up | Key::Down if id == "notify" => "setup-auto",
        Key::Up | Key::Down => "setup-notify",
        Key::Text(t) if t == "1" => "setup-auto",
        Key::Text(t) if t == "2" => "setup-notify",
        Key::Enter => {
            if !tx.key_repeat() {
                send(s, id);
            }
            return true;
        }
        _ => return false,
    };
    tx.focus(next, true);
    true
}

pub(super) fn choices(s: &State, p: Palette, rev: u64, selected: &str) -> El {
    let mut list = col()
        .key("setup-update-options")
        .w_full()
        .gap(8.)
        .on_key_preview(key);
    for (id, digit, title) in [("auto", "1", "自动更新"), ("notify", "2", "仅通知")] {
        let active = selected == id;
        let ink = if active { accent(s) } else { p.secondary };
        let button = row()
            .key(format!("setup-{id}"))
            .w_full()
            .h(38.)
            .px(12.)
            .gap(10.)
            .center_y()
            .radius(9.)
            .border(1., if active { accent(s) } else { p.line })
            .fill(if active { p.hover } else { p.popover })
            .child(label(digit, 13., 500., ink))
            .child(label(title, 13., 500., p.ink).grow(1.));
        let button = if active {
            button.child(
                glyph("check", 15., ink)
                    .key(format!("check-{id}"))
                    .transition(rune::Transition::none()),
            )
        } else {
            button
        };
        list = list.child(
            action(s, button, title)
                .label(title)
                .a11y_selected(active)
                .on_focus_change(move |s: &mut State, focused, _| {
                    if focused
                        && let Some(v) = s.live.setup.as_mut()
                        && v.rev == rev
                        && v.accepts(id)
                    {
                        v.selected = Some(id);
                    }
                })
                .on_press(move |s: &mut State| {
                    if s.live.setup.as_ref().is_some_and(|v| v.rev == rev) {
                        send(s, id);
                    }
                }),
        );
    }
    list.child(
        label(
            "点击选项或按 Enter 保存。当前版本不会联网检查或安装更新。",
            13.,
            400.,
            p.secondary,
        )
        .wrap(),
    )
}
