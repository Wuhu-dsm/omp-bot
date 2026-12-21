use super::INPUT_INSET;
use crate::{State, controls};
use rune::text::{RichLayoutOptions, measure_byte_x_with, measure_line_metrics_with};
use rune::{Color, El, LineHeightMode, Span, TextEdit, TextGeometryLine, TextStyle, text};

pub(super) fn tint(dark: bool) -> Color {
    Color::srgb(if dark { 0xa69eb8 } else { 0xaaaab0 })
}

/// 画面和采纳使用同一判断。宿主光标为 UTF-16，Rune 光标为 UTF-8 字节偏移。
pub(crate) fn visible_ghost(s: &State) -> Option<&str> {
    #[cfg(feature = "native")]
    if super::paste::shield_draft(s) {
        return None;
    }
    let ghost = &s.ui.ghost;
    // 等待 OMP 采纳回显时仍画原预览，否则多行输入框会先收起再展开。
    #[cfg(feature = "native")]
    let accepting = matches!(&s.intent, Some(crate::Intent::Raw(key)) if matches!(key.as_str(), "\t" | "\x1b[C"))
        && !s.read_only
        && !crate::live::surface::editor_blocked(s);
    #[cfg(not(feature = "native"))]
    let accepting = false;
    if ghost.is_empty()
        || (!accepting && !controls::active(s))
        || controls::stopping(s)
        || !s.controls.editor_focus
        || s.controls.completion_hidden
        || s.draft.is_composing()
        || s.draft.has_extra_carets()
        || s.draft.has_display_transforms()
        || s.draft.pills().next().is_some()
        || s.show_approval
        || !s.ui.attachments.is_empty()
        || s.controls.menu.is_some()
        || s.ui.model_picker.is_some()
        || s.ui.completion.is_some()
        || s.ui.mention.is_some()
        || s.ui.search_menu.is_some()
        || s.ui.modal()
        || (s.ui.width <= 850. && !s.ui.collapsed)
        || s.draft.text != s.ui.editor_text
    {
        return None;
    }
    let (anchor, cursor) = s.draft.range();
    let before = s.draft.text.get(..cursor)?;
    let after = &s.draft.text[cursor..];
    (anchor == cursor
        && (after.is_empty() || after.starts_with('\n'))
        && before.encode_utf16().count() == s.ui.editor_cursor)
        .then_some(ghost.as_str())
}

/// 只给预览层插入灰字。Rune 仍用原稿处理点击、光标、选区和输入法。
pub(super) fn preview(
    input: El,
    edit: &TextEdit,
    ghost: &str,
    font: TextStyle,
    ink: Color,
    tint: Color,
    min: f32,
    width: f32,
) -> El {
    let at = edit.range().0;
    let end = at + ghost.len();
    let mut display = String::with_capacity(edit.text.len() + ghost.len());
    display.push_str(&edit.text[..at]);
    display.push_str(ghost);
    display.push_str(&edit.text[at..]);
    let (lines, height) = geometry(&edit.text, &display, at..end, font, width);
    // 预览层一次排版全段。仅改变字色，不把前缀和后缀分成两个文本控件。
    input
        .min_h(min.max(height))
        .color(Color::TRANSPARENT)
        .text_geometry(lines)
        .child(
            text(display)
                .key("composer-ghost")
                .font(font)
                .line_height_mode(LineHeightMode::Absolute)
                .color(ink)
                .spans(vec![Span::new(at, end).color(tint)])
                .wrap_anywhere()
                .pin(Some(INPUT_INSET), Some(0.), Some(INPUT_INSET), None)
                .inert()
                .a11y_hidden(),
        )
}

fn geometry(
    draft: &str,
    display: &str,
    ghost: std::ops::Range<usize>,
    font: TextStyle,
    width: f32,
) -> (Vec<TextGeometryLine>, f32) {
    let options = RichLayoutOptions::new()
        .wrap_anywhere()
        .line_height_mode(LineHeightMode::Absolute);
    let measured = measure_line_metrics_with(display, font, Some(width.max(1.)), options);
    let mut lines = Vec::with_capacity(measured.len());
    let mut height: f32 = 0.;
    let original = |i: usize| i - (i.clamp(ghost.start, ghost.end) - ghost.start);
    for (i, line) in measured.iter().enumerate() {
        height = height.max(line.block_max);
        // 行度量去掉了换行字节，Rune 的编辑几何则要求把换行归入前一行。
        let begin = line.range.start;
        let end = measured.get(i + 1).map_or(display.len(), |l| l.range.start);
        let range = original(begin)..original(end);
        // 只有灰字的续行增高输入框，但不成为可以进入的编辑行。
        let trailing_draft_line =
            begin == display.len() && ghost.end < display.len() && draft.ends_with('\n');
        if range.is_empty() && begin > ghost.start && !trailing_draft_line {
            continue;
        }
        let shown = &display[line.range.clone()];
        let x = |i: usize| {
            let displayed = if i <= ghost.start { i } else { i + ghost.len() };
            let rel = displayed.clamp(begin, line.range.end) - begin;
            INPUT_INSET + measure_byte_x_with(shown, rel, font, options)
        };
        let carets: Vec<_> = draft[range.clone()]
            .char_indices()
            .map(|(offset, _)| x(range.start + offset))
            .chain(std::iter::once(x(range.end)))
            .collect();
        let right = carets.iter().copied().fold(INPUT_INSET, f32::max);
        lines.push(TextGeometryLine {
            range,
            rect: [
                INPUT_INSET,
                line.block_min,
                right - INPUT_INSET,
                line.line_height,
            ],
            carets,
        });
    }
    (lines, height)
}

#[cfg(test)]
#[path = "ghost_tests.rs"]
mod tests;
