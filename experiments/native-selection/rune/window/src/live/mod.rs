//! 原生实测入口。只在命令行明确指定时创建窗口，驱动使用本次启动的匿名管道。
pub(crate) mod agents;
mod guide;
#[cfg(feature = "snapshot")]
mod headless;
mod history;
mod ime;
mod meter;
pub(crate) mod surface;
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
    notice: String,
    pub(super) demo: bool,
    pub(super) local: bool,
    pub(super) blocked: bool,
    pub(super) guide: Option<guide::Guide>,
    pub(crate) agents: agents::Agents,
    key: &'static str,
    tag: u64,
    binding: Value,
    surface: Value,
    editor: Value,
    awaiting: bool,
    timeline: surface::Timeline,
    history: history::History,
    pub(super) resources: crate::resource::Resources,
    parked: HashMap<String, surface::Timeline>,
}

impl Session {
    pub(super) fn caption(&self) -> &str {
        if !self.notice.is_empty() {
            &self.notice
        } else if self.attached() {
            "本机模型"
        } else {
            "正在连接本地 OMP…"
        }
    }

    pub(super) fn attached(&self) -> bool {
        self.binding.is_object()
    }
}

fn emit(event: Value) {
    println!("{event}");
}

fn react(s: &mut State, _time: f64, tx: &mut Tx) -> bool {
    let changed = history::tick(s, tx);
    if s.live.awaiting || s.read_only {
        return changed;
    }
    if let Some(intent) = s.intent.as_ref() {
        let event = match intent {
            Intent::Action(act, id) => json!({"ev":"action","sf":s.live.surface,"id":id,"act":act}),
            Intent::Send(text) => {
                json!({"ev":"send","sf":s.live.surface,"id":s.live.editor,"text":text})
            }
        };
        s.live.awaiting = true;
        emit(json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,
            "binding":s.live.binding,"event":event,"t":meter::seconds(Instant::now())}));
    }
    changed
}

fn app(name: &'static str, title: &'static str) -> App<State> {
    let client = std::env::var_os("OMP_CLIENT").is_some();
    let demo = !client && std::env::var_os("OMP_DEMO").is_some();
    let mut spec = AppSpec::without_init(title, (960.0, 760.0), view);
    spec.poll = Some(react);
    if client {
        // 主对话失去编辑焦点后仍允许 Esc，先让选区、输入法和审批处理。
        spec.on_key = Some(|s, key, tx| {
            key.key == rune::Key::Escape
                && !s.show_approval
                && s.live.guide.is_none()
                && crate::controls::editor_key(s, key, tx)
        });
    }
    let app = App::new_with(spec, move || State {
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
    .on_close(|s, _| emit(json!({"kind":"closed","window":s.live.key})));
    if client {
        app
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
            s.intent = None;
            s.choice = Default::default();
            s.live.awaiting = false;
        }
        "notice" if s.live.client => {
            s.live.notice = message["text"].as_str().unwrap_or_default().to_owned();
            if message["readonly"] == true {
                s.read_only = true;
                s.live.awaiting = false;
                s.intent = None;
            }
        }
        "bind" => {
            let restore_focus = s.read_only || s.show_approval;
            surface::bind(s, &message);
            if s.live.client && !s.read_only {
                s.live.notice.clear();
                if restore_focus && !s.show_approval {
                    tx.focus("editor", false);
                }
            }
        }
        "agents" | "agent-ack" => agents::command(s, &message),
        "ack" => {
            if message["binding"] == s.live.binding && s.live.awaiting {
                s.live.blocked = s.live.demo && message["blocked"] == true;
                // 回执只消费那次发送的原文，停止、审批与新输入不清稿。
                if let Some(Intent::Send(sent)) = &s.intent
                    && !s.live.blocked
                    && message["keep"] != true
                    && *sent == surface::original(&s.draft)
                {
                    s.draft = TextEdit::default();
                    if s.live.client && !s.read_only && tx.focused() != Some("stream") {
                        tx.focus("editor", false);
                    }
                }
                s.intent = None;
                s.live.awaiting = false;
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
            _ => handle.update(move |s, tx| update(s, tx, message)),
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
