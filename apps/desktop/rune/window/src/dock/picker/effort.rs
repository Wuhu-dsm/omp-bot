use crate::{State, skin::palette};
use rune::{Color, Cursor, Drag, El, Icon, Key, LoopSpec, Phase, Tx, el, icon, row};

use crate::dock::caption;

const FLAME: Icon = Icon {
    name: "thinking-effort-flame",
    view: 24.,
    body: r#"<path fill="currentColor" d="M12 0c2 7 7 8 7 14 0 1-.2 2-.7 3 2-.9 3.6-2.8 3.7-5 3.2 7-1.2 12-10 12S-1.2 19.8 2 13c.5 2 1.6 3.2 3 4C4 12 11 8 12 0z"/>"#,
};

fn paint(
    s: &State,
    levels: &[&str],
    current: &str,
    label: &str,
    detail: Option<&str>,
) -> Option<El> {
    let index = levels.iter().position(|level| *level == current)?;
    let persistent = current == "persistent";
    let fill = if persistent {
        1.
    } else {
        (index + 1) as f32 / levels.len() as f32
    };
    let (shade, light, seconds) = match current {
        "low" => (0x55adad, 0x89c9ba, 0.),
        "medium" => (0x3579bf, 0x51caca, 6.),
        "high" => (0x6053d4, 0x419df4, 4.),
        "xhigh" => (0x5558db, 0xaa51dc, 2.8),
        "max" => (0x982aaa, 0xff6341, 1.9),
        "persistent" => (0xb53609, 0xff8705, 1.2),
        _ => (0x7c92a7, 0x9fb8c6, 0.),
    };
    let p = palette(s.ui.dark);
    let a = Color::srgb(shade);
    let b = Color::srgb(light);
    let mut filled = row()
        .key("effort-fill")
        .absolute(0., 0.)
        .w_frac(fill)
        .h_full()
        .radius(15.)
        .clip_rounded(15.)
        .inert();
    filled = if persistent {
        filled.linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [
                (0., b),
                (0.35, a),
                (0.75, Color::srgb(0xe55d09)),
                (1., Color::srgb(0xffb21f)),
            ],
        )
    } else {
        filled.linear_gradient(1.9, [(0., a), (0.6, b), (1., a)])
    };
    if !s.ui.reduced && seconds > 0. {
        let opacity = if current == "medium" || persistent {
            0.46
        } else {
            1.
        };
        for (i, (y, height, alpha, rate)) in [
            (7., 4., 0.28, 1.),
            (13., 8., 0.32, 1.26),
            (20., 2., 0.48, 0.85),
        ]
        .into_iter()
        .enumerate()
        {
            let gleam = Color::WHITE.alpha(alpha * opacity);
            filled = filled.child(
                el().key(format!("effort-flow-{i}"))
                    .absolute(0., y)
                    .w_full()
                    .h(height)
                    .radius(height * 0.5)
                    .linear_gradient(
                        0.,
                        [
                            (0.15, gleam.alpha(0.)),
                            (0.52, gleam),
                            (0.88, gleam.alpha(0.)),
                        ],
                    )
                    .looping(LoopSpec::slide(seconds * rate, [-0.8, 0.6], [0.8, -0.6]).fps(30.)),
            );
        }
        if persistent {
            let mut fire = row()
                .absolute(0., 8.)
                .w_full()
                .h(24.)
                .justify_between()
                .px(4.);
            for i in 0..9 {
                let size = 13. + (i * 5 % 7) as f32;
                fire = fire.child(
                    icon(&FLAME, size)
                        .key(format!("effort-flame-{i}"))
                        .mt(if i % 2 == 0 { 4. } else { 0. })
                        .color(
                            Color::srgb(if i % 2 == 0 { 0xff9b18 } else { 0xffd24c }).alpha(0.82),
                        )
                        .looping(
                            LoopSpec::scale(
                                0.63 + 0.11 * f64::from(i % 3),
                                f64::from(i) * 0.13,
                                0.62,
                                1.23,
                            )
                            .fps(30.),
                        ),
                );
            }
            let mut embers = row()
                .absolute(0., 20.)
                .w_full()
                .h(4.)
                .justify_between()
                .px(9.);
            for i in 0..7 {
                let spark = if i % 2 == 0 { 3. } else { 2. };
                embers = embers.child(
                    el().key(format!("effort-ember-{i}"))
                        .size(spark, spark)
                        .radius(2.)
                        .fill(Color::srgb(0xffe860))
                        .looping(
                            LoopSpec::slide(0.8 + 0.17 * f64::from(i % 4), [0., 1.], [2., -6.])
                                .fps(30.),
                        ),
                );
            }
            filled = filled.child(fire).child(embers);
        }
    }
    let mut ticks = row().absolute(0., 24.).w_full().h(2.).inert();
    for _ in levels {
        ticks = ticks.child(
            row()
                .grow(1.)
                .min_w(0.)
                .center()
                .child(el().size(2., 2.).radius(1.).fill(p.ink.alpha(0.50))),
        );
    }
    let mut badge = row()
        .inert()
        .min_w(0.)
        .max_w_frac(0.94)
        .center_y()
        .gap(5.)
        .px(9.)
        .h(20.)
        .radius(10.)
        .fill(Color::srgb(0x120d1a).alpha(0.85));
    if matches!(current, "max" | "persistent") {
        badge = badge.child(icon(&FLAME, 11.).color(b));
    }
    badge = badge.child(caption(label, 12., 600., Color::WHITE).min_w(0.).truncate());
    if let Some(detail) = detail {
        badge = badge.child(
            caption(format!("· {detail}"), 11.5, 400., Color::WHITE.alpha(0.78))
                .min_w(0.)
                .shrink()
                .truncate(),
        );
    }
    Some(
        row()
            .w_full()
            .min_w(0.)
            .h(29.)
            .radius(15.)
            .center()
            .fill(p.ink.alpha(0.07))
            .child(filled)
            .child(ticks)
            .child(badge),
    )
}

