use super::{Menu, col};
use crate::{Intent, State};
use rune::{Env, Key, KeyEvent, Mods, Runtime};
use serde_json::json;

fn picker() -> Runtime<State> {
    let mut s = State::default();
    s.ui.width = 960.;
    s.ui.height = 760.;
    s.ui.reduced = true;
    s.ui.current = "root".into();
    s.ui.model = "Alpha".into();
    s.draft.replace_text_recorded("保留草稿");
    s.controls.menu = Some(Menu::ModelList);
    s.controls.pending_picker = Some(s.ui.current.clone());
    s.ui.model_picker = Some("model-picker".into());
    s.ui.models = vec!["localtest/alpha".into(), "localtest/beta".into()];
    s.ui.model_props = Some(json!({
        "selected": "localtest/alpha",
        "current": ["localtest/alpha"],
        "items": [{"id": "localtest/alpha", "label": "Alpha"}, {"id": "localtest/beta", "label": "Beta"}],
        "level": {
            "detail": "localtest/alpha",
            "value": "low",
            "steps": [
                {"id": "low", "label": "Low"},
                {"id": "medium", "label": "Med"},
                {"id": "persistent", "label": "Persistent"}
            ]
        }
    }));
    let mut rt = Runtime::new(
        s,
        |s, _| {
            col()
                .w_full()
                .h_full()
                .center()
                .child(col().w(s.column_width()).child(crate::dock::composer(s)))
        },
        (960., 760.),
        Env {
            system_dark: false,
            scale: 1.,
        },
    );
    rt.set_system_reduced_motion(true);
    rt.frame(0.);
    rt.update(|_, tx| tx.focus("picker-filter", true));
    rt.frame(0.);
    rt
}

fn key(rt: &mut Runtime<State>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    rt.frame(1. / 60.);
}

fn assert_preview(rt: &Runtime<State>, expected: &str) {
    assert_eq!(rt.state.intent, None);
    assert_eq!(
        rt.state
            .controls
            .model_effort
            .as_ref()
            .map(|(id, step)| (id.as_str(), step.as_str())),
        Some(("localtest/alpha", expected)),
    );
}

#[test]
fn mounted_model_effort_keyboard_confirms_the_preview_in_one_action() {
    let mut rt = picker();
    key(&mut rt, Key::Right, Mods::SHIFT);
    assert_preview(&rt, "medium");
    key(&mut rt, Key::Right, Mods::NONE);
    assert_preview(&rt, "persistent");
    key(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::ActionValue(
            "confirm-level",
            "model-picker".into(),
            r#"["localtest/alpha","persistent"]"#.into(),
        )),
    );
    assert_eq!(rt.state.draft.text, "保留草稿");
    assert!(rt.state.controls.model_effort.is_none());
    assert_eq!(rt.presented_focus_key(), Some("editor"));
}

#[test]
fn mounted_model_effort_fills_the_meter_and_respects_reduced_motion() {
    for reduced in [false, true] {
        let mut rt = picker();
        rt.set_system_reduced_motion(reduced);
        rt.update(|s, _| s.ui.reduced = reduced);
        rt.frame(0.);
        let width = |rt: &Runtime<State>, key| rt.presented(key).unwrap().0[2];
        let track = width(&rt, "model-effort");
        for step in 1..=3 {
            if step > 1 {
                key(&mut rt, Key::Right, Mods::SHIFT);
                for _ in 0..60 {
                    rt.frame(1. / 60.);
                }
            }
            let fill = width(&rt, "effort-fill");
            assert!(
                (fill - track * step as f32 / 3.).abs() < 0.1,
                "step={step} fill={fill} track={track}"
            );
        }
        assert_preview(&rt, "persistent");
        if reduced {
            assert!(rt.presented("effort-flow-0").is_none());
            assert!(rt.presented("effort-flame-0").is_none());
            assert!(rt.presented("effort-ember-0").is_none());
        } else {
            let first = rt.presented("effort-flow-0").unwrap().0[0];
            for _ in 0..12 {
                rt.frame(1. / 60.);
            }
            assert!(rt.presented("effort-flame-0").is_some());
            assert!(rt.presented("effort-ember-0").is_some());
            assert!((rt.presented("effort-flow-0").unwrap().0[0] - first).abs() > 1.);
        }
    }
}

#[test]
fn mounted_model_effort_drag_previews_and_escape_only_closes() {
    let mut rt = picker();
    let [left, top, width, height] = rt.presented("model-effort").unwrap().0;
    let y = top + height * 0.5;
    let middle = left + width * 0.5;
    rt.pointer_move(middle, y);
    rt.pointer_down(middle, y);
    rt.pointer_up(middle, y);
    rt.frame(0.);
    assert_preview(&rt, "medium");
    rt.pointer_down(middle, y);
    rt.pointer_move(left + width * 0.85, y);
    rt.frame(0.);
    assert_preview(&rt, "persistent");
    rt.pointer_up(left + width * 0.85, y);
    rt.frame(0.);
    assert_preview(&rt, "persistent");
    key(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Action("close", "model-picker".into()))
    );
    assert!(rt.state.controls.model_effort.is_none());
    assert_eq!(rt.state.draft.text, "保留草稿");
}

#[test]
fn mounted_model_effort_rejects_stale_selector_ladder_and_disabled_levels() {
    for (field, change) in [
        ("selected", json!("localtest/beta")),
        ("detail", json!("localtest/beta")),
        ("steps", json!([{"id": "low"}, {"id": "persistent"}])),
        ("disabled", json!(true)),
    ] {
        let mut rt = picker();
        key(&mut rt, Key::Right, Mods::NONE);
        assert_preview(&rt, "medium");
        rt.update(|s, _| {
            let props = s.ui.model_props.as_mut().unwrap();
            if field == "selected" {
                props[field] = change;
            } else {
                props["level"][field] = change;
            }
        });
        rt.frame(0.);
        key(&mut rt, Key::Enter, Mods::NONE);
        assert!(rt.state.intent.is_none(), "旧档位已生效：{field}");
        assert!(rt.state.controls.model_effort.is_none());
    }
}

#[test]
fn mounted_model_hover_never_selects_and_normal_click_has_no_effort() {
    let mut rt = picker();
    key(&mut rt, Key::Right, Mods::NONE);
    assert_preview(&rt, "medium");
    let (x, y) = rt.find("picker-item-1").unwrap();
    rt.pointer_move(x, y);
    rt.frame(1. / 60.);
    assert_preview(&rt, "medium");
    assert!(rt.find("model-effort").is_some());
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.);
    assert_eq!(
        rt.state.intent,
        Some(Intent::Activate(
            "model-picker".into(),
            "localtest/beta".into()
        )),
    );
}
