use omp_protocol::{SessionSummary, SupervisorEvent, UsageSnapshot};
use rune::{Color, El, OwnedIcon, SurfaceFit, col, el, icon, row, spacer, text};

use super::approval_card::PendingApprovalCard;
use super::assets::BrandAssets;
use super::transcript::{apply_connection_state, record_block_updated, record_turn_started};
use super::{OmpAppShell, ShellScreen};
use super::tokens::ShellTokens;

pub fn build_status_bar(
    tok: &ShellTokens,
    model_label: &str,
    usage: &UsageSnapshot,
    client_rss_bytes: u64,
) -> El {
    let client_mib = client_rss_bytes / (1024 * 1024);
    let host_mib = usage.host_rss_bytes / (1024 * 1024);
    let usage_text = if usage.input_tokens == 0 && usage.output_tokens == 0 {
        format!("用量 · {model_label}")
    } else {
        format!(
            "用量 · {model_label} · {} / {} tok",
            usage.input_tokens, usage.output_tokens
        )
    };
    let memory_text = format!("客户端 {client_mib} MiB · 宿主 {host_mib} MiB");

    row()
        .key("status-bar")
        .w_full()
        .h(30.0)
        .px(14.0)
        .gap(14.0)
        .items_center()
        .fill(tok.status_bar)
        .border_sides([1.0, 0.0, 0.0, 0.0], tok.rule)
        .child(
            text(usage_text)
                .key("status-bar-usage")
                .font(tok.small_style())
                .color(tok.secondary),
        )
        .child(
            text(memory_text)
                .key("status-bar-memory")
                .font(tok.small_style())
                .color(tok.muted),
        )
        .child(spacer())
}

pub fn build_home_button(tok: &ShellTokens, home_icon: Option<&OwnedIcon>) -> El {
    let mut btn = row()
        .key("brand-home-icon")
        .role("button")
        .label("返回欢迎页")
        .focusable(true)
        .size(28.0, 28.0)
        .center()
        .radius(8.0)
        .hover_fill(tok.hover)
        .press_scale(0.96)
        .on_press(|s: &mut OmpAppShell| s.return_to_welcome());
    if let Some(ic) = home_icon {
        btn = btn.child(icon(ic, 18.0).color(tok.accent));
    } else {
        btn = btn.child(text("猫").font(tok.small_style()).color(tok.accent));
    }
    btn
}

pub fn build_topbar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    sidebar_open: bool,
    title: String,
) -> El {
    row()
        .key("shell-topbar")
        .w_full()
        .h(40.0)
        .px(12.0)
        .gap(8.0)
        .items_center()
        .children((!sidebar_open).then(|| build_home_button(tok, home_icon)))
        .child(text(title).font(tok.small_style()).color(tok.secondary))
        .child(spacer())
        .child(
            row()
                .key("theme-mode-toggle")
                .role("button")
                .label("切换明暗主题")
                .focusable(true)
                .px(10.0)
                .py(4.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .hover_fill(tok.hover)
                .hover_border(tok.accent)
                .press_scale(0.96)
                .on_press(|s: &mut OmpAppShell| s.toggle_theme_mode())
                .child(
                    text(if tok.dark { "深色" } else { "浅色" })
                        .font(tok.small_style())
                        .color(tok.ink),
                ),
        )
}

pub fn build_sidebar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    sessions: &[SessionSummary],
    active_session_id: &str,
    screen: ShellScreen,
) -> El {
    let mut list = col().w_full().gap(4.0);
    for sess in sessions {
        let sid = sess.session_id.clone();
        let rid = sess.root_id.clone();
        let active = sid == active_session_id && screen == ShellScreen::Conversation;
        list = list.child(
            row()
                .key(format!("sidebar-session-{sid}"))
                .role("button")
                .label(sess.title.clone())
                .focusable(true)
                .w_full()
                .px(10.0)
                .py(6.0)
                .radius(8.0)
                .fill(if active { tok.picked } else { Color::TRANSPARENT })
                .hover_fill(tok.hover)
                .press_fill(tok.picked)
                .press_scale(0.98)
                .on_press(move |s: &mut OmpAppShell| {
                    s.select_sidebar_session(&rid, &sid);
                })
                .child(
                    text(sess.title.clone())
                        .font(tok.small_style())
                        .color(if active { tok.ink } else { tok.secondary }),
                ),
        );
    }

    col()
        .key("shell-sidebar")
        .w(232.0)
        .h_full()
        .padding(12.0)
        .gap(10.0)
        .fill(tok.chrome)
        .border_sides([0.0, 1.0, 0.0, 0.0], tok.rule)
        .child(
            row()
                .w_full()
                .items_center()
                .justify_between()
                .child(build_home_button(tok, home_icon))
                .child(
                    row()
                        .key("sidebar-new-session")
                        .role("button")
                        .label("新建会话")
                        .focusable(true)
                        .px(10.0)
                        .py(5.0)
                        .radius(8.0)
                        .fill(tok.control)
                        .border(1.0, tok.border)
                        .hover_fill(tok.hover)
                        .hover_border(tok.border_strong)
                        .press_scale(0.96)
                        .on_press(|s: &mut OmpAppShell| s.start_new_session())
                        .child(text("+ 新建会话").font(tok.small_style()).color(tok.ink)),
                ),
        )
        .child(text("项目与会话").font(tok.small_style()).color(tok.muted))
        .child(list)
        .child(spacer())
}

