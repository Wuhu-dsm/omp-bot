use super::*;
use crate::shell::tokens::ShellTokens;
use rune::{Beat, El, Sequence, el, row, text};

impl Completion {
    pub(super) fn model_picker(&self) -> bool {
        matches!(self.kind, Kind::Model | Kind::Once)
    }

    pub(super) fn visible(&self) -> Vec<usize> {
        let mut rows = self
            .items
            .iter()
            .enumerate()
            .filter(|(_, item)| self.provider.is_empty() || self.provider == item.provider)
            .map(|(i, _)| i)
            .collect::<Vec<_>>();
        if let Some(speed) = self.sort {
            let metric = |i: usize| if speed { self.items[i].speed } else { self.items[i].score }.unwrap_or(-1.);
            rows.sort_by(|a, b| metric(*b).total_cmp(&metric(*a)));
        }
        rows
    }

    pub(super) fn match_model(&mut self, current: Option<&str>) {
        let rows = self.visible();
        self.selected = rows
            .iter()
            .find(|&&i| Some(self.items[i].label.as_str()) == current)
            .or_else(|| rows.first())
            .copied()
            .unwrap_or(0);
        self.level = None;
    }
}

impl OmpAppShell {
    pub(super) fn model_filter(&mut self, provider: Option<String>, metric: Option<bool>, tx: &mut Tx) {
        let current = self.completion.items.get(self.completion.selected).map(|i| i.label.clone());
        let c = &mut self.completion;
        if let Some(name) = provider {
            c.provider = name
        }
        if let Some(sort) = metric {
            c.sort = if c.sort == Some(sort) { None } else { Some(sort) }
        }
        c.match_model(current.as_deref());
        self.align_model(tx)
    }

    pub(super) fn align_model(&self, tx: &mut Tx) {
        tx.scroll_into_view_in("completion-list", format!("completion-item-{}", self.completion.selected));
        if self.completion.kind == Kind::Once {
            return_input(tx)
        } else {
            tx.focus_when_shown("model-filter", false)
        }
    }

    pub(super) fn confirm_model(&mut self, tx: &mut Tx) {
        if self.input_locked() {
            return;
        }
        if self.completion.kind == Kind::Once {
            self.pick(self.completion.selected, false, tx);
            return;
        }
        if self.is_streaming || self.completion.kind != Kind::Model {
            return;
        }
        let Some(item) = self.completion.items.get(self.completion.selected) else { return };
        let model = item.label.clone();
        let thinking = self.completion.level.and_then(|i| item.levels.get(i)).cloned();
        let id = self.send_composer(Act::Model { model, thinking: thinking.clone() });
        self.preferences.pending_model.insert(id, thinking);
        self.close_completion();
        return_input(tx)
    }

    pub(super) fn receive_model(&mut self, reply: &ComposerReply) -> bool {
        let Some(level) = self.preferences.pending_model.remove(&reply.request_id) else { return false };
        if reply.data["activeModel"].as_str().is_some() {
            if let Some(level) = level {
                self.preferences.thinking.insert(reply.session_id.clone(), level);
            } else {
                self.preferences.thinking.remove(&reply.session_id);
            }
        } else if reply.session_id == self.active_session_id {
            self.last_error = Some(reply.data["error"].as_str().unwrap_or("模型切换失败").to_owned())
        }
        true
    }
}

fn translated(level: &str) -> &str {
    match level {
        "auto" => "自动",
        "off" => "关闭",
        "minimal" => "最低",
        "low" => "低",
        "medium" => "中",
        "high" => "高",
        "xhigh" => "极高",
        "max" => "最大",
        "persistent" => "持续",
        other => other,
    }
}

pub(super) fn levels(t: &ShellTokens, items: &[String], level: Option<usize>) -> El {
    static FLARE: [Beat; 4] = [
        Beat::new(0.).opacity(0.8),
        Beat::new(0.32).opacity(1.),
        Beat::new(0.54).opacity(0.65),
        Beat::new(0.85).opacity(0.8),
    ];
    let mut out = row().items_center().gap(3.);
    let label = level.and_then(|i| items.get(i)).map_or("自动", |s| translated(s));
    let burning = level.and_then(|i| items.get(i)).is_some_and(|s| s == "persistent");
    for i in 0..items.len() {
        let on = burning || level.is_some_and(|v| i <= v);
        let ratio = i as f32 / items.len() as f32;
        let color = if !on {
            t.border_strong
        } else if burning {
            t.warn.mix(t.err, ratio)
        } else {
            t.accent.mix(t.warn, ratio)
        };
        let mut segment = el().size(6., 7. + i as f32 * 1.45).radius(2.).fill(color);
        if burning {
            segment = segment
                .box_shadow(rune::Shadow {
                    x: 0.,
                    y: -2.,
                    blur: 7.,
                    spread: 1.,
                    color: t.warn.alpha(0.48),
                    inset: false,
                })
                .sequence(Sequence::new(&FLARE).delay(0.07 * i as f64).repeating());
        }
        out = out.child(segment)
    }
    out.child(text(label).font(t.small_style()).color(if burning { t.err } else { t.secondary }))
}
