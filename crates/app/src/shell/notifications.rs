use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::mpsc::TryRecvError;
use std::time::Duration;

use omp_protocol::{
    AbortTurnCmd, BlockStatus, SendPromptCmd, SessionActivityState, SessionListItem,
    SessionSummary, SessionTemperature, SessionViewSnapshot, SupervisorCommand,
    SupervisorNotification, SwitchGate, TurnProjection, WorkerMode,
};
use omp_supervisor::SqliteError;
use rune_edit::TextEdit;

use super::approval_card::PendingApprovalCard;
use super::welcome::build_auth_input;
use super::{OmpAppShell, ShellScreen};

pub(crate) fn apply_session_view_snapshot(
    shell: &mut OmpAppShell,
    snap: SessionViewSnapshot,
    reset_approval_guard: bool,
) {
    let now_u64 = shell.now_ms();
    let now_i64 = now_u64 as i64;
    if let Some(summary) = &snap.summary {
        shell.active_root_id = summary.root_id.clone();
    }

    let awaiting_tool_ids: HashSet<String> = snap
        .pending_approvals
        .iter()
        .map(|view| format!("tool-{}", view.tool_call_id))
        .collect();

    let mut bodies = snap.block_bodies;
    let mut turns: Vec<TurnProjection> = Vec::with_capacity(snap.committed_entries.len());
    for mut entry in snap.committed_entries {
        for block in &entry.blocks {
            if !bodies.contains_key(&block.block_id)
                && let Some(blob_id) = block.body_blob_id.as_deref()
                && let Some(bytes) = shell.boundary.get_blob(blob_id)
            {
                bodies.insert(
                    block.block_id.clone(),
                    String::from_utf8_lossy(&bytes).into_owned(),
                );
            }
        }
        if entry.role == "toolResult" && !entry.blocks.is_empty() {
            let mut remaining = Vec::new();
            for res_blk in entry.blocks {
                let target_id = if res_blk.segment_id.starts_with("tool-") {
                    turns
                        .iter_mut()
                        .rev()
                        .flat_map(|t| t.blocks.iter_mut().rev())
                        .find(|b| b.segment_id == res_blk.segment_id)
                        .map(|prev_blk| {
                            prev_blk.status = res_blk.status;
                            if prev_blk.summary.is_empty() && !res_blk.summary.is_empty() {
                                prev_blk.summary = res_blk.summary.clone();
                            }
                            prev_blk.block_id.clone()
                        })
                } else {
                    None
                };
                if let Some(prev_id) = target_id {
                    let res_body = bodies
                        .remove(&res_blk.block_id)
                        .unwrap_or_else(|| res_blk.summary.clone());
                    if !res_body.trim().is_empty() {
                        match bodies.get_mut(&prev_id) {
                            Some(prev_body) if !prev_body.trim().is_empty() => {
                                if prev_body.trim() != res_body.trim() {
                                    prev_body.push_str("\n\n");
                                    prev_body.push_str(&res_body);
                                }
                            }
                            _ => {
                                bodies.insert(prev_id, res_body);
                            }
                        }
                    }
                } else {
                    remaining.push(res_blk);
                }
            }
            if !remaining.is_empty() {
                turns.push(TurnProjection {
                    session_id: entry.session_id,
                    turn_seq: entry.seq as u32,
                    role: entry.role,
                    entry_id: entry.entry_id,
                    preview_text: entry.preview_text,
                    blocks: remaining,
                    updated_at_ms: entry.created_at_ms,
                });
            }
            continue;
        }
        for block in &mut entry.blocks {
            if block.status == BlockStatus::Streaming
                && awaiting_tool_ids.contains(&block.segment_id)
            {
                block.status = BlockStatus::AwaitingApproval;
            }
        }
        turns.push(TurnProjection {
            session_id: entry.session_id,
            turn_seq: entry.seq as u32,
            role: entry.role,
            entry_id: entry.entry_id,
            preview_text: entry.preview_text,
            blocks: entry.blocks,
            updated_at_ms: entry.created_at_ms,
        });
    }

    if let Some(tail) = snap.live_tail {
        let active_tail = tail.in_flight_request_id.is_some()
            || tail.pending_user_text.is_some()
            || !tail.blocks.is_empty()
            || tail.abort_requested;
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
    let mut reset_rendered_ready = false;
    shell.pending_approval = snap.pending_approvals.into_iter().next().map(|view| {
        let shown_at_ms = match &shell.pending_approval {
            Some(prev)
                if !reset_approval_guard
                    && prev.view.request_id == view.request_id
                    && prev.view.session_id == view.session_id =>
            {
                prev.shown_at_ms
            }
            _ => {
                reset_rendered_ready = true;
                now_u64
            }
        };
        PendingApprovalCard {
            view,
            gate,
            shown_at_ms,
        }
    });
    if shell.pending_approval.is_none() || reset_rendered_ready {
        shell.approval_guard_rendered_ready = false;
    }

    shell.active_turns = turns;
    shell.block_bodies = bodies;
    shell.read_only = snap.external_read_only;
    shell.needs_reconcile = snap.needs_reconcile;
    shell.disconnect_reason = snap.disconnect_reason;
    shell.usage = snap.usage;
    shell.last_error = snap.last_error;
    shell.turn_version = shell.turn_version.wrapping_add(1);
    schedule_approval_guard_wakeup(shell);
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

    for note in notes {
        match note {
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

    if list_dirty {
        if let Ok(items) = shell.boundary.list_session_items(32) {
            shell.session_items = items;
        }
    }
    if active_view_dirty && shell.screen == ShellScreen::Conversation {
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
        shell.switch_window_session("main", &last.summary.root_id, &last.summary.session_id, 50)?;
        shell.screen = ShellScreen::Conversation;
        shell.poll_supervisor();
    }
    Ok(())
}

pub(crate) fn dispatch_active_prompt(shell: &mut OmpAppShell) {
    if shell.read_only || shell.needs_reconcile || shell.is_streaming {
        return;
    }
    let text_val = shell.active_composer().text.trim().to_string();
    if text_val.is_empty() {
        return;
    }
    if !shell.welcome.auth_status.configured {
        shell.welcome.auth_prompt_open = true;
        return;
    }
    let title_hint: String = text_val.chars().take(28).collect();
    let (sid, root_id, repo_root, cwd, title, mode, start_meta) = if shell.screen == ShellScreen::Welcome {
        let target = shell.targets[shell.selected_target_idx].clone();
        let prev_sid = shell.active_session_id.clone();
        let sid = shell.ensure_welcome_session_id(&target.root_id);
        shell.windows.switch_root(&shell.active_window_id, &target.root_id);
        shell.welcome_sessions.remove(&target.root_id);
        if sid != prev_sid
            && let Some(draft) = shell.drafts.remove(&prev_sid)
        {
            shell.drafts.insert(sid.clone(), draft);
        }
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

    shell.request_counter = shell.request_counter.wrapping_add(1);
    let cmd = SendPromptCmd {
        session_id: sid.clone(),
        root_id,
        repo_root,
        cwd,
        title_hint: title,
        mode,
        request_id: format!("req-{}-{}", std::process::id(), shell.request_counter),
        text: text_val.clone(),
        model_override: None,
        start_meta,
    };
    let target_is_hot = shell
        .session_items
        .iter()
        .any(|s| s.summary.session_id == sid && s.is_hot);
    match shell.boundary.send_command(SupervisorCommand::SendPrompt(cmd)) {
        Ok(()) => {
            *shell.active_composer_mut() = TextEdit::new("");
            shell.is_streaming = true;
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

pub(crate) fn dispatch_resolve_approval(shell: &mut OmpAppShell, approved: bool) {
    let (Some(card), Some(gate)) = (
        shell.pending_approval.clone(),
        shell.windows.get(&shell.active_window_id).cloned(),
    ) else {
        return;
    };
    let now_ms = shell.now_ms();
    if approved && !card.allow_ready(now_ms) {
        return;
    }
    let cmd = card.into_resolve_cmd(gate, approved, now_ms);
    match shell.boundary.send_command(SupervisorCommand::ResolveApproval(cmd)) {
        Ok(()) => {
            shell.pending_approval = None;
            shell.approval_guard_rendered_ready = false;
            shell.approval_wake_gen.fetch_add(1, Ordering::SeqCst);
            shell.poll_supervisor();
        }
        Err(err) => shell.last_error = Some(err),
    }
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
