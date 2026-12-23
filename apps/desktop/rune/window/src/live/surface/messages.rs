//! 顾问和技能均由 OMP 决定展开状态。草稿、提示词和更新通知不计入助手正文。
use super::{Line, State, panels, rich, role, span_text};
use crate::{
    conversation::{markdown_style, mono_font},
    shell::{action, label},
    skin::{Glass, glass, glyph, palette},
};
use rune::{Color, El, Tx, col, row, text};
use rune_kit_core::{Kit, Spinner};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Folds {
    all_thinking: Option<bool>,
    thinking: HashMap<String, bool>,
    request: Option<(String, bool)>,
}

impl Folds {
    pub(super) fn thinking_open(&self, part: &Thinking) -> bool {
        self.thinking
            .get(&part.id)
            .copied()
            .or(self.all_thinking)
            .unwrap_or(!part.collapsed)
    }

    pub(super) fn retain(&mut self, rows: &[Line]) {
        self.thinking.retain(|id, _| {
            rows.iter()
                .any(|line| matches!(line, Line::Thinking(part) if &part.id == id))
        });
        if self.request.as_ref().is_some_and(|(id, _)| {
            !rows
                .iter()
                .any(|line| matches!(line, Line::Diagnostic(request) if &request.id == id))
        }) {
            self.request = None;
        }
    }

    pub(super) fn toggle_all(&mut self, rows: &[Line]) {
        let any_open = rows
            .iter()
            .any(|line| matches!(line, Line::Thinking(part) if self.thinking_open(part)));
        self.thinking.clear();
        self.all_thinking = Some(!any_open);
    }
}

pub(super) struct ThoughtSegment {
    pub(super) id: String,
    pub(super) text: String,
    stream: bool,
    key: rune_kit_core::markdown::StreamSourceKey,
}

pub(super) struct Thinking {
    id: String,
    collapsed: bool,
    live: bool,
    took: Option<u64>,
    rate: String,
    segments: Vec<ThoughtSegment>,
}

impl Thinking {
    #[cfg(feature = "snapshot")]
    pub(super) fn id(&self) -> &str {
        &self.id
    }

    #[cfg(feature = "snapshot")]
    pub(super) fn segment_keys(&self) -> Vec<String> {
        self.segments
            .iter()
            .map(|seg| format!("thought-seg-{}", seg.id))
            .collect()
    }

    pub(super) fn into_segments(self) -> Vec<ThoughtSegment> {
        self.segments
    }
}

pub(super) struct Diagnostic {
    id: String,
    collapsed: bool,
    warning: bool,
    head: String,
    details: Vec<String>,
}

fn plain(p: &Value) -> String {
    p["text"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| span_text(p))
}

fn thinking(
    group: &[&Value],
    track: &mut impl FnMut(
        &str,
        &str,
        &str,
        bool,
    ) -> (String, rune_kit_core::markdown::StreamSourceKey),
) -> Option<Line> {
    let root = group[0];
    let owner = root["id"].as_str()?;
    let mut segments = Vec::new();
    let mut elapsed = None;
    let mut rate = String::new();
    for (idx, node) in group[1..].iter().enumerate() {
        let p = &node["p"];
        match node["k"].as_str() {
            Some("md") => {
                if let Some(raw) = p["source"]
                    .as_str()
                    .or_else(|| p["text"].as_str())
                    .filter(|s| !s.is_empty())
                {
                    let seg_id = node["id"]
                        .as_str()
                        .map_or_else(|| format!("{owner}:{idx}"), str::to_owned);
                    let stream = p["stream"] == true && node["settled"] != true;
                    let (text, key) = track(&seg_id, owner, raw, stream);
                    segments.push(ThoughtSegment {
                        id: seg_id,
                        text,
                        stream,
                        key,
                    });
                }
            }
            Some("elapsed") => elapsed = p["stopped"].as_u64().or_else(|| p["age"].as_u64()),
            Some("rate") => rate = rich::rate(p),
            _ => {}
        }
    }
    Some(Line::Thinking(Thinking {
        id: owner.into(),
        collapsed: root["p"]["collapsed"] != false,
        live: role(root) == "omp.thinking.live",
        took: root["p"]["took"].as_u64().or(elapsed),
        rate,
        segments,
    }))
}

