use omp_protocol::{SessionActivityState, SessionListItem, UsageSnapshot};
use rune::{Align, BackdropBlur, Color, Cursor, El, OwnedIcon, Side, SurfaceFit, Tx, col, el, icon, memo, row, spacer, text};

use super::approval_card::build_approval_card;
use super::assets::BrandAssets;
use super::composer::{ComposerDockInput, build_composer_dock};
use super::tokens::{LandscapeId, ShellIcons, ShellTokens};
use super::transcript::{TranscriptAreaInput, build_transcript_area};
use super::scenery::{DRAWER, SceneFrame};
use super::scenery_controls::{toolbar, panorama, filmstrip};
use super::scenery_ui::{build_landscape_drawer, build_landscape_popover};
use super::welcome::{WelcomeViewInput, build_pre_submit_pills, build_welcome_view};
use super::{OmpAppShell, ShellScreen};

pub const TOPBAR_HEIGHT: f32 = 44.0;
pub const STATUS_BAR_HEIGHT: f32 = 30.0;
pub const SIDEBAR_AUTOCOLLAPSE_WIDTH: f32 = 760.0;

pub fn build_status_bar(
    tok: &ShellTokens,
    model_label: &str,
    usage: &UsageSnapshot,
    client_rss_bytes: u64,
    host_rss_bytes: u64,
    active_workers: usize,
) -> El {
    let client_mib = client_rss_bytes / (1024 * 1024);
    let host_mib = if active_workers == 0 { 0 } else { host_rss_bytes.max(usage.host_rss_bytes) / (1024 * 1024) };
    let version = (
        tok.dark, tok.landscape as u8, tok.high_contrast, model_label,
        usage.input_tokens, usage.output_tokens, client_mib, host_mib, active_workers,
    );
    memo("status-bar", version, || {
        let usage_text = if usage.input_tokens == 0 && usage.output_tokens == 0 {
            format!("用量 · {model_label}")
        } else {
            format!("用量 · {model_label} · {} / {} tok", usage.input_tokens, usage.output_tokens)
        };
        let memory_text = if host_mib > 0 {
            format!("客户端 {client_mib} MiB · 宿主 {host_mib} MiB")
        } else if active_workers > 0 {
            format!("客户端 {client_mib} MiB · 宿主 运行中")
        } else {
            format!("客户端 {client_mib} MiB · 宿主 待机")
        };
        row()
            .w_full().h(STATUS_BAR_HEIGHT).px(14.0).gap(14.0).items_center()
            .fill(tok.status_bar).border_sides([1.0, 0.0, 0.0, 0.0], tok.line)
            .child(
                row().key("status-bar-usage").role("button").label(usage_text.clone()).help("模型用量")
                    .h(26.0).min_w(24.0).shrink().items_center().radius(6.0)
                    .cursor(Cursor::Pointer).focusable(true).press_on_return().hover_fill(tok.hover).press_scale(0.97)
                    .on_press(|s: &mut OmpAppShell, tx: &mut Tx| s.show_panel(super::panels::Panel::Usage, tx))
                    .child(
                        text(usage_text).font(tok.small_style()).color(tok.secondary).min_w(0.0).shrink().truncate(),
                    ),
            )
            .child(text(memory_text).key("status-bar-memory").font(tok.mono_small_style()).color(tok.muted).min_w(0.0).shrink().truncate())
            .child(spacer())
    })
}

pub fn build_home_button(tok: &ShellTokens, home_icon: Option<&OwnedIcon>) -> El {
    let glyph = home_icon
        .map(|ic| icon(ic, 18.0).color(tok.accent))
        .unwrap_or_else(|| text("猫").font(tok.small_style()).color(tok.accent));
    row()
        .key("brand-home-icon").role("button").label("返回欢迎页").help("返回欢迎页")
        .focusable(true).cursor(Cursor::Pointer).shrink_by(0.0).size(28.0, 28.0)
        .center().radius(8.0).hover_fill(tok.hover).press_scale(0.96)
        .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
            s.return_to_welcome();
            tx.settle();
        })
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

