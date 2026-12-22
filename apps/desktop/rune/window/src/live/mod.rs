//! 原生实测入口。只在命令行明确指定时创建窗口，驱动使用本次启动的匿名管道。
pub(crate) mod agents;
mod composer;
#[cfg(feature = "test-harness")]
mod guide;
#[cfg(feature = "snapshot")]
mod headless;
#[cfg(feature = "snapshot")]
mod history;
mod ime;
pub(crate) mod links;
#[cfg(feature = "test-harness")]
mod meter;
#[cfg(all(test, feature = "snapshot"))]
mod parity;
pub(crate) mod queue;
mod reveal;
pub(crate) mod side;
pub(crate) mod surface;
pub(crate) mod viewport;
mod webview;
use crate::{Intent, State, view};
use rune::{App, AppHandle, AppSpec, TextEdit, Tx, WindowSpec};
use serde_json::{Value, json};
#[cfg(feature = "test-harness")]
use std::collections::HashMap;
use std::{io, thread, time::Instant};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Origin {
    #[default]
    Harness,
    Client,
    Demo {
        local: bool,
        blocked: bool,
    },
    Local,
}

impl Origin {
    fn from_env(client: bool, demo: bool, local: bool) -> Self {
        if client {
            Self::Client
        } else if demo {
            Self::Demo {
                local,
                blocked: false,
            }
        } else if local {
            Self::Local
        } else {
            Self::Harness
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum PendingReply {
    #[default]
    Idle,
    Awaiting,
    EditWaiting,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum StartupReveal {
    #[default]
    Pending,
    Shown,
}

/// Live-mode surface metadata extracted from the mounted TSP tree, replacing `State.sample`.
#[derive(Clone, Debug, Default)]
pub(super) struct LiveMeta {
    pub(super) actions: std::collections::HashMap<String, String>,
    pub(super) stop_blocked: bool,
    pub(super) model_blocked: bool,
    pub(super) model_effort: Option<String>,
    pub(super) approval_name: Option<String>,
    pub(super) approval_file: Option<String>,
    pub(super) approval_prompt: Option<String>,
}

#[derive(Default)]
pub(super) struct Session {
    pub(super) origin: Origin,
    #[cfg(windows)]
    pub(super) window: Option<(AppHandle<State>, rune::WindowHandle)>,
    pub(crate) setup: Option<crate::shell::setup::Setup>,
    notice: String,
    #[cfg(feature = "test-harness")]
    pub(super) guide: Option<guide::Guide>,
    pub(crate) agents: agents::Agents,
    pub(crate) queue: queue::View,
    pub(crate) side: side::View,
    pub(crate) links: links::View,
    key: &'static str,
    tag: u64,
    pub(super) binding: Value,
    pub(super) surface: Value,
    pub(super) editor: Value,
    pub(super) meta: LiveMeta,
    pending: PendingReply,
    refused_edit: Option<String>,
    completing: Option<composer::Pending>,
    timeline: surface::Timeline,
    tree: crate::mounted::Surface,
    #[cfg(feature = "snapshot")]
    history: history::History,
    viewport: viewport::Viewport,
    #[cfg(feature = "test-harness")]
    pub(super) resources: crate::resource::Resources,
    #[cfg(feature = "test-harness")]
    parked: HashMap<String, surface::Timeline>,
    /// 主窗口是否已经按启动契约显示过。只决定首次开窗，不参与会话或输入归属。
    startup: StartupReveal,
}

impl Session {
    pub(super) fn is_client(&self) -> bool {
        matches!(self.origin, Origin::Client)
    }

    pub(super) fn is_demo(&self) -> bool {
        matches!(self.origin, Origin::Demo { .. })
    }

    pub(super) fn is_local(&self) -> bool {
        matches!(self.origin, Origin::Local | Origin::Demo { local: true, .. })
    }

    pub(super) fn is_blocked(&self) -> bool {
        matches!(
            self.origin,
            Origin::Demo { blocked: true, .. }
        )
    }

    pub(super) fn set_blocked(&mut self, next: bool) {
        if let Origin::Demo { blocked, .. } = &mut self.origin {
            *blocked = next;
        }
    }

    pub(super) fn is_awaiting(&self) -> bool {
        matches!(self.pending, PendingReply::Awaiting)
    }

    pub(super) fn is_edit_waiting(&self) -> bool {
        matches!(self.pending, PendingReply::EditWaiting)
    }

    pub(super) fn is_waiting(&self) -> bool {
        !matches!(self.pending, PendingReply::Idle)
    }

    pub(super) fn set_awaiting(&mut self) {
        self.pending = PendingReply::Awaiting;
    }

    pub(super) fn set_edit_waiting(&mut self) {
        self.pending = PendingReply::EditWaiting;
    }

    pub(super) fn clear_waiting(&mut self) {
        self.pending = PendingReply::Idle;
    }

    pub(super) fn clear_awaiting(&mut self) {
        if self.is_awaiting() {
            self.pending = PendingReply::Idle;
        }
    }

    pub(super) fn clear_edit_waiting(&mut self) {
        if self.is_edit_waiting() {
            self.pending = PendingReply::Idle;
        }
    }

    pub(super) fn is_revealed(&self) -> bool {
        matches!(self.startup, StartupReveal::Shown)
    }

    pub(super) fn mark_revealed(&mut self) {
        self.startup = StartupReveal::Shown;
    }

    pub(super) fn has_guide(&self) -> bool {
        #[cfg(feature = "test-harness")]
        {
            self.guide.is_some()
        }
        #[cfg(not(feature = "test-harness"))]
        {
            false
        }
    }

    pub(super) fn clear_guide(&mut self) {
        #[cfg(feature = "test-harness")]
        {
            self.guide = None;
        }
    }

    pub(super) fn has_resources(&self) -> bool {
        #[cfg(feature = "test-harness")]
        {
            !self.resources.is_empty()
        }
        #[cfg(not(feature = "test-harness"))]
        {
            false
        }
    }

    pub(super) fn notify(&mut self, note: &str) {
        note.clone_into(&mut self.notice);
    }

    pub(super) fn search(&self, query: &str) -> Option<(String, String)> {
        self.timeline.search(query)
    }

    pub(super) fn empty(&self) -> bool {
        self.timeline.empty()
    }

    pub(super) fn note(&self) -> Option<&str> {
        if self.tree.suspended {
            Some("会话已暂停，等待 OMP 恢复。")
        } else if !self.notice.is_empty() {
            Some(&self.notice)
        } else if self.attached() {
            None
        } else {
            Some("正在连接本地 OMP…")
        }
    }

    pub(super) fn attached(&self) -> bool {
        self.binding.is_object()
    }
}

pub(super) fn seconds(time: Instant) -> f64 {
    #[cfg(feature = "test-harness")]
    {
        meter::seconds(time)
    }
    #[cfg(not(feature = "test-harness"))]
    {
        static ZERO: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
        let origin = *ZERO.get_or_init(Instant::now);
        if time >= origin {
            (time - origin).as_secs_f64()
        } else {
            -(origin - time).as_secs_f64()
        }
    }
}

pub(crate) fn can_open_history(s: &State) -> bool {
    let tree = &s.live.tree;
    let model_open = tree.nodes.values().any(|node| {
        node.data["k"] == "picker" && node.data["p"]["noun"] == "models" && tree.visible(node)
    });
    let hotkeys_open = tree.nodes.values().any(|node| {
        node.data["k"] == "overlay"
            && node.data["p"]["role"] == "omp.overlay.hotkeys"
            && tree.visible(node)
    });
    let history_open = tree.nodes.values().any(|node| {
        node.data["k"] == "picker" && node.data["p"]["noun"] == "prompts" && tree.visible(node)
    });
    let has_editor = tree.nodes.values().any(|node| {
        node.data["k"] == "editor" && node.data["p"]["sendable"] == true && tree.interactive(node)
    });
    s.live.is_client()
        && !s.read_only
        && !s.live.is_waiting()
        && s.intent.is_none()
        && !s.live.has_guide()
        && s.live.binding["window"] == s.live.key
        && s.live.binding["approval"]
            .as_str()
            .is_none_or(str::is_empty)
        && !s.show_approval
        && !s.ui.modal()
        && s.ui.search_menu.is_none()
        && s.ui.model_picker.is_none()
        && !crate::dock::menu_open(s)
        && !(s.ui.width <= 850. && !s.ui.collapsed)
        && !crate::controls::stopping(s)
        && !s.draft.is_composing()
        && !s.ui.search.is_composing()
        && !s.controls.filter.is_composing()
        && tree.last.is_some()
        && !tree.suspended
        && !tree.blocking_panel()
        && !s.live.editor.is_null()
        && !model_open
        && !hotkeys_open
        && !history_open
        && has_editor
}

pub(crate) fn emit(event: Value) {
    let mut out = io::stdout().lock();
    let _ = omp_protocol::ipc::write_json_line(&mut out, &event);
}

fn emit_error(message: &str) {
    emit(json!({"kind":"error","message":message}));
}

pub(crate) fn reading_input(s: &State, tx: &Tx, action: &'static str) {
    if !s.live.is_client()
        && let Some(stamp) = tx.input_time()
    {
        emit(
            json!({"kind":"reading-key","window":s.live.key,"tag":s.live.tag,
            "action":action,"t":seconds(stamp),"repeat":tx.key_repeat()}),
        );
    }
}

pub(crate) fn reading_scroll(s: &mut State, offset: f32) {
    #[cfg(feature = "snapshot")]
    if !s.live.is_client() {
        s.live.history.offset = Some(offset);
    }
    #[cfg(not(feature = "snapshot"))]
    let _ = (s, offset);
}

fn react(s: &mut State, _time: f64, tx: &mut Tx) -> bool {
    viewport::poll(s, tx.window_visible());
    let copied =
        s.ui.copying
            .as_ref()
            .is_some_and(|(_, due)| tx.clock() >= *due);
    if copied {
        s.ui.copying = None;
    }
    surface::poll_reading(s);
    #[cfg(feature = "snapshot")]
    let history_changed = history::tick(s, tx);
    #[cfg(not(feature = "snapshot"))]
    let history_changed = false;
    let changed = history_changed
        | crate::shell::poll_reading(s, tx)
        | (s.live.is_client() && s.scenery.tick(tx))
        | crate::dock::completion_tick(s, tx)
        | links::sync(s)
        | links::sync_webview(s, tx.window_visible())
        | copied;
    if s.live.is_waiting() || s.read_only {
        return changed;
    }
    crate::dock::close_unclaimed_picker(s);
    if s.live
        .refused_edit
        .as_ref()
        .is_some_and(|text| text != &s.draft.text)
    {
        s.live.refused_edit = None;
    }
    if let Some(event) = composer::edit_event(s) {
        s.live.set_edit_waiting();
        emit(
            json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,"binding":s.live.binding,
            "event":event,"t":seconds(Instant::now())}),
        );
    } else if let Some(intent) = s.intent.as_ref() {
        let editor_action = composer::targets_editor(s, intent);
        if editor_action {
            if s.draft.is_composing()
                || !s.ui.attachments.is_empty()
                || s.show_approval
                || s.ui.modal()
                || s.draft.anchor != s.draft.focus
                || s.ui.editor_text != s.draft.text
                || s.draft
                    .text
                    .get(..s.draft.focus)
                    .map(|prefix| prefix.encode_utf16().count())
                    != Some(s.ui.editor_cursor)
            {
                s.intent = None;
                return true;
            }
            s.live.completing = Some(composer::Pending::capture(s));
        }
        if matches!(
            intent,
            Intent::Queue(queue::Action::Dequeue | queue::Action::Clear)
        ) {
            s.live.completing = Some(composer::Pending::capture(s));
        }
        let event = match intent {
            Intent::Panel(panel) => panel.event(&s.live.tree.id),
            Intent::Queue(action) => {
                json!({"ev":"queue","sf":s.live.surface,"action":action.request()})
            }
            Intent::Usage(_) => json!({"ev":"usage","sf":s.live.surface,"action":{}}),
            Intent::Side(action) => {
                json!({"ev":"side","sf":s.live.surface,"action":action.request()})
            }
            Intent::Paste(action) => json!({"ev":"paste","sf":s.live.surface,
                "id":s.live.paste_editor(),"action":action.request()}),
            Intent::Messages { before, limit } => json!({"ev":"messages","sf":s.live.surface,
                "action":{"cursor":before,"limit":limit}}),
            Intent::Raw(raw) => json!({"ev":"raw","sf":s.live.surface,"raw":raw}),
            Intent::Action(act, id) => json!({"ev":"action","sf":s.live.surface,"id":id,"act":act}),
            Intent::ActionValue(act, id, value) => {
                json!({"ev":"action","sf":s.live.surface,"id":id,"act":act,"value":value})
            }
            Intent::Activate(id, item) => {
                json!({"ev":"activate","sf":s.live.surface,"id":id,"item":item})
            }
            Intent::Complete(id, item) => {
                json!({"ev":"select","sf":s.live.surface,"id":id,"item":item})
            }
            Intent::SendWithFiles(text, _) | Intent::Send(text) => {
                json!({"ev":"send","sf":s.live.surface,"id":s.live.editor,"text":text})
            }
        };
        s.live.set_awaiting();
        let mut outbound = json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,
            "binding":s.live.binding,"event":event,"t":seconds(Instant::now())});
        if editor_action {
            let ghost = s
                .live
                .editor
                .as_str()
                .and_then(|id| s.live.tree.nodes.get(id))
                .and_then(|node| node.data["p"]["ghost"].as_str())
                .unwrap_or_default();
            outbound["composer"] = json!({"id":s.live.editor,"text":s.ui.editor_text,
                "cursor":s.ui.editor_cursor,"ghost":ghost});
        }
        let files = match intent {
            Intent::SendWithFiles(_, files) => files.as_slice(),
            Intent::Side(action) => action.files(),
            _ => &[],
        };
        if !files.is_empty() {
            outbound["files"] = json!(files);
            if matches!(intent, Intent::SendWithFiles(..)) {
                outbound["file_slots"] = crate::dock::file_slots(s).clone();
            }
        }
        emit(outbound);
    }
    changed
}

