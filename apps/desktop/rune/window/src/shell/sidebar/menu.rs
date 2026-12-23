//! 菜单只保存目标标识。复制时重新查找宿主给出的路径或项目名。
use super::*;
use rune::{Align, Side, Transition};

#[derive(Clone, PartialEq, Eq)]
pub(in crate::shell) enum RowMenu {
    Project,
    Session(String),
}

impl RowMenu {
    fn key(&self) -> String {
        match self {
            Self::Project => "project-more".into(),
            Self::Session(id) => format!("session-more-{id}"),
        }
    }
    fn value<'a>(&self, s: &'a State) -> Option<&'a str> {
        match self {
            Self::Project => Some(s.ui.project.as_str()),
            Self::Session(id) => {
                s.ui.sessions
                    .iter()
                    .find(|item| item.id == *id)?
                    .path
                    .as_deref()
            }
        }
        .filter(|text| !text.is_empty())
    }
}

pub(super) fn circle(s: &State, p: Palette, key: &str, title: &str, visible: bool) -> El {
    action(
        s,
        row()
            .key(key)
            .label(title)
            .size(24., 24.)
            .center()
            .radius(5.),
        title,
    )
    .group_opacity(if visible { 1. } else { 0. }, 1.)
    .hover_group()
    .hover_fill(p.picked)
    .hover_motion(ease(s, 0.12), ease(s, 0.12))
}

pub(super) fn more(s: &State, p: Palette, target: RowMenu) -> El {
    let active = s.ui.row_menu.as_ref() == Some(&target);
    let title = if target == RowMenu::Project {
        "更多项目操作"
    } else {
        "会话操作"
    };
    let mut dots = row().gap(2.).center();
    for _ in 0..3 {
        dots = dots.child(
            el().size(2., 2.)
                .radius(1.)
                .fill(if active { p.ink } else { p.secondary })
                .group_fill(p.ink),
        );
    }
    circle(s, p, &target.key(), title, active)
        .fill(if active { p.picked } else { Color::TRANSPARENT })
        .child(dots)
        .on_press(move |s: &mut State, tx: &mut Tx| {
            dock::dismiss(s, tx);
            s.ui.hovered_session = None;
            let ring = crate::shell::keep_ring(tx);
            s.ui.row_menu_ring = ring;
            tx.focus(
                if target.value(s).is_some() {
                    "sidebar-copy"
                } else {
                    "sidebar-menu"
                },
                ring,
            );
            s.ui.row_menu = Some(target.clone());
        })
}

pub(in crate::shell) fn cancel(s: &mut State, tx: &mut Tx) -> bool {
    let Some(target) = s.ui.row_menu.take() else {
        return false;
    };
    let ring = crate::shell::restore_ring(tx, std::mem::take(&mut s.ui.row_menu_ring));
    tx.focus(target.key(), ring);
    true
}

fn copy(s: &mut State, tx: &mut Tx) {
    if let Some(value) = s.ui.row_menu.as_ref().and_then(|target| target.value(s)) {
        tx.copy(value.to_owned());
        cancel(s, tx);
    }
}

fn card(s: &State, width: f32) -> El {
    crate::skin::glass(
        col().w(width),
        s.ui.frost(),
        width,
        12.,
        crate::skin::Glass::Popover,
    )
    .anchored_margin(8.)
    .raise()
}

fn menu(s: &State, p: Palette, target: &RowMenu) -> El {
    let project = target == &RowMenu::Project;
    let mut panel = card(s, 224.)
        .key("sidebar-menu")
        .padding(6.)
        .gap(1.)
        .anchored(
            target.key(),
            Side::Bottom,
            Align::Start,
            if project { 6. } else { 9. },
        )
        .transition(Transition::none())
        .focusable(true)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .on_key_preview(|s: &mut State, key, tx| match key.key {
            Key::Escape => cancel(s, tx),
            Key::Up | Key::Down | Key::Home | Key::End => {
                if s.ui.row_menu.as_ref().is_some_and(|m| m.value(s).is_some()) {
                    tx.focus("sidebar-copy", true);
                }
                true
            }
            Key::Tab => {
                cancel(s, tx);
                true
            }
            _ => false,
        });
    let items: &[(&str, &str)] = if project {
        &[
            ("pin", "置顶项目"),
            ("copy", "复制项目名称"),
            ("settings", "项目设置"),
            ("folder", "在文件管理器中显示"),
            ("trash", "移除项目"),
        ]
    } else {
        &[
            ("pencil", "重命名"),
            ("pin", "置顶此会话"),
            ("branch", "创建分支"),
            ("copy", "复制会话路径"),
            ("hide", "从列表隐藏"),
            ("trash", "删除"),
        ]
    };
    let danger = Color::srgb(if s.ui.dark { 0xff7e85 } else { 0xac4338 });
    for &(icon, title) in items {
        if !project && matches!(icon, "copy" | "hide") {
            panel = panel.child(el().h(1.).mx(6.).my(4.).fill(p.line));
        }
        let color = if icon == "trash" { danger } else { p.ink };
        let mut item = row()
            .w_full()
            .h(30.)
            .px(8.)
            .center_y()
            .gap(8.)
            .radius(6.)
            .label(title)
            .child(glyph(
                icon,
                14.,
                if icon == "trash" { danger } else { p.secondary },
            ))
            .child(label(title, 13., 450., color));
        if icon == "copy" && target.value(s).is_some() {
            item = action(s, item.key("sidebar-copy"), title)
                .hover_motion(ease(s, 0.1), ease(s, 0.1))
                .on_press(copy);
        } else {
            if icon == "pin" && !project {
                item = item
                    .child(spacer())
                    .child(label("Alt+Shift+P", 11., 400., p.muted));
            }
            let hint = if icon == "copy" {
                "当前会话没有可复制的路径"
            } else {
                "当前版本暂不支持此操作"
            };
            item = item
                .key(if icon == "trash" {
                    "sidebar-delete".into()
                } else {
                    format!("sidebar-{icon}")
                })
                .help(hint)
                .cursor(Cursor::NotAllowed)
                .disabled(true)
                .opacity(0.55);
        }
        panel = panel.child(item);
    }
    panel
}