fn build_topbar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    icons: &ShellIcons,
    sidebar_visible: bool,
    picker_open: bool,
    trailing_inset: f32,
    crumb_proj: &str,
    crumb_title: &str,
    frame: SceneFrame,
) -> El {
    let compact = frame.viewport[0] - trailing_inset - if frame.motion.drawer { DRAWER } else { 0.0 } < 800.0;
    let version = (
        tok.dark, tok.landscape as u8, tok.high_contrast,
        sidebar_visible, picker_open, trailing_inset.to_bits(),
        crumb_proj, crumb_title,
        (compact,frame.motion.lit(),frame.motion.paused,frame.motion.drawer),
    );
    memo("shell-topbar", version, || {
        let landscape_color = if tok.landscape != LandscapeId::None || picker_open { tok.accent } else { tok.secondary };
        let theme_icon = if tok.dark { icons.sun.as_ref() } else { icons.moon.as_ref() };
        let theme_tooltip = if tok.dark { "切换到浅色主题" } else { "切换到深色主题" };
        let theme_fallback = if tok.dark { "日" } else { "月" };
        let controls = row()
            .key("topbar-controls").no_window_drag().shrink_by(0.0).gap(4.0).items_center()
            .child(super::widgets::tool(tok,"aside-overview","概览",&super::aside::view::TOPICS).on_press(OmpAppShell::overview))
            .child(toolbar(tok,frame,compact))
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
            .w_full().h(TOPBAR_HEIGHT)
            .pl(14.0).pr(12.0 + trailing_inset.max(0.0)).gap(8.0).items_center().window_drag();
        if !sidebar_visible {
            bar = bar
                .child(build_home_button(tok, home_icon))
                .child(
                    build_icon_button(tok, "sidebar-expand-toggle", "展开侧边栏", "展开侧边栏 (Ctrl+B)", icons.sidebar.as_ref(), "栏", tok.secondary, false)
                        .on_press(|s: &mut OmpAppShell| s.toggle_sidebar()),
                );
        }
        let mut crumb = row().key("topbar-crumb").min_w(0.0).shrink().gap(7.0).items_center();
        if !compact && !crumb_proj.is_empty() {
            crumb = crumb
                .child(text(crumb_proj.to_string()).key("topbar-crumb-proj").font(tok.label_style()).color(tok.muted).shrink_by(0.0))
                .child(text("/").key("topbar-crumb-sep").font(tok.label_style()).color(tok.faint).shrink_by(0.0));
        }
        crumb = crumb.child(
            text(crumb_title.to_string()).key("topbar-crumb-title")
                .font(tok.label_style()).color(tok.ink).min_w(0.0).shrink().truncate(),
        );
        bar.child(crumb).child(spacer()).child(controls)
    })
}

fn activity_badge(tok: &ShellTokens, activity: &SessionActivityState) -> Option<(&'static str, Color)> {
    match activity {
        SessionActivityState::Hydrating | SessionActivityState::Streaming => Some(("流式回复中", tok.accent)),
        SessionActivityState::AwaitingApproval { .. } => Some(("待确认审批", tok.warn)),
        SessionActivityState::Disconnected { .. } | SessionActivityState::Error { .. } => Some(("异常", tok.err)),
        SessionActivityState::Idle => None,
    }
}

