//! 仅双特性测试构建启用。复用实际 App 及匿名管道，不创建前台窗口。
use super::{App, State, emit, listen};
use crate::controls;
use rune::{Key, KeyEvent, Mods, Runtime, tooling::headless::HeadlessStepperConfig};
use serde_json::{Value, json};
use std::{fs, path::PathBuf, thread, time::Duration};

fn single_char(key: &str) -> Option<char> {
    let mut chars = key.chars();
    let c = chars.next()?;
    chars.next().is_none().then_some(c)
}

fn decode_key_event(event: &Value) -> KeyEvent {
    let raw = event["key"].as_str().unwrap();
    let ctrl = event["ctrl"] == true;
    let alt = event["alt"] == true;
    let shift = event["shift"] == true;
    let logo = event["logo"] == true;
    let mods = Mods {
        ctrl,
        cmd: if cfg!(target_os = "macos") {
            logo
        } else {
            ctrl
        },
        alt,
        shift,
        logo,
    };
    let key = match raw {
        "Enter" => Key::Enter,
        "Escape" => Key::Escape,
        "Backspace" => Key::Backspace,
        "Delete" => Key::Delete,
        "Tab" => Key::Tab,
        "Home" => Key::Home,
        "End" => Key::End,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "ArrowDown" => Key::Down,
        "ArrowUp" => Key::Up,
        "ArrowLeft" => Key::Left,
        "ArrowRight" => Key::Right,
        // 与 Rune 295c17c Windows map_key_event_with_mods 一致：primary 修饰下的单 ASCII 字符解码为 Command，
        // 避免 Ctrl+Alt+] 等组合键落入 AltGr 文本插入路径。
        key if mods.cmd
            && let Some(c) = single_char(key)
            && c.is_ascii()
            && c != ' '
            && !c.is_control() =>
        {
            Key::Command(c.to_ascii_lowercase())
        }
        key => Key::Text(key.to_owned()),
    };
    KeyEvent { key, mods }
}

fn input(rt: &mut Runtime<State>, event: &Value) {
    let kind = event["type"].as_str().unwrap();
    match kind {
        "key" => rt.key(decode_key_event(event)),
        "text" => rt.paste(event["text"].as_str().unwrap()),
        "fixture-key" => rt.paste("loopback-only-startup-fixture"),
        "preedit" => rt.ime(rune::Ime::Preedit(
            event["text"].as_str().unwrap().into(),
            None,
            Vec::new(),
        )),
        "commit" => rt.ime(rune::Ime::Commit(event["text"].as_str().unwrap().into())),
        "enter" | "newline" | "escape" => rt.key(KeyEvent {
            key: if kind == "escape" {
                Key::Escape
            } else {
                Key::Enter
            },
            mods: if kind == "newline" {
                Mods::SHIFT
            } else {
                Mods::NONE
            },
        }),
        "click" | "hover" | "double-click" => {
            let key = event["key"].as_str().unwrap();
            let (x, y) = rt.find(key).expect("没有该控件");
            rt.pointer_move(x, y);
            if kind != "hover" {
                rt.pointer_down(x, y);
                rt.pointer_up(x, y);
                if kind == "double-click" {
                    rt.pointer_down(x, y);
                    rt.pointer_up(x, y);
                }
            }
        }
        "lose-view" => rt.update(|s, tx| {
            // 仅测试包中模拟丢失本地挂载树后到达的空增量。由产品通道请求原生重建。
            let seq = s.live.tree.last.take().unwrap();
            let delta = json!({"op":"patch","sf":s.live.surface,"from":seq,"s":seq,
                "binding":s.live.binding,"ops":[]});
            super::update(s, tx, delta);
        }),
        "shot" | "inspect" | "quit" => (),
        _ => panic!("未知测试事件"),
    }
}

