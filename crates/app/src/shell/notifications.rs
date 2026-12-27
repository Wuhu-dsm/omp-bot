use std::sync::atomic::Ordering;
use std::sync::mpsc::TryRecvError;
use std::time::Duration;

use omp_protocol::{
    AbortTurnCmd, SendPromptCmd, SessionActivityState, SessionListItem,
    SessionSummary, SessionTemperature, SessionViewSnapshot, SupervisorCommand,
    SupervisorNotification, SwitchGate, TurnProjection, WorkerMode,
};
use omp_supervisor::SqliteError;

use super::approval_card::PendingApprovalCard;
use super::welcome::build_auth_input;
use super::{OmpAppShell, ShellScreen};

pub(super) use super::projection::project_entries;

pub(crate) fn apply_session_view_snapshot(
    shell: &mut OmpAppShell,
    mut snap: SessionViewSnapshot,
    reset_approval_guard: bool,
) {
    let now_u64 = shell.now_ms();
    let was_streaming = shell.is_streaming;
    let now_i64 = now_u64 as i64;
    if let Some(summary) = &snap.summary {
        shell.active_root_id = summary.root_id.clone();
    }

    let (mut turns, mut bodies) = project_entries(shell, &mut snap);
    shell.conversation = snap.conversation;
    shell.synchronize_queue();
    if !reset_approval_guard && let Some(first) = turns.first() {
        // Keep a previously mounted prefix. Only the live tail and its overlap are replaced.
        let prefix = shell.active_turns.partition_point(|t| t.turn_seq < first.turn_seq);
        if prefix > 0 && shell.active_turns.get(prefix).is_some_and(|t| t.entry_id == first.entry_id) {
            let mut prior = std::mem::take(&mut shell.active_turns);
            let mut prior_bodies = std::mem::take(&mut shell.block_bodies);
            for old in prior.drain(prefix..) {
                for b in old.blocks {
                    prior_bodies.remove(&b.block_id);
                }
            }
            prior.append(&mut turns);
            prior_bodies.extend(bodies);
            turns = prior;
            bodies = prior_bodies;
        }
    }
    if let Some(tail) = snap.live_tail {
        let active_tail = tail.in_flight_request_id.is_some()
            || tail.pending_user_text.is_some()
            || !tail.blocks.is_empty()
            || tail.abort_requested;
        shell.connection.observe(
            tail.in_flight_request_id.as_deref().unwrap_or_default(),
            shell.conversation.turn_started_ms,
            shell.conversation.last_progress_ms,
            now_u64,
            reset_approval_guard,
        );
        shell.is_streaming = active_tail;
        shell.is_hydrating = false;
        shell.abort_requested = tail.abort_requested;
        shell.pending_user_prompt = tail.pending_user_text;
        for block in &tail.blocks {
            if !tail.block_bodies.contains_key(&block.block_id)
                && let Some(blob_id) = block.body_blob_id.as_deref()
                && let Some(bytes) = shell.boundary.get_blob(blob_id)
            {
                bodies.insert(
                    block.block_id.clone(),
                    String::from_utf8_lossy(&bytes).into_owned(),
                );
            }
        }
        bodies.extend(tail.block_bodies);
        if !tail.blocks.is_empty() {
            let next_seq = turns.last().map_or(0, |t| t.turn_seq.saturating_add(1));
            turns.push(TurnProjection {
                session_id: shell.active_session_id.clone(),
                turn_seq: next_seq,
                role: tail.streaming_role.unwrap_or_else(|| "assistant".into()),
                entry_id: "live-tail".into(),
                preview_text: String::new(),
                blocks: tail.blocks,
                updated_at_ms: now_i64,
            });
        }
    } else if matches!(snap.activity, SessionActivityState::Hydrating) {
        shell.is_streaming = true;
        shell.is_hydrating = true;
        if reset_approval_guard {
            shell.pending_user_prompt = None;
        }
    } else {
        shell.is_streaming = false;
        shell.is_hydrating = false;
        shell.abort_requested = false;
        shell.pending_user_prompt = None;
    }

    let gate = shell
        .windows
        .get(&shell.active_window_id)
        .cloned()
        .unwrap_or_else(|| SwitchGate::new(&shell.active_window_id, &shell.active_root_id, 1, 1));
    let next = snap.pending_approvals.into_iter().next().filter(|view| {
        !snap.external_read_only && !snap.needs_reconcile
            && view.session_id == shell.active_session_id && gate.root_id == shell.active_root_id
    });
    let unchanged = !reset_approval_guard && match (&shell.pending_approval, &next) {
        (Some(card), Some(view)) => card.gate == gate && card.view == *view,
        (None, None) => true,
        _ => false,
    };
    if !unchanged {
        shell.pending_approval = next.map(|view| PendingApprovalCard::new(view, gate, now_u64));
        shell.approval_guard_rendered_ready = false;
        schedule_approval_guard_wakeup(shell);
    }

    shell.active_turns = turns;
    shell.block_bodies = bodies;
    shell.read_only = snap.external_read_only;
    shell.needs_reconcile = snap.needs_reconcile;
    if shell.panels.kind == super::panels::Panel::Takeover && (!shell.read_only || shell.needs_reconcile) {
        shell.panels = Default::default();
    }
    shell.disconnect_reason = snap.disconnect_reason;
    shell.usage = snap.usage;
    shell.last_error = snap.last_error;
    if !reset_approval_guard && was_streaming && !shell.is_streaming {
        shell.predict_reply()
    }
    shell.turn_version = shell.turn_version.wrapping_add(1);
}

