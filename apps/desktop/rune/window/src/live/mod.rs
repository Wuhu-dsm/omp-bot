//! 原生实测入口。只在命令行明确指定时创建窗口，驱动使用本次启动的匿名管道。
pub(crate) mod agents;
mod composer;
mod guide;
#[cfg(feature = "snapshot")]
mod headless;
mod history;
mod ime;
pub(crate) mod links;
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
use std::{
    collections::HashMap,
    io::{self, BufRead},
    thread,
    time::Instant,
};

#[derive(Default)]
pub(super) struct Session {
    pub(super) client: bool,
    #[cfg(windows)]
    pub(super) window: Option<(AppHandle<State>, rune::WindowHandle)>,
    pub(crate) setup: Option<crate::shell::setup::Setup>,
    notice: String,
    pub(super) demo: bool,
    pub(super) local: bool,
    pub(super) blocked: bool,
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
    awaiting: bool,
    edit_waiting: bool,
    refused_edit: Option<String>,
    completing: Option<composer::Pending>,
    timeline: surface::Timeline,
    tree: crate::mounted::Surface,
    history: history::History,
    viewport: viewport::Viewport,
    pub(super) resources: crate::resource::Resources,
    parked: HashMap<String, surface::Timeline>,
    /// 主窗口是否已经按启动契约显示过。只决定首次开窗，不参与会话或输入归属。
    pub(super) revealed: bool,
}

impl Session {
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
    s.live.client
        && !s.read_only
        && !s.live.awaiting
        && !s.live.edit_waiting
        && s.intent.is_none()
        && s.live.guide.is_none()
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
    println!("{event}");
}

pub(crate) fn reading_input(s: &State, tx: &Tx, action: &'static str) {
    if !s.live.client
        && let Some(stamp) = tx.input_time()
    {
        emit(
            json!({"kind":"reading-key","window":s.live.key,"tag":s.live.tag,
            "action":action,"t":meter::seconds(stamp),"repeat":tx.key_repeat()}),
        );
    }
}

pub(crate) fn reading_scroll(s: &mut State, offset: f32) {
    if !s.live.client {
        s.live.history.offset = Some(offset);
    }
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
    let changed = history::tick(s, tx)
        | crate::shell::poll_reading(s, tx)
        | (s.live.client && s.scenery.tick(tx))
        | crate::dock::completion_tick(s, tx)
        | links::sync(s)
        | links::sync_webview(s, tx.window_visible())
        | copied;
    if s.live.awaiting || s.live.edit_waiting || s.read_only {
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
        s.live.edit_waiting = true;
        emit(
            json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,"binding":s.live.binding,
            "event":event,"t":meter::seconds(Instant::now())}),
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
        s.live.awaiting = true;
        let mut outbound = json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,
            "binding":s.live.binding,"event":event,"t":meter::seconds(Instant::now())});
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
    let mut spec = AppSpec::without_init(title, (960.0, 760.0), view);
    spec.poll = Some(react);
    spec.setup = Some(surface::setup_rich);
    // 真实窗口及仪表走同一套阅读快捷键。
    spec.on_key = Some(|s, key, tx| {
        if crate::shell::key(s, key, tx) || (s.live.client && queue::key(s, key, tx)) {
            return true;
        }
        s.live.client
            && key.key == rune::Key::Escape
            && !crate::dock::menu_open(s)
            && !s.show_approval
            && s.live.guide.is_none()
            && crate::controls::editor_key(s, key, tx)
    });
    let app = crate::skin::app(spec, move || State {
        live: Session {
            key: name,
            demo,
            client,
            local: std::env::var_os("OMP_LOCAL").is_some(),
            ..Default::default()
        },
        read_only: client || demo || name != "main",
        ..Default::default()
    })
    .args([])
    .keep_running()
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
        meter::attach(app, name)
    }
}

