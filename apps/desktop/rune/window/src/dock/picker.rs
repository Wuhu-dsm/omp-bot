//! dev 的共用输入器弹层。列表仅展示当前本地宿主实际绑定的目标，不建立新的配置来源。
use super::{actionable, attach, caption, completion, mix, tween};
use crate::{Intent, controls};
use crate::{
    State,
    skin::{glyph, palette},
};
use rune::{Align, Color, Cursor, El, Key, KeyEvent, Side, Tx, col, el, row, text_input};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Menu {
    Host,
    Projects,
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
            Self::Attach | Self::Files => "plus",
            Self::Model | Self::ModelList => "box",
            Self::Permission if s.ui.permission == "免审批" => "shield-check",
            Self::Permission => "lock-keyhole",
            Self::Context => unreachable!(),
        }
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
    s.controls.filter = Default::default();
    s.controls.provider.clear();
    close_unclaimed_picker(s);
}

fn close(s: &mut State, tx: &mut Tx) {
    if let Some(menu) = s.controls.menu {
        dismiss(s, tx);
        tx.focus(menu.key(), true);
    }
}

fn open(s: &mut State, tx: &mut Tx, menu: Menu) {
    if s.read_only
        || s.show_approval
        || s.draft.is_composing()
        || (matches!(menu, Menu::Model | Menu::ModelList) && s.sample["model_blocked"] == true)
    {
        return;
    }
    dismiss(s, tx);
    if menu == Menu::ModelList
        && controls::active(s)
        && !controls::stopping(s)
        && s.ui.model_picker.is_none()
        && let Some(id) = s.sample["actions"]["status.model"]
            .as_str()
            .filter(|id| !id.is_empty())
    {
        s.controls.pending_picker = Some(s.ui.current.clone());
        s.intent = Some(Intent::Action("status.model", id.into()));
    }
    s.controls.menu = Some(menu);
    tx.focus(
        if menu.search() {
            "picker-filter"
        } else {
            "picker-choice"
        },
        true,
    );
}

