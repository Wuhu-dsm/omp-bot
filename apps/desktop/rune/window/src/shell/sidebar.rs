//! 侧栏从宿主的会话索引读取标题，选中项只随真实的绑定变化。
use super::*;
mod menu;
pub(super) use menu::{RowMenu, cancel, overlay};
use rune::{Drag, Phase, ScrollSpec};
use std::time::{SystemTime, UNIX_EPOCH};

pub(super) fn age(updated: u64) -> String {
    if updated == 0 {
        return String::new();
    }
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .saturating_sub(updated / 1000);
    match seconds {
        0..60 => "刚刚".into(),
        60..3600 => format!("{} 分钟", seconds / 60),
        3600..86400 => format!("{} 小时", seconds / 3600),
        _ => format!("{} 天", seconds / 86400),
    }
}

pub(super) fn session(s: &State, p: Palette, item: &SessionItem) -> El {
    let active = item.id == s.ui.current && !s.welcome();
    let busy = active && controls::stopping(s);
    let dot = if busy { p.cyan } else { Color::srgb(0xb397ff) };
    let id = item.id.clone();
    let target = RowMenu::Session(id.clone());
    let open = s.ui.row_menu.as_ref() == Some(&target);
    let hovered = id.clone();
    let mut entry = action(
        s,
        row()
            .key(format!("session-{id}"))
            .w_full()
            .h(34.)
            .radius(8.)
            .center_y()
            .pl(15.)
            .pr(8.)
            .gap(7.),
        "",
    )
    .label(item.label().to_owned())
    .hover_group()
    .hover_motion(ease(s, 0.12), ease(s, 0.12))
    .on_hover_change(move |s: &mut State, active, tx| {
        if active && s.ui.row_menu.is_none() {
            s.ui.hovered_session = Some(hovered.clone());
        } else if s.ui.hovered_session.as_ref() == Some(&hovered) {
            s.ui.hovered_session = None;
        } else {
            tx.live_only();
        }
    })
    .child(
        el().size(11., 11.)
            .radius(6.)
            .center()
            .fill(dot.alpha(0.25))
            .child(el().size(6.8, 6.8).radius(4.).fill(dot)),
    )
    .child(
        row()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .clip_x()
            .mask_fade_x(0., 0.09)
            .child(label(item.label(), 13.5, 400., p.secondary).group_color(p.ink)),
    )
    .child(
        label(age(item.updated), 11.5, 400., p.muted)
            .key(format!("age-{id}"))
            .min_w(24.)
            .group_opacity(if open { 0. } else { 1. }, 0.),
    )
    .child(menu::more(s, p, target).ml(-31.))
    .on_press(move |s: &mut State, tx: &mut Tx| switch(s, Some(&id), tx));
    if active {
        entry = entry.fill(p.picked.alpha(0.93)).border(1., p.rule).child(
            el().absolute(0., 7.)
                .size(2., 18.)
                .radius(1.)
                .fill(p.focus)
                .inert(),
        );
    }
    entry
}