fn app(name: &'static str, title: &'static str) -> App<State> {
    let client = std::env::var_os("OMP_CLIENT").is_some();
    let demo = !client && std::env::var_os("OMP_DEMO").is_some();
    let local = std::env::var_os("OMP_LOCAL").is_some();
    let mut spec = AppSpec::without_init(title, (960.0, 760.0), view);
    spec.poll = Some(react);
    spec.setup = Some(surface::setup_rich);
    // 真实窗口及仪表走同一套阅读快捷键。
    spec.on_key = Some(|s, key, tx| {
        if crate::shell::key(s, key, tx) || (s.live.is_client() && queue::key(s, key, tx)) {
            return true;
        }
        s.live.is_client()
            && key.key == rune::Key::Escape
            && !crate::dock::menu_open(s)
            && !s.show_approval
            && !s.live.has_guide()
            && crate::controls::editor_key(s, key, tx)
    });
    let app = crate::skin::app(spec, move || State {
        live: Session {
            key: name,
            origin: Origin::from_env(client, demo, local),
            ..Default::default()
        },
        read_only: client || demo || name != "main",
        ..Default::default()
    })
    .args([])
    .keep_running()
    .on_quit(|s, _| links::close_webview(s))
    .on_close(|s, _| {
        links::close_webview(s);
        emit(json!({"kind":"closed","window":s.live.key}));
    });
    if client {
        #[cfg(windows)]
        let app = {
            let handle = app.handle();
            app.on_window(move |window| {
                let pair = (handle.clone(), window.clone());
                handle.update(move |s, _| s.live.window = Some(pair));
            })
        };
        app.titlebar(rune::Titlebar::new(44.).controls(false))
    } else {
        #[cfg(feature = "test-harness")]
        {
            meter::attach(app, name)
        }
        #[cfg(not(feature = "test-harness"))]
        {
            app
        }
    }
}

