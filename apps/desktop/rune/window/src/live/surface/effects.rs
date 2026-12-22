//! 每批 TSP 动作只消费一次。节点 id 只在当前 OMP 表面内解析，不直接当作 Rune 控件名。
use super::{HashMap, State, Value};
use crate::conversation::LINE;
use rune::Tx;
use std::ops::Range;

pub(in crate::live) struct Targets(HashMap<String, Option<Range<usize>>>);

impl Targets {
    // 大部分增量只有正文，不为整个历史保存控件映射。
    pub(super) fn requested(message: &Value) -> Self {
        let ops = message.get("effects").or_else(|| message.get("ops"));
        Self(
            ops.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|op| matches!(op[0].as_str(), Some("reveal" | "scroll")))
                .filter_map(|op| Some((op[1].as_str()?.to_owned(), None)))
                .collect(),
        )
    }

    pub(super) fn remember(
        &mut self,
        node: &Value,
        index: &HashMap<&str, &Value>,
        rows: Range<usize>,
    ) {
        if self.0.is_empty() {
            return;
        }
        let mut part = Some(node);
        while let Some(v) = part {
            if let Some(slot) = v["id"].as_str().and_then(|id| self.0.get_mut(id)) {
                slot.get_or_insert_with(|| rows.clone()).end = rows.end;
            }
            part = v["parent"].as_str().and_then(|id| index.get(id).copied());
        }
    }
}

pub(in crate::live) fn apply(s: &mut State, tx: &mut Tx, targets: Targets) {
    if let Some(key) = s.live.timeline.index.take_pending_turn_scroll()
        && !s.is_far()
    {
        let top_inset = if s.ui.width <= 600. { 14. } else { 20. };
        tx.instant();
        tx.scroll_key_to(format!("reading-rows/{key}"), top_inset);
    }
    for op in std::mem::take(&mut s.live.tree.effects) {
        if op[0] == "focus" {
            if s.read_only
                || s.show_approval
                || s.ui.modal()
                || crate::live::links::active(s)
                || crate::dock::menu_open(s)
                || s.draft.is_composing()
            {
                continue;
            }
            if op[1].is_null() {
                if tx.focused() == Some("editor") {
                    tx.blur();
                }
            } else if op[1] == s.live.editor {
                tx.focus("editor", false);
            }
            continue;
        }
        let Some(Some(rows)) = op[1].as_str().and_then(|id| targets.0.get(id)) else {
            continue;
        };
        let Some(how) = op[2].as_str() else {
            continue;
        };
        if op[0] == "reveal" {
            // 按本次提交后的真实高度定位，不用上一帧的坐标。只对显式跳转取消布局弹簧。
            tx.instant();
            let Some(key) = s.live.timeline.index.key(rows.start).map(str::to_owned) else {
                continue;
            };
            match how {
                "nearest" => tx.scroll_into_view_in("stream", key),
                "start" => tx.scroll_key_to(format!("{key}/reading-content"), 0.),
                "end" => {
                    s.live.timeline.reveal_end = Some(rows.end - 1);
                    if let Some(key) = s.live.timeline.index.key(rows.end - 1) {
                        tx.scroll_key_to(format!("{key}/reveal-end"), s.ui.stream_height);
                    }
                }
                _ => (),
            }
        } else if op[0] == "scroll" {
            let page = (s.ui.stream_height - LINE).max(LINE);
            let dy = match how {
                "start" => {
                    tx.scroll_to_instant("stream", 0., 0.);
                    continue;
                }
                "end" => {
                    tx.scroll_to_bottom_instant("stream");
                    continue;
                }
                "line-up" => -LINE,
                "line-down" => LINE,
                "page-up" => -page,
                "page-down" => page,
                _ => continue,
            };
            tx.scroll_by_f64("stream", None, Some(dy.into()));
        }
    }
}
