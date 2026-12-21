//! 同根代理只由 RPC 列出，查看右栏不改变 OMP 的主会话焦点。
use super::{State, emit, seconds};
use crate::{controls, label};
#[cfg(feature = "test-harness")]
use rune::Runtime;
use rune::{Color, El, Key, KeyEvent, TextEdit, TextStyle, Tx, col, el, row, text_input};
use serde_json::{Value, json};
use std::time::Instant;

#[derive(Default)]
pub(crate) struct Agents {
    entries: Vec<Entry>,
    current: Option<usize>,
    pending: Option<(String, String)>,
}

struct Entry {
    id: String,
    status: &'static str,
    draft: TextEdit,
}

impl Agents {
    pub(crate) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub(crate) fn listed(&self) -> impl Iterator<Item = (&str, &str)> {
        self.entries
            .iter()
            .map(|item| (item.id.as_str(), item.status))
    }

    fn selected(&self) -> Option<&Entry> {
        self.current.and_then(|index| self.entries.get(index))
    }

    /// UI 只保存列出的目标和各自的未提交编辑。传入列表必须属于当前绑定。
    fn refresh(&mut self, list: &[Value]) {
        let mut old = std::mem::take(&mut self.entries);
        let selected = self.current.and_then(|i| old.get(i)).map(|e| e.id.clone());
        for item in list {
            let Some(id) = item["id"].as_str() else {
                continue;
            };
            let status = match item["status"].as_str() {
                Some("running" | "working") => "进行中",
                Some("idle") => "空闲",
                Some("parked") => "已暂停",
                _ => "查看动态",
            };
            let draft = old
                .iter()
                .position(|e| e.id == id)
                .map(|index| old.swap_remove(index).draft)
                .unwrap_or_default();
            self.entries.push(Entry {
                id: id.into(),
                status,
                draft,
            });
        }
        self.current = self
            .entries
            .iter()
            .position(|e| Some(&e.id) == selected.as_ref());
    }

    #[cfg(feature = "test-harness")]
    pub(super) fn observe(&self, rt: &Runtime<State>) -> Value {
        if self.entries.is_empty() {
            return Value::Null;
        }
        let bounds = |id: &str| rt.presented(id).map(|b| b.0);
        let buttons: Vec<_> = self
            .entries
            .iter()
            .enumerate()
            .map(|(i, e)| json!([e.id, bounds(&format!("open-agent-{i}"))]))
            .collect();
        let chosen = self.selected();
        json!({"buttons":buttons, "current":chosen.map(|e| &e.id),
            "draft":chosen.map(|e| &e.draft.text),"pending":self.pending.is_some(),
            "field":bounds("supplement"),"close":bounds("close-agent"),"send":bounds("send-agent"),
            "locate":bounds("locate-approval")})
    }

    pub(crate) fn strip(&self) -> Option<El> {
        if self.entries.is_empty() {
            return None;
        }
        let mut strip = row().w_full().gap(8.).center_y().child(label(
            format!("代理 · {}", self.entries.len()),
            13.,
            500.,
            0x72798a,
        ));
        for (i, agent) in self.entries.iter().enumerate() {
            let active = self.current == Some(i);
            let name = format!("{} · {}", agent.id, agent.status);
            strip = strip.child(
                row()
                    .key(format!("open-agent-{i}"))
                    .h(32.)
                    .center()
                    .px(12.)
                    .radius(16.)
                    .fill(Color::srgb(if active { 0xeceaff } else { 0xf4f5f9 }))
                    .child(label(name, 13., 500., 0x444966))
                    .focusable(true)
                    .on_press(move |s: &mut State, tx: &mut Tx| {
                        tx.instant();
                        s.live.agents.current = Some(i);
                        if !s.read_only && !s.show_approval {
                            tx.focus("supplement", false);
                        }
                    }),
            );
        }
        Some(strip)
    }
}

pub(super) fn command(s: &mut State, msg: &Value) {
    if msg["binding"] != s.live.binding || !s.live.attached() {
        return;
    }
    let agents = &mut s.live.agents;
    if msg["op"] == "agents" {
        if let Some(entries) = msg["entries"].as_array() {
            agents.refresh(entries);
        }
    } else if agents
        .pending
        .as_ref()
        .is_some_and(|(id, _)| msg["target"] == *id)
        && let Some((target, text)) = agents.pending.take()
    {
        if msg["accepted"] == true
            && let Some(agent) = agents
                .entries
                .iter_mut()
                .find(|e| e.id == target && e.draft.text == text)
        {
            agent.draft = TextEdit::default();
        }
    }
}