fn request(group: &[&Value]) -> Option<Line> {
    let root = group[0];
    let head = group
        .iter()
        .find(|node| node["parent"] == root["id"] && node["k"] == "row")?;
    let head_text = group
        .iter()
        .find(|node| node["parent"] == head["id"] && node["k"] == "text")?;
    let details = group
        .iter()
        .filter(|node| {
            node["parent"] == root["id"] && node["k"] == "text" && node["p"]["hidden"] != true
        })
        .map(|node| plain(&node["p"]))
        .filter(|text| !text.is_empty())
        .collect();
    let warning = group
        .iter()
        .any(|node| role(node) == "omp.assistant.request.spin" && node["p"]["tone"] == "warning");
    Some(Line::Diagnostic(Diagnostic {
        id: root["id"].as_str()?.into(),
        collapsed: root["p"]["collapsed"] != false,
        warning,
        head: plain(&head_text["p"]),
        details,
    }))
}

pub(super) struct Message {
    title: String,
    body: String,
    toggle: Option<String>,
    collapsed: bool,
    transfer: bool,
}

fn advisor(group: &[&Value]) -> Message {
    let collapsed = group[0]["p"]["collapsed"] == true;
    let mut source = String::new();
    let mut source_kind = None;
    let mut notes = Vec::new();
    let mut rank = "";
    for &node in group {
        let p = &node["p"];
        let omp = &p["omp"];
        if role(node) == "omp.advisor.source" {
            source_kind = omp["sourceKind"].as_str().map(str::to_owned);
            source = omp["source"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| span_text(p));
        } else if node["k"] == "icon" {
            rank = match omp["severity"].as_str().or_else(|| p["aria"].as_str()) {
                Some("blocker" | "Blocker") => "阻塞 · ",
                Some("concern" | "Concern") => "关注 · ",
                Some("nit" | "Nit") => "细节 · ",
                Some("note" | "Note") => "提示 · ",
                _ => "",
            };
        } else if node["k"] == "row" && role(node) == "omp.advisor.note" {
            if let Some(sev) = omp["severity"].as_str() {
                rank = match sev {
                    "blocker" => "阻塞 · ",
                    "concern" => "关注 · ",
                    "nit" => "细节 · ",
                    "note" => "提示 · ",
                    _ => "",
                };
            }
        } else if node["k"] == "text" && (role(node) == "omp.advisor.note" || !rank.is_empty()) {
            let note_rank = match omp["severity"].as_str() {
                Some("blocker") => "阻塞 · ",
                Some("concern") => "关注 · ",
                Some("nit") => "细节 · ",
                Some("note") => "提示 · ",
                _ => rank,
            };
            notes.push(format!("{note_rank}{}", span_text(p)));
            rank = "";
        }
    }
    let who = if source_kind.as_deref() == Some("default")
        || (source_kind.is_none() && (source == "Advisor" || source.is_empty()))
    {
        "顾问".into()
    } else if source.is_empty() {
        "顾问".into()
    } else {
        format!("顾问 · {source}")
    };
    let title = format!("{who} · {} 条建议", notes.len());
    if collapsed {
        notes.truncate(3);
    }
    Message {
        title,
        body: notes.join("\n"),
        toggle: group[0]["id"]
            .as_str()
            .filter(|_| group[0]["p"]["collapsible"] == true)
            .map(String::from),
        collapsed,
        transfer: false,
    }
}

/// 只显示原生卡片的编号和规格。粘贴片段、媒体正文和本地地址不进入标记或排队提示。
pub(super) fn chip(group: &[&Value]) -> Option<(String, String)> {
    let root = group[0];
    let props = &root["p"];
    let kind = match props["kind"].as_str()? {
        "image" => "图片",
        "paste" => "文本",
        _ => return None,
    };
    let omp = &props["omp"];
    let label = omp["index"]
        .as_u64()
        .or_else(|| {
            props["head"]
                .as_array()
                .into_iter()
                .flatten()
                .find_map(|span| span["t"].as_str()?.strip_prefix('#')?.parse::<u64>().ok())
        })
        .map_or_else(|| format!("已附加{kind}"), |n| format!("{kind} #{n}"));
    if props["kind"] == "paste" {
        if let Some(lines) = omp["lineCount"].as_u64() {
            return Some((label, format!("{lines} 行")));
        }
        if let Some(chars) = omp["charCount"].as_u64() {
            return Some((label, format!("{chars} 字符")));
        }
    }
    for node in group
        .iter()
        .skip(1)
        .filter(|n| n["parent"] == root["id"] && n["p"]["hidden"] != true)
    {
        let p = &node["p"];
        let caption = match node["k"].as_str() {
            Some("image") => p["w"]
                .as_u64()
                .zip(p["h"].as_u64())
                .map(|(w, h)| format!("{w}×{h}")),
            Some("text") if p["spans"][0]["s"] == "dim" => {
                let caption = span_text(p);
                caption
                    .strip_prefix('+')
                    .and_then(|s| s.strip_suffix(" lines"))
                    .and_then(|s| s.parse::<usize>().ok())
                    .map(|n| format!("{n} 行"))
                    .or_else(|| {
                        caption
                            .strip_suffix(" chars")?
                            .parse::<usize>()
                            .ok()
                            .map(|n| format!("{n} 字符"))
                    })
            }
            _ => None,
        };
        if let Some(summary) = caption {
            return Some((label, summary));
        }
    }
    Some((label, "附件".into()))
}