pub(super) fn rail(s: &State, p: Palette) -> El {
    let narrow = s.ui.width <= 850.;
    let width = if narrow {
        (s.ui.width * 0.84).min(282.)
    } else {
        s.ui.sidebar.min(s.ui.maximum())
    };
    let mut rail = col().key("sidebar").h_full().min_w(0.).clip_x();
    if narrow {
        rail = rail.absolute(0., 0.).w(width);
    } else {
        let motion = if s.ui.resizing {
            Anim::INSTANT
        } else {
            ease(s, 0.16)
        };
        rail = rail.animated_width(if s.ui.collapsed { 0. } else { width }, motion);
    }
    let mut body = col()
        .w(width)
        .h_full()
        .pr(1.)
        .fill(p.stock.alpha(if narrow { 0.97 } else { 0.83 }))
        .backdrop_blur(5.)
        .linear_gradient(
            3.002,
            [(0., p.foil.alpha(0.045)), (1., p.foil.alpha(0.005))],
        )
        .child(
            el().absolute(width - 1., 0.)
                .w(1.)
                .h_full()
                .fill(p.rule)
                .inert(),
        );
    if !narrow && s.ui.collapsed {
        body = body.inert();
    }
    let new = action(
        s,
        row()
            .key("new-chat")
            .mx(12.)
            .mt(12.)
            .mb(10.)
            .h(36.)
            .pl(13.)
            .gap(9.)
            .center_y()
            .radius(10.)
            .fill(p.control.alpha(0.90))
            .border(1., p.border),
        "新建会话  Ctrl+N",
    )
    .child(glyph("plus", 14., p.ink))
    .child(label("新建会话", 13.5, 500., p.ink))
    .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx));
    let heading = row()
        .h(35.)
        .mt(2.)
        .w_full()
        .center_y()
        .pl(10.)
        .pr(4.)
        .child(label("项目", 13., 400., p.muted))
        .child(spacer())
        .child(
            icon_button(s, "folder-plus", 14., "添加项目")
                .size(24., 24.)
                .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Project, tx)),
        );
    let mut list = col()
        .key("session-list")
        .grow(1.)
        .min_h(0.)
        .scroll(ScrollSpec::default())
        .px(10.)
        .child(heading);
    if !s.ui.project.is_empty() {
        let open = s.ui.row_menu == Some(RowMenu::Project);
        let head = action(
            s,
            row()
                .key("project")
                .grow(1.)
                .min_w(0.)
                .shrink()
                .h(30.)
                .radius(7.)
                .px(10.)
                .gap(8.)
                .center_y(),
            &s.ui.project,
        )
        .child(glyph(
            if s.ui.project_closed {
                "chevron-right"
            } else {
                "folder"
            },
            14.,
            p.secondary,
        ))
        .child(
            label(&s.ui.project, 13., 600., p.secondary)
                .truncate()
                .shrink()
                .min_w(0.),
        )
        .on_press(|s: &mut State| s.ui.project_closed = !s.ui.project_closed);
        let plus = menu::circle(s, p, "project-new", "新建会话", open)
            .child(glyph("plus", 14., p.muted).group_color(p.ink))
            .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx));
        list = list.child(
            row()
                .key("project-head")
                .w_full()
                .h(30.)
                .pr(4.)
                .gap(2.)
                .center_y()
                .hover_group()
                .hover_motion(ease(s, 0.12), ease(s, 0.12))
                .child(head)
                .child(menu::more(s, p, RowMenu::Project))
                .child(plus),
        );
        if !s.ui.project_closed {
            for item in &s.ui.sessions {
                list = list.child(session(s, p, item).mt(1.));
            }
        }
    }
    let loose = row()
        .w_full()
        .h(30.)
        .mt(10.)
        .center_y()
        .pr(4.)
        .child(
            action(
                s,
                row().h(28.).radius(6.).px(10.).gap(8.).center_y(),
                "折叠或展开会话",
            )
            .child(label("会话", 13., 400., p.muted))
            .child(glyph(
                if s.ui.loose_closed {
                    "chevron-right"
                } else {
                    "chevron-down"
                },
                12.,
                p.muted,
            ))
            .on_press(|s: &mut State| s.ui.loose_closed = !s.ui.loose_closed),
        )
        .child(spacer())
        .child(
            icon_button(s, "plus", 14., "新建会话")
                .size(24., 24.)
                .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx)),
        );
    list = list.child(loose);
    if s.ui.project.is_empty() && !s.ui.loose_closed {
        for item in &s.ui.sessions {
            list = list.child(session(s, p, item).mt(1.));
        }
    }
    let footer_button = |key: &str, icon: &str, title: &str, panel: Panel| {
        action(
            s,
            row()
                .key(key)
                .w_full()
                .h(32.)
                .pl(10.)
                .gap(9.)
                .center_y()
                .radius(7.),
            title,
        )
        .child(glyph(icon, 14., p.muted))
        .child(label(title, 13., 400., p.secondary))
        .on_press(move |s: &mut State, tx: &mut Tx| open(s, panel, tx))
    };
    let footer = col()
        .h(83.)
        .w_full()
        .px(10.)
        .pt(9.)
        .gap(2.)
        .child(el().absolute(0., 0.).w_full().h(1.).fill(p.line).inert())
        .child(footer_button(
            "add-workspace",
            "folder-plus",
            "添加工作区",
            Panel::Project,
        ))
        .child(footer_button(
            "settings",
            "settings",
            "设置",
            Panel::Settings,
        ));
    rail.child(body.child(new).child(list).child(footer))
}

pub(super) fn divider(s: &State, p: Palette) -> El {
    let w = s.ui.sidebar.min(s.ui.maximum());
    row()
        .key("width-handle")
        .absolute(w - 4., 0.)
        .w(9.)
        .h_full()
        .center()
        .cursor(Cursor::ResizeEw)
        .help("拖动调整侧栏宽度，双击还原")
        .focusable(true)
        .hover_group()
        .child(
            el().h_full()
                .w(2.)
                .fill(p.violet.alpha(if s.ui.resizing { 0.8 } else { 0. }))
                .group_fill(p.violet),
        )
        .on_drag(|s: &mut State, d: &mut Drag, _: &mut Tx| match d.phase {
            Phase::Down => {
                d.data = s.ui.sidebar.min(s.ui.maximum());
                s.ui.resizing = true;
            }
            Phase::Move => s.ui.sidebar = (d.data + d.dx).clamp(216., s.ui.maximum()),
            Phase::Up => {
                s.ui.resizing = false;
                if d.cancelled {
                    s.ui.sidebar = d.data;
                } else if d.clicks == 2 && d.dx.abs() < 4. {
                    s.ui.sidebar = 268.;
                }
            }
        })
        .on_key_preview(|s: &mut State, event, _| {
            let step = if event.mods.shift { 32. } else { 8. };
            s.ui.sidebar = match event.key {
                Key::Left => s.ui.sidebar - step,
                Key::Right => s.ui.sidebar + step,
                Key::Home => 216.,
                Key::End => s.ui.maximum(),
                Key::Enter => 268.,
                _ => return false,
            }
            .clamp(216., s.ui.maximum());
            true
        })
}
