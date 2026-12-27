//! Transient suggestions are valid only for the session, revision and caret that asked.
mod icons;
mod keys;
mod models;
mod view;

use super::{OmpAppShell, panels::Panel, widgets::*};
use omp_protocol::{ComposerAction as Act, ComposerReply};
use rune::{Key, KeyEvent, Tx};
use rune_edit::TextEdit;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const NAMES: [&str; 7] = ["文件", "模型", "会话", "Git", "集成", "SSH", "密钥"];
const SCOPE: [&str; 7] = ["files", "models", "chat", "git", "integrations", "ssh", "secrets"];
const PREFIX: [&str; 7] = ["", "m:", "chat:", "git:", "int:", "ssh:", "s:"];

#[derive(Default, Clone, Deserialize)]
#[serde(default)]
struct Item {
    label: String,
    insert: String,
    detail: String,
    directory: bool,
    args: bool,
    children: bool,
    disabled: bool,
    levels: Vec<String>,
    vision: Option<bool>,
    provider: String,
    context: Option<u64>,
    cost: Option<f64>,
    roles: Vec<String>,
    score: Option<f64>,
    speed: Option<f64>,
    point: Option<String>,
}

#[derive(PartialEq, Clone, Copy, Default)]
pub(super) struct Stamp(u64, usize, usize);
impl Stamp {
    pub(super) fn at(e: &TextEdit) -> Self {
        Self(e.content_revision(), e.anchor, e.focus)
    }
}

#[derive(Default, PartialEq, Clone, Copy)]
enum Kind {
    #[default]
    Closed,
    Command,
    Reference,
    Once,
    Model,
}

#[derive(Default)]
pub(super) struct Completion {
    kind: Kind,
    scope: usize,
    query: String,
    start: usize,
    stamp: Stamp,
    awaiting: Option<String>,
    selected: usize,
    items: Vec<Item>,
    error: Option<String>,
    level: Option<usize>,
    ghost: Option<(String, String)>,
    predicting: Option<String>,
    pub filter: TextEdit,
    provider: String,
    chart: bool,
    sort: Option<bool>,
    armed: Option<(usize, u64)>,
}

#[derive(Default)]
pub(super) struct Preferences {
    predictions: HashMap<String, bool>,
    blocked: HashSet<String>,
    pending_model: HashMap<String, Option<String>>,
    pub vision: HashMap<String, bool>,
    pub thinking: HashMap<String, String>,
}

fn active_token(e: &TextEdit) -> Option<(Kind, usize, usize, String)> {
    if e.anchor != e.focus || e.is_composing() {
        return None;
    }
    let before = e.text.get(..e.focus)?;
    if let Some(q) = before.strip_prefix('/')
        && !q.contains('\n')
        && !q.contains('/')
        && q.matches(' ').count() <= 1
    {
        return Some((Kind::Command, 0, 0, q.into()));
    }
    if let Some(pos) = before.rfind("^@")
        && (pos == 0 || before[..pos].ends_with(char::is_whitespace))
        && !before[pos + 1..].contains(char::is_whitespace)
    {
        return Some((Kind::Once, 1, pos, before[pos + 1..].into()));
    }
    let pos = before.rfind(['@', '^'])?;
    if pos != 0 && !before[..pos].ends_with(char::is_whitespace) {
        return None;
    }
    let raw = &before[pos + 1..];
    if raw.contains('\n')
        || raw.ends_with('"') && raw.len() > 1
        || !raw.starts_with('"') && raw.contains(char::is_whitespace)
    {
        return None;
    }
    if before.as_bytes()[pos] == b'^' {
        return Some((Kind::Once, 1, pos, raw.into()));
    }
    let scope = (1..7).find(|&i| raw.starts_with(PREFIX[i])).unwrap_or(0);
    Some((Kind::Reference, scope, pos, raw[PREFIX[scope].len()..].into()))
}

impl OmpAppShell {
    pub(super) fn close_completion(&mut self) {
        self.completion = Default::default();
    }

