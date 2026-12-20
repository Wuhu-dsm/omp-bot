use crate::{State, skin::palette};
use rune::{Color, El, Tx, col, el, row};
use serde_json::Value;

use super::models::{highlight, props, provider};
use crate::dock::{actionable, bound_press, caption};

struct Point<'a> {
    id: &'a str,
    x: f64,
    y: f64,
    data: &'a Value,
}

fn points(s: &State) -> impl Iterator<Item = Point<'_>> {
    let chart = s.ui.model_chart.as_ref();
    chart
        .into_iter()
        .filter(|chart| chart["kind"] == "scatter")
        .flat_map(|chart| {
            chart["points"]
                .as_array()
                .into_iter()
                .flatten()
                .map(move |point| (chart, point))
        })
        .filter_map(move |(chart, data)| {
            let id = data["id"].as_str()?;
            if !s.ui.models.iter().any(|model| model == id)
                || !(s.controls.provider.is_empty() || provider(id) == s.controls.provider)
            {
                return None;
            }
            let x = data["x"].as_f64()?;
            let x = if chart["xLog"] == true { x.log10() } else { x };
            let y = data["y"].as_f64()?;
            (x.is_finite() && y.is_finite()).then_some(Point { id, x, y, data })
        })
}

pub(super) fn available(s: &State) -> bool {
    s.ui.model_picker.is_some() && points(s).next().is_some()
}

fn inner_line(x: f32, y: f32, x2: f32, y2: f32, color: Color, thickness: f32) -> El {
    let width = (x2 - x).hypot(y2 - y);
    el().absolute((x + x2 - width) * 0.5, (y + y2 - thickness) * 0.5)
        .size(width, thickness)
        .rotate((y2 - y).atan2(x2 - x))
        .fill(color)
        .inert()
}

fn normalized(value: f64, min: f64, max: f64) -> f32 {
    if max == min {
        0.5
    } else {
        ((value - min) / (max - min)) as f32
    }
}