pub(crate) fn schedule_approval_guard_wakeup(shell: &OmpAppShell) {
    let gen_id = shell.approval_wake_gen.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    let Some(card) = &shell.pending_approval else {
        return;
    };
    if card.allow_ready(shell.now_ms()) {
        return;
    }
    let Some(waker) = shell.waker.clone() else {
        return;
    };
    let unlock_at_ms = card
        .shown_at_ms
        .saturating_add(omp_supervisor::APPROVAL_VISIBLE_GUARD_MS + 25);
    let gen_arc = std::sync::Arc::clone(&shell.approval_wake_gen);
    let _ = std::thread::Builder::new()
        .name("omp-approval-wake".into())
        .spawn(move || {
            for _ in 0..10 {
                std::thread::sleep(Duration::from_millis(80));
                if gen_arc.load(Ordering::SeqCst) != gen_id {
                    break;
                }
                waker();
                if super::wall_now_ms() >= unlock_at_ms {
                    break;
                }
            }
        });
}

pub(crate) fn drain_notifications(shell: &mut OmpAppShell) -> bool {
    let mut notes = Vec::new();
    loop {
        match shell.notification_rx.try_recv() {
            Ok(note) => notes.push(note),
            Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
        }
    }
    if notes.is_empty() {
        return false;
    }

    let mut changed = false;
    let mut list_dirty = false;
    let mut active_view_dirty = false;

    let mut receipts = Vec::new();
    for note in notes {
        match note {
            SupervisorNotification::PromptAdmission { session_id, request_id, blocked } => {
                receipts.push((session_id, request_id, blocked));
            }
            SupervisorNotification::Composer(reply) => {
                shell.receive_composer(reply);
                changed = true;
            }
            SupervisorNotification::SessionsListChanged => {
                list_dirty = true;
                changed = true;
            }
            SupervisorNotification::SessionViewChanged { session_id } => {
                list_dirty = true;
                if session_id == shell.active_session_id {
                    active_view_dirty = true;
                }
                changed = true;
            }
            SupervisorNotification::AuthStatusChanged { auth } => {
                let is_welcome = shell.screen == ShellScreen::Welcome;
                if auth.configured {
                    shell.welcome.auth_checked = true;
                    shell.welcome.auth_status = auth;
                    shell.welcome.auth_prompt_open = false;
                } else {
                    shell.welcome.auth_checked = true;
                    shell.welcome.auth_prompt_open = is_welcome && shell.active_turns.is_empty();
                    shell.welcome.auth_status = auth;
                }
                changed = true;
            }
            SupervisorNotification::HostTelemetryChanged {
                host_rss_bytes,
                active_workers,
            } => {
                shell.host_rss_bytes = host_rss_bytes;
                shell.active_workers = active_workers;
                if host_rss_bytes > 0 || active_workers == 0 {
                    shell.usage.host_rss_bytes = host_rss_bytes;
                }
                changed = true;
            }
        }
    }

    // Restoring rejected drafts prepends each one to whatever the window
    // has typed since submission. Visit the newest receipt first.
    for (sid, id, blocked) in receipts.into_iter().rev() {
        changed |= shell.finish_submission(&sid, &id, blocked);
    }
    if list_dirty {
        if let Ok(items) = shell.boundary.list_session_items(32) {
            shell.session_items = items;
        }
    }
    if active_view_dirty {
        let sid = shell.active_session_id.clone();
        if let Ok(snap) = shell.boundary.get_session_view(&sid, 50) {
            apply_session_view_snapshot(shell, snap, false);
        }
    }
    changed
}