    fn finish_ghost(&mut self, accept: bool, space: bool) {
        self.completion.predicting = None;
        if let Some((id, suffix)) = self.completion.ghost.take() {
            let accepted =
                accept && self.completion.stamp == Stamp::at(self.active_composer()) && !self.input_locked();
            if accepted {
                let d = self.active_composer_mut();
                d.insert(&if space { format!("{suffix} ") } else { suffix });
            }
            self.send_composer(Act::Feedback { id, accepted });
        }
    }

    pub(super) fn composer_changed(&mut self) {
        self.scenery.pulse();
        self.finish_ghost(false, false);
        let prior = self.completion.scope;
        let previous = self.completion.kind;
        self.close_completion();
        let edit = self.active_composer();
        if self.input_locked() || edit.is_composing() || self.editing_queue() {
            return;
        }
        let stamp = Stamp::at(edit);
        if let Some((kind, mut scope, start, query)) = active_token(edit) {
            if previous == Kind::Reference
                && kind == previous
                && scope == 0
                && prior > 0
                && edit.text.get(start + 1..edit.focus).is_some_and(|s| !s.contains(':'))
            {
                scope = prior
            }
            self.completion = Completion { kind, scope, start, query, stamp, ..Default::default() };
            self.lookup_completion();
        } else if edit.focus == edit.anchor
            && (edit.focus == edit.text.len() || edit.text[edit.focus..].starts_with('\n'))
            && !edit.text.trim().is_empty()
            && edit.text[..edit.focus].ends_with(char::is_alphabetic)
            && !edit.text.starts_with('/')
            && !edit.text.contains("://")
        {
            let prefix = &edit.text[..edit.focus];
            let first = prefix.ceil_char_boundary(prefix.len().saturating_sub(2048));
            let text = prefix[first..].to_string();
            self.completion.stamp = stamp;
            self.completion.predicting =
                Some(self.send_composer(Act::Predict { text, sentence: false, opt_in: false }));
        }
    }

    pub(super) fn predict_reply(&mut self) {
        if self
            .preferences
            .predictions
            .get(&self.active_session_id)
            .copied()
            .unwrap_or(self.conversation.predictions)
            && self.active_composer().text.is_empty()
            && !self.input_locked()
            && self.last_error.is_none()
            && self.conversation.queue.is_empty()
        {
            self.completion.stamp = Stamp::at(self.active_composer());
            self.completion.predicting =
                Some(self.send_composer(Act::Predict { text: String::new(), sentence: true, opt_in: true }));
        }
    }

    pub(super) fn prediction_command(&mut self, cmd: &str) -> bool {
        let enabled = match cmd {
            "/predict on" | "/predict 开启" => true,
            "/predict off" | "/predict 关闭" => false,
            "/predict" => {
                self.last_error =
                    Some("整句预测会额外使用模型用量。输入 /predict on 开启，/predict off 关闭".into());
                return true;
            }
            _ => return false,
        };
        let sid = self.active_session_id.clone();
        self.preferences.predictions.insert(sid, enabled);
        self.send_composer(Act::Predictions { enabled });
        self.active_composer_mut().replace_text_recorded("");
        self.close_completion();
        true
    }

    fn lookup_completion(&mut self) {
        let c = &mut self.completion;
        c.selected = 0;
        c.items.clear();
        c.error = None;
        c.level = None;
        let scope = if c.kind == Kind::Command { "commands" } else { SCOPE[c.scope] };
        let query = c.query.clone();
        if c.kind == Kind::Command {
            c.items = local_commands(&query);
        }
        self.completion.awaiting = Some(self.send_composer(Act::Complete { scope: scope.into(), query }));
    }

    fn change_scope(&mut self, i: usize, tx: &mut Tx) {
        self.completion.scope = i;
        self.lookup_completion();
        tx.scroll_into_view_in("completion-list", "completion-item-0");
        return_input(tx)
    }