fn handle_bind_or_patch(s: &mut State, tx: &mut Tx, message: Value) {
    if message["op"] == "bind" || message["binding"] != s.live.binding {
        s.live.viewport = Default::default();
    }
    let restore_focus = s.read_only || s.show_approval || surface::editor_blocked(s);
    let approving = s.show_approval;
    let readonly = s.read_only;
    let Ok(targets) = surface::bind(s, &message) else {
        s.read_only = true;
        s.intent = None;
        s.live.clear_waiting();
        s.live.completing = None;
        viewport::lost(s, &message);
        crate::dock::paste::reconcile(s);
        crate::dock::dismiss(s, tx);
        return;
    };
    if let Some(data) = message.get("queue") {
        queue::snapshot(s, tx, data);
    }
    if let Some(data) = message.get("side") {
        side::snapshot(s, tx, data);
    }
    crate::dock::files_bind(s, tx, &message);
    if s.live.attached() && s.live.setup.take().is_some() {
        crate::shell::end_setup(s, tx);
    }
    if !approving && s.show_approval && !s.ui.reduced {
        tx.animated();
    }
    if s.read_only || s.show_approval || surface::editor_blocked(s) {
        crate::dock::dismiss(s, tx);
    }
    if s.live.is_client() && !s.read_only {
        if readonly {
            s.live.notice.clear();
        }
        if restore_focus
            && !surface::editor_blocked(s)
            && !s.show_approval
            && !s.ui.modal()
            && !crate::dock::files_modal(s)
            && !crate::dock::menu_open(s)
        {
            tx.focus("editor", false);
        }
    }
    surface::apply(s, tx, targets);
}