pub(in crate::shell) fn overlay(s: &State, p: Palette, root: El) -> El {
    if let Some(target) = &s.ui.row_menu {
        return root
            .child(
                el().key("sidebar-dismiss")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .cursor(Cursor::Default)
                    .on_press(|s: &mut State, tx: &mut Tx| {
                        cancel(s, tx);
                    }),
            )
            .child(menu(s, p, target));
    }
    let Some(item) =
        s.ui.sessions
            .iter()
            .find(|item| Some(&item.id) == s.ui.hovered_session.as_ref())
    else {
        return root;
    };
    let project = if s.ui.project.is_empty() {
        "无项目"
    } else {
        s.ui.project.as_str()
    };
    let mut preview = card(s, 286.)
        .key("session-preview")
        .transition(Transition::none())
        .py(13.)
        .px(15.)
        .anchored(
            format!("session-{}", item.id),
            if s.ui.width <= 580. {
                Side::Bottom
            } else {
                Side::Right
            },
            Align::Start,
            12.,
        )
        .child(label(item.label(), 15., 500., p.ink).wrap_anywhere().mb(9.))
        .child(
            row()
                .gap(7.)
                .center_y()
                .child(glyph("folder", 14., p.muted))
                .child(label(project, 12., 400., p.secondary).truncate().shrink()),
        );
    if item.updated > 0 {
        preview = preview.child(
            row()
                .gap(7.)
                .center_y()
                .child(glyph("clock", 13., p.muted))
                .child(label(
                    format!("更新于 {}", age(item.updated)),
                    12.,
                    400.,
                    p.secondary,
                )),
        );
    }
    root.child(preview.inert())
}

#[cfg(all(test, feature = "snapshot"))]
#[test]
fn untitled_session_label_does_not_replace_the_active_draft_title() {
    let mut s = State::default();
    s.ui.current = "draft".into();
    s.ui.last_title = "刚发的问题".into();
    s.ui.sessions.push(SessionItem {
        id: "draft".into(),
        title: "  ".into(),
        updated: 1,
        path: None,
    });
    assert_eq!(s.ui.sessions[0].label(), "新会话");
    assert_eq!(s.ui.title(), "刚发的问题");
    assert_eq!(s.ui.sessions[0].title, "  ");
    s.ui.sessions[0].title = "正式标题".into();
    assert_eq!(s.ui.sessions[0].label(), "正式标题");
}

#[cfg(all(test, feature = "snapshot"))]
#[test]
fn sidebar_menu_keeps_draft_and_session() {
    use rune::{Env, Mods, Runtime};
    let mut s = State::default();
    s.ui.project = "工作区".into();
    s.ui.current = "other".into();
    s.ui.sessions = vec![SessionItem {
        id: "old".into(),
        title: "历史对话".into(),
        updated: 1,
        path: Some("D:/隔离目录/a.jsonl".into()),
    }];
    s.draft = TextEdit::new("未发送");
    let mut rt = Runtime::new(
        s,
        crate::view,
        (960., 760.),
        Env {
            system_dark: true,
            scale: 1.,
        },
    );
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    let rest = |rt: &mut Runtime<State>| {
        for _ in 0..14 {
            rt.frame(1. / 60.);
        }
    };
    rest(&mut rt);
    let hover = |rt: &mut Runtime<State>, key: &str| {
        let (x, y) = rt.find(key).expect(key);
        rt.pointer_move(x, y);
        rest(rt);
        assert_eq!(rt.cursor(), Cursor::Pointer, "{key}");
    };
    hover(&mut rt, "session-old");
    assert!(rt.presented("session-preview").is_some());
    for (id, value) in [
        ("session-more-old", "D:/隔离目录/a.jsonl"),
        ("project-more", "工作区"),
    ] {
        hover(&mut rt, id);
        crate::click(&mut rt, id);
        rest(&mut rt);
        assert_eq!(rt.presented_focus_key(), Some("sidebar-copy"));
        assert!(rt.presented("session-preview").is_none());
        assert_eq!(rt.presented("sidebar-menu").unwrap().0[2], 224.);
        crate::click(&mut rt, "sidebar-delete");
        assert!(rt.state.intent.is_none() && rt.state.ui.row_menu.is_some());
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        rest(&mut rt);
        assert!(rt.state.ui.row_menu.is_none());
        assert_eq!(rt.presented_focus_key(), Some(id));
        hover(&mut rt, id);
        crate::click(&mut rt, id);
        hover(&mut rt, "sidebar-copy");
        crate::click(&mut rt, "sidebar-copy");
        rest(&mut rt);
        assert_eq!(clipboard.text().unwrap().as_str(), value);
        assert!(!rt.state.ui.project_closed);
        assert_eq!(rt.state.ui.current, "other");
        assert_eq!(rt.state.draft.text, "未发送");
        assert!(rt.state.intent.is_none());
    }
    hover(&mut rt, "session-more-old");
    crate::click(&mut rt, "session-more-old");
    crate::click(&mut rt, "new-chat");
    assert!(rt.state.ui.row_menu.is_none() && rt.state.intent.is_none());
    hover(&mut rt, "project-new");
    crate::click(&mut rt, "project-new");
    assert_eq!(rt.state.intent, Some(Intent::Send("/new".into())));
}