    pub(super) fn receive_composer(&mut self, reply: ComposerReply) {
        if self.receive_model(&reply)
            || self.receive_figures(&reply)
            || self.attach_reply(&reply)
            || self.receive_aside(&reply)
        {
            return;
        }
        if reply.session_id != self.active_session_id || self.input_locked() {
            return;
        }
        let stamp = Stamp::at(self.active_composer());
        let c = &mut self.completion;
        let id = Some(reply.request_id);
        let data = reply.data;
        if id == c.predicting {
            c.predicting = None;
            if c.stamp == stamp
                && let (Some(id), Some(suffix)) = (data["id"].as_str(), data["suffix"].as_str())
            {
                c.ghost = Some((id.into(), suffix.into()));
            }
        } else if id == c.awaiting {
            c.awaiting = None;
            if c.kind != Kind::Model && c.stamp != stamp {
                self.close_completion();
                return;
            }
            c.error = data["error"].as_str().map(|e| e.to_string());
            let mut rows = Vec::new();
            if c.kind == Kind::Command {
                rows = local_commands(&c.query)
            }
            if c.kind == Kind::Reference && c.scope == 2 {
                for session in &self.session_items {
                    let s = &session.summary;
                    if s.session_id != self.active_session_id && s.title.contains(&c.query) {
                        rows.push(Item {
                            label: s.title.clone(),
                            insert: format!("session://{}", s.session_id),
                            detail: "会话".into(),
                            ..Default::default()
                        });
                    }
                }
            }
            if let Some(items) = data["items"].as_array() {
                for item in items {
                    if let Ok(item) = serde_json::from_value::<Item>(item.clone()) {
                        if rows.iter().any(|v| v.insert == item.insert) {
                            continue;
                        }
                        if c.kind == Kind::Command && item.disabled {
                            self.preferences
                                .blocked
                                .insert(item.insert.split_whitespace().next().unwrap_or_default().to_string());
                        }
                        if let Some(vision) = item.vision {
                            self.preferences.vision.insert(item.label.clone(), vision);
                        }
                        rows.push(item);
                    }
                }
            }
            c.items = rows;
            c.selected = 0;
            if c.model_picker() {
                c.match_model(self.conversation.model.as_deref())
            }
        }
    }

    fn pick(&mut self, index: usize, execute: bool, tx: &mut Tx) {
        let c = &self.completion;
        if self.input_locked() {
            return;
        }
        if c.kind == Kind::Model {
            if self.completion.selected != index {
                self.completion.level = None
            }
            self.completion.selected = index;
            if execute {
                self.confirm_model(tx)
            }
            return;
        }
        if Stamp::at(self.active_composer()) != c.stamp {
            self.close_completion();
            return;
        }
        let Some(item) = c.items.get(index).cloned() else { return };
        if item.disabled {
            return;
        }
        let cmd = c.kind == Kind::Command;
        let mut replace = item.insert;
        let next = cmd && item.children;
        let follow = cmd && item.args && replace != "/btw";
        let pointer = cmd && !execute && tx.press_clicks() > 0 && !follow && !next;
        if let Some(level) = c.level.and_then(|i| item.levels.get(i)) {
            replace.push(':');
            replace.push_str(level);
        }
        let start = c.start;
        let d = self.active_composer_mut();
        if !item.directory && (!cmd || follow || next) && !d.text[d.focus..].starts_with(char::is_whitespace) {
            replace.push(' ')
        }
        d.set_selection(start, d.focus);
        d.insert(&replace);
        if pointer {
            // Leave this exact row under the pointer for the OS double-click
            // interval. The first click already inserted the command, so a
            // different key or a late RPC must never execute it.
            let stamp = Stamp::at(d);
            let delay = std::time::Duration::from_secs_f64(tx.double_click_interval());
            self.completion.armed = Some((index, self.now_ms() + delay.as_millis() as u64));
            self.completion.stamp = stamp;
            self.completion.selected = index;
            self.completion.awaiting = None;
            tx.wake_after(delay);
            return_input(tx);
            return;
        }
        self.close_completion();
        return_input(tx);
        if item.directory || next {
            self.composer_changed()
        } else if execute && cmd && !follow {
            self.submit_ui(tx)
        }
    }

