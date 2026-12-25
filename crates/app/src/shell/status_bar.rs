use omp_protocol::{SessionSummary, SupervisorEvent, UsageSnapshot};
use rune::{Align, BackdropBlur, Color, Cursor, El, OwnedIcon, Side, SurfaceFit, Tx, col, el, icon, row, spacer, text};

use super::approval_card::{PendingApprovalCard, build_approval_card};
use super::assets::BrandAssets;
use super::composer::{ComposerDockInput, build_composer_dock};
use super::tokens::{LandscapeId, ShellIcons, ShellTokens};
use super::transcript::{apply_connection_state, build_transcript_area, record_block_updated, record_turn_started};
use super::welcome::{WelcomeViewInput, build_landscape_popover, build_pre_submit_pills, build_welcome_view};
use super::{OmpAppShell, ShellScreen};

pub const TOPBAR_HEIGHT: f32 = 44.0;
pub const STATUS_BAR_HEIGHT: f32 = 30.0;
pub const SIDEBAR_AUTOCOLLAPSE_WIDTH: f32 = 760.0;

pub fn build_status_bar(tok: &ShellTokens, model_label: &str, usage: &UsageSnapshot, client_rss_bytes: u64) -> El {
    let client_mib = client_rss_bytes / (1024 * 1024);
    let host_mib = usage.host_rss_bytes / (1024 * 1024);
    let usage_text = if usage.input_tokens == 0 && usage.output_tokens == 0 {
        format!("用量 · {model_label}")
    } else {
        format!("用量 · {model_label} · {} / {} tok", usage.input_tokens, usage.output_tokens)
    };
    let memory_text = if host_mib > 0 {
        format!("客户端 {client_mib} MiB · 宿主 {host_mib} MiB")
    } else {
        format!("客户端 {client_mib} MiB · 宿主 待机")
    };
    row()
        .key("status-bar").w_full().h(STATUS_BAR_HEIGHT).px(14.0).gap(14.0).items_center()
        .fill(tok.status_bar).border_sides([1.0, 0.0, 0.0, 0.0], tok.line)
        .child(text(usage_text).key("status-bar-usage").font(tok.small_style()).color(tok.secondary).min_w(0.0).shrink().truncate())
        .child(text(memory_text).key("status-bar-memory").font(tok.mono_small_style()).color(tok.muted).min_w(0.0).shrink().truncate())
        .child(spacer())
}

pub fn build_home_button(tok: &ShellTokens, home_icon: Option<&OwnedIcon>) -> El {
    let glyph = home_icon
        .map(|ic| icon(ic, 18.0).color(tok.accent))
        .unwrap_or_else(|| text("猫").font(tok.small_style()).color(tok.accent));
    row()
        .key("brand-home-icon").role("button").label("返回欢迎页").help("返回欢迎页")
        .focusable(true).cursor(Cursor::Pointer).shrink_by(0.0).size(28.0, 28.0)
        .center().radius(8.0).hover_fill(tok.hover).press_scale(0.96)
        .on_press(|s: &mut OmpAppShell| s.return_to_welcome())
        .child(glyph)
}

fn build_icon_button(
    tok: &ShellTokens,
    key: &'static str,
    label: &'static str,
    tooltip: &'static str,
    ic: Option<&OwnedIcon>,
    fallback: &'static str,
    color: Color,
    active: bool,
) -> El {
    let glyph = ic
        .map(|g| icon(g, 16.0).color(color))
        .unwrap_or_else(|| text(fallback).font(tok.small_style()).color(color));
    row()
        .key(key).role("button").label(label).help(tooltip).focusable(true).cursor(Cursor::Pointer)
        .shrink_by(0.0).size(28.0, 28.0).center().radius(8.0)
        .fill(if active { tok.picked } else { Color::TRANSPARENT })
        .hover_fill(tok.hover).press_scale(0.96)
        .child(glyph)
}

