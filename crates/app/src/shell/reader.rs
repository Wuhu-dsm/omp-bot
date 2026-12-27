//! Non-modal reading surface. View state belongs to the window and is discarded on
//! a session switch. Only an explicit click can instantiate a browser.
pub(super) mod hints;
pub(crate) mod resources;
pub(super) mod view;

use super::{OmpAppShell, panels::Panel, widgets::*};
use resources::{Roots, allowed_link, external, is_html, read_bytes};
use rune::{Image, Key, KeyEvent, Tx};
use std::{path::PathBuf, sync::mpsc};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum WebTarget {
    Remote(String),
    Local(PathBuf),
}

enum FileBody {
    Text(String),
    Image(Vec<u8>),
}
struct FileResult {
    path: PathBuf,
    body: FileBody,
}
enum Page {
    Loading(mpsc::Receiver<Result<FileResult, String>>),
    Error(String),
    Text(String),
    Image(Image),
    Remote,
}
struct Tab {
    url: String,
    title: String,
    local: Option<PathBuf>,
    page: Page,
    source: bool,
    contents: bool,
    y: f32,
}

impl Tab {
    fn target(&self) -> Option<WebTarget> {
        if self.source {
            return None;
        }
        match &self.page {
            Page::Remote => Some(WebTarget::Remote(self.url.clone())),
            Page::Text(_) => self.local.as_ref().filter(|p| is_html(p)).cloned().map(WebTarget::Local),
            _ => None,
        }
    }
}

#[derive(Default)]
pub(super) struct Reader {
    tabs: Vec<Tab>,
    active: usize,
    enlarged: bool,
    restore: Option<f32>,
    prior: Option<super::history::ReadingPosition>,
    hints: Vec<(String, String)>,
    codes: std::rc::Rc<std::collections::HashMap<String, String>>,
    letters: String,
}

fn load(roots: Roots, url: &str) -> Result<FileResult, String> {
    let path = roots.resolve(url)?;
    let ext = path.extension().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
    let body = if matches!(ext.as_str(), "png" | "gif" | "jpg" | "jpeg" | "webp" | "svg") {
        FileBody::Image(read_bytes(&path, 20 * 1024 * 1024)?)
    } else {
        let data = read_bytes(&path, 8 * 1024 * 1024)?;
        if data.contains(&0) {
            return Err("此文件不是文本，无法直接阅读".into());
        }
        FileBody::Text(String::from_utf8(data).map_err(|_| "无法识别此文件的字符编码")?)
    };
    Ok(FileResult { path, body })
}

impl OmpAppShell {
    pub(super) fn resource_roots(&self) -> Roots {
        let cwd = self
            .session_items
            .iter()
            .find(|s| s.summary.session_id == self.active_session_id)
            .map(|s| &s.summary.cwd)
            .unwrap_or(&self.targets[self.selected_target_idx].cwd);
        Roots { cwd: cwd.into(), local: self.conversation.local_root.as_ref().map(PathBuf::from) }
    }

    pub(super) fn document_base(&self) -> &str {
        self.reader.tabs.get(self.reader.active).map_or("", |tab| tab.url.as_str())
    }

    pub(super) fn reading(&self) -> bool {
        !self.reader.tabs.is_empty()
    }
    pub(super) fn reading_full(&self) -> bool {
        self.reading() && self.reader.enlarged
    }

    pub(super) fn discard_reader(&mut self) {
        self.reader = Reader::default();
        self.webview.close();
    }

    fn close_reader(&mut self, tx: &mut Tx) {
        let prior = self.reader.prior.take();
        self.discard_reader();
        if let Some(position) = prior {
            position.restore(tx)
        }
        return_input(tx);
    }

    fn choose_tab(&mut self, i: usize, tx: &mut Tx) {
        if i >= self.reader.tabs.len() {
            return;
        }
        self.webview.close();
        self.reader.active = i;
        self.reader.restore = Some(self.reader.tabs[i].y);
        tx.settle_keep_scroll();
    }

