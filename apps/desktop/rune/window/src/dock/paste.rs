use super::{actionable, caption, files, mix};
use crate::{
    Intent, State, controls,
    skin::{Glass, MONO, Palette, font, glass, glyph, palette},
};
use rune::{
    Align, Color, El, InlineBox, InputPasteHandler, Key, KeyEvent, Mods, PillStyle, Side, TextEdit,
    TextStyle, Tx, col, el, row, text, text_input,
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fmt,
    ops::Range,
};

const TOKEN_PREFIX: &str = "omp-paste:";
const PENDING_LABEL: &str = "待保护的密钥";
const FILE_REF: rune::Icon = rune::Icon {
    name: "attachment-file-ref",
    view: 24.,
    body: r#"<path d="M5 2h10l5 5v15H5zM14 2v6h6m-12 3h9m-9 4h9m-9 4h6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
const IMAGE_REF: rune::Icon = rune::Icon {
    name: "attachment-image-ref",
    view: 24.,
    body: r#"<path d="M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M3 16l5-5 4 4 3-3 6 5M15 8h.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
const SECRET_REF: rune::Icon = rune::Icon {
    name: "paste-secret-ref",
    view: 24.,
    body: r#"<path d="M6 10h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2v-8q0-2 2-2zM7 10V7a5 5 0 0 1 10 0v3M12 15v2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
const EYE: rune::Icon = rune::Icon {
    name: "paste-eye",
    view: 24.,
    body: r#"<path fill="none" stroke="currentColor" stroke-width="1.8" d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle fill="none" stroke="currentColor" stroke-width="1.8" cx="12" cy="12" r="2.4"/>"#,
};
pub(crate) const MAX_TEXT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, PartialEq)]
pub(crate) enum Action {
    Start {
        text: String,
        raw: bool,
        surface: String,
        editor: String,
        anchor: usize,
        focus: usize,
    },
    Answer {
        question: String,
        name: Option<String>,
    },
    View(String),
    Expand(String),
    Update {
        token: String,
        mode: Mode,
        text: String,
    },
}

impl fmt::Debug for Action {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Start { .. } => "Paste::Start",
            Self::Answer { .. } => "Paste::Answer",
            Self::View(_) => "Paste::View",
            Self::Expand(_) => "Paste::Expand",
            Self::Update { .. } => "Paste::Update",
        })
    }
}

impl Action {
    pub(crate) fn request(&self) -> Value {
        match self {
            Self::Start {
                text,
                raw,
                surface,
                editor,
                anchor,
                focus,
            } => {
                json!({"kind":"start","text":text,"raw":raw,"surface":surface,"editor":editor,"anchor":anchor,"focus":focus})
            }
            Self::Answer { question, name } => {
                json!({"kind":"answer","question":question,"name":name})
            }
            Self::View(token) => json!({"kind":"view","token":token}),
            Self::Expand(token) => json!({"kind":"expand","token":token}),
            Self::Update { token, mode, text } => {
                json!({"kind":"update","token":token,"mode":mode.key(),"text":text})
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Mode {
    Capsule,
    Local,
    Wrap,
    Secret,
}

impl Mode {
    fn key(self) -> &'static str {
        match self {
            Self::Capsule => "capsule",
            Self::Local => "local",
            Self::Wrap => "wrap",
            Self::Secret => "secret",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Capsule => "文本胶囊",
            Self::Local => "本地文件",
            Self::Wrap => "<attachment>",
            Self::Secret => "密钥",
        }
    }

    fn next(self) -> Self {
        match self {
            Self::Capsule => Self::Local,
            Self::Local => Self::Wrap,
            _ => Self::Capsule,
        }
    }
}

struct Chip {
    label: String,
    mode: Mode,
    number: u64,
    lines: u64,
    bytes: u64,
}

impl Chip {
    fn parse(v: &Value, number: u64) -> Option<(&str, Self)> {
        let token = v["token"].as_str()?;
        if !token.strip_prefix(TOKEN_PREFIX).is_some_and(uuid) {
            return None;
        }
        let mode = match v["mode"].as_str()? {
            "capsule" => Mode::Capsule,
            "local" => Mode::Local,
            "wrap" => Mode::Wrap,
            "secret" => Mode::Secret,
            _ => return None,
        };
        Some((
            token,
            Self {
                label: v["label"].as_str()?.into(),
                mode,
                number,
                lines: v["lines"].as_u64()?,
                bytes: v["bytes"].as_u64()?,
            },
        ))
    }

    fn facts(&self) -> String {
        let bytes = if self.bytes >= 1024 {
            format!("{:.1} KiB", self.bytes as f64 / 1024.)
        } else {
            format!("{} B", self.bytes)
        };
        format!("#{} · {} 行 · {bytes}", self.number, self.lines)
    }
}

fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                matches!(b, b'0'..=b'9' | b'a'..=b'f')
            }
        })
}

