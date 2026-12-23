use super::*;

pub(super) fn context(s: &State, p: Palette, narrow: bool, body_w: f32) -> El {
    let status = &s.ui.status;
    let mut body = col().w_full().px(16.).py(12.);
    if let Some(data) = &status.context {
        let headline = row()
            .items_baseline()
            .gap(9.)
            .child(measure(
                format!("已用 {}", percent(data.used, data.limit)),
                16.,
                600.,
                p.ink,
            ))
            .child(measure(
                format!("{} / {} Token", compact(data.used), compact(data.limit)),
                14.,
                400.,
                p.secondary,
            ));
        let free = if data.threshold.is_some() {
            row()
                .center_y()
                .gap(3.)
                .child(label("距自动压缩还可用", 12.5, 400., p.secondary))
                .child(measure(compact(data.free()), 12.5, 600., p.secondary))
        } else {
            row().child(label("未启用自动压缩", 12.5, 400., p.muted))
        };
        let areas: Vec<_> = data.areas().collect();
        let active = status.hovered.or(status.selected);
        let mut rail = row()
            .h(6.)
            .w_full()
            .clip_rounded(3.)
            .fill(p.hover)
            .mt(10.)
            .mb(if narrow { 10. } else { 12. });
        let mut offset = 0;
        for &(area, tokens) in areas
            .iter()
            .filter(|(area, _)| *area != Area::Reserve)
            .chain(areas.iter().filter(|(area, _)| *area == Area::Reserve))
        {
            let start = if area == Area::Reserve {
                offset.max(data.threshold.unwrap_or(data.limit))
            } else {
                offset
            };
            let used = tokens.min(data.limit.saturating_sub(start));
            offset = start + used;
            if used == 0 {
                continue;
            }
            let width = body_w * (used as f64 / data.limit as f64) as f32;
            let x = body_w * (start as f64 / data.limit as f64) as f32;
            let mut part = el()
                .absolute(x, 0.)
                .size(width, 6.)
                .fill(area.color(p, s.ui.dark))
                .help(format!("{} · {}", area.label(), exact(tokens)));
            if area == Area::Reserve {
                part = part.clip_rounded(0.);
                let mut stripe = -2.;
                while stripe < width + 2. {
                    part = part.child(
                        el().absolute(stripe, 2.)
                            .size(9., 1.4)
                            .rotate(-std::f32::consts::FRAC_PI_4)
                            .fill(p.ink.alpha(0.31))
                            .inert(),
                    );
                    stripe += 4.;
                }
            }
            if let Some(current) = active {
                part = if current == area {
                    part.border(1., p.secondary)
                } else {
                    part.opacity(0.22)
                };
            }
            rail = rail.child(part);
        }
        let gap = if s.ui.width <= 715. { 18. } else { 24. };
        let map_w = if narrow {
            (body_w * 0.51).min(208.)
        } else {
            (body_w - gap - 256.).clamp(0., 240.)
        };
        let layout = if narrow {
            col().gap(12.)
        } else {
            row().gap(gap).center_y()
        };
        body = body
            .child(
                row()
                    .w_full()
                    .center_y()
                    .justify_between()
                    .flex_wrap()
                    .gap(4.)
                    .child(headline)
                    .child(free),
            )
            .child(rail)
            .child(rule(p))
            .child(
                layout
                    .w_full()
                    .py(10.)
                    .child(grid(s, p, data, &areas, active, narrow, map_w))
                    .child(legend(s, p, &areas, data.limit, active, narrow)),
            )
            .child(rule(p));
    } else {
        body = body.child(blank("宿主尚未报告上下文窗口。", p));
    }
    if let Some(session) = &status.session {
        let rate = if session.incomplete {
            "—".into()
        } else {
            percent(session.cache_read, session.input)
        };
        let metric = |n| count(n, session.incomplete, exact);
        let values = [
            ("总金额", recorded_cost(session.cost, session.incomplete)),
            ("总 Token", metric(session.total)),
            ("输入 Token", metric(session.input)),
            ("输出 Token", metric(session.output)),
            ("缓存命中率", rate),
        ];
        let cache_note = format!(
            "输入含缓存读取 {}、写入 {}。",
            metric(session.cache_read),
            metric(session.cache_write)
        );
        let mut stats = row().w_full().mt(10.);
        body = body.child(
            row()
                .w_full()
                .pt(10.)
                .center_y()
                .justify_between()
                .gap(8.)
                .child(label("本会话", 14., 550., p.ink))
                .child(
                    label("已记录用量，不含草稿", 12., 400., p.muted)
                        .min_w(0.)
                        .shrink()
                        .truncate(),
                ),
        );
        for (i, (name, value)) in values.into_iter().enumerate() {
            if narrow && i == 3 {
                body = body.child(stats);
                stats = row().w_full().mt(10.);
            }
            let divided = i > 0 && !(narrow && i == 3);
            let column = figure_column(divided, p.line)
                .pl(if !divided {
                    0.
                } else if narrow {
                    10.
                } else {
                    14.
                })
                .pr(4.)
                .gap(3.)
                .child(label(name, 12., 400., p.secondary).truncate());
            let value = if i == 4 {
                measure(value, if narrow { 14. } else { 15. }, 600., p.ink)
                    .help(cache_note.as_str())
                    .truncate()
            } else {
                clipped(value, if narrow { 14. } else { 15. }, 600., p.ink)
            };
            stats = stats.child(column.child(value));
        }
        if narrow {
            stats = stats.child(el().grow(1.).min_w(0.));
        }
        body = body
            .child(stats)
            .child(label(cache_note, 12., 400., p.muted).mt(6.).wrap_anywhere());
        if session.incomplete {
            body = body.child(label("* 部分请求用量不完整。", 12., 400., p.muted));
        }
    } else {
        body = body.child(blank("本会话暂无已记录的用量。", p));
    }
    body
}

