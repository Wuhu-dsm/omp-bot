use omp_protocol::{AuthConfigInput, AuthStatus, OpenSessionSpec, WorkerMode};
use rune::{Color, Cursor, El, ScrollSpec, SurfaceFit, Tx, col, el, icon, row, text, text_input};
use rune_edit::TextEdit;

use super::OmpAppShell;
use super::approval_card::build_error_notice;
use super::assets::BrandAssets;
use super::tokens::{LandscapeId, ShellIcons, ShellTokens};

#[derive(Debug, Clone)]
pub struct WorkspaceTarget {
    pub root_id: String,
    pub label: String,
    pub repo_root: String,
    pub cwd: String,
    pub branch: String,
}

impl WorkspaceTarget {
    pub fn from_current_dir() -> Self {
        let cwd = std::env::current_dir()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| ".".into());
        let label = std::path::Path::new(&cwd)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("workspace")
            .to_string();
        Self {
            root_id: "root-default".into(),
            label,
            repo_root: cwd.clone(),
            cwd,
            branch: "main".into(),
        }
    }

    pub fn into_open_spec(&self, session_id: String, title: String) -> OpenSessionSpec {
        OpenSessionSpec {
            session_id,
            root_id: self.root_id.clone(),
            repo_root: self.repo_root.clone(),
            cwd: self.cwd.clone(),
            session_file: None,
            mode: WorkerMode::FullRepo,
            title,
            read_only: false,
            start_meta: None,
        }
    }
}

pub fn build_auth_input(state: &WelcomeViewState) -> AuthConfigInput {
    AuthConfigInput {
        provider: state.auth_provider.clone(),
        api_key: state.auth_key_edit.text.trim().to_string(),
        model_id: Some(state.auth_model.clone()),
    }
}

pub fn default_model_for_provider(provider: &str) -> String {
    match provider {
        "kimi-code" => "k3.2-flash".into(),
        "openai" => "gpt-5".into(),
        "deepseek" => "deepseek-chat".into(),
        _ => "claude-sonnet-4-5".into(),
    }
}

#[derive(Debug, Clone)]
pub struct WelcomeViewState {
    pub auth_status: AuthStatus,
    pub auth_checked: bool,
    pub auth_prompt_open: bool,
    pub auth_provider: String,
    pub auth_model: String,
    pub auth_key_edit: TextEdit,
    pub catboy_hovered: bool,
    pub catboy_pointer_uv: [f32; 2],
    pub animate_shaders: bool,
}

impl Default for WelcomeViewState {
    fn default() -> Self {
        Self {
            auth_status: AuthStatus::default(),
            auth_checked: false,
            auth_prompt_open: false,
            auth_provider: "anthropic".into(),
            auth_model: "claude-sonnet-4-5".into(),
            auth_key_edit: TextEdit::new("").secure(),
            catboy_hovered: false,
            catboy_pointer_uv: [0.5, 0.45],
            animate_shaders: true,
        }
    }
}

pub fn build_pre_submit_pills(
    tok: &ShellTokens,
    icons: &ShellIcons,
    target: &WorkspaceTarget,
) -> El {
    let mut local_pill = row().h(30.0).gap(6.0).px(8.0).radius(7.0).items_center();
    if let Some(ic) = &icons.local {
        local_pill = local_pill.child(icon(ic, 15.0).color(tok.secondary));
    }
    local_pill = local_pill.child(text("本机").font(tok.label_style()).color(tok.secondary));

    let mut ws_pill = row()
        .key("welcome-workspace-pill")
        .role("button")
        .label(format!("切换工作区 {}", target.label))
        .focusable(true)
        .cursor(Cursor::Pointer)
        .min_w(0.0)
        .shrink()
        .h(30.0)
        .gap(6.0)
        .px(8.0)
        .radius(7.0)
        .items_center()
        .hover_fill(tok.hover)
        .press_fill(tok.picked)
        .press_scale(0.97)
        .on_press(|s: &mut OmpAppShell| s.cycle_welcome_target());
    if let Some(ic) = &icons.folder {
        ws_pill = ws_pill.child(icon(ic, 15.0).color(tok.secondary));
    }
    ws_pill = ws_pill.child(
        text(target.label.clone())
            .font(tok.label_style())
            .color(tok.secondary)
            .truncate(),
    );
    if let Some(ch) = &icons.chevron_down {
        ws_pill = ws_pill.child(icon(ch, 12.0).color(tok.muted));
    }

    let mut branch_pill = row()
        .key("welcome-branch-pill")
        .role("button")
        .label(format!("切换分支 {}", target.branch))
        .focusable(true)
        .cursor(Cursor::Pointer)
        .min_w(0.0)
        .shrink()
        .h(30.0)
        .gap(6.0)
        .px(8.0)
        .radius(7.0)
        .items_center()
        .hover_fill(tok.hover)
        .press_fill(tok.picked)
        .press_scale(0.97)
        .on_press(|s: &mut OmpAppShell| s.cycle_welcome_target());
    if let Some(ic) = &icons.branch {
        branch_pill = branch_pill.child(icon(ic, 14.0).color(tok.secondary));
    }
    branch_pill = branch_pill.child(
        text(target.branch.clone())
            .font(tok.label_style())
            .color(tok.secondary)
            .truncate(),
    );
    if let Some(ch) = &icons.chevron_down {
        branch_pill = branch_pill.child(icon(ch, 12.0).color(tok.muted));
    }

    row()
        .key("welcome-target-pills")
        .w_full()
        .gap(4.0)
        .flex_wrap()
        .items_center()
        .child(local_pill)
        .child(ws_pill)
        .child(branch_pill)
}

