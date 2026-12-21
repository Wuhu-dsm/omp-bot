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
}
