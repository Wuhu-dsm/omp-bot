//! Side questions are scoped by root conversation and topic. A closed tab only
//! detaches its view. It never cancels a request or changes the main draft.
pub(super) mod view;
use super::{OmpAppShell, ShellScreen, panels::Panel, widgets::*};
use omp_protocol::{AsideRecord, ComposerAction as Act, ComposerReply};
use rune::{Key, KeyEvent, Tx};
use rune_edit::TextEdit;
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Aside {
    pub active: Option<String>,
    tabs: HashMap<String, TopicTabs>,
    scroll: HashMap<String, f32>,
    restore: Option<f32>,
    pending: HashMap<String, (String, String, String)>,
    confirm: Option<String>,
    injecting: HashMap<String, (String, String)>,
    notes: HashMap<String, TextEdit>,
    writing: bool,
}

// The drawer can be hidden behind the overview. Retain the selected tab
// independently of visibility and tab order, including an unsent new topic.
#[derive(Default)]
struct TopicTabs {
    ids: Vec<String>,
    selected: usize,
}

fn question_text(text: &str) -> Option<&str> {
    text.strip_prefix(['?', '？'])
        .or_else(|| text.strip_prefix("/btw")?.strip_prefix(char::is_whitespace))
        .map(str::trim_start)
}

impl OmpAppShell {
    pub(super) fn aside_hint(&self) -> Option<(&'static str, &'static str)> {
        if self.input_locked() {
            return None;
        }
        if self.editing_queue() {
            return Some(("保存修改", "正在编辑待发消息 · Enter 保存，Esc 取消"));
        }
        let raw = self.active_composer().text.trim();
        if raw == "/btw" {
            Some(("打开概览", "按 Enter 打开侧问历史"))
        } else if question_text(raw).is_some() {
            Some(("发起侧问", "侧问不会写入主对话"))
        } else if self.is_streaming && self.conversation.aside_steering && !raw.starts_with('/') {
            Some(("发送为旁支侧问", "主回复生成中，此时发送会发起旁支侧问"))
        } else {
            None
        }
    }

    pub(super) fn dismiss_aside(&mut self) {
        self.aside.active = None;
        self.aside.confirm = None;
        self.aside.writing = false;
        self.aside.restore = None;
    }

    pub(super) fn aside_draft_key(&self) -> String {
        format!("aside:{}:{}", self.active_session_id, self.aside.active.as_deref().unwrap_or(""))
    }

    pub(super) fn current_aside(&self) -> Option<&AsideRecord> {
        let id = self.aside.active.as_ref()?;
        self.conversation.aside.iter().find(|v| v.id == *id)
    }

    fn show_topic(&mut self, id: String) {
        self.discard_reader();
        self.scenery.drawer = false;
        self.close_landscape_picker();
        self.close_completion();
        self.panels = Default::default();
        self.open_tab(id);
        let key = self.aside_draft_key();
        self.aside.restore = self.aside.scroll.get(&key).copied();
        self.aside.writing = false;
        self.aside.confirm = None;
        self.draft_for(&key);
    }

    fn open_tab(&mut self, id: String) {
        let tabs = self.aside.tabs.entry(self.active_session_id.clone()).or_default();
        tabs.selected = tabs.ids.iter().position(|tab| *tab == id).unwrap_or_else(|| {
            tabs.ids.push(id.clone());
            tabs.ids.len() - 1
        });
        self.aside.active = Some(id);
    }

    fn select_topic(&mut self, id: String, tx: &mut Tx) {
        self.show_topic(id);
        tx.focus_when_shown("aside-input", false);
    }

    fn close_aside(&mut self, tx: &mut Tx) {
        if let Some(id) = self.aside.active.take()
            && let Some(tabs) = self.aside.tabs.get_mut(&self.active_session_id)
        {
            tabs.ids.retain(|t| t != &id);
            tabs.selected = tabs.selected.min(tabs.ids.len().saturating_sub(1));
        }
        self.dismiss_aside();
        return_input(tx);
    }

    pub(super) fn overview(&mut self, tx: &mut Tx) {
        self.dismiss_aside();
        self.close_completion();
        self.show_panel(Panel::Topics, tx);
        if self.screen == ShellScreen::Conversation && !self.input_locked() {
            self.send_composer(Act::AsideHistory);
        }
    }

