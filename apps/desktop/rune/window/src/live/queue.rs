use crate::{
    Intent, State, controls, dock,
    shell::label,
    skin::{Glass, Palette, font, glass, glyph, palette},
};
use rune::{
    Anim, Color, Cursor, El, Icon, Key, KeyEvent, Mark, MarkRange, OverscrollBehavior, Pixels,
    ScrollSpec, TextEdit, Tx, col, el, icon, row, text, text_input,
};
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Action {
    Toggle(String),
    Edit { id: String, parts: Vec<String> },
    Remove(String),
    Restore(String),
    Retry { target: Option<u64> },
    Interrupt,
    Deliver,
    Dequeue,
    Clear,
    Refresh,
}

impl Action {
    pub(crate) fn request(&self) -> Value {
        match self {
            Self::Toggle(id) => json!({"kind":"toggle", "id":id}),
            Self::Edit { id, parts } => json!({"kind":"edit", "id":id, "parts":parts}),
            Self::Remove(id) => json!({"kind":"remove", "id":id}),
            Self::Restore(id) => json!({"kind":"restore", "id":id}),
            Self::Retry { target } => json!({"kind":"retry","target":target}),
            Self::Interrupt => json!({"kind":"interrupt"}),
            Self::Deliver => json!({"kind":"deliver"}),
            Self::Dequeue => json!({"kind":"dequeue"}),
            Self::Clear => json!({"kind":"clear"}),
            Self::Refresh => json!({"kind":"refresh"}),
        }
    }
}

#[derive(PartialEq)]
enum Segment {
    Text(String),
    Atom(String),
}

#[derive(PartialEq)]
struct Item {
    id: String,
    steer: bool,
    text: String,
    images: u64,
    segments: Option<Vec<Segment>>,
}

struct Editing {
    id: String,
    document: TextEdit,
    atoms: usize,
    ring: bool,
}

impl Editing {
    fn from_item(item: &Item, ring: bool) -> Option<Self> {
        let mut content = String::new();
        let mut marks = Vec::new();
        for segment in item.segments.as_ref()? {
            match segment {
                Segment::Text(text) => content.push_str(text),
                Segment::Atom(label) => {
                    let start = content.len();
                    content.push_str(label);
                    marks.push(MarkRange::new(
                        start..content.len(),
                        Mark::Pill(marks.len().to_string().into()),
                    ));
                }
            }
        }
        let atoms = marks.len();
        let mut document = TextEdit::new(content);
        document.set_marks(marks);
        Some(Self {
            id: item.id.clone(),
            document,
            atoms,
            ring,
        })
    }

    fn parts(&self, item: &Item) -> Option<Vec<String>> {
        let mut cursor = 0;
        let mut parts = Vec::with_capacity(self.atoms + 1);
        for (range, id) in self.document.pills() {
            if id.parse::<usize>().ok() != Some(parts.len()) {
                return None;
            }
            parts.push(self.document.text.get(cursor..range.start)?.to_owned());
            cursor = range.end;
        }
        if parts.len() != self.atoms {
            return None;
        }
        parts.push(self.document.text.get(cursor..)?.to_owned());
        (self.atoms > 0 || item.images > 0 || parts.iter().any(|part| !part.trim().is_empty()))
            .then_some(parts)
    }
}

#[derive(Default)]
pub(crate) struct View {
    root: String,
    items: Vec<Item>,
    previews: HashMap<String, Pixels>,
    running: bool,
    paused: bool,
    deliverable: bool,
    restorable: bool,
    retrying: bool,
    retryable: bool,
    retry_target: Option<u64>,
    collapsed: bool,
    undo: Option<String>,
    dismissed_undo: Option<String>,
    editing: Option<Editing>,
    alert: Option<&'static str>,
}

