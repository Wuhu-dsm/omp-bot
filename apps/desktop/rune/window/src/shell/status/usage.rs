use super::*;

pub(super) fn usage_tools(s: &State, tabs: El, p: Palette, narrow: bool) -> El {
    let button = row()
        .key("usage-refresh")
        .h(31.)
        .px(12.)
        .gap(8.)
        .center_y()
        .radius(8.)
        .fill(p.hover)
        .child(glyph("refresh", 14., p.ink))
        .child(label("刷新", 13., 500., p.ink));
    #[cfg(feature = "native")]
    let button = if can_refresh(s) {
        action(s, button, "重新读取本地用量")
            .label("刷新")
            .hover(p.picked)
            .press_on_return()
            .on_press(|s: &mut State| {
                if can_refresh(s) {
                    s.intent = Some(Intent::Usage(s.ui.status.opening));
                }
            })
    } else {
        button.disabled(true).opacity(0.48)
    };
    #[cfg(not(feature = "native"))]
    let button = button.disabled(true).opacity(0.48);
    let note = match s.ui.status.read_at {
        Some(Ok(at)) => measure(
            format!("已读取本地记录 · {:02}:{:02}:{:02}", at.hour, at.minute, at.second),
            12.,
            400.,
            p.muted,
        )
        .key("usage-updated"),
        Some(Err(())) => label("读取失败，已保留上次记录", 12., 400., p.muted).key("usage-failed"),
        None => label("本地记录", 12., 400., p.muted),
    };
    let bar = row().w_full().gap(8.).center_y().child(tabs).child(spacer());
    if narrow {
        col().w_full().gap(4.).child(bar.child(button)).child(note)
    } else {
        bar.child(note.min_w(0.).shrink().truncate()).child(button)
    }
}

