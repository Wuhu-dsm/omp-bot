//! 侧栏从宿主的会话索引读取标题，选中项只随真实的绑定变化。
use super::*;
mod menu;
pub(super) use menu::{RowMenu, cancel, overlay};
use rune::{Drag, Phase, ScrollSpec};
use std::time::{SystemTime, UNIX_EPOCH};

fn elapsed(updated: u64) -> Option<u64> {
    (updated != 0).then(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
            .saturating_sub(updated / 1000)
    })
}

pub(super) fn age(updated: u64) -> String {
    match elapsed(updated) {
        None => String::new(),
        Some(seconds) => match seconds {
            0..60 => "刚刚".into(),
            60..3600 => format!("{} 分钟", seconds / 60),
            3600..86400 => format!("{} 小时", seconds / 3600),
            _ => format!("{} 天", seconds / 86400),
        },
    }
}

fn compact_age(updated: u64) -> String {
    match elapsed(updated) {
        None => String::new(),
        Some(0..60) => "刚刚".into(),
        Some(seconds) => match seconds {
            60..3600 => format!("{}m", seconds / 60),
            3600..86400 => format!("{}h", seconds / 3600),
            _ => format!("{}d", seconds / 86400),
        },
    }
}

fn surface(s: &State, pane: El, p: Palette, overlay: bool) -> El {
    if s.ui.show_scenery {
        pane.fill(p.chrome.alpha(if overlay { 0.96 } else { 0.73 }))
            .backdrop_blur(30.)
    } else {
        pane.fill(Color::srgb(if s.ui.dark { 0x17191e } else { 0xeee5d8 }))
    }
}

pub(super) fn session(s: &State, p: Palette, item: &SessionItem) -> El {
    let current = item.id == s.ui.current;
    let active = current && !s.welcome();
    let id = item.id.clone();
    let target = RowMenu::Session(id.clone());
    let open = s.ui.row_menu.as_ref() == Some(&target);
    let hovered = id.clone();
    action(
        s,
        row()
            .key(format!("session-{id}"))
            .w_full()
            .h(34.)
            .radius(8.)
            .center_y()
            .px(10.)
            .gap(8.)
            .fill(if active { p.picked } else { Color::TRANSPARENT }),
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
        el().size(6., 6.)
            .radius(3.)
            .fill(if current {
                p.active
            } else {
                Color::TRANSPARENT
            })
            .inert(),
    )
    .child(
        label(
            item.label(),
            13.,
            400.,
            if active { p.ink } else { p.secondary },
        )
        .grow(1.)
        .shrink()
        .min_w(0.)
        .truncate()
        .group_color(p.ink),
    )
    .child(
        row()
            .min_w(24.)
            .justify_end()
            .group_opacity(if open { 0. } else { 1. }, 0.)
            .child(label(compact_age(item.updated), 11., 400., p.muted).key(format!("age-{id}"))),
    )
    .child(menu::more(s, p, target).ml(-32.))
    .on_press(move |s: &mut State, tx: &mut Tx| switch(s, Some(&id), tx))
}

