use super::*;

pub(in crate::shell) fn popover(s: &State, p: Palette, panel: Panel) -> El {
    static GAUGE: Icon = Icon {
        name: "status-gauge",
        view: 24.,
        body: r#"<path d="M5.6 20a10 10 0 1 1 12.8 0M12 15l4-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>"#,
    };
    let (id, title, mark, preferred_w) = match panel {
        Panel::Usage => (
            "usage-view",
            "模型用量",
            icon(&GAUGE, 17.).color(p.ink),
            758.,
        ),
        Panel::Context => ("context-view", "上下文", glyph("layers", 17., p.ink), 606.),
        Panel::Resources => (
            "memory-view",
            "客户端内存",
            glyph("memory", 17., p.ink),
            370.,
        ),
        _ => unreachable!(),
    };
    let narrow = s.ui.width <= 600.;
    let w = (s.ui.width * 0.96).min(preferred_w);
    let w = if narrow { w.min(480.) } else { w };
    let body_max = ((s.ui.height * 0.91).min(760.) - 98.).max(0.);
    let anchored = panel == Panel::Context && !s.welcome() && !narrow && s.ui.height >= 744.;
    let chrome = p.chrome.alpha(0.88);
    let frame = col()
        .key(id)
        .w(w)
        .padding(1.)
        .modal_tx(true, close)
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        });
    let frame = glass(frame, s.ui.frost(), w, 12., Glass::Popover).fill(if s.ui.show_scenery {
        p.popover.alpha(0.96)
    } else {
        p.popover
    });
    let inset = if narrow { 14. } else { 16. };
    let mut title_row = row()
        .h(47.)
        .px(inset)
        .gap(8.)
        .center_y()
        .fill(chrome)
        .child(mark)
        .child(label(title, 15., 550., p.ink));
    if panel != Panel::Resources && !s.ui.model.is_empty() {
        title_row = title_row.child(clipped(format!("· {}", s.ui.model), 15., 480., p.secondary));
    }
    let title_row = title_row.child(spacer()).child(
        action(
            s,
            row().key("status-close").size(30., 30.).center().radius(8.),
            "关闭 (Esc)",
        )
        .preserve_focus_on_press(true)
        .child(glyph("close", 15., p.ink))
        .on_press(close),
    );
    let body = match panel {
        Panel::Usage => usage(s, p, narrow),
        Panel::Context => context(s, p, narrow, (w - 34.).max(0.)),
        Panel::Resources => memory(s, p, narrow),
        _ => unreachable!(),
    };
    let footer = match panel {
        Panel::Context => {
            let threshold = s.ui.status.context.as_ref().and_then(|data| {
                data.threshold
                    .map(|at| format!("自动压缩阈值 {}", percent(at, data.limit)))
            });
            match (threshold, s.ui.status.session.is_some()) {
                (Some(at), true) => format!("{at} · 缓存读取已计入输入"),
                (Some(at), false) => at,
                (None, true) => "缓存读取已计入输入。".into(),
                (None, false) => "已记录的本会话用量，不含草稿。".into(),
            }
        }
        Panel::Usage => "仅显示本会话记录和宿主最近收到的额度，不会联网刷新。".into(),
        Panel::Resources => "最近一次桌面进程工作集采样。".into(),
        _ => unreachable!(),
    };
    let dialog = frame
        .clip_rounded(12.)
        .child(title_row)
        .child(rule(p))
        .child(
            col()
                .key("status-scroll")
                .w_full()
                .max_h(body_max)
                .shrink()
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .overscroll_behavior(OverscrollBehavior::Contain)
                .child(body),
        )
        .child(rule(p))
        .child(
            row()
                .min_h(47.)
                .px(inset)
                .py(8.)
                .gap(8.)
                .center_y()
                .fill(chrome)
                .child(
                    label(footer, 12., 400., p.muted)
                        .grow(1.)
                        .shrink()
                        .min_w(0.)
                        .wrap_anywhere(),
                )
                .child(
                    action(
                        s,
                        row()
                            .key("status-dismiss")
                            .h(31.)
                            .px(12.)
                            .center_y()
                            .radius(8.)
                            .fill(p.hover),
                        "关闭",
                    )
                    .hover(p.picked)
                    .child(label("关闭", 13., 500., p.ink))
                    .on_press(close),
                ),
        );
    if anchored {
        dialog
            .anchored_fit("contextTrigger", Side::Top, Align::End, 10.)
            .anchored_flip(false)
            .anchored_flip_align(false)
            .anchored_margin(4.)
    } else {
        col()
            .absolute(0., 0.)
            .w_full()
            .h_full()
            .center()
            .child(
                el().absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .inert()
                    .fill(if s.ui.dark {
                        Color::srgb(0x03050b).alpha(0.31)
                    } else {
                        Color::srgb(0x2b2216).alpha(0.11)
                    }),
            )
            .child(dialog)
    }
}

pub(super) fn rule(p: Palette) -> El {
    el().w_full().h(1.).fill(p.line).inert()
}

pub(super) fn blank(message: &'static str, p: Palette) -> El {
    label(message, 12.5, 400., p.secondary)
        .w_full()
        .py(10.)
        .wrap_anywhere()
}

pub(super) fn memory(s: &State, p: Palette, narrow: bool) -> El {
    let data = &s.ui.resources;
    let mut body = col()
        .w_full()
        .px(if narrow { 16. } else { 18. })
        .py(if narrow { 12. } else { 16. });
    let Some(total) = data.total() else {
        return body.child(blank("暂无桌面内存采样。", p));
    };
    body =
        body.child(
            row()
                .items_baseline()
                .gap(8.)
                .child(measure(size(total), 26., 600., p.ink))
                .child(
                    action(
                        s,
                        row()
                            .key("memory-sort")
                            .h(25.)
                            .px(5.)
                            .center_y()
                            .gap(4.)
                            .radius(5.),
                        "按内存占用排序",
                    )
                    .child(label("当前工作集", 13., 400., p.muted))
                    .children(s.ui.status.memory_ascending.map(|asc| {
                        glyph(if asc { "arrow-up" } else { "arrow-down" }, 12., p.muted)
                    }))
                    .on_press(|s: &mut State| {
                        let dir = &mut s.ui.status.memory_ascending;
                        *dir = Some(!dir.unwrap_or(false));
                    }),
                ),
        );
    let mut buckets = [
        ("桌面客户端", data.client, "memory-client"),
        ("会话宿主", data.host, "memory-host"),
        ("辅助进程", data.helpers, "memory-helpers"),
    ];
    if let Some(ascending) = s.ui.status.memory_ascending {
        buckets.sort_by_key(|(_, bytes, _)| {
            (
                bytes.is_none(),
                bytes.map(|b| if ascending { b } else { !b }),
            )
        });
    }
    for (name, bytes, key) in buckets {
        if name == "辅助进程" && bytes.is_none() {
            continue;
        }
        body = body.child(
            row()
                .key(key)
                .pt(12.)
                .center_y()
                .gap(6.)
                .justify_between()
                .child(label(name, 13., 400., p.secondary))
                .child(measure(or_empty(bytes, size), 13., 550., p.ink)),
        );
    }
    body
}
