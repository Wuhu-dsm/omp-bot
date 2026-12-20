use crate::{State, skin::palette};
use rune::{Color, Cursor, Drag, El, Icon, Key, LoopSpec, Phase, Tx, el, icon, row};

use crate::dock::caption;

const FLAME: Icon = Icon {
    name: "thinking-effort-flame",
    view: 24.,
    body: r#"<path fill="currentColor" d="M12 0c2 7 7 8 7 14 0 1-.2 2-.7 3 2-.9 3.6-2.8 3.7-5 3.2 7-1.2 12-10 12S-1.2 19.8 2 13c.5 2 1.6 3.2 3 4C4 12 11 8 12 0z"/>"#,
};

fn paint(s: &State, levels: &[&str], current: &str, label: &str) -> Option<El> {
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
        .inert()
        .linear_gradient(
            if persistent { 0. } else { 1.9 },
            [(0., a), (0.6, b), (1., a)],
        );
    if !s.ui.reduced && seconds > 0. {
        filled = filled.child(
            el().key("effort-flow")
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .linear_gradient(
                    1.9,
                    [(0.2, b.alpha(0.)), (0.5, b.alpha(0.44)), (0.8, b.alpha(0.))],
                )
                .looping(LoopSpec::slide(seconds, [-1., 0.], [1., 0.]).fps(30.)),
        );
    }
    if persistent {
        let mut fire = row().w_full().h_full().justify_between().center_y().px(5.);
        for i in 0..9 {
            let size = 12. + (i % 3) as f32 * 3.;
            let mut spark = icon(&FLAME, size)
                .key(format!("effort-flame-{i}"))
                .color(Color::srgb(0xffc845).alpha(0.74));
            if !s.ui.reduced {
                spark = spark.looping(
                    LoopSpec::scale(
                        0.65 + 0.11 * f64::from(i % 3),
                        f64::from(i) * 0.06,
                        0.68,
                        1.15,
                    )
                    .fps(30.),
                );
            }
            fire = fire.child(spark);
        }
        filled = filled.child(fire);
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
            .child(
                row()
                    .inert()
                    .min_w(0.)
                    .max_w_frac(0.94)
                    .center_y()
                    .gap(4.)
                    .px(9.)
                    .h(20.)
                    .radius(10.)
                    .fill(Color::srgb(0x120d1a).alpha(0.85))
                    .child(caption(label, 12., 600., Color::WHITE).min_w(0.).truncate()),
            ),
    )
}

pub(crate) fn effort_meter(s: &State, levels: &[&str], current: &str) -> Option<El> {
    paint(s, levels, current, current)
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

pub(super) fn mounted_meter(s: &State, level: &serde_json::Value) -> Option<El> {
    let current = level["value"].as_str()?;
    let steps = level["steps"].as_array()?;
    let label = steps.iter().find(|step| step["id"] == current)?["label"].as_str()?;
    let levels: Vec<_> = steps
        .iter()
        .filter_map(|step| step["id"].as_str())
        .collect();
    paint(s, &levels, current, label)
}
