//! dev 的三处独立入口。只展示最近一次桌面采样，不在绘制帧内扫描进程或请求模型。
use super::*;
use rune::{ScrollSpec, Transition};

#[derive(Default)]
pub(super) struct Resources {
    physical: u64,
    rows: Vec<(u32, String, u64)>,
    ascending: bool,
}

impl Resources {
    pub(super) fn update(&mut self, value: &Value) {
        self.physical = value["physical"].as_u64().unwrap_or(0);
        self.rows = serde_json::from_value(value["rows"].clone()).unwrap_or_default();
        self.sort();
    }
    fn sort(&mut self) {
        self.rows
            .sort_by_key(|(pid, _, bytes)| (if self.ascending { *bytes } else { !*bytes }, *pid));
    }
}

fn size(bytes: u64) -> String {
    if bytes >= 1 << 30 {
        format!("{:.1} GB", bytes as f64 / (1_u64 << 30) as f64)
    } else {
        format!("{:.1} MB", bytes as f64 / (1_u64 << 20) as f64)
    }
}

pub(super) fn bar(s: &State, p: Palette) -> El {
    let narrow = s.ui.width <= 540.;
    let memory =
        s.ui.memory
            .map_or_else(|| "—".into(), |v| format!("{v:.1}%"));
    let tokens = s.ui.usage.map_or_else(|| "—".into(), |v| v.to_string());
    let trigger = |id: &str, title: &str, panel: Panel| {
        let motion = ease(s, 0.12);
        action(
            s,
            row().key(id).h(20.).px(6.).gap(6.).center_y().radius(4.),
            title,
        )
        .hover_group()
        .hover_motion(motion, motion)
        .fill(if s.ui.panel == Some(panel) {
            p.picked
        } else {
            Color::TRANSPARENT
        })
        .on_press(move |s: &mut State, tx: &mut Tx| open(s, panel, tx))
    };
    let caption = |v: &str| label(v, 11.5, 400., p.secondary).group_color(p.ink);
    let divider = |pad: f32| el().size(1., 20.).mr(pad).fill(p.rule).inert();
    let mut quota = row()
        .center_y()
        .child(divider(if s.ui.width <= 500. { 1. } else { 5. }))
        .child(trigger("quotaTrigger", "供应商使用量", Panel::Quota).child(caption("使用量")));
    if !narrow {
        quota = quota.child(
            trigger("quota-info", "本机服务未报告订阅额度", Panel::Quota)
                .h(21.)
                .child(glyph("warning", 15., p.secondary).group_color(p.ink)),
        );
    }
    row()
        .key("status")
        .w_full()
        .h(26.)
        .pt(1.)
        .center_y()
        .px(if narrow { 4. } else { 12. })
        .gap(if narrow { 1. } else { 6. })
        .fill(p.chrome.alpha(0.56))
        .backdrop_blur(8.)
        .child(el().absolute(0., 0.).w_full().h(1.).fill(p.line).inert())
        .child(
            trigger("workerPoolBtn", "资源占用", Panel::Resources)
                .child(glyph("memory", 15., p.secondary).group_color(p.ink))
                .child(caption("内存"))
                .child(label(memory, 11.5, 500., p.ink)),
        )
        .child(quota)
        .child(
            row().center_y().child(divider(5.)).child(
                trigger("todayTokenBtn", "用量统计", Panel::Usage)
                    .gap(5.)
                    .child(el().size(6., 6.).radius(3.).fill(p.active))
                    .child(caption("今日"))
                    .child(label(tokens, 11.5, 500., p.ink)),
            ),
        )
}