enum Part<'a> {
    Text(&'a str),
    Chip(&'a str, Chip),
}

#[derive(PartialEq)]
struct Position {
    binding: Value,
    editor: String,
    surface: String,
    revision: u64,
    anchor: usize,
    focus: usize,
}

impl Position {
    fn capture(s: &State) -> Option<Self> {
        Some(Self {
            binding: s.live.binding.clone(),
            editor: s.live.paste_editor()?.into(),
            surface: s.live.surface.as_str()?.into(),
            revision: s.draft.content_revision(),
            anchor: s.draft.anchor,
            focus: s.draft.focus,
        })
    }

    fn current(&self, s: &State) -> bool {
        !s.read_only
            && !s.show_approval
            && !s.draft.is_composing()
            && !s.ui.modal()
            && s.ui.model_picker.is_none()
            && s.live.binding == self.binding
            && s.live.surface == self.surface
            && s.live.paste_editor() == Some(self.editor.as_str())
            && s.draft.content_revision() == self.revision
            && s.draft.anchor == self.anchor
            && s.draft.focus == self.focus
    }
}

struct Question {
    id: String,
    masked: String,
    facts: String,
    name: TextEdit,
    error: bool,
    plain: bool,
}

struct Inspector {
    token: String,
    body: TextEdit,
    editable: bool,
    editing: bool,
}

#[derive(Default)]
pub(crate) struct View {
    position: Option<Position>,
    question: Option<Question>,
    inspector: Option<Inspector>,
    chips: HashMap<String, Chip>,
    hover: Option<String>,
    private: HashSet<String>,
    failure: Option<&'static str>,
}

pub(crate) fn outbound(edit: &TextEdit) -> String {
    if !edit.text.contains(TOKEN_PREFIX) {
        return crate::live::surface::original(edit);
    }
    let mut projected = String::with_capacity(edit.text.len());
    let mut end = 0;
    for (range, token) in edit.pills() {
        projected.push_str(&edit.text[end..range.start].replace(TOKEN_PREFIX, "omp-paste::"));
        projected.push_str(if super::attachment_pill(token) {
            &edit.text[range.clone()]
        } else {
            token
        });
        end = range.end;
    }
    projected.push_str(&edit.text[end..].replace(TOKEN_PREFIX, "omp-paste::"));
    projected
}

pub(crate) fn shield_draft(s: &State) -> bool {
    s.paste.position.is_some()
        || s.paste.private.contains(&s.ui.current)
        || s.draft.pills().any(|(_, id)| id.starts_with(TOKEN_PREFIX))
}

pub(crate) fn deciding(s: &State) -> bool {
    s.paste
        .position
        .as_ref()
        .is_some_and(|position| position.current(s))
}

pub(crate) fn reconcile(s: &mut State) {
    if s.paste.position.as_ref().is_some_and(|p| !p.current(s)) {
        s.paste.position = None;
        s.paste.question = None;
    }
    if s.read_only
        || s.show_approval
        || s.live.paste_editor().is_none()
        || s.paste
            .inspector
            .as_ref()
            .is_some_and(|view| range(s, &view.token).is_none())
    {
        s.paste.inspector = None;
        s.paste.hover = None;
    }
}

fn available(s: &State) -> bool {
    s.live.client
        && controls::active(s)
        && !s.show_approval
        && !s.draft.is_composing()
        && !s.draft.has_extra_carets()
        && !s.ui.modal()
        && s.ui.search_menu.is_none()
        && s.ui.model_picker.is_none()
        && !super::menu_open(s)
        && s.live.paste_editor().is_some()
}

fn start(s: &mut State, source: &str, raw: bool) -> bool {
    if !s.live.client || source.is_empty() {
        return false;
    }
    if !available(s) || deciding(s) {
        return true;
    }
    if source.len() > MAX_TEXT_BYTES {
        s.paste.failure = Some("粘贴文本超过 4 MiB。请分段粘贴。");
        return true;
    }
    let Some(position) = Position::capture(s) else {
        return true;
    };
    let anchor = s.draft.text[..position.anchor].encode_utf16().count();
    let focus = s.draft.text[..position.focus].encode_utf16().count();
    s.intent = Some(Intent::Paste(Action::Start {
        text: source.into(),
        raw,
        surface: position.surface.clone(),
        editor: position.editor.clone(),
        anchor,
        focus,
    }));
    s.paste.position = Some(position);
    s.paste.failure = None;
    s.paste.inspector = None;
    s.controls.completion_hidden = true;
    true
}

fn answer(s: &mut State, plain: bool) {
    if !available(s) || !deciding(s) {
        return;
    }
    let Some(question) = s.paste.question.as_ref() else {
        return;
    };
    let name = question.name.text.trim();
    if !plain && name.len() > 64 {
        return;
    }
    s.intent = Some(Intent::Paste(Action::Answer {
        question: question.id.clone(),
        name: (!plain).then(|| name.into()),
    }));
}

pub(crate) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods == Mods::NONE && event.key == Key::Escape {
        if deciding(s) {
            if !tx.key_repeat() {
                answer(s, true);
            }
            return true;
        }
        if s.paste.inspector.take().is_some() {
            tx.focus("editor", false);
            return true;
        }
        if s.paste.failure.take().is_some() {
            return true;
        }
    }
    let m = event.mods;
    if !(m.ctrl || m.cmd)
        || !m.shift
        || m.alt
        || m.logo
        || !(matches!(event.key, Key::Command('v' | 'V'))
            || matches!(&event.key, Key::Text(v) if v.eq_ignore_ascii_case("v")))
        || !s.live.client
    {
        return false;
    }
    if !tx.key_repeat() {
        read_clipboard(s, tx, true);
    }
    true
}