pub(super) fn project(
    group: &[&Value],
    track: &mut impl FnMut(
        &str,
        &str,
        &str,
        bool,
    ) -> (String, rune_kit_core::markdown::StreamSourceKey),
) -> Option<Line> {
    let root = group[0];
    match role(root) {
        "omp.thinking" | "omp.thinking.live" => thinking(group, track),
        "omp.assistant.request" => request(group),
        "omp.marker.request" => {
            let text = group
                .iter()
                .filter(|n| n["k"] == "text")
                .map(|n| plain(&n["p"]))
                .find(|text| !text.is_empty())?;
            Some(Line::Item("连接记录".into(), text))
        }
        "omp.advisor" => Some(Line::Message(advisor(group))),
        "omp.btw.aside" => {
            let body =
                group.iter().find(|n| role(n) == "omp.btw.aside.answer")?["p"]["text"].as_str()?;
            Some(Line::Message(Message {
                title: "来自侧问".into(),
                body: body.into(),
                toggle: None,
                collapsed: false,
                transfer: true,
            }))
        }
        "omp.error" => {
            let code = group
                .iter()
                .find(|n| n["k"] == "badge" && role(n) == "omp.error.code")
                .and_then(|n| n["p"]["text"].as_str());
            let title = code
                .map(|s| format!("请求失败 · {s}"))
                .unwrap_or_else(|| "请求失败".into());
            let detail = group
                .iter()
                .find(|n| role(n) == "omp.error.message")
                .map(|n| span_text(&n["p"]))
                .unwrap_or_default();
            Some(Line::Item(title, detail))
        }
        "omp.skill" => {
            let head = &root["p"]["head"];
            let name = head[0]["t"].as_str().unwrap_or_default();
            let lines = head[1]["t"]
                .as_str()
                .and_then(|s| s.split_whitespace().next()?.parse::<u32>().ok());
            let title = if let Some(n) = lines {
                format!("技能 · {name} · {n} 行")
            } else {
                format!("技能 · {name}")
            };
            let section = group.iter().find(|n| role(n) == "omp.skill.prompt");
            let collapsed = section.is_none_or(|v| v["p"]["collapsed"] != false);
            let toggle = section
                .filter(|s| s["p"]["collapsible"] == true)
                .and_then(|s| s["id"].as_str())
                .map(String::from);
            let body = group
                .iter()
                .filter(|n| n["k"] == "md" && (!collapsed || n["parent"] == root["id"]))
                .filter_map(|n| n["p"]["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            Some(Line::Message(Message {
                title,
                body,
                toggle,
                collapsed,
                transfer: false,
            }))
        }
        "omp.notice.info"
            if group
                .iter()
                .any(|n| n["k"] == "icon" && n["p"]["name"] == "read") =>
        {
            group
                .iter()
                .find(|n| n["k"] == "text" && n["p"]["hidden"] != true)
                .and_then(|n| rich::Block::project(n))
                .map(Line::Rich)
        }
        "omp.notice.info"
            if group
                .iter()
                .any(|n| n["k"] == "icon" && n["p"]["name"] == "download") =>
        {
            let body = group
                .iter()
                .find(|n| n["k"] == "text")
                .map(|n| span_text(&n["p"]))?;
            let details = body
                .strip_prefix("Update available · New version ")
                .and_then(|s| s.strip_suffix(" is available. Run omp update"))
                .map(|v| format!("发现新版本 {v}，可运行 omp update 更新。"))
                .unwrap_or(body);
            Some(Line::Item("更新可用".into(), details))
        }
        _ => None,
    }
}

