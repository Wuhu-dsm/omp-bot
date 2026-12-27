//! One atomic Rune pill per attachment. The draft owns order and selection. Payloads
//! stay outside the editor, so undo, cancellation and switching do not copy images.
mod tray;
mod upload;
mod view;
mod viewer;

use super::{OmpAppShell, panels::Panel, widgets::*};
use omp_protocol::{ComposerAction as Act, ComposerReply, PromptImage, ProtectedValue};
use rune::{ClipboardContent, FileDialogOptions, Key, KeyEvent, Tx, image::Image};
use rune_edit::TextEdit;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, mpsc},
};

const MAX_IMAGE: usize = 20 * 1024 * 1024;

#[derive(PartialEq, Debug)]
enum Paste {
    Plain,
    Capsule,
    File,
    Secret,
}

fn classify(text: &str) -> Paste {
    let value = text.trim();
    let known = [
        "sk-",
        "sk_",
        "ghp_",
        "gho_",
        "github_pat_",
        "xoxb-",
        "xoxp-",
        "AKIA",
        "AIza",
        "glpat-",
        "npm_",
        "-----BEGIN ",
    ];
    let sensitive = known.iter().any(|p| value.len() >= 16 && value.contains(p))
        || value.lines().any(|line| {
            let Some((name, v)) = line.split_once(['=', ':']) else { return false };
            let n = name.trim().to_ascii_lowercase().replace('-', "_");
            v.trim().len() >= 5
                && ["password", "passwd", "secret", "apikey", "api_key", "token", "密码", "密钥"]
                    .iter()
                    .any(|p| n.ends_with(p))
        })
        || value.starts_with("Bearer ") && value.len() > 15
        || (value.len() >= 32
            && value.len() <= 256
            && value.is_ascii()
            && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.+=".contains(&b))
            && value.bytes().any(|b| b.is_ascii_digit())
            && value.bytes().any(|b| b.is_ascii_uppercase())
            && value.bytes().any(|b| b.is_ascii_lowercase()));
    if sensitive {
        return Paste::Secret;
    }
    let n = text.lines().count();
    if n >= 1000 {
        Paste::File
    } else if n >= 100 || text.chars().take(1001).count() > 1000 {
        Paste::Capsule
    } else {
        Paste::Plain
    }
}

enum Asset {
    Text(String),
    Reference(String),
    Photo(PromptImage, Image),
    Pending,
    Failed(Failure),
}

struct Failure {
    reason: &'static str,
    advice: String,
}

impl Failure {
    fn new(reason: &'static str, advice: impl Into<String>) -> Self {
        Self { reason, advice: advice.into() }
    }

    fn large(size: u64) -> Self {
        Self::new("超过 20 MiB", format!("{:.1} MiB · 请压缩后重试。", size as f64 / 1_048_576.))
    }
}

struct Entry {
    serial: usize,
    owner: String,
    name: String,
    data: Asset,
}
struct Secret {
    key: String,
    value: ProtectedValue,
}
struct ReadBatch {
    owner: String,
    ids: Vec<String>,
    rx: mpsc::Receiver<Vec<Result<Content, Failure>>>,
}
enum Content {
    Photo(String, Arc<[u8]>),
    File(String),
}
struct Transfer {
    owner: String,
    id: String,
    text: Option<String>,
}

#[derive(Default)]
pub(super) struct Attachments {
    entries: HashMap<String, Entry>,
    transfers: HashMap<String, Transfer>,
    waiting: Vec<ReadBatch>,
    decoding: HashSet<String>,
    secret: Option<Secret>,
    pending_paste: Option<(String, String)>,
    pub hovering: bool,
    selected: String,
    pub preview: Vec<(String, Image)>,
    page: usize,
    zoom: usize,
    zoom_menu: Option<usize>,
    pub return_to: Option<String>,
    pub(super) hot: Option<String>,
}

impl OmpAppShell {
    // An in-flight topic gets its permanent ID asynchronously. The same move
    // must apply to pills, protected transfers and file reads, including undo.
    pub(super) fn move_draft(&mut self, from: &str, to: &str) {
        if from == to {
            return;
        }
        self.cancel_paste(from);
        self.cancel_paste(to);
        let Some(draft) = self.drafts.remove(from) else { return };
        self.drafts.insert(to.to_owned(), draft);
        self.reassign_attachments(from, to);
    }

    // A successful mpsc send only acknowledges transport. Preserve the exact
    // local editor (including its pills) until the actor checks the lease.
    pub(super) fn finish_submission(&mut self, sid: &str, request: &str, blocked: bool) -> bool {
        let key = format!("submission:{sid}:{request}");
        if !self.drafts.contains_key(&key) {
            return false; // another window's receipt
        }
        if !blocked {
            self.release_draft(&key);
            self.drafts.remove(&key);
        } else if self.drafts.get(sid).is_none_or(|d| d.text.is_empty()) {
            self.move_draft(&key, sid);
        } else if let Some(older) = self.drafts.remove(&key) {
            let current = self.draft_for(sid);
            current.set_caret(0);
            let mut end = 0;
            for (range, id) in older.pills() {
                current.insert(&older.text[end..range.start]);
                current.insert_pill(id.to_owned(), &older.text[range.clone()]);
                end = range.end;
            }
            current.insert(&older.text[end..]);
            current.insert("\n");
            self.reassign_attachments(&key, sid);
        }
        true
    }