fn handle_ack(s: &mut State, tx: &mut Tx, message: &Value) {
    if message["edit"] == true {
        if message["binding"] == s.live.binding && s.live.is_edit_waiting() {
            s.live.clear_edit_waiting();
            if message["accepted"] != true {
                s.live.refused_edit = message["text"].as_str().map(str::to_owned);
            }
        }
        return;
    }
    if message["binding"] != s.live.binding || !s.live.is_awaiting() {
        return;
    }
    if message["keep"] != true {
        s.live.notice.clear();
    }
    if message["accepted"] == false {
        s.live.completing = None;
    }
    let blocked = s.live.is_demo() && message["blocked"] == true;
    s.live.set_blocked(blocked);
    if message["accepted"] == true
        && message["keep"] == false
        && matches!(&s.intent, Some(Intent::Activate(id, _)) if Some(id) == s.ui.completion.as_ref())
        && s.live
            .completing
            .as_ref()
            .is_some_and(|p| p.text == s.draft.text)
        && !s.draft.is_composing()
    {
        s.draft.replace_text("");
        s.live.completing = None;
    }
    // 回执只消费那次发送的原文，停止、审批与新输入不清稿。
    if let Some(Intent::SendWithFiles(sent, files)) = &s.intent
        && !s.live.is_blocked()
        && (!s.live.is_client() || message["accepted"] == true)
        && message["keep"] != true
        && *sent == surface::original(&s.draft)
        && s.ui.attachments.len() == files.len()
        && files.iter().all(|file| s.ui.attachments.contains(file))
    {
        s.ui.attachments.clear();
    }
    if let Some(Intent::Send(sent) | Intent::SendWithFiles(sent, _)) = &s.intent
        && !s.live.is_blocked()
        && (!s.live.is_client() || message["accepted"] == true)
        && message["keep"] != true
        && *sent == crate::dock::paste::outbound(&s.draft)
    {
        s.draft.replace_text("");
        crate::dock::sync_files(s, tx);
        if s.live.is_client() && !s.read_only && tx.focused() != Some("stream") {
            tx.focus("editor", false);
        }
    }
    s.live.clear_awaiting();
    let result = &message["result"];
    let accepted = message["accepted"] == true;
    match s.intent.take() {
        Some(Intent::Queue(action)) if accepted => {
            if matches!(action, queue::Action::Dequeue | queue::Action::Clear) {
                if result["ok"] == true {
                    composer::accept(s, &result["editor"]);
                } else {
                    s.live.completing = None;
                }
            }
            queue::reply(s, tx, &action, result);
        }
        Some(Intent::Side(action)) => {
            if let side::Action::Paste(paste_action) = &action {
                crate::dock::paste::reply_for(
                    s,
                    tx,
                    crate::dock::paste::Target::Side,
                    paste_action,
                    result,
                );
            } else if accepted {
                side::reply(s, tx, &action, result);
            }
        }
        Some(Intent::Paste(action)) => crate::dock::paste::reply(s, tx, &action, result),
        Some(Intent::Messages { .. }) => surface::page(s, tx, result),
        Some(Intent::Usage(opening)) => s.ui.usage_reply(opening, accepted, result),
        _ => {}
    }
}

