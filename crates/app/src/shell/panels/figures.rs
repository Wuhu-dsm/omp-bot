use super::*;
use omp_protocol::{ComposerAction, ComposerReply};
use rune::{Color, el};
use serde_json::Value;

impl OmpAppShell {
    pub(super) fn request_figures(&mut self, kind: Panel) {
        if self.input_locked()
            || !self.session_items.iter().any(|s| s.summary.session_id == self.active_session_id)
        {
            return;
        }
        let action = if kind == Panel::Context { ComposerAction::Context } else { ComposerAction::Usage };
        self.panels.request = Some(self.send_composer(action));
    }

    pub(in crate::shell) fn receive_figures(&mut self, r: &ComposerReply) -> bool {
        if self.panels.request.as_deref() != Some(&r.request_id) || self.active_session_id != r.session_id {
            return false;
        }
        self.panels.request = None;
        self.panels.figures = r.data.clone();
        true
    }

    pub(super) fn figures(&self, t: &ShellTokens, height: f32) -> El {
        let context = self.panels.kind == Panel::Context;
        let data = &self.panels.figures;
        let width = self.last_viewport_width.get();
        let mut body = col()
            .key("meter-body")
            .w_full()
            .max_h((height - 135.).clamp(120., 620.))
            .min_h(0.)
            .gap(10.)
            .scroll(ScrollSpec::default());
        let model = self
            .conversation
            .model
            .as_deref()
            .or(self.welcome.auth_status.model_id.as_deref())
            .unwrap_or("未选择模型");
        let heading = row()
            .key("session-heading")
            .w_full()
            .items_center()
            .gap(10.)
            .shrink_by(0.)
            .child(text("本会话").font(t.label_style()).color(t.ink))
            .child(text(model.to_owned()).font(t.small_style()).color(t.accent).grow(1.).truncate())
            .child(text("不含草稿").font(t.small_style()).color(t.muted));
        if context {
            body = body
                .child(self.breakdown(t, &data["breakdown"], width < 625.).key("context-breakdown"))
                .child(rule(t).key("meter-rule"));
        } else {
            body = body.child(self.usage_tabs(t).key("usage-options"));
        }
        body = body.child(heading).child(self.session_metrics(t, width < 625.));
        if data["missing"].as_u64().is_some_and(|v| v > 0) {
            body = body.child(note(t, "部分请求未返回用量，以上仅统计已报告数据", t.warn).key("missing-usage"));
        }
        if self.panels.request.is_some() {
            body = body.child(note(t, "正在读取明细…", t.muted).key("meter-state"))
        } else if data["error"].is_string() {
            body = body.child(note(t, "无法获取最新明细，正在显示上次用量", t.warn).key("meter-state"))
        }
        if context {
            dialog(t, "context-panel", "上下文", 606., body)
        } else {
            body = body.child(rule(t).key("meter-rule"));
            let detail = if self.panels.selected == 1 {
                model_table(t, data, width < 705.)
            } else {
                quotas(t, data, self.panels.request.is_none() && !data["error"].is_string())
            };
            dialog(
                t,
                "usage-panel",
                "模型用量",
                758.,
                body.child(detail.key(if self.panels.selected == 1 {
                    "model-details-table"
                } else {
                    "model-limits"
                })),
            )
        }
    }

    fn usage_tabs(&self, t: &ShellTokens) -> El {
        let mut tabs = row().px(3.).py(3.).radius(9.).fill(t.hover).border(1., t.line);
        for (index, key, title) in [(0, "usage-overview", "概览"), (1, "usage-details", "明细")] {
            let mut tab = button(t, key, title).px(15.).on_press(move |s: &mut Self| s.panels.selected = index);
            if self.panels.selected == index {
                tab = tab.fill(t.popover)
            }
            tabs = tabs.child(tab.child(text(title).font(t.label_style()).color(t.ink)));
        }
        row().w_full().items_center().shrink_by(0.).child(tabs).child(spacer()).child(
            action(t, "usage-refresh", "刷新", false).on_press(|s: &mut Self| {
                if s.panels.request.is_none() {
                    s.request_figures(Panel::Usage)
                }
            }),
        )
    }

    fn session_metrics(&self, t: &ShellTokens, narrow: bool) -> El {
        let u = &self.usage;
        let data = &self.panels.figures;
        let count = |key: &str, default: u64| data[key].as_u64().unwrap_or(default);
        let output = count("output", u.output_tokens);
        let read = count("cacheRead", u.cache_read_tokens);
        let write = count("cacheWrite", u.cache_write_tokens);
        let input = count("input", u.input_tokens).saturating_add(read).saturating_add(write);
        let total = count("total", input.saturating_add(output));
        let hit = if input > 0 { share(read, input) } else { "暂无数据".into() };
        let cols = [
            ("本会话费用", money(count("costMicros", u.cost_usd_micros))),
            ("总 Token", total.to_string()),
            ("输入 Token", input.to_string()),
            ("输出 Token", output.to_string()),
            ("缓存命中率", hit),
        ];
        let mut section = col().key("context-metrics").w_full().gap(9.).shrink_by(0.);
        for line in cols.chunks(if narrow { 3 } else { 5 }) {
            let mut metrics = row().w_full().gap(6.).shrink_by(0.);
            for (i, (name, value)) in line.iter().enumerate() {
                if i > 0 {
                    metrics = metrics.child(el().w(1.).h(42.).fill(t.line));
                }
                metrics = metrics.child(
                    col()
                        .min_w(0.)
                        .w(0.)
                        .grow(1.)
                        .gap(4.)
                        .help(if *name == "缓存命中率" {
                            format!("缓存读取 {read} · 缓存写入 {write} · 输入 {input}")
                        } else {
                            format!("{name} {value}")
                        })
                        .child(text(*name).font(t.small_style()).color(t.secondary).truncate())
                        .child(text(value.clone()).font(rune::TextStyle::new(14., 600.)).color(t.ink).truncate()),
                )
            }
            section = section.child(metrics);
        }
        section
    }
}

