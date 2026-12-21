use super::*;

pub(super) fn parse_spans(value: &Value) -> Vec<SpanRun> {
    if let Some(s) = value.as_str() {
        return (!s.is_empty())
            .then(|| SpanRun {
                text: s.to_owned(),
                style: String::new(),
            })
            .into_iter()
            .collect();
    }
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|span| {
            let text = span["t"].as_str()?;
            Some(SpanRun {
                text: text.to_owned(),
                style: span["s"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

fn localize_hotkeys_head(head: &str) -> String {
    match head.trim() {
        "" | "Keyboard shortcuts" | "Keyboard Shortcuts" => "快捷键".into(),
        other => other.into(),
    }
}

fn localize_hotkeys_group(title: &str) -> String {
    match title {
        "Navigation" => "导航".into(),
        "Editing" => "编辑".into(),
        "Other" => "其他".into(),
        other => other.into(),
    }
}

fn localize_hotkeys_col(head: &str) -> String {
    match head {
        "Key" => "键位".into(),
        "Action" => "操作".into(),
        other => other.into(),
    }
}

pub(super) fn parse_hotkeys(group: &[&Value]) -> HotkeysSheet {
    let root = group[0];
    let head = root["p"]["head"]
        .as_str()
        .map(localize_hotkeys_head)
        .unwrap_or_else(|| "快捷键".into());
    let mut groups = Vec::new();
    for &section in group.iter().filter(|n| {
        n["k"] == "section" && role(n) == "omp.hotkeys.group" && n["p"]["hidden"] != true
    }) {
        let section_id = section["id"].as_str().unwrap_or_default();
        let title = section["p"]["head"]
            .as_str()
            .map(localize_hotkeys_group)
            .unwrap_or_default();
        let Some(table) = group.iter().find(|n| {
            n["k"] == "table"
                && role(n) == "omp.hotkeys.table"
                && n["parent"].as_str() == Some(section_id)
                && n["p"]["hidden"] != true
        }) else {
            continue;
        };
        let cols: Vec<(String, String, bool)> = table["p"]["cols"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|col| {
                let id = col["id"].as_str()?.to_owned();
                let label = col["head"]
                    .as_str()
                    .map(localize_hotkeys_col)
                    .unwrap_or_else(|| id.clone());
                let grow = col["grow"].as_f64().is_some_and(|v| v > 0.);
                Some((id, label, grow))
            })
            .collect();
        let rows: Vec<HotkeyRow> = table["p"]["rows"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let id = entry["id"].as_str().unwrap_or_default().to_owned();
                let cells_obj = entry["cells"].as_object()?;
                let cells = cols
                    .iter()
                    .map(|(col_id, _, _)| {
                        let spans = cells_obj.get(col_id).map(parse_spans).unwrap_or_default();
                        (col_id.clone(), spans)
                    })
                    .collect();
                Some(HotkeyRow { id, cells })
            })
            .collect();
        if !rows.is_empty() {
            groups.push(HotkeyGroup {
                id: section_id.to_owned(),
                title,
                cols,
                rows,
            });
        }
    }
    let close = group
        .iter()
        .find(|n| {
            n["k"] == "button"
                && role(n) == "omp.btn"
                && n["p"]["actions"]["click"] == "close"
                && n["parent"].as_str().is_some_and(|pid| {
                    group.iter().any(|p| {
                        p["id"].as_str() == Some(pid) && p["k"] == "row" && role(p) == "omp.actions"
                    })
                })
        })
        .and_then(|n| {
            let id = n["id"].as_str()?.to_owned();
            let raw_label = n["p"]["text"].as_str().unwrap_or("Close");
            let label = if raw_label == "Close" {
                "关闭".into()
            } else {
                raw_label.to_owned()
            };
            let title = n["p"]["title"].as_str().unwrap_or("关闭  Esc").to_owned();
            let keys = n["p"]["keys"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str().map(String::from))
                .collect();
            Some(HotkeyClose {
                id,
                label,
                title,
                keys,
            })
        });
    HotkeysSheet {
        head,
        groups,
        close,
    }
}

fn localize_picker_age(raw: &str) -> String {
    if raw == "now" {
        return "刚刚".into();
    }
    let trimmed = raw.trim();
    for (suffix, unit) in [
        ("mo", " 个月前"),
        ("m", " 分钟前"),
        ("h", " 小时前"),
        ("d", " 天前"),
        ("w", " 周前"),
        ("y", " 年前"),
    ] {
        if let Some(num) = trimmed.strip_suffix(suffix)
            && !num.is_empty()
            && num.chars().all(|c| c.is_ascii_digit())
        {
            return format!("{num}{unit}");
        }
    }
    raw.into()
}

pub(super) fn parse_history(root: &Value) -> Option<HistoryPicker> {
    let id = root["id"].as_str()?.to_owned();
    let p = &root["p"];
    let query = p["query"].as_str().unwrap_or_default().to_owned();
    let cursor = p["cursor"].as_u64().unwrap_or_default();
    let placeholder = match p["placeholder"].as_str() {
        None | Some("") | Some("Search prompts…") => "搜索提示历史…".into(),
        Some(other) => other.to_owned(),
    };
    let selected = p["selected"].as_str().map(String::from);
    let empty = match p["empty"].as_str() {
        None | Some("") | Some("No history yet") => "暂无提示历史".into(),
        Some("No matching history") => "没有匹配的历史记录".into(),
        Some(other) => other.to_owned(),
    };
    let items = p["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let id = entry["id"].as_str()?.to_owned();
            let label = entry["label"].as_str().unwrap_or_default().to_owned();
            let detail = entry["detail"].as_str().map(String::from);
            let when = entry["facts"]["when"].as_str().map(localize_picker_age);
            let title = entry["title"].as_str().map(String::from);
            let hits = entry["hits"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|pair| {
                    let from = pair[0].as_u64()?;
                    let to = pair[1].as_u64()?;
                    let start = offset(&label, from).ok()?;
                    let end = offset(&label, to).ok()?;
                    (start < end).then_some((start, end))
                })
                .collect();
            Some(HistoryItem {
                id,
                label,
                detail,
                when,
                title,
                hits,
                enabled: accepts_input(entry),
            })
        })
        .collect();
    let actions = p["actions"].as_array();
    let has_act = |name: &str| {
        actions.is_none_or(|list| list.iter().any(|a| a["id"] == name && accepts_input(a)))
    };
    Some(HistoryPicker {
        id,
        query,
        cursor,
        placeholder,
        selected,
        empty,
        items,
        can_insert: has_act("insert"),
        can_close: has_act("close"),
        can_clear: actions
            .is_some_and(|list| list.iter().any(|a| a["id"] == "clear" && accepts_input(a))),
    })
}