fn update(s: &mut State, tx: &mut Tx, message: Value) {
    if let Some(tag) = message["tag"].as_u64() {
        s.live.tag = tag;
    }
    let op = message["op"].as_str().unwrap_or_default().to_owned();
    match op.as_str() {
        #[cfg(feature = "test-harness")]
        "guide" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作 guide");
                return;
            }
            let Some(nodes) = message["nodes"].as_array() else {
                emit_error("guide 缺少 nodes 数组");
                return;
            };
            s.live.guide = Some(guide::Guide::from_surface(nodes));
            s.live.surface = message["sf"].clone();
            s.live.clear_awaiting();
            s.intent = None;
            tx.focus("guide", true);
        }
        #[cfg(feature = "test-harness")]
        "unload" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作 unload");
                return;
            }
            s.live.resources.unload();
        }
        "end-block" => {
            let Some(id) = message["id"].as_str() else {
                emit_error("end-block 缺少 id");
                return;
            };
            tx.scroll_to_bottom_instant(id);
        }
        #[cfg(feature = "test-harness")]
        "park" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作 park");
                return;
            }
            let Some(root) = s.live.binding["root"].as_str().map(str::to_owned) else {
                emit_error("park 缺少有效 root 绑定");
                return;
            };
            if s.live.is_awaiting() || !s.draft.text.is_empty() || s.show_approval {
                emit_error("park 前置条件不满足");
                return;
            }
            s.live
                .parked
                .insert(root, std::mem::take(&mut s.live.timeline));
            s.live.binding = Value::Null;
            s.read_only = true;
        }
        #[cfg(feature = "test-harness")]
        "release" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作 release");
                return;
            }
            let Some(root) = message["root"].as_str() else {
                emit_error("release 缺少 root");
                return;
            };
            if s.live.parked.remove(root).is_none() {
                emit_error("release 目标不存在");
                return;
            }
        }
        #[cfg(feature = "snapshot")]
        "history" | "discard" | "locate" | "inventory" | "typing" | "bottom" | "scroll"
        | "stream" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作");
                return;
            }
            history::command(s, tx, &message);
        }
        "editor" => tx.focus("editor", false),
        "query" => tx.focus("query", false),
        "reader" => tx.focus("stream", false),
        "reset" => {
            s.draft = TextEdit::default();
            crate::dock::sync_files(s, tx);
            s.intent = None;
            s.choice = Default::default();
            s.live.clear_awaiting();
        }
        "setup" if s.live.is_client() => crate::shell::setup::receive(s, tx, &message),
        "notice" if s.live.is_client() => {
            crate::shell::setup::receive(s, tx, &message);
            s.live.notice = message["text"].as_str().unwrap_or_default().to_owned();
            if let Some(original) = message["recover"].as_str()
                && s.draft.text.is_empty()
                && !s.draft.is_composing()
            {
                s.draft.replace_text_recorded(original);
                s.draft.set_caret(original.len());
            }
            if message["readonly"] == true {
                crate::dock::files_cancel_pending(s);
                crate::dock::dismiss(s, tx);
                s.read_only = true;
                s.live.clear_waiting();
                s.live.completing = None;
                s.intent = None;
            }
        }
        "bind" | "patch" => handle_bind_or_patch(s, tx, message),
        "agents" | "agent-ack" => agents::command(s, &message),
        "files-result" | "files-error" => crate::dock::files_receive(s, tx, &message),
        "ack" => handle_ack(s, tx, &message),
        #[cfg(feature = "test-harness")]
        "paste" => {
            if s.live.is_client() {
                emit_error("客户端模式拒绝验证操作 paste");
                return;
            }
            if tx.focused() != Some("editor")
                || !crate::controls::active(s)
                || s.draft.is_composing()
            {
                emit_error("paste 前置条件不满足");
                return;
            }
            let Some(text) = message["text"].as_str() else {
                emit_error("paste 缺少 text");
                return;
            };
            let _ = s.draft.paste(text);
        }
        "ime" | "inspect" => {}
        _ => {
            emit_error("不支持该验证操作");
            return;
        }
    }
    if s.live.is_client() {
        if matches!(op.as_str(), "bind" | "patch" | "reset" | "notice") {
            crate::dock::paste::reconcile(s);
        }
        return;
    }
    #[cfg(feature = "test-harness")]
    let (cached, resources) = (s.live.parked.len(), s.live.resources.counts());
    #[cfg(not(feature = "test-harness"))]
    let (cached, resources) = (0usize, (0usize, 0usize, 0usize));
    emit(
        json!({"kind":"applied","window":s.live.key,"tag":s.live.tag,"focus":tx.focused(),
        "draft":s.draft.text,"readonly":s.read_only,"composing":s.draft.is_composing(),"visible":tx.window_visible(),
        "ime":if op=="ime"{ime::inspect()}else{Value::Null},
        "range":[s.draft.anchor,s.draft.focus],
        "cached":cached,"resources":resources}),
    );
}