    fn close_tab(&mut self, i: usize, tx: &mut Tx) {
        if i >= self.reader.tabs.len() {
            return;
        }
        self.reader.tabs.remove(i);
        if self.reader.tabs.is_empty() {
            self.close_reader(tx)
        } else {
            let next = self
                .reader
                .active
                .saturating_sub(usize::from(i < self.reader.active))
                .min(self.reader.tabs.len() - 1);
            self.choose_tab(next, tx)
        }
    }

    fn reload_tab(&mut self, tx: &mut Tx) {
        let roots = self.resource_roots();
        let i = self.reader.active;
        let Some(tab) = self.reader.tabs.get_mut(i) else { return };
        if external(&tab.url).is_some() {
            self.choose_tab(i, tx);
            return;
        }
        let url = tab.url.clone();
        let (send, rx) = mpsc::channel();
        let waker = self.waker.clone();
        tab.page = Page::Loading(rx);
        self.webview.close();
        std::thread::spawn(move || {
            if send.send(load(roots, &url)).is_ok()
                && let Some(w) = waker
            {
                w()
            }
        });
    }

    pub(super) fn open_document(&mut self, raw: &str, tx: &mut Tx) {
        let raw = raw.trim();
        if !allowed_link(raw) {
            self.last_error = Some("此链接不可预览".into());
            return;
        }
        self.dismiss_aside();
        self.scenery.drawer = false;
        self.close_landscape_picker();
        self.close_completion();
        self.panels = Default::default();
        if !self.reading() {
            self.save_position(tx, |s| &mut s.reader.prior);
        }
        let remote = external(raw);
        let url = remote.clone().unwrap_or_else(|| raw.to_string());
        if let Some(i) = self.reader.tabs.iter().position(|t| t.url == url) {
            self.choose_tab(i, tx);
            return;
        }
        let title = if remote.is_some() {
            rune_url::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_owned))
        } else {
            url.split(['?', '#']).next().and_then(|s| s.rsplit(['/', '\\']).next()).map(str::to_owned)
        };
        self.reader.tabs.push(Tab {
            title: title.unwrap_or_else(|| "文档".into()),
            url,
            local: None,
            source: false,
            contents: false,
            page: Page::Remote,
            y: 0.,
        });
        self.choose_tab(self.reader.tabs.len() - 1, tx);
        if remote.is_none() {
            self.reload_tab(tx)
        }
    }

    pub(super) fn poll_reader(&mut self, tx: &mut Tx) -> bool {
        let mut changed = false;
        for tab in &mut self.reader.tabs {
            let Page::Loading(rx) = &tab.page else { continue };
            let Ok(data) = rx.try_recv() else { continue };
            tab.page = match data {
                Ok(FileResult { path, body }) => {
                    if let Some(name) = path.file_name() {
                        tab.title = name.to_string_lossy().into_owned()
                    }
                    tab.local = Some(path);
                    match body {
                        FileBody::Text(source) => Page::Text(source),
                        FileBody::Image(data) => Page::Image(self.assets.load_media(data.into())),
                    }
                }
                Err(e) => Page::Error(e),
            };
            changed = true
        }
        if let Some(y) = self.reader.restore.take() {
            tx.scroll_to_instant("reader-page", 0., y);
        }
        let target = self.reader.tabs.get(self.reader.active).and_then(Tab::target);
        self.webview.sync(target, self.waker.as_ref(), tx) || changed
    }

    pub(super) fn reader_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        if self.panels.kind == Panel::Links {
            return self.hint_key(e, tx);
        }
        if self.panels.kind != Panel::None {
            return false;
        }
        if e.mods.alt && letter(e, 'o') {
            self.show_links(tx);
            return true;
        }
        if !self.reading() {
            return false;
        }
        if e.key == Key::Escape {
            self.close_reader(tx);
            return true;
        }
        if (e.mods.ctrl || e.mods.cmd) && letter(e, 'w') && tx.focused() != Some("composer-input") {
            self.close_tab(self.reader.active, tx);
            return true;
        }
        false
    }
}