pub(super) fn render(s: &State, index: usize, message: &Message) -> El {
    let p = palette(s.ui.dark);
    let toggle = message.toggle.as_ref().map(|id| {
        let hint = if message.collapsed {
            "展开"
        } else {
            "收起"
        };
        let button = row()
            .key(format!("fold-{id}"))
            .size(28., 28.)
            .radius(14.)
            .center()
            .child(
                glyph("chevron-down", 16., p.secondary)
                    .rotate(if message.collapsed {
                        0.
                    } else {
                        std::f32::consts::PI
                    })
                    .rotate_motion(crate::dock::tween(s, 0.16)),
            );
        panels::button(s, button, id, hint)
    });
    if message.transfer {
        let green = rune::Color::srgb(if s.ui.dark { 0x8acda7 } else { 0x2b6b4b });
        return message_card(
            s,
            col()
                .key(format!("line-{index}"))
                .w_full()
                .padding(12.)
                .gap(6.)
                .child(label(&message.title, 12., 600., green))
                .child(super::rich::body(s, &message.body)),
        );
    }
    card(s, index, &message.title, &message.body, toggle)
}
pub(super) fn thought(s: &State, _i: usize, part: &Thinking) -> El {
    let p = palette(s.ui.dark);
    let open = s.live.timeline.folds.thinking_open(part);
    let title = if part.live {
        "思考中"
    } else {
        "思考过程"
    };
    let mut head = row()
        .max_w_frac(1.)
        .min_h(34.)
        .px(6.)
        .ml(-6.)
        .gap(7.)
        .center_y()
        .hover_group()
        .child(
            glyph("chevron-right", 13., p.muted)
                .rotate(if open {
                    std::f32::consts::FRAC_PI_2
                } else {
                    0.
                })
                .rotate_motion(crate::dock::tween(s, 0.14)),
        )
        .child(label(title, 14., 500., p.secondary).group_color(p.ink));
    if part.live {
        head = head.child(
            Spinner::new()
                .size(13.)
                .color(p.muted)
                .build(&Kit::neutral(s.ui.dark)),
        );
    }
    if let Some(took) = part.took {
        head = head.child(
            label(rich::duration(took), 11., 400., p.muted)
                .font(crate::skin::font(11., 400.).lh(16.).features("'tnum' 1")),
        );
    }
    if !part.rate.is_empty() {
        head = head.child(label(&part.rate, 11., 400., p.muted));
    }
    head = head.child(
        text("Ctrl+T")
            .font(mono_font(11., 16.))
            .color(p.muted)
            .px(5.)
            .py(1.)
            .radius(4.)
            .fill(p.control)
            .border(1., p.line)
            .box_shadow(rune::Shadow {
                y: 1.,
                color: p.border,
                ..Default::default()
            }),
    );
    let id = part.id.clone();
    let root = s.ui.current.clone();
    let mut result = col()
        .key(format!("thought-{}", part.id))
        .w_full()
        .mb(12.)
        .child(
            action(
                s,
                head.key(format!("thought-head-{}", part.id))
                    .radius(6.)
                    .self_start(),
                if open {
                    "收起思考过程"
                } else {
                    "展开思考过程"
                },
            )
            .disabled(part.segments.is_empty())
            .opacity(if part.segments.is_empty() { 0.45 } else { 1. })
            .on_press(move |s: &mut State| {
                if s.ui.current == root
                    && s.live
                        .timeline
                        .rows
                        .borrow()
                        .iter()
                        .any(|r| matches!(r, Line::Thinking(t) if t.id == id))
                {
                    s.live.timeline.folds.thinking.insert(id.clone(), !open);
                }
            }),
        );
    if open {
        let style = markdown_style(s)
            .text(p.secondary)
            .body_font(crate::skin::font(13.5, 400.).lh(13.5 * 1.58))
            .list(16., 4.);
        let mut prose = col().w_full().gap(4.).pl(16.).pt(4.).pb(8.);
        for seg in &part.segments {
            prose = prose.child(
                rich::markdown(s, seg.stream, Some(seg.key))
                    .render_str(&style, &seg.text)
                    .key(format!("thought-seg-{}", seg.id)),
            );
        }
        result = result.child(prose);
    }
    result
}