pub(super) fn usage(s: &State, p: Palette, narrow: bool) -> El {
    let status = &s.ui.status;
    let mut tabs = row()
        .h(35.)
        .center_y()
        .padding(4.)
        .radius(9.)
        .border(1., p.line)
        .fill(p.hover);
    for (details, name, key) in [
        (false, "概览", "usage-overview"),
        (true, "明细", "usage-details"),
    ] {
        let active = status.details == details;
        let tab = row().key(key).h(27.).px(15.).center_y().radius(7.);
        let tab = if active {
            tab.fill(p.popover)
                .shadow(1., 3., Color::srgb(0x121524).alpha(0.10))
        } else {
            tab
        };
        tabs = tabs.child(
            action(s, tab, name)
                .child(label(
                    name,
                    13.,
                    if active { 550. } else { 400. },
                    if active { p.ink } else { p.secondary },
                ))
                .on_press(move |s: &mut State| s.ui.status.details = details),
        );
    }
    let rows = &status.models;
    let weekly = status.active_quota().and_then(|quota| {
        quota
            .windows
            .iter()
            .find(|window| window.weekly)
            .map(|week| (quota, week))
    });
    let any = |select: fn(&Totals) -> u64| {
        (!rows.is_empty()).then(|| rows.iter().map(|r| select(&r.usage)).sum())
    };
    let cost = (!rows.is_empty()).then(|| rows.iter().map(|r| r.usage.cost).sum());
    let today = any(|u| u.total);
    let incomplete = rows.iter().any(|row| row.usage.incomplete);
    let stats = [
        (
            "一周额度剩余",
            or_empty(weekly, |(_, w)| format!("{:.0}%", w.remaining * 100.)),
            clipped(
                weekly.map_or("暂无额度", |(q, _)| q.provider.as_str()),
                12.,
                400.,
                p.muted,
            ),
        ),
        (
            "今日 Token",
            or_empty(today, |n| count(n, incomplete, compact)),
            measure(
                or_empty(any(|u| u.requests), |n| format!("{} 次用量记录", exact(n))),
                12.,
                400.,
                p.muted,
            )
            .truncate(),
        ),
        (
            "近 30 天",
            or_empty(status.spend.as_ref(), |spend| {
                recorded_cost(spend.total, spend.incomplete)
            }),
            spend_note(status.spend.as_ref(), p),
        ),
        (
            "今日费用",
            or_empty(cost, |n| recorded_cost(n, incomplete)),
            measure(
                or_empty(any(|u| u.cache_read), |n| {
                    format!("缓存读取 {}", count(n, incomplete, compact))
                }),
                12.,
                400.,
                p.muted,
            )
            .truncate(),
        ),
    ];
    let columns = if narrow { 2 } else { 4 };
    let inset = if narrow || s.ui.width <= 715. {
        10.
    } else {
        17.
    };
    let mut figures = col()
        .w_full()
        .gap(10.)
        .py(if narrow { 10. } else { 13. })
        .radius(12.)
        .border(1., p.line)
        .fill(p.chrome.alpha(0.48));
    let mut figures_row = row().w_full();
    for (i, (title, value, note)) in stats.into_iter().enumerate() {
        if i > 0 && i % columns == 0 {
            figures = figures.child(figures_row);
            figures_row = row().w_full();
        }
        let divided = i % columns != 0;
        figures_row = figures_row.child(
            figure_column(divided, p.border)
                .pl(inset)
                .pr(inset)
                .gap(4.)
                .child(label(title, 13., 400., p.secondary).truncate())
                .child(clipped(
                    value,
                    if narrow { 19. } else { 23. },
                    610.,
                    if i == 0 { p.active } else { p.ink },
                ))
                .child(note),
        );
    }

    let mut body = col()
        .w_full()
        .px(if narrow { 16. } else { 18. })
        .py(if narrow { 12. } else { 16. })
        .child(usage_tools(s, tabs, p, narrow))
        .child(
            figures
                .child(figures_row)
                .mt(if narrow { 10. } else { 16. })
                .mb(if narrow { 10. } else { 20. }),
        );
    if incomplete || status.spend.as_ref().is_some_and(|spend| spend.incomplete) {
        body = body.child(label("* 部分请求用量不完整。", 12., 400., p.muted).mb(5.));
    }
    let mut heading = row()
        .w_full()
        .center_y()
        .justify_between()
        .gap(8.)
        .mb(5.)
        .child(label(
            if status.details {
                "今日用量"
            } else {
                "模型额度"
            },
            15.,
            550.,
            p.ink,
        ));
    if status.details {
        if let Some(total) = today {
            heading = heading.child(
                measure(
                    format!("共 {} Token", count(total, incomplete, exact)),
                    13.,
                    400.,
                    p.muted,
                )
                .min_w(0.)
                .shrink()
                .truncate(),
            );
        }
        body = body.child(heading);
        return if rows.is_empty() {
            body.child(rule(p))
                .child(blank("本会话今天没有已记录的模型用量。", p))
        } else {
            body.child(usage_table(rows, p, narrow)).child(
                label("输入含缓存读取和写入。", 12.5, 400., p.secondary)
                    .mt(10.)
                    .wrap_anywhere(),
            )
        };
    }
    let providers = status
        .quotas
        .iter()
        .enumerate()
        .filter(|(i, quota)| {
            !status.quotas[..*i]
                .iter()
                .any(|previous| previous.provider == quota.provider)
        })
        .count();
    if providers > 0 {
        heading = heading.child(measure(
            format!("{} 个供应商", exact(providers as u64)),
            13.,
            400.,
            p.muted,
        ));
    }
    body = body.child(heading).child(rule(p));
    if status.quotas.is_empty() {
        return body.child(blank("宿主尚未报告可归属到模型的额度。", p));
    }
    for (index, quota) in status.quotas.iter().enumerate() {
        if index > 0 {
            body = body.child(rule(p));
        }
        body = body.child(quota_block(s, quota, p, narrow));
    }
    body
}

pub(super) fn metric_cell(value: El, width: f32) -> El {
    value.w(width).align(Align::End)
}

