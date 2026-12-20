//! 顾问和技能均由 OMP 决定展开状态。草稿、提示词和更新通知不计入助手正文。
use super::{Line, State, panels, role, span_text};
use crate::{
    shell::label,
    skin::{glyph, palette},
};
use rune::{El, col, row};
use serde_json::Value;

pub(super) struct Message {
    title: String,
    body: String,
    toggle: Option<String>,
    collapsed: bool,
}

fn advisor(group: &[&Value]) -> Message {
    let collapsed = group[0]["p"]["collapsed"] == true;
    let mut source = String::new();
    let mut notes = Vec::new();
    let mut rank = "";
    for &node in group {
        let p = &node["p"];
        if role(node) == "omp.advisor.source" {
            source = span_text(p);
        } else if node["k"] == "icon" {
            rank = match p["aria"].as_str() {
                Some("Blocker") => "阻塞 · ",
                Some("Concern") => "关注 · ",
                Some("Nit") => "细节 · ",
                Some("Note") => "提示 · ",
                _ => "",
            };
        } else if node["k"] == "text" && (role(node) == "omp.advisor.note" || !rank.is_empty()) {
            notes.push(format!("{rank}{}", span_text(p)));
            rank = "";
        }
    }
    let who = if source == "Advisor" || source.is_empty() {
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
    let label = props["head"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|span| span["t"].as_str()?.strip_prefix('#')?.parse::<u32>().ok())
        .map_or_else(|| format!("已附加{kind}"), |n| format!("{kind} #{n}"));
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

pub(super) fn project(group: &[&Value]) -> Option<Line> {
    let root = group[0];
    match role(root) {
        "omp.advisor" => Some(Line::Message(advisor(group))),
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
            }))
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
    card(s, index, &message.title, &message.body, toggle)
}
pub(super) fn card(s: &State, index: usize, title: &str, body: &str, toggle: Option<El>) -> El {
    let p = palette(s.ui.dark);
    let mut head = row().w_full().center_y().gap(6.).child(
        label(title, 14., 600., p.ink)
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
        .padding(13.)
        .gap(6.)
        .radius(14.)
        .mb(8.)
        .fill(p.popover.alpha(0.68))
        .border(1., p.border)
        .child(head);
    if !body.is_empty() {
        item = item.child(
            label(body, 14., 400., p.secondary)
                .wrap_anywhere()
                .selectable(true),
        );
    }
    item
}
