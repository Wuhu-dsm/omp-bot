//! dev 的共用输入器弹层。列表仅展示当前本地宿主实际绑定的目标，不建立新的配置来源。
mod effort;
mod frontier;
mod models;
#[cfg(all(test, feature = "snapshot"))]
mod tests;

pub(crate) use effort::effort_meter;
#[cfg(feature = "native")]
pub(crate) use effort::effort_slider;
pub(crate) use models::provider_logo;

use super::{actionable, attach, caption, completion, tween};
use crate::{Intent, controls};
use crate::{
    State,
    skin::{Glass, glass, glyph, palette},
};
use rune::{Align, Color, Cursor, El, Key, KeyEvent, Side, Tx, col, el, row, text_input};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Menu {
    Host,
    Projects,
    Branch,
    Attach,
    Files,
    Model,
    ModelList,
    Permission,
    Context,
}

impl Menu {
    fn key(self) -> &'static str {
        match self {
            Self::Host => "hostTrigger",
            Self::Projects => "projectTrigger",
            Self::Branch => "branchTrigger",
            Self::Attach | Self::Files => "attachBtn",
            Self::Model | Self::ModelList => "modelTrigger",
            Self::Permission => "permissionTrigger",
            Self::Context => "contextTrigger",
        }
    }

    fn caption(self, s: &State) -> &str {
        match self {
            Self::Host => "本机",
            Self::Projects if s.ui.project.is_empty() => "不选项目",
            Self::Projects => &s.ui.project,
            Self::Branch => s.ui.status.branch().unwrap_or("未检出分支"),
            Self::Attach | Self::Files => "添加内容",
            Self::Model | Self::ModelList if s.ui.model.is_empty() => "未选择模型",
            Self::Model | Self::ModelList => &s.ui.model,
            Self::Permission => &s.ui.permission,
            Self::Context => "查看上下文",
        }
    }

    fn icon(self, s: &State) -> &'static str {
        match self {
            Self::Host => "monitor",
            Self::Projects => "folder",
            Self::Branch => "branch",
            Self::Attach | Self::Files => "plus",
            Self::Model | Self::ModelList => "box",
            Self::Permission if s.ui.permission == "免审批" => "shield-check",
            Self::Permission => "lock-keyhole",
            Self::Context => unreachable!(),
        }
    }

    fn location(self) -> bool {
        matches!(self, Self::Host | Self::Projects | Self::Branch)
    }

    fn search(self) -> bool {
        matches!(self, Self::ModelList | Self::Projects | Self::Files)
    }

    fn matched(self, s: &State) -> bool {
        !self.search()
            || self
                .caption(s)
                .to_lowercase()
                .contains(&s.controls.filter.text.trim().to_lowercase())
    }
}

pub(crate) fn menu_open(s: &State) -> bool {
    s.controls.menu.is_some()
}

/// 用户在原生选择器挂载前退出时，由下一次宿主更新收尾。消费一次，不重发。
pub(crate) fn close_unclaimed_picker(s: &mut State) {
    if s.read_only || s.show_approval || s.controls.pending_picker.as_ref() != Some(&s.ui.current) {
        s.controls.pending_picker = None;
        return;
    }
    if s.controls.menu != Some(Menu::ModelList)
        && controls::active(s)
        && let Some(id) = &s.ui.model_picker
    {
        s.controls.pending_picker = None;
        s.intent = Some(Intent::Action("close", id.clone()));
    }
}

pub(crate) fn dismiss(s: &mut State, _: &mut Tx) {
    s.controls.menu = None;
    s.controls.menu_ring = false;
    s.controls.filter = Default::default();
    s.controls.provider.clear();
    s.controls.model_highlight = None;
    s.controls.model_effort = None;
    s.controls.pressed_item = None;
    s.controls.model_plot = false;
    close_unclaimed_picker(s);
}

fn close(s: &mut State, tx: &mut Tx) {
    if let Some(menu) = s.controls.menu {
        let ring = crate::shell::restore_ring(tx, s.controls.menu_ring);
        dismiss(s, tx);
        tx.focus(menu.key(), ring);
    }
}

