use super::*;
use omp_protocol::{AsideRecord, ComposerRequest, ConversationView, QueuedPrompt};

#[derive(Debug, Default)]
pub(crate) struct ConversationState {
    pub view: ConversationView,
    pub after_open: VecDeque<ComposerRequest>,
    pub admissions: Vec<String>,
    pub failed: Option<SendPromptCmd>,
    pub promoting: Option<String>,
    /// RPC id to optional confirmed side-answer key. Other commands
    /// cannot grant permission to append a message outside an active turn.
    pub pending: std::collections::HashMap<String, Option<String>>,
}

impl ConversationState {
    pub fn busy(&self) -> bool {
        !self.pending.is_empty()
            || !self.after_open.is_empty()
            || self.promoting.is_some()
            || self.view.aside.iter().any(|r| r.latest().status == "running")
    }

    pub fn patch_aside(&mut self, frame: &serde_json::Value) {
        if let Some(data) = frame.get("record")
            && let Ok(record) = serde_json::from_value::<AsideRecord>(data.clone())
        {
            self.view.aside.retain(|t| t.id != record.id);
            self.view.aside.insert(0, record);
        } else if let (Some(id), Some(delta)) = (frame["recordId"].as_str(), frame["delta"].as_str())
            && let Some(record) = self.view.aside.iter_mut().find(|t| t.id == id)
        {
            let turn = record.follow_ups.last_mut().unwrap_or(&mut record.first);
            if turn.status == "running" {
                turn.answer.push_str(delta)
            }
        }
    }

    pub fn disconnect(&mut self) {
        self.after_open.clear();
        self.promoting = None;
        self.pending.clear();
        for record in &mut self.view.aside {
            let turn = record.follow_ups.last_mut().unwrap_or(&mut record.first);
            if turn.status == "running" {
                turn.status = "interrupted".into()
            }
        }
    }
}

impl SessionOpQueue {
    pub fn prompt_mut(&mut self, id: &str) -> Option<&mut SendPromptCmd> {
        self.queued.iter_mut().find_map(|op| match op {
            SessionOp::SendPrompt(p) if p.request_id == id => Some(p),
            _ => None,
        })
    }

    pub fn withdraw(&mut self, id: &str) -> Option<SendPromptCmd> {
        let index = self.queued.iter().position(|op| matches!(op,SessionOp::SendPrompt(p) if p.request_id==id))?;
        match self.queued.remove(index) {
            Some(SessionOp::SendPrompt(p)) => Some(p),
            _ => None,
        }
    }
}

impl SessionActor {
    pub(crate) fn conversation_view(&self) -> ConversationView {
        let mut view = self.conversation.view.clone();
        view.can_retry = self.conversation.failed.is_some() && self.live_tail.is_none() && !self.needs_reconcile;
        let hide_head = self.ops.has_hydrate_pending() && self.conversation.failed.is_none();
        view.queue = self
            .ops
            .queued
            .iter()
            .filter_map(|op| match op {
                SessionOp::SendPrompt(p) => Some(p),
                _ => None,
            })
            .skip(usize::from(hide_head))
            .map(|p| QueuedPrompt {
                id: p.request_id.clone(),
                text: p.text.clone(),
                images: p.extras.images.iter().map(|img| img.name.clone()).collect(),
                thumbnail: p.extras.images.first().cloned(),
                promoting: self.conversation.promoting.as_deref() == Some(&p.request_id),
            })
            .collect();
        view
    }

    pub(crate) fn accepts_turn(&self, id: Option<&str>) -> bool {
        let active = self.live_tail.as_ref().and_then(|t| t.in_flight_request_id.as_deref());
        match id.filter(|s| !s.is_empty()) {
            Some(id) => active == Some(id),
            None => self.live_tail.is_some(),
        }
    }

    pub(crate) fn complete_prompt(&mut self, failed: bool, retry_upstream: bool) {
        if !matches!(self.ops.in_flight(), Some(SessionOp::SendPrompt(_))) {
            return;
        }
        if let Some(SessionOp::SendPrompt(mut prompt)) = self.ops.complete_in_flight() {
            // Keep a completed long-running request in the recent history.
            self.recent_request_ids.check_and_record(&prompt.request_id);
            if failed {
                prompt.extras.retry = retry_upstream;
                self.conversation.failed = Some(prompt);
            } else {
                self.conversation.failed = None;
            }
        }
    }

    pub(crate) fn ensure_hot(&mut self, cmd: &SendPromptCmd) {
        self.desired = DesiredState::Hot {
            root_id: cmd.root_id.clone(),
            repo_root: cmd.repo_root.clone(),
            cwd: cmd.cwd.clone(),
            title: cmd.title_hint.clone(),
            mode: cmd.mode,
            start_meta: cmd.start_meta.clone(),
        };
        if !self.observed.is_hot() && !self.ops.has_hydrate_pending() {
            self.ops.push_front(SessionOp::Hydrate {
                root_id: cmd.root_id.clone(),
                repo_root: cmd.repo_root.clone(),
                cwd: cmd.cwd.clone(),
                title: cmd.title_hint.clone(),
                mode: cmd.mode,
                start_meta: cmd.start_meta.clone(),
            });
        }
    }
}
