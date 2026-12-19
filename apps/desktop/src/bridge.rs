//! 将同一根的 TSP 视图转发给 Rune。消息、工具及审批都由 OMP 结算。
use crate::{deliver, rpc, wire::Wire};
use serde_json::{Value, json};
use std::fs::File;
use std::io::{self, BufRead, BufReader, Write};
use std::process::ChildStdin;
use std::time::{Duration, Instant};

struct Connection {
    stream: BufReader<File>,
    root: String,
}

impl Connection {
    fn grant(&mut self) -> io::Result<Value> {
        self.stream.get_mut().write_all(b"{\"op\":\"binding\"}\n")?;
        let mut line = String::new();
        self.stream.read_line(&mut line)?;
        let mut reply: Value = serde_json::from_str(&line)?;
        let grant = reply["binding"].take();
        if grant["root"] != self.root || grant["window"] != "main" {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(grant)
    }
}

#[derive(Default)]
pub struct Bridge {
    wire: Wire,
    connection: Option<Connection>,
    mounted: Option<(String, Instant)>,
    sent: Option<(Value, usize)>,
}

fn nodes(view: &Value) -> impl Iterator<Item = &Value> {
    view["nodes"].as_array().into_iter().flatten()
}

fn stop(view: &Value) -> Option<&Value> {
    nodes(view).find(|n| {
        matches!(
            n["p"]["role"].as_str(),
            Some("omp.composer.stop" | "omp.working.stop")
        ) && n["p"]["actions"]["click"] == "interrupt"
    })
}

fn prompts(view: &Value) -> usize {
    nodes(view).filter(|n| n["p"]["role"] == "omp.user").count()
}

impl Bridge {
    pub fn connected(&self) -> bool {
        self.connection.is_some()
    }

    pub fn connect(&mut self, pipe: File, identity: &Value, ui: &mut ChildStdin) -> io::Result<()> {
        let root = identity["root"]
            .as_str()
            .ok_or(io::ErrorKind::InvalidData)?
            .to_owned();
        self.connection = Some(Connection {
            stream: BufReader::new(pipe),
            root,
        });
        self.refresh(ui)
    }

    pub fn feed(
        &mut self,
        bytes: &[u8],
        input: &mut ChildStdin,
        ui: &mut ChildStdin,
    ) -> io::Result<()> {
        if self.wire.feed(bytes, input)? && self.connected() {
            self.refresh(ui)?;
        }
        Ok(())
    }

    fn refresh(&mut self, ui: &mut ChildStdin) -> io::Result<()> {
        let grant = self.connection.as_mut().unwrap().grant()?;
        let Some(view) = self.wire.view(&grant) else {
            return Ok(());
        };
        let request = grant["approval"].as_str().unwrap_or_default();
        if request.is_empty() {
            self.mounted = None;
        } else if self.mounted.as_ref().is_none_or(|(id, _)| id != request) {
            self.mounted = Some((request.into(), Instant::now()));
        }
        // 管道写入成功仅代表已送达进程。等用户消息或忙态回显，避免在启动时误清草稿。
        if let Some((original, count)) = &self.sent
            && (prompts(&view) > *count || stop(&view).is_some() || original != &grant)
        {
            deliver(
                ui,
                &json!({"op":"ack","binding":original,"keep":original != &grant}),
            )?;
            self.sent = None;
        }
        deliver(ui, &view)
    }

    pub fn send(
        &mut self,
        intent: &Value,
        input: &mut ChildStdin,
        ui: &mut ChildStdin,
    ) -> io::Result<()> {
        let Some(peer) = &mut self.connection else {
            return Ok(());
        };
        let grant = peer.grant()?;
        let Some(view) = self.wire.view(&grant) else {
            return Ok(());
        };
        let send = intent["event"]["ev"] == "send";
        // 审批出现后 500ms 内，原对话框仍禁止允许。不得排队补点。
        let early = intent["event"]["act"] == "approve"
            && !self.mounted.as_ref().is_some_and(|(id, at)| {
                grant["approval"] == *id && at.elapsed() >= Duration::from_millis(500)
            });
        let accepted = !early
            && self.sent.is_none()
            && (!send || stop(&view).is_none())
            && self.wire.submit(intent, &grant, input)?;
        if accepted && send {
            self.sent = Some((grant, prompts(&view)));
        } else {
            deliver(
                ui,
                &json!({"op":"ack","binding":intent["binding"],"keep":true}),
            )?;
            if !accepted {
                let text = if early {
                    "请确认当前审批内容后再允许。"
                } else {
                    "未发送。请检查当前状态，单对话仅支持普通文本。"
                };
                deliver(ui, &json!({"op":"notice","text":text,"readonly":false}))?;
            }
        }
        Ok(())
    }

    pub fn close(&mut self, input: &mut ChildStdin) -> io::Result<()> {
        let Some(mut peer) = self.connection.take() else {
            return Ok(());
        };
        let grant = peer.grant()?;
        if let Some(view) = self.wire.view(&grant)
            && let Some(button) = stop(&view)
        {
            let event = json!({"ev":"action","sf":view["sf"],"id":button["id"],"act":"interrupt"});
            let intent = json!({"window":"main","binding":grant,"event":event});
            self.wire.submit(&intent, &grant, input)?;
        }
        rpc::disconnect(peer.stream.into_inner())
    }
}