fn paste(s: &mut State, content: &rune::ClipboardContent, tx: &mut Tx) -> bool {
    super::attachment_paste(s, content, tx) || start(s, content.text(), false)
}

pub(super) fn read_clipboard(s: &State, tx: &mut Tx, raw: bool) {
    if available(s)
        && !deciding(s)
        && let Some(position) = Position::capture(s)
    {
        tx.read_clipboard(move |s: &mut State, clip, tx| {
            if position.current(s) && tx.focused() == Some("editor") && available(s) && !deciding(s)
            {
                if raw {
                    start(s, clip.text(), true);
                } else {
                    paste(s, clip, tx);
                }
            }
        });
    }
}

pub(super) fn last_number(s: &State) -> u64 {
    s.draft
        .pills()
        .filter_map(|(_, id)| {
            super::files::number_of(id).or_else(|| {
                s.paste
                    .chips
                    .get(id)
                    .filter(|chip| chip.mode != Mode::Secret)
                    .map(|chip| chip.number)
            })
        })
        .max()
        .unwrap_or(0)
}

fn range(s: &State, token: &str) -> Option<Range<usize>> {
    s.draft
        .pills()
        .find_map(|(range, id)| (id == token).then_some(range))
}

fn open(s: &mut State, token: &str, tx: &mut Tx) {
    if !available(s)
        || deciding(s)
        || range(s, token).is_none()
        || s.paste
            .chips
            .get(token)
            .is_none_or(|chip| chip.mode == Mode::Secret)
    {
        return;
    }
    if s.paste
        .inspector
        .as_ref()
        .is_some_and(|view| view.token == token)
    {
        s.paste.inspector = None;
        tx.focus("editor", false);
    } else {
        s.paste.inspector = None;
        s.paste.failure = None;
        s.intent = Some(Intent::Paste(Action::View(token.into())));
    }
}

fn replace(s: &mut State, range: Range<usize>, out: &Value) -> bool {
    let Some(parts) = out["parts"].as_array() else {
        return false;
    };
    let mut next = last_number(s);
    let Some(parts) = parts
        .iter()
        .map(|part| {
            if let Some(t) = part.as_str() {
                return Some(Part::Text(t));
            }
            next = next.checked_add(1)?;
            let (token, chip) = Chip::parse(part, next)?;
            Some(Part::Chip(token, chip))
        })
        .collect::<Option<Vec<_>>>()
    else {
        return false;
    };
    s.draft.undo_group(|draft| {
        draft.set_selection(range.start, range.end);
        for part in parts {
            match part {
                Part::Text(t) if !t.is_empty() => draft.insert(t),
                Part::Text(_) => {}
                Part::Chip(token, chip) => {
                    if chip.mode == Mode::Secret {
                        draft.insert_pill(token, &chip.label);
                    } else {
                        draft.insert_pill(token, &format!("#{}", chip.number));
                    }
                    s.paste.chips.insert(token.to_owned(), chip);
                }
            }
        }
    });
    if out["private"] == true {
        s.paste.private.insert(s.ui.current.clone());
    }
    s.ui.suggestions.clear();
    s.ui.completion = None;
    s.ui.mention = None;
    s.controls.completion_hidden = shield_draft(s);
    true
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, out: &Value) {
    if !available(s) {
        return;
    }
    let mut accepted = false;
    match (action, out["kind"].as_str()) {
        (Action::Start { .. } | Action::Answer { .. }, Some("question")) if deciding(s) => {
            if let (Some(id), Some(kind), Some(length), Some(head), Some(tail)) = (
                out["id"].as_str().filter(|id| uuid(id)),
                out["preview"]["kind"].as_str(),
                out["preview"]["length"].as_u64(),
                out["preview"]["head"].as_str(),
                out["preview"]["tail"].as_str(),
            ) {
                let retained = s.paste.question.take().filter(|q| q.id == id);
                s.paste.question = Some(Question {
                    id: id.into(),
                    masked: format!("{head}••••••••{tail}"),
                    facts: format!("{kind} · {length} 字符"),
                    name: retained.map_or_else(TextEdit::default, |q| q.name),
                    error: out["error"].is_string(),
                    plain: false,
                });
                tx.focus("paste-name", false);
                accepted = true;
            }
        }
        (Action::Start { .. } | Action::Answer { .. }, Some("insert")) if deciding(s) => {
            let (start, end) = s.draft.range();
            s.paste.position = None;
            accepted = replace(s, start..end, out);
            s.paste.question = None;
            tx.focus("editor", false);
        }
        (Action::View(token), Some("view"))
            if range(s, token).is_some() && out["chip"]["token"] == *token =>
        {
            if let Some(body) = out["text"].as_str() {
                s.paste.inspector = Some(Inspector {
                    token: token.clone(),
                    body: TextEdit::new(body).with_return_inserts_newline(true),
                    editable: out["editable"] == true,
                    editing: false,
                });
                tx.focus("paste-inspector-close", false);
                accepted = true;
            }
        }
        (Action::Expand(token), Some("insert")) => {
            if let Some(at) = range(s, token) {
                accepted = replace(s, at, out);
                s.paste.inspector = None;
                tx.focus("editor", false);
            }
        }
        (Action::Update { token, .. }, Some("updated")) if range(s, token).is_some() => {
            if let Some(number) = s.paste.chips.get(token).map(|chip| chip.number)
                && let Some((id, chip)) = Chip::parse(&out["chip"], number)
                && id == token
            {
                s.paste.chips.insert(token.clone(), chip);
                if let Some(view) = &mut s.paste.inspector {
                    view.editing = false;
                    tx.focus("paste-inspector-close", false);
                }
                accepted = true;
            }
        }
        _ => {}
    }
    if accepted {
        s.paste.failure = None;
    } else {
        if matches!(action, Action::Start { .. }) {
            s.paste.position = None;
            s.paste.question = None;
        }
        s.paste.failure = Some("未能完成粘贴操作。草稿未更改。");
    }
}