    fn aside_busy(&self) -> bool {
        self.aside.pending.values().any(|(sid, _, _)| sid == &self.active_session_id)
            || self.conversation.aside.iter().any(|r| r.latest().status == "running")
    }

    pub(super) fn aside_command(&mut self, raw: &str, tx: &mut Tx) -> bool {
        let trimmed = raw.trim();
        if trimmed == "/btw" {
            if !self.input_locked() {
                self.active_composer_mut().replace_text_recorded("");
                self.overview(tx);
            }
            return true;
        }
        let q = if let Some(q) = question_text(trimmed) {
            q.trim()
        } else if self.conversation.aside_steering
            && self.is_streaming
            && !trimmed.is_empty()
            && !trimmed.starts_with('/')
        {
            trimmed
        } else {
            return false;
        };
        if self.input_locked() {
            return true;
        }
        let sid = self.active_session_id.clone();
        if !q.is_empty() && !self.welcome.auth_status.configured {
            self.welcome.auth_prompt_open = true;
            return true;
        }
        if !q.is_empty() && self.aside_busy() {
            self.last_error = Some("侧问仍在生成，请等待或停止侧问".into());
            return true;
        }
        let Some((expanded, images)) = self.prepare_message(&sid) else {
            return true;
        };
        if !images.is_empty() {
            self.last_error = Some("请在主对话发送图片".into());
            return true;
        }
        let body = if q.is_empty() {
            String::new()
        } else {
            question_text(expanded.trim_start()).unwrap_or(&expanded).to_owned()
        };
        if !q.is_empty() && self.screen == ShellScreen::Welcome {
            self.welcome_sessions.remove(&self.active_root_id);
            self.screen = ShellScreen::Conversation;
            self.ui_state.mark_last_active(&sid, self.now_ms());
        }
        self.select_topic(String::new(), tx);
        self.release_draft(&sid);
        if !body.trim().is_empty() {
            self.ask_topic(body, false, tx)
        }
        true
    }

    fn ask_topic(&mut self, question: String, from_editor: bool, tx: &mut Tx) {
        if self.input_locked() || question.trim().is_empty() {
            return;
        }
        let key = self.aside_draft_key();
        if self.aside_busy() {
            return;
        }
        let topic = self.aside.active.clone().filter(|id| !id.is_empty());
        let id = self.send_composer(Act::AsideAsk { question: question.clone(), topic });
        self.aside.pending.insert(id, (self.active_session_id.clone(), key.clone(), question));
        if from_editor {
            self.release_draft(&key);
        }
        self.aside.scroll.remove(&key);
        tx.scroll_to_bottom_instant("aside-scroll");
        tx.focus_when_shown("aside-input", false);
    }

    fn submit_aside(&mut self, tx: &mut Tx) {
        let key = self.aside_draft_key();
        if self.draft_for(&key).is_composing() {
            return;
        }
        if let Some((body, images)) = self.prepare_message(&key) {
            if images.is_empty() {
                self.ask_topic(body, true, tx)
            } else {
                self.last_error = Some("请在主对话发送图片".into())
            }
        }
    }

    fn cancel_aside(&mut self) {
        self.send_composer(Act::AsideCancel { topic: self.aside.active.clone().filter(|id| !id.is_empty()) });
    }

    fn toggle_note(&mut self, tx: &mut Tx) {
        if self.input_locked() {
            return;
        }
        let Some(topic) = self.current_aside().map(|r| r.id.clone()) else {
            return;
        };
        let key = self.aside_draft_key();
        if self.aside.writing {
            let value = omp_protocol::ProtectedValue(self.aside.notes[&key].text.clone());
            self.send_composer(Act::AsideNote { topic, value });
            tx.focus_when_shown("aside-input", false);
        } else {
            self.aside.notes.entry(key).or_insert_with(|| TextEdit::new("").with_line_home_end(true));
            tx.focus_when_shown("aside-note-input", false);
        }
        self.aside.writing = !self.aside.writing;
    }

    fn injecting(&self, key: &str) -> bool {
        self.aside.injecting.values().any(|(sid, k)| *sid == self.active_session_id && k == key)
    }