#[cfg(feature = "test-harness")]
fn handle_load_message(handle: &AppHandle<State>, message: Value, client: bool) {
    if client {
        emit_error("客户端模式拒绝验证操作 load");
        return;
    }
    let (Some(file), Some(scene), Some(tag)) = (
        message["file"].as_str(),
        message["scene"].as_str(),
        message["tag"].as_u64(),
    ) else {
        emit_error("load 参数无效");
        return;
    };
    let mut next = crate::resource::Resources::default();
    if let Err(err) = next.load(std::path::Path::new(file), scene) {
        emit_error(&format!("加载冻结资源失败: {err}"));
        return;
    }
    handle.update(move |s, _| {
        s.live.tag = tag;
        s.live.resources = next;
        emit(json!({"kind":"loaded","window":s.live.key,"tag":s.live.tag,"resources":s.live.resources.counts()}));
    });
}

fn dispatch_line(
    line: &str,
    main: &AppHandle<State>,
    other: Option<&AppHandle<State>>,
    client: bool,
) -> bool {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        emit_error("控制消息 JSON 无效");
        return false;
    };
    let handle = if message["window"] == "second" {
        let Some(handle) = other else {
            emit_error("未启用副窗");
            return false;
        };
        handle
    } else {
        main
    };
    match message["op"].as_str().unwrap_or_default() {
        "quit" => return false,
        "show" => handle.open(),
        "focus" => handle.focus(),
        "hide" => handle.hide(),
        "close" => handle.close(),
        #[cfg(feature = "test-harness")]
        "load" => handle_load_message(handle, message, client),
        #[cfg(not(feature = "test-harness"))]
        "load" => {
            let _ = client;
            emit_error("不支持该验证操作");
        }
        _ => {
            let shown = handle.clone();
            handle.update(move |s, tx| {
                update(s, tx, message);
                reveal::after_update(s, &shown);
            });
        }
    }
    true
}

