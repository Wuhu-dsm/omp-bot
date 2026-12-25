use omp_protocol::{AuthConfigInput, AuthStatus, OpenSessionSpec, WorkerMode};
use rune::{El, SurfaceFit, col, el, row, text, text_input};
use rune_edit::TextEdit;

use super::OmpAppShell;
use super::approval_card::build_error_notice;
use super::assets::BrandAssets;
use super::tokens::{LandscapeId, ShellTokens};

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
    let key = if state.auth_key_edit.text.trim().is_empty() {
        "sk-local-configured".into()
    } else {
        state.auth_key_edit.text.trim().to_string()
    };
    AuthConfigInput {
        provider: state.auth_provider.clone(),
        api_key: key,
        model_id: Some(state.auth_model.clone()),
    }
}

pub fn default_model_for_provider(provider: &str) -> String {
    match provider {
        "openai" => "gpt-5".into(),
        "deepseek" => "deepseek-chat".into(),
        _ => "claude-sonnet-4-5".into(),
    }
}

#[derive(Debug, Clone)]
pub struct WelcomeViewState {
    pub auth_status: AuthStatus,
    pub auth_prompt_open: bool,
    pub auth_provider: String,
    pub auth_model: String,
    pub auth_key_edit: TextEdit,
    pub catboy_hovered: bool,
    pub animate_shaders: bool,
}

impl Default for WelcomeViewState {
    fn default() -> Self {
        Self {
            auth_status: AuthStatus::default(),
            auth_prompt_open: false,
            auth_provider: "anthropic".into(),
            auth_model: "claude-sonnet-4-5".into(),
            auth_key_edit: TextEdit::new("").secure(),
            catboy_hovered: false,
            animate_shaders: true,
        }
    }
}

pub fn build_pre_submit_pills(tok: &ShellTokens, target: &WorkspaceTarget) -> El {
    row()
        .key("welcome-target-pills")
        .w_full()
        .gap(8.0)
        .items_center()
        .child(
            row()
                .px(8.0)
                .py(4.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .child(text("本机").font(tok.small_style()).color(tok.secondary)),
        )
        .child(
            row()
                .key("welcome-workspace-pill")
                .role("button")
                .label("切换工作区")
                .focusable(true)
                .px(8.0)
                .py(4.0)
                .radius(8.0)
                .fill(tok.control)
                .border(1.0, tok.border)
                .hover_fill(tok.hover)
                .hover_border(tok.accent)
                .press_scale(0.97)
                .on_press(|s: &mut OmpAppShell| s.cycle_welcome_target())
                .child(
                    text(format!("{} · {}", target.label, target.branch))
                        .font(tok.small_style())
                        .color(tok.ink),
                ),
        )
}

fn build_auth_inline_card(tok: &ShellTokens, state: &WelcomeViewState) -> El {
    let reason = state
        .auth_status
        .reason
        .as_deref()
        .unwrap_or("尚未配置模型凭据，请先配置 API Key 或取消返回。");

    let provider_pills = ["anthropic", "openai", "deepseek"]
        .into_iter()
        .fold(row().gap(6.0).items_center(), |r, provider| {
            let selected = state.auth_provider == provider;
            let p_owned = provider.to_string();
            r.child(
                row()
                    .key(format!("auth-provider-{provider}"))
                    .role("button")
                    .label(provider)
                    .focusable(true)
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
        .w_full()
        .single_line()
        .secure()
        .color(tok.ink)
        .placeholder("输入 API Key…", tok.faint)
        .on_edit(|s: &mut OmpAppShell| s.auth_key_edit_mut());

    col()
        .key("auth-prompt-card")
        .w_full()
        .max_w(520.0)
        .padding(14.0)
        .gap(10.0)
        .radius(14.0)
        .fill(tok.popover)
        .border(1.0, tok.border_strong)
        .child(text("配置模型凭据").font(tok.body_style()).color(tok.ink))
        .child(
            text(reason.to_string())
                .font(tok.small_style())
                .color(tok.warn)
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
                .justify_end()
                .child(
                    row()
                        .key("auth-cancel")
                        .role("button")
                        .label("取消")
                        .focusable(true)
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

pub fn build_welcome_view(
    tok: &ShellTokens,
    assets: &BrandAssets,
    scale: f32,
    state: &WelcomeViewState,
    time_secs: f32,
    last_error: Option<&str>,
) -> El {
    let catboy_img = assets.catboy_image(tok.dark, scale);
    let catboy_shader = BrandAssets::catboy_shader(
        tok.dark,
        tok.landscape,
        state.catboy_hovered,
        state.animate_shaders,
        time_secs,
    );
    let mascot = el()
        .key("welcome-catboy-art")
        .size(270.0, 160.0)
        .pixels_fit(catboy_img.pixels(), SurfaceFit::Fit)
        .shader(catboy_shader)
        .on_hover_change(|s: &mut OmpAppShell, hovered, _| s.set_catboy_hovered(hovered));

    let mut scene_bar = row()
        .key("welcome-landscape-bar")
        .gap(6.0)
        .flex_wrap()
        .justify_center()
        .child(
            row()
                .key("landscape-none")
                .role("button")
                .label("无背景")
                .focusable(true)
                .px(8.0)
                .py(4.0)
                .radius(8.0)
                .fill(if tok.landscape == LandscapeId::None { tok.picked } else { tok.control })
                .border(1.0, if tok.landscape == LandscapeId::None { tok.accent } else { tok.border })
                .hover_fill(tok.hover)
                .hover_border(tok.accent)
                .press_scale(0.97)
                .on_press(|s: &mut OmpAppShell| s.set_landscape(LandscapeId::None))
                .child(text("无背景").font(tok.small_style()).color(tok.ink)),
        );

    for scene in LandscapeId::ALL_SCENES {
        let active = tok.landscape == scene;
        scene_bar = scene_bar.child(
            row()
                .key(format!("landscape-{}", scene.id_str()))
                .role("button")
                .label(scene.label())
                .focusable(true)
                .px(8.0)
                .py(4.0)
                .radius(8.0)
                .fill(if active { tok.picked } else { tok.control })
                .border(1.0, if active { tok.accent } else { tok.border })
                .hover_fill(tok.hover)
                .hover_border(tok.accent)
                .press_scale(0.97)
                .on_press(move |s: &mut OmpAppShell| s.set_landscape(scene))
                .child(text(scene.label()).font(tok.small_style()).color(tok.ink)),
        );
    }

    let mut root = col()
        .key("welcome-hero")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .center()
        .gap(14.0)
        .px(20.0)
        .child(mascot)
        .child(scene_bar);

    if let Some(err) = last_error {
        root = root.child(build_error_notice(tok, err));
    }

    if state.auth_prompt_open {
        root = root.child(build_auth_inline_card(tok, state));
    } else if !state.auth_status.configured {
        let notice = state
            .auth_status
            .reason
            .as_deref()
            .unwrap_or("未检测到可用凭据，点击配置凭据或直接取消。");
        root = root.child(
            row()
                .key("welcome-auth-banner")
                .px(12.0)
                .py(7.0)
                .gap(10.0)
                .radius(10.0)
                .fill(tok.popover)
                .border(1.0, tok.border)
                .items_center()
                .child(text(notice.to_string()).font(tok.small_style()).color(tok.secondary))
                .child(
                    row()
                        .key("welcome-open-auth")
                        .role("button")
                        .label("配置凭据")
                        .focusable(true)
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

    root
}