pub(super) fn open(s: &mut State, tx: &mut Tx, menu: Menu) {
    if s.show_approval
        || s.draft.is_composing()
        || (s.read_only && menu != Menu::Context)
        || (menu.location() && (!s.welcome() || !s.ui.status.show_location()))
        || (matches!(menu, Menu::Model | Menu::ModelList) && s.model_blocked())
    {
        return;
    }
    if menu == Menu::Context {
        crate::shell::show_context(s, tx);
        return;
    }
    let ring = if s.controls.menu.is_some() {
        crate::shell::restore_ring(tx, s.controls.menu_ring)
    } else {
        crate::shell::keep_ring(tx)
    };
    dismiss(s, tx);
    if menu == Menu::ModelList
        && controls::active(s)
        && !controls::stopping(s)
        && s.ui.model_picker.is_none()
        && let Some(id) = s
            .action_target("status.model")
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
    {
        s.controls.pending_picker = Some(s.ui.current.clone());
        s.intent = Some(Intent::Action("status.model", id));
    }
    s.controls.menu = Some(menu);
    s.controls.menu_ring = ring;
    tx.focus(
        if menu.search() {
            "picker-filter"
        } else {
            "picker-choice"
        },
        ring,
    );
}

fn select(s: &mut State, tx: &mut Tx) {
    if let Some(menu) = s.controls.menu
        && menu.matched(s)
    {
        match menu {
            Menu::Model if !s.ui.model.is_empty() => open(s, tx, Menu::ModelList),
            Menu::Attach => {
                dismiss(s, tx);
                tx.focus("editor", false);
                if !s.read_only && !s.draft.is_composing() {
                    #[cfg(feature = "native")]
                    if s.live.is_client() {
                        super::paste::read_clipboard(s, tx, false);
                        return;
                    }
                    let root = s.ui.current.clone();
                    tx.read_clipboard(move |s: &mut State, content, tx| {
                        if tx.focused() == Some("editor")
                            && !s.read_only
                            && !s.draft.is_composing()
                            && root == s.ui.current
                        {
                            let _ = s.draft.paste(content.text());
                            completion::reset(s, tx);
                        }
                    });
                }
            }
            _ => close(s, tx),
        }
    }
}

fn choose_file(s: &mut State, tx: &mut Tx, index: usize, expect: Option<&str>) {
    if s.controls.menu != Some(Menu::Files)
        || !controls::active(s)
        || s.show_approval
        || s.controls.filter.is_composing()
    {
        return;
    }
    let files = completion::files(s, s.controls.filter.text.trim());
    if let Some(&id) = files.get(index)
        && expect.is_none_or(|value| value == id)
    {
        attach(s, &id.clone(), tx);
    }
}