fn update(s: &mut State, tx: &mut Tx, message: Value) {
    if let Some(tag) = message["tag"].as_u64() {
        s.live.tag = tag;
    }
    match message["op"].as_str().unwrap_or_default() {
        "guide" => {
            s.live.guide = Some(guide::Guide::from_surface(
                message["nodes"].as_array().unwrap(),
            ));
            s.live.surface = message["sf"].clone();
            s.live.awaiting = false;
            s.intent = None;
            tx.focus("guide", true);
        }
        "unload" => s.live.resources.unload(),
        "end-block" => tx.scroll_to_bottom_instant(message["id"].as_str().unwrap()),
        "park" => {
            let root = s.live.binding["root"].as_str().unwrap();
            assert!(!s.live.awaiting && s.draft.text.is_empty() && !s.show_approval);
            s.live
                .parked
                .insert(root.to_owned(), std::mem::take(&mut s.live.timeline));
            s.live.binding = Value::Null;
            s.read_only = true;
        }
        "release" => {
            let root = message["root"].as_str().unwrap();
            assert!(s.live.parked.remove(root).is_some());
        }
        "history" | "discard" | "locate" | "inventory" | "typing" | "bottom" | "scroll"
        | "stream" => history::command(s, tx, &message),
        "editor" => tx.focus("editor", false),
        "query" => tx.focus("query", false),
        "reader" => tx.focus("stream", false),
        "reset" => {
            s.draft = TextEdit::default();
            crate::dock::sync_files(s, tx);
            s.intent = None;
            s.choice = Default::default();
            s.live.awaiting = false;
        }
        "setup" if s.live.client => crate::shell::setup::receive(s, tx, &message),
        "notice" if s.live.client => {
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
                s.live.edit_waiting = false;
                s.live.completing = None;
                s.live.awaiting = false;
                s.intent = None;
            }
        }
        "bind" | "patch" => {
            if message["op"] == "bind" || message["binding"] != s.live.binding {
                s.live.viewport = Default::default();
            }
            let restore_focus = s.read_only || s.show_approval || surface::editor_blocked(s);
            let approving = s.show_approval;
            let readonly = s.read_only;
            let Ok(targets) = surface::bind(s, &message) else {
                s.read_only = true;
                s.intent = None;
                s.live.awaiting = false;
                s.live.edit_waiting = false;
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
            if s.live.client && !s.read_only {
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
        "agents" | "agent-ack" => agents::command(s, &message),
        "files-result" | "files-error" => crate::dock::files_receive(s, tx, &message),
        "ack" if message["edit"] == true => {
            if message["binding"] == s.live.binding && s.live.edit_waiting {
                s.live.edit_waiting = false;
                if message["accepted"] != true {
                    s.live.refused_edit = message["text"].as_str().map(str::to_owned);
                }
            }
        }
        "ack" => {
            if message["binding"] == s.live.binding && s.live.awaiting {
                if message["keep"] != true {
                    s.live.notice.clear();
                }
                if message["accepted"] == false {
                    s.live.completing = None;
                }
                s.live.blocked = s.live.demo && message["blocked"] == true;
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
                    && !s.live.blocked
                    && (!s.live.client || message["accepted"] == true)
                    && message["keep"] != true
                    && *sent == surface::original(&s.draft)
                    && s.ui.attachments.len() == files.len()
                    && files.iter().all(|file| s.ui.attachments.contains(file))
                {
                    s.ui.attachments.clear();
                }
                if let Some(Intent::Send(sent) | Intent::SendWithFiles(sent, _)) = &s.intent
                    && !s.live.blocked
                    && (!s.live.client || message["accepted"] == true)
                    && message["keep"] != true
                    && *sent == crate::dock::paste::outbound(&s.draft)
                {
                    s.draft.replace_text("");
                    crate::dock::sync_files(s, tx);
                    if s.live.client && !s.read_only && tx.focused() != Some("stream") {
                        tx.focus("editor", false);
                    }
                }
                s.live.awaiting = false;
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
                    Some(Intent::Side(action)) if accepted => side::reply(s, tx, &action, result),
                    Some(Intent::Paste(action)) => {
                        crate::dock::paste::reply(s, tx, &action, result)
                    }
                    Some(Intent::Messages { .. }) => surface::page(s, tx, result),
                    Some(Intent::Usage(opening)) => s.ui.usage_reply(opening, accepted, result),
                    _ => {}
                }
            }
        }
        "paste" => {
            assert_eq!(tx.focused(), Some("editor"));
            assert!(crate::controls::active(s) && !s.draft.is_composing());
            let _ = s.draft.paste(message["text"].as_str().unwrap());
        }
        "ime" | "inspect" => {}
        _ => emit(json!({"kind":"error","message":"不支持该验证操作"})),
    }
    if s.live.client {
        if matches!(
            message["op"].as_str(),
            Some("bind" | "patch" | "reset" | "notice")
        ) {
            crate::dock::paste::reconcile(s);
        }
        return;
    }
    emit(
        json!({"kind":"applied","window":s.live.key,"tag":s.live.tag,"focus":tx.focused(),
        "draft":s.draft.text,"readonly":s.read_only,"composing":s.draft.is_composing(),"visible":tx.window_visible(),
        "ime":if message["op"]=="ime"{ime::inspect()}else{Value::Null},
        "range":[s.draft.anchor,s.draft.focus],
        "cached":s.live.parked.len(),"resources":s.live.resources.counts()}),
    );
}

fn listen(main: AppHandle<State>, other: Option<AppHandle<State>>) {
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            break;
        };
        let handle = if message["window"] == "second" {
            let Some(handle) = other.as_ref() else { break };
            handle
        } else {
            &main
        };
        match message["op"].as_str().unwrap_or_default() {
            "quit" => break,
            "show" => handle.open(),
            "focus" => handle.focus(),
            "hide" => handle.hide(),
            "close" => handle.close(),
            "load" => {
                // 匿名管道串行接收，解码和索引均留在接收线程，避免绘制等待文件。
                let mut next = crate::resource::Resources::default();
                let path = std::path::Path::new(message["file"].as_str().unwrap());
                next.load(path, message["scene"].as_str().unwrap())
                    .expect("加载冻结资源");
                handle.update(move|s,_|{
                    s.live.tag=message["tag"].as_u64().unwrap();
                    s.live.resources=next;
                    emit(json!({"kind":"loaded","window":s.live.key,"tag":s.live.tag,"resources":s.live.resources.counts()}));
                });
            }
            _ => {
                let shown = handle.clone();
                handle.update(move |s, tx| {
                    update(s, tx, message);
                    reveal::after_update(s, &shown);
                });
            }
        }
    }
    main.quit();
}

/// 每个运行实例持有一条控制管道。只有显式双窗场景才创建第二个窗口。
pub(super) fn run() {
    let mut primary = app("main", "omp-bot · 对话");
    #[cfg(feature = "snapshot")]
    if let Some(dir) = std::env::var_os("OMP_HEADLESS") {
        return headless::run(primary, dir.into());
    }
    // 已配置启动先保持无窗口，避免用户看到连接中的等待画面。
    if std::env::var_os("OMP_CLIENT").is_some() {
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
    thread::spawn(move || listen(main, other));
    primary.run();
}