fn rule(t: &ShellTokens) -> El {
    el().w_full().h(1.).shrink_by(0.).fill(t.line)
}
fn note(t: &ShellTokens, body: &str, color: Color) -> El {
    text(body).font(t.small_style()).color(color).wrap().shrink_by(0.)
}
fn money(micros: u64) -> String {
    format!("${:.6}", micros as f64 / 1_000_000.)
}
fn share(value: u64, window: u64) -> String {
    format!("{:.1}%", 100. * value as f64 / window.max(1) as f64)
}

fn model_table(t: &ShellTokens, data: &Value, narrow: bool) -> El {
    let mut body =
        col().w_full().gap(5.).shrink_by(0.).child(text("本会话模型明细").font(t.label_style()).color(t.ink));
    let Some(models) = data["models"].as_array().filter(|v| !v.is_empty()) else {
        return body.child(note(t, "暂无模型请求", t.muted));
    };
    let line = |model: &str, values: [String; 5], header: bool| {
        let color = if header { t.muted } else { t.ink };
        let mut line = row().w_full().items_center().gap(6.).shrink_by(0.).h(26.);
        if !narrow {
            line = line
                .child(text(model).font(t.label_style()).color(color).help(model).truncate().grow(1.).min_w(0.));
        }
        for (i, v) in values.into_iter().enumerate() {
            let cell = text(v.clone()).font(t.mono_small_style()).color(color).help(v).truncate();
            line = line.child(if narrow {
                cell.w(0.).min_w(0.).grow(if i == 4 { 1.6 } else { 1. })
            } else {
                cell.w([76., 76., 76., 48., 90.][i])
            });
        }
        if narrow && !header {
            col()
                .w_full()
                .gap(3.)
                .shrink_by(0.)
                .child(text(model).font(t.label_style()).color(t.ink).help(model).truncate())
                .child(line)
        } else {
            line
        }
    };
    body = body.child(line("模型", ["输入", "输出", "缓存命中", "请求", "费用"].map(str::to_owned), true));
    for item in models {
        let mut values = ["input", "output", "cached", "calls", "costMicros"]
            .map(|k| item[k].as_u64().unwrap_or(0).to_string());
        values[4] = money(item["costMicros"].as_u64().unwrap_or(0));
        body = body.child(rule(t)).child(line(item["model"].as_str().unwrap_or("未知模型"), values, false));
    }
    body.child(note(t, "明细按当前会话中的模型回复汇总。输入包含缓存读取与写入。", t.muted))
}

fn quotas(t: &ShellTokens, data: &Value, ready: bool) -> El {
    let mut body = col().w_full().gap(7.).shrink_by(0.).child(text("模型额度").font(t.label_style()).color(t.ink));
    let Some(rows) = data["limits"].as_array().filter(|v| !v.is_empty()) else {
        return if ready { body.child(note(t, "服务商未提供额度数据", t.muted)) } else { body };
    };
    for limit in rows {
        let label = limit["label"].as_str().unwrap_or("模型额度");
        let window = limit["window"].as_str().unwrap_or_default();
        let name = format!("{label}  {window}");
        if let Some(fraction) = limit["fraction"].as_f64() {
            let fraction = fraction.clamp(0., 1.);
            body = body
                .child(pair(
                    t,
                    &name,
                    &format!("已用 {:.1}% · 剩余 {:.1}%", fraction * 100., (1. - fraction) * 100.),
                ))
                .child(
                    rune_kit_core::Progress::new(Some((1. - fraction) as f32))
                        .color(if fraction > 0.7 { t.warn } else { t.ok })
                        .track_color(t.border)
                        .label(name)
                        .build(&t.rune_kit()),
                );
        } else if let Some(amount) = limit["remaining"].as_f64() {
            body = body.child(pair(t, &name, &format!("剩余 {amount} {}", limit["unit"].as_str().unwrap_or(""))))
        } else if let (Some(used), Some(cap)) = (limit["used"].as_f64(), limit["limit"].as_f64()) {
            body = body.child(pair(t, &name, &format!("{used} / {cap}")))
        } else {
            body = body.child(pair(t, &name, "暂无额度数值"))
        }
    }
    body
}
mod context;
