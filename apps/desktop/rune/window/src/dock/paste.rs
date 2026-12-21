mod modal;
mod protocol;
#[cfg(test)]
mod tests;
mod view;
pub(in crate::dock) use modal::popup;
pub(crate) use protocol::{deciding, key, outbound, reconcile, reply, shield_draft};
pub(in crate::dock) use protocol::{last_number, read_clipboard};
use protocol::*;
pub(in crate::dock) use view::{editor, pending_preview, strip};
use view::*;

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
pub(crate) const SECRET_REF: rune::Icon = rune::Icon {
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
