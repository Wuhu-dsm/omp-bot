//! 视图状态仅在当前窗口生效。会话列表和输入归属由同一 OMP 进程提供。
mod chrome;
mod panels;
#[cfg(feature = "native")]
pub(crate) mod setup;
mod sidebar;
mod status;
use crate::{
    Intent, State, controls, conversation, dock,
    skin::{Palette, glyph, palette},
};
use rune::{
    Anim, Color, Cursor, Curve, Cx, Easing, El, Key, KeyEvent, TextEdit, Tx, col, el, row, text,
};
use serde_json::Value;

pub struct SessionItem {
    pub id: String,
    pub title: String,
    pub updated: u64,
    pub path: Option<String>,
}

impl SessionItem {
    fn label(&self) -> &str {
        if self.title.trim().is_empty() {
            "新会话"
        } else {
            &self.title
        }
    }
}

#[derive(Clone, Default, Debug)]
pub struct Suggestion {
    pub id: String,
    pub label: String,
    pub detail: String,
    pub icon: String,
    pub status: String,
    pub disabled: bool,
    pub command: Option<String>,
}
pub(super) struct Ui {
    pub git: Option<bool>,
    pub files: Vec<String>,
    pub attachments: Vec<String>,
    pub models: Vec<String>,
    pub suggestions: Vec<Suggestion>,
    pub completion: Option<String>,
    pub model_picker: Option<String>,
    pub mention: Option<Value>,
    pub model_props: Option<Value>,
    pub model_chart: Option<Value>,
    pub ghost: String,
    pub editor_text: String,
    pub editor_cursor: usize,
    pub ink_bottom: f32,
    pub width: f32,
    pub height: f32,
    pub dark: bool,
    pub reduced: bool,
    pub collapsed: bool,
    pub sidebar: f32,
    row_menu: Option<sidebar::RowMenu>,
    hovered_session: Option<String>,
    pub project: String,
    pub model: String,
    pub context: Option<f32>,
    pub context_label: String,
    pub context_limit: String,
    pub available_models: Vec<String>,
    pub permission: String,
    pub search: TextEdit,
    pub selected_search: usize,
    pub search_kind: usize,
    pub settings_page: usize,
    pub search_menu: Option<bool>,
    pub project_filter: bool,
    pub current: String,
    pub sessions: Vec<SessionItem>,
    panel: Option<Panel>,
    pub overview: bool,
    pub drafts: std::collections::HashMap<String, TextEdit>,
    pub stream_height: f32,
    pub copying: Option<(usize, f64)>,
    pub feedback: std::collections::HashMap<usize, bool>,
    project_closed: bool,
    loose_closed: bool,
    resizing: bool,
    pub last_title: String,
    pub usage: Option<u64>,
    pub memory: Option<f32>,
    resources: status::Resources,
}

impl Default for Ui {
    fn default() -> Self {
        Self {
            git: None,
            files: vec![],
            models: vec![],
            attachments: vec![],
            suggestions: vec![],
            completion: None,
            model_picker: None,
            mention: None,
            model_props: None,
            model_chart: None,
            ghost: String::new(),
            editor_text: String::new(),
            editor_cursor: 0,
            ink_bottom: 0.,
            width: 960.,
            height: 760.,
            dark: true,
            reduced: false,
            collapsed: false,
            sidebar: 268.,
            row_menu: None,
            hovered_session: None,
            project: String::new(),
            model: String::new(),
            context: None,
            context_label: String::new(),
            context_limit: String::new(),
            available_models: vec![],
            permission: "仅文本".into(),
            search: Default::default(),
            selected_search: 0,
            search_kind: 0,
            settings_page: 0,
            search_menu: None,
            project_filter: false,
            current: String::new(),
            sessions: Vec::new(),
            panel: None,
            overview: true,
            drafts: Default::default(),
            stream_height: 592.,
            copying: None,
            feedback: Default::default(),
            project_closed: false,
            loose_closed: false,
            resizing: false,
            last_title: String::new(),
            usage: None,
            memory: None,
            resources: Default::default(),
        }
    }
}