fn reference_style(mark: &'static rune::Icon, ink: Color, selected: bool) -> PillStyle {
    PillStyle::new()
        .fg(ink)
        .bg(ink.alpha(if selected { 0.11 } else { 0. }))
        .icon(mark)
        .radius(6.)
        .pad_x(3.)
        .margin_x(1.)
}

fn reference_styles(s: &State, p: &Palette) -> impl Fn(&str) -> PillStyle + 'static {
    let accent = p.active;
    let hover = s.paste.hover.clone();
    let highlighted = files::highlighted(s);
    let picture_warn = files::picture_warning(s);
    let mut secret_refs = Vec::new();
    let mut revoked = Vec::new();
    for (_, token) in s.draft.pills() {
        if files::is_pill(token) {
            if files::bound_file(s, token).is_none() {
                revoked.push(token.to_owned());
            }
        } else if s
            .paste
            .chips
            .get(token)
            .is_some_and(|chip| chip.mode == Mode::Secret)
        {
            secret_refs.push(token.to_owned());
        }
    }
    move |token| {
        let (mark, ink, selected) = if token.starts_with(TOKEN_PREFIX) {
            let mark = if secret_refs.iter().any(|id| id == token) {
                &SECRET_REF
            } else {
                &FILE_REF
            };
            (mark, accent, hover.as_deref() == Some(token))
        } else if revoked.iter().any(|id| id == token) {
            return PillStyle::default();
        } else if let Some((number, image)) = files::reference_face(token) {
            let (mark, ink) = if image {
                (&IMAGE_REF, picture_warn.unwrap_or(accent))
            } else {
                (&FILE_REF, accent)
            };
            (mark, ink, highlighted == Some(number))
        } else {
            return PillStyle::default();
        };
        reference_style(mark, ink, selected)
    }
}

fn pending_question(s: &State) -> Option<&Question> {
    s.paste
        .question
        .as_ref()
        .filter(|_| deciding(s) && !super::menu_open(s))
}

pub(super) fn pending_preview(s: &State, p: &Palette, font: TextStyle) -> Option<El> {
    let question = pending_question(s)?;
    let (start, end) = s.draft.range();
    // 仅投影未被选中的文字。待确认片段是行内控件，不能进入文稿或复制文本。
    let mut shown = String::with_capacity(s.draft.text.len() - (end - start));
    shown.push_str(&s.draft.text[..start]);
    shown.push_str(&s.draft.text[end..]);

    let styles = reference_styles(s, p);
    let pills = s.draft.pills().filter_map(|(range, token)| {
        let visible = if range.end <= start {
            range
        } else if range.start >= end {
            start + (range.start - end)..start + (range.end - end)
        } else {
            return None;
        };
        Some((visible, styles(token)))
    });
    // R8 的锁和字距固定，不能用随正文字号缩放的胶囊图标。
    let width = 2. * (1. + 3.) + 15. + 4. + 13. * PENDING_LABEL.chars().count() as f32;
    let mark = row()
        .key("paste-pending")
        .label(PENDING_LABEL)
        .center_y()
        .gap(4.)
        .px(3.)
        .h(20.)
        .radius(6.)
        .hover_fill(p.active.alpha(0.11))
        .child(rune::icon(&SECRET_REF, 15.).color(p.active))
        .child(caption(PENDING_LABEL, 13., 500., p.active));
    let mark = super::bound_press(
        actionable(s, mark, true)
            .press_on_return()
            .focus_ring(2., -2., p.active),
        &question.id,
        |s, tx, id| {
            if pending_question(s).is_some_and(|question| question.id == id) {
                tx.focus("paste-name", false);
            }
        },
    );
    Some(
        text(shown)
            .key("paste-draft-preview")
            .font(font)
            .color(p.ink)
            .pills(pills)
            .inline(
                start,
                InlineBox::new(width, 20.).baseline(17.),
                row().px(1.).child(mark),
            ),
    )
}