fn select_area(s: &mut State, area: Area) {
    s.ui.status.selected = (s.ui.status.selected != Some(area)).then_some(area);
}

fn hover_area(s: &mut State, area: Area, inside: bool) {
    if inside {
        s.ui.status.hovered = Some(area);
    } else if s.ui.status.hovered == Some(area) {
        s.ui.status.hovered = None;
    }
}

fn swatch(area: Area, size: f32, p: Palette, dark: bool, dim: bool) -> El {
    static HATCH: Icon = Icon {
        name: "context-reserve-hatch",
        view: 12.,
        body: r#"<path d="M-2 4 4-2M-2 9 9-2M-2 14 14-2M3 14 14 3M8 14 14 8" fill="none" stroke="currentColor" stroke-width="1.5"/>"#,
    };
    let alpha = if dim { 0.22 } else { 1. };
    let color = area.color(p, dark);
    let chip = el()
        .size(size, size)
        .radius(2.5)
        .fill(color.alpha(color.a * alpha));
    if area == Area::Reserve {
        chip.clip_rounded(2.5)
            .child(icon(&HATCH, size).color(p.ink.alpha(0.31 * alpha)).inert())
    } else {
        chip
    }
}

fn grid(
    s: &State,
    p: Palette,
    data: &Context,
    areas: &[(Area, u64)],
    active: Option<Area>,
    narrow: bool,
    width: f32,
) -> El {
    const SIDE: usize = 16;
    let gap = if narrow { 2. } else { 3. };
    let cell = ((width - 3. - (SIDE - 1) as f32 * gap) / SIDE as f32).max(0.);
    let mut grid = col()
        .w(width)
        .padding(1.5)
        .gap(gap)
        .on_hover_change(|s: &mut State, over, _| {
            if !over {
                s.ui.status.hovered = None;
            }
        });
    let step = data.limit as f64 / (SIDE * SIDE) as f64;
    let mut occupied = 0.;
    let mut used = areas
        .iter()
        .copied()
        .filter(|(kind, n)| *n > 0 && matches!(kind, Area::Category(_) | Area::Unclassified));
    let mut category = used.next().map(|(kind, n)| {
        occupied += n as f64;
        kind
    });
    for y in 0..SIDE {
        let mut line = row().gap(gap);
        for x in 0..SIDE {
            let point = (y as f64 * SIDE as f64 + x as f64 + 0.5) * step;
            while category.is_some() && point >= occupied {
                category = used.next().map(|(kind, n)| {
                    occupied += n as f64;
                    kind
                });
            }
            let area = category.unwrap_or_else(|| {
                if data.threshold.is_some_and(|n| point >= n as f64) {
                    Area::Reserve
                } else {
                    Area::Free
                }
            });
            let tile = swatch(
                area,
                cell,
                p,
                s.ui.dark,
                active.is_some_and(|item| item != area),
            )
            .key(format!("context-cell-{}", y * SIDE + x))
            .cursor(Cursor::Pointer)
            .on_hover_change(move |s: &mut State, over, _| {
                if over {
                    hover_area(s, area, true);
                }
            })
            .on_press(move |s: &mut State| select_area(s, area));
            let tile = if active == Some(area) {
                tile.border(1., p.secondary)
            } else {
                tile
            };
            line = line.child(tile);
        }
        grid = grid.child(line);
    }
    let (title, caption) = active
        .and_then(|a| areas.iter().find(|(area, _)| *area == a))
        .map_or_else(
            || {
                (
                    format!("已用上下文 · {}", exact(data.used)),
                    format!("每格约 {} Token", exact(step.round() as u64)),
                )
            },
            |(a, n)| {
                (
                    format!("{} · {}", a.label(), exact(*n)),
                    format!("占窗口 {}", percent(*n, data.limit)),
                )
            },
        );
    let summary = col()
        .min_h(41.)
        .items_center()
        .gap(2.)
        .child(clipped(title, 12.5, 550., p.ink))
        .child(clipped(caption, 12., 400., p.muted));
    if narrow {
        row()
            .w_full()
            .gap(12.)
            .center_y()
            .child(grid)
            .child(summary.grow(1.).min_w(0.))
    } else {
        col().w(width).gap(10.).child(grid).child(summary)
    }
}