pub(super) fn run(primary: App<State>, dir: PathBuf) {
    let handle = primary.handle();
    let reader = thread::spawn(move || listen(handle, None));
    let config = HeadlessStepperConfig::default().dark(false).scale(1.);
    let mut app = primary.headless_stepper(config).expect("创建离屏绘制器");
    app.step_frames(3).unwrap();
    for n in 1.. {
        let file = dir.join(format!("test-{n}.json"));
        while !file.is_file() && !reader.is_finished() {
            thread::sleep(Duration::from_millis(15));
            app.step_frame().unwrap();
        }
        if reader.is_finished() {
            break;
        }
        let event: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        input(app.runtime_mut(), &event);
        app.step_frames(3).unwrap();
        if event["type"] == "shot" {
            app.step_frames(14).unwrap();
            let name = event["name"].as_str().unwrap();
            assert!(
                name.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            );
            let (rgba, _) = app.step_and_read_rgba().unwrap();
            let png = rune::encode_png_rgba8(rgba.width, rgba.height, &rgba.bytes).unwrap();
            fs::write(dir.join(format!("{name}.png")), png).unwrap();
        }
        let mut focus = None;
        app.update(|_, tx| focus = tx.focused().map(str::to_owned));
        let controls_present: Vec<_> = [
            "setup-open",
            "setup-local",
            "setup-option-0",
            "setup-option-1",
            "error-banner",
            "error-dismiss",
            "error-details",
            "setup-custom",
            "setup-back",
            "setup-key",
            "setup-connect",
            "setup-search",
            "setup-begin",
            "setup-login",
            "setup-cancel",
            "setup-start",
            "setup-skip",
            "setup-auto",
            "setup-notify",
            "settings-close",
            "page-3",
            "settings-search",
            "completion-0",
            "mention-scope-files",
            "mention-scope-models",
            "mention-scope-chat",
            "mention-scope-git",
            "mention-scope-integrations",
            "mention-scope-ssh",
            "mention-scope-secrets",
            "mention-effort",
            "completion-notice",
            "completion-retry",
            "model-effort",
            "model-effort-confirm",
            "model-effort-select",
            "picker-files",
            "picker-choice",
            "picker-item-0",
            "picker-item-1",
            "composer-menu",
            "search-field",
            "approve",
            "deny",
            "submit",
            "bottom",
            "settings",
            "theme",
            "hotkeys-close",
            "hotkeys-close-icon",
            "history-close",
            "history-close-icon",
            "history-clear",
            "history-insert",
        ]
        .into_iter()
        .filter(|id| app.runtime_mut().find(id).is_some())
        .collect();
        let s = app.state();
        let (users, texts) = s.live.timeline.messages();
        let mut result = json!({
            "ready":true, "focus":focus, "composing":s.draft.is_composing(), "editable":controls::active(s) && !s.show_approval,
            "stop":controls::stopping(s), "approval":s.show_approval, "draft":s.draft.text,
            "range":[s.draft.anchor,s.draft.focus],
            "answers":texts.len(), "users":users, "texts":texts, "notice":s.live.note().unwrap_or_default(),
            "requestFailed":s.live.timeline.has_request_error(),
            "frame":s.live.tree.last,
            "attached":s.live.attached(), "root":s.live.binding["root"],
            "readonly":s.read_only, "awaiting":s.live.awaiting,
            "setup":s.live.setup.as_ref().map(|v| v.status()),
            "model":s.ui.model,"files":s.ui.files,"attachments":s.ui.attachments,
            "models":s.ui.models,"picker":s.ui.model_picker.is_some(),"controls":controls_present,
            "sessions":s.ui.sessions.iter().map(|r|&r.id).collect::<Vec<_>>(),
            "editing":s.live.edit_waiting,"history":s.far,"overview":s.ui.overview,
            "completion":{
                "count":s.ui.mention.as_ref().and_then(|p| p["items"].as_array()).map_or(s.ui.suggestions.len(), Vec::len),
                "commands":s.ui.suggestions.iter().filter_map(|row| row.command.as_deref()).collect::<Vec<_>>(),
                "highlight":s.controls.highlighted,
                "scope":s.ui.mention.as_ref().map(|p| &p["scope"]),
                "scopes":s.ui.mention.as_ref().and_then(|p| p["scopes"].as_array()).map(Vec::len),
                "level":s.ui.mention.as_ref().map(|p| &p["level"]["value"]),
                "ghost":crate::dock::visible_ghost(s).is_some(),
                "offeredGhost":!s.ui.ghost.is_empty(),
                "state":s.ui.mention.as_ref().map(|p| &p["state"]),
                "cursor":s.ui.editor_cursor,
                "synced":s.draft.text == s.ui.editor_text,
            },
            "hotkeysSheet":s.live.timeline.hotkeys_summary(),
            "historyPicker":s.live.timeline.history_summary(),
        });
        if let Some(p) = &s.ui.model_props {
            result["selectedModel"] = p["selected"].clone();
            result["modelLevel"] = p["level"].clone();
            result["effortPreview"] = json!(s.controls.model_effort);
        }
        let tmp = dir.join("result.tmp");
        fs::write(&tmp, serde_json::to_vec(&result).unwrap()).unwrap();
        fs::rename(tmp, dir.join(format!("result-{n}.json"))).unwrap();
        if event["type"] == "quit" {
            emit(json!({"kind":"closed","window":s.live.key}));
            break;
        }
    }
    app.finish().unwrap();
}