pub(crate) fn snapshot(s: &mut State, tx: &mut Tx, data: &Value) {
    let Some(root) = data["root"].as_str() else {
        return;
    };
    if Some(root) != s.live.binding["root"].as_str() {
        return;
    }
    if s.live.queue.root != root {
        s.live.queue = View {
            root: root.into(),
            ..View::default()
        };
    }
    let v = &mut s.live.queue;
    v.running = data["running"] == true;
    v.retrying = data["retrying"] == true;
    v.retryable = data["retryable"] == true;
    v.retry_target = data["retryTarget"].as_u64();
    v.paused = data["paused"] == true;
    v.deliverable = data["deliverable"] == true;
    v.restorable = data["restorable"] == true;
    if v.undo.as_deref() != data["undo"].as_str() {
        v.undo = data["undo"].as_str().map(str::to_owned);
    }
    let items: Vec<Item> = data["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let mode = item["mode"].as_str()?;
            let id = item["id"].as_str()?;
            if !v.previews.contains_key(id)
                && let Some(pixels) = preview(&item["preview"])
            {
                v.previews.insert(id.to_owned(), pixels);
            }
            Some(Item {
                id: id.to_owned(),
                steer: mode == "steer",
                text: item["text"].as_str()?.to_owned(),
                images: item["images"].as_u64().unwrap_or(0),
                segments: item["segments"].as_array().and_then(|parts| {
                    parts
                        .iter()
                        .map(|part| {
                            if let Some(text) = part.as_str() {
                                Some(Segment::Text(text.into()))
                            } else {
                                part["atom"]
                                    .as_str()
                                    .map(|label| Segment::Atom(label.into()))
                            }
                        })
                        .collect()
                }),
            })
        })
        .collect();
    if v.items != items {
        if items.len() > v.items.len() {
            v.collapsed = false;
        }
        v.items = items;
        v.previews
            .retain(|id, _| v.items.iter().any(|item| &item.id == id));
    }
    if let Some(editing) = &v.editing
        && !v.items.iter().any(|item| item.id == editing.id)
    {
        v.editing = None;
        v.alert = Some("这条消息已离开队列，未保存修改。");
        let ring = crate::shell::keep_ring(tx);
        tx.focus("editor", ring);
    }
}

fn preview(data: &Value) -> Option<Pixels> {
    let w = u32::try_from(data["w"].as_u64()?).ok()?;
    let h = u32::try_from(data["h"].as_u64()?).ok()?;
    if !(1..=24).contains(&w) || !(1..=24).contains(&h) {
        return None;
    }
    let hex = data["rgba"].as_str()?;
    if hex.len() != (w * h * 8) as usize {
        return None;
    }
    let rgba: Vec<u8> = hex
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            let hi = char::from(pair[0]).to_digit(16)?;
            let lo = char::from(pair[1]).to_digit(16)?;
            Some((16 * hi + lo) as u8)
        })
        .collect::<Option<_>>()?;
    Some(Pixels::from_rgba(w, h, rgba))
}

pub(crate) fn reply(s: &mut State, tx: &mut Tx, action: &Action, result: &Value) {
    let ok = result["ok"] == true;
    if ok && let Action::Edit { id, .. } = action {
        let saved = s.live.queue.editing.take().is_some_and(|e| e.ring);
        let ring = crate::shell::restore_ring(tx, saved);
        tx.focus(format!("queue-edit-{id}"), ring);
    }
    snapshot(s, tx, &result["snapshot"]);
    if !ok {
        s.live.queue.alert = Some(match action {
            Action::Retry { .. } => "当前没有可重试的请求。",
            Action::Edit { .. } | Action::Remove(_) | Action::Toggle(_) | Action::Restore(_) => {
                "该操作已过期，未改动待发消息。"
            }
            _ => "当前无法执行该操作。",
        });
        return;
    }
    s.live.queue.alert = None;
    let ring = crate::shell::keep_ring(tx);
    match action {
        Action::Remove(_) => tx.focus("queue-undo", ring),
        Action::Restore(id) => {
            s.live.queue.collapsed = false;
            s.live.queue.dismissed_undo = None;
            tx.focus(format!("queue-remove-{id}"), ring);
        }
        Action::Dequeue | Action::Clear => tx.focus("editor", ring),
        _ => {}
    }
}

pub(crate) fn available(s: &State) -> bool {
    s.live.is_client()
        && controls::active(s)
        && !s.live.is_awaiting()
        && !s.show_approval
        && s.live.binding["approval"] == ""
        && !s.ui.modal()
        && s.ui.model_picker.is_none()
        && s.ui.search_menu.is_none()
        && !dock::menu_open(s)
        && !s.draft.is_composing()
        && s.live.queue.root == s.ui.current
        && !s.live.queue.root.is_empty()
}

