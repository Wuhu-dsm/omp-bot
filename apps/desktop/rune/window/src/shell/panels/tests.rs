use super::search::results;
use super::settings::preview;
use super::*;

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Mods, Runtime};

    #[test]
    fn previews_are_ready_on_first_paint_in_both_themes() {
        for dark in [false, true] {
            for i in 0..4 {
                let (w, h) = preview(i, dark).size();
                assert!(w > 1 && h > 1, "scene {i}, dark={dark}, got {w}×{h}");
            }
        }
    }

    fn fixture() -> Runtime<State> {
        let mut state = State::default();
        state.ui.reduced = true;
        state.ui.panel = Some(Panel::Search);
        state.ui.current = "root".into();
        state.ui.project = "workspace".into();
        state.ui.sessions = vec![SessionItem {
            id: "root".into(),
            title: "第一项".into(),
            updated: 0,
            path: None,
        }];
        let mut rt = Runtime::new(
            state,
            |s, cx| {
                let p = palette(s.ui.dark);
                let base = el().w_full().h_full().child(
                    el().absolute(1., 1.)
                        .size(50., 50.)
                        .key("under")
                        .on_press(|s: &mut State| s.ui.dark = false),
                );
                match s.ui.panel {
                    None => base,
                    Some(Panel::Explore) => base.child(explore(s, p, cx.is_maximized())),
                    Some(panel) => base.child(view(s, p, panel)),
                }
            },
            (960., 760.),
            Env {
                system_dark: true,
                scale: 1.,
            },
        );
        rt.frame(0.);
        rt.update(|_, tx| tx.focus("search-field", false));
        rt.frame(0.);
        rt
    }

    fn key(rt: &mut Runtime<State>, key: Key) {
        rt.key(KeyEvent {
            key,
            mods: Mods::NONE,
        });
        rt.frame(1. / 60.);
    }
    fn press(rt: &mut Runtime<State>, key: &str) {
        let (x, y) = rt.find(key).expect("控件存在");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(1. / 60.);
    }

    #[test]
    fn search_is_keyboard_navigable_and_does_not_dispatch_a_message() {
        let mut rt = fixture();
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 1);
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 2);
        key(&mut rt, Key::Down);
        assert_eq!(rt.state.ui.selected_search, 2);
        key(&mut rt, Key::Up);
        assert_eq!(rt.state.ui.selected_search, 1);
        rt.paste("第一项");
        rt.frame(1. / 60.);
        assert_eq!(rt.state.ui.selected_search, 0);
        assert_eq!(results(&rt.state).len(), 1);
        key(&mut rt, Key::Enter);
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.intent.is_none());
        assert!(rt.state.draft.text.is_empty());
    }

    #[test]
    fn search_scope_and_backdrop_consume_clicks_before_the_workbench() {
        let mut rt = fixture();
        press(&mut rt, "scope");
        assert_eq!(rt.state.ui.search_menu, Some(false));
        press(&mut rt, "scope-1");
        assert_eq!(rt.state.ui.search_kind, 1);
        assert_eq!(rt.state.ui.search_menu, None);
        assert_eq!(results(&rt.state).len(), 1);
        rt.pointer_down(14., 14.);
        rt.pointer_up(14., 14.);
        rt.frame(1. / 60.);
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.ui.dark);
    }

    #[test]
    fn settings_and_read_only_panels_mount_without_crossing_the_host_boundary() {
        let mut rt = fixture();
        press(&mut rt, "result-0");
        assert!(rt.state.ui.panel == Some(Panel::Settings));
        press(&mut rt, "theme-sun");
        assert!(!rt.state.ui.dark);
        press(&mut rt, "page-7");
        assert!(rt.state.ui.panel == Some(Panel::Models));
        press(&mut rt, "roles-true");
        assert!(rt.state.ui.panel == Some(Panel::Agents));
        for panel in [Panel::Usage, Panel::Project, Panel::Drawer, Panel::Explore] {
            rt.update(|s, tx| open(s, panel, tx));
            rt.frame(1. / 60.);
        }
        press(&mut rt, "explore-return");
        assert!(rt.state.ui.panel.is_none());
        assert!(rt.state.intent.is_none());
    }
}