fn build_sidebar(
    tok: &ShellTokens,
    home_icon: Option<&OwnedIcon>,
    icons: &ShellIcons,
    width: f32,
    sessions: &[SessionListItem],
    active_session_id: &str,
    screen: ShellScreen,
    assets: &BrandAssets,
    frame: SceneFrame,
) -> El {
    let mut list = col().key("sidebar-list").w_full().gap(2.0);
    if sessions.is_empty() {
        list = list.child(text("暂无会话").key("sidebar-empty").font(tok.small_style()).color(tok.muted).px(10.0).py(6.0));
    } else {
        for item in sessions {
            let sess = &item.summary;
            let sid = sess.session_id.clone();
            let rid = sess.root_id.clone();
            let active = sid == active_session_id && screen == ShellScreen::Conversation;
            let indicator = if active {
                el().key(format!("sidebar-dot-{sid}")).size(6.0, 6.0).radius(999.0).fill(tok.accent).shrink_by(0.0)
            } else {
                el().key(format!("sidebar-dot-{sid}")).size(6.0, 6.0).shrink_by(0.0)
            };
            let badge_key = format!("sidebar-badge-{sid}");
            let title_key = format!("sidebar-title-{sid}");
            let mut item_row = row()
                .key(format!("sidebar-session-{sid}")).role("button").label(sess.title.clone())
                .focusable(true).cursor(Cursor::Pointer).w_full().h(34.0).px(10.0).gap(6.0).items_center().radius(8.0)
                .fill(if active { tok.picked } else { Color::TRANSPARENT })
                .hover_fill(tok.hover).press_fill(tok.picked).press_scale(0.98)
                .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
                    s.select_sidebar_session(&rid, &sid);
                    tx.settle();
                })
                .child(indicator)
                .child(
                    text(sess.title.clone()).key(title_key)
                        .font(tok.label_style()).color(if active { tok.ink } else { tok.secondary })
                        .grow(1.0).min_w(0.0).shrink().truncate(),
                );
            if let Some((badge_text, badge_color)) = activity_badge(tok, &item.activity) {
                item_row = item_row.child(
                    text(badge_text).key(badge_key).font(tok.mono_small_style()).color(badge_color).shrink_by(0.0),
                );
            }
            list = list.child(item_row);
        }
    }
    let mut new_btn = row()
        .key("sidebar-new-session").role("button").label("新建会话")
        .focusable(true).cursor(Cursor::Pointer).w_full().h(36.0).px(13.0).gap(9.0).items_center()
        .radius(9.0).fill(tok.popover.alpha(0.72))
        .hover_fill(tok.control_hover).press_scale(0.97)
        .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
            s.start_new_session();
            tx.settle();
        });
    if tok.high_contrast { new_btn = new_btn.border(1.0, tok.border); }
    if let Some(ic) = &icons.plus { new_btn = new_btn.child(icon(ic, 14.0).color(tok.ink)); }
    new_btn = new_btn.child(text("新建会话").font(tok.label_style()).color(tok.ink));

    let mut side = col()
        .key("shell-sidebar").w(width).shrink_by(0.0).h_full().px(14.0).pb(10.0).gap(8.0)
        .fill(tok.rail_surface)
        .child(
            row().key("sidebar-header").w_full().h(TOPBAR_HEIGHT).items_center().justify_between().window_drag()
                .child(build_home_button(tok, home_icon))
                .child(text("Catboy").font(rune::TextStyle::new(16.0,630.0)).color(tok.ink).pl(5.0))
                .child(spacer())
                .child(
                    build_icon_button(tok, "sidebar-collapse-toggle", "收起侧边栏", "收起侧边栏 (Ctrl+B)", icons.sidebar.as_ref(), "栏", tok.secondary, false)
                        .on_press(|s: &mut OmpAppShell| s.toggle_sidebar()),
                ),
        )
        .child(new_btn)
        .child(text("会话").key("sidebar-section-label").font(tok.small_style()).color(tok.muted).pt(6.0).px(10.0))
        .child(col().key("session-list-scroll").grow(1.0).min_h(0.0).w_full().scroll(rune::ScrollSpec::default()).child(list))
        .child(filmstrip(tok,assets,frame));
    if tok.landscape != LandscapeId::None && !frame.solid {
        side = side.backdrop_blur(BackdropBlur::new(24.0).saturate(1.12))
            .gradient(tok.stock.alpha(0.19), tok.stock.alpha(0.0))
            .border_sides([0.0,1.0,0.0,0.0],tok.line);
        if frame.motion.lit() {
            let glow = Color::srgb(tok.landscape.scene().unwrap().prism[0]);
            side = side.border_sides([0.0,2.0,0.0,0.0],glow.alpha(0.36))
                .box_shadow(rune::Shadow { x: -12.0, y: 0.0, blur: 44.0, spread: 0.0, color: glow.alpha(0.19), inset: true });
        }
    }
    if tok.high_contrast { side = side.border_sides([0.0, 1.0, 0.0, 0.0], tok.border); }
    side
}

struct ShellChromeInput<'a> {
    pub tok: &'a ShellTokens,
    pub assets: &'a BrandAssets,
    pub icons: &'a ShellIcons,
    pub sidebar_visible: bool,
    pub sidebar_width: f32,
    pub picker_open: bool,
    pub trailing_inset: f32,
    pub sessions: &'a [SessionListItem],
    pub active_session_id: &'a str,
    pub screen: ShellScreen,
    pub target_label: String,
    pub model_label: String,
    pub usage: &'a UsageSnapshot,
    pub client_rss_bytes: u64,
    pub host_rss_bytes: u64,
    pub active_workers: usize,
    pub frame: SceneFrame<'a>,
    pub drawer: Option<El>,
    pub overlay: bool,
    pub main_body: El,
    pub composer_el: Option<El>,
}