pub(crate) fn restore_from_read_view(shell: &mut OmpAppShell) -> Result<(), SqliteError> {
    let auth = shell.boundary.auth_status();
    shell.welcome.auth_checked = auth.configured;
    shell.welcome.auth_status = auth;
    (shell.host_rss_bytes, shell.active_workers) = shell.boundary.host_telemetry();
    shell.session_items = shell.boundary.list_session_items(32)?;
    let preferred = shell
        .ui_state
        .last_active_session_id()
        .map(str::to_string)
        .or_else(|| shell.boundary.last_active_session_id().ok().flatten());
    let last = preferred
        .and_then(|id| shell.session_items.iter().find(|s| s.summary.session_id == id).cloned())
        .or_else(|| shell.session_items.first().cloned());
    if let Some(last) = last {
        let window = shell.active_window_id.clone();
        shell.switch_window_session(&window, &last.summary.root_id, &last.summary.session_id, 50)?;
        shell.screen = ShellScreen::Conversation;
        shell.poll_supervisor();
    }
    Ok(())
}

pub(crate) fn dispatch_active_prompt(shell: &mut OmpAppShell) {
    let queued = shell.is_streaming;
    if shell.read_only || shell.needs_reconcile {
        return;
    }
    let key = shell.active_session_id.clone();
    let Some((body, images)) = shell.prepare_message(&key) else { return };
    let (text_val, model_override, thinking) = shell.per_turn(body.trim());
    if text_val.is_empty() && images.is_empty() {
        return;
    }
    if !shell.welcome.auth_status.configured {
        shell.welcome.auth_prompt_open = true;
        return;
    }
    let title_hint: String = if text_val.is_empty() { "图片".into() } else { text_val.chars().take(28).collect() };
    let (sid, root_id, repo_root, cwd, title, mode, start_meta) = if shell.screen == ShellScreen::Welcome {
        let target = shell.targets[shell.selected_target_idx].clone();
        let prev_sid = shell.active_session_id.clone();
        let sid = if shell.has_session_id(&prev_sid) {
            prev_sid.clone()
        } else {
            shell.ensure_welcome_session_id(&target.root_id)
        };
        shell.windows.switch_root(&shell.active_window_id, &target.root_id);
        shell.welcome_sessions.remove(&target.root_id);
        shell.move_draft(&prev_sid, &sid);
        shell.active_root_id = target.root_id.clone();
        shell.active_session_id = sid.clone();
        shell.screen = ShellScreen::Conversation;
        if !shell.has_session_id(&sid) {
            shell.session_items.insert(
                0,
                SessionListItem {
                    summary: SessionSummary {
                        session_id: sid.clone(),
                        root_id: target.root_id.clone(),
                        repo_root: target.repo_root.clone(),
                        cwd: target.cwd.clone(),
                        title: title_hint.clone(),
                        temperature: SessionTemperature::Hot,
                        worker_mode: WorkerMode::FullRepo,
                        turn_count: 0,
                        last_activity_ms: shell.now_ms() as i64,
                        start_meta: None,
                    },
                    activity: SessionActivityState::Hydrating,
                    is_hot: false,
                },
            );
        }
        (sid, target.root_id, target.repo_root, target.cwd, title_hint, WorkerMode::FullRepo, None)
    } else if let Some(existing) = shell.session_items.iter().find(|s| s.summary.session_id == shell.active_session_id) {
        let s = &existing.summary;
        (s.session_id.clone(), s.root_id.clone(), s.repo_root.clone(), s.cwd.clone(), s.title.clone(), s.worker_mode, s.start_meta.clone())
    } else {
        let target = &shell.targets[shell.selected_target_idx];
        (shell.active_session_id.clone(), shell.active_root_id.clone(), target.repo_root.clone(), target.cwd.clone(), title_hint, WorkerMode::FullRepo, None)
    };

    let cmd = SendPromptCmd {
        extras: omp_protocol::PromptExtras { thinking, images, ..Default::default() },
        session_id: sid.clone(),
        root_id,
        repo_root,
        cwd,
        title_hint: title,
        mode,
        request_id: shell.request_id(),
        text: text_val.clone(),
        model_override,
        start_meta,
    };
    let request_id=cmd.request_id.clone();
    let target_is_hot = shell
        .session_items
        .iter()
        .any(|s| s.summary.session_id == sid && s.is_hot);
    match shell.boundary.send_command(SupervisorCommand::SendPrompt(cmd)) {
        Ok(()) => {
            shell.move_draft(&sid, &format!("submission:{sid}:{request_id}"));
            shell.reset_input_state();
            if queued {
                shell.poll_supervisor();
                return;
            }
            shell.is_streaming = true;
            shell.connection.observe(&request_id, 0, 0, shell.now_ms(), true);
            shell.is_hydrating = !target_is_hot;
            shell.abort_requested = false;
            shell.pending_user_prompt = Some(text_val);
            shell.last_error = None;
            shell.ui_state.mark_last_active(&sid, shell.now_ms());
            shell.poll_supervisor();
        }
        Err(err) => shell.last_error = Some(err),
    }
}