pub(super) fn diagnostic(s: &State, i: usize, request: &Diagnostic) -> El {
    let p = palette(s.ui.dark);
    let kit = Kit::neutral(s.ui.dark);
    let tone = if request.warning {
        Color::srgb(if s.ui.dark { 0xe5bf6f } else { 0x975e00 })
    } else {
        p.secondary
    };
    let open = s
        .live
        .timeline
        .folds
        .request
        .as_ref()
        .filter(|(id, _)| id == &request.id)
        .map_or(!request.collapsed, |(_, open)| *open);
    let head = row()
        .key("request-diagnostic-head")
        .min_h(31.)
        .px(6.)
        .ml(-6.)
        .gap(8.)
        .w_full()
        .center_y()
        .radius(7.)
        .child(Spinner::new().color(tone).size(15.).build(&kit))
        .child(
            text(request.head.clone())
                .font(crate::skin::font(13., 550.).lh(19.).features("'tnum' 1"))
                .color(tone)
                .grow(1.)
                .min_w(0.)
                .wrap_anywhere(),
        )
        .child(label("请求详情", 11., 400., p.muted))
        .child(
            glyph("chevron-right", 13., p.muted)
                .rotate(if open {
                    std::f32::consts::FRAC_PI_2
                } else {
                    0.
                })
                .rotate_motion(crate::dock::tween(s, 0.14)),
        );
    let id = request.id.clone();
    let root = s.ui.current.clone();
    let mut out = col()
        .key(format!("line-{i}"))
        .gap(5.)
        .w_full()
        .mt(12.)
        .child(
            action(
                s,
                head,
                if open {
                    "收起请求详情"
                } else {
                    "展开请求详情"
                },
            )
            .on_press(move |s: &mut State| {
                if s.ui.current == root
                    && s.live
                        .timeline
                        .rows
                        .borrow()
                        .iter()
                        .any(|r| matches!(r, Line::Diagnostic(v) if v.id == id))
                {
                    s.live.timeline.folds.request = Some((id.clone(), !open));
                }
            }),
        );
    if open {
        let mut detail = col()
            .key("request-diagnostic-details")
            .w_full()
            .px(14.)
            .pt(10.)
            .pb(12.)
            .gap(6.);
        for fact in &request.details {
            detail = detail.child(
                text(fact.clone())
                    .font(mono_font(11.8, 17.7))
                    .color(p.secondary)
                    .wrap_anywhere()
                    .selectable(true),
            );
        }
        let id = request.id.clone();
        let root = s.ui.current.clone();
        detail = detail.child(
            action(
                s,
                row()
                    .key("request-diagnostic-copy")
                    .gap(5.)
                    .px(8.)
                    .h(24.)
                    .radius(6.)
                    .fill(p.control)
                    .border(1., p.border)
                    .self_start()
                    .center_y()
                    .child(glyph("copy", 13., p.secondary))
                    .child(label("复制诊断", 11.5, 400., p.ink)),
                "复制诊断",
            )
            .on_press(move |s: &mut State, tx: &mut Tx| {
                if s.ui.current == root
                    && let Some(request) =
                        s.live.timeline.rows.borrow().iter().find_map(|r| match r {
                            Line::Diagnostic(v) if v.id == id => Some(v),
                            _ => None,
                        })
                {
                    let report = std::iter::once(request.head.as_str())
                        .chain(request.details.iter().map(String::as_str))
                        .collect::<Vec<_>>()
                        .join("\n");
                    copy_detail(s, tx, report);
                }
            }),
        );
        out = out.child(message_card(s, detail));
    }
    out
}

pub(super) fn copy_detail(s: &State, tx: &mut Tx, data: String) {
    let root = s.ui.current.clone();
    tx.copy_then(data, move |s: &mut State, result, _| {
        if result.is_err() && s.ui.current == root {
            s.live.notify("未能写入剪贴板，请重试。");
        }
    });
}

fn message_card(s: &State, pane: El) -> El {
    glass(
        pane,
        s.ui.frost(),
        s.conversation_width() - 2. * s.conversation_inset(),
        12.,
        Glass::Card,
    )
}

pub(super) fn card(s: &State, index: usize, title: &str, body: &str, toggle: Option<El>) -> El {
    let p = palette(s.ui.dark);
    let mut head = row().w_full().center_y().gap(6.).child(
        label(title, 13.5, 600., p.ink)
            .min_w(0.)
            .grow(1.)
            .wrap_anywhere(),
    );
    if let Some(button) = toggle {
        head = head.child(button);
    }
    let mut item = col()
        .key(format!("line-{index}"))
        .w_full()
        .px(14.)
        .py(12.)
        .gap(8.)
        .mb(12.)
        .child(head);
    if !body.is_empty() {
        item = item.child(
            label(body, 14., 400., p.secondary)
                .wrap_anywhere()
                .selectable(true),
        );
    }
    if title.starts_with("请求失败") && !body.is_empty() {
        item = item.child(
            action(
                s,
                row()
                    .gap(5.)
                    .padding(4.)
                    .radius(6.)
                    .center_y()
                    .child(glyph("copy", 13., p.secondary))
                    .child(label("复制错误", 12., 500., p.ink)),
                "复制错误",
            )
            .on_press(move |s: &mut State, tx: &mut Tx| {
                if let Some(Line::Item(title, body)) = s.live.timeline.rows.borrow().get(index)
                    && title.starts_with("请求失败")
                {
                    let detail = format!("{title}\n{body}");
                    copy_detail(s, tx, detail);
                }
            }),
        );
    }
    message_card(s, item)
}
