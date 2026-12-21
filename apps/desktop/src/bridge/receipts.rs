//! 按 `req` ID 跟踪在途回执并解析 `binding.receipts` 显式回执状态。
use super::{Bridge, RPC_TIMEOUT};
use crate::{
    deliver,
    wire::{self, ComposerReceipt, SurfaceExt},
};
use omp_protocol::{
    ipc::HostToUi,
    surface::{Node, Surface, mounted_panel::PanelAction},
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{self, Write},
    time::Instant,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ExplicitReceipt {
    Accepted,
    Rejected(Option<String>),
}

pub(crate) struct Receipt {
    pub(crate) req: String,
    pub(crate) binding: Value,
    pub(crate) prompts: usize,
    pub(crate) rejected: u64,
    pub(crate) action: String,
    pub(crate) sent: Instant,
    pub(crate) edit: Option<Value>,
    pub(crate) expected: Option<Value>,
    pub(crate) panel: Option<PanelAction>,
    pub(crate) composer: Option<ComposerReceipt>,
    pub(crate) explicit: Option<ExplicitReceipt>,
}

#[derive(Default)]
pub(crate) struct ReceiptTracker {
    next_seq: u64,
    active: HashMap<String, Receipt>,
    current: Option<String>,
}

impl ReceiptTracker {
    pub(crate) fn next_req_id(&mut self) -> String {
        self.next_seq = self.next_seq.saturating_add(1);
        format!("r-{}", self.next_seq)
    }

    pub(crate) fn insert(&mut self, receipt: Receipt) {
        let req = receipt.req.clone();
        self.active.insert(req.clone(), receipt);
        self.current = Some(req);
    }

    pub(crate) fn current(&self) -> Option<&Receipt> {
        let key = self.current.as_deref()?;
        self.active.get(key)
    }

    #[cfg(test)]
    pub(crate) fn current_mut(&mut self) -> Option<&mut Receipt> {
        let key = self.current.as_deref()?;
        self.active.get_mut(key)
    }

    pub(crate) fn is_some(&self) -> bool {
        self.current().is_some()
    }

    pub(crate) fn pending_ids(&self) -> Vec<&str> {
        self.active.keys().map(String::as_str).collect()
    }

    pub(crate) fn is_none(&self) -> bool {
        !self.is_some()
    }

    pub(crate) fn take_current(&mut self) -> Option<Receipt> {
        let key = self.current.take()?;
        self.active.remove(&key)
    }

    /// 严格按 `req` 匹配宿主返回的 `receipts` 数组，不混淆无关请求。
    pub(crate) fn apply_snapshot(&mut self, snapshot: &Value) {
        let Some(items) = snapshot["receipts"].as_array() else {
            return;
        };
        for item in items {
            let Some(req) = item["req"].as_str() else {
                continue;
            };
            let Some(receipt) = self.active.get_mut(req) else {
                continue;
            };
            let status = item["status"].as_str();
            let accepted = item["accepted"].as_bool();
            if status == Some("rejected") || accepted == Some(false) {
                let reason = item["reason"].as_str().map(str::to_owned);
                receipt.explicit = Some(ExplicitReceipt::Rejected(reason));
            } else if (status == Some("accepted") || accepted == Some(true))
                && receipt.explicit.is_none()
            {
                receipt.explicit = Some(ExplicitReceipt::Accepted);
            }
        }
    }
}

pub(crate) fn is_session_switch(action: &str) -> bool {
    action == "/new" || wire::exit(action) || action.starts_with("/resume ")
}

pub(crate) fn history_snapshot(surface: &Surface) -> Option<Value> {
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

pub(crate) fn stop(surface: &Surface) -> Option<&Node> {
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

pub(crate) fn prompts(surface: &Surface) -> usize {
    surface
        .nodes
        .values()
        .filter(|n| n.data["p"]["role"] == "omp.user")
        .count()
}

pub(crate) fn format_rejection_notice(panel_timeout: bool, explicit_reason: Option<&str>) -> &'static str {
    if panel_timeout {
        "未收到面板更新，请核对当前状态。未重新发送。"
    } else if matches!(explicit_reason, Some("stale_binding" | "wizard_expired")) {
        "原输入授权已失效，未重新发送。"
    } else if explicit_reason.is_some() {
        "请求已被宿主拒绝，未重新发送。"
    } else {
        "原输入授权已失效，未重新发送。"
    }
}

pub(super) struct ActionFlags<'a> {
    pub(super) command: Option<&'static str>,
    pub(super) has_composer: bool,
    pub(super) side: bool,
    pub(super) enqueue: bool,
    pub(super) send: bool,
    pub(super) text: &'a str,
    pub(super) raw: bool,
    pub(super) event: &'a Value,
    pub(super) is_raw_escape_hotkeys: bool,
    pub(super) edit: bool,
    pub(super) is_hotkeys_close: bool,
    pub(super) is_history_node: bool,
    pub(super) select: bool,
    pub(super) picker: bool,
    pub(super) act: &'a str,
    pub(super) is_model_row: bool,
    pub(super) has_panel: bool,
}

pub(super) fn classify_action<'a>(flags: ActionFlags<'a>) -> &'a str {
    if let Some(command) = flags.command {
        command
    } else if flags.has_composer {
        "composer"
    } else if flags.side {
        "btw"
    } else if flags.enqueue {
        "enqueue"
    } else if flags.send {
        if flags.text.starts_with('/') {
            flags.text
        } else {
            "send"
        }
    } else if flags.raw {
        match flags.event["raw"].as_str() {
            Some("\x12") => "raw.history.open",
            Some("\x1b") if flags.is_raw_escape_hotkeys => "hotkeys.close",
            Some("\x1b") => "history.close",
            _ => "raw.history.key",
        }
    } else if flags.edit {
        "edit"
    } else if flags.is_hotkeys_close {
        "hotkeys.close"
    } else if flags.is_history_node {
        if flags.select {
            "history.select"
        } else if flags.picker {
            "history.activate"
        } else {
            match flags.act {
                "insert" => "history.insert",
                "clear" => "history.clear",
                _ => "history.close",
            }
        }
    } else if flags.picker {
        "activate"
    } else if flags.is_model_row && flags.select {
        "model.select"
    } else if flags.has_panel {
        "panel"
    } else {
        flags.act
    }
}