pub fn build_topbar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    icons: &ShellIcons,
    sidebar_visible: bool,
    picker_open: bool,
    trailing_inset: f32,
    crumb_proj: String,
    crumb_title: String,
) -> El {
    let landscape_color = if tok.landscape != LandscapeId::None || picker_open { tok.accent } else { tok.secondary };
    let theme_icon = if tok.dark { icons.sun.as_ref() } else { icons.moon.as_ref() };
    let theme_tooltip = if tok.dark { "切换到浅色主题" } else { "切换到深色主题" };
    let theme_fallback = if tok.dark { "日" } else { "月" };
    let controls = row()
        .no_window_drag().shrink_by(0.0).gap(4.0).items_center()
        .child(
            build_icon_button(tok, "landscape-picker-toggle", "切换背景风景", "背景风景", icons.landscape.as_ref(), "景", landscape_color, picker_open)
                .on_press(|s: &mut OmpAppShell| s.toggle_landscape_picker()),
        )
        .child(
            build_icon_button(tok, "theme-mode-toggle", "切换明暗主题", theme_tooltip, theme_icon, theme_fallback, tok.secondary, false)
                .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
                    s.toggle_theme_mode();
                    tx.set_color_scheme(s.color_scheme());
                }),
        );
    let mut bar = row()
        .key("shell-topbar").w_full().h(TOPBAR_HEIGHT)
        .pl(14.0).pr(12.0 + trailing_inset.max(0.0)).gap(8.0).items_center().window_drag();
    if !sidebar_visible {
        bar = bar
            .child(build_home_button(tok, home_icon))
            .child(
                build_icon_button(tok, "sidebar-expand-toggle", "展开侧边栏", "展开侧边栏 (Ctrl+B)", icons.sidebar.as_ref(), "栏", tok.secondary, false)
                    .on_press(|s: &mut OmpAppShell| s.toggle_sidebar()),
            );
    }
    let mut crumb = row().min_w(0.0).shrink().gap(7.0).items_center();
    if !crumb_proj.is_empty() {
        crumb = crumb
            .child(text(crumb_proj).font(tok.label_style()).color(tok.muted).shrink_by(0.0))
            .child(text("/").font(tok.label_style()).color(tok.faint).shrink_by(0.0));
    }
    crumb = crumb.child(
        text(crumb_title)
            .font(tok.label_style())
            .color(tok.ink)
            .min_w(0.0)
            .shrink()
            .truncate(),
    );
    bar.child(crumb)
        .child(spacer())
        .child(controls)
}

pub fn build_sidebar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    icons: &ShellIcons,
    width: f32,
    sessions: &[SessionSummary],
    active_session_id: &str,
    screen: ShellScreen,
) -> El {
    let mut list = col().w_full().gap(2.0);
    if sessions.is_empty() {
        list = list.child(text("暂无会话").font(tok.small_style()).color(tok.muted).px(10.0).py(6.0));
    } else {
        for sess in sessions {
            let sid = sess.session_id.clone();
            let rid = sess.root_id.clone();
            let active = sid == active_session_id && screen == ShellScreen::Conversation;
            let indicator = if active {
                el().size(6.0, 6.0).radius(999.0).fill(tok.accent).shrink_by(0.0)
            } else {
                el().size(6.0, 6.0).shrink_by(0.0)
            };
            list = list.child(
                row()
                    .key(format!("sidebar-session-{sid}")).role("button").label(sess.title.clone())
                    .focusable(true).cursor(Cursor::Pointer).w_full().h(34.0).px(10.0).gap(8.0).items_center().radius(8.0)
                    .fill(if active { tok.picked } else { Color::TRANSPARENT })
                    .hover_fill(tok.hover).press_fill(tok.picked).press_scale(0.98)
                    .on_press(move |s: &mut OmpAppShell| s.select_sidebar_session(&rid, &sid))
                    .child(indicator)
                    .child(text(sess.title.clone()).font(tok.label_style()).color(if active { tok.ink } else { tok.secondary }).min_w(0.0).shrink().truncate()),
            );
        }
    }
    let mut new_btn = row()
        .key("sidebar-new-session").role("button").label("新建会话")
        .focusable(true).cursor(Cursor::Pointer).w_full().h(36.0).px(13.0).gap(9.0).items_center()
        .radius(9.0).fill(tok.popover.alpha(0.72))
        .hover_fill(tok.control_hover).press_scale(0.97)
        .on_press(|s: &mut OmpAppShell| s.start_new_session());
    if tok.high_contrast {
        new_btn = new_btn.border(1.0, tok.border);
    }
    if let Some(ic) = &icons.plus { new_btn = new_btn.child(icon(ic, 14.0).color(tok.ink)); }
    new_btn = new_btn.child(text("新建会话").font(tok.label_style()).color(tok.ink));

    let mut side = col()
        .key("shell-sidebar").w(width).h_full().px(12.0).pb(12.0).gap(8.0)
        .fill(tok.rail_surface)
        .child(
            row().w_full().h(TOPBAR_HEIGHT).items_center().justify_between().window_drag()
                .child(build_home_button(tok, home_icon))
                .child(
                    build_icon_button(tok, "sidebar-collapse-toggle", "收起侧边栏", "收起侧边栏 (Ctrl+B)", icons.sidebar.as_ref(), "栏", tok.secondary, false)
                        .on_press(|s: &mut OmpAppShell| s.toggle_sidebar()),
                ),
        )
        .child(new_btn)
        .child(text("会话").font(tok.small_style()).color(tok.muted).pt(6.0).px(10.0))
        .child(list)
        .child(spacer());
    if tok.landscape != LandscapeId::None {
        side = side.backdrop_blur(BackdropBlur::new(24.0));
    }
    if tok.high_contrast {
        side = side.border_sides([0.0, 1.0, 0.0, 0.0], tok.border);
    }
    side
}