pub struct ShellChromeInput<'a> {
    pub tok: &'a ShellTokens,
    pub assets: &'a BrandAssets,
    pub sidebar_open: bool,
    pub sessions: &'a [SessionSummary],
    pub active_session_id: &'a str,
    pub screen: ShellScreen,
    pub model_label: String,
    pub usage: &'a UsageSnapshot,
    pub client_rss_bytes: u64,
    pub focused: bool,
    pub time_secs: f32,
    pub main_body: El,
    pub composer_el: El,
}

pub fn compose_shell_root(input: ShellChromeInput<'_>) -> El {
    let tok = input.tok;
    let home_icon = input.assets.home_icon();
    let title = match input.screen {
        ShellScreen::Welcome => "新建会话".into(),
        ShellScreen::Conversation => input
            .sessions
            .iter()
            .find(|s| s.session_id == input.active_session_id)
            .map(|s| format!("{} / {}", s.repo_root, s.title))
            .unwrap_or_else(|| "当前会话".into()),
    };
    let backdrop = input.assets.landscape_image(tok.landscape).map(|img| {
        let mut bg = el()
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .pixels_fit(img.pixels(), SurfaceFit::Fill);
        if let Some(sh) = BrandAssets::landscape_shader(tok.landscape, input.focused, input.time_secs) {
            bg = bg.shader(sh);
        }
        bg
    });
    let workspace = col()
        .key("shell-workspace")
        .grow(1.0)
        .h_full()
        .min_h(0.0)
        .fill(tok.stock)
        .children(backdrop)
        .child(build_topbar(tok, home_icon, input.sidebar_open, title))
        .child(input.main_body)
        .child(input.composer_el);

    let sidebar = input.sidebar_open.then(|| {
        build_sidebar(
            tok,
            home_icon,
            input.sessions,
            input.active_session_id,
            input.screen,
        )
    });
    let top_area = row()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .children(sidebar)
        .child(workspace);
    let status = build_status_bar(
        tok,
        &input.model_label,
        input.usage,
        input.client_rss_bytes,
    );

    col()
        .key("shell-root")
        .w_full()
        .h_full()
        .fill(tok.stock)
        .child(top_area)
        .child(status)
}

pub(crate) fn apply_supervisor_event(shell: &mut OmpAppShell, ev: SupervisorEvent) -> bool {
    let now_u64 = shell.now_ms();
    let now_i64 = now_u64 as i64;
    match ev {
        SupervisorEvent::WorkerReady { auth, .. } | SupervisorEvent::AuthChecked { auth, .. } => {
            shell.welcome.auth_prompt_open = !auth.configured && shell.active_turns.is_empty();
            shell.welcome.auth_status = auth;
            true
        }
        SupervisorEvent::SessionOpened { summary, turns, read_only, .. } => {
            shell.attached_sessions.insert(summary.session_id.clone());
            shell.active_session_id = summary.session_id.clone();
            shell.active_root_id = summary.root_id.clone();
            shell.read_only = read_only;
            shell.active_turns = turns;
            shell.turn_version = shell.turn_version.wrapping_add(1);
            if !shell.active_sessions.iter().any(|s| s.session_id == summary.session_id) {
                shell.active_sessions.insert(0, summary);
            }
            true
        }
        SupervisorEvent::TurnStarted { session_id, turn_seq, entry_id, user_text, .. } => {
            record_turn_started(&mut shell.active_turns, session_id, turn_seq, entry_id, user_text, now_i64);
            shell.is_streaming = true;
            shell.turn_version = shell.turn_version.wrapping_add(1);
            true
        }
        SupervisorEvent::BlockUpdated { session_id, turn_seq, block, body_text, .. } => {
            let blob = block
                .body_blob_id
                .as_ref()
                .and_then(|id| shell.supervisor.lock().ok().and_then(|s| s.get_blob(id)));
            record_block_updated(
                &mut shell.active_turns,
                &mut shell.block_bodies,
                session_id,
                turn_seq,
                block,
                body_text,
                blob,
                now_i64,
            );
            shell.turn_version = shell.turn_version.wrapping_add(1);
            true
        }
        SupervisorEvent::TurnCompleted { error, usage, .. } => {
            shell.is_streaming = false;
            if let Some(u) = usage {
                shell.usage = u;
            }
            if let Some(err) = error {
                shell.last_error = Some(err);
            }
            shell.turn_version = shell.turn_version.wrapping_add(1);
            true
        }
        SupervisorEvent::ApprovalPrompted { detail } => {
            shell.pending_approval = Some(PendingApprovalCard {
                detail,
                shown_at_ms: now_u64,
            });
            true
        }
        SupervisorEvent::ApprovalCleared { request_id, .. } => {
            let clear = shell
                .pending_approval
                .as_ref()
                .is_some_and(|c| c.detail.request.request_id == request_id);
            if clear {
                shell.pending_approval = None;
            }
            clear
        }
        SupervisorEvent::ConnectionStateChanged { session_id, state }
            if session_id == shell.active_session_id =>
        {
            let mut clear_app = false;
            apply_connection_state(
                state,
                &mut shell.is_streaming,
                &mut shell.needs_reconcile,
                &mut shell.disconnect_reason,
                &mut shell.last_error,
                &mut clear_app,
            );
            if clear_app {
                shell.pending_approval = None;
            }
            true
        }
        SupervisorEvent::ConnectionStateChanged { .. } => false,
    }
}