impl Ui {
    pub fn bind(&mut self, msg: &Value) {
        if let Some(n) = msg["usageToday"].as_u64() {
            self.usage = Some(n);
        }
        if let Some(n) = msg.get("memoryPercent") {
            self.memory = n.as_f64().map(|n| n as f32);
            self.resources.update(&msg["resources"]);
        }
        if let Some(id) = msg["binding"]["root"].as_str()
            && self.current != id
        {
            self.row_menu = None;
            self.hovered_session = None;
            self.context = None;
            self.attachments.clear();
            self.ink_bottom = 0.;
            self.suggestions.clear();
            self.completion = None;
            self.model_picker = None;
            self.mention = None;
            self.model_props = None;
            self.model_chart = None;
            self.ghost.clear();
            self.last_title.clear();
            self.feedback.clear();
            self.copying = None;
            id.clone_into(&mut self.current);
        }
        if let Some(git) = msg["git"].as_bool() {
            self.git = Some(git);
        }
        if msg["op"] == "bind" {
            self.files.clear();
            self.available_models.clear();
        }
        if let Some(rows) = msg["files"].as_array() {
            self.files = rows
                .iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect();
        }
        if let Some(rows) = msg["models"].as_array() {
            self.available_models = rows
                .iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect();
        }
        if let Some(v) = msg["model"].as_str() {
            v.clone_into(&mut self.model);
        }
        if let Some(v) = msg["permission"].as_str() {
            v.clone_into(&mut self.permission);
        }
        if let Some(v) = msg["cwd"].as_str() {
            self.project = std::path::Path::new(v)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
        }
        if let Some(rows) = msg["sessions"].as_array() {
            self.sessions = rows
                .iter()
                .filter_map(|item| {
                    Some(SessionItem {
                        id: item["id"].as_str()?.to_string(),
                        title: item["title"].as_str()?.to_string(),
                        updated: item["updated"].as_u64().unwrap_or_default(),
                        path: item["path"].as_str().map(String::from),
                    })
                })
                .collect();
        }
    }
}