fn dispatch(s: &mut State, action: Action) -> bool {
    if !available(s) {
        return false;
    }
    s.intent = Some(Intent::Queue(action));
    true
}

pub(crate) fn key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let m = key.mods;
    let retry = (key.key == Key::Function(5) && !m.ctrl && !m.alt && !m.logo && !m.shift)
        || (m.alt && !m.ctrl && !m.logo && !m.shift && alpha(key, 'r'));
    if !retry || !available(s) {
        return false;
    }
    if !tx.key_repeat() && !s.live.queue.retrying {
        let target = s.live.queue.retry_target;
        dispatch(s, Action::Retry { target });
    }
    true
}

fn alpha(key: &KeyEvent, lower: char) -> bool {
    match &key.key {
        Key::Command(c) => c.to_ascii_lowercase() == lower,
        Key::Text(s) => {
            let mut chars = s.chars();
            chars
                .next()
                .is_some_and(|c| c.to_ascii_lowercase() == lower)
                && chars.next().is_none()
        }
        _ => false,
    }
}

pub(crate) fn editor_key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if !available(s) {
        return false;
    }
    let m = key.mods;
    if m.ctrl
        && !m.alt
        && !m.logo
        && !m.shift
        && (alpha(key, 'q') || (key.key == Key::Enter && !s.draft.return_inserts_newline()))
    {
        if !tx.key_repeat()
            && (!s.draft.text.trim().is_empty()
                || !s.ui.attachments.is_empty()
                || !super::surface::draft_chips(s).is_empty())
            && !submit(s, tx)
        {
            controls::send(s);
        }
        return true;
    }
    if key.key == Key::Up
        && !m.logo
        && ((m.ctrl && m.shift && !m.alt) || (!m.ctrl && (m.alt != m.shift)))
        && s.live.queue.restorable
    {
        if !tx.key_repeat()
            && !s.live.is_edit_waiting()
            && super::surface::original(&s.draft) == s.ui.editor_text
        {
            dispatch(
                s,
                if m.ctrl {
                    Action::Clear
                } else {
                    Action::Dequeue
                },
            );
        }
        return true;
    }
    false
}

pub(crate) fn running(s: &State) -> bool {
    s.live.is_client() && s.live.queue.root == s.ui.current && s.live.queue.running
}

pub(crate) fn interrupt(s: &mut State) -> bool {
    running(s) && dispatch(s, Action::Interrupt)
}

pub(crate) fn submit(s: &mut State, tx: &mut Tx) -> bool {
    if !s.live.is_client() || !controls::active(s) || s.draft.is_composing() || s.show_approval {
        return false;
    }
    if dock::files_modal(s) || dock::attachments_blocked(s) || dock::paste::deciding(s) {
        return true;
    }
    if super::side::main_submit(s, tx) {
        return true;
    }
    let text = crate::dock::paste::outbound(&s.draft);
    let has_payload = !s.ui.attachments.is_empty() || !super::surface::draft_chips(s).is_empty();
    if omp_protocol::commands::is_retry(&text) && !has_payload {
        if !s.live.queue.retrying {
            let target = s.live.queue.retry_target;
            dispatch(s, Action::Retry { target });
        }
        return true;
    }
    if !controls::stopping(s) && !s.live.queue.paused {
        return false;
    }
    if text.trim().is_empty() && !has_payload {
        if s.live.queue.deliverable {
            dispatch(s, Action::Deliver);
        }
        return true;
    }
    if !available(s) {
        return true;
    }
    s.intent = Some(if s.ui.attachments.is_empty() {
        Intent::Send(text)
    } else {
        Intent::SendWithFiles(text, crate::dock::capture_files(s))
    });
    true
}

fn control(p: Palette, shape: El, key: &str, name: &str, enabled: bool) -> El {
    let button = shape
        .key(key.to_owned())
        .role("button")
        .label(name)
        .help(name)
        .disabled(!enabled)
        .focusable(enabled);
    if enabled {
        button
            .cursor(Cursor::Pointer)
            .focus_ring(1.5, -2., p.glass_focus)
    } else {
        button.cursor(Cursor::NotAllowed).opacity(0.48)
    }
}

