//! 视图状态仅在当前窗口生效。会话列表和输入归属由同一 OMP 进程提供。
mod chrome;
pub(crate) use chrome::caption_span;
mod panels;
#[cfg(all(feature = "native", feature = "test-harness"))]
pub(crate) use panels::reading_search::status as reading_status;
#[cfg(feature = "native")]
pub(crate) use panels::reading_search::{
    HIT as READING_HIT, highlight as reading_highlight, invalidate as invalidate_reading,
    key as reading_key, poll as poll_reading,
};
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
pub(crate) fn keep_ring(tx: &Tx) -> bool {
    tx.focus_visible() || tx.by_keys()
}

pub(crate) fn restore_ring(tx: &Tx, saved: bool) -> bool {
    tx.focus_visible() || (saved && tx.by_keys())
}

pub(super) struct Ui {
    // ── Layout & appearance ──
    pub width: f32,
    pub height: f32,
    pub dark: bool,
    pub reduced: bool,
    pub show_scenery: bool,
    pub collapsed: bool,
    pub sidebar: f32,
    pub stream_height: f32,
    pub draft_room: f32,
    pub draft_rise: f32,
    resizing: bool,
    probe_appearance: bool,

    // ── Session & workspace context ──
    pub current: String,
    pub sessions: Vec<SessionItem>,
    pub project: String,
    #[cfg(feature = "native")]
    pub workspace_dir: Option<std::path::PathBuf>,
    #[cfg(feature = "native")]
    pub git: Option<bool>,
    pub permission: String,
    pub last_title: String,
    pub overview: bool,
    row_menu: Option<sidebar::RowMenu>,
    row_menu_ring: bool,
    hovered_session: Option<String>,
    project_closed: bool,
    loose_closed: bool,

    // ── Composer, attachments & pickers ──
    pub files: Vec<String>,
    pub attachments: Vec<String>,
    pub attachment_view: dock::FilesView,
    pub models: Vec<String>,
    pub available_models: Vec<String>,
    pub model: String,
    pub suggestions: Vec<Suggestion>,
    pub completion: Option<String>,
    pub model_picker: Option<String>,
    pub mention: Option<Value>,
    pub model_props: Option<Value>,
    pub model_chart: Option<Value>,
    pub ghost: String,
    pub speech_hint: Option<&'static str>,
    pub editor_text: String,
    pub editor_cursor: usize,
    #[cfg(feature = "native")]
    pub drafts: std::collections::HashMap<String, TextEdit>,

    // ── Panels, search & transient feedback ──
    panel: Option<Panel>,
    pub settings_page: usize,
    pub search: TextEdit,
    #[cfg(feature = "native")]
    pub reading_search: panels::reading_search::View,
    pub selected_search: usize,
    pub search_kind: usize,
    pub search_menu: Option<bool>,
    pub project_filter: bool,
    #[cfg(feature = "native")]
    pub copying: Option<(String, f64)>,
    #[cfg(feature = "native")]
    pub feedback: std::collections::HashMap<String, bool>,

    // ── Status, quota & resources ──
    pub context_label: String,
    pub context_limit: String,
    pub usage: Option<u64>,
    pub status: status::View,
    resources: status::Resources,
}

