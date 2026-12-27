use super::*;
use crate::worker_client::WorkerClient;
use omp_protocol::{ComposerAction, ComposerReply, ComposerRequest, QueueAction};

// Bound the complete encoded field as well as the decoded bytes. Three-byte
// boundaries mean no padding can occur in the middle of an attachment.
const PIECE: usize = (omp_protocol::MAX_BLOB_CHUNK_BYTES - 4096) / 4 * 3;

fn encode(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            out.push(if i <= c.len() { T[((n >> shift) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

// The model and upstream JSONL only need the image bytes. Retain the local
// basename on the matching committed block, never in the request or its text.
// An active turn can also commit steering, tool output and injected messages.
pub(super) fn label_prompt_images(
    owner: &SessionActor,
    request: Option<&str>,
    entry: &mut omp_protocol::CommittedEntry,
    bodies: &HashMap<String, String>,
) {
    let Some(SessionOp::SendPrompt(prompt)) = owner.ops.in_flight() else { return };
    let images = &prompt.extras.images;
    if images.is_empty()
        || entry.role != "user"
        || request != Some(prompt.request_id.as_str())
        || entry.session_id != prompt.session_id
        || prompt.extras.retry
    {
        return;
    }
    let blocks = entry.blocks.iter_mut().filter(|b| b.segment_id.starts_with("image-")).collect::<Vec<_>>();
    if blocks.len() != images.len() {
        return;
    }
    for (block, image) in blocks.into_iter().zip(images) {
        let Some(body) = bodies.get(&block.block_id) else { continue };
        let Some(name) = image.name.rsplit(['/', '\\']).next().map(str::trim) else { continue };
        if name.is_empty() || name == "." || name == ".." || name.chars().any(char::is_control) {
            continue;
        }
        // Match the wire representation in bounded pieces, including the last
        // base64 padding. Never attribute a new image by its position alone.
        let prefix = format!("data:{};base64,", image.mime);
        let Some(data) = body.strip_prefix(&prefix) else { continue };
        if !image.bytes.is_empty()
            && data.len() == image.bytes.len().div_ceil(3) * 4
            && image.bytes.chunks(PIECE).zip(data.as_bytes().chunks(PIECE / 3 * 4))
                .all(|(raw, chunk)| encode(raw).as_bytes() == chunk)
        {
            block.title = name.to_owned();
        }
    }
}

fn send_chunks(c: &WorkerClient, sid: &str, id: &str, index: usize, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
        return Err("单个附件须在 0 至 20 MiB 内".into());
    }
    for (part, chunk) in bytes.chunks(PIECE).enumerate() {
        c.send_async_rpc(
            "attachment_chunk",
            sid,
            json!({
                "sessionId":sid,"requestId":id,"index":index,"part":part,
                "total":bytes.len().div_ceil(PIECE),"data":encode(chunk)
            }),
        )?;
    }
    Ok(())
}

pub(super) fn send_prompt(c: &WorkerClient, cmd: &SendPromptCmd, steer: bool) -> Result<(), String> {
    let sid = &cmd.session_id;
    let mut images = Vec::new();
    if !cmd.extras.retry {
        for (i, image) in cmd.extras.images.iter().enumerate() {
            send_chunks(c, sid, &cmd.request_id, i, &image.bytes)?;
            images.push(&image.mime);
        }
    }
    let params = json!({"sessionId":sid,"requestId":cmd.request_id,"clientTurnId":cmd.request_id,
        "text":cmd.text,"modelOverride":cmd.model_override,"images":images,
        "thinking":cmd.extras.thinking,"retry":cmd.extras.retry});
    c.send_async_rpc(if steer { "steer" } else { "send_prompt" }, sid, params).map(|_| ())
}

impl SupervisorActor {
    pub(super) fn on_queue(&mut self, sid: &str, action: QueueAction, now: u64) {
        let Some(s) = self.sessions.get_mut(sid) else { return };
        if s.external_read_only || s.needs_reconcile {
            return;
        }
        match action {
            QueueAction::Edit { id, text, append_images } => {
                if s.conversation.promoting.as_ref() != Some(&id)
                    && let Some(p) = s.ops.prompt_mut(&id)
                    && (!text.trim().is_empty() || !p.extras.images.is_empty() || !append_images.is_empty())
                    && p.extras.images.len() + append_images.len() <= 32
                {
                    p.text = text;
                    p.extras.images.extend(append_images);
                }
            }
            QueueAction::Withdraw { id } => {
                if s.conversation.promoting.as_ref() != Some(&id) {
                    s.ops.withdraw(&id);
                }
            }
            QueueAction::Steer { id } => {
                if s.conversation.promoting.is_some() {
                    return;
                }
                let Some(p) = s.ops.prompt_mut(&id).cloned() else { return };
                if s.live_tail.is_some()
                    && let Some(c) =
                        s.observed.worker_binding().and_then(|(w, _)| self.workers.get_connected(w).ok())
                {
                    match send_prompt(c, &p, true) {
                        Ok(()) => s.conversation.promoting = Some(id),
                        Err(e) => s.last_error = Some(e),
                    }
                } else {
                    s.ops.withdraw(&id);
                    s.ops.push_front(SessionOp::SendPrompt(p));
                    s.conversation.failed = None;
                }
            }
            QueueAction::Retry { request_id } => {
                if s.live_tail.is_some() || request_id.trim().is_empty() || s.ops.contains_prompt(&request_id)
                    || !s.recent_request_ids.check_and_record(&request_id) {
                    return;
                }
                let Some(mut p) = s.conversation.failed.take() else { return };
                p.request_id = request_id;
                s.ops.push_front(SessionOp::SendPrompt(p.clone()));
                s.ensure_hot(&p);
            }
        }
        self.publish_session(sid, false);
        self.pump_session(sid, now);
    }

    pub(super) fn finish_steer(&mut self, sid: &str, res: Result<Value, String>, now: u64) {
        let Some(s) = self.sessions.get_mut(sid) else { return };
        let Some(id) = s.conversation.promoting.take() else { return };
        match res {
            Ok(v) if v["accepted"] == true => {
                s.ops.withdraw(&id);
            }
            Ok(_) => {
                if let Some(p) = s.ops.withdraw(&id) {
                    s.ops.push_front(SessionOp::SendPrompt(p))
                }
            }
            Err(e) => s.last_error = Some(e),
        }
        self.publish_session(sid, false);
        self.pump_session(sid, now);
    }

    fn reply(&self, sid: &str, id: &str, data: Value) {
        self.hub.notify(SupervisorNotification::Composer(ComposerReply {
            session_id: sid.into(),
            request_id: id.into(),
            data,
        }));
    }

    pub(super) fn on_composer(&mut self, req: ComposerRequest, now: u64) {
        let cmd = &req.target;
        let sid = cmd.session_id.clone();
        let id = &cmd.request_id;
        if !req.action.probe_safe() {
            self.ensure_session_actor(cmd, now);
            let Some(s) = self.sessions.get_mut(&sid) else { return };
            if s.external_read_only || s.needs_reconcile {
                self.reply(&sid, id, json!({"error":"会话当前只读或等待核对"}));
                return;
            }
            // A busy upstream session buffers next-turn custom messages without
            // committing them. Send injection after completion, before the next prompt.
            if matches!(req.action, ComposerAction::AsideInject { .. }) && s.live_tail.is_some() {
                s.conversation.after_open.push_back(req);
                return;
            }
            if !s.observed.is_hot() {
                s.ensure_hot(cmd);
                s.conversation.after_open.push_back(req);
                self.pump_session(&sid, now);
                return;
            }
        }
        let mut params = json!({"sessionId":sid,"requestId":id,"cwd":cmd.cwd});
        if req.action.probe_safe() && !self.sessions.get(&sid).is_some_and(|s| s.observed.is_hot()) {
            params["action"] = json!(req.action);
            self.send_auth_rpc(&sid, "composer_probe", "composer_probe", params, true, now);
            return;
        }
        let Some(s) = self.sessions.get_mut(&sid) else { return };
        let result = (|| {
            let c = self.workers.get_connected(s.observed.worker_binding().ok_or("会话未连接")?.0)?;
            if let ComposerAction::Paste { text } = &req.action {
                send_chunks(c, &sid, id, 0, text.as_bytes())?;
                params["action"] = json!({"kind":"paste"});
            } else {
                params["action"] = json!(req.action);
            }
            c.send_async_rpc("composer", &sid, params)
        })();
        match result {
            Ok(_) => {
                let allow = match &req.action {
                    ComposerAction::AsideInject { key, .. } => Some(key.clone()),
                    _ => None,
                };
                s.conversation.pending.insert(id.clone(), allow);
                s.last_activity_ms = now;
            }
            Err(e) => self.reply(&sid, id, json!({"error":e})),
        }
    }

    pub(super) fn flush_composer(&mut self, sid: &str, err: Option<&str>, now: u64) {
        let Some(s) = self.sessions.get_mut(sid) else { return };
        let pending = std::mem::take(&mut s.conversation.after_open);
        for req in pending {
            if let Some(e) = err {
                self.reply(sid, &req.target.request_id, json!({"error":e}))
            } else {
                self.on_composer(req, now)
            }
        }
    }

    pub(super) fn composer_done(&mut self, sid: &str, request_id: &str, probe: bool, res: Result<Value, String>) {
        let v = res.unwrap_or_else(|e| json!({"error":e}));
        if !probe {
            let Some(s) = self.sessions.get_mut(sid) else { return };
            if s.conversation.pending.remove(request_id).is_none() {
                return;
            }
            let view = &mut s.conversation.view;
            let mut changed = false;
            if let Some(records) = v.get("records")
                && let Ok(mut records) = serde_json::from_value::<Vec<omp_protocol::AsideRecord>>(records.clone())
            {
                for record in &mut records {
                    if let Some(live) = view
                        .aside
                        .iter()
                        .find(|r| r.id == record.id && r.latest().updated_at > record.latest().updated_at)
                    {
                        *record = live.clone();
                    }
                }
                view.aside = records;
                changed = true;
            }
            if let Some(keys) = v.get("injected").and_then(Value::as_array) {
                view.injected = keys.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect();
                changed = true;
            }
            if let Some(model) = v["activeModel"].as_str() {
                view.model = Some(model.into());
                view.vision = v["vision"].as_bool();
                changed = true;
            }
            if changed {
                self.publish_session(sid, false)
            }
        }
        if !probe
            && let Some(branch) = v.get("branch")
            && let (Some(id), Some(file)) = (branch["id"].as_str(), branch["file"].as_str())
            && !self.sessions.contains_key(id)
            && let Some(parent) = self.sessions.get(sid)
        {
            let mut summary = parent.summary.clone();
            summary.session_id = id.into();
            summary.title = branch["title"].as_str().unwrap_or("侧问分支").into();
            summary.temperature = SessionTemperature::ColdMtp;
            summary.turn_count = 0;
            summary.last_activity_ms = now_ms_u64() as i64;
            if self.mtp.upsert_session_meta(&summary, Some(file)).is_ok() {
                self.on_sync_external_jsonl(id);
                self.hub.notify(SupervisorNotification::SessionsListChanged);
            }
        }
        self.reply(sid, request_id, v);
    }
}