fn key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(menu) = s.controls.menu else {
        return false;
    };
    if menu.location() && (!s.welcome() || !s.ui.status.show_location()) {
        dismiss(s, tx);
        return false;
    }
    if menu == Menu::ModelList {
        return models::key(s, key, tx);
    }
    if s.controls.filter.is_composing() {
        return false;
    }
    let count = if menu == Menu::Files {
        completion::files(s, s.controls.filter.text.trim()).len()
    } else {
        0
    };
    let focused = tx
        .focused()
        .and_then(|id| id.strip_prefix("picker-item-"))
        .and_then(|id| id.parse::<usize>().ok());
    match key.key {
        Key::Escape if menu == Menu::Files => open(s, tx, Menu::Attach),
        Key::Escape => close(s, tx),
        Key::Enter if tx.key_repeat() => (),
        Key::Enter if matches!(tx.focused(), Some("manageProviders" | "system-file-picker")) => {
            return false;
        }
        Key::Enter if count > 0 => choose_file(s, tx, focused.unwrap_or_default(), None),
        Key::Enter if tx.focused() == Some("picker-files") => open(s, tx, Menu::Files),
        Key::Enter if menu == Menu::Files => {}
        Key::Enter => select(s, tx),
        Key::Down | Key::Up if count > 0 => {
            let increment = if key.key == Key::Down { 1 } else { count };
            let index = (focused.map_or(0, |i| i + 1) + increment) % (count + 1);
            if index == 0 {
                tx.focus("picker-filter", true);
            } else {
                let target = format!("picker-item-{}", index - 1);
                tx.scroll_into_view_in("picker-options", &target);
                tx.focus(target, true);
            }
        }
        Key::Down | Key::Up if menu == Menu::Model => {
            tx.focus(
                if tx.focused() == Some("manageProviders") {
                    "picker-choice"
                } else {
                    "manageProviders"
                },
                true,
            );
        }
        Key::Down | Key::Up if menu == Menu::Attach && controls::active(s) => {
            #[cfg(feature = "native")]
            let native = s.live.is_client();
            #[cfg(not(feature = "native"))]
            let native = false;
            let items: &[_] = if native {
                &["system-file-picker", "picker-files", "picker-choice"]
            } else {
                &["picker-files", "picker-choice"]
            };
            let from = items.iter().position(|key| Some(*key) == tx.focused());
            let next = match (from, key.key == Key::Down) {
                (Some(i), true) => (i + 1) % items.len(),
                (Some(i), false) => (i + items.len() - 1) % items.len(),
                (None, true) => 0,
                (None, false) => items.len() - 1,
            };
            tx.focus(items[next], true);
        }
        Key::Down | Key::Up if menu.search() && menu.matched(s) && menu != Menu::Files => {
            let search = tx.focused() == Some("picker-filter");
            tx.focus(
                if search {
                    "picker-choice"
                } else {
                    "picker-filter"
                },
                true,
            );
        }
        Key::Home if menu.search() && tx.focused() != Some("picker-filter") => {
            tx.focus("picker-filter", true)
        }
        _ => return false,
    }
    true
}

fn meter(s: &State) -> El {
    const STROKE: f32 = 2.7;
    const RADIUS: f32 = 7.7;
    const DIAMETER: f32 = 2. * RADIUS + STROKE;
    let circle = |color| {
        el().size(DIAMETER, DIAMETER)
            .radius(DIAMETER / 2.)
            .border(STROKE, color)
    };
    let ink = palette(s.ui.dark).secondary;
    let mut ring = circle(ink.alpha(0.18));
    if let Some(used) = s.ui.status.context_fraction().filter(|&v| v > 0.) {
        let used = used.clamp(0., 1.);
        let mut fill = circle(ink);
        if used < 1. {
            let circumference = std::f32::consts::TAU * RADIUS;
            fill = fill.border_dash(circumference * used, circumference * (1. - used));
        }
        ring = ring.child(fill.inert());
    }
    ring.inert()
}

pub(super) fn rate(s: &State, width: f32, key: &'static str) -> Option<El> {
    let rate = s.ui.status.rate()?;
    let p = palette(s.ui.dark);
    let (left, right) = if width <= 390. {
        (4., 1.)
    } else {
        (9., 3.)
    };
    let mut label = format!("{rate:.1}");
    if label.ends_with(".0") {
        label.truncate(label.len() - 2);
    }
    label.push_str(" t/s");
    Some(
        caption(label, 12., 400., p.secondary)
            .key(key)
            .font_features([(*b"tnum", 1)])
            .ml(left)
            .mr(right)
            .help(format!("当前会话输出速度 · 每秒 {rate:.1} Token")),
    )
}

fn model_face(s: &State, base: El, label: &str, width: f32, color: Color) -> El {
    let p = palette(s.ui.dark);
    let compact = width <= 390.;
    let mut item = base
        .px(if compact { 5. } else { 9. })
        .gap(if compact { 4. } else { 6. })
        .border(1., p.border)
        .min_w(0.)
        .shrink();
    if width >= 520. {
        item = item.min_w(181.33).justify_between();
    }
    // 侧问和当前会话的快照可分批到达，模型不一致时不能借用能力图标。
    let current = label == s.ui.model;
    if current
        && width > 335.
        && let Some(level) = s.model_effort()
        && let Some(glyph) = effort::trigger_glyph(s, level)
    {
        item = item.child(glyph);
    }
    if !compact {
        item = item.child(if current {
            models::trigger_mark(s, color)
        } else {
            glyph("box", 14., color)
        });
    }
    item = item.child(
        caption(label, 13., 500., p.ink)
            .min_w(0.)
            .shrink()
            .truncate(),
    );
    if !compact && current && super::files::supports_pictures(s) {
        static VISION: rune::Icon = rune::Icon {
            name: "model-vision",
            view: 24.,
            body: r#"<g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></g>"#,
        };
        item = item.child(
            rune::icon(&VISION, 12.)
                .key("model-vision")
                .color(color)
                .inert(),
        );
    }
    item
}