fn close(s: &mut State, tx: &mut Tx) {
    tx.instant();
    s.live.agents.current = None;
    if !s.read_only {
        let ring = crate::shell::keep_ring(tx);
        tx.focus(
            if s.show_approval {
                "approval"
            } else {
                "editor"
            },
            ring,
        );
    }
}

/// 只在用户明确点击或按发送键时冻结 RPC 目标，不写主编辑器。
fn send(s: &mut State) {
    if s.live.is_client()
        || s.show_approval
        || !controls::active(s)
        || s.live.agents.pending.is_some()
    {
        return;
    }
    let Some(agent) = s.live.agents.selected() else {
        return;
    };
    if agent.draft.text.trim().is_empty() || agent.draft.is_composing() {
        return;
    }
    let event = json!({"ev":"agent","sf":s.live.surface,"id":agent.id,"text":agent.draft.text});
    s.live.agents.pending = Some((agent.id.clone(), agent.draft.text.clone()));
    emit(json!({"kind":"intent","window":s.live.key,"tag":s.live.tag,
        "binding":s.live.binding,"event":event,"t":seconds(Instant::now())}));
}

fn submit(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if ev.key != Key::Enter || ev.mods.shift || ev.mods.alt || ev.mods.ctrl || ev.mods.logo {
        return false;
    }
    if !tx.key_repeat() {
        send(s);
    }
    true
}

/// 没有可读的代理全文时只展示原生摘要，不把主会话的消息拼到右栏。
pub(crate) fn drawer(s: &State) -> Option<El> {
    let agent = s.live.agents.selected()?;
    let mut pane = col()
        .w(300.)
        .h_full()
        .padding(18.)
        .gap(14.)
        .fill(Color::srgb(0xf8f9fc))
        .child(
            row()
                .w_full()
                .center_y()
                .justify_between()
                .child(label(&agent.id, 16., 600., 0x1d2231))
                .child(
                    label("收起右侧抽屉", 12., 500., 0x636b7c)
                        .key("close-agent")
                        .focusable(true)
                        .on_press(close),
                ),
        )
        .child(label(agent.status, 13., 400., 0x676e7d));
    if s.show_approval {
        pane = pane.child(label("等待确认", 14., 500., 0x1d2231)).child(
            label("到主输入器查看待确认请求", 14., 500., 0x5445c6)
                .key("locate-approval")
                .focusable(true)
                .on_press(close),
        );
    } else if s.read_only {
        pane = pane.child(label("仅查看动态", 14., 400., 0x676e7d));
    } else {
        let input = text_input(&agent.draft, TextStyle::new(15., 400.))
            .key("supplement")
            .w_full()
            .min_h(76.)
            .color(Color::srgb(0x191c2a))
            .placeholder("向此代理补充…", Color::srgb(0x787e90))
            .on_edit(|s: &mut State| {
                let a = &mut s.live.agents;
                &mut a.entries[a.current.unwrap()].draft
            })
            .on_key_preview(submit);
        let enabled = !agent.draft.text.trim().is_empty() && s.live.agents.pending.is_none();
        let button = row()
            .key("send-agent")
            .center()
            .size(64., 32.)
            .radius(16.)
            .fill(Color::srgb(if enabled { 0x3f3c66 } else { 0xe6e9f2 }))
            .child(label(
                "发送",
                14.,
                600.,
                if enabled { 0xffffff } else { 0x767d8f },
            ))
            .focusable(enabled)
            .on_press(send);
        pane = pane.child(el().grow(1.)).child(
            col()
                .w_full()
                .padding(14.)
                .radius(18.)
                .fill(Color::WHITE)
                .border(1., Color::srgb(0xdce0e7))
                .child(input)
                .child(
                    row()
                        .w_full()
                        .justify_between()
                        .center_y()
                        .child(label("回车发送", 12., 400., 0x777d90))
                        .child(button),
                ),
        );
    }
    Some(pane)
}