pub(crate) fn effort_meter(s: &State, levels: &[&str], current: &str) -> Option<El> {
    paint(s, levels, current, current, None)
}

pub(crate) fn effort_slider(
    s: &State,
    levels: &[&str],
    current: &str,
    commit: impl Fn(&mut State, &mut Tx, &str) + 'static,
) -> Option<El> {
    let meter = effort_meter(s, levels, current)?;
    if levels.len() < 2 {
        return Some(meter);
    }
    let active = levels.iter().position(|level| *level == current)?;
    let levels: std::rc::Rc<[String]> = levels.iter().map(|level| (*level).to_owned()).collect();
    let commit = std::rc::Rc::new(commit);
    let pointer_commit = commit.clone();
    let pointer_levels = levels.clone();
    // The owning picker validates the mounted node, target and ladder again at commit.
    Some(
        meter
            .role("slider")
            .label("思考档位")
            .help(current.to_owned())
            .range_value(active as f64, 0., (levels.len() - 1) as f64)
            .range_step(1.)
            .cursor(Cursor::ResizeEw)
            .focusable(true)
            .focus_ring(2., -2., palette(s.ui.dark).violet)
            .on_drag(move |s: &mut State, drag: &mut Drag, tx| {
                if drag.phase == Phase::Down {
                    drag.data = active as f32;
                }
                if drag.phase == Phase::Up && !drag.cancelled && !drag.escaped && drag.w > 0. {
                    let next = ((drag.x / drag.w * pointer_levels.len() as f32) as usize)
                        .min(pointer_levels.len() - 1);
                    if next != drag.data as usize {
                        pointer_commit(s, tx, &pointer_levels[next]);
                    }
                }
            })
            .on_key_preview(move |s: &mut State, event, tx| {
                let next = match event.key {
                    Key::Left => active.saturating_sub(1),
                    Key::Right => (active + 1).min(levels.len() - 1),
                    Key::Home => 0,
                    Key::End => levels.len() - 1,
                    _ => return false,
                };
                if next != active {
                    commit(s, tx, &levels[next]);
                }
                true
            }),
    )
}

pub(super) fn mounted_meter(
    s: &State,
    level: &serde_json::Value,
    selector: &str,
    current: &str,
    enabled: bool,
    change: impl Fn(&mut State, &Phase, &str) + 'static,
) -> Option<El> {
    let steps = level["steps"].as_array()?;
    let label = match current {
        "auto" => "自动",
        "off" => "关闭",
        "minimal" => "最低",
        "low" => "低",
        "medium" => "中",
        "high" => "高",
        "xhigh" => "极高",
        "max" => "最大",
        "persistent" => "持续",
        _ => steps.iter().find(|step| step["id"] == current)?["label"].as_str()?,
    };
    let levels: Vec<_> = steps
        .iter()
        .filter_map(|step| step["id"].as_str())
        .collect();
    let meter = paint(s, &levels, current, label, Some(selector))?.key("model-effort");
    if !enabled || levels.len() < 2 {
        let reason = if !level["disabled"].is_null() || levels.len() < 2 {
            "此模型不支持调整思考档位"
        } else {
            "当前无法调整思考档位"
        };
        return Some(meter.help(reason));
    }
    let active = levels.iter().position(|step| *step == current)?;
    let levels: Vec<_> = levels.into_iter().map(str::to_owned).collect();
    Some(
        meter
            .role("slider")
            .label(format!("思考档位：{label}"))
            .help("点击或拖动调整，按 ← / → 切换档位，确认后应用")
            .range_value(active as f64, 0., (levels.len() - 1) as f64)
            .range_step(1.)
            .cursor(Cursor::ResizeEw)
            .focusable(true)
            .focus_ring(2., -2., palette(s.ui.dark).violet)
            .on_drag(move |s: &mut State, drag: &mut Drag, tx| {
                if drag.w <= 0. {
                    return;
                }
                if drag.phase == Phase::Down {
                    drag.data = active as f32;
                    tx.focus("model-effort", true);
                }
                let next = if drag.phase == Phase::Up && (drag.cancelled || drag.escaped) {
                    drag.data as usize
                } else {
                    (drag.x / drag.w * levels.len() as f32) as usize
                };
                let step = &levels[next.min(levels.len() - 1)];
                change(s, &drag.phase, step);
            }),
    )
}