impl Default for Ui {
    fn default() -> Self {
        Self {
            #[cfg(feature = "native")]
            git: None,
            files: vec![],
            models: vec![],
            attachments: vec![],
            attachment_view: Default::default(),
            #[cfg(feature = "native")]
            workspace_dir: None,
            suggestions: vec![],
            completion: None,
            speech_hint: None,
            model_picker: None,
            mention: None,
            model_props: None,
            model_chart: None,
            ghost: String::new(),
            editor_text: String::new(),
            editor_cursor: 0,
            show_scenery: true,
            width: 960.,
            height: 760.,
            dark: true,
            reduced: false,
            collapsed: false,
            sidebar: 252.,
            row_menu: None,
            row_menu_ring: false,
            hovered_session: None,
            project: String::new(),
            model: String::new(),
            context_label: String::new(),
            context_limit: String::new(),
            available_models: vec![],
            permission: "仅文本".into(),
            search: Default::default(),
            #[cfg(feature = "native")]
            reading_search: Default::default(),
            selected_search: 0,
            search_kind: 0,
            settings_page: 0,
            search_menu: None,
            project_filter: false,
            current: String::new(),
            sessions: Vec::new(),
            panel: None,
            overview: true,
            #[cfg(feature = "native")]
            drafts: Default::default(),
            stream_height: 592.,
            draft_room: 264.,
            draft_rise: 0.,
            probe_appearance: false,
            #[cfg(feature = "native")]
            copying: None,
            #[cfg(feature = "native")]
            feedback: Default::default(),
            project_closed: false,
            loose_closed: false,
            resizing: false,
            last_title: String::new(),
            usage: None,
            status: Default::default(),
            resources: Default::default(),
        }
    }
}

