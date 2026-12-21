use super::super::{Session, update};
use super::drawer::{directory, reader};
use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_unsafe_schemes_credentials_and_local_authorities() {
        for url in [
            "file:///C:/private",
            "\\\\host\\share",
            "local://note",
            "secret://token",
            "ipc://named-pipe",
            "javascript:alert(1)",
            "https:///example.org",
            "https://user:pass@example.org",
            "https://@example.org",
            "https://example.org@evil.org",
            "https://example.org\\@evil.org",
            "http://127.1",
            "http://0x7f000001",
            "http://10.0.0.1",
            "http://[::ffff:127.0.0.1]",
            "http://foo.localhost.",
            "http://server",
            "https://example.org/\u{202e}exe",
            "https://example.org\n",
            "https://example.org/?%61ccess_token=credential",
        ] {
            assert!(!allowed(url), "{url:?}");
        }
        assert_eq!(
            Address::parse("HTTPS://EXAMPLE.ORG:443/a?x=1#b")
                .unwrap()
                .as_str(),
            "https://example.org/a?x=1#b"
        );
    }

    #[test]
    fn extracts_real_links_in_reading_order_without_code_images_or_local_targets() {
        let links = extract(
            "# [Docs][ref]\n\n`https://inline.example`\n\n```\nhttps://fence.example\n```\n\n> https://quoted.example/a\n\n- ![Image](https://image.example)\n- [skip](file:///x)\n- [Last](https://last.example/)\n\n[ref]: https://docs.example/a",
        );
        assert_eq!(
            links
                .iter()
                .map(|link| link.address.as_str())
                .collect::<Vec<_>>(),
            [
                "https://docs.example/a",
                "https://quoted.example/a",
                "https://last.example/"
            ]
        );
        assert_eq!(links[0].title, "Docs");
    }

    #[test]
    fn first_key_is_not_a_complete_command_when_tags_need_two_letters() {
        assert_eq!(tag(0, 27), "aa");
        assert_eq!(tag(25, 27), "az");
        assert_eq!(tag(26, 27), "ba");
        #[cfg(feature = "snapshot")]
        {
            let mut rt = mounted();
            let md = (0..27)
                .map(|i| format!("[P{i}](https://example.org/p{i})"))
                .collect::<Vec<_>>()
                .join("\n\n");
            rt.update(|s, tx| {
                crate::live::update(s, tx, serde_json::json!({
                    "op": "bind", "s": 2, "sf": "surface",
                    "binding": {"root": "r", "window": "main", "host": "loop", "epoch": 1},
                    "nodes": [
                        {"id": "editor", "parent": "surface", "k": "editor", "p": {"text": "", "sendable": true}},
                        {"id": "answer", "parent": "surface", "k": "col", "p": {"role": "omp.assistant"}},
                        {"id": "answer-md", "parent": "answer", "k": "md", "p": {"text": md}}
                    ]
                }));
                tx.focus("editor", true);
            });
            for _ in 0..3 {
                rt.frame(0.);
            }
            let shortcut = KeyEvent {
                key: Key::Command('o'),
                mods: rune::Mods::ALT,
            };
            rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
            rt.frame(0.);
            rt.key(KeyEvent {
                key: Key::Text("a".into()),
                mods: rune::Mods::NONE,
            });
            rt.frame(0.);
            match &rt.state.live.links.open {
                Some((_, Panel::Hints(hints))) => assert_eq!(hints.typed, "a"),
                _ => panic!("expected hints panel to remain open with buffered first letter"),
            }
        }
    }

    #[cfg(feature = "snapshot")]
    fn mounted() -> rune::Runtime<State> {
        use serde_json::json;
        let mut rt = rune::Runtime::new(
            State {
                live: Session {
                    key: "main",
                    origin: crate::live::Origin::Client,
                    ..Default::default()
                },
                ..Default::default()
            },
            crate::view,
            (960., 760.),
            rune::Env {
                system_dark: false,
                scale: 1.,
            },
        );
        rt.update(|s, tx| {
            update(s, tx, json!({
                "op":"bind","s":1,"sf":"surface",
                "binding":{"root":"r","window":"main","host":"loop","epoch":1},
                "nodes":[
                    {"id":"editor","parent":"surface","k":"editor","p":{"text":"","sendable":true}},
                    {"id":"answer","parent":"surface","k":"col","p":{"role":"omp.assistant"}},
                    {"id":"answer-md","parent":"answer","k":"md","p":{"text":"# Details\n\n[Manual](https://example.org/docs)\n\n## Next\n\n[Support](https://example.org/support)"}}
                ]
            }));
            tx.focus("editor", true);
        });
        for _ in 0..3 {
            rt.frame(0.);
        }
        rt
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn hint_shortcut_and_button_yield_during_chinese_preedit() {
        let mut rt = mounted();
        let shortcut = KeyEvent {
            key: Key::Command('o'),
            mods: rune::Mods::ALT,
        };
        rt.ime(rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
        rt.frame(0.);
        rt.update(|s, tx| assert!(!key(s, &shortcut, tx)));
        assert!(rt.state.draft.is_composing());
        crate::click(&mut rt, TRIGGER);
        assert!(!active(&rt.state));
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "ni");
        rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
        rt.frame(0.);
        assert!(matches!(
            rt.state.live.links.open,
            Some((_, Panel::Hints(_)))
        ));
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        assert!(!active(&rt.state));
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, "ni");
        assert!(rt.state.intent.is_none());
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn visible_answer_letter_opens_the_link_without_editing_the_draft() {
        let mut rt = mounted();
        rt.update(|s, _| {
            s.draft.replace_text("未发送");
        });
        rt.frame(0.);
        let shortcut = KeyEvent {
            key: Key::Command('o'),
            mods: rune::Mods::ALT,
        };
        rt.update(|s, tx| assert!(key(s, &shortcut, tx)));
        rt.frame(0.);
        rt.key(KeyEvent {
            key: Key::Text("a".into()),
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(tab.link.address.as_str(), "https://example.org/docs");
            assert!(tab.source.as_deref().unwrap().starts_with("# Details"));
            assert_eq!(s.draft.text, "未发送");
            assert!(s.intent.is_none());
        });
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn history_letter_follows_the_link_but_cannot_open_a_replacement() {
        for replace in [true, false] {
            let mut rt = mounted();
            rt.update(|s, tx| {
                let set_history = |s: &mut State, body| {
                    s.live.links.set_archive(
                        &s.live.binding,
                        &s.live.surface,
                        [("history-earlier", body)].into_iter(),
                    );
                };
                set_history(s, "[Guide](https://example.org/old)");
                toggle(s, tx);
                if replace {
                    set_history(s, "[Guide](https://example.org/new)");
                }
            });
            rt.frame(0.);
            if !replace {
                assert!(rt.elements().iter().any(|el| el.text.as_deref() == Some("c")));
            }
            rt.key(KeyEvent {
                key: Key::Text("c".into()),
                mods: rune::Mods::NONE,
            });
            rt.frame(0.);
            rt.update(|s, tx| {
                if replace {
                    assert!(matches!(s.live.links.open, Some((_, Panel::Hints(_)))));
                } else {
                    assert_eq!(
                        reader(s).unwrap().current().link.address.as_str(),
                        "https://example.org/old"
                    );
                }
                assert!(s.intent.is_none());
                close(s, tx);
            });
            rt.frame(0.);
        }
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn historical_link_keeps_its_source_on_reopen() {
        let mut rt = mounted();
        rt.update(|s, _| {
            s.live.links.set_archive(
                &s.live.binding,
                &s.live.surface,
                [(
                    "history-earlier",
                    "# Earlier\n\n[Guide](https://example.org/old)",
                )]
                .into_iter(),
            );
        });
        rt.frame(0.);
        crate::click(&mut rt, TRIGGER);
        let hints = rt.presented(SCOPE).unwrap().0;
        let stream = rt.presented("stream").unwrap().0;
        assert_eq!(stream[1], hints[1] + hints[3]);
        assert_eq!(rt.presented_focus_key(), Some("m25-links-close"));
        crate::click(&mut rt, "m25-history-archive-0-0/history-link");
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(
                tab.source.as_deref(),
                Some("# Earlier\n\n[Guide](https://example.org/old)")
            );
            assert_eq!(
                directory(tab.source.as_deref().unwrap()).next(),
                Some((0, 1, "Earlier".into()))
            );
        });
        crate::click(&mut rt, "m25-link-toc");
        assert!(reader(&mut rt.state).is_some_and(|r| r.popup == Some(Popup::Contents)));
        assert!(rt.find("m25-heading-0").is_some());
        rt.key(KeyEvent {
            key: Key::Escape,
            mods: rune::Mods::NONE,
        });
        rt.frame(0.);
        crate::click(&mut rt, "m25-link-raw");
        crate::click(&mut rt, "m25-link-close");
        crate::click(&mut rt, "m25-link-reader-toggle");
        rt.update(|s, _| {
            let tab = reader(s).unwrap().current();
            assert_eq!(tab.link.address.as_str(), "https://example.org/old");
            assert!(tab.raw);
            assert!(tab.source.as_deref().unwrap().starts_with("# Earlier"));
            assert!(s.intent.is_none());
        });
    }

    #[cfg(all(windows, feature = "snapshot"))]
    #[test]
    fn external_cancel_restores_the_drawer_without_launching() {
        let mut rt = mounted();
        rt.update(|s, tx| open(s, tx, "https://example.org/docs", "Manual"));
        rt.frame(0.);
        crate::click(&mut rt, "m25-link-external");
        assert!(matches!(
            rt.state.live.links.open,
            Some((
                _,
                Panel::Reader(Reader {
                    popup: Some(Popup::External),
                    ..
                })
            ))
        ));
        crate::click(&mut rt, "m25-link-deny");
        // A delayed activation after cancellation must not cross the launch boundary.
        rt.update(|s, _| assert!(accept_external(s).is_none()));
        rt.frame(0.);
        assert!(matches!(
            rt.state.live.links.open,
            Some((_, Panel::Reader(Reader { popup: None, .. })))
        ));
        assert_eq!(rt.presented_focus_key(), Some("m25-link-external"));
        crate::click(&mut rt, "m25-link-close");
        assert_eq!(rt.presented_focus_key(), Some("editor"));
    }

    #[cfg(all(windows, feature = "snapshot"))]
    #[test]
    fn external_popup_buttons_fit_inside_min_drawer_without_overlap() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            open(s, tx, "https://example.org/docs", "Manual");
            let r = reader(s).unwrap();
            r.width = Some(MIN_DRAWER);
            r.popup = Some(Popup::External);
        });
        rt.frame(0.);
        let popup = rt.presented("m25-link-popup").expect("popup rect").0;
        assert!((popup[2] - (MIN_DRAWER - 16.)).abs() < 0.5, "popup={popup:?}");
        let keys = [
            "m25-link-cancel-external",
            "m25-link-deny",
            "m25-link-confirm",
            "m25-link-confirm-webview",
        ];
        let rects = keys.map(|k| rt.presented(k).unwrap_or_else(|| panic!("missing {k}")).0);
        for (key, r) in keys.iter().zip(rects.iter()) {
            assert!(r[2] > 0. && r[3] > 0., "{key} empty: {r:?}");
            assert!(
                r[0] >= popup[0] - 0.5
                    && r[1] >= popup[1] - 0.5
                    && r[0] + r[2] <= popup[0] + popup[2] + 0.5
                    && r[1] + r[3] <= popup[1] + popup[3] + 0.5,
                "{key} {r:?} overflows popup {popup:?}"
            );
        }
        for i in 0..rects.len() {
            for j in (i + 1)..rects.len() {
                let (a, b) = (rects[i], rects[j]);
                let overlap_x = a[0] < b[0] + b[2] - 0.5 && b[0] < a[0] + a[2] - 0.5;
                let overlap_y = a[1] < b[1] + b[3] - 0.5 && b[1] < a[1] + a[3] - 0.5;
                assert!(
                    !(overlap_x && overlap_y),
                    "{} {a:?} overlaps {} {b:?}",
                    keys[i],
                    keys[j]
                );
            }
        }
    }
}