fn compose_shell_root(input: ShellChromeInput<'_>) -> El {
    let tok = input.tok;
    let home_icon = input.assets.home_icon();
    let (crumb_proj, crumb_title) = match input.screen {
        ShellScreen::Welcome => (input.target_label.clone(), "新建会话".into()),
        ShellScreen::Conversation => input
            .sessions
            .iter()
            .find(|s| s.summary.session_id == input.active_session_id)
            .map(|s| {
                let repo = std::path::Path::new(&s.summary.repo_root)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .filter(|n| !n.is_empty())
                    .unwrap_or(&s.summary.repo_root);
                (repo.to_string(), s.summary.title.clone())
            })
            .unwrap_or_else(|| (String::new(), "当前会话".into())),
    };
    let has_scenery = tok.landscape != LandscapeId::None;
    let frame = input.frame;
    let scrim = has_scenery.then(|| el().key("scenery-scrim")
        .pin(Some(0.0), Some(0.0), Some(0.0), None).h(110.0).inert()
        .gradient(tok.scenery_scrim, tok.stock.alpha(0.0)));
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
            &crumb_proj,
            &crumb_title,
            frame,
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
            input.assets,
            frame,
        )
    });
    let overlay = input.overlay;
    let drawer = input.drawer.map(|d| if overlay { d.pin(None, Some(0.0), Some(0.0), None) } else { d });
    let veil = (overlay && drawer.is_some()).then(|| el().key("drawer-veil")
        .pin(Some(0.0),Some(0.0),Some(0.0),Some(0.0)).fill(Color::srgb(0x0c1119).alpha(0.26))
        .on_background_press(OmpAppShell::toggle_drawer));
    let top_area = row()
        .key("shell-top-area")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .children(sidebar)
        .child(workspace)
        .children(veil).children(drawer);
    let status = build_status_bar(
        tok,
        &input.model_label,
        input.usage,
        input.client_rss_bytes,
        input.host_rss_bytes,
        input.active_workers,
    );

    col().key("shell-chrome").w_full().h_full().child(top_area).child(status)
}