fn permission_face(s: &State, base: El, width: f32, color: Color) -> El {
    let ink = palette(s.ui.dark).ink;
    let compact = width <= 390.;
    let mut item = base
        .px(if compact { 4. } else { 9. })
        .gap(if compact { 4. } else { 6. })
        .min_w(30.)
        .child(glyph(Menu::Permission.icon(s), 15., color).group_color(ink));
    if width > 450. {
        item = item.child(caption(&s.ui.permission, 13., 400., color).group_color(ink));
    }
    item
}

#[cfg(feature = "native")]
pub(crate) fn side_status(
    s: &State,
    mut tools: El,
    width: f32,
    model: &str,
    follow_main: bool,
    model_missing: bool,
    permission_readonly: bool,
    can_write: bool,
    open_model: impl Fn(&mut State, &mut Tx) + 'static,
    open_permission: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let p = palette(s.ui.dark);
    let color = if model_missing {
        Color::srgb(if s.ui.dark { 0xff7e85 } else { 0xac4338 })
    } else {
        p.secondary
    };
    let model_label = if !model.is_empty() {
        model
    } else {
        "未选模型"
    };
    let model_help = if model_missing {
        format!("侧问独立模型不可用 · {model_label}")
    } else if follow_main {
        format!("侧问跟随主会话模型 · {model_label}（点击切换）")
    } else {
        format!("侧问独立模型 · {model_label}（不影响主会话）")
    };
    let model_btn = crate::shell::action(
        s,
        row()
            .key("side-model")
            .h(28.)
            .center()
            .radius(14.)
            .max_w(181.),
        &model_help,
    )
    .on_press(open_model);
    let model_btn = if can_write {
        model_btn
    } else {
        model_btn.disabled(true).cursor(Cursor::Default)
    };
    tools = tools.child(model_face(s, model_btn, model_label, width, color));
    tools = tools
        .children(rate(s, width, "side-session-rate"))
        .child(el().grow(1.).min_w(4.));
    let perm_text = if permission_readonly {
        "只读工具"
    } else {
        "无工具"
    };
    let perm_icon = if permission_readonly {
        "shield-check"
    } else {
        "lock-keyhole"
    };
    let perm_help = if permission_readonly {
        "侧问权限：只读工具（read/grep/glob，与主线隔离）"
    } else {
        "侧问权限：纯问答（无工具，与主线隔离）"
    };
    let compact = width <= 390.;
    let mut policy = crate::shell::action(
        s,
        row()
            .key("side-permission")
            .h(28.)
            .px(if compact { 4. } else { 9. })
            .gap(if compact { 4. } else { 6. })
            .min_w(30.)
            .center()
            .radius(14.),
        perm_help,
    )
    .child(glyph(perm_icon, 15., p.secondary).group_color(p.ink))
    .on_press(open_permission);
    if width > 450. {
        policy = policy.child(caption(perm_text, 13., 400., p.secondary).group_color(p.ink));
    }
    let policy = if can_write {
        policy
    } else {
        policy.disabled(true).cursor(Cursor::Default)
    };
    tools = tools.child(policy);
    let hint = format!("当前会话 · {}", s.ui.status.context_hint());
    tools.child(
        el().key("side-context")
            .size(30., 30.)
            .center()
            .label(&hint)
            .help(hint)
            .child(meter(s)),
    )
}