pub(super) fn editor(input: El, s: &State, p: &Palette) -> El {
    if !s.live.client {
        return input;
    }
    input
        .on_input_paste_handler(InputPasteHandler::new(paste))
        .on_pill_press(|s: &mut State, token, _, tx| {
            if !token.starts_with(TOKEN_PREFIX) {
                return false;
            }
            open(s, token, tx);
            true
        })
        .pill_style(reference_styles(s, p))
        .on_hover_offset(|s: &mut State, offset, _| {
            let id = offset.and_then(|at| {
                s.draft
                    .pills()
                    .find_map(|(range, id)| range.contains(&at).then_some(id))
            });
            let attachment = id.and_then(files::number_of);
            let paste = id.filter(|id| id.starts_with(TOKEN_PREFIX));
            if s.paste.hover.as_deref() != paste {
                s.paste.hover = paste.map(str::to_owned);
            }
            files::highlight_pill(s, attachment);
        })
}

pub(super) fn strip(s: &State) -> El {
    let p = palette(s.ui.dark);
    let mut strip = row();
    let mut found = false;
    for (_, token) in s.draft.pills() {
        let Some(chip) = s.paste.chips.get(token).filter(|c| c.mode != Mode::Secret) else {
            continue;
        };
        found = true;
        let highlighted = s.paste.hover.as_deref() == Some(token);
        let preview = if chip.mode == Mode::Local {
            files::file_face(&chip.label, p)
        } else {
            let preview = el().size(36., 36.).radius(7.).fill(p.hover).inert();
            if let Some(view) = s
                .paste
                .inspector
                .as_ref()
                .filter(|view| view.token == token)
            {
                let mut excerpt = String::new();
                for (i, line) in view.body.text.lines().take(4).enumerate() {
                    if i != 0 {
                        excerpt.push('\n');
                    }
                    excerpt.extend(line.chars().take(10));
                }
                preview.clip_rounded(7.).child(
                    text(excerpt)
                        .font(monospace(6., 400., 7.))
                        .color(p.secondary)
                        .px(3.)
                        .py(4.),
                )
            } else {
                preview.center().child(glyph("file-text", 16., p.secondary))
            }
        };
        let title = if chip.mode == Mode::Capsule {
            row()
                .center_y()
                .gap(5.)
                .child(glyph("file-text", 12., p.active))
                .child(
                    text(format!("#{}", chip.number))
                        .font(font(11., 600.).lh(16.))
                        .color(p.secondary),
                )
        } else {
            text(chip.label.trim_start_matches("local://"))
                .font(font(13., 500.).lh(16.))
                .color(p.ink)
                .truncate()
        };
        let detail = if chip.mode == Mode::Capsule {
            format!("+{} 行", chip.lines)
        } else {
            chip.facts()
        };
        let item = files::tile(s, row(), highlighted)
            .key(format!("paste-tray-{token}"))
            .label(format!("查看 #{} {}", chip.number, chip.label))
            .help(format!("#{} · {} · {detail}", chip.number, chip.label))
            .center_y()
            .gap(8.)
            .pl(4.)
            .pr(10.)
            .press_scale(0.97)
            .child(preview)
            .child(
                col().shrink().child(title).child(
                    text(detail)
                        .font(font(11., 400.).lh(16.))
                        .color(p.secondary)
                        .truncate(),
                ),
            );
        let hover_id = token.to_owned();
        let item = item.on_hover_change(move |s: &mut State, inside, tx| {
            if inside {
                s.paste.hover = Some(hover_id.clone());
            } else if s.paste.hover.as_deref() == Some(hover_id.as_str()) {
                s.paste.hover = None;
            } else {
                tx.live_only();
            }
        });
        strip = strip.child(super::bound_press(
            actionable(s, item, available(s) && !deciding(s)),
            token,
            |s, tx, token| open(s, token, tx),
        ));
    }
    if found {
        files::tray(s, "paste-strip", strip)
    } else {
        el().key("paste-strip").h(0.)
    }
}

