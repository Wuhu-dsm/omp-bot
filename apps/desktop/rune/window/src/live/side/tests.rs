use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    fn mounted() -> rune::Runtime<State> {
        let mut state = State::default();
        state.live.origin = crate::live::Origin::Client;
        state.live.binding = json!({"root":"main","host":"host","window":"main","epoch":1});
        let mut rt = rune::Runtime::new(state, |_, _| el(), (960., 760.), rune::Env::new(true, 1.));
        rt.update(|s, tx| {
            snapshot(
                s,
                tx,
                &json!({"root":"main","canAsk":true,"topics":[{
                    "id":"side","title":"主题","turn":"side:0","transfer":"可以带回的内容",
                    "turns":[{"question":"问题","answer":"回答","status":"complete"}]
                }]}),
            );
            show(s, tx, "side", false);
        });
        rt
    }

    #[test]
    fn side_send_receipt_preserves_main_and_a_newer_side_draft() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            s.draft.replace_text("主草稿");
            let view = &mut s.live.side.current;
            let draft = view.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("先发送");
            draft.paths.push("notes.txt".into());
            submit(s, tx);
            let Some(Intent::Side(sent)) = s.intent.take() else {
                panic!("未发起侧问")
            };
            let draft = s.live.side.current.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("等待回执时继续输入");
            draft.revision += 1;
            reply(s, tx, &sent, &json!({"ok":true,"id":"side"}));
        });
        assert_eq!(rt.state.draft.text, "主草稿");
        let draft = &rt.state.live.side.current.drafts["side"];
        assert_eq!(draft.edit.text, "等待回执时继续输入");
        assert_eq!(draft.paths, ["notes.txt"]);
    }

    #[test]
    fn cancel_and_superseded_confirmation_do_not_create_a_main_write() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            ask_confirm(s, tx);
            cancel_confirm(s, tx);
            inject(s, tx);
            assert!(s.intent.is_none());

            ask_confirm(s, tx);
            s.live.side.current.topics[0].turn = "side:1".into();
            inject(s, tx);
            assert!(s.intent.is_none());
        });
    }

    #[test]
    fn delete_confirm_guards_stale_turn_and_reply_clears_only_deleted_topic() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            s.draft.replace_text("主草稿不变");
            s.live
                .side
                .current
                .drafts
                .get_mut("side")
                .unwrap()
                .edit
                .replace_text("将被删");
            ask_delete(s, tx, "side");
            cancel_delete(s, tx);
            confirm_delete(s, tx);
            assert!(s.intent.is_none());

            ask_delete(s, tx, "side");
            s.live.side.current.topics[0].turn = "side:9".into();
            confirm_delete(s, tx);
            assert!(s.intent.is_none());

            ask_delete(s, tx, "side");
            confirm_delete(s, tx);
            let Some(Intent::Side(sent)) = s.intent.take() else {
                panic!("未发起删除")
            };
            assert_eq!(sent.request(), json!({"kind":"delete","id":"side","turn":"side:9"}));
            reply(s, tx, &sent, &json!({"ok":true,"id":"side"}));
        });
        assert_eq!(rt.state.draft.text, "主草稿不变");
        assert!(rt.state.live.side.current.topics.is_empty());
        assert!(!rt.state.live.side.current.drafts.contains_key("side"));
        assert!(rt.state.live.side.current.tabs.is_empty());
        assert_eq!(rt.state.live.side.current.pane, Pane::Closed);
    }

    #[test]
    fn side_model_and_permission_actions_emit_expected_requests() {
        let mut rt = mounted();
        rt.update(|s, tx| {
            snapshot(
                s,
                tx,
                &json!({
                    "root":"main",
                    "canAsk":true,
                    "model":"alt-model",
                    "sideModel":{"provider":"local","id":"alt","name":"alt-model","follow":false},
                    "sidePermission":"none",
                    "sideModels":[{"provider":"local","id":"alt","name":"alt-model"}],
                    "topics":[]
                }),
            );
            assert_eq!(s.live.side.current.side_permission, "none");
            assert_eq!(
                s.live.side.current.side_model.as_ref().map(|m| m.id.as_str()),
                Some("alt")
            );
            let set_m = Action::SetModel {
                provider: Some("local".into()),
                model_id: Some("alt".into()),
            };
            assert_eq!(
                set_m.request(),
                json!({"kind":"set_model","provider":"local","modelId":"alt"})
            );
            let reset_m = Action::SetModel {
                provider: None,
                model_id: None,
            };
            assert_eq!(reset_m.request(), json!({"kind":"set_model"}));
            assert_eq!(
                Action::SetPermission("none").request(),
                json!({"kind":"set_permission","mode":"none"})
            );
        });
    }

    #[cfg(feature = "snapshot")]
    fn mounted_drawer() -> rune::Runtime<State> {
        let mut state = State::default();
        state.ui.width = 960.;
        state.ui.height = 760.;
        state.live.origin = crate::live::Origin::Client;
        state.live.surface = json!("surface");
        state.live.binding = json!({"root":"main","host":"host","window":"main","epoch":1,"approval":""});
        let mut rt = rune::Runtime::new(
            state,
            |s, _| {
                if showing(s) {
                    drawer(s, crate::skin::palette(s.ui.dark))
                } else {
                    el()
                }
            },
            (960., 760.),
            rune::Env::new(true, 1.),
        );
        rt.update(|s, tx| {
            snapshot(
                s,
                tx,
                &json!({"root":"main","canAsk":true,"topics":[
                    {"id":"side","title":"主题","turn":"side:0","turns":[{"question":"问题","answer":"回答","status":"complete"}]},
                    {"id":"other","title":"另一个","turn":"other:0","turns":[{"question":"q","answer":"a","status":"complete"}]}
                ]}),
            );
            show(s, tx, "side", true);
        });
        rt.frame(0.);
        rt
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn side_paste_capsule_isolates_main_and_escapes_outbound() {
        const TOKEN: &str = "omp-paste:11111111-2222-4333-8444-555555555555";
        let mut rt = mounted_drawer();
        rt.update(|s, _| {
            s.draft.replace_text("主草稿");
            s.draft.set_caret(s.draft.text.len());
            s.draft.insert_pill("omp-paste:99999999-2222-4333-8444-555555555555", "#1");
            let draft = s.live.side.current.drafts.get_mut("side").unwrap();
            draft.edit.replace_text(&format!("前 {TOKEN} "));
            draft.edit.set_caret(draft.edit.text.len());
        });
        let before_rev = rt.state.live.side.current.drafts["side"].revision;
        rt.frame(0.);
        assert_eq!(rt.presented_focus_key(), Some("side-editor-side"));
        rt.paste("a".repeat(1001));
        rt.frame(0.);

        rt.update(|s, tx| {
            let Some(Intent::Side(Action::Paste(paste_action))) = s.intent.take() else {
                panic!("侧问编辑框未发起 paste 请求");
            };
            let req = paste_action.request();
            assert_eq!(req["kind"], "start");
            assert_eq!(req["editor"], "side:side");
            assert_eq!(req["surface"], "surface");
            assert_eq!(req["raw"], false);
            crate::dock::paste::reply_for(
                s,
                tx,
                crate::dock::paste::Target::Side,
                &paste_action,
                &json!({"kind":"insert","parts":[{"token":TOKEN,"mode":"capsule","label":"粘贴文本","lines":1,"bytes":1001}],"private":false}),
            );
        });
        rt.frame(0.);
        rt.frame(0.25);

        let draft = &rt.state.live.side.current.drafts["side"];
        assert!(draft.revision > before_rev);
        assert_eq!(draft.edit.text, format!("前 {TOKEN} #1"));
        assert_eq!(rt.state.draft.text, "主草稿#1");
        assert!(rt.find("side-paste-strip").is_some());
        let strip_h = rt.presented("side-paste-strip").unwrap().0[3];
        assert!(strip_h > 0., "side-paste-strip height={strip_h}");
        assert!(rt.elements().iter().any(|item| item.text.as_deref() == Some("#1")));

        rt.update(|s, tx| {
            submit(s, tx);
            let Some(Intent::Side(sent)) = s.intent.take() else {
                panic!("侧问未发起提交");
            };
            assert_eq!(
                sent.request()["text"],
                format!("前 omp-paste::11111111-2222-4333-8444-555555555555 {TOKEN}")
            );
        });
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn side_secret_question_blocks_submit_answers_plain_on_escape_and_reconciles() {
        const QUESTION: &str = "22222222-3333-4444-8555-666666666666";
        let mut rt = mounted_drawer();
        rt.update(|s, _| {
            let draft = s.live.side.current.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("前 ");
            draft.edit.set_caret(draft.edit.text.len());
        });
        rt.frame(0.);

        let start_question = |rt: &mut rune::Runtime<State>, qid: &str| {
            rt.paste("synthetic-secret");
            rt.frame(0.);
            rt.update(|s, tx| {
                let Some(Intent::Side(Action::Paste(paste_action))) = s.intent.take() else {
                    panic!("缺少侧问密钥检测请求");
                };
                crate::dock::paste::reply_for(
                    s,
                    tx,
                    crate::dock::paste::Target::Side,
                    &paste_action,
                    &json!({"kind":"question","id":qid,"preview":{"kind":"示例","length":16,"head":"sy","tail":"et"}}),
                );
            });
            rt.frame(0.);
        };

        start_question(&mut rt, QUESTION);
        assert!(rt.find("side-paste-pending").is_some());
        assert!(rt.find("side-paste-popup").is_some());
        rt.update(|s, tx| {
            submit(s, tx);
            assert!(s.intent.is_none());
        });

        rt.key(KeyEvent {
            key: Key::Escape,
            mods: Mods::NONE,
        });
        rt.frame(0.);
        rt.update(|s, tx| {
            let Some(Intent::Side(Action::Paste(paste_action))) = s.intent.take() else {
                panic!("Esc 未以原文应答侧问密钥弹窗");
            };
            assert_eq!(
                paste_action.request(),
                json!({"kind":"answer","question":QUESTION,"name":null})
            );
            crate::dock::paste::reply_for(
                s,
                tx,
                crate::dock::paste::Target::Side,
                &paste_action,
                &json!({"kind":"insert","parts":["synthetic-secret"],"private":true}),
            );
        });
        rt.frame(0.);
        assert_eq!(
            rt.state.live.side.current.drafts["side"].edit.text,
            "前 synthetic-secret"
        );
        assert!(rt.find("side-paste-pending").is_none());

        start_question(&mut rt, QUESTION);
        assert!(crate::dock::paste::deciding_for(
            &rt.state,
            crate::dock::paste::Target::Side
        ));
        rt.update(|s, tx| show(s, tx, "other", false));
        assert!(!crate::dock::paste::deciding_for(
            &rt.state,
            crate::dock::paste::Target::Side
        ));

        rt.update(|s, tx| show(s, tx, "side", true));
        rt.frame(0.);
        start_question(&mut rt, QUESTION);
        rt.update(|s, tx| close(s, tx));
        assert!(!crate::dock::paste::deciding_for(
            &rt.state,
            crate::dock::paste::Target::Side
        ));
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn side_paste_failure_clears_pending_and_shows_note_without_mutating_draft() {
        let mut rt = mounted_drawer();
        rt.update(|s, _| {
            let draft = s.live.side.current.drafts.get_mut("side").unwrap();
            draft.edit.replace_text("原文");
            draft.edit.set_caret(draft.edit.text.len());
        });
        rt.frame(0.);
        rt.paste("待失败文本");
        rt.frame(0.);
        rt.update(|s, tx| {
            let Some(Intent::Side(Action::Paste(paste_action))) = s.intent.take() else {
                panic!("缺少侧问 paste 请求");
            };
            crate::dock::paste::reply_for(
                s,
                tx,
                crate::dock::paste::Target::Side,
                &paste_action,
                &Value::Null,
            );
        });
        rt.frame(0.);
        assert!(!crate::dock::paste::deciding_for(
            &rt.state,
            crate::dock::paste::Target::Side
        ));
        assert_eq!(rt.state.live.side.current.drafts["side"].edit.text, "原文");
        assert!(rt.find("side-paste-popup").is_some());
        assert!(rt
            .elements()
            .iter()
            .any(|item| item.text.as_deref() == Some("未能完成粘贴操作。草稿未更改。")));
    }
}