pub(super) fn trigger(s: &State, menu: Menu) -> El {
    let p = palette(s.ui.dark);
    let width = s.column_width() - 20.;
    let compact = width <= 390.;
    let narrow_welcome = s.ui.width <= 600.;
    let selected = if menu == Menu::Context {
        crate::shell::context_open(s)
    } else {
        s.controls.menu.is_some_and(|m| m.key() == menu.key())
    };
    let target = menu.location();
    let model = menu == Menu::Model;
    let enabled = !s.show_approval
        && (menu == Menu::Context || !s.read_only)
        && !(model && (controls::stopping(s) || s.model_blocked()));
    let color = if selected && enabled {
        p.ink
    } else {
        p.secondary
    };
    let label = menu.caption(s);
    let mut button = row()
        .key(menu.key())
        .h(if target || matches!(menu, Menu::Attach | Menu::Context) {
            30.
        } else {
            28.
        })
        .radius(if target { 7. } else { 99. })
        .center()
        .label(label)
        .help(if menu == Menu::Context {
            s.ui.status.context_hint()
        } else {
            label.to_owned()
        });
    if enabled {
        button = button
            .hover_group_pointer()
            .fill(if selected {
                p.hover
            } else {
                Color::TRANSPARENT
            })
            .hover_fill(p.hover)
            .press_fill(p.picked);
        if !target {
            button = button.press_scale(0.96);
        }
    }
    let chevron = || {
        glyph("chevron-down", 13., color)
            .group_color(p.ink)
            .rotate(if selected { std::f32::consts::PI } else { 0. })
            .rotate_motion(tween(s, 0.14))
    };
    button = match menu {
        Menu::Attach => button
            .w(30.)
            .child(glyph("plus", 18., color).group_color(p.ink)),
        Menu::Context => button.w(30.).child(meter(s)),
        Menu::Model => model_face(s, button, label, width, color)
            .children((!compact).then(|| chevron().ml(-2.))),
        Menu::Permission => permission_face(s, button, width, color)
            .children((width > 450.).then(|| chevron().ml(-2.))),
        _ => button
            .px(if narrow_welcome { 4. } else { 8. })
            .gap(if narrow_welcome { 4. } else { 7. })
            .min_w(0.)
            .shrink()
            .child(glyph(menu.icon(s), 16., color).group_color(p.ink))
            .child(
                caption(label, if narrow_welcome { 13. } else { 14. }, 400., color)
                    .group_color(p.ink)
                    .min_w(0.)
                    .shrink()
                    .truncate(),
            )
            .child(chevron()),
    };
    let button = actionable(s, button, enabled);
    if !enabled {
        return button.opacity(if target { 0.53 } else { 0.5 });
    }
    button
        .preserve_focus_on_press(true)
        .on_press(move |s: &mut State, tx: &mut Tx| {
            if selected && menu != Menu::Context {
                close(s, tx)
            } else {
                open(s, tx, menu)
            }
        })
}

pub(super) fn targets(s: &State) -> El {
    let mut bar = row()
        .key("targets")
        .w_full()
        .h(42.)
        .pt(6.)
        .items_start()
        .px(6.)
        .gap(4.)
        .child(trigger(s, Menu::Host))
        .child(trigger(s, Menu::Projects));
    if s.ui.status.branch().is_some() {
        bar = bar.child(trigger(s, Menu::Branch));
    }
    bar
}

fn choice(s: &State, menu: Menu) -> El {
    let p = palette(s.ui.dark);
    let button = row()
        .key("picker-choice")
        .center_y()
        .w_full()
        .min_h(34.)
        .radius(8.)
        .gap(9.)
        .px(10.)
        .py(6.)
        .hover_fill(p.hover)
        .press_fill(p.picked)
        .on_press(select);
    let button = match menu {
        Menu::Model => button.h(40.),
        Menu::Attach => button.min_h(30.).radius(6.).gap(8.).px(8.).py(4.),
        Menu::Permission => button.gap(8.).px(9.).py(7.).radius(9.),
        _ => button,
    };
    let button = actionable(s, button, true);
    if menu == Menu::Model && !s.ui.model.is_empty() {
        return button
            .child(glyph("box", 18., p.violet))
            .child(
                caption(menu.caption(s), 15., 500., p.ink)
                    .grow(1.)
                    .min_w(0.)
                    .truncate(),
            )
            .child(caption("本机兼容服务", 12., 400., p.muted))
            .child(glyph("chevron-right", 13., p.muted));
    }
    let label = if menu == Menu::Attach {
        "粘贴文本"
    } else {
        menu.caption(s)
    };
    let mut body = col()
        .grow(1.)
        .min_w(0.)
        .child(caption(label, 14., 400., p.ink).wrap_anywhere());
    if menu == Menu::Permission {
        let detail = match s.ui.permission.as_str() {
            "仅文本" => "当前宿主不执行工具或写入文件。",
            "写入前审批" => "写入文件前需要批准。",
            "免审批" => "当前宿主无需交互批准。",
            _ => "使用当前宿主的审批策略。",
        };
        body = body.child(caption(detail, 12.5, 400., p.secondary).wrap_anywhere());
    }
    let icon = if menu == Menu::Attach {
        "paperclip"
    } else {
        menu.icon(s)
    };
    let button = button.child(glyph(icon, 16., p.secondary)).child(body);
    match menu {
        Menu::Attach => button.child(caption("Ctrl+V", 13., 400., p.muted)),
        _ => button.child(glyph("check", 16., p.ink)),
    }
}