    pub(super) fn receive_aside(&mut self, reply: &ComposerReply) -> bool {
        self.aside.injecting.remove(&reply.request_id);
        if let Some(notes) = reply.data["notes"].as_object() {
            for (id, value) in notes {
                if let Some(body) = value.as_str() {
                    let key = format!("aside:{}:{id}", reply.session_id);
                    self.aside.notes.entry(key).or_insert_with(|| TextEdit::new(body).with_line_home_end(true));
                }
            }
        }
        if let Some((sid, key, question)) = self.aside.pending.remove(&reply.request_id) {
            if let Some(id) = reply.data["topic"].as_str() {
                let next = format!("aside:{sid}:{id}");
                if next != key {
                    self.move_draft(&key, &next);
                    if let Some(tabs) = self.aside.tabs.get_mut(&sid)
                        && let Some(fresh) = tabs.ids.iter_mut().find(|t| t.is_empty())
                    {
                        id.clone_into(fresh);
                    }
                    if let Some(pos) = self.aside.scroll.remove(&key) {
                        self.aside.scroll.insert(next, pos);
                    }
                    // Resolving a pending topic assigns its stable ID. This is not
                    // a new navigation and must leave an open attachment edit alone.
                    if self.active_session_id == sid
                        && self.aside.active.is_some()
                        && self.aside_draft_key() == key
                    {
                        self.open_tab(id.into());
                    }
                }
            } else {
                if self.draft_for(&key).text.is_empty() {
                    self.draft_for(&key).insert(&question);
                }
                if sid == self.active_session_id {
                    self.last_error = Some(reply.data["error"].as_str().unwrap_or("侧问启动失败").into());
                }
            }
            return true;
        }
        if reply.session_id == self.active_session_id
            && let Some(id) = reply.data["branch"]["id"].as_str()
        {
            let root = self.active_root_id.clone();
            self.select_sidebar_session(&root, id);
            return true;
        }
        false
    }

    fn inject(&mut self, tx: &mut Tx) {
        let Some(r) = self.current_aside() else {
            return;
        };
        let key = r.key();
        let topic = r.id.clone();
        if self.aside.confirm.as_ref() != Some(&key)
            || r.latest().status != "complete"
            || self.conversation.injected.contains(&key)
            || self.injecting(&key)
        {
            return;
        }
        let req = self.send_composer(Act::AsideInject { topic, key: key.clone() });
        self.aside.injecting.insert(req, (self.active_session_id.clone(), key));
        self.aside.confirm = None;
        self.close_panel(tx)
    }

    pub(super) fn restore_aside(&mut self, tx: &mut Tx) {
        if let Some(y) = self.aside.restore.take() {
            tx.release_stick_bottom("aside-scroll");
            tx.scroll_to_instant("aside-scroll", 0., y);
        }
    }

    pub(super) fn aside_composing(&self) -> bool {
        if self.aside.active.is_none() {
            return false;
        }
        let key = self.aside_draft_key();
        self.drafts.get(&key).is_some_and(TextEdit::is_composing)
            || self.aside.writing && self.aside.notes.get(&key).is_some_and(TextEdit::is_composing)
    }

    pub(super) fn aside_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        if self.panels.kind == Panel::Inject && e.key == Key::Enter {
            self.inject(tx);
            return true;
        }
        if self.panels.kind != Panel::None {
            return false;
        }
        if self.aside.active.is_none() {
            return false;
        }
        if self.aside.writing && tx.focused() == Some("aside-note-input") {
            if self.aside.notes[&self.aside_draft_key()].is_composing() {
                return false;
            }
            if e.key == Key::Enter && (e.mods.ctrl || e.mods.cmd) {
                self.toggle_note(tx);
                return true;
            }
            if e.key == Key::Escape {
                self.aside.writing = false;
                tx.focus_when_shown("aside-input", false);
                return true;
            }
        }
        if tx.focused() == Some("aside-input") {
            let key = self.aside_draft_key();
            if self.draft_for(&key).is_composing() {
                return false;
            }
            if e.key == Key::Enter && !e.mods.shift {
                self.submit_aside(tx);
                return true;
            }
            if e.mods.shift && (e.mods.cmd || e.mods.ctrl) && letter(e, 'v') {
                self.request_raw_paste(key, tx);
                return true;
            }
        }
        if e.key == Key::Escape {
            if tx.focused() == Some("aside-input")
                && self.current_aside().is_some_and(|r| r.latest().status == "running")
            {
                self.cancel_aside()
            } else {
                self.close_aside(tx)
            }
            return true;
        }
        false
    }
}