impl OmpAppShell {
    pub fn build_shell_view_with_viewport(&self, scale: f32, focused: bool, viewport_width: f32, viewport_height: f32, trailing_inset: f32) -> El {
        self.last_viewport_width.set(viewport_width);
        self.viewport_height.set(viewport_height);
        let tok = self.tokens();
        let frame = self.scene_frame(focused, viewport_width, viewport_height);
        let mut root = col().key("shell-root").w_full().h_full().fill(tok.stock);
        if let Some(img) = self.assets.landscape_image(tok.landscape) {
            let bg = el().key(if frame.motion.lit() { "scenery-egg-active" } else { "scenery-backdrop" })
                .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .pixels_fit(img.pixels(), SurfaceFit::Fill)
                .shader(self.assets.landscape_shader(&tok, frame, &img));
            root = root.child(bg)
                .on_pointer_move_local(|s: &mut Self, pt, tx| {
                    let was_hot = s.scenery.hot();
                    let hidden = s.scenery.hide_tools;
                    s.scenery.track(pt.window_x, pt.window_y);
                    if !hidden && was_hot == s.scenery.hot() { tx.live_only(); }
                })
                .on_hover_change(|s: &mut Self, inside, _| s.scenery.inside = inside)
                .on_background_press(Self::scene_press);
            if frame.motion.hot() { root = root.cursor(Cursor::Pointer); }
        }
        if !frame.immersive {
            root = root.child(self.chrome(tok, frame, scale, trailing_inset));
        } else if self.scenery.zen && (!self.scenery.hide_tools || self.landscape_picker_open) {
            root = root.child(panorama(&tok, frame));
        }
        if self.landscape_picker_open {
            let edge = if self.scenery.zen { Side::Top } else { Side::Bottom };
            root = root.child(el().key("landscape-picker-backdrop")
                .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).on_background_press(Self::close_landscape_picker))
                .child(build_landscape_popover(&tok,&self.assets,viewport_width,viewport_height)
                    .anchored("landscape-picker-toggle", edge, Align::End, 6.0));
        }
        root.children(self.panel_view(&tok, viewport_height))
            .on_drop_files(|s: &mut Self, paths, tx| s.import_files(s.active_session_id.clone(), paths, tx))
            .on_drop_hover(|s: &mut Self, hover, _| s.attachments.hovering = hover)
    }

    fn chrome(&self, tok: ShellTokens, frame: SceneFrame, scale: f32, trailing_inset: f32) -> El {
        let [viewport_width, viewport_height] = frame.viewport;
        let sidebar_width = if viewport_width < SIDEBAR_AUTOCOLLAPSE_WIDTH {
            (viewport_width * 0.62).clamp(160.0, 252.0)
        } else {
            (viewport_width * 0.20).clamp(226.0, 252.0)
        };
        let has_drawer = self.reading() || self.aside.active.is_some() || self.scenery.drawer;
        let sidebar_visible = self.is_sidebar_visible(viewport_width) && (!has_drawer || viewport_width >= 1000.);
        let space = viewport_width - if sidebar_visible { sidebar_width } else { 0. };
        let overlay = if self.reading() { self.reading_full() || space <= 640. } else { viewport_width < 760. };
        let width = if overlay { space } else { (space * 0.4).clamp(340., 580.).min(space - 340.) };
        let drawer = if self.reading() {
            Some(self.reader_view(&tok, width, trailing_inset))
        } else if self.aside.active.is_some() {
            Some(self.aside_view(&tok, width, trailing_inset))
        } else {
            self.scenery.drawer.then(|| build_landscape_drawer(self, tok, viewport_height - STATUS_BAR_HEIGHT))
        };
        let trailing_inset = if drawer.is_some() && !overlay { 0.0 } else { trailing_inset };
        let model_label = self
            .conversation
            .model
            .clone()
            .or_else(|| self.welcome.auth_status.model_id.clone())
            .unwrap_or_else(|| "未选择模型".into());
        let target = &self.targets[self.selected_target_idx];
        let is_welcome = self.screen == ShellScreen::Welcome;
        let approval_el = self.pending_approval.as_ref().map(|c| build_approval_card(&tok, c, self.now_ms(), viewport_height));
        let pre_submit = is_welcome.then(|| build_pre_submit_pills(&tok, &self.icons, target));
        let composer_el = build_composer_dock(ComposerDockInput {
            tok: &tok, icons: &self.icons, draft: self.active_composer(), approval: approval_el,
            rate:self.usage.output_rate_tenths,context:self.usage.context_percent_tenths,
            aside_hint:self.aside_hint(),
            attachments_busy:self.attachments_busy(&self.active_session_id),
            attachments:self.attachment_tray(&self.active_session_id,&tok),
            pre_submit_pills: pre_submit, read_only: self.read_only, is_streaming: self.is_streaming,
            abort_requested: self.abort_requested, needs_reconcile: self.needs_reconcile,
            is_welcome, embedded: is_welcome, model_label: model_label.clone(), frame,
        });
        let available_h = (viewport_height - TOPBAR_HEIGHT - STATUS_BAR_HEIGHT).max(0.0);
        let (main_body, dock_composer) = match self.screen {
            ShellScreen::Welcome => (
                build_welcome_view(WelcomeViewInput {
                    tok: &tok, assets: &self.assets, scale, state: &self.welcome,
                    frame, last_error: self.last_error.as_deref(), composer_el, available_h,
                }),
                None,
            ),
            ShellScreen::Conversation => {
                let scroll_key = self.transcript_scroll_key();
                let rows_key = self.transcript_rows_key();
                (
                    build_transcript_area(TranscriptAreaInput {
                        tok: &tok, icons: &self.icons,
                        scroll_key: &scroll_key, rows_key: &rows_key, turns: &self.active_turns,
                        turn_version: self.turn_version, is_streaming: self.is_streaming,
                        is_hydrating: self.is_hydrating, abort_requested: self.abort_requested,
                        far_from_bottom: self.transcript_far_from_bottom,
                        pending_user_prompt: self.pending_user_prompt.as_deref(),
                        needs_reconcile: self.needs_reconcile,
                        disconnect_reason: self.disconnect_reason.as_deref(),
                        last_error: self.last_error.as_deref(),
                        can_retry: self.conversation.can_retry,
                        connection: self.connection_view(&tok),
                    }),
                    Some(col().w_full().items_center().children(self.queue_view(&tok)).child(composer_el)),
                )
            }
        };
        compose_shell_root(ShellChromeInput {
            tok: &tok, assets: &self.assets, icons: &self.icons, sidebar_visible, sidebar_width,
            picker_open: self.landscape_picker_open, trailing_inset, sessions: &self.session_items,
            active_session_id: &self.active_session_id, screen: self.screen, target_label: target.label.clone(),
            model_label, usage: &self.usage, client_rss_bytes: self.client_rss_bytes,
            host_rss_bytes: self.host_rss_bytes, active_workers: self.active_workers, frame, drawer,overlay,
            main_body, composer_el: dock_composer,
        })
    }
}