pub(super) fn view(
    s: &State,
    width: f32,
    height: f32,
    selected: Option<&str>,
    matches_search: impl Fn(&str) -> bool,
) -> El {
    let Some(chart) = &s.ui.model_chart else {
        return el();
    };
    let mut points: Vec<_> = points(s).collect();
    if points.is_empty() {
        return el();
    }
    let p = palette(s.ui.dark);
    let x_label = chart["xLabel"].as_str().unwrap_or_default();
    let y_label = chart["yLabel"].as_str().unwrap_or_default();
    let (min_x, max_x, min_y, max_y) = points.iter().fold(
        (
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
        ),
        |(lo_x, hi_x, lo_y, hi_y), point| {
            (
                lo_x.min(point.x),
                hi_x.max(point.x),
                lo_y.min(point.y),
                hi_y.max(point.y),
            )
        },
    );
    let area_w = (width - 53.).max(90.);
    let area_h = (height - 91.).max(60.);
    let locate = |point: &Point<'_>| {
        (
            30. + normalized(point.x, min_x, max_x) * area_w,
            12. + (1. - normalized(point.y, min_y, max_y)) * area_h,
        )
    };
    let mut plot = el().w_full().h(area_h + 39.);
    for i in 0..=2 {
        let t = f64::from(i) / 2.;
        let x = 30. + t as f32 * area_w;
        let y = 12. + t as f32 * area_h;
        plot = plot
            .child(inner_line(30., y, 30. + area_w, y, p.line, 1.))
            .child(inner_line(x, 12., x, 12. + area_h, p.line, 1.));
        if i == 0 || (min_y != max_y && i == 2) {
            let caption_y = if min_y == max_y {
                12. + area_h * 0.5
            } else {
                y
            };
            plot = plot.child(el().absolute(1., caption_y - 7.).child(caption(
                format!("{:.1}", max_y - t * (max_y - min_y)),
                10.,
                400.,
                p.muted,
            )));
        }
        if i == 0 || (min_x != max_x && i == 2) {
            let value = min_x + t * (max_x - min_x);
            let value = if chart["xLog"] == true {
                10f64.powf(value)
            } else {
                value
            };
            let caption_x = if min_x == max_x {
                30. + area_w * 0.5
            } else {
                x
            };
            let price = if value < 1. {
                format!("{value:.2}")
            } else {
                format!("{value:.1}")
            };
            plot = plot.child(
                el().absolute(caption_x - 10., area_h + 12.)
                    .child(caption(price, 10., 400., p.muted)),
            );
        }
    }
    if chart["frontier"] == "up-left" {
        points.sort_by(|a, b| a.x.total_cmp(&b.x).then_with(|| b.y.total_cmp(&a.y)));
        let mut best: Option<&Point<'_>> = None;
        for point in &points {
            if let Some(old) = best {
                if point.y <= old.y {
                    continue;
                }
                let (x, y) = locate(old);
                let (x2, y2) = locate(point);
                plot = plot.child(inner_line(x, y, x2, y2, p.violet.alpha(0.55), 1.5));
            }
            best = Some(point);
        }
    }
    let mut groups = Vec::new();
    let colors = [
        p.violet,
        p.cyan,
        p.pink,
        Color::srgb(0xb29047),
        Color::srgb(0x719f76),
    ];
    let maximum = points
        .iter()
        .filter_map(|point| point.data["size"].as_f64())
        .fold(0., f64::max);
    let node = s.ui.model_picker.as_deref().unwrap_or_default();
    let current_point = selected
        .filter(|selected| props(s)["selected"] == *selected)
        .and_then(|_| chart["selected"].as_str());
    let mut tag = None;
    // A point's id is its preferred route. No other route is selectable unless OMP maps it.
    for (i, point) in points.iter().enumerate() {
        let color = if let Some(group) = point.data["group"].as_str() {
            let index = groups
                .iter()
                .position(|name| *name == group)
                .unwrap_or_else(|| {
                    groups.push(group);
                    groups.len() - 1
                });
            colors[index % colors.len()]
        } else {
            p.violet
        };
        let (x, y) = locate(point);
        let enabled = matches_search(point.id);
        let active = enabled && (selected == Some(point.id) || current_point == Some(point.id));
        let size = point.data["size"]
            .as_f64()
            .filter(|size| *size > 0. && maximum > 0.)
            .map_or(7., |size| 6. + 8. * (size / maximum).sqrt() as f32);
        let title = point.data["title"]
            .as_str()
            .or_else(|| point.data["label"].as_str())
            .unwrap_or(point.id);
        let mut dot = row()
            .key(format!("frontier-point-{i}"))
            .absolute(x - 9., y - 9.)
            .size(18., 18.)
            .center()
            .radius(9.)
            .label(title)
            .help(title)
            .a11y_selected(active)
            .child(
                el().size(size, size)
                    .radius(size * 0.5)
                    .fill(color.alpha(if active {
                        1.
                    } else if enabled {
                        0.68
                    } else {
                        0.18
                    })),
            );
        if active {
            dot = dot.border(1.5, color);
            let name = point.data["label"].as_str().unwrap_or(point.id);
            let w = (area_w * 0.46).min(130.);
            let left = if x + 12. + w <= 30. + area_w {
                x + 12.
            } else {
                (x - 12. - w).max(26.)
            };
            tag = Some(
                row()
                    .absolute(left, (y - 10.).max(1.))
                    .max_w(w)
                    .h(20.)
                    .px(4.)
                    .radius(5.)
                    .center_y()
                    .fill(p.popover)
                    .inert()
                    .child(caption(name, 11.5, 500., p.ink).truncate()),
            );
        }
        if enabled {
            let node = node.to_owned();
            dot = bound_press(
                actionable(s, dot.hover_fill(color.alpha(0.24)), true),
                point.id,
                move |s: &mut State, tx: &mut Tx, id| highlight(s, tx, &node, id),
            );
        }
        plot = plot.child(dot);
    }
    if let Some(tag) = tag {
        plot = plot.child(tag);
    }
    let mut legend = row()
        .w_full()
        .min_w(0.)
        .gap(8.)
        .scroll_x()
        .scroll_x_wheel(true);
    for (index, name) in groups.into_iter().enumerate() {
        legend = legend.child(
            row()
                .gap(4.)
                .center_y()
                .child(
                    el().size(6., 6.)
                        .radius(3.)
                        .fill(colors[index % colors.len()]),
                )
                .child(caption(name, 11., 400., p.muted)),
        );
    }
    col()
        .w(width)
        .gap(3.)
        .px(8.)
        .py(7.)
        .child(
            row()
                .w_full()
                .justify_between()
                .center_y()
                .child(caption("Frontier", 15., 600., p.ink))
                .child(caption(
                    format!("{y_label} · {x_label}"),
                    11.,
                    400.,
                    p.muted,
                )),
        )
        .child(plot)
        .child(legend)
}
