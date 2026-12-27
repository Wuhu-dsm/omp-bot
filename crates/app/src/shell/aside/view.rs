use super::*;
use crate::shell::{
    tokens::ShellTokens,
    transcript::{selectable_text, user_bubble},
};
use rune::{Color, El, Icon, ScrollSpec, auto_grow, col, icon, row, spacer, text, text_input};
use rune_kit::glyphs;

pub(in crate::shell) static TOPICS: Icon = Icon {
    name: "topics",
    view: 20.,
    body: r#"<g stroke="currentColor" fill="none" stroke-width="1.5" stroke-linejoin="round"><path d="M2 6l8-4 8 4-8 4zM2 10l8 4 8-4M2 14l8 4 8-4"/></g>"#,
};
static BRANCH: Icon = Icon {
    name: "branch",
    view: 20.,
    body: r#"<g stroke="currentColor" fill="none" stroke-width="1.5"><circle cx="4" cy="5" r="2"/><circle cx="16" cy="5" r="2"/><circle cx="10" cy="16" r="2"/><path d="M4 7c0 5 6 2 6 7 0-5 6-2 6-7"/></g>"#,
};

impl OmpAppShell {
    pub(in crate::shell) fn topics_panel(&self, t: &ShellTokens, h: f32) -> El {
        let tabs = self.aside.tabs.get(&self.active_session_id);
        let item = |key: &str, glyph: &'static Icon, name: &str, status: &str| {
            button(t, key, name)
                .w_full()
                .h(34.)
                .px(10.)
                .gap(8.)
                .child(icon(glyph, 17.).color(t.secondary))
                .child(text(name.to_owned()).font(t.label_style()).color(t.ink).min_w(0.).grow(1.).truncate())
                .child(text(status.to_owned()).font(t.small_style()).color(t.secondary))
        };
        let count = self
            .session_items
            .iter()
            .find(|v| v.summary.session_id == self.active_session_id)
            .map(|v| v.summary.turn_count as usize)
            .unwrap_or(self.active_turns.len());
        let state = if self.is_streaming { "工作中".to_owned() } else { format!("{count} 条消息") };
        let mut list = col()
            .w_full()
            .min_h(0.)
            .max_h((h - 144.).max(136.))
            .scroll(ScrollSpec::default())
            .child(item("aside-main", &symbols::OVERVIEW, "查看主会话", &state).on_press(Self::close_panel));
        if let Some(tabs) = tabs
            && let Some(last) = tabs.ids.get(tabs.selected).cloned()
        {
            list = list.child(
                item("aside-resume", &symbols::DRAWER, "返回侧问", &format!("{} 个标签", tabs.ids.len()))
                    .on_press(move |s: &mut Self, tx: &mut Tx| s.select_topic(last.clone(), tx)),
            );
        }
        if !self.input_locked() {
            let key = format!("aside:{}:", self.active_session_id);
            let draft = self.drafts.get(&key).is_some_and(|d| !d.text.is_empty());
            list = list.child(
                item("aside-create", &symbols::PLUS, "新建侧问", if draft { "有草稿" } else { "" })
                    .on_press(|s: &mut Self, tx: &mut Tx| s.select_topic(String::new(), tx)),
            );
        }
        list = list.child(rune::el().w_full().h(1.).fill(t.line)).child(
            row()
                .items_center()
                .gap(7.)
                .px(10.)
                .py(6.)
                .child(text("侧问").font(t.small_style()).color(t.secondary))
                .child(
                    text(self.conversation.aside.len().to_string())
                        .font(t.small_style())
                        .color(t.secondary)
                        .px(6.)
                        .fill(t.hover)
                        .radius(10.),
                ),
        );
        for (i, r) in self.conversation.aside.iter().enumerate() {
            let id = r.id.clone();
            let key = format!("aside:{}:{id}", self.active_session_id);
            let state = match r.latest().status.as_str() {
                "running" => "工作中",
                _ if self.drafts.get(&key).is_some_and(|d| !d.text.is_empty()) => "有草稿",
                "error" => "出错",
                "interrupted" | "cancelled" => "已中断",
                _ if self.conversation.injected.contains(&r.key()) => "已带回",
                "complete" => "已回答",
                "stopped" => "已停止",
                _ => "重新打开",
            };
            list = list.child(
                item(&format!("aside-topic-{i}"), &symbols::CHAT, &r.first.question, state)
                    .a11y_selected(tabs.is_some_and(|open| open.ids.get(open.selected) == Some(&id)))
                    .on_press(move |s: &mut Self, tx: &mut Tx| s.select_topic(id.clone(), tx)),
            );
        }
        if self.conversation.aside.is_empty() {
            list = list.child(
                text("当前会话还没有侧问。输入 /btw 问题 或 ? 问题 即可开始。")
                    .font(t.label_style())
                    .color(t.secondary)
                    .wrap()
                    .px(10.)
                    .py(12.),
            );
        }
        let head = row()
            .w_full()
            .items_center()
            .pl(10.)
            .pr(3.)
            .child(text("概览").font(t.label_style()).color(t.secondary))
            .child(spacer())
            .child(tool(t, "dialog-close", "关闭概览", &glyphs::CLOSE).on_press(Self::close_panel));
        card(t)
            .key("aside-topics")
            .role("menu")
            .label("概览")
            .pin(None, Some(46.), Some(12.), None)
            .w(320.)
            .max_w((self.last_viewport_width.get() - 24.).max(180.))
            .max_h(h - 86.)
            .px(6.)
            .py(6.)
            .hit()
            .modal_tx(true, Self::close_panel)
            .child(head)
            .child(list)
    }

    pub(in crate::shell) fn inject_panel(&self, t: &ShellTokens, h: f32) -> El {
        let body = self.current_aside().map(|r| r.latest().answer.clone()).unwrap_or_default();
        dialog(
            t,
            "aside-inject-dialog",
            "将这条回答加入主对话？",
            506.,
            col()
                .w_full()
                .gap(14.)
                .child(
                    col()
                        .w_full()
                        .max_h((h - 245.).clamp(94., 286.))
                        .scroll(ScrollSpec::default())
                        .child(text(body).font(t.body_style()).color(t.ink).wrap()),
                )
                .child(
                    text("确认后会标注「来自侧问」，并保留主对话草稿。")
                        .font(t.label_style())
                        .color(t.secondary)
                        .wrap(),
                )
                .child(
                    row()
                        .w_full()
                        .gap(8.)
                        .justify_end()
                        .child(action(t, "aside-cancel-inject", "取消", false).on_press(Self::close_panel))
                        .child(action(t, "aside-confirm", "确认注入", true).on_press(Self::inject)),
                ),
        )
    }

    fn tabs(&self, t: &ShellTokens, inset: f32) -> El {
        let mut list = row().min_w(0.).grow(1.).gap(4.).scroll(ScrollSpec::default());
        if let Some(tabs) = self.aside.tabs.get(&self.active_session_id) {
            for (i, id) in tabs.ids.iter().enumerate() {
                let title = if id.is_empty() {
                    "新侧问"
                } else if let Some(r) = self.conversation.aside.iter().find(|r| r.id == *id) {
                    &r.first.question
                } else {
                    continue;
                };
                let active = self.aside.active.as_ref() == Some(id);
                let key = id.clone();
                list = list.child(
                    button(t, format!("topic-tab-{i}"), title)
                        .px(8.)
                        .max_w(153.)
                        .radius(8.)
                        .a11y_selected(active)
                        .fill(if active { t.picked } else { Color::TRANSPARENT })
                        .child(icon(&symbols::CHAT, 14.).color(t.secondary))
                        .child(
                            text(title.to_owned())
                                .font(t.small_style())
                                .color(t.ink)
                                .min_w(0.)
                                .shrink()
                                .truncate(),
                        )
                        .on_press(move |s: &mut Self, tx: &mut Tx| s.select_topic(key.clone(), tx)),
                )
            }
        }
        row().h(42.).w_full().pr(inset + 8.).items_center().window_drag().gap(3.).child(list).child(
            tool(t, "new-topic", "新侧问", &glyphs::PLUS)
                .disabled(self.input_locked())
                .on_press(|s: &mut Self, tx: &mut Tx| s.select_topic(String::new(), tx)),
        )
    }

    fn topic_actions(&self, t: &ShellTokens, topic: Option<&AsideRecord>) -> El {
        let mut bar = row()
            .w_full()
            .items_center()
            .gap(2.)
            .shrink_by(0.)
            .child(text("侧问").font(t.small_style()).color(t.accent))
            .child(
                text(topic.map_or("新话题", |r| &r.first.question).to_string())
                    .font(t.label_style())
                    .color(t.ink)
                    .min_w(0.)
                    .grow(1.)
                    .truncate(),
            );
        if let Some(r) = topic {
            let latest = r.latest();
            if latest.status == "running" {
                bar = bar.child(action(t, "aside-stop", "停止", false).on_press(Self::cancel_aside))
            } else if latest.status == "complete" {
                let done = self.conversation.injected.contains(&r.key()) || self.injecting(&r.key());
                let (topic, key, copy) = (r.id.clone(), r.key(), latest.answer.clone());
                bar = bar
                    .child(
                        tool(
                            t,
                            "aside-inject",
                            if done { "已注入" } else { "注入主对话" },
                            if done { &glyphs::CHECK } else { &glyphs::ARROW_RIGHT },
                        )
                        .disabled(done || self.input_locked())
                        .on_press(|s: &mut Self, tx: &mut Tx| {
                            s.aside.confirm = s.current_aside().map(|r| r.key());
                            s.show_panel(Panel::Inject, tx);
                        }),
                    )
                    .child(tool(t, "aside-branch", "转分支", &BRANCH).disabled(self.input_locked()).on_press(
                        move |s: &mut Self| {
                            s.send_composer(Act::AsideBranch { topic: topic.clone(), key: key.clone() });
                        },
                    ))
                    .child(
                        tool(t, "aside-copy", "复制回答", &glyphs::COPY)
                            .on_press(move |_: &mut Self, tx: &mut Tx| tx.copy(copy.clone())),
                    );
            } else {
                let q = latest.question.clone();
                bar = bar.child(
                    action(t, "aside-retry", "重试", false)
                        .disabled(self.input_locked())
                        .on_press(move |s: &mut Self, tx: &mut Tx| s.ask_topic(q.clone(), false, tx)),
                );
            }
            let label = if self.aside.writing { "保存便笺 (Ctrl+Enter)" } else { "便笺" };
            bar = bar.child(
                tool(t, "aside-note", label, if self.aside.writing { &glyphs::CHECK } else { &glyphs::FILE_TEXT })
                    .disabled(self.input_locked())
                    .on_press(Self::toggle_note),
            );
        }
        bar.child(tool(t, "aside-history", "历史", &glyphs::CLOCK).on_press(Self::overview))
            .child(tool(t, "aside-close", "关闭侧问", &glyphs::CLOSE).on_press(Self::close_aside))
    }

    fn topic_input(&self, t: &ShellTokens, key: &str, busy: bool) -> El {
        let Some(edit) = self.drafts.get(key) else {
            return col();
        };
        let k = key.to_string();
        let k2 = k.clone();
        let dock = self.attachment_tray(key, t);
        let input = Self::interactive_pills(text_input(edit, t.composer_style()), t, dock.styles)
            .key("aside-input")
            .label("侧问输入框")
            .w_full()
            .min_h(26.)
            .read_only(self.input_locked())
            .caret(t.accent, t.picked)
            .color(t.ink)
            .placeholder("继续追问…", t.muted)
            .on_input_paste(move |s: &mut Self, content, tx| s.paste_input(k2.clone(), content, tx))
            .on_edit(move |s: &mut Self| s.draft_for(&k))
            .on_submit(Self::submit_aside);
        let enabled = !busy
            && !dock.failed_only
            && !self.attachments_busy(key)
            && !self.input_locked()
            && !edit.text.trim().is_empty();
        let send = tool(t, "aside-send", "发送侧问", &glyphs::ARROW_RIGHT)
            .size(31., 31.)
            .radius(18.)
            .fill(t.picked)
            .disabled(!enabled)
            .opacity(if enabled { 1. } else { 0.48 })
            .on_press(Self::submit_aside);
        let tools = row()
            .w_full()
            .gap(5.)
            .items_center()
            .child(tool(t, "aside-model", "选择会话模型", &glyphs::SPARKLE).on_press(Self::open_models))
            .child(
                text(self.conversation.model.clone().unwrap_or_else(|| "当前模型".into()))
                    .font(t.small_style())
                    .color(t.secondary)
                    .max_w(160.)
                    .shrink()
                    .truncate(),
            )
            .child(spacer())
            .child(
                tool(t, "aside-mic", "语音输入", &glyphs::MIC)
                    .help("语音输入暂不可用")
                    .disabled(true)
                    .opacity(0.46),
            )
            .child(send);
        let mut container = col().w_full().gap(8.);
        if dock.tiles.is_some() {
            container = container.key("aside-attachment-tray");
        }
        container.children(dock.guide).child(
            col()
                .w_full()
                .px(13.)
                .pt(11.)
                .pb(8.)
                .radius(20.)
                .gap(7.)
                .fill(t.surface_card)
                .border(1., if edit.focused { t.accent } else { t.glass_border })
                .box_shadow(t.subtle_shadow())
                .children(dock.tiles)
                .child(auto_grow(input, 1, 12).max_h((self.viewport_height.get() * 0.26).clamp(26., 256.)))
                .child(tools),
        )
    }

    pub(in crate::shell) fn aside_view(&self, t: &ShellTokens, width: f32, inset: f32) -> El {
        let topic = self.current_aside();
        let draft = self.aside_draft_key();
        let pending = self.aside.pending.values().find(|(sid, _, _)| sid == &self.active_session_id);
        let busy = self.aside_busy();
        let mut body = col()
            .key("aside-scroll")
            .w_full()
            .min_h(0.)
            .grow(1.)
            .py(12.)
            .gap(14.)
            .scroll(ScrollSpec::stick_bottom())
            .selection_group(true)
            .on_scroll_offset_state(|s: &mut Self, pos, tx| {
                let key = s.aside_draft_key();
                s.aside.scroll.insert(key, pos.offset[1]);
                tx.live_only()
            });
        let kit = t.rune_kit();
        if let Some(r) = topic {
            for (i, turn) in std::iter::once(&r.first).chain(r.follow_ups.iter()).enumerate() {
                body =
                    body.child(
                        row().w_full().justify_end().pl(23.).child(user_bubble(t).child(
                            selectable_text(&kit, &turn.question).font(t.body_style()).color(t.ink).wrap(),
                        )),
                    );
                if !turn.answer.is_empty() {
                    body = body.child(self.document(
                        t,
                        &format!("side-{}-{i}", r.id),
                        &turn.answer,
                        turn.status == "running",
                    ));
                }
                let status = match turn.status.as_str() {
                    "running" => "正在回答…",
                    "cancelled" => "已停止",
                    "error" => turn.error.as_deref().unwrap_or("侧问失败"),
                    "interrupted" => "连接已断开",
                    _ => "",
                };
                if !status.is_empty() {
                    body = body.child(text(status.to_owned()).font(t.small_style()).color(t.muted).wrap())
                }
            }
        } else if let Some((_, _, q)) = pending {
            body = body
                .child(text(q.clone()).font(t.body_style()).color(t.ink).wrap())
                .child(text("正在发起侧问…").font(t.label_style()).color(t.muted));
        } else {
            body = body.child(
                text("在这里独立追问。确认注入后，回答才会进入主对话。")
                    .font(t.label_style())
                    .color(t.secondary)
                    .wrap(),
            )
        }
        if self.aside.writing
            && let Some(note) = self.aside.notes.get(&draft)
        {
            body = body.child(super::field(t, "aside-note-input", note, "仅本话题可见的便笺").h(116.).on_edit(
                |s: &mut Self| {
                    let key = s.aside_draft_key();
                    s.aside.notes.entry(key).or_default()
                },
            ));
        }
        col()
            .key("aside-drawer")
            .w(width)
            .h_full()
            .shrink_by(0.)
            .px(15.)
            .pb(14.)
            .gap(5.)
            .fill(t.rail_surface)
            .border(1., t.line)
            .child(self.tabs(t, inset))
            .child(self.topic_actions(t, topic))
            .child(body)
            .child(self.topic_input(t, &draft, busy))
    }
}