fn frame(s: &State, width: f32, align: Align) -> El {
    let width = width.min((s.ui.width - 16.).max(0.));
    glass(
        col().key("paste-popup").w(width).padding(1.),
        s.ui.frost(),
        width,
        17.,
        Glass::Popover,
    )
    .anchored("composer", Side::Top, align, 8.)
    .anchored_margin(8.)
    .raise()
}

fn monospace(size: f32, weight: f32, height: f32) -> rune::TextStyle {
    rune::TextStyle::new(size, weight)
        .family(rune::Family::Named(MONO))
        .lh(height)
}

fn button(
    s: &State,
    p: &Palette,
    key: &'static str,
    label: &'static str,
    strong: bool,
    enabled: bool,
) -> El {
    let ink = if strong { p.stock } else { p.ink };
    let fill = if strong {
        p.active
    } else if key == "paste-remove" {
        Color::TRANSPARENT
    } else {
        p.ink.alpha(0.06)
    };
    let button = row()
        .key(key)
        .label(label)
        .h(if strong { 31. } else { 32. })
        .px(if strong {
            14.
        } else if s.ui.width <= 600. {
            7.
        } else {
            11.
        })
        .center()
        .radius(if strong || key == "paste-mode" {
            7.
        } else {
            10.
        })
        .fill(fill)
        .hover_fill(if strong {
            mix(p.popover, p.ink, 0.86)
        } else {
            p.ink.alpha(0.10)
        })
        .layer_opacity(if enabled { 1. } else { 0.5 })
        .press_scale(0.97)
        .child(caption(
            label,
            if key == "paste-mode" { 12. } else { 13. },
            if strong { 550. } else { 400. },
            ink,
        ))
        .children((key == "paste-mode").then(|| glyph("chevron-down", 12., p.secondary)));
    let button = if key == "paste-confirm" {
        button.min_w(82.)
    } else {
        button
    };
    actionable(s, button, enabled).focus_ring(2., -2., p.active)
}

fn icon_button(
    s: &State,
    p: &Palette,
    key: &'static str,
    label: &'static str,
    mark: &str,
    enabled: bool,
) -> El {
    actionable(
        s,
        el().key(key)
            .label(label)
            .size(28., 28.)
            .radius(7.)
            .center()
            .hover_fill(p.hover)
            .layer_opacity(if enabled { 1. } else { 0.5 })
            .press_scale(0.97)
            .child(glyph(mark, 15., p.ink)),
        enabled,
    )
    .focus_ring(2., -2., p.active)
}

