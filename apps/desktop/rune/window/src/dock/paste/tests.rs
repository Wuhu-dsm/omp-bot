use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capsule_replaces_only_selected_text_and_expands_at_its_shifted_position() {
        let token = "omp-paste:11111111-2222-4333-8444-555555555555";
        let mut s = State::default();
        s.draft = TextEdit::new("前🎯删\n后");
        let start = "前🎯".len();
        let end = "前🎯删".len();
        assert!(replace(
            &mut s,
            start..end,
            &json!({"parts":[{
                "token":token,"mode":"capsule","label":"粘贴文本","lines":100,"bytes":1200
            }]})
        ));
        assert_eq!(s.draft.text, "前🎯#1\n后");
        assert_eq!(outbound(&s.draft), format!("前🎯{token}\n后"));
        s.draft.set_caret(0);
        s.draft.insert("新前缀");
        let at = range(&s, token).unwrap();
        let text = "```xml\n<node>文本</node>\n```";
        assert!(replace(&mut s, at, &json!({"parts":[text]})));
        assert_eq!(s.draft.text, format!("新前缀前🎯{text}\n后"));
        s.draft.undo();
        assert_eq!(s.draft.text, "新前缀前🎯#1\n后");
        assert_eq!(outbound(&s.draft), format!("新前缀前🎯{token}\n后"));
    }

    #[cfg(feature = "snapshot")]
    #[test]
    fn pending_paste_projects_the_selection_until_the_native_answer() {
        const QUESTION: &str = "11111111-2222-4333-8444-555555555555";
        const TOKEN: &str = "omp-paste:22222222-3333-4444-8555-666666666666";
        const PASTE: &str = "普通粘贴文本";
        const SEALED: &str = "临时密钥 #1";
        for (prefix, selected, suffix) in
            [("", "", ""), ("前🎯", "", "后"), ("前🎯", "换\n掉", "后")]
        {
            let original = format!("{prefix}{selected}{suffix}");
            let mut s = State::default();
            s.ui.width = 500.;
            s.ui.height = 620.;
            s.live.origin = crate::live::Origin::Client;
            s.live.surface = json!("surface");
            s.live.editor = json!("editor");
            s.live.binding = json!({"approval": ""});
            s.draft.insert(&original);
            let anchor = prefix.len() + selected.len();
            let focus = prefix.len();
            s.draft.set_selection(anchor, focus);
            let revision = s.draft.content_revision();
            let mut rt = rune::Runtime::new(
                s,
                |s, _| col().w(s.column_width()).child(crate::dock::composer(s)),
                (500., 620.),
                rune::Env::new(true, 1.),
            );
            rt.frame(0.);
            rt.update(|s, _| assert!(start(s, PASTE, false)));
            rt.frame(0.);
            assert!(rt.find("paste-pending").is_none());

            rt.update(|s, tx| {
                let Some(Intent::Paste(action)) = s.intent.take() else {
                    panic!("缺少宿主粘贴请求");
                };
                let offsets = action.request();
                assert_eq!(
                    offsets["anchor"],
                    json!(original[..anchor].encode_utf16().count())
                );
                assert_eq!(offsets["focus"], json!(prefix.encode_utf16().count()));
                reply(
                    s,
                    tx,
                    &action,
                    &json!({
                        "kind":"question","id":QUESTION,
                        "preview":{"kind":"示例","length":10,"head":"","tail":""}
                    }),
                );
            });
            rt.frame(0.);
            let elements = rt.elements();
            let projection = elements
                .iter()
                .find(|element| {
                    element.key.as_deref() == Some("paste-draft-preview") && !element.exiting
                })
                .unwrap();
            assert_eq!(projection.text.as_deref().unwrap_or_default(), format!("{prefix}{suffix}"));
            let marker = elements
                .iter()
                .find(|element| element.key.as_deref() == Some("paste-pending"))
                .unwrap();
            assert_eq!(marker.role, "button");
            assert_eq!(marker.label.as_deref(), Some(PENDING_LABEL));
            assert!(elements.iter().any(|el| el.text.as_deref() == Some(PENDING_LABEL)));
            let [left, top, width, height] = rt.presented("paste-pending").unwrap().0;
            let field = rt.presented("editor-viewport").unwrap().0;
            assert_eq!([width, height], [103., 20.]);
            assert_eq!(left == field[0] + 9., prefix.is_empty());
            assert!(top >= field[1] && top + height <= field[1] + field[3]);
            let (x, y) = rt.find("paste-pending").expect("待保护标记可聚焦");
            rt.pointer_down(x, y);
            rt.pointer_up(x, y);
            rt.frame(0.);
            assert_eq!(rt.presented_focus_key(), Some("paste-name"));
            assert_eq!(outbound(&rt.state.draft), original);
            assert_eq!(
                (rt.state.draft.anchor, rt.state.draft.focus),
                (anchor, focus)
            );
            assert_eq!(rt.state.draft.content_revision(), revision);

            let plain = selected.is_empty();
            rt.key(KeyEvent {
                key: if plain { Key::Escape } else { Key::Enter },
                mods: Mods::NONE,
            });
            rt.frame(0.);
            rt.update(|s, tx| {
                let Some(Intent::Paste(action)) = s.intent.take() else {
                    panic!("缺少宿主确认请求");
                };
                assert_eq!(
                    action.request(),
                    json!({"kind":"answer","question":QUESTION,"name":(!plain).then_some("")})
                );
                let parts = if plain {
                    json!([PASTE])
                } else {
                    json!([{"token":TOKEN,"mode":"secret","label":SEALED,"lines":1,"bytes":10}])
                };
                reply(
                    s,
                    tx,
                    &action,
                    &json!({"kind":"insert","parts":parts,"private":true}),
                );
            });
            rt.frame(0.);
            assert!(rt.find("paste-pending").is_none());
            assert_eq!(rt.presented_focus_key(), Some("editor"));
            let inserted = if plain { PASTE } else { SEALED };
            assert_eq!(rt.state.draft.text, format!("{prefix}{inserted}{suffix}"));
            rt.state.draft.undo();
            assert_eq!(rt.state.draft.text, original);
            rt.state.draft.undo();
            assert!(rt.state.draft.text.is_empty());
        }
    }

    #[test]
    fn literal_tokens_and_owned_marks_are_distinct() {
        let token = "omp-paste:11111111-2222-4333-8444-555555555555";
        let mut draft = TextEdit::new(format!("例子 {token}。"));
        draft.set_caret(draft.text.len());
        draft.insert_pill(token, "#1");
        assert_eq!(
            outbound(&draft),
            format!("例子 omp-paste::11111111-2222-4333-8444-555555555555。{token}")
        );
    }
}
