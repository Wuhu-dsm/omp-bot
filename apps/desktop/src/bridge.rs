//! 受保护的 OMP 管道和本窗口的回执。切换、授权与业务操作仍由 OMP 结算。
use crate::{
    deliver, sessions,
    surface::{Surface, malformed},
    wire::{self, ComposerAction, ComposerReceipt, Submitted, Wire},
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, Write},
    path::Path,
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::{Duration, Instant},
};

const RPC_TIMEOUT: Duration = Duration::from_secs(2);

/// 唯一的管道所有者。超时时抛弃整条连接，不把迟到的授权当成下一次的结果。
pub(crate) struct Connection {
    ask: Sender<&'static [u8]>,
    replies: Receiver<io::Result<Value>>,
}

impl Connection {
    pub(crate) fn new(stream: File) -> Self {
        let (ask, next) = mpsc::channel::<&'static [u8]>();
        let (send, replies) = mpsc::channel();
        thread::spawn(move || {
            let mut stream = BufReader::new(stream);
            while let Ok(request) = next.recv() {
                let answer = (|| -> io::Result<Value> {
                    stream.get_mut().write_all(request)?;
                    let mut line = String::new();
                    stream.read_line(&mut line)?;
                    if !line.ends_with('\n') {
                        return Err(io::ErrorKind::UnexpectedEof.into());
                    }
                    Ok(serde_json::from_str(&line)?)
                })();
                let failed = answer.is_err();
                if send.send(answer).is_err() || failed {
                    break;
                }
            }
        });
        Self { ask, replies }
    }

    fn inspect(&mut self) -> io::Result<Value> {
        self.query(b"{\"op\":\"binding\"}\n")
    }

    pub(crate) fn grant(&mut self) -> io::Result<(Value, u64)> {
        let mut reply = self.inspect()?;
        let grant = reply["binding"].take();
        let rejected = reply["rejected"].as_u64().ok_or_else(malformed)?;
        if !grant.is_null()
            && (grant["window"] != "main"
                || !grant["host"].is_string()
                || !grant["epoch"].is_string()
                || !grant["root"].is_string()
                || !grant["approval"].is_string())
        {
            return Err(permission());
        }
        Ok((grant, rejected))
    }

    fn query(&self, request: &'static [u8]) -> io::Result<Value> {
        self.ask
            .send(request)
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        self.replies
            .recv_timeout(RPC_TIMEOUT)
            .map_err(|error| match error {
                mpsc::RecvTimeoutError::Timeout => io::ErrorKind::TimedOut,
                mpsc::RecvTimeoutError::Disconnected => io::ErrorKind::BrokenPipe,
            })?
    }
}

struct Receipt {
    binding: Value,
    prompts: usize,
    rejected: u64,
    action: String,
    sent: Instant,
    edit: Option<Value>,
    expected: Option<Value>,
    panel: Option<crate::surface::mounted_panel::PanelAction>,
    composer: Option<ComposerReceipt>,
}

fn is_session_switch(action: &str) -> bool {
    action == "/new" || wire::exit(action) || action.starts_with("/resume ")
}

fn history_snapshot(surface: &Surface) -> Option<Value> {
    surface
        .nodes
        .values()
        .find(|n| wire::history_picker(&n.data) && surface.visible(n))
        .map(|n| {
            let p = &n.data["p"];
            let ids: Vec<_> = p["items"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|item| item["id"].clone())
                .collect();
            json!({
                "query": p["query"],
                "cursor": p["cursor"],
                "selected": p["selected"],
                "ids": ids,
            })
        })
}

pub(crate) struct Bridge<'a> {
    wire: Wire,
    connection: Option<Connection>,
    root: Option<String>,
    home: &'a Path,
    catalog: crate::catalog::Catalog,
    files: crate::attachments::Files,
    approval: bool,
    mounted: Option<(String, Instant)>,
    sent: Option<Receipt>,
    restore_started: Option<Instant>,
    exiting: bool,
    pub(crate) checkpoint: Option<sessions::Checkpoint>,
    pub(crate) recovered: Option<Value>,
    metrics: sessions::Usage,
    report_due: Option<Instant>,
    list_due: bool,
    agents: Option<Vec<Value>>,
}