impl State {
    pub fn welcome(&self) -> bool {
        #[cfg(feature = "native")]
        if self.live.client {
            return !self.show_approval && self.live.empty();
        }
        false
    }
    pub(crate) fn welcome_list(&self) -> bool {
        self.controls.menu == Some(dock::Menu::ModelList)
            || (self.ui.completion.is_some()
                && self.controls.editor_focus
                && self.controls.menu.is_none()
                && !self.controls.completion_hidden
                && !self.draft.is_composing())
    }
    pub fn column_width(&self) -> f32 {
        let w = self.ui.width;
        let stage = self.ui.stage();
        let pad = if self.welcome() {
            (stage * 0.036).clamp(16., 44.)
        } else if w <= 550. {
            10.
        } else if w <= 850. {
            14.
        } else {
            (w * 0.03).clamp(12., 32.)
        };
        (stage - 2. * pad).clamp(0., 840.)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Panel {
    Search,
    Settings,
    Project,
    Models,
    Agents,
    Resources,
    Quota,
    Usage,
    Explore,
    Drawer,
}

impl Ui {
    pub(super) fn modal(&self) -> bool {
        self.panel.is_some() || self.row_menu.is_some()
    }
    pub fn stage(&self) -> f32 {
        self.width
            - if self.width > 850. && !self.collapsed {
                self.sidebar.min(self.maximum())
            } else {
                0.
            }
    }
    fn maximum(&self) -> f32 {
        (self.width - 512.).clamp(216., 440.)
    }
    pub fn stream_inset(&self) -> f32 {
        let stage = self.stage();
        ((stage - 840.) * 0.5).max(if stage <= 640. { 30. } else { 46. })
    }
    fn title(&self) -> &str {
        self.sessions
            .iter()
            .find(|item| item.id == self.current)
            .map(|item| item.title.as_str())
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(&self.last_title)
    }
    fn toggle_sidebar(&mut self) {
        self.row_menu = None;
        self.hovered_session = None;
        self.collapsed = !self.collapsed;
    }
}

fn open(s: &mut State, panel: Panel, tx: &mut Tx) {
    if s.ui.width <= 850. {
        s.ui.collapsed = true;
    }
    if s.ui.panel == Some(panel) {
        close(s, tx);
        return;
    }
    dock::dismiss(s, tx);
    #[cfg(feature = "native")]
    setup::leave(s);
    s.ui.row_menu = None;
    s.ui.hovered_session = None;
    s.ui.panel = Some(panel);
    s.ui.search = TextEdit::default();
    s.ui.search_menu = None;
    s.ui.settings_page = 0;
    if panel == Panel::Search {
        s.ui.selected_search = 0;
        s.ui.search_kind = 0;
        s.ui.project_filter = false;
        tx.focus("search-field", false);
    }
    if matches!(panel, Panel::Resources | Panel::Quota) {
        tx.focus("status-close", false);
    }
    if matches!(panel, Panel::Models | Panel::Agents) {
        tx.focus("catalog-search", false);
    }
    if panel == Panel::Explore {
        tx.focus("explore-return", true);
    }
    if panel == Panel::Drawer {
        s.ui.overview = false;
    }
}

pub(super) fn show_provider(s: &mut State, tx: &mut Tx) {
    open(s, Panel::Settings, tx);
    s.ui.settings_page = 3;
}

fn close(s: &mut State, tx: &mut Tx) {
    #[cfg(feature = "native")]
    setup::leave(s);
    match s.ui.panel.take() {
        Some(Panel::Resources) => return tx.focus("workerPoolBtn", true),
        Some(Panel::Quota) => return tx.focus("quotaTrigger", true),
        _ => {}
    }
    if !s.read_only && !s.show_approval {
        tx.focus("editor", false);
    }
}

#[cfg(feature = "native")]
pub(crate) fn end_setup(s: &mut State, tx: &mut Tx) {
    if s.ui.panel == Some(Panel::Settings) && s.ui.settings_page == 3 {
        close(s, tx);
    }
}

fn switch(s: &mut State, id: Option<&str>, tx: &mut Tx) {
    if s.ui.width <= 850. {
        s.ui.collapsed = true;
    }
    close(s, tx);
    if id == Some(&s.ui.current) {
        return;
    }
    if !controls::active(s) || s.show_approval || controls::stopping(s) || s.draft.is_composing() {
        return;
    }
    if !s.ui.attachments.is_empty() {
        #[cfg(feature = "native")]
        s.live.notify("请先发送或移除当前附件，然后切换会话。");
        return;
    }
    if id.is_none() && s.welcome() {
        return;
    }
    s.intent = Some(Intent::Send(
        id.map_or_else(|| "/new".into(), |id| format!("/resume {id}")),
    ));
}

pub(super) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if s.draft.is_composing() || s.ui.search.is_composing() {
        return false;
    }
    #[cfg(feature = "native")]
    if crate::live::surface::panel_key(s, event, tx) {
        return true;
    }
    if event.key == Key::Escape {
        if sidebar::cancel(s, tx) {
            return true;
        }
        if s.ui.search_menu.take().is_some() {
            return true;
        }
        if s.ui.panel.is_some() {
            close(s, tx);
            return true;
        }
        if s.ui.width <= 850. && !s.ui.collapsed {
            s.ui.collapsed = true;
            return true;
        }
        if s.ui.overview
            && !s.welcome()
            && !s.show_approval
            && !controls::stopping(s)
            && !dock::menu_open(s)
        {
            s.ui.overview = false;
            return true;
        }
        return false;
    }
    if event.mods.ctrl
        && !event.mods.alt
        && !event.mods.shift
        && !event.mods.logo
        && !tx.key_repeat()
        && let Some(ch) = match &event.key {
            Key::Text(t) if t.len() == 1 => t.chars().next(),
            Key::Command(c) => Some(*c),
            _ => None,
        }
    {
        match ch.to_ascii_lowercase() {
            'b' => s.ui.toggle_sidebar(),
            'k' => {
                if s.ui.panel == Some(Panel::Search) {
                    s.ui.search_menu = None;
                    tx.focus("search-field", false);
                    tx.select_all_text("search-field");
                } else {
                    open(s, Panel::Search, tx);
                }
            }
            ',' => open(s, Panel::Settings, tx),
            'n' => switch(s, None, tx),
            #[cfg(feature = "native")]
            'r' if crate::live::can_open_history(s) => s.intent = Some(Intent::Raw("\x12".into())),
            _ => return false,
        }
        return true;
    }
    false
}

pub(super) fn label(body: impl Into<String>, size: f32, weight: f32, ink: Color) -> El {
    text(body.into())
        .font(crate::skin::font(size, weight).lh(size * 1.55))
        .color(ink)
}
fn ease(s: &State, time: f32) -> Anim {
    if s.ui.reduced {
        Anim::INSTANT
    } else {
        Curve::tween(time, Easing::cubic(0.25, 0.1, 0.25, 1.)).into()
    }
}
pub(super) fn action(s: &State, button: El, title: impl Into<String>) -> El {
    let p = palette(s.ui.dark);
    let motion = ease(s, 0.14);
    button
        .role("button")
        .cursor(Cursor::Pointer)
        .help(title)
        .focusable(true)
        .focus_ring(2., -1., p.violet)
        .hover(p.hover)
        .press(p.violet.alpha(0.18))
        .hover_motion(motion, motion)
        .press_motion(ease(s, 0.07), motion)
}
fn icon_button(s: &State, name: &str, size: f32, caption: &str) -> El {
    let p = palette(s.ui.dark);
    action(
        s,
        row().key(name).size(28., 28.).center().radius(5.),
        caption,
    )
    .preserve_focus_on_press(true)
    .child(glyph(name, size, p.ink))
}
fn spacer() -> El {
    el().grow(1.).min_w(0.)
}
fn note(s: &State) -> Option<&str> {
    #[cfg(feature = "native")]
    if s.live.client {
        return s.live.note().or_else(|| s.controls.editor.notice());
    }
    #[cfg(feature = "native")]
    if s.live.demo {
        return Some(if !s.live.attached() {
            "正在连接本地 OMP…"
        } else if s.live.blocked {
            "仅支持普通文本，不能发送本地命令或文件引用"
        } else if s.live.local {
            "本机模型 · 7863 · 仅限文本 · 关窗清空"
        } else {
            "本地回环演示 · 发送“演示审批”体验写入 demo.txt · 关窗清空"
        });
    }
    if s.read_only {
        Some("当前窗口只读")
    } else {
        s.controls.editor.notice()
    }
}
fn workspace(s: &State, p: Palette) -> El {
    let view = col().key("conversation").h_full().min_w(0.).grow(1.);
    #[cfg(feature = "native")]
    let view = crate::live::surface::pause_bar(s, view);
    let w = s.column_width();
    let mut draft = col()
        .key("draft-slot")
        .frame_motion(Anim::INSTANT)
        .w(w)
        .max_w_frac(1.);
    #[cfg(feature = "native")]
    let setup = s.live.setup.is_some();
    #[cfg(not(feature = "native"))]
    let setup = false;
    #[cfg(feature = "native")]
    if setup {
        draft = draft.child(setup::welcome(s, p));
    }
    if !setup && let Some(msg) = note(s) {
        draft = draft.child(
            label(msg, 13., 450., p.ink)
                .key("notice")
                .wrap()
                .w_full()
                .px(12.)
                .py(8.)
                .radius(10.)
                .mb(6.)
                .fill(p.popover.alpha(0.96)),
        );
    }
    #[cfg(feature = "native")]
    let mut draft = crate::live::surface::notices(s, draft);
    draft = draft.child(if s.show_approval {
        dock::approval(s)
    } else {
        dock::composer(s)
    });
    if s.welcome() {
        let size = (s.ui.height * 0.34).min(316.).min(w * 0.72);
        let hero = s.scenery.sculpture(size, s.ui.dark, s.ui.reduced);
        let word = text("omp-bot")
            .color(if s.ui.dark { p.ink } else { p.secondary })
            .opacity(0.92)
            .font(crate::skin::font(16., 500.).lh(24.).tracking(2.08))
            .mt(-12.)
            .text_shadow(
                0.,
                1.,
                10.,
                if s.ui.dark {
                    Color::BLACK.alpha(0.55)
                } else {
                    Color::WHITE.alpha(0.92)
                },
            );
        if s.welcome_list() {
            // 保持编辑器的父节点和序号。候选需要完整行高，不能让锚点向下挤进光标。
            let opacity = if s.ui.height < 700. { 0. } else { 1. };
            return view
                .items_center()
                .pt(8.)
                .pb(14.)
                .child(hero.opacity(opacity))
                .child(word.opacity(opacity))
                .child(draft.grow(1.).justify_end());
        }
        let bottom = (s.ui.height * 0.23).clamp(110., 210.);
        let padding = bottom.min((s.ui.height - 64. - size * 264. / 540. - 180.).max(8.));
        return view
            .center()
            .pt(8.)
            .pb(padding)
            .child(hero)
            .child(word)
            .child(draft.mt(12.));
    }
    let pad = if s.ui.height <= 660. { 9. } else { 14. };
    let reading = conversation::messages(s).on_layout_tx(|s: &mut State, rect, tx| {
        if (s.ui.stream_height - rect[3]).abs() > 0.01 {
            s.ui.stream_height = rect[3];
        } else {
            tx.live_only();
        }
    });
    let mut content = view.items_center().pb(pad).child(reading);
    if s.far {
        content = content.child(conversation::bottom(s));
    }
    #[cfg(feature = "native")]
    if !s.live.client
        && let Some(strip) = s.live.agents.strip()
    {
        content = content.child(strip);
    }
    content.child(draft)
}

fn reading_veil(s: &State, p: Palette, w: f32) -> El {
    let a = if s.ui.dark { 0.79 } else { 0.83 };
    let width = s.ui.stage();
    let bleed = (w * 0.06).clamp(24., 82.);
    let inset = s.ui.stream_inset();
    let y = (s.ui.height * 0.08).clamp(28., 68.);
    let left = w - width + inset - bleed;
    let full = width - 2. * inset + bleed * 2.;
    let f = bleed / full;
    let h = if s.far || s.ui.ink_bottom <= 0. || controls::stopping(s) {
        s.ui.stream_height
    } else {
        (s.ui.ink_bottom + 36.).min(s.ui.stream_height)
    };
    let height = h + y;
    el().absolute(left, 38.)
        .size(full, height)
        .linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [
                (0., p.stock.alpha(0.)),
                (f, p.stock.alpha(a)),
                (1. - f, p.stock.alpha(a)),
                (1., p.stock.alpha(0.)),
            ],
        )
        .mask_fade_y(0., y / height)
        .inert()
}