pub struct ShellChromeInput<'a> {
    pub tok: &'a ShellTokens,
    pub assets: &'a BrandAssets,
    pub icons: &'a ShellIcons,
    pub sidebar_visible: bool,
    pub sidebar_width: f32,
    pub picker_open: bool,
    pub trailing_inset: f32,
    pub sessions: &'a [SessionSummary],
    pub active_session_id: &'a str,
    pub screen: ShellScreen,
    pub target_label: String,
    pub model_label: String,
    pub usage: &'a UsageSnapshot,
    pub client_rss_bytes: u64,
    pub focused: bool,
    pub time_secs: f32,
    pub main_body: El,
    pub composer_el: Option<El>,
}

pub fn compose_shell_root(input: ShellChromeInput<'_>) -> El {
    let tok = input.tok;
    let home_icon = input.assets.home_icon();
    let (crumb_proj, crumb_title) = match input.screen {
        ShellScreen::Welcome => (input.target_label.clone(), "新建会话".into()),
        ShellScreen::Conversation => input
            .sessions
            .iter()
            .find(|s| s.session_id == input.active_session_id)
            .map(|s| {
                let repo = std::path::Path::new(&s.repo_root)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .filter(|n| !n.is_empty())
                    .unwrap_or(&s.repo_root);
                (repo.to_string(), s.title.clone())
            })
            .unwrap_or_else(|| (String::new(), "当前会话".into())),
    };
    let has_scenery = tok.landscape != LandscapeId::None;
    let backdrop = input.assets.landscape_image(tok.landscape).map(|img| {
        let mut bg = el()
            .key("scenery-backdrop")
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .pixels_fit(img.pixels(), SurfaceFit::Fill);
        if let Some(sh) = BrandAssets::landscape_shader(tok.landscape, input.focused, input.time_secs) {
            bg = bg.shader(sh);
        }
        bg
    });
    let scrim = has_scenery.then(|| {
        el()
            .key("scenery-scrim")
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .fill(tok.scenery_scrim)
    });
    let mut workspace = col()
        .key("shell-workspace")
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .min_h(0.0)
        .fill(if has_scenery { Color::TRANSPARENT } else { tok.stock })
        .children(scrim)
        .child(build_topbar(
            tok,
            home_icon,
            input.icons,
            input.sidebar_visible,
            input.picker_open,
            input.trailing_inset,
            crumb_proj,
            crumb_title,
        ))
        .child(input.main_body);
    if let Some(composer_el) = input.composer_el {
        workspace = workspace.child(composer_el);
    }

    let sidebar = input.sidebar_visible.then(|| {
        build_sidebar(
            tok,
            home_icon,
            input.icons,
            input.sidebar_width,
            input.sessions,
            input.active_session_id,
            input.screen,
        )
    });
    let top_area = row()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .children(backdrop)
        .children(sidebar)
        .child(workspace);
    let status = build_status_bar(
        tok,
        &input.model_label,
        input.usage,
        input.client_rss_bytes,
    );

    let mut root = col()
        .key("shell-root")
        .w_full()
        .h_full()
        .fill(tok.stock)
        .child(top_area)
        .child(status);

    if input.picker_open {
        root = root
            .child(
                el()
                    .key("landscape-picker-backdrop")
                    .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                    .on_press(|s: &mut OmpAppShell| s.close_landscape_picker()),
            )
            .child(
                build_landscape_popover(tok)
                    .anchored("landscape-picker-toggle", Side::Bottom, Align::End, 6.0),
            );
    }
    root
}