pub(crate) fn dispatch_auth_configuration(shell: &mut OmpAppShell) {
    let input = build_auth_input(&shell.welcome);
    if input.api_key.is_empty() {
        shell.last_error = Some("请输入有效的 API Key。".into());
        return;
    }
    match shell.boundary.send_command(SupervisorCommand::ConfigureAuth {
        session_id: shell.active_session_id.clone(),
        auth: input,
    }) {
        Ok(()) => {
            shell.welcome.auth_prompt_open = false;
            shell.last_error = None;
            shell.poll_supervisor();
        }
        Err(err) => shell.last_error = Some(err),
    }
}

pub(crate) fn dispatch_abort_turn(shell: &mut OmpAppShell) {
    if !shell.is_streaming || shell.abort_requested {
        return;
    }
    shell.abort_requested = true;
    let _ = shell.boundary.send_command(SupervisorCommand::AbortTurn(AbortTurnCmd {
        session_id: shell.active_session_id.clone(),
        reason: "用户中断".into(),
    }));
    shell.poll_supervisor();
}

pub(crate) fn dispatch_reconcile(shell: &mut OmpAppShell) {
    let sid = shell.active_session_id.clone();
    match shell.boundary.send_command(SupervisorCommand::ReconcileSession { session_id: sid.clone() }) {
        Ok(()) => {
            if let Ok(snap) = shell.boundary.get_session_view(&sid, 50) {
                apply_session_view_snapshot(shell, snap, false);
            }
            shell.poll_supervisor();
            if shell.needs_reconcile {
                shell.disconnect_reason = Some("正在核对历史记录...".into());
            }
        }
        Err(err) => shell.last_error = Some(err),
    }
}