pub(super) fn popover(s: &State, p: Palette, panel: Panel) -> El {
    let ui = &s.ui;
    let quota = panel == Panel::Quota;
    let data = &ui.resources;
    let narrow = ui.width <= 450.;
    let gutter = if narrow { 13. } else { 17. };
    let left = if quota {
        (ui.width - 480.).clamp(8., 110.)
    } else if narrow {
        8.
    } else {
        12.
    };
    let width = if quota {
        (ui.width - 16.).min(460.)
    } else {
        (ui.width - left * 2.).min(458.)
    };
    let count = data.rows.len();
    let height = if quota {
        86.
    } else {
        (154. + 30. * count.max(1) as f32)
            .min(ui.height - if ui.height <= 410. { 42. } else { 79. })
    };
    let card = col()
        .key(if quota { "quota-view" } else { "resource-view" })
        .absolute(left, (ui.height - height - 33.).max(0.))
        .size(width, height)
        .border(1., p.border)
        .radius(16.)
        .fill(p.popover)
        .shadow(10., 30., Color::BLACK.alpha(0.26))
        .modal_tx(true, close)
        .transition(if ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });
    let mut header = row().h(45.).px(gutter).center_y().gap(8.);
    if !quota {
        header = header.child(glyph("activity", 17., p.violet));
    }
    header = header
        .child(label(
            if quota { "使用量" } else { "资源占用" },
            14.,
            600.,
            p.ink,
        ))
        .child(spacer());
    if !quota {
        header = header.child(label(
            if count == 0 {
                "— 个进程".into()
            } else {
                format!("{count} 个进程")
            },
            12.,
            400.,
            p.secondary,
        ));
    }
    let card = card.child(
        header.child(
            icon_button(s, "close", 16., "关闭 (Esc)")
                .key("status-close")
                .size(27., 27.)
                .on_press(close),
        ),
    );
    if quota {
        return card.child(label("暂无可查询的使用量", 13., 400., p.secondary).mx(gutter));
    }
    let total = data.rows.iter().map(|r| r.2).sum::<u64>();
    let total_label = if count == 0 {
        "—".to_owned()
    } else {
        size(total)
    };
    let mut meter = row()
        .w_full()
        .h(6.)
        .clip_rounded(4.)
        .fill(p.control)
        .gap(2.);
    let mut rows = col()
        .key("process-rows")
        .w_full()
        .grow(1.)
        .min_h(0.)
        .scroll(ScrollSpec::default());
    for (pid, role, bytes) in &data.rows {
        let (title, color) = match role.as_str() {
            "window" => ("Rune 窗口", p.cyan),
            "desktop" => ("桌面主进程", p.cyan),
            "omp" => ("OMP 宿主", p.violet),
            _ => ("辅助进程", p.muted),
        };
        if total > 0 {
            meter = meter.child(
                el().grow(*bytes as f32 / total as f32)
                    .h(6.)
                    .fill(color)
                    .help(format!("{title} · {}", size(*bytes))),
            );
        }
        rows = rows.child(
            row()
                .key(format!("pid-{pid}"))
                .w_full()
                .h(30.)
                .px(gutter)
                .center_y()
                .gap(7.)
                .hover_fill(p.hover)
                .child(el().size(6., 6.).radius(3.).fill(color))
                .child(label(title, 13., 400., p.ink).shrink().truncate())
                .child(spacer())
                .child(label(pid.to_string(), 12., 400., p.secondary).w(62.))
                .child(label(size(*bytes), 12., 500., p.ink).w(76.)),
        );
    }
    if count == 0 {
        rows = rows.child(
            label("暂无应用内存采样", 12., 400., p.secondary)
                .mx(gutter)
                .mt(4.),
        );
    }
    let physical = if data.physical > 0 {
        size(data.physical)
    } else {
        "—".into()
    };
    card.child(
        col()
            .w_full()
            .px(gutter)
            .gap(8.)
            .child(
                row()
                    .h(34.)
                    .center_y()
                    .gap(8.)
                    .child(label(
                        total_label,
                        if narrow { 21. } else { 24. },
                        550.,
                        p.ink,
                    ))
                    .child(label("应用内存", 12., 400., p.secondary))
                    .child(spacer())
                    .child(label(
                        format!("系统内存 {physical}"),
                        11.5,
                        400.,
                        p.secondary,
                    )),
            )
            .child(meter),
    )
    .child(
        row()
            .w_full()
            .h(36.)
            .mt(9.)
            .px(gutter)
            .center_y()
            .gap(7.)
            .child(label("进程名称", 12., 400., p.secondary))
            .child(spacer())
            .child(label("PID", 12., 400., p.secondary).w(62.))
            .child(
                action(
                    s,
                    row()
                        .key("memory-sort")
                        .w(76.)
                        .h(26.)
                        .center_y()
                        .gap(4.)
                        .radius(5.),
                    "反向排列内存占用",
                )
                .child(
                    glyph("arrow-down", 13., p.secondary).rotate(if data.ascending {
                        std::f32::consts::PI
                    } else {
                        0.
                    }),
                )
                .child(label("内存", 12., 400., p.secondary))
                .on_press(|s: &mut State| {
                    let data = &mut s.ui.resources;
                    data.ascending = !data.ascending;
                    data.sort();
                }),
            ),
    )
    .child(el().w_full().h(1.).fill(p.line))
    .child(rows)
    .pb(10.)
}