    fn reassign_attachments(&mut self, from: &str, to: &str) {
        let a = &mut self.attachments;
        for owner in a
            .entries
            .values_mut()
            .map(|e| &mut e.owner)
            .chain(a.transfers.values_mut().map(|e| &mut e.owner))
            .chain(a.waiting.iter_mut().map(|e| &mut e.owner))
        {
            if owner == from {
                to.clone_into(owner)
            }
        }
        if let Some(pending) = &mut a.secret
            && pending.key == from
        {
            to.clone_into(&mut pending.key)
        }
    }

    pub(super) fn draft_for(&mut self, key: &str) -> &mut TextEdit {
        self.drafts.entry(key.into()).or_insert_with(|| TextEdit::new("").with_line_home_end(true))
    }

    fn attach(&mut self, owner: &str, name: String, data: Asset) -> String {
        let id = self.request_id();
        // Entries survive removal until this draft is released, because undo can restore them.
        let serial = self
            .attachments
            .entries
            .values()
            .filter(|e| e.owner == owner)
            .map(|e| e.serial)
            .max()
            .unwrap_or_default()
            + 1;
        self.draft_for(owner).insert_pill(id.clone(), &format!("#{serial}"));
        self.attachments.entries.insert(id.clone(), Entry { owner: owner.into(), serial, name, data });
        self.close_completion();
        id
    }

    fn replace_attachment(&mut self, id: &str, by: &str) {
        let Some(entry) = self.attachments.entries.get(id) else { return };
        let owner = entry.owner.clone();
        let edit = self.draft_for(&owner);
        let at = edit.pills().find_map(|(r, k)| (k == id).then_some(r));
        if let Some(r) = at {
            edit.set_selection(r.start, r.end);
            edit.insert(by)
        }
    }

    pub(super) fn drop_secret(&mut self) {
        self.attachments.secret = None;
    }

    fn protect(&mut self, plain: bool, tx: &mut Tx) {
        let Some(secret) = self.attachments.secret.take() else { return };
        let name = self.panels.filter.text.trim().to_owned();
        self.close_panel(tx);
        if plain {
            self.draft_for(&secret.key).insert(&secret.value.0);
            return;
        }
        let id = self.attach(&secret.key, "正在保护密钥".into(), Asset::Pending);
        let request = self.send_composer(Act::Secret { name, value: secret.value });
        self.attachments.transfers.insert(request, Transfer { owner: secret.key, id, text: None });
    }

    fn cancel_paste(&mut self, owner: &str) {
        self.attachments.pending_paste.take_if(|(key, _)| key == owner);
    }

    pub(super) fn cancel_pending_input(&mut self) {
        self.attachments.pending_paste = None;
        self.drop_secret();
    }

    // Clipboard replies are asynchronous. A shared widget key alone cannot distinguish
    // two sessions, or an edited queue item from the original draft behind it.
    pub(super) fn request_raw_paste(&mut self, owner: String, tx: &mut Tx) {
        use super::completion::Stamp;
        if self.input_locked() {
            return;
        }
        let stamp = Stamp::at(self.draft_for(&owner));
        let request = self.request_id();
        self.attachments.pending_paste = Some((owner.clone(), request.clone()));
        tx.read_clipboard(move |s: &mut Self, content, tx| {
            let Some(_) = s.attachments.pending_paste.take_if(|(_, id)| *id == request) else { return };
            let current = match tx.focused() {
                Some("composer-input") => s.active_session_id == owner,
                Some("aside-input") => s.aside.active.is_some() && s.aside_draft_key() == owner,
                _ => false,
            };
            if current
                && !s.input_locked()
                && s.panels.kind == Panel::None
                && let Some(draft) = s.drafts.get_mut(&owner)
                && !draft.is_composing()
                && Stamp::at(draft) == stamp
            {
                draft.insert(content.text());
                s.close_completion();
            }
        });
    }

    pub(super) fn paste_input(&mut self, owner: String, content: &ClipboardContent, tx: &mut Tx) -> bool {
        if self.input_locked() {
            return true;
        }
        let text = content.text();
        if let Some(img) = content.image() {
            self.paste_photo(&owner, img.png(), tx);
            return true;
        }
        if !content.files().is_empty() {
            self.import_files(owner, content.files(), tx);
            return true;
        }
        match classify(text) {
            Paste::Plain => return false,
            Paste::Capsule => {
                self.attach(&owner, "粘贴文本".into(), Asset::Text(text.into()));
            }
            Paste::Secret => {
                self.close_completion();
                let aside = owner != self.active_session_id;
                self.attachments.secret = Some(Secret { key: owner, value: ProtectedValue(text.into()) });
                self.show_panel(Panel::Secret, tx);
                self.panels.return_to_aside = aside;
                tx.focus_when_shown("secret-name", false);
            }
            Paste::File => {
                let id = self.attach(&owner, "正在保存文本…".into(), Asset::Pending);
                let request = self.send_composer(Act::Paste { text: text.into() });
                self.attachments.transfers.insert(request, Transfer { owner, id, text: Some(text.into()) });
            }
        }
        true
    }

