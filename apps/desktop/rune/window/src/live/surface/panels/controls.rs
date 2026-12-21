use super::*;

pub(super) fn overlay_base_ready(s: &State) -> bool {
    s.live.is_client()
        && !s.live.tree.suspended
        && !s.live.tree.blocking_panel()
        && !s.read_only
        && s.intent.is_none()
        && !s.live.is_awaiting()
        && !s.live.is_edit_waiting()
        && s.live.binding["window"] == s.live.key
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !covered(s)
}

pub(super) fn mounted_hotkeys_close(tree: &crate::mounted::Surface, id: &str) -> bool {
    let Some(node) = tree.nodes.get(id) else {
        return false;
    };
    if !tree.interactive(node)
        || node.data["k"] != "button"
        || node.data["p"]["role"] != "omp.btn"
        || node.data["p"]["actions"]["click"] != "close"
    {
        return false;
    }
    let parent = |n: &Node| tree.panel_parent(n);
    let Some(actions) = parent(node) else {
        return false;
    };
    if actions.data["k"] != "row" || actions.data["p"]["role"] != "omp.actions" {
        return false;
    }
    let Some(body) = parent(actions) else {
        return false;
    };
    if body.data["k"] != "col" {
        return false;
    }
    let Some(overlay) = parent(body) else {
        return false;
    };
    overlay.data["k"] == "overlay"
        && overlay.data["p"]["role"] == "omp.overlay.hotkeys"
        && tree.visible(overlay)
}

pub(super) fn hotkeys_close_available(s: &State, id: &str) -> bool {
    overlay_base_ready(s) && mounted_hotkeys_close(&s.live.tree, id)
}

pub(super) fn history_available(s: &State, id: &str) -> bool {
    if !overlay_base_ready(s) || s.live.timeline.panels.hotkeys.is_some() {
        return false;
    }
    s.live.tree.nodes.get(id).is_some_and(|node| {
        node.data["k"] == "picker"
            && node.data["p"]["noun"] == "prompts"
            && s.live.tree.interactive(node)
    })
}

pub(crate) fn editor_blocked(s: &State) -> bool {
    s.live.is_client() && s.live.tree.last.is_some() && !s.show_approval && s.live.editor.is_null()
}

pub(super) fn covered(s: &State) -> bool {
    s.ui.modal()
        || s.ui.search_menu.is_some()
        || s.ui.model_picker.is_some()
        || dock::menu_open(s)
        || s.show_approval
        || (s.ui.width <= 850. && !s.ui.collapsed)
        || s.draft.is_composing()
        || s.ui.search.is_composing()
        || s.controls.filter.is_composing()
}

pub(super) fn available(s: &State, id: &str) -> Option<PanelAction> {
    if !s.live.is_client()
        || s.read_only
        || s.intent.is_some()
        || s.live.is_awaiting()
        || s.live.is_edit_waiting()
        || s.live.binding["window"] != s.live.key
        || s.live.binding["approval"]
            .as_str()
            .is_some_and(|v| !v.is_empty())
        || covered(s)
    {
        return None;
    }
    s.live.tree.panel_action(id)
}

pub(in crate::live::surface) fn button(s: &State, el: El, id: &str, hint: &str) -> El {
    let el = action(s, el.label(hint), hint).preserve_focus_on_press(true);
    let Some(panel) = available(s, id) else {
        return el.disabled(true).cursor(Cursor::Default).opacity(0.45);
    };
    let identity = format!("{}:{}:{panel:?}", s.live.binding, s.live.tree.id);
    dock::bound_press(el, &identity, move |s, _, _| {
        if available(s, &panel.id).as_ref() == Some(&panel) {
            s.intent = Some(Intent::Panel(panel.clone()));
        }
    })
}

fn single_printable_char(text: &str) -> bool {
    let mut chars = text.chars();
    let Some(ch) = chars.next() else {
        return false;
    };
    chars.next().is_none() && !ch.is_control() && ch != '\x7f'
}