fn usage_table(models: &[ModelUsage], p: Palette, narrow: bool) -> El {
    const COLUMNS: [(&str, f32); 5] = [
        ("输入", 77.),
        ("输出", 77.),
        ("缓存读取", 92.),
        ("请求", 66.),
        ("费用", 78.),
    ];
    let table_row = || row().w_full().h(44.).px(8.).center_y().gap(8.);
    let mut header = table_row().child(label("模型", 13., 400., p.secondary).grow(1.));
    for (title, width) in COLUMNS {
        header = header.child(metric_cell(label(title, 13., 400., p.secondary), width));
    }
    let mut table = col().w_full().min_w(536.).child(header).child(rule(p));
    for (index, model) in models.iter().enumerate() {
        let u = &model.usage;
        let color = if index == 0 { p.ink } else { p.secondary };
        let metric = |n| count(n, u.incomplete, exact);
        let values = [
            metric(u.input),
            metric(u.output),
            metric(u.cache_read),
            exact(u.requests),
            recorded_cost(u.cost, u.incomplete),
        ];
        let mut line = table_row()
            .fill(if index == 0 {
                p.hover
            } else {
                Color::TRANSPARENT
            })
            .child(provider_mark(&model.provider, p))
            .child(
                clipped(model_title(&model.provider, &model.model), 13., 400., color)
                    .key(format!("usage-model-{}-{}", model.provider, model.model))
                    .grow(1.),
            );
        for ((_, width), value) in COLUMNS.into_iter().zip(values) {
            line = line.child(metric_cell(clipped(value, 13., 400., color), width));
        }
        table = table.child(line).child(rule(p));
    }
    if narrow {
        col().w_full().min_w(0.).scroll_x().child(table)
    } else {
        table
    }
}

fn quota_block(s: &State, quota: &Quota, p: Palette, narrow: bool) -> El {
    let mid = s.ui.width <= 715.;
    let provider = clipped(&quota.provider, 14., 550., p.ink);
    let model = clipped(&quota.model, 12., 400., p.muted);
    let mark = provider_mark(&quota.provider, p);
    let identity = if narrow {
        row()
            .w_full()
            .center_y()
            .gap(8.)
            .child(mark)
            .child(provider)
            .child(model)
    } else {
        row()
            .w(if mid { 145. } else { 175. })
            .items_start()
            .gap(8.)
            .child(mark)
            .child(col().grow(1.).min_w(0.).child(provider).child(model))
    };
    let windows = col().min_w(0.).gap(8.);
    let mut windows = if narrow {
        windows.w_full()
    } else {
        windows.grow(1.)
    };
    for window in &quota.windows {
        let right = format!("剩余 {:.0}%", window.remaining * 100.);
        let warn = Color::srgb(if s.ui.dark { 0xe5bf6f } else { 0x975e00 });
        let fill = if window.remaining < 0.3 {
            warn.mix(p.ink, 0.22)
        } else {
            p.active.mix(p.ink, 0.32)
        };
        let meter = row()
            .grow(1.)
            .min_w(8.)
            .h(7.)
            .radius(4.)
            .fill(p.ink.alpha(0.11))
            .child(
                el().h_full()
                    .w_frac(window.remaining as f32)
                    .radius(4.)
                    .fill(fill),
            );
        let reset = clipped(reset_label(window.resets_in_minutes), 12., 400., p.muted);
        let reset = if narrow {
            reset
        } else {
            metric_cell(reset, if mid { 107. } else { 120. })
        };
        let remaining = measure(right, if narrow { 12. } else { 13. }, 550., p.ink);
        windows = windows.child(
            row()
                .w_full()
                .center_y()
                .gap(if narrow { 5. } else { 8. })
                .child(
                    clipped(
                        &window.label,
                        if narrow { 12. } else { 13. },
                        400.,
                        p.secondary,
                    )
                    .w(if narrow {
                        45.
                    } else if mid {
                        48.
                    } else {
                        55.
                    }),
                )
                .child(meter)
                .child(if narrow {
                    remaining
                } else {
                    metric_cell(remaining, if mid { 70. } else { 80. })
                })
                .child(reset),
        );
    }
    let group = if narrow { col() } else { row().items_start() };
    group
        .w_full()
        .py(15.)
        .gap(12.)
        .child(identity)
        .child(windows)
}

fn reset_label(minutes: Option<u64>) -> String {
    match minutes {
        Some(n) if n >= 1_440 => format!("{} 天 {} 小时后重置", n / 1_440, n / 60 % 24),
        Some(n) if n >= 60 => format!("{} 小时后重置", n.div_ceil(60)),
        Some(n) => format!("{n} 分钟后重置"),
        None => String::new(),
    }
}