macro_rules! queue_icon {
    ($name:literal, $stroke:literal, $path:literal) => {
        &Icon {
            name: concat!("queue-", $name),
            view: 24.,
            body: concat!(
                r#"<path fill="none" stroke="currentColor" stroke-width=""#,
                $stroke,
                r#"" stroke-linecap="round" stroke-linejoin="round" d=""#,
                $path,
                r#""/>"#
            ),
        }
    };
}

#[derive(Clone, Copy)]
enum ActionIcon {
    ArrowDown,
    ArrowRight,
    Edit,
    Remove,
    Cancel,
    Confirm,
}

impl ActionIcon {
    fn shape(self) -> &'static Icon {
        match self {
            Self::ArrowDown => queue_icon!("down", "1.65", "M12 4v16m-7-7 7 7 7-7"),
            Self::ArrowRight => queue_icon!("right", "1.65", "M4 12h16m-7-7 7 7-7 7"),
            Self::Edit => queue_icon!(
                "edit",
                "1.65",
                "M14 5l5 5M4 15L16.5 2.5a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-7 2z"
            ),
            Self::Remove => queue_icon!(
                "remove",
                "1.65",
                "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"
            ),
            Self::Cancel => queue_icon!("cancel", "1.65", "M4.4 4.4l15.2 15.2m0-15.2L4.4 19.6"),
            Self::Confirm => queue_icon!("confirm", "1.65", "M4 12l5 5L20 6"),
        }
    }
}

#[derive(Clone, Copy)]
struct CardStyle {
    p: Palette,
    narrow: bool,
    danger: Color,
}

impl CardStyle {
    fn icon_button(self, key: &str, name: &str, action: ActionIcon, enabled: bool) -> El {
        let p = self.p;
        let (w, h) = if self.narrow { (29., 30.) } else { (26., 28.) };
        let ink = if matches!(action, ActionIcon::Confirm) {
            p.ink
        } else {
            p.muted
        };
        let face = icon(action.shape(), 16.).color(ink);
        let button = control(p, row().size(w, h).radius(6.).center(), key, name, enabled);
        if enabled {
            let hover = if matches!(action, ActionIcon::Remove) {
                self.danger
            } else {
                p.ink
            };
            button
                .hover_group_pointer()
                .hover_fill(p.hover)
                .press_fill(p.picked)
                .press_color(hover)
                .child(face.group_color(hover))
        } else {
            button.child(face)
        }
    }
}

fn link(p: Palette, key: &str, name: &str, enabled: bool, body: &str, retry: bool) -> El {
    let (size, height) = if retry { (13., 28.) } else { (12., 25.) };
    let face = col().child(label(body, size, 400., p.ink)).child(
        el().absolute(0., size * 1.36)
            .w_full()
            .h(1.)
            .group_fill(p.ink)
            .inert(),
    );
    let mut shape = row().h(height).px(5.).gap(4.).radius(6.).center_y();
    if retry {
        shape = shape.fill(p.hover).child(
            icon(
                queue_icon!(
                    "retry",
                    "1.9",
                    "M20 6v5h-5M4 18v-5h5M5.5 9A7.5 7.5 0 0 1 18.5 6.8L20 11M18.5 15A7.5 7.5 0 0 1 5.5 17.2L4 13"
                ),
                13.,
            )
            .color(p.ink),
        );
    }
    let button = control(p, shape, key, name, enabled).child(face);
    if enabled {
        button
            .hover_group_pointer()
            .hover_fill(p.hover)
            .press_fill(p.picked)
    } else {
        button
    }
}

fn target_button(
    style: CardStyle,
    key: &str,
    name: &str,
    icon: ActionIcon,
    enabled: bool,
    action: Action,
) -> El {
    dock::bound_press(
        style.icon_button(key, name, icon, enabled),
        key,
        move |s, tx, _| {
            if tx.press_clicks() < 2 {
                dispatch(s, action.clone());
            }
        },
    )
}

