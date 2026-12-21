use super::*;

fn draft(text: &str, cursor: usize) -> State {
    let mut s = State::default();
    s.draft = TextEdit::new(text);
    s.draft.set_selection(cursor, cursor);
    s.controls.editor_focus = true;
    s.ui.editor_text = text.into();
    s.ui.editor_cursor = text[..cursor].encode_utf16().count();
    s.ui.ghost = "补全".into();
    s
}

#[test]
fn ghost_belongs_to_one_draft_and_utf16_cursor() {
    let text = "甲😀\n乙";
    let line_end = "甲😀".len();
    let mut s = draft(text, line_end);
    assert_eq!(visible_ghost(&s), Some("补全"));

    s.ui.editor_cursor = line_end;
    assert_eq!(
        visible_ghost(&s),
        None,
        "UTF-8 offset is not the host cursor"
    );
    s.ui.editor_cursor = 3;
    s.draft.set_selection(line_end, 0);
    assert_eq!(
        visible_ghost(&s),
        None,
        "reverse selection hides the preview"
    );
    s.draft.set_selection(0, 0);
    s.ui.editor_cursor = 0;
    assert_eq!(visible_ghost(&s), None, "the draft continues on this line");
    s.draft.set_selection(line_end, line_end);
    s.ui.editor_cursor = 3;
    s.ui.editor_text.push('丙');
    assert_eq!(visible_ghost(&s), None, "same cursor in a different draft");
}

#[test]
fn preview_on_empty_draft_yields_to_controls_and_preedit() {
    let mut s = draft("", 0);
    assert_eq!(visible_ghost(&s), Some("补全"));
    s.ui.completion = Some("list".into());
    assert_eq!(visible_ghost(&s), None);
    s.ui.completion = None;
    s.controls.completion_hidden = true;
    assert_eq!(visible_ghost(&s), None);
    s.controls.completion_hidden = false;
    s.controls.editor_focus = false;
    assert_eq!(visible_ghost(&s), None);
    s.controls.editor_focus = true;
    s.read_only = true;
    assert_eq!(visible_ghost(&s), None);
    s.read_only = false;
    let _ = s
        .draft
        .ime(&rune::Ime::Preedit("ni".into(), Some((2, 2)), Vec::new()));
    assert_eq!(visible_ghost(&s), None);
    assert!(s.draft.text.is_empty() && s.draft.is_composing());
}

#[test]
fn ghost_wrap_does_not_create_editable_positions() {
    let font = crate::skin::font(14., 400.).lh(22.);
    let (lines, height) = geometry(
        "",
        "补全建议\n下一行",
        0.."补全建议\n下一行".len(),
        font,
        80.,
    );
    assert!(height >= 44.);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].range, 0..0);
    assert_eq!(lines[0].carets, [INPUT_INSET]);

    let draft = "甲😀\n乙";
    let display = "甲😀补全建议\n乙";
    let span = "甲😀".len().."甲😀补全建议".len();
    let (lines, _) = geometry(draft, display, span, font, 80.);
    assert_eq!(lines[0].range.start, 0);
    assert_eq!(lines.last().unwrap().range.end, draft.len());
    for line in lines {
        assert_eq!(line.carets.len(), draft[line.range].chars().count() + 1);
    }
}

#[cfg(feature = "snapshot")]
#[test]
fn prediction_preview_wraps_to_the_accepted_height_without_editing() {
    use rune::{Env, Runtime, col};

    for (value, suffix) in [
        ("", "一段会换行的建议。".repeat(8)),
        ("请看这段字。", "一段会换行的建议。".repeat(8)),
    ] {
        let mut s = draft(value, value.len());
        s.draft.focused = true;
        s.ui.width = 500.;
        s.ui.height = 620.;
        s.ui.collapsed = true;
        s.ui.ghost = suffix.clone();
        let mut rt = Runtime::new(
            s,
            |s, _| col().w(s.column_width()).child(super::super::composer(s)),
            (500., 620.),
            Env::new(true, 1.),
        );
        rt.frame(0.);
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert_eq!(rt.state.draft.text, value);
        assert_eq!(rt.state.draft.range(), (value.len(), value.len()));
        assert!(rt.find("composer-ghost").is_some());
        let height = rt.presented("composer").unwrap().0[3];

        rt.update(|s, _| {
            s.draft.insert(&suffix);
            s.ui.ghost.clear();
        });
        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        assert_eq!(rt.presented_focus_key(), Some("editor"));
        assert!(rt.find("composer-ghost").is_none());
        assert_eq!(rt.state.draft.text, format!("{value}{suffix}"));
        assert_eq!(rt.presented("composer").unwrap().0[3], height);
    }
}