fn provider_link(s: &State) -> El {
    let p = palette(s.ui.dark);
    actionable(
        s,
        row()
            .key("manageProviders")
            .center_y()
            .w_full()
            .min_h(34.)
            .gap(9.)
            .radius(8.)
            .px(10.)
            .py(6.)
            .hover_fill(p.hover)
            .help("当前版本仅可查看本机连接信息"),
        true,
    )
    .child(caption("管理供应商", 14., 400., p.secondary).grow(1.))
    .child(caption("仅查看", 12., 400., p.muted))
    .child(glyph("chevron-right", 13., p.muted))
    .on_press(crate::shell::show_provider)
}

pub(super) fn popup(s: &State, menu: Menu) -> El {
    if menu.location() && (!s.welcome() || !s.ui.status.show_location()) {
        return el();
    }
    let p = palette(s.ui.dark);
    let width: f32 = match menu {
        Menu::Host => 216.,
        Menu::Projects => 216.,
        Menu::Branch => 432.,
        Menu::Model => 328.,
        Menu::ModelList => models::width(s),
        Menu::Permission => 306.,
        Menu::Attach => 244.,
        Menu::Files => 328.,
        Menu::Context => unreachable!("上下文面板由 shell 打开"),
    };
    let width = width.min(s.ui.width - 20.);
    let frame = col()
        .key("composer-menu")
        .transition(rune::Transition::none())
        .w(width)
        .raise()
        .on_key_preview(key)
        .on_focus_within_change(move |s: &mut State, within, tx| {
            if !within && s.controls.menu == Some(menu) && tx.focused() != Some(menu.key()) {
                dismiss(s, tx);
            }
        });
    if menu == Menu::ModelList {
        return frame
            .anchored_fit("composer", Side::Top, Align::Center, 8.)
            .anchored_in("conversation")
            .anchored_margin(8.)
            .child(models::body(s, width));
    }
    let align = if matches!(menu, Menu::Model | Menu::Permission) {
        Align::End
    } else {
        Align::Start
    };
    let radius = match menu {
        Menu::Attach => 12.,
        Menu::Permission => 17.,
        _ if menu.location() => 13.,
        _ => 16.,
    };
    let pad = match menu {
        Menu::Model | Menu::Files => 7.,
        Menu::Attach => 4.,
        _ => 5.,
    };
    let mut card = glass(
        frame
            .padding(pad)
            .pt(if menu == Menu::Projects { 0. } else { pad })
            .anchored(menu.key(), Side::Top, align, 7.)
            .anchored_margin(10.),
        s.ui.frost(),
        width,
        radius,
        Glass::Popover,
    );
    if menu == Menu::Model {
        return card.child(choice(s, menu)).child(provider_link(s));
    }
    if menu == Menu::Permission {
        return card
            .child(
                caption("本地权限", 13., 550., p.secondary)
                    .px(9.)
                    .pt(3.)
                    .pb(4.),
            )
            .child(choice(s, menu))
            .child(el().w_full().h(1.).fill(p.line))
            .child(
                caption(
                    "审批策略由宿主启动时确定，不能在这里放宽。",
                    12.,
                    400.,
                    p.secondary,
                )
                .px(10.)
                .py(7.)
                .wrap_anywhere(),
            );
    }
    if menu.search() {
        let hint = if menu == Menu::Projects {
            "搜索项目"
        } else {
            "搜索工作区文件"
        };
        card = card
            .child(
                row()
                    .w_full()
                    .h(if menu == Menu::Projects { 34. } else { 42. })
                    .center_y()
                    .gap(8.)
                    .px(8.)
                    .child(glyph("search", 16., p.muted))
                    .child(
                        text_input(&s.controls.filter, crate::skin::font(14., 400.))
                            .key("picker-filter")
                            .single_line()
                            .cursor(Cursor::Text)
                            .placeholder(hint, p.muted)
                            .color(p.ink)
                            .caret_color(p.violet)
                            .grow(1.)
                            .min_w(0.)
                            .on_edit(|s: &mut State| &mut s.controls.filter),
                    ),
            )
            .child(el().w_full().h(1.).mb(5.).fill(p.line));
    }
    if menu == Menu::Attach {
        #[cfg(feature = "native")]
        let card = if s.live.is_client() {
            card.child(
                actionable(
                    s,
                    row()
                        .key("system-file-picker")
                        .w_full()
                        .min_h(34.)
                        .px(8.)
                        .gap(8.)
                        .center_y()
                        .hover_fill(p.hover)
                        .child(glyph("paperclip", 16., p.secondary))
                        .child(caption("选择文件…", 14., 450., p.ink).grow(1.))
                        .child(caption("图片上限 20 MiB", 11., 400., p.muted)),
                    controls::active(s),
                )
                .on_press(super::files::pick),
            )
        } else {
            card
        };
        let files = actionable(
            s,
            row()
                .key("picker-files")
                .w_full()
                .min_h(30.)
                .radius(6.)
                .center_y()
                .gap(8.)
                .px(8.)
                .py(4.)
                .hover_fill(p.hover)
                .press_fill(p.hover),
            controls::active(s),
        )
        .child(glyph("paperclip", 16., p.secondary))
        .child(caption("添加文件", 14., 400., p.ink))
        .on_press(|s: &mut State, tx: &mut Tx| open(s, tx, Menu::Files));
        return card.child(files).child(choice(s, menu));
    }
    if menu == Menu::Files {
        let rows = completion::files(s, s.controls.filter.text.trim());
        if rows.is_empty() {
            let hint = if s.ui.files.is_empty() {
                "工作区没有可添加的文件"
            } else {
                "没有匹配的项目文件"
            };
            return card.child(caption(hint, 14., 400., p.muted).py(10.).px(10.));
        }
        let mut list = col()
            .key("picker-options")
            .w_full()
            .max_h((s.ui.height * 0.44).min(324.))
            .scroll(rune::ScrollSpec::default());
        for (i, id) in rows.into_iter().enumerate() {
            let item = row()
                .key(format!("picker-item-{i}"))
                .center_y()
                .w_full()
                .min_h(34.)
                .gap(9.)
                .radius(8.)
                .px(10.)
                .py(6.)
                .hover_fill(p.hover)
                .press_fill(p.hover)
                .help(id.clone())
                .child(glyph("file-text", 16., p.secondary))
                .child(
                    caption(id.as_str(), 14., 400., p.ink)
                        .grow(1.)
                        .min_w(0.)
                        .wrap_anywhere(),
                );
            let enabled = controls::active(s) && super::can_attach(s, id);
            list = list.child(super::bound_press(
                actionable(s, item, enabled),
                id,
                move |s, tx, id| choose_file(s, tx, i, Some(id)),
            ));
        }
        return card.child(list);
    }
    if menu.matched(s) {
        card = card.child(choice(s, menu));
    } else {
        card = card.child(
            caption("没有匹配的项目", 14., 400., p.muted)
                .px(10.)
                .py(10.),
        );
    }
    let reason = match menu {
        Menu::Host => "当前只绑定本机宿主。",
        Menu::Projects => "只能使用当前宿主绑定的项目。",
        Menu::Branch => "当前宿主固定在此检出位置，不能从窗口切换分支或工作树。",
        _ => return card,
    };
    card.child(
        caption(reason, 12., 400., p.secondary)
            .px(10.)
            .py(7.)
            .wrap_anywhere(),
    )
}