fn listen(main: AppHandle<State>, other: Option<AppHandle<State>>, client: bool) {
    let mut input = io::stdin().lock();
    loop {
        let Ok(Some(line)) =
            omp_protocol::ipc::read_bounded_line(&mut input, omp_protocol::ipc::MAX_IPC_LINE_BYTES)
        else {
            break;
        };
        if !dispatch_line(&line, &main, other.as_ref(), client) {
            break;
        }
    }
    main.quit();
}

/// 每个运行实例持有一条控制管道。只有显式双窗场景才创建第二个窗口。
pub(super) fn run() {
    let client = std::env::var_os("OMP_CLIENT").is_some();
    let mut primary = app("main", "omp-bot · 对话");
    #[cfg(feature = "snapshot")]
    if let Some(dir) = std::env::var_os("OMP_HEADLESS") {
        return headless::run(primary, dir.into());
    }
    // 已配置启动先保持无窗口，避免用户看到连接中的等待画面。
    if client {
        primary = primary.windowless();
    }
    if std::env::var_os("OMP_FOCUS").is_none() {
        primary = primary.open_inactive();
    }
    let main = primary.handle();
    let other = std::env::var_os("OMP_SECOND").map(|_| {
        let companion = app("second", "omp-bot · 对话副窗").windowless();
        primary.window(WindowSpec::from_app("second", companion)).0
    });
    thread::spawn(move || listen(main, other, client));
    primary.run();
}

