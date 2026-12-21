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

fn grid_line(x: f32, y: f32, w: f32, h: f32, color: Color) -> El {
    el().absolute(x, y)
        .size(w, h)
        .border(0.5, color)
        .border_dash(2., 2.)
        .inert()
}

fn domain(min: f64, max: f64) -> (f64, f64) {
    let pad = (max - min) * 0.13;
    (min - pad, max + pad)
}

fn group_color(group: &str, index: usize) -> Color {
    let color = match group {
        "Claude" | "Anthropic" | "anthropic" => 0x9969b5,
        "GPT" | "OpenAI" | "openai" | "openai-codex" => 0x427ec0,
        "Gemini" | "gemini" | "google" => 0xcf9024,
        "Grok" | "grok" | "xai" => 0x397a65,
        "DeepSeek" | "deepseek" => 0x6977d3,
        "MiniMax" | "minimax" => 0xe17769,
        "Kimi" | "kimi" | "moonshot" => 0xbf536f,
        _ => [
            0x9969b5, 0x427ec0, 0xcf9024, 0x397a65, 0x6977d3, 0xe17769, 0xbf536f,
        ][index % 7],
    };
    Color::srgb(color)
}

fn tick_label(value: f64) -> String {
    if value != 0. && (value.abs() < 0.01 || value.abs() >= 1_000_000.) {
        return format!("{value:.1e}");
    }
    let mut text = format!("{value:.2}");
    text.truncate(text.trim_end_matches('0').trim_end_matches('.').len());
    text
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
    wide: bool,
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
    let dim = Color::srgb(if s.ui.dark { 0xa09aab } else { 0x746e69 });
    let hair = p.ink.alpha(0.10);
    let x_label = chart["xLabel"].as_str().unwrap_or_default();
    let y_label = chart["yLabel"].as_str().unwrap_or_default();
    let x_log = chart["xLog"] == true;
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
    let (plot_min_x, plot_max_x) = domain(min_x, max_x);
    let (plot_min_y, plot_max_y) = domain(min_y, max_y);
    let (pad_x, pad_y, header, top, bottom): (f32, f32, f32, f32, f32) = if wide {
        (18., 15., 27., 19., 36.)
    } else {
        (14., 9., 21., 9., 26.)
    };
    let legend_h = if width > 376. && height >= 145. {
        15.
    } else {
        0.
    };
    let chart_h = (height - 2. * pad_y - header - legend_h).max(18.);
    let left = 24.;
    let right = 7.;
    let top = top.min(chart_h * 0.15);
    let bottom = bottom.min(chart_h * 0.36);
    let area_w = (width - 2. * pad_x - left - right).max(1.);
    let area_h = chart_h - top - bottom;
    let floor = top + area_h;
    let center_x = |x| left + normalized(x, plot_min_x, plot_max_x) * area_w;
    let center_y = |y| top + (1. - normalized(y, plot_min_y, plot_max_y)) * area_h;
    let locate = |point: &Point<'_>| (center_x(point.x), center_y(point.y));
    let mut plot = el()
        .w_full()
        .h(chart_h)
        .child(el().absolute(left, top).size(1., area_h).fill(hair).inert())
        .child(
            el().absolute(left, floor)
                .size(area_w, 1.)
                .fill(hair)
                .inert(),
        );
    if !y_label.is_empty() {
        plot = plot.child(
            caption(y_label, 11., 400., dim)
                .absolute(0., (top - 2.).max(0.))
                .max_w(76.)
                .truncate()
                .inert(),
        );
    }
    if !x_label.is_empty() {
        plot = plot.child(
            row()
                .absolute(left, floor + 3.)
                .w(area_w + right)
                .justify_end()
                .inert()
                .child(caption(x_label, 11., 400., dim).max_w(82.).truncate()),
        );
    }
    let ticks = if wide { 4 } else { 3 };
    for i in 0..ticks {
        let t = f64::from(i) / f64::from(ticks - 1);
        if i == 0 || min_y != max_y && area_h >= 58. {
            let y_value = min_y + t * (max_y - min_y);
            let y = center_y(y_value);
            plot = plot.child(grid_line(left, y, area_w, 1., hair)).child(
                row()
                    .absolute(0., y - 10.)
                    .w(left - 6.)
                    .justify_end()
                    .inert()
                    .child(caption(tick_label(y_value), 11., 400., dim)),
            );
        }
        if i == 0 || min_x != max_x {
            let x_value = min_x + t * (max_x - min_x);
            let x = center_x(x_value);
            let tick = tick_label(if x_log { 10f64.powf(x_value) } else { x_value });
            plot = plot.child(grid_line(x, top, 1., area_h, hair)).child(
                row()
                    .absolute(x - 20., floor + 3.)
                    .w(40.)
                    .center()
                    .inert()
                    .child(caption(tick, 11., 400., dim)),
            );
        }
    }
    let mut landmarks = Vec::new();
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
                plot = plot.child(inner_line(x, y, x2, y2, dim.alpha(0.90), 1.3));
            }
            if wide && matches_search(point.id) && selected != Some(point.id) {
                landmarks.push(point);
            }
            best = Some(point);
        }
    }
    let mut groups = Vec::new();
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
            group_color(group, index)
        } else {
            p.violet
        };
        let (x, y) = locate(point);
        let enabled = matches_search(point.id);
        let active = enabled && (selected == Some(point.id) || current_point == Some(point.id));
        let size = point.data["size"]
            .as_f64()
            .filter(|size| *size > 0. && maximum > 0.)
            .map_or(13., |size| 6. + 8. * (size / maximum).sqrt() as f32);
        let title = point.data["title"]
            .as_str()
            .or_else(|| point.data["label"].as_str())
            .unwrap_or(point.id);
        let mut dot = row()
            .key(format!("frontier-point-{i}"))
            .absolute(x - 9.5, y - 9.5)
            .size(19., 19.)
            .center()
            .radius(9.5)
            .label(title)
            .help(title)
            .a11y_selected(active);
        let mut marker = el()
            .size(size, size)
            .radius(size * 0.5)
            .fill(color.alpha(if active {
                1.
            } else if enabled {
                0.55
            } else {
                0.12
            }));
        if enabled {
            marker = marker.group_fill(color);
            dot = dot
                .hover_group_pointer()
                .border(1.5, Color::TRANSPARENT)
                .hover_border(color);
        }
        if active {
            dot = dot.border(1.5, color);
            let name = point.data["label"].as_str().unwrap_or(point.id);
            let w = (area_w * 0.46).min(130.);
            let rightward = x + 14. + w <= left + area_w;
            let label_x = if rightward {
                x + 14.
            } else {
                (x - w - 14.).max(left)
            };
            let label_y = if !rightward && y < top + area_h * 0.25 {
                y + 9.
            } else {
                y - 10.
            };
            tag = Some(
                row()
                    .absolute(label_x, label_y.max(1.))
                    .w(w)
                    .h(20.)
                    .inert()
                    .center_y()
                    .child(
                        row()
                            .max_w(w)
                            .px(4.)
                            .radius(5.)
                            .fill(p.popover)
                            .child(caption(name, 12., 500., p.ink).truncate()),
                    ),
            );
        }
        dot = dot.child(marker.inert());
        if enabled {
            let node = node.to_owned();
            dot = bound_press(
                actionable(s, dot.hover_fill(color.alpha(0.14)), true),
                point.id,
                move |s: &mut State, tx: &mut Tx, id| highlight(s, tx, &node, id),
            );
        }
        plot = plot.child(dot);
    }
    let last = landmarks.len().saturating_sub(1);
    for (i, point) in landmarks.into_iter().enumerate() {
        if i != 0 && i != last / 2 && i != last {
            continue;
        }
        if let Some(name) = point.data["label"].as_str() {
            let (x, y) = locate(point);
            plot = plot.child(
                caption(name, 11.5, 400., dim)
                    .absolute(
                        (x - if i == 0 { 16. } else { 74. }).max(0.),
                        (y - 30.).max(0.),
                    )
                    .max_w(116.)
                    .truncate()
                    .inert(),
            );
        }
    }
    if let Some(tag) = tag {
        plot = plot.child(tag);
    }
    let mut pane = col()
        .size(width, height)
        .min_h(0.)
        .px(pad_x)
        .py(pad_y)
        .child(row().w_full().h(header).center_y().child(caption(
            "Frontier",
            if wide { 19. } else { 15. },
            700.,
            p.ink,
        )))
        .child(plot);
    if legend_h > 0. && !groups.is_empty() {
        let mut legend = row()
            .w_full()
            .h(legend_h)
            .min_w(0.)
            .gap(10.)
            .justify_between()
            .scroll_x()
            .scroll_x_wheel(true);
        for (index, name) in groups.into_iter().enumerate() {
            legend = legend.child(
                row()
                    .gap(4.)
                    .center_y()
                    .child(el().size(6., 6.).radius(3.).fill(group_color(name, index)))
                    .child(caption(name, 11., 400., dim)),
            );
        }
        pane = pane.child(legend);
    }
    pane
}