/// 只向当前根交付已登记代理的公开字段。
fn agent_entries(reply: &Value, root: &str) -> io::Result<Vec<Value>> {
    if reply["root"] != root {
        return Err(permission());
    }
    reply["agents"]
        .as_array()
        .ok_or_else(malformed)?
        .iter()
        .map(|item| {
            let id = item["id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or_else(malformed)?;
            let status = item["status"].as_str().ok_or_else(malformed)?;
            Ok(json!({"id":id,"status":status}))
        })
        .collect()
}

fn stop(surface: &Surface) -> Option<&crate::surface::Node> {
    // 可见但暂不可按的停止控件仍说明正在生成。关窗优先使用另一个可用的原生目标。
    surface
        .nodes
        .values()
        .filter(|node| {
            let props = &node.data["p"];
            matches!(
                props["role"].as_str(),
                Some("omp.composer.stop" | "omp.working.stop")
            ) && props["actions"]["click"] == "interrupt"
                && surface.visible(node)
        })
        .max_by_key(|node| surface.interactive(node))
}

fn prompts(surface: &Surface) -> usize {
    surface
        .nodes
        .values()
        .filter(|n| n.data["p"]["role"] == "omp.user")
        .count()
}

/// 当前只开放专用 workspace 下的单文件写入。只读操作、多个候选目标或路径不明时不代批。
fn local_write(surface: &Surface, home: &Path) -> bool {
    let mut tools = surface
        .nodes
        .values()
        .map(|n| &n.data)
        .filter(|n| n["k"] == "tool" && n["p"]["status"] == "running");
    let Some(call) = tools.next() else {
        return false;
    };
    let p = &call["p"];
    if tools.next().is_some() || p["name"] != "write" || p["targetKind"] != "path" {
        return false;
    }
    let Some(file) = p["target"].as_str() else {
        return false;
    };
    crate::attachments::write_target(home, file)
}

fn permission() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

impl<'a> Bridge<'a> {
    pub(crate) fn new(home: &'a Path, catalog: &crate::catalog::Catalog, approval: bool) -> Self {
        Self {
            wire: Wire::default(),
            connection: None,
            root: None,
            home,
            catalog: catalog.clone(),
            files: Default::default(),
            approval,
            mounted: None,
            sent: None,
            restore_started: None,
            exiting: false,
            checkpoint: None,
            recovered: None,
            metrics: Default::default(),
            report_due: None,
            list_due: true,
            agents: None,
        }
    }
    pub(crate) fn model(&self) -> &str {
        &self.catalog.active
    }
    pub(crate) fn root(&self) -> Option<&str> {
        self.root.as_deref()
    }
    pub(crate) fn connected(&self) -> bool {
        self.connection.is_some()
    }
    pub(crate) fn exiting(&self) -> bool {
        self.exiting
    }

    pub(crate) fn connect(
        &mut self,
        pipe: File,
        identity: &Value,
        expected: Option<&str>,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        let root = identity["root"].as_str().ok_or_else(malformed)?;
        if expected.is_some_and(|id| id != root) {
            return Err(permission());
        }
        self.root = Some(root.into());
        self.agents = Some(agent_entries(identity, root)?);
        self.connection = Some(Connection::new(pipe));
        self.refresh(ui)
    }

    pub(crate) fn feed(
        &mut self,
        bytes: &[u8],
        input: &mut impl Write,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        match self.wire.feed(bytes, input) {
            Ok(true) if self.connected() && !self.exiting => self.refresh(ui)?,
            Ok(_) => {}
            Err(e)
                if self.connected()
                    && !self.exiting
                    && matches!(
                        e.kind(),
                        io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof
                    ) =>
            {
                let (grant, _) = self.inspect()?;
                if grant["root"].as_str() != self.root() {
                    return Err(e);
                }
                self.wire.discard_broken_frames(&grant, input)?;
                self.restore_started.get_or_insert_with(Instant::now);
                deliver(
                    ui,
                    &json!({"op":"notice","text":"正在恢复会话画面…","readonly":true}),
                )?;
            }
            Err(e) => return Err(e),
        }
        Ok(())
    }

    pub(crate) fn poll(&mut self, ui: &mut impl Write) -> io::Result<()> {
        if self
            .restore_started
            .is_some_and(|started| started.elapsed() > Duration::from_secs(15))
        {
            return Err(io::ErrorKind::TimedOut.into());
        }
        if self.sent.is_some() || self.report_due.is_some_and(|due| Instant::now() >= due) {
            self.refresh(ui)?;
        }
        Ok(())
    }

    fn inspect(&mut self) -> io::Result<(Value, u64)> {
        self.connection
            .as_mut()
            .ok_or(io::ErrorKind::NotConnected)?
            .grant()
    }

    fn refresh(&mut self, ui: &mut impl Write) -> io::Result<()> {
        let (grant, rejected) = self.inspect()?;
        if self.sent.as_ref().is_some_and(|r| {
            r.composer.is_some()
                && (r.binding != grant
                    || (self.wire.surface().is_none() && r.sent.elapsed() >= RPC_TIMEOUT))
        }) {
            let r = self.sent.take().unwrap();
            deliver(ui, &json!({"op":"ack","binding":r.binding,"keep":true,"accepted":false}))?;
        }
        let switch = self
            .sent
            .as_ref()
            .filter(|s| is_session_switch(&s.action));
        if let Some(r) = &self.sent
            && r.sent.elapsed() > Duration::from_secs(15)
        {
            return Err(io::ErrorKind::TimedOut.into());
        }
        // OMP 在内部切根时暂停签发输入权。原根的事件不重新签发。
        if grant.is_null() && switch.is_some() {
            return Ok(());
        }
        let root = grant["root"].as_str().ok_or_else(permission)?;
        let switched = Some(root) != self.root();
        if switched {
            let action = switch.ok_or_else(permission)?;
            if (action.action != "/new" && action.action.strip_prefix("/resume ") != Some(root))
                || action.binding["host"] != grant["host"]
                || action.binding["epoch"] == grant["epoch"]
            {
                return Err(permission());
            }
            self.root = Some(root.to_owned());
            let list = self
                .connection
                .as_ref()
                .ok_or(io::ErrorKind::NotConnected)?
                .query(b"{\"op\":\"list\"}\n")?;
            self.agents = Some(agent_entries(&list, root)?);
            self.wire.reset_view();
            self.checkpoint = None;
            self.report_due = None;
            self.list_due = true;
        }
        let Some(surface) = self.wire.surface() else {
            return Ok(());
        };
        let request = grant["approval"].as_str().ok_or_else(permission)?;
        if request.is_empty() {
            self.mounted = None;
        } else if self.mounted.as_ref().is_none_or(|(id, _)| id != request) {
            self.mounted = Some((request.into(), Instant::now()));
        }

        let mut sync_draft = false;
        let mut edit_ack = None;
        let mut changed_model = switched;
        if let Some(r) = &self.sent {
            let (composer_resolved, draft_changed) = r.composer.as_ref()
                .map_or((false, false), |receipt| receipt.resolved(surface));
            let resolved = match r.action.as_str() {
                "composer" => composer_resolved,
                "panel" => r.panel.as_ref().is_some_and(|a| surface.panel_resolved(a)),
                "edit" => r.edit.as_ref().is_some_and(|expected| {
                    expected["id"]
                        .as_str()
                        .and_then(|id| surface.nodes.get(id))
                        .is_some_and(|n| {
                            n.data["p"]["text"] == expected["text"]
                                && n.data["p"]["cursor"] == expected["cursor"]
                        })
                }),
                "send" => prompts(surface) > r.prompts || stop(surface).is_some(),
                "interrupt" => stop(surface).is_none(),
                "approve" | "deny" => r.binding["approval"] != grant["approval"],
                "/hotkeys" => surface.has_hotkeys_sheet(),
                "hotkeys.close" => !surface.has_hotkeys_sheet(),
                "raw.history.open" => surface.has_history_picker(),
                "history.close" | "history.activate" | "history.insert" => {
                    !surface.has_history_picker()
                }
                "history.select" => history_snapshot(surface).is_some_and(|snap| {
                    r.expected.as_ref().is_some_and(|item| snap["selected"] == *item)
                }),
                "history.clear" => {
                    history_snapshot(surface).is_some_and(|snap| snap["query"] == "")
                }
                "raw.history.key" => {
                    history_snapshot(surface).as_ref() != r.expected.as_ref()
                }
                "status.model" => surface.nodes.values().any(|n| wire::model_picker(&n.data)),
                "activate" | "close" => {
                    !surface.nodes.values().any(|n| wire::model_picker(&n.data))
                }
                "model.select" => r.expected.as_ref().is_some_and(|expected| {
                    r.binding == grant
                        && expected["id"].as_str().and_then(|id| surface.nodes.get(id))
                            .is_some_and(|n| wire::model_picker(&n.data)
                                && surface.visible(n) && n.data["p"]["selected"] == expected["item"])
                }),
                _ => switched,
            };
            let overlay_wait = matches!(
                r.action.as_str(),
                "/hotkeys"
                    | "hotkeys.close"
                    | "raw.history.open"
                    | "history.close"
                    | "history.activate"
                    | "history.insert"
                    | "history.select"
                    | "history.clear"
                    | "raw.history.key"
                    | "model.select"
                    | "activate"
                    | "close"
            );
            let panel_timeout = (r.panel.is_some() || r.composer.is_some() || overlay_wait)
                && !resolved && r.sent.elapsed() >= RPC_TIMEOUT;
            let refused = rejected > r.rejected
                || panel_timeout
                || (r.edit.is_some() && r.sent.elapsed() >= RPC_TIMEOUT);
            if refused || resolved || r.binding != grant {
                sync_draft = (draft_changed || matches!(
                    r.action.as_str(),
                    "history.activate" | "history.insert"
                )) && resolved && !refused;
                changed_model |= r.action == "activate" && resolved && !refused;
                let keep = refused
                    || !resolved
                    || (r.action != "send"
                        && !is_session_switch(&r.action)
                        && r.action != "/hotkeys");
                let accepted = resolved && !refused;
                if let Some(expected) = &r.edit {
                    edit_ack = Some(
                        json!({"op":"ack","binding":r.binding,"edit":true,"accepted":accepted,"keep":true,"text":expected["text"]}),
                    );
                } else {
                    deliver(
                        ui,
                        &json!({"op":"ack","binding":r.binding,"keep":keep,"accepted":accepted}),
                    )?;
                }
                if refused {
                    let text = if panel_timeout {
                        "未收到面板更新，请核对当前状态。未重新发送。"
                    } else {
                        "原输入授权已失效，未重新发送。"
                    };
                    deliver(ui, &json!({"op":"notice","text":text,"readonly":false}))?;
                }
                if r.action == "send" && r.prompts == 0 && resolved {
                    self.list_due = true;
                }
                self.sent = None;
            }
        }

        let mut view = self.wire.view(&grant).ok_or_else(malformed)?;
        self.restore_started = None;
        if changed_model || view["op"] == "bind" {
            let surface = self.wire.surface().unwrap();
            if let Some(name) = surface
                .nodes
                .values()
                .find(|n| {
                    n.data["id"]
                        .as_str()
                        .is_some_and(|v| v.ends_with("/model/name"))
                        && n.data["parent"]
                            .as_str()
                            .and_then(|id| surface.nodes.get(id))
                            .is_some_and(|bar| bar.data["p"]["role"] == "omp.composer.model")
                })
                .and_then(|n| n.data["p"]["spans"].as_array())
            {
                let id = name
                    .iter()
                    .filter_map(|p| p["t"].as_str())
                    .collect::<String>();
                if self.catalog.contains(&id) {
                    self.catalog.active = id;
                }
            }
            let cwd = self.home.join("workspace");
            view["git"] = cwd.ancestors().any(|p| p.join(".git").exists()).into();
            view["models"] = json!(self.catalog.ids);
            let files = self.files.scan(self.home, self.catalog.pictures())?;
            if changed_model || self.recovered.is_some() {
                view["files_reset"] = true.into();
            }
            if !files.is_empty() || changed_model {
                view["files"] = json!(files);
            }
        }
        view["sync_draft"] = sync_draft.into();
        view["model"] = self.catalog.active.as_str().into();
        view["cwd"] = self
            .home
            .join("workspace")
            .to_string_lossy()
            .as_ref()
            .into();
        view["permission"] = if self.approval {
            "写入前审批"
        } else {
            "仅文本"
        }
        .into();
        let settled = self.report_due.is_some_and(|due| Instant::now() >= due);
        if settled {
            self.report_due = if self.wire.surface().and_then(stop).is_some() {
                Some(Instant::now() + Duration::from_millis(500))
            } else {
                None
            };
        }
        if self.list_due || view["op"] == "bind" || (settled && self.report_due.is_none()) {
            if settled && self.report_due.is_none() {
                self.files.release();
            }
            self.metrics.append(self.home, &mut view)?;
            self.list_due = false;
        }
        deliver(ui, &view)?;
        if let Some(entries) = self.agents.take() {
            deliver(
                ui,
                &json!({"op":"agents","binding":grant,"entries":entries}),
            )?;
        }
        if let Some(ack) = edit_ack {
            deliver(ui, &ack)?;
        }
        if let Some(result) = self.recovered.take() {
            deliver(ui, &result)?;
        }
        Ok(())
    }

    pub(crate) fn send(
        &mut self,
        intent: &Value,
        input: &mut impl Write,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        if !self.connected() || self.exiting {
            return Ok(());
        }
        let (grant, rejected) = self.inspect()?;
        if let Some("resize" | "visible" | "focus" | "gone") = intent["event"]["ev"].as_str() {
            if grant["root"].as_str() == self.root() && intent["files"].is_null() {
                if intent["event"]["ev"] == "gone" {
                    if self.wire.viewport_lost(intent, &grant, input)? {
                        self.restore_started.get_or_insert_with(Instant::now);
                    }
                } else {
                    self.wire.submit(intent, &grant, input)?;
                }
            }
            return Ok(());
        }
        let Some(surface) = self.wire.surface() else {
            return Ok(());
        };
        let event = &intent["event"];
        let send = event["ev"] == "send";
        let text = event["text"]
            .as_str()
            .unwrap_or_default()
            .trim_end_matches(' ');
        let act = event["act"].as_str().unwrap_or_default();
        let edit = event["ev"] == "edit";
        let raw = event["ev"] == "raw";
        let confirming = event["ev"] == "action" && act == "confirm-level";
        let picker = event["ev"] == "activate" || confirming;
        let select = event["ev"] == "select";
        let target_node = event["id"].as_str().and_then(|id| surface.nodes.get(id));
        let is_hotkeys_close = event["ev"] == "action"
            && act == "close"
            && target_node.is_some_and(|node| surface.hotkeys_close_button(node));
        let is_history_node =
            target_node.is_some_and(|node| wire::history_picker(&node.data));
        let is_model_row = (picker || select)
            && target_node.is_some_and(|node| wire::model_picker(&node.data));
        let is_history_event = (is_history_node
            && (select
                || picker
                || (event["ev"] == "action" && matches!(act, "close" | "insert" | "clear"))))
            || (raw && surface.has_history_picker());
        let is_raw_escape_hotkeys =
            raw && event["raw"] == "\x1b" && surface.has_hotkeys_sheet();
        let panel = surface.panel_event(event);
        let early = act == "approve"
            && grant == intent["binding"]
            && !self.mounted.as_ref().is_some_and(|(id, at)| {
                grant["approval"] == *id && at.elapsed() >= Duration::from_millis(500)
            });
        let target = if send && let Some(id) = text.strip_prefix("/resume ") {
            Some(id) != self.root()
                && sessions::valid(id)
                && sessions::list(self.home)?.iter().any(|e| e["id"] == id)
        } else {
            true
        };
        let model_id = if confirming {
            target_node.and_then(|n| n.data["p"]["selected"].as_str())
        } else {
            event["item"].as_str()
        };
        let allowed = (act != "approve" || (self.approval && local_write(surface, self.home)))
            && (!is_model_row
                || model_id.and_then(|id| id.strip_prefix("localtest/"))
                    .is_some_and(|id| self.catalog.contains(id)));
        let eligible = allowed
            && target
            && !early
            && self.sent.is_none()
            && grant["root"].as_str() == self.root()
            && intent["binding"] == grant
            && (panel.is_some()
                || is_hotkeys_close
                || is_raw_escape_hotkeys
                || is_history_event
                || (send && text == "/hotkeys")
                || matches!(act, "approve" | "deny" | "interrupt")
                || stop(surface).is_none());
        let files = if intent["files"].is_null() {
            Some(String::new())
        } else if eligible && send {
            self.files
                .select(self.home, self.catalog.pictures(), &intent["files"])
        } else {
            None
        };
        let checkpoint = if eligible && send && !text.starts_with('/') {
            files.as_ref().map(|refs| {
                let actual = if refs.is_empty() {
                    text.into()
                } else {
                    format!("{text}\n{refs}")
                };
                sessions::Checkpoint::capture(self.home, self.root().unwrap_or_default(), &actual)
            })
        } else {
            None
        };
        let submitted = if let Some(refs) = &files
            && eligible
        {
            self.wire.submit_with_files(intent, &grant, input, refs)?
        } else {
            None
        };
        if edit && submitted.is_none() {
            return deliver(
                ui,
                &json!({"op":"ack","edit":true,"binding":intent["binding"],"accepted":false,"keep":true,"text":event["text"]}),
            );
        }
        if let Some(submitted) = submitted {
            if let Some(mark) = checkpoint {
                self.checkpoint = Some(mark);
                self.report_due = Some(Instant::now() + Duration::from_millis(500));
            }
            let (command, composer) = match submitted {
                Submitted::Composer(ComposerAction::Command(command)) => (Some(command), None),
                Submitted::Composer(ComposerAction::Change(change)) => (None, Some(change.receipt(surface))),
                Submitted::Legacy => (None, None),
            };
            if (send && wire::exit(text)) || command.is_some_and(wire::exit) {
                self.exiting = true;
                return Ok(());
            }
            let action = if let Some(command) = command {
                command
            } else if composer.is_some() {
                "composer"
            } else if send {
                if text.starts_with('/') { text } else { "send" }
            } else if raw {
                match event["raw"].as_str() {
                    Some("\x12") => "raw.history.open",
                    Some("\x1b") if is_raw_escape_hotkeys => "hotkeys.close",
                    Some("\x1b") => "history.close",
                    _ => "raw.history.key",
                }
            } else if edit {
                "edit"
            } else if is_hotkeys_close {
                "hotkeys.close"
            } else if is_history_node {
                if select {
                    "history.select"
                } else if picker {
                    "history.activate"
                } else {
                    match act {
                        "insert" => "history.insert",
                        "clear" => "history.clear",
                        _ => "history.close",
                    }
                }
            } else if picker {
                "activate"
            } else if is_model_row && select {
                "model.select"
            } else if panel.is_some() {
                "panel"
            } else {
                act
            };
            let expected = match action {
                "history.select" => event.get("item").cloned(),
                "raw.history.key" => history_snapshot(surface),
                "model.select" => Some(json!({"id":event["id"],"item":event["item"]})),
                _ => None,
            };
            self.sent = Some(Receipt {
                binding: grant,
                prompts: if send { prompts(surface) } else { 0 },
                rejected,
                action: action.into(),
                sent: Instant::now(),
                edit: edit.then(|| event.clone()),
                expected,
                panel,
                composer,
            });
            if is_session_switch(action) {
                deliver(
                    ui,
                    &json!({"op":"notice","text":"正在切换会话…","readonly":true}),
                )?;
            }
        } else {
            deliver(
                ui,
                &json!({"op":"ack","binding":intent["binding"],"keep":true,"accepted":false}),
            )?;
            if send && eligible && !intent["files"].is_null() {
                self.files.release();
            }
            if eligible && files.is_none() && self.files.known(&intent["files"]) {
                let mut update = self.wire.view(&grant).ok_or_else(malformed)?;
                update["files_reset"] = true.into();
                update["files"] = json!(self.files.scan(self.home, self.catalog.pictures())?);
                deliver(ui, &update)?;
            }
            let message = if files.is_none() && eligible {
                "附件已变化或不可用，请重新选择。"
            } else if !allowed && act == "approve" {
                "仅支持当前工作区内明确的单文件写入。"
            } else if early {
                "请确认当前审批内容后再允许。"
            } else {
                "未发送。请检查当前会话、权限和操作。"
            };
            deliver(ui, &json!({"op":"notice","text":message,"readonly":false}))?;
        }
        Ok(())
    }

    /// 生成中关窗先投递一次原生停止，等控件卸载再断 RPC，否则 EOF 可能早于操作撤权。
    pub(crate) fn close(&mut self, input: &mut impl Write) -> io::Result<()> {
        if !self.connected() || self.exiting {
            return Ok(());
        }
        let Some(surface) = self.wire.surface() else {
            self.connection.take();
            return Ok(());
        };
        let Some(stop) = stop(surface) else {
            if self
                .sent
                .as_ref()
                .is_some_and(|r| r.action == "send" && prompts(surface) <= r.prompts)
            {
                return Ok(());
            }
            self.connection.take();
            return Ok(());
        };
        if !surface.interactive(stop) || self.sent.as_ref().is_some_and(|r| r.action == "interrupt")
        {
            return Ok(());
        }
        let event = json!({"ev":"action","sf":surface.id,"id":stop.data["id"],"act":"interrupt"});
        let (grant, rejected) = self.inspect()?;
        let intent = json!({"window":"main","binding":grant,"event":event});
        if grant["root"].as_str() != self.root() || !self.wire.submit(&intent, &grant, input)? {
            return Err(permission());
        }
        self.sent = Some(Receipt {
            binding: grant,
            prompts: 0,
            rejected,
            action: "interrupt".into(),
            sent: Instant::now(),
            edit: None,
            expected: None,
            panel: None,
            composer: None,
        });
        Ok(())
    }

    pub(crate) fn drain(&mut self, bytes: &[u8], input: &mut impl Write) -> io::Result<()> {
        self.wire.feed(bytes, input)?;
        self.close(input)
    }
}

#[cfg(test)]
#[path = "bridge_tests.rs"]
mod tests;