fn select(s: &mut State, tx: &mut Tx) {
    if let Some(menu) = s.controls.menu
        && menu.matched(s)
    {
        match menu {
            Menu::Model if !s.ui.model.is_empty() => open(s, tx, Menu::ModelList),
            Menu::ModelList => open(s, tx, Menu::Model),
            Menu::Attach => {
                dismiss(s, tx);
                tx.focus("editor", false);
                if !s.read_only && !s.draft.is_composing() {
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

fn rows(s: &State, menu: Menu) -> Vec<&String> {
    match menu {
        Menu::Files => completion::files(s, s.controls.filter.text.trim()),
        Menu::ModelList if s.ui.model_picker.is_some() => {
            let filter = s.controls.filter.text.trim().to_lowercase();
            s.ui.models
                .iter()
                .filter(|id| {
                    (s.controls.provider.is_empty() || provider(id) == s.controls.provider)
                        && id.to_lowercase().contains(&filter)
                })
                .collect()
        }
        _ => vec![],
    }
}

fn provider(id: &str) -> &str {
    id.split_once('/').map_or("", |(name, _)| name)
}
fn providers(s: &State) -> Vec<&str> {
    let mut names = vec![""];
    if s.ui.model_picker.is_some() {
        for model in &s.ui.models {
            let name = provider(model);
            if !names.contains(&name) {
                names.push(name);
            }
        }
    }
    names
}

fn model_label(id: &str) -> &str {
    id.split_once('/').map_or(id, |(_, name)| name)
}

fn choose(s: &mut State, tx: &mut Tx, index: usize, expect: Option<&str>) {
    let Some(menu) = s.controls.menu else { return };
    let Some(&id) = rows(s, menu).get(index) else {
        return;
    };
    if expect.is_some_and(|value| value != id)
        || !controls::active(s)
        || s.show_approval
        || s.controls.filter.is_composing()
    {
        return;
    }
    if menu == Menu::Files {
        attach(s, &id.clone(), tx);
    } else if let Some(node) = &s.ui.model_picker {
        s.intent = Some(Intent::Activate(node.clone(), id.clone()));
        s.controls.pending_picker = None;
        dismiss(s, tx);
        tx.focus("editor", false);
    }
}

fn key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(menu) = s.controls.menu else {
        return false;
    };
    if s.controls.filter.is_composing() {
        return false;
    }
    let count = rows(s, menu).len();
    let focused = tx
        .focused()
        .and_then(|id| id.strip_prefix("picker-item-"))
        .and_then(|id| id.parse::<usize>().ok());
    if let Some(index) = tx
        .focused()
        .and_then(|id| id.strip_prefix("provider-"))
        .and_then(|id| id.parse::<usize>().ok())
    {
        let names = providers(s);
        let count = names.len();
        let next = match key.key {
            Key::Left => (index + count - 1) % count,
            Key::Right => (index + 1) % count,
            Key::Home => 0,
            Key::End => count - 1,
            Key::Enter => return false,
            _ => index,
        };
        if next != index {
            s.controls.provider = names[next].into();
            tx.focus(format!("provider-{next}"), true);
            tx.scroll_to_y("picker-options", 0.);
            return true;
        }
    }
    match key.key {
        Key::Escape if menu == Menu::ModelList => open(s, tx, Menu::Model),
        Key::Escape if menu == Menu::Files => open(s, tx, Menu::Attach),
        Key::Escape => close(s, tx),
        Key::Enter if tx.key_repeat() => (),
        Key::Enter if matches!(tx.focused(), Some("backToEffort" | "manageProviders")) => {
            return false;
        }
        Key::Enter if count > 0 => choose(s, tx, focused.unwrap_or_default(), None),
        Key::Enter if tx.focused() == Some("picker-files") => open(s, tx, Menu::Files),
        Key::Enter
            if menu == Menu::Files
                || menu == Menu::ModelList
                    && (s.ui.model_picker.is_some() || s.controls.pending_picker.is_some()) => {}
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
        Key::Down | Key::Up
            if menu == Menu::Attach && controls::active(s) && !controls::stopping(s) =>
        {
            tx.focus(
                if tx.focused() == Some("picker-files") {
                    "picker-choice"
                } else {
                    "picker-files"
                },
                true,
            );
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
    let p = palette(s.ui.dark);
    let used = s.ui.context.unwrap_or_default().clamp(0., 1.);
    let mut ring = el()
        .size(17.3, 17.3)
        .radius(8.65)
        .border(2.7, p.ink.alpha(0.16));
    if used > 0. {
        let arc = std::f32::consts::TAU * 7.3 * used;
        ring = ring.child(
            el().size(17.3, 17.3)
                .radius(8.65)
                .border(2.7, p.secondary)
                .border_dash(arc, 48.)
                .rotate(-std::f32::consts::FRAC_PI_2),
        );
    }
    ring
}

pub(super) fn trigger(s: &State, menu: Menu) -> El {
    let p = palette(s.ui.dark);
    let narrow = s.column_width() <= 525.;
    let tiny = s.column_width() <= 400.;
    let selected = s.controls.menu.is_some_and(|m| m.key() == menu.key());
    let target = matches!(menu, Menu::Host | Menu::Projects);
    let model = menu == Menu::Model;
    let enabled =
        !s.read_only && !(model && (controls::stopping(s) || s.sample["model_blocked"] == true));
    let color = if selected || model {
        p.ink
    } else if target {
        mix(p.secondary, p.muted, 0.4)
    } else {
        p.secondary
    };
    let hover = if target {
        mix(p.stock, p.foil, 0.22)
    } else {
        p.hover
    };
    let base = if target {
        p.stock.alpha(0.83)
    } else {
        Color::TRANSPARENT
    };
    let label = menu.caption(s);
    let mut button = row()
        .key(menu.key())
        .h(30.)
        .radius(8.)
        .center()
        .hover_group_pointer()
        .label(label.to_owned())
        .help(label.to_owned())
        .fill(if selected { hover } else { base });
    if enabled {
        button = button.hover_fill(hover).press_fill(hover);
    }
    button = match menu {
        Menu::Attach => button
            .w(30.)
            .radius(15.)
            .child(glyph("plus", 20., color).group_color(p.ink)),
        Menu::Context => button.w(30.).child(meter(s)),
        _ => {
            let mut item = button
                // dev 的窄容器规则在 400px 下仍覆盖间距，只有字号进一步缩小。
                .px(if narrow { 6. } else { 8. })
                .gap(if narrow { 5. } else { 7. })
                .child(glyph(
                    menu.icon(s),
                    16.,
                    if model { p.violet } else { color },
                ));
            item = if menu == Menu::Projects {
                item.max_w_frac(if narrow { 0.40 } else { 0.43 }).shrink()
            } else if model {
                item.min_w(0.).shrink()
            } else {
                item.min_w(30.)
            };
            let hide = menu == Menu::Permission && narrow;
            if !(hide || menu == Menu::Host && tiny) {
                let size = if tiny && model || narrow && target {
                    13.
                } else {
                    14.
                };
                item = item.child(
                    caption(label, size, 400., color)
                        .group_color(p.ink)
                        .min_w(0.)
                        .shrink()
                        .truncate_fade(),
                );
            }
            if !hide {
                item = item.child(
                    glyph("chevron-down", 13., color)
                        .ml(-2.)
                        .group_color(p.ink)
                        .rotate(if selected { std::f32::consts::PI } else { 0. })
                        .rotate_motion(tween(s, 0.14)),
                );
            }
            item
        }
    };
    let button = actionable(s, button, enabled);
    if !enabled {
        return button.opacity(0.57);
    }
    button
        .preserve_focus_on_press(true)
        .on_press(move |s: &mut State, tx: &mut Tx| {
            if selected {
                close(s, tx)
            } else {
                open(s, tx, menu)
            }
        })
}

pub(super) fn targets(s: &State) -> El {
    let narrow = s.column_width() <= 525.;
    col().w_full().pb(6.).child(
        row()
            .key("targets")
            .w_full()
            .h(40.)
            .center_y()
            .px(if narrow { 2. } else { 6. })
            .gap(if narrow { 0. } else { 4. })
            .child(trigger(s, Menu::Host))
            .child(trigger(s, Menu::Projects)),
    )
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
        .press_fill(p.hover)
        .on_press(select);
    let button = match menu {
        Menu::Model => button.h(40.),
        Menu::Attach => button.min_h(30.).radius(6.).gap(8.).px(8.).py(4.),
        Menu::Permission => button.py(7.),
        _ => button,
    };
    let button = actionable(s, button, true)
        .focus_ring(1., -1., p.border)
        .hover_motion(tween(s, 0.1), tween(s, 0.1));
    if menu == Menu::Context {
        let (ratio, detail) = match s.ui.context {
            Some(_) => (
                s.ui.context_label.clone(),
                format!("上下文上限 {}", s.ui.context_limit),
            ),
            _ => ("暂无数据".to_string(), "本轮结束后由内核报告".to_string()),
        };
        return button.child(
            col()
                .w_full()
                .gap(4.)
                .child(
                    row()
                        .w_full()
                        .justify_between()
                        .child(caption("上下文用量", 14., 600., p.ink))
                        .child(caption(ratio, 14., 500., p.ink)),
                )
                .child(caption(detail, 13., 400., p.secondary)),
        );
    }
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
    if menu == Menu::Permission && s.ui.permission == "仅文本" {
        body = body.child(caption("不执行命令或写入文件", 13., 400., p.muted));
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

fn model_nav(s: &State) -> El {
    let p = palette(s.ui.dark);
    let back = actionable(
        s,
        el().key("backToEffort")
            .size(28., 28.)
            .center()
            .radius(8.)
            .label("返回当前模型")
            .help("返回当前模型")
            .hover_fill(p.hover),
        true,
    )
    .child(glyph("chevron-right", 16., p.secondary).rotate(std::f32::consts::PI))
    .on_press(|s: &mut State, tx: &mut Tx| open(s, tx, Menu::Model));
    let mut tabs = row()
        .grow(1.)
        .h(32.)
        .min_w(0.)
        .gap(2.)
        .padding(3.)
        .radius(10.)
        .scroll_x()
        .scroll_x_wheel(true)
        .fill(if s.ui.dark { p.stock } else { p.control });
    for (i, name) in providers(s).into_iter().enumerate() {
        let chosen = name == s.controls.provider;
        let tab = row()
            .key(format!("provider-{i}"))
            .center()
            .grow(1.)
            .min_h(26.)
            .max_w(166.)
            .px(9.)
            .radius(7.)
            .child(
                caption(
                    if name.is_empty() { "全部" } else { name },
                    13.,
                    if chosen { 500. } else { 400. },
                    if chosen { p.ink } else { p.secondary },
                )
                .truncate()
                .shrink(),
            );
        let tab = if chosen {
            tab.fill(if s.ui.dark {
                Color::srgb(0x343743)
            } else {
                p.popover
            })
        } else {
            tab.hover_fill(p.hover)
        };
        let name = name.to_owned();
        tabs = tabs.child(
            actionable(s, tab, true).on_press(move |s: &mut State, tx: &mut Tx| {
                s.controls.provider = name.clone();
                tx.scroll_to_y("picker-options", 0.);
            }),
        );
    }
    row()
        .w_full()
        .gap(5.)
        .center_y()
        .pt(3.)
        .pr(3.)
        .pb(4.)
        .child(back)
        .child(tabs)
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
    let p = palette(s.ui.dark);
    let width: f32 = match menu {
        Menu::Host => 200.,
        Menu::Projects => 284.,
        Menu::Model | Menu::ModelList => 328.,
        Menu::Permission => 240.,
        Menu::Attach => 188.,
        Menu::Files => 328.,
        Menu::Context => 376.,
    };
    let align = if matches!(menu, Menu::Permission | Menu::Context) {
        Align::End
    } else {
        Align::Start
    };
    let mut card = col()
        .key("composer-menu")
        .transition(rune::Transition::none())
        .w(width.min(s.ui.width - 20.))
        .padding(match menu {
            Menu::Model | Menu::ModelList | Menu::Files => 7.,
            Menu::Attach => 4.,
            _ => 6.,
        })
        .pt(match menu {
            Menu::Projects => 0.,
            Menu::Model | Menu::ModelList | Menu::Files => 7.,
            Menu::Attach => 4.,
            _ => 6.,
        })
        .radius(if menu == Menu::Attach { 12. } else { 16. })
        .border(1., p.cyan.alpha(0.2))
        .fill(p.popover)
        .shadow(8., 24., Color::BLACK.alpha(0.22))
        .anchored(menu.key(), Side::Top, align, 7.)
        .anchored_margin(10.)
        .raise()
        .on_key_preview(key)
        .on_focus_within_change(move |s: &mut State, within, tx| {
            if !within && s.controls.menu == Some(menu) && tx.focused() != Some(menu.key()) {
                dismiss(s, tx);
            }
        });
    if menu == Menu::Model {
        return card.child(choice(s, menu)).child(provider_link(s));
    }
    if menu == Menu::ModelList {
        card = card.child(model_nav(s));
    }
    if menu.search() {
        let hint = match menu {
            Menu::Projects => "搜索项目",
            Menu::Files => "搜索工作区文件",
            _ => "搜索模型或提供商",
        };
        card = card
            .child(
                row()
                    .w_full()
                    .h(if menu == Menu::ModelList { 38. } else { 42. })
                    .center_y()
                    .gap(9.)
                    .px(10.)
                    .child(glyph("search", 18., p.muted))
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
            controls::active(s) && !controls::stopping(s),
        )
        .child(glyph("paperclip", 16., p.secondary))
        .child(caption("添加文件", 14., 400., p.ink))
        .on_press(|s: &mut State, tx: &mut Tx| open(s, tx, Menu::Files));
        return card.child(files).child(choice(s, menu));
    }
    if menu == Menu::Files
        || menu == Menu::ModelList
            && (s.ui.model_picker.is_some() || s.controls.pending_picker.is_some())
    {
        let rows = rows(s, menu);
        if rows.is_empty() {
            let hint = if menu == Menu::Files {
                if s.ui.files.is_empty() {
                    "工作区没有可添加的文件"
                } else {
                    "没有匹配的项目文件"
                }
            } else if s.ui.model_picker.is_none() {
                "正在获取模型…"
            } else {
                "没有匹配的模型"
            };
            return card.child(caption(hint, 14., 400., p.muted).py(10.).px(10.));
        }
        let mut list = col()
            .key("picker-options")
            .w_full()
            .max_h((s.ui.height * 0.44).min(324.))
            .scroll(rune::ScrollSpec::default());
        for (i, id) in rows.into_iter().enumerate() {
            let file = menu == Menu::Files;
            let label = if file { id.as_str() } else { model_label(id) };
            let mut item = row()
                .key(format!("picker-item-{i}"))
                .center_y()
                .w_full()
                .min_h(if file { 34. } else { 36. })
                .gap(9.)
                .radius(8.)
                .px(10.)
                .py(6.)
                .hover_fill(p.hover)
                .press_fill(p.hover)
                .help(id.clone())
                .child(glyph(
                    if file { "file-text" } else { "box" },
                    16.,
                    if file { p.secondary } else { p.violet },
                ))
                .child(
                    caption(label, 14., 400., p.ink)
                        .grow(1.)
                        .min_w(0.)
                        .wrap_anywhere(),
                );
            if !file && (s.ui.model == label || s.ui.model == *id) {
                item = item.fill(p.hover).child(glyph("check", 16., p.ink));
            }
            let enabled = controls::active(s) && (!file || super::can_attach(s, id));
            list = list.child(super::bound_press(
                actionable(s, item, enabled),
                id,
                move |s, tx, id| choose(s, tx, i, Some(id)),
            ));
        }
        return if menu == Menu::ModelList {
            card.child(list).child(provider_link(s))
        } else {
            card.child(list)
        };
    }
    if menu.matched(s) {
        card.child(choice(s, menu))
    } else {
        let empty = if menu == Menu::Projects {
            "没有匹配的项目"
        } else {
            "没有匹配的模型"
        };
        card.child(caption(empty, 14., 400., p.muted).py(10.))
    }
}
