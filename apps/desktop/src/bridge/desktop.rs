//! 非 TSP 的定向 RPC（queue/side/paste/messages/usage）、工作区文件检验与审批目标校验。
use super::{Bridge, same_valid_window};
use crate::{deliver, wire::SurfaceExt};
use omp_protocol::{
    ipc::HostToUi,
    surface::{Surface, malformed},
};
use serde_json::{Value, json};
use std::io::{self, Write};
use std::path::Path;

const MAX_SIDE_PASTE_BYTES: usize = 4 * 1024 * 1024;
const SIDE_PASTE_PREFIX: &str = "omp-paste:";

fn side_paste_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                matches!(b, b'0'..=b'9' | b'a'..=b'f')
            }
        })
}

fn side_paste_token(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| s.strip_prefix(SIDE_PASTE_PREFIX))
        .is_some_and(side_paste_uuid)
}

fn side_paste_text(value: &Value, allow_empty: bool) -> bool {
    value
        .as_str()
        .is_some_and(|s| (allow_empty || !s.is_empty()) && s.len() <= MAX_SIDE_PASTE_BYTES)
}

pub(super) fn valid_side_paste(paste: &Value, surface_id: &Value) -> bool {
    let Some(fields) = paste.as_object() else {
        return false;
    };
    match paste["kind"].as_str() {
        Some("start") => {
            fields.len() == 7
                && &paste["surface"] == surface_id
                && paste["editor"].as_str().is_some_and(|s| {
                    s.starts_with("side:") && s.len() <= 128 && !s.chars().any(char::is_control)
                })
                && paste["anchor"]
                    .as_u64()
                    .is_some_and(|n| n <= MAX_SIDE_PASTE_BYTES as u64)
                && paste["focus"]
                    .as_u64()
                    .is_some_and(|n| n <= MAX_SIDE_PASTE_BYTES as u64)
                && paste["raw"].is_boolean()
                && side_paste_text(&paste["text"], false)
        }
        Some("answer") => {
            fields.len() == 3
                && fields.contains_key("name")
                && paste["question"].as_str().is_some_and(side_paste_uuid)
                && (paste["name"].is_null()
                    || paste["name"].as_str().is_some_and(|name| {
                        name.len() <= 64 && !name.chars().any(char::is_control)
                    }))
        }
        Some("view" | "expand") => fields.len() == 2 && side_paste_token(&paste["token"]),
        Some("update") => {
            fields.len() == 4
                && side_paste_token(&paste["token"])
                && matches!(paste["mode"].as_str(), Some("capsule" | "local" | "wrap"))
                && side_paste_text(&paste["text"], true)
        }
        _ => false,
    }
}

pub(super) fn permission() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

