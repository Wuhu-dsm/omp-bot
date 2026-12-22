//! 同根 OMP 管侧问记录，窗口只保留每个主题未提交的输入和阅读位置。
mod actions;
#[cfg(test)]
mod tests;
mod view;

pub(crate) use actions::{
    can_paste, compact, composer_width, detail_open, enabled, key, main_submit, overviewing,
    paste_visible, showing, toggle_detail, toggle_overview, width,
};
use actions::*;
use view::copy;
pub(crate) use view::{drawer, overview_view, tabs};

use crate::{
    Intent, State, controls,
    shell::{action, label},
    skin::{Glass, Palette, font, glass, glyph, send_face},
};
use rune::{
    Anim, Color, Cursor, El, Key, KeyEvent, LineHeightMode, Mods, ScrollSpec, TextEdit, Tx, col,
    el, row, text, text_input,
};
use serde_json::{Value, json};
use std::collections::HashMap;

const NEW: &str = "";
const EDITOR: &str = "side-editor-";
const COMPACT: f32 = 655.;
const DETAIL_HEAD: f32 = 38.;

fn narrow(s: &State) -> bool {
    s.ui.width <= 600.
}

#[derive(Debug, PartialEq)]
pub(crate) struct Submission {
    id: String,
    text: String,
    paths: Vec<String>,
    revision: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct TurnTarget {
    id: String,
    turn: String,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Action {
    Submit(Submission),
    Stop(TurnTarget),
    Retry(TurnTarget),
    Inject(TurnTarget),
    Branch(TurnTarget),
    Delete(TurnTarget),
    SetModel {
        provider: Option<String>,
        model_id: Option<String>,
    },
    SetPermission(&'static str),
    Paste(crate::dock::paste::Action),
}
impl Action {
    pub(crate) fn request(&self) -> Value {
        let (kind, target) = match self {
            Self::Submit(draft) if draft.id == NEW => {
                return json!({"kind":"start","text":draft.text});
            }
            Self::Submit(draft) => return json!({"kind":"follow","id":draft.id,"text":draft.text}),
            Self::SetModel {
                provider: Some(provider),
                model_id: Some(model_id),
            } => return json!({"kind":"set_model","provider":provider,"modelId":model_id}),
            Self::SetModel { .. } => return json!({"kind":"set_model"}),
            Self::SetPermission(mode) => return json!({"kind":"set_permission","mode":mode}),
            Self::Paste(paste) => return json!({"kind":"paste","paste":paste.request()}),
            Self::Stop(target) => ("stop", target),
            Self::Retry(target) => ("retry", target),
            Self::Inject(target) => ("inject", target),
            Self::Branch(target) => ("branch", target),
            Self::Delete(target) => ("delete", target),
        };
        json!({"kind":kind,"id":target.id,"turn":target.turn})
    }

    pub(crate) fn files(&self) -> &[String] {
        match self {
            Self::Submit(draft) => &draft.paths,
            _ => &[],
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Running,
    Complete,
    Stopped,
    Error,
    Interrupted,
}
impl Status {
    fn from(value: &Value) -> Option<Self> {
        Some(match value.as_str()? {
            "running" => Self::Running,
            "complete" => Self::Complete,
            "cancelled" => Self::Stopped,
            "error" => Self::Error,
            "interrupted" => Self::Interrupted,
            _ => return None,
        })
    }
    fn label(self) -> &'static str {
        match self {
            Self::Running => "工作中",
            Self::Complete => "已回答",
            Self::Stopped => "已停止",
            Self::Error => "回答失败",
            Self::Interrupted => "已中断",
        }
    }
    fn retryable(self) -> bool {
        matches!(self, Self::Stopped | Self::Error | Self::Interrupted)
    }
}
struct Turn {
    question: String,
    answer: String,
    status: Status,
    created_at: Option<i64>,
}
struct Topic {
    id: String,
    title: String,
    aside: bool,
    turn: String,
    transferred: bool,
    transfer: Option<String>,
    can_branch: bool,
    turns: Vec<Turn>,
}
impl Topic {
    fn from(value: &Value) -> Option<Self> {
        let turns = value["turns"]
            .as_array()?
            .iter()
            .map(|item| {
                Some(Turn {
                    question: item["question"].as_str()?.into(),
                    answer: item["answer"].as_str()?.into(),
                    status: Status::from(&item["status"])?,
                    created_at: item["createdAt"].as_i64(),
                })
            })
            .collect::<Option<Vec<_>>>()?;
        if turns.is_empty() {
            return None;
        }
        Some(Self {
            id: value["id"].as_str()?.into(),
            title: value["title"].as_str()?.into(),
            aside: value["aside"] == true,
            turn: value["turn"].as_str()?.into(),
            transferred: value["transferred"] == true,
            transfer: value["transfer"].as_str().map(str::to_owned),
            can_branch: value["canBranch"] == true,
            turns,
        })
    }
    fn target(&self) -> TurnTarget {
        TurnTarget {
            id: self.id.clone(),
            turn: self.turn.clone(),
        }
    }
    fn status(&self) -> Status {
        self.turns.last().expect("topic has a turn").status
    }
}

#[derive(Default)]
struct Draft {
    edit: TextEdit,
    paths: Vec<String>,
    revision: u64,
    offset: Option<f32>,
    editor_offset: f32,
}
impl Draft {
    fn has_input(&self) -> bool {
        !(self.edit.text.trim().is_empty() && self.paths.is_empty())
    }
}
#[derive(Debug, PartialEq, Eq, Default)]
enum Pane {
    #[default]
    Closed,
    Overview,
    Detail,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SideModelChoice {
    pub(crate) provider: String,
    pub(crate) id: String,
    pub(crate) name: String,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SideModelState {
    pub(crate) provider: String,
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) follow: bool,
    pub(crate) missing: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SideMenu {
    Model,
    Permission,
}
struct Confirmation {
    target: TurnTarget,
    text: String,
}
#[derive(Default)]
struct Root {
    pane: Pane,
    selected: Option<String>,
    tabs: Vec<String>,
    drafts: HashMap<String, Draft>,
    topics: Vec<Topic>,
    files: Option<TextEdit>,
    confirm: Option<Confirmation>,
    delete_confirm: Option<TurnTarget>,
    side_menu: Option<SideMenu>,
    side_model: Option<SideModelState>,
    side_permission: String,
    side_models: Vec<SideModelChoice>,
    can_ask: bool,
    loading: bool,
    failed: bool,
    model: String,
    opened: Option<u64>,
    feedback: Option<&'static str>,
    return_focus: Option<String>,
    overlay_ring: bool,
    paste: crate::dock::paste::View,
}
impl Root {
    fn topic(&self, id: &str) -> Option<&Topic> {
        self.topics.iter().find(|item| item.id == id)
    }
    fn selected(&self) -> Option<&str> {
        self.selected.as_deref()
    }
}

#[derive(Default)]
pub(crate) struct View {
    root: String,
    current: Root,
    parked: HashMap<String, Root>,
    pressed: Option<(Value, Option<String>, String)>,
    composer_focused: bool,
}

pub(crate) fn selected_id(s: &State) -> Option<&str> {
    s.live.side.current.selected()
}
pub(crate) fn paste_view(s: &State) -> &crate::dock::paste::View {
    &s.live.side.current.paste
}
pub(crate) fn paste_view_mut(s: &mut State) -> &mut crate::dock::paste::View {
    &mut s.live.side.current.paste
}
pub(crate) fn active_edit(s: &State) -> Option<&TextEdit> {
    let view = &s.live.side.current;
    view.drafts.get(view.selected()?).map(|draft| &draft.edit)
}
pub(crate) fn active_edit_mut(s: &mut State) -> Option<&mut TextEdit> {
    let view = &mut s.live.side.current;
    let id = view.selected.as_deref()?;
    view.drafts.get_mut(id).map(|draft| &mut draft.edit)
}
pub(crate) fn bump_active_revision(s: &mut State) {
    let view = &mut s.live.side.current;
    if let Some(draft) = view
        .selected
        .as_deref()
        .and_then(|id| view.drafts.get_mut(id))
    {
        draft.revision += 1;
    }
}

pub(crate) fn snapshot(s: &mut State, tx: &mut Tx, data: &Value) {
    let Some(root) = data["root"].as_str() else {
        return;
    };
    if s.live.binding["root"] != root || !data["topics"].is_array() {
        return;
    }
    let side = &mut s.live.side;
    let switched = side.root != root;
    let first = side.root.is_empty();
    if switched {
        let old = std::mem::replace(&mut side.root, root.into());
        let next = side.parked.remove(root).unwrap_or_default();
        let mut leaving = std::mem::replace(&mut side.current, next);
        leaving.pane = Pane::Closed;
        leaving.confirm = None;
        leaving.delete_confirm = None;
        leaving.side_menu = None;
        leaving.files = None;
        leaving.paste.clear_transient();
        leaving.topics = Vec::new();
        if !old.is_empty() && (!leaving.tabs.is_empty() || !leaving.drafts.is_empty()) {
            side.parked.insert(old, leaving);
        }
        side.pressed = None;
        crate::dock::paste::reconcile_for(s, crate::dock::paste::Target::Side);
    }
    let view = &mut s.live.side.current;
    let topics = data["topics"].as_array().expect("validated topics");
    view.topics = topics.iter().filter_map(Topic::from).collect();
    view.can_ask = data["canAsk"] == true;
    view.loading = data["loading"] == true;
    view.failed = data["failed"] == true;
    data["model"]
        .as_str()
        .unwrap_or_default()
        .clone_into(&mut view.model);
    view.side_model = data.get("sideModel").and_then(|value| {
        Some(SideModelState {
            provider: value["provider"].as_str()?.into(),
            id: value["id"].as_str()?.into(),
            name: value["name"].as_str()?.into(),
            follow: value["follow"] == true,
            missing: value["missing"] == true,
        })
    });
    let permission = match data["sidePermission"].as_str() {
        Some("none") => "none",
        _ => "readonly",
    };
    view.side_permission.clear();
    view.side_permission.push_str(permission);
    view.side_models = data["sideModels"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(SideModelChoice {
                        provider: item["provider"].as_str()?.into(),
                        id: item["id"].as_str()?.into(),
                        name: item["name"].as_str()?.into(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    if view.delete_confirm.as_ref().is_some_and(|target| {
        view.topic(&target.id)
            .is_none_or(|topic| topic.turn != target.turn || topic.status() == Status::Running)
    }) {
        view.delete_confirm = None;
    }
    let open = &data["open"];
    let sequence = open["sequence"].as_u64();
    if sequence.is_some() && view.opened != sequence {
        view.opened = sequence;
        // A binding replay on another root is history, not a new command from this window.
        if switched && !first || s.show_approval || s.read_only {
            return;
        }
        if open["kind"] == "overview" {
            overview(s, tx);
        } else if let Some(id) = open["id"].as_str()
            && let Some(topic) = s.live.side.current.topic(id)
        {
            let focus = !topic.aside || compact(s);
            show(s, tx, id, focus);
        }
    }
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, result: &Value) {
    if result["ok"] != true {
        s.live.side.current.feedback = Some("操作未完成，草稿已保留。");
        return;
    }
    let view = &mut s.live.side.current;
    match action {
        Action::Submit(submitted) => {
            let Some(id) = result["id"].as_str() else {
                return;
            };
            let still_visible =
                view.pane == Pane::Detail && view.selected() == Some(submitted.id.as_str());
            if let Some(draft) = view.drafts.get_mut(&submitted.id)
                && draft.revision == submitted.revision
                && !draft.edit.is_composing()
            {
                draft.edit.replace_text("");
                draft.paths.clear();
                draft.offset = None;
                draft.editor_offset = 0.;
            }
            if submitted.id == NEW && !view.drafts[NEW].has_input() {
                view.tabs.retain(|tab| tab != NEW);
            }
            if still_visible {
                show(s, tx, id, true);
            } else if !view.tabs.iter().any(|tab| tab == id) {
                view.tabs.push(id.into());
            }
        }
        Action::Inject(_) => view.feedback = Some("已带回主线。"),
        Action::Branch(_) => close(s, tx),
        Action::Delete(target) => {
            view.delete_confirm = None;
            view.topics.retain(|topic| topic.id != target.id);
            view.drafts.remove(&target.id);
            let removed_index = view.tabs.iter().position(|tab| tab == &target.id);
            if let Some(index) = removed_index {
                view.tabs.remove(index);
            }
            if view.selected() == Some(target.id.as_str()) {
                if let Some(next) = removed_index
                    .and_then(|index| view.tabs.get(index.min(view.tabs.len().saturating_sub(1))))
                    .cloned()
                {
                    view.selected = Some(next.clone());
                    if view.pane == Pane::Detail {
                        show(s, tx, &next, !s.read_only);
                    }
                } else {
                    view.selected = None;
                    if view.pane == Pane::Detail {
                        close(s, tx);
                    }
                }
            }
            s.live.side.current.feedback = Some("已删除该侧问。");
        }
        Action::SetModel { .. } => {
            view.side_menu = None;
            view.feedback = Some("已切换侧问模型。");
        }
        Action::SetPermission(_) => {
            view.side_menu = None;
            view.feedback = Some("已切换侧问权限。");
        }
        _ => {}
    }
}