pub(crate) fn panel_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.live.is_client() || covered(s) {
        return false;
    }
    let panels = &s.live.timeline.panels;
    let block_overview = s.ui.overview && !crate::controls::stopping(s);
    let escape = ev.mods == Mods::NONE && ev.key == Key::Escape;
    let target = if block_overview {
        None
    } else if let Some(pause) = &panels.pause {
        let key = ev.mods == Mods::NONE
            && (ev.key == Key::Enter || matches!(&ev.key, Key::Text(t) if t==" "));
        let ctrl_c = ev.mods.ctrl
            && !ev.mods.logo
            && !ev.mods.alt
            && !ev.mods.shift
            && (matches!(ev.key, Key::Command('c' | 'C'))
                || matches!(&ev.key,Key::Text(t) if t.eq_ignore_ascii_case("c")));
        if !(escape || key || ctrl_c) {
            return false;
        }
        pause.resume.as_deref()
    } else if escape {
        panels.loader.as_ref().map(|(id, _)| id.as_str())
    } else {
        None
    };
    if let Some(id) = target {
        if !tx.key_repeat()
            && let Some(panel) = available(s, id)
        {
            s.intent = Some(Intent::Panel(panel));
        }
        return true;
    }
    let shell_chord = ev.mods.ctrl
        && !ev.mods.alt
        && !ev.mods.shift
        && !ev.mods.logo
        && (matches!(
            &ev.key,
            Key::Command('b' | 'B' | 'k' | 'K' | ',' | 'n' | 'N' | 'r' | 'R')
        ) || matches!(
            &ev.key,
            Key::Text(t) if matches!(t.as_str(), "b" | "B" | "k" | "K" | "," | "n" | "N" | "r" | "R")
        ));
    if let Some(sheet) = &panels.hotkeys {
        if shell_chord {
            return true;
        }
        if !escape {
            return false;
        }
        if !tx.key_repeat()
            && let Some(close) = &sheet.close
            && hotkeys_close_available(s, &close.id)
        {
            s.intent = Some(Intent::Action("close", close.id.clone()));
        }
        return true;
    }
    if let Some(history) = &panels.history {
        if shell_chord {
            return true;
        }
        let picker_id = history.id.clone();
        if escape {
            if !tx.key_repeat() && history.can_close && history_available(s, &picker_id) {
                s.intent = Some(Intent::Action("close", picker_id));
            }
            return true;
        }
        let enabled_ids: Vec<String> = history
            .items
            .iter()
            .filter(|item| item.enabled)
            .map(|item| item.id.clone())
            .collect();
        let current = history
            .selected
            .as_deref()
            .and_then(|id| enabled_ids.iter().position(|other| other == id));
        match ev.key {
            Key::Enter if ev.mods == Mods::NONE => {
                if !tx.key_repeat()
                    && let Some(idx) = current
                    && history_available(s, &picker_id)
                {
                    s.live.completing = Some(crate::live::composer::Pending::capture(s));
                    s.intent = Some(Intent::Activate(picker_id, enabled_ids[idx].clone()));
                }
                return true;
            }
            Key::Up | Key::Down | Key::PageUp | Key::PageDown | Key::Home | Key::End
                if ev.mods == Mods::NONE && !enabled_ids.is_empty() =>
            {
                let last = enabled_ids.len() - 1;
                let next = match (current, ev.key.clone()) {
                    (_, Key::Home) => 0,
                    (_, Key::End) => last,
                    (None, _) => 0,
                    (Some(i), Key::Up) => i.saturating_sub(1),
                    (Some(i), Key::Down) => (i + 1).min(last),
                    (Some(i), Key::PageUp) => i.saturating_sub(8),
                    (Some(i), Key::PageDown) => (i + 8).min(last),
                    _ => unreachable!(),
                };
                if current != Some(next) && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Complete(picker_id, enabled_ids[next].clone()));
                }
                return true;
            }
            Key::Delete if ev.mods == Mods::NONE => {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw("\x1b[3~".into()));
                }
                return true;
            }
            Key::Backspace if ev.mods == Mods::NONE => {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw("\x7f".into()));
                }
                return true;
            }
            Key::Text(ref t)
                if !ev.mods.ctrl
                    && !ev.mods.alt
                    && !ev.mods.logo
                    && !ev.mods.cmd
                    && single_printable_char(t) =>
            {
                if !tx.key_repeat() && history_available(s, &picker_id) {
                    s.intent = Some(Intent::Raw(t.clone()));
                }
                return true;
            }
            _ => return false,
        }
    }
    false
}

pub(super) fn amber(s: &State) -> Color {
    Color::srgb(if s.ui.dark { 0xf59e0b } else { 0xd97706 })
}