    pub(in crate::shell) fn poll_completion(&mut self, tx: &mut Tx) -> bool {
        if let Some((_, due)) = self.completion.armed {
            let now = self.now_ms();
            if now >= due {
                self.close_completion();
                return true;
            }
            tx.wake_after(std::time::Duration::from_millis(due - now));
        }
        false
    }

    fn click_suggestion(&mut self, i: usize, tx: &mut Tx) {
        let second = self.completion.armed.is_some_and(|(idx, _)| idx == i) && tx.press_clicks() == 2;
        self.pick(i, second, tx)
    }

    pub(super) fn unavailable(&self, input: &str) -> bool {
        let name = input.split_whitespace().next().unwrap_or("");
        self.preferences.blocked.contains(name)
            || matches!(name, "/copy" | "/open" | "/clear" | "/theme" | "/effort" | "/compact")
    }

    pub(super) fn open_models(&mut self, tx: &mut Tx) {
        if self.input_locked() {
            return;
        }
        self.completion = Completion { kind: Kind::Model, scope: 1, ..Default::default() };
        self.lookup_completion();
        tx.focus_when_shown("model-filter", false);
    }

    pub(super) fn per_turn(&self, raw: &str) -> (String, Option<String>, Option<String>) {
        let default = self.preferences.thinking.get(&self.active_session_id).cloned();
        for (at, _) in raw.match_indices('^') {
            if at != 0 && !raw[..at].ends_with(char::is_whitespace) {
                continue;
            }
            let token = raw[at + 1..].split_whitespace().next().unwrap_or("");
            let (model, level) = token
                .rsplit_once(':')
                .filter(|(m, _)| self.preferences.vision.contains_key(*m))
                .map_or((token, default.clone()), |(m, l)| (m, Some(l.to_string())));
            if !self.preferences.vision.contains_key(model) {
                continue;
            }
            let mut text = raw.to_string();
            text.replace_range(at..at + 1 + token.len(), "");
            return (text.trim().to_string(), Some(model.into()), level);
        }
        (raw.to_string(), None, default)
    }
}

// Actions registered by the desktop host are immediately usable while the
// Worker discovers its dynamic prompts, extensions, skills and other builtins.
fn local_commands(q: &str) -> Vec<Item> {
    if let Some(arg) = q.strip_prefix("predict ") {
        return [("on", "开启整句预测 · 使用额外模型用量"), ("off", "关闭整句预测")]
            .into_iter()
            .filter(|(v, _)| v.starts_with(arg))
            .map(|(v, d)| Item {
                label: v.into(),
                insert: format!("/predict {v}"),
                detail: d.into(),
                ..Default::default()
            })
            .collect();
    }
    const ACTIONS: &[(&str, &str, bool)] = &[
        ("usage", "查看模型用量", false),
        ("btw", "发起侧问", true),
        ("model", "选择会话模型", false),
        ("context", "查看上下文占用", false),
        ("new", "新建对话", false),
        ("history", "搜索提示历史", false),
        ("search", "搜索当前对话", false),
        ("resume", "切换会话", false),
        ("retry", "重试上一轮", false),
        ("help", "查看快捷键", false),
        ("stop", "中断当前回复", false),
        ("predict", "整句预测 · on / off", false),
        ("stats", "查看会话统计", false),
        ("shortcuts", "快捷键帮助", false),
        ("sessions", "查找会话", false),
        ("abort", "中断当前回复", false),
    ];
    ACTIONS
        .iter()
        .filter(|(n, _, _)| n.starts_with(q))
        .map(|(n, d, args)| Item {
            label: n.to_string(),
            insert: format!("/{n}"),
            detail: d.to_string(),
            args: *args,
            children: *n == "predict",
            ..Default::default()
        })
        .collect()
}