#[cfg(all(test, feature = "snapshot"))]
mod ipc_tests {
    use super::*;

    fn harness_app(client: bool) -> rune::tooling::headless::HeadlessStepper<State> {
        let origin = Origin::from_env(client, false, false);
        let spec = AppSpec::without_init("omp-bot", (960., 760.), view);
        crate::skin::app(spec, move || State {
            live: Session {
                origin,
                key: "main",
                ..Default::default()
            },
            ..Default::default()
        })
        .headless_stepper(rune::tooling::headless::HeadlessStepperConfig::default())
        .unwrap()
    }

    #[test]
    fn client_mode_rejects_test_ops_and_malformed_args_without_panicking() {
        let mut app = harness_app(true);
        app.runtime_mut().update(|s, tx| {
            s.live.binding = json!({"root":"r1"});
            s.live.timeline = surface::Timeline::default();
            for msg in [
                json!({"op":"unload"}),
                json!({"op":"park"}),
                json!({"op":"release","root":"r1"}),
                json!({"op":"paste","text":"hi"}),
                json!({"op":"guide","nodes":[]}),
                json!({"op":"end-block"}),
            ] {
                update(s, tx, msg);
            }
            assert_eq!(s.live.binding["root"], "r1");
            assert!(s.draft.text.is_empty());
            assert!(!s.read_only);
        });
    }

    #[test]
    fn harness_mode_rejects_malformed_test_ops_without_panicking() {
        let mut app = harness_app(false);
        app.runtime_mut().update(|s, tx| {
            for msg in [
                json!({"op":"guide"}),
                json!({"op":"park"}),
                json!({"op":"release"}),
                json!({"op":"release","root":"missing"}),
                json!({"op":"paste"}),
                json!({"op":"end-block"}),
            ] {
                update(s, tx, msg);
            }
            assert!(s.live.guide.is_none());
            assert!(s.draft.text.is_empty());
        });
    }
}