impl Ui {
    pub fn bind(&mut self, msg: &Value) {
        if let Some(n) = msg["usageToday"].as_u64() {
            self.usage = Some(n);
        }
        if msg.get("resources").is_some() || msg.get("memoryPercent").is_some() {
            self.resources.update(&msg["resources"]);
        }
        if let Some(id) = msg["binding"]["root"].as_str()
            && self.current != id
        {
            self.row_menu = None;
            self.hovered_session = None;
            self.status = Default::default();
            if matches!(self.panel, Some(Panel::Usage | Panel::Context)) {
                self.panel = None;
            }
            self.attachments.clear();
            dock::files_root_changed(&mut self.attachment_view);
            self.suggestions.clear();
            self.completion = None;
            self.model_picker = None;
            self.mention = None;
            self.model_props = None;
            self.model_chart = None;
            self.ghost.clear();
            self.last_title.clear();
            #[cfg(feature = "native")]
            {
                self.feedback.clear();
                self.copying = None;
            }
            id.clone_into(&mut self.current);
        }
        if let Some(status) = msg.get("status") {
            self.status.update(status);
        }
        #[cfg(feature = "native")]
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
            #[cfg(feature = "native")]
            {
                self.workspace_dir = Some(v.into());
            }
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
        if self.live.is_client() {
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
    pub(crate) fn conversation_width(&self) -> f32 {
        let width = self.ui.stage();
        #[cfg(feature = "native")]
        if crate::live::side::showing(self) && !crate::live::side::compact(self) {
            return width - crate::live::side::width(self);
        }
        #[cfg(feature = "native")]
        {
            let docked = crate::live::links::docked_width(self);
            if docked > 0. {
                return (width - docked).max(0.);
            }
        }
        width
    }
    pub(crate) fn conversation_inset(&self) -> f32 {
        let width = self.conversation_width();
        ((width - 820.) * 0.5).max(if self.ui.width <= 600. { 12. } else { 24. })
    }
    pub fn column_width(&self) -> f32 {
        let stage = self.conversation_width();
        let pad = if self.ui.width <= 600. { 10. } else { 20. };
        (stage.min(776.) - 2. * pad).max(0.)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Panel {
    Search,
    #[cfg(feature = "native")]
    ReadingSearch,
    Settings,
    Project,
    Models,
    Agents,
    Resources,
    Usage,
    Context,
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
    fn default_sidebar(width: f32) -> f32 {
        (2. * (width * 0.183 / 2.).round()).clamp(252., 286.)
    }
    fn maximum(&self) -> f32 {
        (self.width - 512.).clamp(216., 440.)
    }
    fn title(&self) -> &str {
        self.sessions
            .iter()
            .find(|item| item.id == self.current)
            .map(|item| item.title.as_str())
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(&self.last_title)
    }
}

fn toggle_sidebar(s: &mut State, tx: &mut Tx) {
    let ui = &mut s.ui;
    ui.row_menu = None;
    ui.hovered_session = None;
    ui.collapsed = !ui.collapsed;
    if ui.width <= 850. && !ui.modal() {
        if !ui.collapsed {
            tx.focus("sidebar", false);
        } else if !s.read_only && !s.show_approval {
            tx.focus("editor", false);
        }
    }
}

fn open(s: &mut State, panel: Panel, tx: &mut Tx) {
    if s.ui.width <= 850. && !matches!(panel, Panel::Resources | Panel::Usage | Panel::Context) {
        s.ui.collapsed = true;
    }
    if s.ui.panel == Some(panel) {
        close(s, tx);
        return;
    }
    #[cfg(feature = "native")]
    if s.ui.panel == Some(Panel::ReadingSearch) {
        panels::reading_search::cancel(s, tx);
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
    if matches!(panel, Panel::Resources | Panel::Usage | Panel::Context) {
        let ring = keep_ring(tx);
        s.ui.status.return_ring = ring;
        tx.focus("status-close", ring);
    }
    if matches!(panel, Panel::Models | Panel::Agents) {
        tx.focus("catalog-search", false);
    }
    if panel == Panel::Explore {
        let ring = keep_ring(tx);
        tx.focus("explore-return", ring);
    }
    if panel == Panel::Drawer {
        s.ui.overview = false;
    }
}

pub(crate) fn show_usage(s: &mut State, tx: &mut Tx) {
    if s.ui.panel != Some(Panel::Usage) {
        s.ui.status.begin(true);
        open(s, Panel::Usage, tx);
    }
}

pub(crate) fn show_context(s: &mut State, tx: &mut Tx) {
    s.ui.status.begin(false);
    open(s, Panel::Context, tx);
}

pub(crate) fn context_open(s: &State) -> bool {
    s.ui.panel == Some(Panel::Context)
}

pub(super) fn show_provider(s: &mut State, tx: &mut Tx) {
    open(s, Panel::Settings, tx);
    s.ui.settings_page = 3;
}

fn close(s: &mut State, tx: &mut Tx) {
    #[cfg(feature = "native")]
    if s.ui.panel == Some(Panel::ReadingSearch) {
        return panels::reading_search::cancel(s, tx);
    }
    #[cfg(feature = "native")]
    setup::leave(s);
    let ring = restore_ring(tx, s.ui.status.return_ring);
    match s.ui.panel.take() {
        Some(Panel::Resources) => return tx.focus("memoryTrigger", ring),
        Some(Panel::Usage) if !s.ui.status.from_editor() => return tx.focus("usageTrigger", ring),
        Some(Panel::Context) => return tx.focus("contextTrigger", ring),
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

#[cfg(feature = "native")]
pub(crate) fn reading_return_focus<'a>(s: &State, tx: &'a Tx) -> Option<&'a str> {
    if tx.focus_within("global-search") || tx.focus_within("reading-search") {
        Some(if s.read_only { "stream" } else { "editor" })
    } else {
        tx.focused()
    }
}

#[cfg(feature = "native")]
fn reading_chord(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    let m = event.mods;
    if m.alt
        && !m.ctrl
        && !m.shift
        && !m.logo
        && (matches!(event.key, Key::Command('/'))
            || matches!(&event.key, Key::Text(t) if t == "/")
            || tx.key_base() == Some('/')
            || tx.physical_key() == Some(rune::PhysicalKeyCode::Slash))
    {
        if !tx.key_repeat() && !s.draft.is_composing() {
            panels::reading_search::start(s, tx);
        }
        true
    } else {
        false
    }
}

pub(super) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if s.draft.is_composing() || s.ui.search.is_composing() {
        return false;
    }
    if dock::files_key(s, event, tx) {
        return true;
    }
    #[cfg(feature = "native")]
    if (event.key == Key::Escape && crate::dock::paste::key(s, event, tx))
        || crate::live::surface::panel_key(s, event, tx)
        || crate::live::surface::rich_key(s, event, tx)
    {
        return true;
    }
    if event.mods == rune::Mods::ALT
        && (matches!(event.key, Key::Command('l' | 'L'))
            || matches!(&event.key, Key::Text(t) if t.eq_ignore_ascii_case("l")))
    {
        if !tx.key_repeat() {
            s.ui.probe_appearance = true;
            tx.request_urgent_frame();
        }
        return true;
    }
    #[cfg(feature = "native")]
    if crate::live::links::key(s, event, tx) {
        return true;
    }
    #[cfg(feature = "native")]
    if crate::live::side::key(s, event, tx) {
        return true;
    }
    #[cfg(feature = "native")]
    {
        if reading_chord(s, event, tx) {
            return true;
        }
        if reading_key(s, event, tx) {
            return true;
        }
        if s.ui.panel == Some(Panel::ReadingSearch) && event.key == Key::Escape {
            return false;
        }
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
            toggle_sidebar(s, tx);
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
            'b' => toggle_sidebar(s, tx),
            'k' => {
                if s.ui.panel == Some(Panel::Search) {
                    s.ui.search_menu = None;
                    tx.focus("search-field", false);
                    tx.select_all_text("search-field");
                } else {
                    #[cfg(feature = "native")]
                    if s.ui.panel == Some(Panel::ReadingSearch) {
                        panels::reading_search::cancel(s, tx);
                    }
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
        .focus_ring(1.5, -2., p.glass_focus)
        .hover(p.hover)
        .press(p.picked)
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
    if s.live.is_client() {
        return s.live.note().or_else(|| s.controls.editor.notice());
    }
    #[cfg(feature = "native")]
    if s.live.is_demo() {
        return Some(if !s.live.attached() {
            "正在连接本地 OMP…"
        } else if s.live.is_blocked() {
            "仅支持普通文本，不能发送本地命令或文件引用"
        } else if s.live.is_local() {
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
fn workspace(s: &State, p: Palette, reduced_transparency: bool) -> El {
    let view = col().key("conversation").h_full().min_w(0.).grow(1.);
    #[cfg(feature = "native")]
    let view = crate::live::surface::pause_bar(s, view);
    let w = s.column_width();
    let mut draft = col()
        .key("draft-slot")
        .frame_motion(Anim::INSTANT)
        .w(w)
        .max_w_frac(1.)
        .on_layout_tx(|s: &mut State, rect, tx| {
            let space = if s.welcome() {
                s.ui.height - 30. - rect[1] - rect[3] + s.ui.draft_rise
            } else {
                rect[1] + s.ui.draft_rise - 44. - 48.
            };
            let room = 26. + space.max(0.);
            if (room - s.ui.draft_room).abs() > 0.01 {
                s.ui.draft_room = room;
            } else {
                tx.live_only();
            }
        });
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
    let pad = if s.ui.width <= 600. { 10. } else { 14. };
    if s.welcome() {
        // 定稿先按 1/64 px 向下取整画布的宽高，再平分剩余的布局单位。
        let layout = |px: f32| (px * 64.).floor() / 64.;
        let size = layout(
            (s.ui.height * 0.34)
                .min(282.)
                .min((s.conversation_width() - 32.).max(0.) * 0.72),
        );
        let hero = s.scenery.sculpture(size, s.ui.dark, s.ui.reduced);
        let word = text("omp-bot")
            .color(p.secondary)
            .font(crate::skin::font(16., 500.).lh(24.).tracking(2.08))
            .mt(-12.);
        if s.welcome_list() {
            // 保持编辑器的父节点和序号。候选需要完整行高，不能让锚点向下挤进光标。
            let opacity = if s.ui.height < 700. { 0. } else { 1. };
            return view
                .items_center()
                .pt(8.)
                .pb(pad)
                .child(hero.opacity(opacity))
                .child(word.opacity(opacity))
                .child(draft.grow(1.).justify_end());
        }
        let padding = (s.ui.height * 0.15).clamp(52., 136.);
        let base = 85. + pad + if s.ui.status.show_location() { 42. } else { 0. };
        if setup || s.show_approval || note(s).is_some() {
            return view
                .center()
                .pt(8.)
                .pb(padding)
                .child(hero)
                .child(word)
                .child(draft.mt(12.).mb(-s.ui.draft_rise));
        }
        // 只按单行高度定位首屏。编辑框的父节点必须覆盖展开后的点击区域。
        let hero_height = layout(size * 264. / 540.);
        let free = s.ui.height - 44. - 30. - 8. - padding - hero_height - 24. - base;
        let hero = hero.h(hero_height);
        return view
            .items_center()
            .pt(8. + layout(free.max(0.) * 0.5))
            .child(hero)
            .child(word)
            .child(draft.mt(12.));
    }
    let reading = conversation::messages(s, reduced_transparency).on_layout_tx(|s: &mut State, rect, tx| {
        if (s.ui.stream_height - rect[3]).abs() > 0.01 {
            s.ui.stream_height = rect[3];
        } else {
            tx.live_only();
        }
    });
    let content = view.items_center().pb(pad).child(reading);
    #[cfg(feature = "native")]
    let content = if !s.live.is_client() && let Some(strip) = s.live.agents.strip() {
        content.child(strip)
    } else {
        content
    };
    content.child(draft)
}

pub(super) fn view(s: &State, cx: &mut Cx<State>) -> El {
    let (width, height) = cx.window_size();
    let reduced = cx.is_reduced_motion();
    let dark = if s.ui.probe_appearance {
        cx.system_dark()
    } else {
        s.ui.dark
    };
    let p = palette(dark);
    let explore = s.ui.panel == Some(Panel::Explore);
    let show_scenery = s.ui.show_scenery || explore;
    s.scenery
        .focused(cx.window_focused() && (show_scenery || s.welcome()));
    let backdrop = if show_scenery {
        s.scenery
            .backdrop(width, height, dark, s.welcome(), reduced, explore)
    } else {
        s.scenery.plain(dark, reduced, s.welcome());
        el().inert()
    };
    let mut root = col()
        .key("workbench")
        .w_full()
        .h_full()
        .fill(p.stock)
        .child(backdrop);
    // on_layout 在绘制后才回写。尺寸和系统偏好须在本帧绘制前一起提交。
    if s.ui.probe_appearance || (s.ui.width, s.ui.height, s.ui.reduced) != (width, height, reduced) {
        root = root.child(
            el().key("window-environment")
                .absolute(0., 0.)
                .inert()
                .transition(rune::Transition::none())
                .on_mount(move |s: &mut State, _| {
                    let ui = &mut s.ui;
                    if (ui.width <= 850.) != (width <= 850.) {
                        ui.collapsed = width <= 850.;
                    }
                    if !ui.resizing && ui.sidebar == Ui::default_sidebar(ui.width) {
                        ui.sidebar = Ui::default_sidebar(width);
                    }
                    ui.width = width;
                    ui.height = height;
                    ui.reduced = reduced;
                    ui.dark = dark;
                    ui.probe_appearance = false;
                }),
        );
    }
    if explore {
        return root.child(panels::explore(s, p, cx.is_maximized()));
    }
    #[cfg(feature = "native")]
    {
        root = root.on_key_preview(|s: &mut State, ev, tx| {
            reading_chord(s, ev, tx) || conversation::composer_reading_key(s, ev, tx)
        });
    }
    if show_scenery {
        let scrim = if dark {
            Color::srgb(0x12141a).alpha(0.66)
        } else {
            Color::srgb(0xf6eee2).alpha(0.61)
        };
        root = root
            .child(el().absolute(0., 0.).w_full().h_full().fill(scrim).inert())
            .child(
                s.scenery
                    .receptive(el().absolute(0., 44.).size(width, (height - 74.).max(0.))),
            );
    }
    let narrow = s.ui.width <= 850.;
    // 窗口偏好和侧栏会增减同级节点。正文焦点路径不能依赖它们的序号。
    let mut columns = row().key("workspace-columns").w_full().h_full();
    if !narrow {
        columns = columns.child(sidebar::rail(s, p));
    }
    // 与顶部阅读栏、链接提示栏和流/输入区同帧切换位置，避免收起阅读栏后正文滞留竖向偏移。
    let mut area = row()
        .key("body")
        .frame_motion(Anim::INSTANT)
        .grow(1.)
        .shrink()
        .min_h(0.)
        .w_full();
    let work = workspace(s, p, cx.system_reduced_transparency());
    #[cfg(feature = "native")]
    let work = if crate::live::side::showing(s) && crate::live::side::compact(s) {
        work.inert().opacity(0.)
    } else {
        work
    };
    area = area.child(work);
    #[cfg(feature = "native")]
    if crate::live::side::showing(s) {
        let side = crate::live::side::drawer(s, p);
        area = area.child(if crate::live::side::compact(s) {
            side.absolute(0., 0.)
        } else {
            side
        });
    }
    #[cfg(feature = "native")]
    if !s.live.is_client()
        && !s.live.agents.is_empty()
        && let Some(pane) = crate::live::agents::drawer(s)
    {
        area = area.child(pane.key("drawer"));
    }
    if !narrow && !s.ui.collapsed {
        area = area.child(sidebar::divider(s, p));
    }
    #[cfg(feature = "native")]
    if crate::live::side::overviewing(s) {
        area = area.child(panels::side_overview(s, p));
    } else if s.live.is_client()
        && !crate::live::side::enabled(s)
        && !s.welcome()
        && s.ui.overview
        && !s.has_page()
    {
        area = area.child(panels::overview(s, p));
    }
    if narrow && !s.ui.collapsed {
        area = area
            .child(
                el().key("dismiss-sidebar")
                    .transition(rune::Transition::none())
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .cursor(Cursor::Default)
                    .on_press(toggle_sidebar),
            )
            .child(sidebar::rail(s, p));
    }
    let stage = col()
        .key("workspace-stage")
        .grow(1.)
        .shrink()
        .min_w(0.)
        .h_full()
        .pb(30.)
        .child(chrome::titlebar(s, p));
    #[cfg(feature = "native")]
    let (stage, docked_drawer, overlay_drawer) = {
        use crate::live::links::{self, Placement};
        let stage = stage.children(panels::reading_search::header(s, p));
        match links::panel(s) {
            Some(Placement::Header(hints)) => (stage.child(hints), None, None),
            Some(Placement::Docked(reader)) => (stage, Some(reader), None),
            Some(Placement::Overlay(reader)) => (stage, None, Some(reader)),
            None => (stage, None, None),
        }
    };
    let main = col()
        .key("workspace-main")
        .grow(1.)
        .shrink()
        .min_w(0.)
        .h_full()
        .child(columns.child(stage.child(area)))
        .child(status::bar(s, p).absolute(0., (height - 30.).max(0.)));
    #[cfg(feature = "native")]
    let frame = row()
        .key("workspace-frame")
        .w_full()
        .h_full()
        .child(main)
        .children(docked_drawer);
    #[cfg(not(feature = "native"))]
    let frame = row().key("workspace-frame").w_full().h_full().child(main);
    root = root.child(frame);
    #[cfg(feature = "native")]
    if let Some(drawer) = overlay_drawer {
        root = root.child(drawer);
    }
    root = root
        .child(
            chrome::win_buttons(s, p, cx.is_maximized()).absolute(s.ui.width - caption_span(s), 0.),
        )
        .child(chrome::beam(s, p));
    let overlay = s.ui.panel;
    #[cfg(feature = "native")]
    let overlay = overlay.filter(|_| !panels::reading_search::preview(s));
    if let Some(panel) = overlay {
        root = root.child(panels::view(s, p, panel));
    } else if !s.ui.collapsed {
        root = sidebar::overlay(s, p, root);
    }
    if let Some(overlay) = dock::files_overlay(s) {
        root = root.child(overlay);
    }
    root
}

#[cfg(all(test, feature = "native", feature = "snapshot"))]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    fn test_runtime() -> Runtime<State> {
        let state = State {
            sample: serde_json::json!({
                "question": "阅读测试提问",
                "answer": "阅读测试回答"
            }),
            ..State::default()
        };
        let mut rt = Runtime::new(state, crate::view, (960., 760.), Env::new(true, 1.));
        rt.set_system_reduced_motion(false);
        rt.frame(0.);
        for _ in 0..4 {
            rt.frame(1. / 60.);
        }
        rt
    }

    fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
        rt.presented(key)
            .unwrap_or_else(|| panic!("missing element {key:?}"))
            .0
    }

    #[test]
    fn reading_header_dismissal_snaps_body_stream_and_composer() {
        let mut rt = test_runtime();
        let origin_body = rect(&rt, "body");
        let origin_stream = rect(&rt, "stream");
        let origin_composer = rect(&rt, "composer");
        assert_eq!(origin_body[1], 44.);
        assert_eq!(origin_stream[1], 44.);

        // 打开阅读栏后，body、stream 和 composer 下移 44 px。
        rt.update(|s, tx| panels::reading_search::start(s, tx));
        for _ in 0..4 {
            rt.frame(1. / 60.);
        }
        assert!(rt.presented("reading-top").is_some());
        assert_eq!(rect(&rt, "body")[1], 88.);
        assert_eq!(rect(&rt, "stream")[1], 88.);

        // 与 conversation::bottom 点击路径一致：非 instant 事务内收起阅读栏。
        rt.update(|s, tx| {
            invalidate_reading(&mut s.ui);
            tx.scroll_to_bottom_instant("stream");
        });
        rt.frame(1. / 60.);
        assert!(rt.find("reading-top").is_none());
        assert_eq!(rect(&rt, "body"), origin_body);
        assert_eq!(rect(&rt, "stream"), origin_stream);
        assert_eq!(rect(&rt, "composer"), origin_composer);

        // 在约 117 ms（reading55 复现时刻）同样保持零残差。
        for _ in 0..6 {
            rt.frame(1. / 60.);
        }
        assert_eq!(rect(&rt, "body"), origin_body);
        assert_eq!(rect(&rt, "stream"), origin_stream);
        assert_eq!(rect(&rt, "composer"), origin_composer);
    }

    #[test]
    fn sidebar_collapse_stays_animated_with_instant_body() {
        let mut rt = test_runtime();
        let initial_sidebar = rect(&rt, "sidebar")[2];
        assert_eq!(initial_sidebar, 252.);
        assert_eq!(rect(&rt, "body")[0], initial_sidebar);

        rt.update(|s, tx| toggle_sidebar(s, tx));
        rt.frame(0.05);
        let mid_sidebar = rect(&rt, "sidebar")[2];
        assert!(
            mid_sidebar > 1. && mid_sidebar < initial_sidebar - 1.,
            "sidebar should still animate horizontally, got {mid_sidebar}"
        );
        assert!(
            (rect(&rt, "body")[0] - mid_sidebar).abs() < 0.01,
            "body should track animated sidebar width"
        );

        for _ in 0..30 {
            rt.frame(1. / 60.);
        }
        assert_eq!(rect(&rt, "sidebar")[2], 0.);
        assert_eq!(rect(&rt, "body")[0], 0.);
    }
}