pub(crate) fn pause_bar(s: &State, mut view: El) -> El {
    let panels = &s.live.timeline.panels;
    if !panels.blocking() {
        if let Some(sheet) = &panels.hotkeys {
            view = view.child(hotkeys_overlay(s, sheet));
        } else if let Some(history) = &panels.history {
            view = view.child(history_overlay(s, history));
        }
    }
    let Some(pause) = &panels.pause else {
        return view;
    };
    let p = palette(s.ui.dark);
    let color = amber(s);
    let text = format!("{}点击底栏的继续按钮即可恢复运行。", pause.counts);
    static PAUSE: Icon = Icon {
        name: "pause",
        view: 24.,
        body: r#"<path fill="currentColor" d="M5 3h5v18H5zM14 3h5v18h-5z"/>"#,
    };
    view.child(
        row()
            .key("pause-notice")
            .w_full()
            .min_h(32.)
            .py(5.)
            .px(16.)
            .center()
            .gap(8.)
            .fill(color.alpha(0.12))
            .help(format!("{}  {text}", pause.session))
            .child(
                row()
                    .center_y()
                    .gap(4.)
                    .child(icon(&PAUSE, 12.).color(color))
                    .child(label("已全局暂停", 12., 640., color)),
            )
            .child(
                label(text, 12., 400., p.secondary)
                    .min_w(0.)
                    .shrink()
                    .truncate_fade(),
            ),
    )
}


pub(crate) fn resume_button(s: &State) -> Option<El> {
    let id = s.live.timeline.panels.pause.as_ref()?.resume.as_ref()?;
    static PLAY: Icon = Icon {
        name: "play",
        view: 24.,
        body: r#"<path fill="currentColor" d="M5 4Q5 1 8 3L21 11Q23 12 21 13L8 21Q5 23 5 20z"/>"#,
    };
    let el = row()
        .key("pauseToggleBtn")
        .size(28., 28.)
        .radius(14.)
        .center()
        .fill(amber(s))
        .child(icon(&PLAY, 13.).color(Color::srgb(0x161107)));
    Some(button(s, el, id, "继续运行（释放全局暂停）"))
}

pub(crate) fn notices(s: &State, mut draft: El) -> El {
    let panels = &s.live.timeline.panels;
    if !panels.present() {
        return draft;
    }
    let p = palette(s.ui.dark);
    let bar = || {
        row()
            .w_full()
            .px(12.)
            .py(7.)
            .center_y()
            .gap(7.)
            .radius(10.)
            .mb(6.)
            .fill(p.popover.alpha(0.96))
    };
    if let Some(text) = &panels.toast {
        draft = draft.child(
            bar().key("omp-toast").child(
                label(text, 13., 450., p.ink)
                    .wrap_anywhere()
                    .selectable(true),
            ),
        );
    }
    if let Some(error) = &panels.banner {
        let color = Color::srgb(if s.ui.dark { 0xfb7185 } else { 0xe11d48 });
        let body = label(&error.body, 12., 450., color)
            .wrap_anywhere()
            .selectable(true);
        let mut msg = bar().key("error-banner").child(
            col()
                .min_w(0.)
                .grow(1.)
                .shrink()
                .max_h(s.ui.height * 0.24)
                .scroll(rune::ScrollSpec::default())
                .child(body),
        );
        if let Some(id) = &error.details {
            let hint = if error.expanded { "收起" } else { "详情" };
            let el = row()
                .key("error-details")
                .px(8.)
                .h(26.)
                .center()
                .radius(8.)
                .child(label(hint, 12., 500., p.secondary));
            msg = msg.child(button(s, el, id, hint));
        }
        if let Some(id) = &error.dismiss {
            let el = row()
                .key("error-dismiss")
                .size(26., 26.)
                .center()
                .radius(8.)
                .child(glyph("close", 14., p.secondary));
            msg = msg.child(button(s, el, id, "关闭错误提示"));
        }
        draft = draft.child(msg);
    }
    if let Some((id, message)) = &panels.loader {
        static RING: Icon = Icon {
            name: "loading",
            view: 20.,
            body: r##"<defs><linearGradient id="prism" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f43f7f"/><stop offset="50%" stop-color="currentColor"/><stop offset="100%" stop-color="#00cbe0"/></linearGradient></defs><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="2"/><circle cx="10" cy="10" r="7.5" fill="none" stroke="url(#prism)" stroke-width="2" stroke-linecap="round" stroke-dasharray="30 20"/>"##,
        };
        let mut ring = icon(&RING, 15.).key("loader-ring").color(p.violet);
        if !s.ui.reduced {
            ring = ring.looping(LoopSpec::rotation(1.1));
        }
        let cancel = row()
            .key("loader-cancel")
            .h(28.)
            .px(9.)
            .center()
            .radius(8.)
            .child(label("取消", 13., 500., p.secondary));
        draft = draft.child(
            bar()
                .key("loading-notice")
                .child(ring)
                .child(
                    label(message, 13., 450., p.secondary)
                        .min_w(0.)
                        .grow(1.)
                        .wrap_anywhere(),
                )
                .child(button(s, cancel, id, "取消等待（Esc）")),
        );
    }
    draft
}