fn build_auth_inline_card(tok: &ShellTokens, state: &WelcomeViewState) -> El {
    let reason = state
        .auth_status
        .reason
        .as_deref()
        .unwrap_or("尚未配置模型凭据，请先配置 API Key 或取消返回。");

    let provider_pills = ["kimi-code", "anthropic", "openai", "deepseek"]
        .into_iter()
        .fold(row().gap(6.0).flex_wrap().items_center(), |r, provider| {
            let selected = state.auth_provider == provider;
            let p_owned = provider.to_string();
            r.child(
                row()
                    .key(format!("auth-provider-{provider}"))
                    .role("button")
                    .label(provider)
                    .focusable(true)
                    .cursor(Cursor::Pointer)
                    .px(10.0)
                    .py(5.0)
                    .radius(8.0)
                    .fill(if selected { tok.picked } else { tok.control })
                    .border(1.0, if selected { tok.accent } else { tok.border })
                    .hover_fill(tok.hover)
                    .hover_border(tok.accent)
                    .press_scale(0.97)
                    .on_press(move |s: &mut OmpAppShell| s.select_auth_provider(&p_owned))
                    .child(text(provider).font(tok.small_style()).color(tok.ink)),
            )
        });

    let key_input = text_input(&state.auth_key_edit, tok.mono_style())
        .key("auth-api-key-input")
        .label("API Key 输入框")
        .w_full()
        .single_line()
        .secure()
        .color(tok.ink)
        .placeholder("输入 API Key…", tok.faint)
        .on_edit(|s: &mut OmpAppShell| s.auth_key_edit_mut());

    let [s1, s2] = tok.elevated_shadow();
    col()
        .key("auth-prompt-card")
        .w_full()
        .max_w(520.0)
        .padding(14.0)
        .gap(10.0)
        .radius(14.0)
        .fill(tok.popover)
        .border(1.0, tok.border_strong)
        .box_shadow(s1)
        .box_shadow(s2)
        .child(text("配置模型凭据").font(tok.body_style()).color(tok.ink))
        .child(
            text(reason.to_string())
                .font(tok.small_style())
                .color(tok.warn)
                .min_w(0.0)
                .wrap(),
        )
        .child(provider_pills)
        .child(
            el()
                .w_full()
                .px(10.0)
                .py(7.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .child(key_input),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .flex_wrap()
                .justify_end()
                .child(
                    row()
                        .key("auth-cancel")
                        .role("button")
                        .label("取消")
                        .focusable(true)
                        .cursor(Cursor::Pointer)
                        .px(12.0)
                        .py(6.0)
                        .radius(8.0)
                        .fill(tok.control)
                        .border(1.0, tok.border)
                        .hover_fill(tok.hover)
                        .hover_border(tok.border_strong)
                        .press_scale(0.97)
                        .on_press(|s: &mut OmpAppShell| s.cancel_auth_prompt())
                        .child(text("取消").font(tok.small_style()).color(tok.ink)),
                )
                .child(
                    row()
                        .key("auth-confirm")
                        .role("button")
                        .label("配置凭据")
                        .focusable(true)
                        .cursor(Cursor::Pointer)
                        .px(12.0)
                        .py(6.0)
                        .radius(8.0)
                        .fill(tok.primary_button)
                        .hover_brightness(1.08)
                        .press_scale(0.97)
                        .on_press(|s: &mut OmpAppShell| s.submit_auth_configuration())
                        .child(text("配置凭据").font(tok.small_style()).color(tok.cta_ink)),
                ),
        )
}

pub struct WelcomeViewInput<'a> {
    pub tok: &'a ShellTokens,
    pub assets: &'a BrandAssets,
    pub scale: f32,
    pub state: &'a WelcomeViewState,
    pub focused: bool,
    pub time_secs: f32,
    pub last_error: Option<&'a str>,
    pub composer_el: El,
    pub available_h: f32,
}