fn question_view(s: &State, p: &Palette, question: &Question) -> El {
    let active = available(s);
    let selected = !question.plain;
    let narrow = s.ui.width <= 600.;
    let compact = s.column_width() < 430.;
    let inset = if narrow { 13. } else { 20. };
    let field_inset = if narrow { 8. } else { 14. };
    let name = text_input(&question.name, font(14., 400.).lh(21.))
        .key("paste-name")
        .min_w(0.)
        .grow(1.)
        .single_line()
        .label("密钥名称")
        .placeholder("临时密钥", p.secondary)
        .color(p.ink)
        .caret_color(p.active)
        .focus_ring(0., 0., Color::TRANSPARENT)
        .max_len(64)
        .on_input_paste_handler(InputPasteHandler::new(|_: &mut State, _, _| true))
        .on_edit(|s: &mut State| &mut s.paste.question.as_mut().expect("mounted name field").name)
        .on_input_change(|s: &mut State, _| {
            if let Some(q) = &mut s.paste.question {
                q.error = false;
                q.plain = false;
            }
        });
    let mask = text(&question.masked)
        .font(monospace(12., 400., 18.))
        .color(p.secondary)
        .truncate()
        .min_w(0.)
        .max_w_frac(if compact { 0.56 } else { 0.60 })
        .px(8.)
        .py(3.)
        .radius(6.)
        .fill(p.ink.alpha(0.06));
    let heading = row()
        .w_full()
        .min_h(48.)
        .px(inset)
        .py(10.)
        .gap(12.)
        .center_y()
        .flex_wrap()
        .child(
            text("检测到疑似密钥")
                .font(font(14., 600.).lh(22.))
                .color(p.ink),
        )
        .child(mask)
        .child(
            text(&question.facts)
                .font(font(12., 400.).lh(18.))
                .color(p.secondary),
        );
    let plain = row()
        .key("paste-plain")
        .label("不是密钥，按原文粘贴")
        .min_h(40.)
        .px(field_inset)
        .py(6.)
        .center_y()
        .gap(10.)
        .radius(11.)
        .press_scale(0.97)
        .fill(if selected {
            Color::TRANSPARENT
        } else {
            p.control
        })
        .hover_fill(p.ink.alpha(0.06))
        .child(rune::icon(&EYE, 14.).color(p.ink))
        .child(
            row()
                .grow(1.)
                .min_w(0.)
                .center_y()
                .flex_wrap()
                .gap(10.)
                .child(caption("不是密钥", 14., 500., p.ink))
                .child(caption(
                    "按原文粘贴，模型可以读取",
                    if narrow { 12. } else { 13. },
                    400.,
                    p.secondary,
                )),
        );
    let detail = if question.error {
        "名称不可用，请换名或留空"
    } else if question.name.text.trim().is_empty() {
        "仅本会话 · 输入名称保存"
    } else {
        "保存为命名密钥"
    };
    let cta = if question.plain {
        "粘贴原文"
    } else if question.name.text.trim().is_empty() {
        "保护"
    } else {
        "保存"
    };
    frame(s, s.column_width(), Align::End)
        .role("dialog")
        .label("检测到疑似密钥")
        .on_key_preview(|s: &mut State, event, tx| {
            if s.paste
                .question
                .as_ref()
                .is_some_and(|q| q.name.is_composing())
            {
                return false;
            }
            if key(s, event, tx) {
                return true;
            }
            if event.mods != Mods::NONE {
                return false;
            }
            match event.key {
                Key::Enter => {
                    if !tx.key_repeat() {
                        let plain = s.paste.question.as_ref().is_some_and(|q| q.plain);
                        answer(s, plain);
                    }
                    true
                }
                Key::Up | Key::Down => {
                    if let Some(q) = &mut s.paste.question {
                        q.plain = event.key == Key::Down;
                    }
                    true
                }
                _ => false,
            }
        })
        .child(heading)
        .child(el().h(1.).w_full().fill(p.line))
        .child(
            col()
                .px(6.)
                .pt(6.)
                .pb(10.)
                .child(
                    files::chip_surface(
                        row().min_h(39.).px(field_inset).py(4.).gap(10.).center_y(),
                        s,
                        false,
                        12.,
                    )
                    .focus_within_ring(1., -1., p.active.alpha(0.50))
                    .child(glyph("lock-keyhole", 16., p.active))
                    .child(name)
                    .child(
                        text(detail)
                            .font(font(if narrow { 12. } else { 13. }, 400.).lh(18.))
                            .color(if question.error {
                                files::error_color(s.ui.dark)
                            } else {
                                p.secondary
                            })
                            .max_w_frac(0.65)
                            .wrap_anywhere(),
                    ),
                )
                .child(super::bound_press(
                    actionable(s, plain, active).focus_ring(2., -2., p.active),
                    &question.id,
                    |s, _, id| {
                        if s.paste.question.as_ref().is_some_and(|q| q.id == id) {
                            answer(s, true);
                        }
                    },
                )),
        )
        .child(el().h(1.).w_full().fill(p.line))
        .child(
            row()
                .min_h(49.)
                .pl(inset)
                .pr(11.)
                .py(9.)
                .center_y()
                .gap(6.)
                .child(
                    text("Esc")
                        .font(monospace(11., 600., 15.))
                        .color(p.secondary)
                        .px(5.)
                        .py(2.)
                        .radius(4.)
                        .fill(p.ink.alpha(0.06)),
                )
                .child(
                    caption("按原文粘贴", 12., 400., p.secondary)
                        .grow(1.)
                        .min_w(0.),
                )
                .child(super::bound_press(
                    button(s, p, "paste-confirm", cta, true, active),
                    &question.id,
                    |s, _, id| {
                        if let Some(q) = &s.paste.question
                            && q.id == id
                        {
                            let plain = q.plain;
                            answer(s, plain);
                        }
                    },
                )),
        )
}