pub(super) fn rail(s: &State, p: Palette) -> El {
    let narrow = s.ui.width <= 850.;
    let width = if narrow {
        (s.ui.width * 0.84).min(282.)
    } else {
        s.ui.sidebar.min(s.ui.maximum())
    };
    let mut rail = col()
        .key("sidebar")
        .h_full()
        .min_w(0.)
        .clip_x()
        .transition(rune::Transition::none());
    if narrow {
        rail = rail.absolute(0., 0.).w(width).focusable(true);
    } else {
        let motion = if s.ui.resizing {
            Anim::INSTANT
        } else {
            ease(s, 0.16)
        };
        rail = rail.animated_width(if s.ui.collapsed { 0. } else { width }, motion);
    }
    let mut body = surface(s, col().w(width).h_full(), p, narrow);
    if !narrow {
        body = body.pb(30.);
        body = if s.ui.collapsed {
            body.pt(44.).inert()
        } else {
            body.child(chrome::navigation(s, p).w_full())
        };
    }
    let new = action(
        s,
        row()
            .key("new-chat")
            .mx(12.)
            .mt(4.)
            .mb(10.)
            .h(36.)
            .pl(13.)
            .gap(9.)
            .center_y()
            .radius(9.)
            .fill(p.popover.alpha(0.72)),
        "新建会话  Ctrl+N",
    )
    .hover_fill(Color::srgb(if s.ui.dark { 0x33353e } else { 0xe8dfd0 }))
    .child(glyph("plus", 13., p.ink))
    .child(label("新建会话", 13.5, 450., p.ink))
    .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx));
    let heading = row()
        .h(30.)
        .pt(5.)
        .w_full()
        .center_y()
        .pl(10.)
        .pr(4.)
        .child(label("项目", 12., 500., p.muted))
        .child(spacer())
        .child(
            chrome::tool(s, p, "folder-plus", 13., "添加项目")
                .size(24., 24.)
                .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Project, tx)),
        );
    let mut list = col()
        .key("session-list")
        .grow(1.)
        .min_h(0.)
        .scroll(ScrollSpec::default())
        .px(10.)
        .pt(2.)
        .pb(12.)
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
        .child(
            glyph(
                if s.ui.project_closed {
                    "chevron-right"
                } else {
                    "folder"
                },
                13.,
                p.secondary,
            )
            .group_color(p.ink),
        )
        .child(
            label(&s.ui.project, 13., 400., p.secondary)
                .group_color(p.ink)
                .truncate()
                .shrink()
                .min_w(0.),
        )
        .hover_group()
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
                list = list.child(session(s, p, item));
            }
        }
    }
    let loose = row()
        .w_full()
        .h(30.)
        .mt(8.)
        .pt(5.)
        .center_y()
        .pr(4.)
        .child(
            action(
                s,
                row().h(24.).radius(6.).px(10.).gap(8.).center_y(),
                "折叠或展开会话",
            )
            .hover_group()
            .child(label("会话", 12., 500., p.muted).group_color(p.ink))
            .child(
                glyph(
                    if s.ui.loose_closed {
                        "chevron-right"
                    } else {
                        "chevron-down"
                    },
                    11.,
                    p.muted,
                )
                .group_opacity(if s.ui.loose_closed { 1. } else { 0. }, 1.),
            )
            .on_press(|s: &mut State| s.ui.loose_closed = !s.ui.loose_closed),
        )
        .child(spacer())
        .child(
            chrome::tool(s, p, "plus", 13., "新建会话")
                .size(24., 24.)
                .on_press(|s: &mut State, tx: &mut Tx| switch(s, None, tx)),
        );
    list = list.child(loose);
    if s.ui.project.is_empty() && !s.ui.loose_closed {
        for item in &s.ui.sessions {
            list = list.child(session(s, p, item));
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
        .hover_group()
        .child(glyph(icon, 13., p.secondary).group_color(p.ink))
        .child(label(title, 13., 400., p.secondary).group_color(p.ink))
        .on_press(move |s: &mut State, tx: &mut Tx| open(s, panel, tx))
    };
    let footer = col()
        .h(82.)
        .w_full()
        .px(10.)
        .pt(8.)
        .gap(2.)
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
    row()
        .key("width-handle")
        .absolute(-4., 0.)
        .w(9.)
        .h_full()
        .center()
        .cursor(Cursor::ResizeEw)
        .help("拖动调整侧栏宽度，双击还原")
        .focusable(true)
        .focus_ring(1.5, -2., p.glass_focus)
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
                    s.ui.sidebar = super::Ui::default_sidebar(s.ui.width);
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
                Key::Enter => super::Ui::default_sidebar(s.ui.width),
                _ => return false,
            }
            .clamp(216., s.ui.maximum());
            true
        })
}