impl OmpAppShell {
    pub fn build_shell_view_with_viewport(&self, scale: f32, focused: bool, viewport_width: f32, viewport_height: f32, trailing_inset: f32) -> El {
        self.last_viewport_width.set(viewport_width);
        let tok = self.tokens();
        let time_secs = (self.frame_time_ms as f32) / 1000.0;
        let model_label = self.welcome.auth_status.model_id.clone().unwrap_or_else(|| "未选择模型".into());
        let target = &self.targets[self.selected_target_idx];
        let is_welcome = self.screen == ShellScreen::Welcome;
        let sidebar_visible = self.is_sidebar_visible(viewport_width);
        let sidebar_width = if viewport_width < SIDEBAR_AUTOCOLLAPSE_WIDTH { (viewport_width * 0.62).clamp(160.0, 252.0) } else { 252.0 };
        let approval_el = self.pending_approval.as_ref().map(|c| build_approval_card(&tok, c, self.now_ms()));
        let pre_submit = is_welcome.then(|| build_pre_submit_pills(&tok, &self.icons, target));
        let composer_el = build_composer_dock(ComposerDockInput {
            tok: &tok, icons: &self.icons, draft: self.active_composer(), approval: approval_el,
            pre_submit_pills: pre_submit, read_only: self.read_only, is_streaming: self.is_streaming,
            needs_reconcile: self.needs_reconcile, is_welcome, embedded: is_welcome, model_label: model_label.clone(),
        });
        let available_h = (viewport_height - TOPBAR_HEIGHT - STATUS_BAR_HEIGHT).max(0.0);
        let (main_body, dock_composer) = match self.screen {
            ShellScreen::Welcome => (
                build_welcome_view(WelcomeViewInput {
                    tok: &tok, assets: &self.assets, scale, state: &self.welcome,
                    focused, time_secs, last_error: self.last_error.as_deref(), composer_el, available_h,
                }),
                None,
            ),
            ShellScreen::Conversation => (
                build_transcript_area(
                    &tok, &self.icons, &self.transcript_scroll_key(), &self.active_turns, self.turn_version,
                    self.is_streaming, self.transcript_far_from_bottom, self.pending_user_prompt.as_deref(),
                    self.needs_reconcile, self.disconnect_reason.as_deref(), self.last_error.as_deref(),
                ),
                Some(composer_el),
            ),
        };
        compose_shell_root(ShellChromeInput {
            tok: &tok, assets: &self.assets, icons: &self.icons, sidebar_visible, sidebar_width,
            picker_open: self.landscape_picker_open, trailing_inset, sessions: &self.active_sessions,
            active_session_id: &self.active_session_id, screen: self.screen, target_label: target.label.clone(),
            model_label, usage: &self.usage, client_rss_bytes: Self::memory_rss_bytes(), focused, time_secs,
            main_body, composer_el: dock_composer,
        })
    }
}

pub(crate) fn apply_supervisor_event(shell: &mut OmpAppShell, ev: SupervisorEvent) -> bool {
    let now_u64 = shell.now_ms();
    let now_i64 = now_u64 as i64;
    match ev {
        SupervisorEvent::AuthChecked { auth, .. } => {
            shell.welcome.auth_checked = true;
            shell.welcome.auth_prompt_open = !auth.configured && shell.active_turns.is_empty();
            shell.welcome.auth_status = auth;
            true
        }
        SupervisorEvent::WorkerReady { auth, .. } => {
            if auth.configured {
                shell.welcome.auth_checked = true;
                shell.welcome.auth_status = auth;
                shell.welcome.auth_prompt_open = false;
                true
            } else if !shell.welcome.auth_checked
                && (shell.welcome.auth_status.reason.is_none() || auth.reason.is_some())
            {
                shell.welcome.auth_status = auth;
                true
            } else {
                false
            }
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
            shell.pending_user_prompt = None;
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
                &mut shell.expanded_thinking,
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
            shell.pending_user_prompt = None;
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
            if !shell.is_streaming {
                shell.pending_user_prompt = None;
            }
            true
        }
        SupervisorEvent::ConnectionStateChanged { .. } => false,
    }
}