#[cfg(test)]
mod tests {
    use super::decode_key_event;
    use rune::{Key, Mods};
    use serde_json::json;

    #[test]
    fn decodes_navigation_and_modifier_keys() {
        let cmd = !cfg!(target_os = "macos");
        let page_up = decode_key_event(&json!({"type": "key", "key": "PageUp"}));
        assert_eq!(page_up.key, Key::PageUp);
        assert_eq!(page_up.mods, Mods::NONE);

        let shift_page_down =
            decode_key_event(&json!({"type": "key", "key": "PageDown", "shift": true}));
        assert_eq!(shift_page_down.key, Key::PageDown);
        assert_eq!(shift_page_down.mods, Mods::SHIFT);

        for (raw, expected) in [
            ("Enter", Key::Enter),
            ("Escape", Key::Escape),
            ("Backspace", Key::Backspace),
            ("Delete", Key::Delete),
            ("Tab", Key::Tab),
            ("Home", Key::Home),
            ("End", Key::End),
            ("ArrowLeft", Key::Left),
            ("ArrowRight", Key::Right),
            ("ArrowUp", Key::Up),
            ("ArrowDown", Key::Down),
        ] {
            let ev = decode_key_event(&json!({"type": "key", "key": raw}));
            assert_eq!(ev.key, expected);
            assert_eq!(ev.mods, Mods::NONE);
        }

        let super_alt_bs = decode_key_event(
            &json!({"type": "key", "key": "Backspace", "logo": true, "alt": true}),
        );
        assert_eq!(super_alt_bs.key, Key::Backspace);
        assert_eq!(
            super_alt_bs.mods,
            Mods {
                logo: true,
                alt: true,
                cmd: !cmd,
                ..Mods::NONE
            }
        );

        let super_alt_d =
            decode_key_event(&json!({"type": "key", "key": "d", "logo": true, "alt": true}));
        assert_eq!(
            super_alt_d.key,
            if cmd {
                Key::Text("d".into())
            } else {
                Key::Command('d')
            }
        );
        assert_eq!(
            super_alt_d.mods,
            Mods {
                logo: true,
                alt: true,
                cmd: !cmd,
                ..Mods::NONE
            }
        );
    }

    #[test]
    fn decodes_m21_ctrl_and_alt_chords_matching_rune() {
        let cmd = !cfg!(target_os = "macos");
        for k in [
            "]", "-", "_", "^", "w", "u", "e", "f", ".", "z", "y", "a", "d",
        ] {
            let ev = decode_key_event(&json!({"type": "key", "key": k, "ctrl": true}));
            let c = k.chars().next().unwrap();
            assert_eq!(
                ev.key,
                if cmd {
                    Key::Command(c)
                } else {
                    Key::Text(k.into())
                },
                "{k}"
            );
            assert_eq!(
                ev.mods,
                Mods {
                    ctrl: true,
                    cmd,
                    ..Mods::NONE
                }
            );
        }

        let ctrl_alt_bracket =
            decode_key_event(&json!({"type": "key", "key": "]", "ctrl": true, "alt": true}));
        assert_eq!(
            ctrl_alt_bracket.key,
            if cmd {
                Key::Command(']')
            } else {
                Key::Text("]".into())
            }
        );
        assert_eq!(
            ctrl_alt_bracket.mods,
            Mods {
                ctrl: true,
                cmd,
                alt: true,
                ..Mods::NONE
            }
        );

        let ctrl_shift_6 =
            decode_key_event(&json!({"type": "key", "key": "6", "ctrl": true, "shift": true}));
        assert_eq!(
            ctrl_shift_6.key,
            if cmd {
                Key::Command('6')
            } else {
                Key::Text("6".into())
            }
        );
        assert_eq!(
            ctrl_shift_6.mods,
            Mods {
                ctrl: true,
                cmd,
                shift: true,
                ..Mods::NONE
            }
        );

        for k in ["b", "f", "d", "y"] {
            let ev = decode_key_event(&json!({"type": "key", "key": k, "alt": true}));
            assert_eq!(ev.key, Key::Text(k.into()));
            assert_eq!(ev.mods, Mods::ALT);
        }

        let ctrl_space = decode_key_event(&json!({"type": "key", "key": " ", "ctrl": true}));
        assert_eq!(ctrl_space.key, Key::Text(" ".into()));
        let ctrl_cjk = decode_key_event(&json!({"type": "key", "key": "丁", "ctrl": true}));
        assert_eq!(ctrl_cjk.key, Key::Text("丁".into()));
    }
}