fn save(s: &mut State) -> bool {
    let Some(edit) = &s.live.queue.editing else {
        return false;
    };
    if edit.document.is_composing() {
        return false;
    }
    let Some(item) = s.live.queue.items.iter().find(|item| item.id == edit.id) else {
        return false;
    };
    let Some(parts) = edit.parts(item) else {
        return false;
    };
    dispatch(
        s,
        Action::Edit {
            id: item.id.clone(),
            parts,
        },
    )
}

fn cancel(s: &mut State, tx: &mut Tx) {
    if let Some(edit) = s.live.queue.editing.take() {
        let ring = crate::shell::restore_ring(tx, edit.ring);
        tx.focus(format!("queue-edit-{}", edit.id), ring);
    }
}

fn item_row(s: &State, style: CardStyle, item: &Item, enabled: bool) -> El {
    let p = style.p;
    let mut line = row()
        .key(format!("queue-item-{}", item.id))
        .w_full()
        .min_h(32.)
        .pl(5.)
        .pr(3.)
        .py(1.)
        .gap(if style.narrow { 6. } else { 7. })
        .center_y()
        .hover_group()
        .child(
            el().absolute(0., 0.)
                .w_full()
                .h_full()
                .radius(8.)
                .group_fill(p.hover)
                .inert(),
        );
    let actions = row().center_y();
    if item.images != 0 {
        const SIDE: f32 = 27.;
        let tile = row()
            .size(SIDE, SIDE)
            .radius(5.)
            .center()
            .fill(p.control)
            .help(format!("{} 张图片", item.images));
        line = line.child(if let Some(pixels) = s.live.queue.previews.get(&item.id) {
            let (w, h) = pixels.size();
            let scale = SIDE / w.min(h) as f32;
            let (w, h) = (w as f32 * scale, h as f32 * scale);
            tile.clip_rounded(5.).child(
                el().absolute((SIDE - w) * 0.5, (SIDE - h) * 0.36)
                    .size(w, h)
                    .pixels(pixels)
                    .inert(),
            )
        } else {
            tile.child(glyph("image", 15., p.secondary))
        });
    }
    if let Some(edit) = s
        .live
        .queue
        .editing
        .as_ref()
        .filter(|edit| edit.id == item.id)
    {
        let input = text_input(&edit.document, font(14., 400.).lh(21.))
            .key("queue-field")
            .label("编辑待发消息")
            .disabled(!enabled)
            .w_full()
            .radius(6.)
            .px(7.)
            .py(4.)
            .color(p.ink)
            .focus_ring(1.5, -1., p.glass_focus)
            .on_edit(|s: &mut State| {
                &mut s
                    .live
                    .queue
                    .editing
                    .as_mut()
                    .expect("mounted queue edit")
                    .document
            })
            .on_key_preview(|s: &mut State, key, tx| {
                let Some(edit) = &s.live.queue.editing else {
                    return false;
                };
                if edit.document.is_composing() || key.mods.shift {
                    return false;
                }
                match key.key {
                    Key::Escape => {
                        cancel(s, tx);
                        true
                    }
                    Key::Enter => {
                        if !tx.key_repeat() {
                            save(s);
                        }
                        true
                    }
                    _ => false,
                }
            });
        let cancel_key = format!("queue-cancel-{}", item.id);
        let save_key = format!("queue-save-{}", item.id);
        let input = rune::auto_grow(input, 1, 4)
            .min_w(0.)
            .grow(1.)
            .min_h(29.)
            .max_h(65.)
            .radius(6.)
            .border(1., p.line)
            .frame_motion(Anim::INSTANT);
        return line.child(input).child(
            actions
                .child(dock::bound_press(
                    style.icon_button(&cancel_key, "取消编辑（Esc）", ActionIcon::Cancel, true),
                    &cancel_key,
                    |s, tx, _| cancel(s, tx),
                ))
                .child(dock::bound_press(
                    style.icon_button(
                        &save_key,
                        "保存修改（Enter）",
                        ActionIcon::Confirm,
                        enabled && edit.parts(item).is_some(),
                    ),
                    &save_key,
                    |s, _, _| {
                        save(s);
                    },
                )),
        );
    }
    let id = &item.id;
    let edit_key = format!("queue-edit-{id}");
    let target = id.clone();
    let display = if item.text.trim().is_empty() {
        "图片"
    } else {
        &item.text
    };
    line.child(
        text(display)
            .font(font(14., 400.).lh(21.))
            .color(p.ink)
            .min_w(0.)
            .grow(1.)
            .truncate()
            .help(display),
    )
    .child(
        actions
            .child(target_button(
                style,
                &format!("queue-toggle-{id}"),
                if item.steer {
                    "改为轮后发送"
                } else {
                    "改为本轮插话"
                },
                if item.steer {
                    ActionIcon::ArrowDown
                } else {
                    ActionIcon::ArrowRight
                },
                enabled,
                Action::Toggle(id.clone()),
            ))
            .child(dock::bound_press(
                style.icon_button(
                    &edit_key,
                    "编辑待发消息",
                    ActionIcon::Edit,
                    enabled && item.segments.is_some() && s.live.queue.editing.is_none(),
                ),
                &edit_key,
                move |s, tx, _| {
                    if available(s)
                        && s.live.queue.editing.is_none()
                        && let Some(item) = s.live.queue.items.iter().find(|item| item.id == target)
                    {
                        let ring = crate::shell::keep_ring(tx);
                        s.live.queue.editing = Editing::from_item(item, ring);
                        tx.focus("queue-field", ring);
                    }
                },
            ))
            .child(target_button(
                style,
                &format!("queue-remove-{id}"),
                "撤回待发消息",
                ActionIcon::Remove,
                enabled,
                Action::Remove(id.clone()),
            )),
    )
}