fn legend(
    s: &State,
    p: Palette,
    areas: &[(Area, u64)],
    limit: u64,
    active: Option<Area>,
    narrow: bool,
) -> El {
    let list = if narrow {
        col().w_full()
    } else {
        col().grow(1.).shrink().min_w(0.)
    };
    let mut list = list.child(
        row()
            .w_full()
            .center_y()
            .h(24.)
            .px(4.)
            .gap(6.)
            .child(
                label("分类（估算）", 12., 400., p.muted)
                    .grow(1.)
                    .min_w(0.)
                    .truncate(),
            )
            .child(metric_cell(label("Token", 12., 400., p.muted), 48.))
            .child(metric_cell(label("占窗口", 12., 400., p.muted), 46.)),
    );
    let size = if narrow { 12.5 } else { 13. };
    for (i, &(area, n)) in areas.iter().enumerate() {
        if area == Area::Reserve {
            list = list.child(rule(p).mt(6.).mb(4.));
        }
        let selected = s.ui.status.selected == Some(area);
        let highlighted = Some(area) == active || selected;
        let mark = swatch(area, 9., p, s.ui.dark, false);
        let mark = if selected {
            mark.outline(1., 2., p.secondary)
        } else {
            mark
        };
        let button = action(
            s,
            row()
                .key(format!("context-area-{i}"))
                .w_full()
                .h(if narrow { 27. } else { 25.5 })
                .center_y()
                .gap(6.)
                .px(4.)
                .radius(5.)
                .fill(if highlighted {
                    p.hover
                } else {
                    Color::TRANSPARENT
                }),
            format!("{} · {} Token", area.label(), exact(n)),
        )
        .child(mark)
        .child(
            label(
                area.label(),
                size,
                400.,
                if highlighted { p.ink } else { p.secondary },
            )
            .grow(1.)
            .min_w(0.)
            .truncate(),
        )
        .child(metric_cell(
            measure(compact(n), size, 400., p.ink)
                .min_w(0.)
                .shrink()
                .truncate(),
            48.,
        ))
        .child(metric_cell(
            measure(percent(n, limit), size, 400., p.muted)
                .min_w(0.)
                .shrink()
                .truncate(),
            46.,
        ))
        .on_hover_change(move |s: &mut State, over, _| hover_area(s, area, over))
        .on_focus_change(move |s: &mut State, focused, _| hover_area(s, area, focused))
        .on_press(move |s: &mut State| select_area(s, area));
        list = list.child(button);
    }
    list
}
