//! 受保护的 OMP 管道和本窗口的回执。切换、授权与业务操作仍由 OMP 结算。
mod connection;
mod desktop;
mod receipts;

pub(crate) use connection::{Connection, RPC_TIMEOUT};
use desktop::{agent_entries, deliver_value, local_write, permission};
use receipts::{
    ActionFlags, ExplicitReceipt, Receipt, ReceiptTracker, SettleState, classify_action,
    history_snapshot, is_session_switch, prompts, settle_pending, stop,
};

use crate::{
    deliver, sessions,
    wire::{self, ComposerAction, Submitted, SurfaceExt, Wire},
};
use omp_protocol::{
    ipc::{HostToUi, valid_window_id},
    surface::malformed,
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{self, Write},
    path::Path,
    time::{Duration, Instant},
};

const HEALTHY_UPTIME: Duration = Duration::from_secs(10);

fn same_valid_window(intent: &Value, grant: &Value) -> bool {
    matches!(
        (intent["window"].as_str(), grant["window"].as_str()),
        (Some(iw), Some(gw)) if iw == gw && valid_window_id(gw)
    )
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
    sent: ReceiptTracker,
    restore_started: Option<Instant>,
    exiting: bool,
    pub(crate) checkpoint: Option<sessions::Checkpoint>,
    pub(crate) recovered: Option<Value>,
    metrics: sessions::Usage,
    report_due: Option<Instant>,
    list_due: bool,
    agents: Option<Vec<Value>>,
    polling: bool,
    submitted: u64,
    side_open: u64,
    branch: Option<Value>,
    connected_at: Option<Instant>,
    turn_completed: bool,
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
            sent: ReceiptTracker::default(),
            restore_started: None,
            exiting: false,
            checkpoint: None,
            recovered: None,
            metrics: Default::default(),
            report_due: None,
            list_due: true,
            agents: None,
            polling: false,
            submitted: 0,
            side_open: 0,
            branch: None,
            connected_at: None,
            turn_completed: false,
        }
    }

    pub(crate) fn model(&self) -> &str {
        &self.catalog.active
    }
    pub(crate) fn root(&self) -> Option<&str> {
        self.root.as_deref()
    }
    pub(crate) fn take_rechecked_files(&mut self) -> crate::attachments::Files {
        let mut files = std::mem::take(&mut self.files);
        files.require_recheck();
        files
    }
    pub(crate) fn restore_files(&mut self, files: crate::attachments::Files) {
        self.files = files;
    }
    pub(crate) fn connected(&self) -> bool {
        self.connection.is_some()
    }
    pub(crate) fn exiting(&self) -> bool {
        self.exiting
    }
    pub(crate) fn was_healthy(&self) -> bool {
        self.turn_completed
            || self.checkpoint.is_some()
            || self
                .connected_at
                .is_some_and(|at| at.elapsed() >= HEALTHY_UPTIME)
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
        self.connected_at = Some(Instant::now());
        self.refresh(None, ui)
    }

    pub(crate) fn feed(
        &mut self,
        bytes: &[u8],
        input: &mut impl Write,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        match self.wire.feed(bytes, input) {
            Ok(true) if self.connected() && !self.exiting => self.refresh(Some(input), ui)?,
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
                deliver(ui, &HostToUi::notice("正在恢复会话画面…", true))?;
            }
            Err(e) => return Err(e),
        }
        Ok(())
    }

    pub(crate) fn poll(&mut self, input: &mut impl Write, ui: &mut impl Write) -> io::Result<()> {
        if self
            .restore_started
            .is_some_and(|started| started.elapsed() > Duration::from_secs(15))
        {
            return Err(io::ErrorKind::TimedOut.into());
        }
        if self.polling
            || self.sent.is_some()
            || self.wire.has_pending_gone()
            || self.report_due.is_some_and(|due| Instant::now() >= due)
        {
            self.refresh(Some(input), ui)?;
        }
        Ok(())
    }

    fn inspect(&mut self) -> io::Result<(Value, u64)> {
        self.connection
            .as_mut()
            .ok_or(io::ErrorKind::NotConnected)?
            .grant()
    }

    fn desktop_snapshot(&self) -> io::Result<(Value, u64, Value)> {
        let mut req = json!({"op":"binding","desktop":true});
        let ids = self.sent.pending_ids();
        if !ids.is_empty() {
            req["receipts"] = json!(ids);
        }
        let mut snapshot = self
            .connection
            .as_ref()
            .ok_or(io::ErrorKind::NotConnected)?
            .query_json(req)?;
        let (grant, rejected) = Connection::authorization(&mut snapshot)?;
        Ok((grant, rejected, snapshot))
    }

    fn refresh(&mut self, mut input: Option<&mut dyn Write>, ui: &mut impl Write) -> io::Result<()> {
        let (grant, rejected, mut snapshot) = self.desktop_snapshot()?;
        self.sent.apply_snapshot(&snapshot);
        let submitted = snapshot["queue"]["submitted"].as_u64().unwrap_or_default();
        let side_open = snapshot["side"]["open"]["sequence"]
            .as_u64()
            .unwrap_or_default();
        self.polling = snapshot["side"]["running"] == true || snapshot["queue"]["running"] == true;
        if self.sent.current().is_some_and(|r| {
            r.composer.is_some()
                && (r.binding != grant
                    || matches!(r.explicit, Some(ExplicitReceipt::Rejected(_)))
                    || (self.wire.surface().is_none() && r.sent.elapsed() >= RPC_TIMEOUT))
        }) {
            let r = self.sent.take_current().unwrap();
            deliver(ui, &HostToUi::ack(r.binding, false, true))?;
        }
        let switch = self.sent.current().filter(|s| is_session_switch(&s.action));
        if let Some(r) = self.sent.current()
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
            if let Some(branch) = self.branch.take() {
                if branch != grant {
                    return Err(permission());
                }
            } else {
                let action = switch.ok_or_else(permission)?;
                if (action.action != "/new" && action.action.strip_prefix("/resume ") != Some(root))
                    || action.binding["host"] != grant["host"]
                    || action.binding["epoch"] == grant["epoch"]
                {
                    return Err(permission());
                }
            }
            if let Some(r) = self.sent.take_current() {
                self.files.release();
                deliver(ui, &HostToUi::ack(r.binding, true, false))?;
            }
            self.root = Some(root.to_owned());
            self.files.change_root();
            let list = self
                .connection
                .as_ref()
                .ok_or(io::ErrorKind::NotConnected)?
                .query_json(json!({"op":"list"}))?;
            self.agents = Some(agent_entries(&list, root)?);
            self.wire.reset_view();
            self.checkpoint = None;
            self.report_due = None;
            self.list_due = true;
        }
        if self.wire.surface().is_none() {
            return Ok(());
        }
        if let Some(input) = input.as_deref_mut() {
            self.wire.flush_gone(&grant, input)?;
        }
        let request = grant["approval"].as_str().ok_or_else(permission)?;
        if request.is_empty() {
            self.mounted = None;
        } else if self.mounted.as_ref().is_none_or(|(id, _)| id != request) {
            self.mounted = Some((request.into(), Instant::now()));
        }

        let (sync_draft, edit_ack, mut changed_model) = {
            let surface = self.wire.surface().unwrap();
            settle_pending(
                SettleState {
                    sent: &mut self.sent,
                    files: &mut self.files,
                    submitted: self.submitted,
                    side_open: self.side_open,
                    turn_completed: &mut self.turn_completed,
                    list_due: &mut self.list_due,
                },
                &grant,
                rejected,
                submitted,
                side_open,
                surface,
                ui,
            )?
        };
        changed_model |= switched;

        let mut view = self.wire.view(&grant).ok_or_else(malformed)?;
        self.submitted = submitted;
        self.side_open = side_open;
        for key in ["queue", "side", "status"] {
            if let Some(value) = snapshot.get_mut(key) {
                view[key] = value.take();
            }
        }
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
                // OMP cleanModelName 会将品牌词规范为 DeepSeek/MiniMax 等大小写；优先精确匹配，否则仅在唯一时忽略 ASCII 大小写。
                let matched = self
                    .catalog
                    .ids
                    .iter()
                    .find(|known| known.as_str() == id)
                    .or_else(|| {
                        let mut matches = self
                            .catalog
                            .ids
                            .iter()
                            .filter(|known| known.eq_ignore_ascii_case(&id));
                        let first = matches.next()?;
                        matches.next().is_none().then_some(first)
                    });
                if let Some(active) = matched {
                    self.catalog.active = active.clone();
                }
            }
            let cwd = self.home.join("workspace");
            view["git"] = cwd.ancestors().any(|p| p.join(".git").exists()).into();
            view["models"] = json!(self.catalog.ids);
            view["files"] = json!(self.files.scan(self.home, self.catalog.pictures())?);
            if self.recovered.is_some() {
                view["files_recheck"] = true.into();
            }
        }
        view["pictures"] = self.catalog.pictures().into();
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
                self.turn_completed = true;
                None
            };
        }
        if self.list_due || view["op"] == "bind" || (settled && self.report_due.is_none()) {
            self.metrics.append(self.home, &mut view)?;
            self.list_due = false;
        }
        deliver_value(ui, view)?;
        if let Some(entries) = self.agents.take() {
            deliver(
                ui,
                &HostToUi::Agents {
                    binding: grant,
                    entries,
                },
            )?;
        }
        if let Some(ack) = edit_ack {
            deliver_value(ui, ack)?;
        }
        if let Some(result) = self.recovered.take() {
            deliver_value(ui, result)?;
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
        if let Some(op @ ("queue" | "side" | "paste" | "messages" | "usage")) =
            intent["event"]["ev"].as_str()
        {
            return self.desktop(intent, &grant, op, ui);
        }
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
        if event["ev"] == "desktop-files" {
            return self.desktop_files(intent, event, &grant, ui);
        }
        let send = event["ev"] == "send";
        let text = event["text"]
            .as_str()
            .unwrap_or_default()
            .trim_end_matches(' ');
        let side = send && wire::side_prompt(text);
        let enqueue = send
            && !side
            && (wire::queue_prompt(text)
                || (stop(surface).is_some() && (wire::plain(text) || text.is_empty())));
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
        let is_history_node = target_node.is_some_and(|node| wire::history_picker(&node.data));
        let is_model_row =
            (picker || select) && target_node.is_some_and(|node| wire::model_picker(&node.data));
        let is_history_event = (is_history_node
            && (select
                || picker
                || (event["ev"] == "action" && matches!(act, "close" | "insert" | "clear"))))
            || (raw && surface.has_history_picker());
        let is_raw_escape_hotkeys = raw && event["raw"] == "\x1b" && surface.has_hotkeys_sheet();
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
                || model_id
                    .and_then(|id| id.strip_prefix("localtest/"))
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
                || side
                || enqueue
                || edit
                || matches!(act, "approve" | "deny" | "interrupt")
                || stop(surface).is_none());
        let checked = if eligible && send && !intent["files"].is_null() {
            Some(
                self.files
                    .select_verified(self.home, self.catalog.pictures(), &intent["files"]),
            )
        } else {
            None
        };
        let verified = checked.as_ref().and_then(|result| result.as_ref().ok());
        let rendered =
            verified.and_then(|files| files.render(event["text"].as_str()?, &intent["file_slots"]));
        let files_ready =
            intent["files"].is_null() && intent["file_slots"].is_null() || rendered.is_some();
        let checkpoint = (eligible
            && files_ready
            && verified.is_none()
            && send
            && !side
            && !enqueue
            && !text.starts_with('/')
            && !text.contains("omp-paste:"))
        .then(|| sessions::Checkpoint::capture(self.home, self.root().unwrap_or_default(), text));
        let req_id = self.sent.next_req_id();
        let submitted = if eligible && files_ready {
            self.wire.submit_rendered_files_with_req(
                intent,
                &grant,
                input,
                verified.map_or("", |files| files.refs()),
                rendered.as_deref(),
                Some(&req_id),
            )?
        } else {
            None
        };
        if edit && submitted.is_none() {
            return deliver_value(
                ui,
                json!({"op":"ack","edit":true,"binding":intent["binding"],"accepted":false,"keep":true,"text":event["text"]}),
            );
        }
        if let Some(submitted) = submitted {
            if let Some(Ok(files)) = checked {
                self.files.hold(files);
            }
            if send && !side {
                self.checkpoint = checkpoint;
                if !enqueue {
                    self.report_due = Some(Instant::now() + Duration::from_millis(500));
                }
            }
            let (command, composer) = match submitted {
                Submitted::Composer(ComposerAction::Command(command)) => (Some(command), None),
                Submitted::Composer(ComposerAction::Change(change)) => {
                    (None, Some(change.receipt(surface)))
                }
                Submitted::Legacy => (None, None),
            };
            if (send && wire::exit(text)) || command.is_some_and(wire::exit) {
                self.exiting = true;
                return Ok(());
            }
            let action = classify_action(ActionFlags {
                command,
                has_composer: composer.is_some(),
                side,
                enqueue,
                send,
                text,
                raw,
                event,
                is_raw_escape_hotkeys,
                edit,
                is_hotkeys_close,
                is_history_node,
                select,
                picker,
                act,
                is_model_row,
                has_panel: panel.is_some(),
            });
            let expected = match action {
                "history.select" => event.get("item").cloned(),
                "raw.history.key" => history_snapshot(surface),
                "model.select" => Some(json!({"id":event["id"],"item":event["item"]})),
                _ => None,
            };
            self.sent.insert(Receipt {
                req: req_id,
                binding: grant,
                prompts: if send { prompts(surface) } else { 0 },
                rejected,
                action: action.into(),
                sent: Instant::now(),
                edit: edit.then(|| event.clone()),
                expected,
                panel,
                composer,
                explicit: None,
            });
            if is_session_switch(action) {
                deliver(ui, &HostToUi::notice("正在切换会话…", true))?;
            }
        } else {
            deliver(
                ui,
                &HostToUi::ack(intent["binding"].clone(), false, true),
            )?;
            if let Some(Err(error)) = checked {
                deliver(
                    ui,
                    &HostToUi::FilesError {
                        binding: grant,
                        sf: surface.id.clone().into(),
                        name: error.name,
                        reason: error.reason.into(),
                    },
                )?;
            }
            let message = if !files_ready && eligible {
                "附件未通过核验。正文和其他附件已保留。"
            } else if !allowed && act == "approve" {
                "仅支持当前工作区内明确的单文件写入。"
            } else if early {
                "请确认当前审批内容后再允许。"
            } else {
                "未发送。请检查当前会话、权限和操作。"
            };
            deliver(ui, &HostToUi::notice(message, false))?;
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
                .current()
                .is_some_and(|r| r.action == "send" && prompts(surface) <= r.prompts)
            {
                return Ok(());
            }
            self.connection.take();
            return Ok(());
        };
        if !surface.interactive(stop)
            || self
                .sent
                .current()
                .is_some_and(|r| r.action == "interrupt")
        {
            return Ok(());
        }
        let event = json!({"ev":"action","sf":surface.id,"id":stop.data["id"],"act":"interrupt"});
        let (grant, rejected) = self.inspect()?;
        let window = grant["window"]
            .as_str()
            .filter(|w| valid_window_id(w))
            .ok_or_else(permission)?;
        let intent = json!({"window":window,"binding":grant,"event":event});
        let req_id = self.sent.next_req_id();
        if grant["root"].as_str() != self.root()
            || !self
                .wire
                .submit_rendered_files_with_req(&intent, &grant, input, "", None, Some(&req_id))?
                .is_some()
        {
            return Err(permission());
        }
        self.sent.insert(Receipt {
            req: req_id,
            binding: grant,
            prompts: 0,
            rejected,
            action: "interrupt".into(),
            sent: Instant::now(),
            edit: None,
            expected: None,
            panel: None,
            composer: None,
            explicit: None,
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
