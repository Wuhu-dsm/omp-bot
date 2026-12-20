//! dev 的共用输入器弹层。列表仅展示当前本地宿主实际绑定的目标，不建立新的配置来源。
mod effort;
mod frontier;
mod models;
#[cfg(all(test, feature = "snapshot"))]
mod tests;

pub(crate) use effort::{effort_meter, effort_slider};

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
    s.controls.model_highlight = None;
    s.controls.model_effort = None;
    s.controls.pressed_item = None;
    s.controls.model_plot = false;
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
        Key::Enter if tx.focused() == Some("manageProviders") => return false,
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
            if model
                && !tiny
                && let Some(effort) = s.sample["model_effort"]
                    .as_str()
                    .filter(|value| !value.is_empty())
            {
                item = item.child(caption(effort, 12., 500., p.muted).truncate().shrink());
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
        Menu::Model => 328.,
        Menu::ModelList => models::width(s),
        Menu::Permission => 240.,
        Menu::Attach => 188.,
        Menu::Files => 328.,
        Menu::Context => 376.,
    };
    let align = if matches!(
        menu,
        Menu::Model | Menu::ModelList | Menu::Permission | Menu::Context
    ) {
        Align::End
    } else {
        Align::Start
    };
    let paired = menu == Menu::ModelList && width >= models::TWO_PANES;
    let anchor = if menu == Menu::ModelList {
        "composer"
    } else {
        menu.key()
    };
    let mut card = col()
        .key("composer-menu")
        .transition(rune::Transition::none())
        .w(width.min(s.ui.width - 20.))
        .padding(match menu {
            Menu::ModelList => 6.,
            Menu::Model | Menu::Files => 7.,
            Menu::Attach => 4.,
            _ => 6.,
        })
        .pt(match menu {
            Menu::Projects => 0.,
            Menu::Model | Menu::Files => 7.,
            Menu::Attach => 4.,
            _ => 6.,
        })
        .radius(match menu {
            Menu::Attach => 12.,
            Menu::ModelList => 19.,
            _ => 16.,
        })
        .anchored(anchor, Side::Top, align, 7.)
        .anchored_margin(10.)
        .raise()
        .on_key_preview(key)
        .on_focus_within_change(move |s: &mut State, within, tx| {
            if !within && s.controls.menu == Some(menu) && tx.focused() != Some(menu.key()) {
                dismiss(s, tx);
            }
        });
    if !paired {
        card = card
            .border(
                1.,
                if menu == Menu::ModelList {
                    p.ink.alpha(0.09)
                } else {
                    p.cyan.alpha(0.2)
                },
            )
            .fill(p.popover)
            .shadow(8., 24., Color::BLACK.alpha(0.22));
    }
    if menu == Menu::Model {
        return card.child(choice(s, menu)).child(provider_link(s));
    }
    if menu == Menu::ModelList {
        return card.child(models::body(s, width));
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
                    .h(42.)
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
        card.child(choice(s, menu))
    } else {
        card.child(caption("没有匹配的项目", 14., 400., p.muted).py(10.))
    }
}