pub fn build_welcome_view(input: WelcomeViewInput<'_>) -> El {
    let tok = input.tok;
    let state = input.state;
    let catboy_img = input.assets.catboy_image(tok.dark, input.scale);
    let catboy_shader = BrandAssets::catboy_shader(
        tok.dark,
        tok.landscape,
        state.catboy_hovered,
        state.catboy_pointer_uv,
        state.animate_shaders && input.focused,
        input.time_secs,
    );
    let (mascot_w, mascot_h) = if input.available_h >= 460.0 {
        (270.0, 160.0)
    } else if input.available_h >= 320.0 {
        (202.0, 120.0)
    } else {
        (135.0, 80.0)
    };
    let mascot = el()
        .key("welcome-catboy-art")
        .role("img")
        .label("Catboy 徽标")
        .size(mascot_w, mascot_h)
        .pixels_fit(catboy_img.pixels(), SurfaceFit::Fit)
        .shader(catboy_shader)
        .on_hover_change(|s: &mut OmpAppShell, hovered, _| s.set_catboy_hovered(hovered))
        .on_pointer_move_local(|s: &mut OmpAppShell, ev, _| {
            s.set_catboy_pointer_uv(ev.x, ev.y, ev.w, ev.h);
        });

    let mut hero = col()
        .key("welcome-hero")
        .w_full()
        .min_h(input.available_h.max(0.0))
        .center()
        .gap(14.0)
        .px(16.0)
        .py(14.0)
        .child(mascot);

    if let Some(err) = input.last_error {
        hero = hero.child(build_error_notice(tok, err));
    }

    if state.auth_prompt_open {
        hero = hero.child(build_auth_inline_card(tok, state));
    } else if state.auth_checked && !state.auth_status.configured {
        let notice = state
            .auth_status
            .reason
            .as_deref()
            .unwrap_or("未检测到可用凭据，点击配置凭据。");
        hero = hero.child(
            row()
                .key("welcome-auth-banner")
                .w_full()
                .max_w(736.0)
                .px(12.0)
                .py(7.0)
                .gap(10.0)
                .flex_wrap()
                .radius(10.0)
                .fill(tok.popover)
                .border(1.0, tok.border)
                .box_shadow(tok.subtle_shadow())
                .items_center()
                .justify_between()
                .child(
                    text(notice.to_string())
                        .font(tok.small_style())
                        .color(tok.secondary)
                        .min_w(0.0)
                        .shrink()
                        .wrap(),
                )
                .child(
                    row()
                        .key("welcome-open-auth")
                        .role("button")
                        .label("配置凭据")
                        .focusable(true)
                        .cursor(Cursor::Pointer)
                        .shrink_by(0.0)
                        .px(10.0)
                        .py(4.0)
                        .radius(8.0)
                        .fill(tok.primary_button)
                        .hover_brightness(1.08)
                        .press_scale(0.97)
                        .on_press(|s: &mut OmpAppShell| s.open_auth_prompt())
                        .child(text("配置凭据").font(tok.small_style()).color(tok.cta_ink)),
                ),
        );
    }

    hero = hero.child(input.composer_el);

    col()
        .key("welcome-scroll")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .child(hero)
}

pub fn build_landscape_popover(tok: &ShellTokens) -> El {
    let [s1, s2] = tok.elevated_shadow();
    let mut panel = col()
        .key("landscape-picker-popover")
        .focus_return("landscape-picker-toggle")
        .w(212.0).padding(6.0).gap(2.0).radius(14.0)
        .fill(tok.popover)
        .border(1.0, tok.border_strong)
        .box_shadow(s1).box_shadow(s2)
        .child(text("背景风景").font(tok.small_style()).color(tok.muted).px(8.0).py(4.0));
    for scene in std::iter::once(LandscapeId::None).chain(LandscapeId::ALL_SCENES) {
        let active = tok.landscape == scene;
        let dot_color = if scene == LandscapeId::None {
            tok.muted
        } else {
            ShellTokens::resolve(scene.is_dark().unwrap_or(tok.dark), scene, false).accent
        };
        let mode_hint = match scene.is_dark() { Some(true) => "深色", Some(false) => "浅色", None => "基色" };
        panel = panel.child(
            row()
                .key(format!("landscape-{}", scene.id_str()))
                .role("button").label(scene.label()).focusable(true).cursor(Cursor::Pointer)
                .w_full().px(8.0).py(6.0).gap(8.0).radius(8.0).items_center()
                .fill(if active { tok.picked } else { Color::TRANSPARENT })
                .hover_fill(tok.hover).press_scale(0.98)
                .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
                    s.set_landscape(scene);
                    s.close_landscape_picker();
                    tx.set_color_scheme(s.color_scheme());
                })
                .child(el().size(10.0, 10.0).radius(999.0).fill(dot_color).shrink_by(0.0))
                .child(text(scene.label()).font(tok.small_style()).color(if active { tok.ink } else { tok.secondary }).grow(1.0).min_w(0.0).truncate())
                .child(text(mode_hint).font(tok.small_style()).color(tok.faint).shrink_by(0.0)),
        );
    }
    panel
}
