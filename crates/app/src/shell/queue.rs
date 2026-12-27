//! Session-owned delivery. The editor borrows a queued message temporarily.
//! The original draft (including undo, selection and attachments) stays intact.
use super::{OmpAppShell, ShellScreen, panels::Panel, tokens::ShellTokens, widgets::*};
use omp_protocol::{ComposerAction, ComposerRequest, QueueAction, SendPromptCmd, SupervisorCommand, WorkerMode};
use rune::{El, Icon, Image, Key, KeyEvent, ScrollSpec, SurfaceFit, Tx, col, el, icon, row, spacer, text};
use rune_edit::TextEdit;
use rune_kit::glyphs;
use std::collections::{HashMap, HashSet};

static SEND_EARLY: Icon = Icon {
    name: "send-early",
    view: 20.,
    body: r#"<path d="M10 16V4m-6 6 6-6 6 6M4 2h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static EDIT: Icon = Icon {
    name: "edit-message",
    view: 20.,
    body: r#"<path d="M12 5l3 3M3 17l4-1L17 6a2.2 2.2 0 0 0-3-3L4 13z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>"#,
};
static TRASH: Icon = Icon {
    name: "withdraw-message",
    view: 20.,
    body: r#"<path d="M3 5h14M7 5V2h6v3m2 0-.6 12H5.6L5 5m3 3v6m4-6v6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

#[derive(Default)]
pub(super) struct QueueUi {
    folded: HashSet<String>,
    photos: HashMap<String, (Image, bool)>,
    editing: HashMap<String, (String, String)>,
}

impl OmpAppShell {
    pub(super) fn request_id(&self) -> String {
        format!("req-{}-{}-{}", std::process::id(), self.base_epoch_ms, Self::next_sequence())
    }

    pub(super) fn send_composer(&mut self, action: ComposerAction) -> String {
        let id = self.request_id();
        if self.input_locked() {
            return id;
        }
        let sid = &self.active_session_id;
        let s = self.session_items.iter().find(|s| s.summary.session_id == *sid).map(|s| &s.summary);
        let t = &self.targets[self.selected_target_idx];
        let target = Box::new(SendPromptCmd {
            session_id: sid.clone(),
            root_id: self.active_root_id.clone(),
            repo_root: s.map_or(&t.repo_root, |s| &s.repo_root).clone(),
            cwd: s.map_or(&t.cwd, |s| &s.cwd).clone(),
            title_hint: s.map(|s| s.title.clone()).unwrap_or_else(|| "新对话".into()),
            mode: s.map_or(WorkerMode::FullRepo, |s| s.worker_mode),
            request_id: id.clone(),
            text: String::new(),
            model_override: None,
            extras: Default::default(),
            start_meta: s.and_then(|s| s.start_meta.clone()),
        });
        if let Err(e) = self.boundary.send_command(SupervisorCommand::Composer(ComposerRequest { target, action }))
        {
            self.last_error = Some(e);
        }
        id
    }

    fn queue_action(&mut self, action: QueueAction) {
        if self.input_locked() {
            return;
        }
        let cmd = SupervisorCommand::Queue { session_id: self.active_session_id.clone(), action };
        if let Err(e) = self.boundary.send_command(cmd) {
            self.last_error = Some(e)
        }
    }

    pub(super) fn editing_queue(&self) -> bool {
        self.queue.editing.contains_key(&self.active_session_id)
    }

    fn begin_edit_queue(&mut self, id: &str, tx: &mut Tx) {
        if self.input_locked() {
            return;
        }
        let Some(item) = self.conversation.queue.iter().find(|v| v.id == id && !v.promoting) else { return };
        let mut edit = TextEdit::new(&item.text).with_line_home_end(true);
        edit.set_caret(item.text.len());
        self.end_edit_queue(false);
        self.close_completion();
        let sid = self.active_session_id.clone();
        let backup = format!("draft-before-edit:{}", self.request_id());
        self.move_draft(&sid, &backup);
        self.drafts.insert(sid.clone(), edit);
        self.queue.editing.insert(sid, (id.to_owned(), backup));
        return_input(tx);
    }

    fn end_edit_queue(&mut self, save: bool) {
        let sid = self.active_session_id.clone();
        let Some((id, prior)) = self.queue.editing.get(&sid).cloned() else { return };
        if save {
            let Some((text, append_images)) = self.prepare_message(&sid) else { return };
            let existing = self.conversation.queue.iter().find(|p| p.id == id).map_or(0, |p| p.images.len());
            if existing + append_images.len() > 32 {
                self.last_error = Some("每条消息最多 32 张图片".into());
                return;
            }
            if !text.trim().is_empty() || existing + append_images.len() > 0 {
                let action = QueueAction::Edit { id, text, append_images };
                if let Err(e) =
                    self.boundary.send_command(SupervisorCommand::Queue { session_id: sid.clone(), action })
                {
                    self.last_error = Some(e);
                    return;
                }
            }
        }
        self.queue.editing.remove(&sid);
        self.release_draft(&sid);
        self.move_draft(&prior, &sid);
    }

    pub(super) fn synchronize_queue(&mut self) {
        if self
            .queue
            .editing
            .get(&self.active_session_id)
            .is_some_and(|(id, _)| !self.conversation.queue.iter().any(|item| item.id == *id))
        {
            self.end_edit_queue(false);
            self.last_error = Some("待发消息已移出队列，原草稿已恢复".into());
        }
    }

    // The queue owns the full attachment. Resolve small view handles only for
    // the current session, after the switch and outside the snapshot read.
    pub(super) fn poll_queue_images(&mut self) -> bool {
        let items = &self.conversation.queue;
        let images = &mut self.queue.photos;
        if self.queue.folded.contains(&self.active_session_id) || items.is_empty() {
            images.clear();
            return false;
        }
        images.retain(|id, _| items.iter().any(|p| p.id == *id));
        let mut changed = false;
        for item in items {
            let Some(photo) = &item.thumbnail else { continue };
            let (img, ready) = images
                .entry(item.id.clone())
                .or_insert_with(|| (self.assets.media_cache().load_scaled(photo.bytes.clone(), 27., 2.), false));
            if !*ready && (img.is_ready() || img.error().is_some()) {
                *ready = true;
                changed = true;
            }
        }
        changed
    }

    pub(super) fn retry_turn(&mut self) {
        if !self.conversation.can_retry || self.input_locked() || self.is_streaming {
            return;
        }
        self.conversation.can_retry = false;
        let request_id = self.request_id();
        self.queue_action(QueueAction::Retry { request_id });
    }

    pub(super) fn delivery_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        if e.key == Key::Function(5) || e.mods.alt && letter(e, 'r') {
            self.retry_turn();
            return true;
        }
        if self.editing_queue() && e.key == Key::Escape {
            self.end_edit_queue(false);
            return_input(tx);
            return true;
        }
        if tx.focused() == Some("composer-input")
            && (e.mods.ctrl || e.mods.cmd)
            && (e.key == Key::Enter || letter(e, 'q'))
        {
            self.submit_ui(tx);
            return true;
        }
        if self.is_streaming
            && e.mods.alt
            && e.key == Key::Up
            && let Some(item) = self.conversation.queue.last()
        {
            let id = item.id.clone();
            self.begin_edit_queue(&id, tx);
            return true;
        }
        false
    }

    pub(super) fn submit_ui(&mut self, tx: &mut Tx) {
        if self.input_locked() || self.active_composer().is_composing() {
            return;
        }
        if self.editing_queue() {
            self.end_edit_queue(true);
            return_input(tx);
            return;
        }
        let raw = self.active_composer().text.trim().to_string();
        let input = raw.as_str();
        if self.unavailable(input) {
            self.last_error = Some("此命令在当前界面不可用".into());
            return;
        }
        self.close_completion();
        if self.prediction_command(input) {
            return;
        }
        if self.aside_command(input, tx) {
            return;
        }
        if input == "/model" {
            self.active_composer_mut().replace_text_recorded("");
            self.open_models(tx);
            return;
        }
        if matches!(
            input,
            "/usage"
                | "/stats"
                | "/context"
                | "/help"
                | "/shortcuts"
                | "/history"
                | "/resume"
                | "/sessions"
                | "/search"
        ) {
            let panel = match input {
                "/context" => Panel::Context,
                "/help" | "/shortcuts" => Panel::Shortcuts,
                "/history" => Panel::History,
                "/sessions" | "/resume" => Panel::Sessions,
                "/search" => Panel::Reading,
                _ => Panel::Usage,
            };
            self.active_composer_mut().replace_text_recorded("");
            if panel == Panel::Reading {
                self.open_search(tx)
            } else {
                self.show_panel(panel, tx)
            }
            return;
        }
        if matches!(input, "/retry" | "/abort" | "/stop" | "/new") {
            let cmd = input.to_string();
            self.active_composer_mut().replace_text_recorded("");
            match cmd.as_str() {
                "/retry" => self.retry_turn(),
                "/new" => self.start_new_session(),
                _ => self.abort_active_turn(),
            }
            return;
        }
        let welcome = self.screen == ShellScreen::Welcome;
        self.submit_active_prompt();
        if welcome && self.screen == ShellScreen::Conversation {
            tx.settle()
        }
        if self.is_streaming && !self.transcript_far_from_bottom {
            tx.scroll_to_bottom(self.transcript_scroll_key())
        }
        return_input(tx)
    }

    pub(super) fn queue_view(&self, t: &ShellTokens) -> Option<El> {
        let q = &self.conversation.queue;
        if q.is_empty() {
            return None;
        }
        let folded = self.queue.folded.contains(&self.active_session_id);
        let mut card = col()
            .key("queue-card")
            .w_full()
            .max_w(800.)
            .px(9.)
            .py(6.)
            .gap(3.)
            .radius(17.)
            .fill(t.popover)
            .border(1., t.glass_border)
            .box_shadow(t.subtle_shadow())
            .child(
                button(t, "queue-toggle", "待发消息")
                    .w_full()
                    .h(30.)
                    .px(7.)
                    .expanded(!folded)
                    .child(text("待发消息").font(t.label_style()).color(t.ink))
                    .child(
                        text(q.len().to_string())
                            .px(7.)
                            .radius(12.)
                            .fill(t.picked)
                            .font(t.small_style())
                            .color(t.accent),
                    )
                    .child(text("当前轮次结束后发送").font(t.small_style()).color(t.muted).shrink().truncate())
                    .child(spacer())
                    .child(
                        icon(if folded { &glyphs::CHEVRON_DOWN } else { &glyphs::CHEVRON_UP }, 15.)
                            .color(t.secondary),
                    )
                    .on_press(|s: &mut Self| {
                        let sid = s.active_session_id.clone();
                        if !s.queue.folded.remove(&sid) {
                            s.queue.folded.insert(sid);
                        }
                    }),
            );
        if !folded {
            let mut list = col()
                .w_full()
                .max_h((self.viewport_height.get() * 0.22).clamp(42., 158.))
                .gap(2.)
                .scroll(ScrollSpec::default());
            for (i, item) in q.iter().enumerate() {
                let (a, b, c) = (item.id.clone(), item.id.clone(), item.id.clone());
                let thumbnail = self
                    .queue
                    .photos
                    .get(&item.id)
                    .filter(|(img, ready)| *ready && img.is_ready() && img.error().is_none())
                    .map(|(img, _)| {
                        el().key(format!("queue-photo-{i}"))
                            .size(27., 27.)
                            .shrink_by(0.)
                            .radius(6.)
                            .role("img")
                            .label(format!("待发图片，共 {} 张", item.images.len()))
                            .pixels_fit(img.pixels(), SurfaceFit::Fill)
                    });
                let count = (!item.images.is_empty()).then(|| {
                    text(format!("{} 张图片", item.images.len()))
                        .key(format!("queue-count-{i}"))
                        .font(t.small_style())
                        .color(t.muted)
                        .shrink_by(0.)
                });
                let controls = row()
                    .items_center()
                    .gap(1.)
                    .disabled(item.promoting || self.input_locked())
                    .child(
                        tool(t, format!("queue-steer-{i}"), &format!("提前发送第 {} 条", i + 1), &SEND_EARLY)
                            .on_press(move |s: &mut Self| s.queue_action(QueueAction::Steer { id: a.clone() })),
                    )
                    .child(
                        tool(t, format!("queue-edit-{i}"), &format!("编辑第 {} 条", i + 1), &EDIT)
                            .on_press(move |s: &mut Self, tx: &mut Tx| s.begin_edit_queue(&b, tx)),
                    )
                    .child(
                        tool(t, format!("queue-withdraw-{i}"), &format!("撤回第 {} 条", i + 1), &TRASH)
                            .on_press(move |s: &mut Self| s.queue_action(QueueAction::Withdraw { id: c.clone() })),
                    );
                let editing =
                    self.queue.editing.get(&self.active_session_id).is_some_and(|(id, _)| id == &item.id);
                list = list.child(
                    row()
                        .key(format!("queued-{}", item.id))
                        .w_full()
                        .h(36.)
                        .items_center()
                        .px(8.)
                        .radius(9.)
                        .fill(if editing { t.picked } else { rune::Color::TRANSPARENT })
                        .hover_fill(t.hover)
                        .gap(8.)
                        .children(thumbnail)
                        .child(
                            text(item.text.clone())
                                .font(t.label_style())
                                .color(t.ink)
                                .min_w(0.)
                                .grow(1.)
                                .truncate(),
                        )
                        .children(count)
                        .child(controls),
                );
            }
            card = card.child(list);
        }
        Some(card)
    }
}

#[test]
fn m2_rebuilt_shells_do_not_reuse_request_ids_in_one_millisecond() {
    let dir = std::env::temp_dir().join(format!("omp-m2-id-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let ids = {
        let supervisor = omp_supervisor::SupervisorEngine::open(&dir.join("mtp.db"), 1).unwrap();
        let first = OmpAppShell::new(Box::new(supervisor.handle()));
        let mut next = OmpAppShell::new(Box::new(supervisor.handle()));
        next.base_epoch_ms = first.base_epoch_ms;
        (first.request_id(), next.request_id())
    };
    std::fs::remove_dir_all(&dir).unwrap();
    assert_ne!(ids.0, ids.1);
}