pub(crate) fn card(s: &State) -> Option<El> {
    let v = &s.live.queue;
    if !s.live.is_client() || v.root != s.ui.current {
        return None;
    }
    let undo = v
        .undo
        .as_ref()
        .filter(|id| v.dismissed_undo.as_ref() != Some(*id));
    if v.items.is_empty() && undo.is_none() && v.alert.is_none() {
        return None;
    }
    let dark = s.ui.dark;
    let p = palette(dark);
    let width = s.column_width();
    let style = CardStyle {
        p,
        narrow: width <= 430.,
        danger: Color::srgb(if dark { 0xff7e85 } else { 0xac4338 }),
    };
    let enabled = available(s);
    let mut area = col()
        .key("queue-area")
        .w_full()
        .gap(4.)
        .mb(8.)
        .frame_motion(Anim::INSTANT);
    if let Some(id) = undo {
        let undo_action = id.clone();
        let toast = row()
            .key("queue-undone")
            .w_full()
            .center_y()
            .pl(15.)
            .pr(9.)
            .py(4.)
            .gap(5.)
            .child(
                label("已撤回一条消息", 12., 400., p.muted)
                    .min_w(0.)
                    .grow(1.)
                    .truncate(),
            )
            .child(dock::bound_press(
                link(p, "queue-undo", "撤销撤回", enabled, "撤销", false),
                &format!("queue-undo-{id}"),
                move |s, _, _| {
                    dispatch(s, Action::Restore(undo_action.clone()));
                },
            ))
            .child(dock::bound_press(
                style.icon_button(
                    "queue-dismiss-undo",
                    "关闭撤销提示",
                    ActionIcon::Cancel,
                    true,
                ),
                &format!("queue-dismiss-{id}"),
                |s, _, _| {
                    s.live.queue.dismissed_undo = s.live.queue.undo.clone();
                },
            ));
        area = area.child(glass(toast, s.ui.frost(), width, 14., Glass::Card));
    }
    let mut alert = v.alert.map(|message| {
        row()
            .key("queue-alert")
            .w_full()
            .center_y()
            .px(5.)
            .gap(5.)
            .child(
                label(message, 12., 400., p.muted)
                    .min_w(0.)
                    .grow(1.)
                    .truncate(),
            )
            .child(
                link(p, "queue-refresh", "刷新队列", enabled, "刷新队列", false).on_press(
                    |s: &mut State| {
                        dispatch(s, Action::Refresh);
                    },
                ),
            )
    });
    if !v.items.is_empty() {
        let steers = v.items.iter().filter(|item| item.steer).count();
        let mixed;
        let timing = if !enabled && s.read_only {
            "当前窗口只读"
        } else if v.collapsed && v.editing.is_some() {
            "有未保存的修改"
        } else if v.retrying {
            "本轮正在重试"
        } else if v.paused {
            "等待重试或提交下一条"
        } else if steers == 0 {
            "当前轮次结束后发送"
        } else if steers == v.items.len() {
            "等待送入本轮"
        } else {
            mixed = format!("本轮插话 {steers} 条，其余轮后发送");
            &mixed
        };
        let header = control(
            p,
            row()
                .w_full()
                .h(28.)
                .center_y()
                .px(5.)
                .gap(7.)
                .radius(6.)
                .hover_group_pointer()
                .press_group(),
            "queue-fold",
            if v.collapsed {
                "展开待发消息"
            } else {
                "收起待发消息"
            },
            true,
        )
        .press_on_return()
        .help("Shift+↑ 回填上一条 · Ctrl+Shift+↑ 回填全部")
        .child(
            text("待发消息")
                .font(font(14., 600.).lh(18.))
                .color(p.secondary),
        )
        .child(
            row()
                .min_w(20.)
                .px(5.)
                .h(16.)
                .center()
                .radius(8.)
                .fill(p.hover)
                .child(
                    text(v.items.len().to_string())
                        .font(font(11., 400.).lh(16.))
                        .font_features([(*b"tnum", 1)])
                        .color(p.secondary),
                ),
        )
        .child(
            text(timing)
                .font(if style.narrow {
                    font(12., 400.).lh(16.)
                } else {
                    font(13., 400.).lh(19.)
                })
                .color(p.muted)
                .min_w(0.)
                .grow(1.)
                .truncate(),
        )
        .child(
            row()
                .size(24., 24.)
                .radius(5.)
                .center()
                .group_fill(p.hover)
                .group_press()
                .press_fill(p.picked)
                .child(
                    glyph(
                        if v.collapsed {
                            "chevron-right"
                        } else {
                            "chevron-down"
                        },
                        13.,
                        p.muted,
                    )
                    .group_color(p.ink),
                ),
        );
        let header = dock::bound_press(header, "queue-fold", |s, _, _| {
            s.live.queue.collapsed = !s.live.queue.collapsed;
        });
        let mut sheet = col()
            .key("queue-card")
            .w_full()
            .px(if style.narrow { 9. } else { 12. })
            .pt(if v.collapsed { 6. } else { 8. })
            .pb(if v.collapsed { 6. } else { 9. })
            .frame_motion(Anim::INSTANT)
            .child(header);
        if !v.collapsed {
            let list = col()
                .key("queue-list")
                .w_full()
                .max_h(158.)
                .scroll(ScrollSpec::default())
                .overscroll_behavior_y(OverscrollBehavior::Contain)
                .frame_motion(Anim::INSTANT);
            sheet = sheet.child(v.items.iter().fold(list, |list, item| {
                list.child(item_row(s, style, item, enabled))
            }));
        }
        if let Some(alert) = alert.take() {
            sheet = sheet.child(alert);
        }
        let radius = if style.narrow { 15. } else { 17. };
        area = area.child(glass(sheet, s.ui.frost(), width, radius, Glass::Card));
    }
    if let Some(alert) = alert {
        area = area.child(alert);
    }
    Some(area)
}

pub(crate) fn retry(s: &State) -> Option<El> {
    if !s.live.is_client() || s.live.queue.root != s.ui.current || !s.live.queue.retryable {
        return None;
    }
    let p = palette(s.ui.dark);
    let button = link(
        p,
        "queue-retry",
        "重试（F5 或 Alt+R）",
        available(s),
        "重试",
        true,
    );
    let target = s.live.queue.retry_target;
    Some(dock::bound_press(
        button,
        &format!("queue-retry-{target:?}"),
        move |s, _, _| {
            if s.live.queue.retryable
                && !s.live.queue.retrying
                && s.live.queue.retry_target == target
            {
                dispatch(s, Action::Retry { target });
            }
        },
    ))
}