pub(super) fn view(s: &State, cx: &mut Cx<State>) -> El {
    let (width, height) = cx.window_size();
    let reduced = cx.is_reduced_motion();
    let dark = s.ui.dark;
    let p = palette(dark);
    let explore = s.ui.panel == Some(Panel::Explore);
    s.scenery.focused(cx.window_focused());
    let backdrop = s
        .scenery
        .backdrop(width, height, dark, s.welcome(), reduced, explore);
    let mut root = col()
        .key("workbench")
        .w_full()
        .h_full()
        .fill(p.stock)
        .on_layout_tx(move |s: &mut State, rect, tx| {
            let narrow = rect[2] <= 850.;
            if (s.ui.width <= 850.) != narrow {
                s.ui.collapsed = narrow;
            }
            if (s.ui.width, s.ui.height, s.ui.reduced) == (rect[2], rect[3], reduced) {
                tx.live_only();
                return;
            }
            s.ui.width = rect[2];
            s.ui.height = rect[3];
            s.ui.reduced = reduced;
        })
        .child(backdrop);
    if explore {
        return root.child(panels::explore(s, p, cx.is_maximized()));
    }
    root = root.child(
        s.scenery
            .receptive(el().absolute(0., 38.).size(width, (height - 64.).max(0.))),
    );
    if !s.welcome() {
        root = root.child(reading_veil(s, p, width));
    }
    let mut area = row().key("body").grow(1.).shrink().min_h(0.).w_full();
    let narrow = width <= 850.;
    if !narrow {
        area = area.child(sidebar::rail(s, p));
    }
    area = area.child(workspace(s, p));
    #[cfg(feature = "native")]
    if !s.live.client
        && !s.live.agents.is_empty()
        && let Some(pane) = crate::live::agents::drawer(s)
    {
        area = area.child(pane.key("drawer"));
    }
    if !narrow && !s.ui.collapsed {
        area = area.child(sidebar::divider(s, p));
    }
    #[cfg(feature = "native")]
    if s.live.client && !s.welcome() && s.ui.overview && s.page.is_none() {
        area = area.child(panels::overview(s, p));
    }
    if narrow && !s.ui.collapsed {
        area = area
            .child(
                el().key("dismiss-sidebar")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .cursor(Cursor::Default)
                    .on_press(|s: &mut State| s.ui.collapsed = true),
            )
            .child(sidebar::rail(s, p));
    }
    root = root
        .child(chrome::titlebar(s, p, cx.is_maximized()))
        .child(area)
        .child(status::bar(s, p))
        .child(chrome::beam(s, p));
    if let Some(panel) = s.ui.panel {
        root = root.child(panels::view(s, p, panel));
    } else if !s.ui.collapsed {
        root = sidebar::overlay(s, p, root);
    }
    root
}