pub(super) fn deliver_value(ui: &mut impl Write, value: Value) -> io::Result<()> {
    let msg: HostToUi = serde_json::from_value(value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    deliver(ui, &msg)
}

/// 只向当前根交付已登记代理的公开字段。
pub(super) fn agent_entries(reply: &Value, root: &str) -> io::Result<Vec<Value>> {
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

/// 当前只开放专用 workspace 下的单文件写入。只读操作、多个候选目标或路径不明时不代批。
pub(super) fn local_write(surface: &Surface, home: &Path) -> bool {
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

impl Bridge<'_> {
    pub(super) fn desktop(
        &mut self,
        intent: &Value,
        grant: &Value,
        op: &str,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        let event = &intent["event"];
        let action = &event["action"];
        let refuse = |ui: &mut dyn Write| {
            let mut writer = ui;
            deliver(
                &mut writer,
                &HostToUi::ack(intent["binding"].clone(), false, true),
            )
        };
        let Some(surface) = self.wire.surface() else {
            return refuse(ui);
        };
        if self.sent.is_some()
            || grant["root"].as_str() != self.root()
            || intent["binding"] != *grant
            || !same_valid_window(intent, grant)
            || grant["approval"] != ""
            || event["sf"] != surface.id
            || surface.suspended
            || surface.blocking_panel()
            || surface.has_history_picker()
            || surface.has_hotkeys_sheet()
            || !action.is_object()
            || action.get("refs").is_some()
            || event
                .as_object()
                .is_none_or(|obj| obj.len() != if op == "paste" { 4 } else { 3 })
            || (op == "paste"
                && !self
                    .wire
                    .permits_paste(action, grant, &event["sf"], &event["id"]))
            || (op == "side"
                && action["kind"] == "paste"
                && (action.as_object().is_none_or(|m| m.len() != 2)
                    || !valid_side_paste(&action["paste"], &event["sf"])))
            || intent.get("level").is_some()
            || intent.get("composer").is_some()
        {
            return refuse(ui);
        }
        if op == "usage" {
            if !intent["files"].is_null() || action.as_object().is_none_or(|obj| !obj.is_empty()) {
                return refuse(ui);
            }
            let (current, _, snapshot) = self.desktop_snapshot()?;
            if current != *grant || !snapshot["status"].is_object() {
                return refuse(ui);
            }
            return deliver_value(
                ui,
                json!({"op":"ack","binding":grant,"accepted":true,"keep":true,"result":snapshot["status"]}),
            );
        }
        let mut request = json!({"op":op,"binding":grant,"action":action});
        let files;
        if !intent["files"].is_null() {
            if op != "side" || !matches!(action["kind"].as_str(), Some("start" | "follow")) {
                return refuse(ui);
            }
            let Ok(verified) =
                self.files
                    .select_verified(self.home, self.catalog.pictures(), &intent["files"])
            else {
                return refuse(ui);
            };
            files = verified;
            request["action"]["refs"] = json!(files.refs());
        }
        let mut reply = self
            .connection
            .as_ref()
            .ok_or(io::ErrorKind::NotConnected)?
            .query_json(request)?;
        if reply["accepted"] != true || reply["binding"] != *grant {
            return refuse(ui);
        }
        if let Some(next) = reply.get("next") {
            if op != "side"
                || action["kind"] != "branch"
                || next["host"] != grant["host"]
                || next["root"] == grant["root"]
                || next["window"] != grant["window"]
                || next["epoch"] == grant["epoch"]
                || next["approval"] != ""
                || reply["result"]["root"] != next["root"]
                || reply["result"]["ok"] != true
            {
                return Err(permission());
            }
            self.branch = Some(next.clone());
        }
        reply["op"] = "ack".into();
        reply["keep"] = true.into();
        deliver_value(ui, reply)?;
        if op == "messages" || op == "paste" || (op == "side" && action["kind"] == "paste") {
            return Ok(());
        }
        self.refresh(None, ui)
    }

    pub(super) fn desktop_files(
        &mut self,
        intent: &Value,
        event: &Value,
        grant: &Value,
        ui: &mut impl Write,
    ) -> io::Result<()> {
        let allowed = same_valid_window(intent, grant)
            && intent["binding"] == *grant
            && grant["root"].as_str() == self.root()
            && self.sent.is_none()
            && self.wire.accepts_files(event, grant);
        let mut entries = Vec::new();
        let mut errors = Vec::new();
        if allowed && let Some(items) = event["items"].as_array() {
            let pictures = self.catalog.pictures();
            for item in items.iter().take(32) {
                let Some(name) = item["name"].as_str() else {
                    continue;
                };
                let result = if let Some(data) = item["data"].as_str() {
                    self.files.import_file(self.home, pictures, name, data)
                } else {
                    self.files.inspect_file(self.home, pictures, name)
                };
                match result {
                    Ok(entry) => entries.push(entry),
                    Err(error) => errors.push(json!({"name":error.name,"reason":error.reason})),
                }
            }
        }
        deliver(
            ui,
            &HostToUi::FilesResult {
                binding: intent["binding"].clone(),
                sf: event["sf"].clone(),
                request: event["request"].clone(),
                accepted: allowed,
                entries,
                errors,
            },
        )
    }
}