impl Bridge<'_> {
    pub(super) fn settle_pending(
        &mut self,
        grant: &Value,
        rejected: u64,
        submitted: u64,
        side_open: u64,
        surface: &Surface,
        ui: &mut impl Write,
    ) -> io::Result<(bool, Option<Value>, bool)> {
        let mut sync_draft = false;
        let mut edit_ack = None;
        let mut changed_model = false;
        let Some(r) = self.sent.current() else {
            return Ok((sync_draft, edit_ack, changed_model));
        };
        let explicit_rejected = matches!(r.explicit, Some(ExplicitReceipt::Rejected(_)));
        let explicit_accepted = matches!(r.explicit, Some(ExplicitReceipt::Accepted));
        let (composer_resolved, draft_changed) = r
            .composer
            .as_ref()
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
            "enqueue" => {
                r.binding == *grant
                    && (submitted > self.submitted
                        || side_open > self.side_open
                        || prompts(surface) > r.prompts)
            }
            "btw" => r.binding == *grant && side_open > self.side_open,
            "interrupt" => stop(surface).is_none() || explicit_accepted,
            "approve" | "deny" => r.binding["approval"] != grant["approval"] || explicit_accepted,
            "/hotkeys" => surface.has_hotkeys_sheet(),
            "hotkeys.close" => !surface.has_hotkeys_sheet(),
            "raw.history.open" => surface.has_history_picker(),
            "history.close" | "history.activate" | "history.insert" => {
                !surface.has_history_picker()
            }
            "history.select" => history_snapshot(surface).is_some_and(|snap| {
                r.expected
                    .as_ref()
                    .is_some_and(|item| snap["selected"] == *item)
            }),
            "history.clear" => {
                history_snapshot(surface).is_some_and(|snap| snap["query"] == "")
            }
            "raw.history.key" => history_snapshot(surface).as_ref() != r.expected.as_ref(),
            "status.model" => surface.nodes.values().any(|n| wire::model_picker(&n.data)),
            "activate" | "close" => !surface.nodes.values().any(|n| wire::model_picker(&n.data)),
            "model.select" => r.expected.as_ref().is_some_and(|expected| {
                r.binding == *grant
                    && expected["id"]
                        .as_str()
                        .and_then(|id| surface.nodes.get(id))
                        .is_some_and(|n| {
                            wire::model_picker(&n.data)
                                && surface.visible(n)
                                && n.data["p"]["selected"] == expected["item"]
                        })
            }),
            _ => explicit_accepted,
        };
        let overlay_wait = matches!(
            r.action.as_str(),
            "/hotkeys"
                | "enqueue"
                | "btw"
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
            && !resolved
            && r.sent.elapsed() >= RPC_TIMEOUT;
        let refused = explicit_rejected
            || rejected > r.rejected
            || panel_timeout
            || (r.edit.is_some() && !resolved && r.sent.elapsed() >= RPC_TIMEOUT);
        if refused || resolved || r.binding != *grant {
            let r = self.sent.take_current().unwrap();
            self.files.release();
            sync_draft = (draft_changed
                || matches!(r.action.as_str(), "history.activate" | "history.insert"))
                && resolved
                && !refused;
            changed_model |= r.action == "activate" && resolved && !refused;
            let keep = refused
                || !resolved
                || (!matches!(r.action.as_str(), "send" | "enqueue" | "btw")
                    && !is_session_switch(&r.action)
                    && r.action != "/hotkeys");
            let accepted = resolved && !refused;
            if let Some(expected) = &r.edit {
                edit_ack = Some(json!({
                    "op":"ack","binding":r.binding,"edit":true,
                    "accepted":accepted,"keep":true,"text":expected["text"]
                }));
            } else {
                deliver(ui, &HostToUi::ack(r.binding, accepted, keep))?;
            }
            if refused {
                let explicit_reason = match &r.explicit {
                    Some(ExplicitReceipt::Rejected(reason)) => reason.as_deref(),
                    _ => None,
                };
                let text = format_rejection_notice(panel_timeout, explicit_reason);
                deliver(ui, &HostToUi::notice(text, false))?;
            }
            if r.action == "send" && resolved && !refused {
                self.turn_completed = true;
                if r.prompts == 0 {
                    self.list_due = true;
                }
            }
        }
        Ok((sync_draft, edit_ack, changed_model))
    }
}