fn inspector(s: &State, p: &Palette, view: &Inspector, chip: &Chip) -> El {
    let active = available(s);
    let room = (s.ui.height * 0.44)
        .clamp(83., 420.)
        .min((s.ui.height - 116.).max(0.));
    let body = if view.editing {
        text_input(&view.body, monospace(13., 400., 21.45))
            .key("paste-edit")
            .label("编辑粘贴文本")
            .color(p.ink)
            .px(16.)
            .py(11.)
            .w_full()
            .h(room)
            .fill(p.ink.alpha(0.06))
            .focus_ring(2., -2., p.active)
            .wrap_anywhere()
            .on_edit(|s: &mut State| {
                &mut s
                    .paste
                    .inspector
                    .as_mut()
                    .expect("mounted paste editor")
                    .body
            })
    } else {
        let preview = view.body.text.as_str();
        col()
            .key("paste-preview")
            .w_full()
            .h(room)
            .scroll(rune::ScrollSpec::default())
            .px(16.)
            .py(11.)
            .child(
                text(preview)
                    .font(monospace(13., 400., 21.45))
                    .color(p.ink)
                    .wrap_anywhere()
                    .selectable(true),
            )
    };
    let edit = icon_button(
        s,
        p,
        "paste-inspector-edit",
        "编辑原文",
        "pencil",
        active && view.editable && !view.editing,
    );
    let close = icon_button(s, p, "paste-inspector-close", "关闭预览", "close", true);
    let remove = button(s, p, "paste-remove", "移除", false, active);
    let expand = button(
        s,
        p,
        "paste-expand",
        "展开到正文",
        false,
        active && !view.editing,
    );
    let mode = button(
        s,
        p,
        "paste-mode",
        chip.mode.label(),
        false,
        active && view.editable && !view.editing,
    );
    let save = button(s, p, "paste-save", "保存", true, active);
    let token = &view.token;
    let mut tools = row()
        .min_h(44.)
        .gap(6.)
        .px(9.)
        .py(6.)
        .flex_wrap()
        .center_y()
        .child(super::bound_press(remove, token, |s, tx, token| {
            if available(s)
                && let Some(range) = range(s, token)
            {
                s.draft.set_selection(range.start, range.end);
                s.draft.insert("");
                s.paste.inspector = None;
                tx.focus("editor", false);
            }
        }))
        .child(el().grow(1.));
    if view.editing {
        tools = tools.child(super::bound_press(save, token, |s, _, token| {
            save_edit(s, token, false)
        }));
    } else {
        tools = tools
            .child(super::bound_press(mode, token, |s, _, token| {
                save_edit(s, token, true)
            }))
            .child(super::bound_press(expand, token, |s, _, token| {
                if available(s) && range(s, token).is_some() {
                    s.intent = Some(Intent::Paste(Action::Expand(token.into())));
                }
            }));
    }
    frame(s, 550., Align::Start)
        .role("dialog")
        .label("粘贴文本预览")
        .on_key_preview(|s: &mut State, event, tx| {
            if s.paste
                .inspector
                .as_ref()
                .is_some_and(|view| view.body.is_composing())
            {
                return false;
            }
            key(s, event, tx)
        })
        .child(
            row()
                .h(40.)
                .center_y()
                .pl(15.)
                .pr(10.)
                .gap(8.)
                .child(glyph("file-text", 15., p.cyan))
                .child(
                    caption(format!("#{} {}", chip.number, chip.label), 14., 600., p.ink)
                        .truncate()
                        .grow(1.)
                        .min_w(0.),
                )
                .children(
                    (s.ui.width >= 395.).then(|| caption(chip.facts(), 12., 400., p.secondary)),
                )
                .child(super::bound_press(edit, token, |s, tx, token| {
                    if available(s)
                        && let Some(view) = &mut s.paste.inspector
                        && view.token == token
                        && view.editable
                    {
                        view.editing = true;
                        tx.focus("paste-edit", false);
                    }
                }))
                .child(super::bound_press(close, token, |s, tx, token| {
                    if s.paste
                        .inspector
                        .as_ref()
                        .is_some_and(|view| view.token == token)
                    {
                        s.paste.inspector = None;
                        tx.focus("editor", false);
                    }
                })),
        )
        .child(el().h(1.).w_full().fill(p.line))
        .child(body)
        .child(el().h(1.).w_full().fill(p.line))
        .child(tools)
}

fn save_edit(s: &mut State, token: &str, change_mode: bool) {
    if !available(s) || range(s, token).is_none() {
        return;
    }
    if let Some(view) = &s.paste.inspector
        && view.token == token
        && view.editable
        && !view.body.is_composing()
        && let Some(chip) = s.paste.chips.get(token)
    {
        let mode = if change_mode {
            chip.mode.next()
        } else {
            chip.mode
        };
        s.intent = Some(Intent::Paste(Action::Update {
            token: token.into(),
            mode,
            text: view.body.text.clone(),
        }));
    }
}

pub(super) fn popup(s: &State) -> Option<El> {
    if s.read_only
        || s.show_approval
        || s.ui.modal()
        || s.ui.model_picker.is_some()
        || super::menu_open(s)
    {
        return None;
    }
    let p = palette(s.ui.dark);
    if let Some(question) = pending_question(s) {
        return Some(question_view(s, &p, question));
    }
    if let Some(view) = &s.paste.inspector
        && range(s, &view.token).is_some()
        && let Some(chip) = s.paste.chips.get(&view.token)
    {
        return Some(
            inspector(s, &p, view, chip).children(
                s.paste
                    .failure
                    .map(|note| caption(note, 12., 400., files::error_color(s.ui.dark)).px(9.)),
            ),
        );
    }
    s.paste.failure.map(|note| {
        frame(s, 348., Align::End).child(
            row()
                .px(14.)
                .py(8.)
                .gap(8.)
                .center_y()
                .child(glyph("warning", 14., files::error_color(s.ui.dark)))
                .child(
                    caption(note, 12., 400., files::error_color(s.ui.dark))
                        .shrink()
                        .wrap_anywhere(),
                ),
        )
    })
}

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
            s.live.client = true;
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
                |s, _| col().w(s.column_width()).child(super::super::composer(s)),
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