    pub(super) fn attach_reply(&mut self, reply: &ComposerReply) -> bool {
        let Some(wait) = self.attachments.transfers.remove(&reply.request_id) else { return false };
        if let Some(reference) = reply.data["reference"].as_str() {
            if let Some(item) = self.attachments.entries.get_mut(&wait.id) {
                item.name = reference.into();
                item.data = Asset::Reference(reference.into());
            }
            let d = self.draft_for(&wait.owner);
            let pos = d.pills().find_map(|(r, id)| (id == wait.id).then_some(r));
            if let Some(r) = pos {
                d.replace_with_pill(r, wait.id, reference);
            }
        } else {
            if let Some(text) = wait.text {
                if let Some(item) = self.attachments.entries.get_mut(&wait.id) {
                    item.name = "粘贴文本".into();
                    item.data = Asset::Text(text);
                }
                self.last_error = Some("本地保存失败，已保留粘贴文本".into());
            } else if let Some(item) = self.attachments.entries.get_mut(&wait.id) {
                item.name = "密钥".into();
                item.data = Asset::Failed(Failure::new("密钥保护失败", "请移除失败项并重新粘贴。"));
            }
        }
        true
    }

    pub(super) fn attachments_busy(&self, key: &str) -> bool {
        let a = &self.attachments;
        self.drafts.get(key).is_some_and(|d| {
            d.pills().any(|(_, id)| {
                a.decoding.contains(id) || a.entries.get(id).is_some_and(|e| matches!(e.data, Asset::Pending))
            })
        })
    }

    pub(super) fn prepare_message(&mut self, key: &str) -> Option<(String, Vec<PromptImage>)> {
        if self.attachments_busy(key) {
            return None;
        }
        let d = self.drafts.get(key)?;
        let mut full = d.text.clone();
        let mut images = Vec::new();
        let mut replacements = Vec::new();
        for (r, id) in d.pills() {
            let Some(entry) = self.attachments.entries.get(id) else {
                // Undo can restore the placeholder of a failed asynchronous read.
                // Its label is not user-authored message text.
                replacements.push((r, String::new()));
                continue;
            };
            let value = match &entry.data {
                Asset::Pending => {
                    self.last_error = Some("附件仍在处理中".into());
                    return None;
                }
                Asset::Failed(_) => String::new(),
                Asset::Text(s) | Asset::Reference(s) => s.clone(),
                Asset::Photo(image, handle) => {
                    if !self.accepts_image() {
                        self.panels.kind = Panel::Vision;
                        return None;
                    }
                    if !handle.is_ready() || handle.error().is_some() {
                        self.last_error = Some("图片仍在解码".into());
                        return None;
                    }
                    images.push(image.clone());
                    String::new()
                }
            };
            replacements.push((r, value));
        }
        for (r, value) in replacements.into_iter().rev() {
            full.replace_range(r, &value)
        }
        if images.len() > 32 {
            self.last_error = Some("每条消息最多 32 张图片".into());
            return None;
        }
        if full.trim().is_empty() && images.is_empty() && d.pills().next().is_some() {
            return None;
        }
        Some((full, images))
    }

    pub(super) fn release_draft(&mut self, key: &str) {
        self.cancel_paste(key);
        self.attachments.entries.retain(|_, v| v.owner != key);
        self.attachments.transfers.retain(|_, v| v.owner != key);
        self.attachments.waiting.retain(|batch| batch.owner != key);
        self.attachments.decoding.retain(|id| self.attachments.entries.contains_key(id));
        self.drafts.insert(key.into(), TextEdit::new("").with_line_home_end(true));
    }

    pub(super) fn attachment_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        if self.panels.filter.is_composing() {
            return false;
        }
        match self.panels.kind {
            Panel::Secret if matches!(e.key, Key::Escape | Key::Enter) => {
                self.protect(e.key == Key::Escape, tx);
                true
            }
            Panel::Image => self.viewer_key(e, tx),
            Panel::None
                if tx.focused() == Some("composer-input")
                    && e.mods.shift
                    && (e.mods.cmd || e.mods.ctrl)
                    && letter(e, 'v') =>
            {
                self.request_raw_paste(self.active_session_id.clone(), tx);
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn m2_paste_boundaries() {
        for (n, target) in [(99, Paste::Plain), (100, Paste::Capsule), (999, Paste::Capsule), (1000, Paste::File)]
        {
            assert_eq!(classify(&"字\n".repeat(n)), target);
            assert_eq!(classify("字\r\n".repeat(n).trim_end()), target);
        }
        assert_eq!(classify(&"🙂".repeat(1000)), Paste::Plain);
        assert_eq!(classify(&"🙂".repeat(1001)), Paste::Capsule);
        assert_eq!(classify("sk-test-value-0000000000000"), Paste::Secret);
        assert_eq!(classify("password=example"), Paste::Secret);
    }
}
