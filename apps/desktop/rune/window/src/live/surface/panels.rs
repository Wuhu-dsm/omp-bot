//! 停驻区只呈现当前表面的内容。取消、继续和错误动作均交还 OMP。
use super::{State, role, span_text};
use crate::{
    Intent, dock,
    mounted::mounted_panel::PanelAction,
    shell::{action, label},
    skin::{glyph, palette},
};
use rune::{Color, Cursor, El, Icon, Key, KeyEvent, LoopSpec, Mods, Tx, col, icon, row};
use serde_json::Value;

#[derive(Default)]
pub(super) struct Panels {
    loader: Option<(String, String)>,
    pause: Option<Pause>,
    banner: Option<Banner>,
    toast: Option<String>,
}

struct Pause {
    session: String,
    counts: String,
    resume: Option<String>,
}

struct Banner {
    body: String,
    expanded: bool,
    details: Option<String>,
    dismiss: Option<String>,
}

impl Panels {
    pub(super) fn present(&self) -> bool {
        self.blocking() || self.banner.is_some() || self.toast.is_some()
    }
    pub(super) fn blocking(&self) -> bool {
        self.loader.is_some() || self.pause.is_some()
    }

    pub(super) fn project(&mut self, group: &[&Value]) {
        let root = group[0];
        let content = |n: &&Value| {
            let p = &n["p"];
            p["text"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| span_text(p))
        };
        let button_id = |act: &str| {
            group
                .iter()
                .find(|n| {
                    n["k"] == "button" && role(n) == "omp.btn" && n["p"]["actions"]["click"] == act
                })
                .and_then(|n| n["id"].as_str())
                .map(String::from)
        };
        match role(root) {
            "omp.toast.status" if root["k"] == "toast" => {
                self.toast = root["p"]["text"]
                    .as_str()
                    .filter(|t| !t.is_empty())
                    .map(String::from);
            }
            "omp.errorBanner" => {
                let body = group
                    .iter()
                    .find(|n| n["k"] == "text" && n["parent"] == root["id"])
                    .map(content)
                    .unwrap_or_default();
                self.banner = Some(Banner {
                    body,
                    expanded: root["p"]["align"] == "start",
                    details: button_id("details"),
                    dismiss: button_id("dismiss"),
                });
            }
            "omp.hook.loader" => {
                let mut message = group
                    .iter()
                    .find(|n| n["k"] == "text")
                    .map(content)
                    .unwrap_or_default();
                if message == "Sharing session..." {
                    message = "正在分享会话…".into();
                }
                self.loader = Some((root["id"].as_str().unwrap_or_default().into(), message));
            }
            "omp.overlay.pause" => {
                let part = |name: &str| {
                    group
                        .iter()
                        .find(|n| role(n) == name)
                        .map(content)
                        .unwrap_or_default()
                };
                let count =
                    |name: &str| part(name).split_whitespace().last()?.parse::<usize>().ok();
                let counts = match (
                    count("omp.pause.unsettled-turn-count"),
                    count("omp.pause.unfinished-job-count"),
                ) {
                    (Some(turns), Some(jobs)) => {
                        format!("正在等待 {turns} 轮对话和 {jobs} 个任务结束。")
                    }
                    _ => "主会话与子代理将在当前步骤完成后冻结。".into(),
                };
                self.pause = Some(Pause {
                    session: part("omp.pause.session"),
                    counts,
                    resume: button_id("resume"),
                });
            }
            _ => {}
        }
    }
}

pub(crate) fn editor_blocked(s: &State) -> bool {
    s.live.client && s.live.tree.last.is_some() && !s.show_approval && s.live.editor.is_null()
}

fn covered(s: &State) -> bool {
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

fn available(s: &State, id: &str) -> Option<PanelAction> {
    if !s.live.client
        || s.read_only
        || s.intent.is_some()
        || s.live.awaiting
        || s.live.edit_waiting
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

pub(super) fn button(s: &State, el: El, id: &str, hint: &str) -> El {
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

pub(crate) fn panel_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.live.client || covered(s) || (s.ui.overview && !crate::controls::stopping(s)) {
        return false;
    }
    let panels = &s.live.timeline.panels;
    let escape = ev.mods == Mods::NONE && ev.key == Key::Escape;
    let target = if let Some(pause) = &panels.pause {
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
    let Some(id) = target else {
        return false;
    };
    if !tx.key_repeat()
        && let Some(panel) = available(s, id)
    {
        s.intent = Some(Intent::Panel(panel));
    }
    true
}

fn amber(s: &State) -> Color {
    Color::srgb(if s.ui.dark { 0xf59e0b } else { 0xd97706 })
}

pub(crate) fn pause_bar(s: &State, view: El) -> El {
    let Some(pause) = &s.live.timeline.panels.pause else {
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
