use super::*;

pub(super) fn cap(p: Palette, title: &str) -> El {
    row()
        .px(5.)
        .min_w(19.)
        .h(19.)
        .radius(5.)
        .center()
        .fill(p.pink.alpha(0.14))
        .child(label(title, 11.5, 450., p.secondary))
}

pub(super) fn dialog(s: &State, p: Palette, key: &str, [x, y, w, h]: [f32; 4], radius: f32) -> El {
    col()
        .key(key)
        .absolute(x, y)
        .size(w, h)
        .radius(radius)
        .border(1., p.cyan.alpha(0.19))
        .fill(p.popover.alpha(0.96))
        .backdrop_blur(20.)
        .shadow(10., 30., Color::BLACK.alpha(0.26))
        .modal_tx(true, close)
        .transition(if s.ui.reduced {
            Transition::none()
        } else {
            Transition::opacity()
        })
}

pub(super) fn dismiss(s: &State, key: &str) -> El {
    icon_button(s, "close", 16., "关闭")
        .key(key)
        .radius(16.)
        .size(32., 32.)
        .on_press(close)
}

pub(super) fn preferences(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let small = ui.width < 720.;
    let (w, h) = if small {
        (ui.width - 20., (ui.height - 20.).min(780.))
    } else {
        (
            (ui.width - if ui.width < 960. { 36. } else { 64. }).min(1080.),
            if ui.height <= 740. {
                ui.height - 36.
            } else {
                (ui.height - 64.).min(684.)
            },
        )
    };
    let page = ui.settings_page;
    let mut card = dialog(
        s,
        p,
        "settings-panel",
        [(ui.width - w) * 0.5, (ui.height - h) * 0.5, w, h],
        if small { 18. } else { 24. },
    )
    .fill(p.popover)
    .clip_rounded(if small { 18. } else { 24. })
    .padding(1.)
    .on_key_preview(|s: &mut State, key, tx| {
        #[cfg(feature = "native")]
        if key.key == Key::Escape && !s.ui.search.is_composing() && setup::escape(s, tx) {
            return true;
        }
        if !s.ui.search.is_composing()
            && key.mods.ctrl
            && matches!(&key.key,Key::Text(t) if t.eq_ignore_ascii_case("f"))
        {
            tx.focus("settings-search", false);
            tx.select_all_text("settings-search");
            return true;
        }
        false
    });
    let rail_w = if small {
        w - 2.
    } else {
        (w * 0.2).clamp(184., 216.)
    };
    let mut rail = col()
        .w(rail_w)
        .pt(if small { 12. } else { 16. })
        .fill(p.chrome)
        .child(
            row()
                .mx(12.)
                .mr(if small { 52. } else { 12. })
                .h(if small { 34. } else { 36. })
                .px(11.)
                .center_y()
                .gap(7.)
                .radius(24.)
                .border(1., p.line)
                .fill(p.hover)
                .child(glyph("search", 15., p.secondary))
                .child(field(s, p, "settings-search", "搜索设置").on_input_change(
                    |#[cfg_attr(not(feature = "native"), allow(unused_variables))] s: &mut State, _| {
                        #[cfg(feature = "native")]
                        if !s.ui.search.text.is_empty() {
                            setup::leave(s);
                        }
                    },
                )),
        );
    let mut links = if small {
        row()
            .key("setting-tabs")
            .scroll_x()
            .scroll_x_wheel(true)
            .gap(2.)
            .pt(7.)
            .pb(8.)
            .px(12.)
    } else {
        col()
            .grow(1.)
            .shrink()
            .min_h(0.)
            .pt(13.)
            .px(10.)
            .scroll(ScrollSpec::default())
            .child(label("设置", 13., 400., p.secondary).h(25.).pl(10.))
    };
    let query = ui.search.text.trim().to_lowercase();
    for (i, title) in PAGES.iter().enumerate() {
        if !query.is_empty() && !matches_setting(i, &query) {
            continue;
        }
        let selected = page == i;
        let item = row()
            .key(format!("page-{i}"))
            .h(if small { 31. } else { 36. })
            .px(if small { 13. } else { 11. })
            .mt(if i > 0 && !small { 2. } else { 0. })
            .radius(10.)
            .center_y()
            .child(label(
                *title,
                14.,
                if selected { 500. } else { 400. },
                p.ink,
            ));
        links = links.child(
            action(
                s,
                if selected {
                    item.fill(p.pink.alpha(0.14))
                } else {
                    item
                },
                *title,
            )
            .on_press(move |s: &mut State, tx: &mut Tx| go_page(s, i, tx)),
        );
    }
    rail = rail.child(links);
    if !small && ui.height > 380. {
        rail = rail.child(rule(p)).child(
            row()
                .h(58.)
                .px(20.)
                .gap(9.)
                .center_y()
                .child(label("π", 19., 500., p.violet))
                .child(label("omp-bot", 14., 500., p.secondary)),
        );
    }
    let main_w = (w - 2. - if small { 0. } else { rail_w }).max(0.);
    let margin = if page == 3 {
        if small { 12. } else { 24. }
    } else if small {
        18.
    } else if page == 6 {
        28.
    } else if ui.width < 960. {
        44.
    } else {
        (ui.width * 0.052).clamp(36., 64.)
    };
    let width = (main_w - 2. * margin).clamp(0., 688.);
    let pad = if page == 3 {
        if small { 13. } else { 20. }
    } else if small {
        18.
    } else if ui.height <= 740. || page == 6 {
        23.
    } else {
        34.
    };
    let mut body = col()
        .key(format!("settings-page-{page}"))
        .w(width)
        .pt(pad)
        .pb(40.);
    #[cfg(feature = "native")]
    let provider = s
        .live
        .setup
        .as_ref()
        .filter(|_| page == 3 && query.is_empty())
        .map(|setup| setup.view(s, p, small));
    #[cfg(not(feature = "native"))]
    let provider: Option<El> = None;
    if let Some(content) = provider {
        body = body.child(content);
    } else if query.is_empty() {
        body = body
            .child(label(PAGES[page], if small { 19. } else { 22. }, 600., p.ink).h(31.))
            .child(label(SUMMARY[page], 14., 400., p.secondary).mt(7.).wrap());
        body = body.child(section(s, p, page, width).key(format!("section-{page}")));
    } else {
        let mut any = false;
        for (i, &title) in PAGES.iter().enumerate() {
            if matches_setting(i, &query) {
                any = true;
                body = body.child(
                    action(s, row().h(42.).center_y().px(10.).radius(9.), title)
                        .child(label(title, 14., 500., p.ink))
                        .child(spacer())
                        .child(glyph("chevron-right", 14., p.muted))
                        .on_press(move |s: &mut State, tx: &mut Tx| go_page(s, i, tx)),
                );
            }
        }
        if !any {
            body = body.child(label("没有匹配的设置", 14., 400., p.muted));
        }
    }
    let main = col()
        .key("settings-scroll")
        .w(main_w)
        .grow(1.)
        .min_h(0.)
        .shrink()
        .items_center()
        .scroll(ScrollSpec::default())
        .child(body);
    let content = if small { col() } else { row() }
        .w_full()
        .h_full()
        .child(rail)
        .child(main);
    card = card
        .child(content)
        .child(dismiss(s, "settings-close").absolute(w - 50., 17.));
    card
}

const SUMMARY: [&str; 9] = [
    "调整工作台外观、动态背景和消息发送方式。",
    "选择工作台配色，预览四种地景的昼夜变化。",
    "电脑操作权限与接管。",
    "登录供应商、退出账号或配置自定义供应商。",
    "查找模型、刷新目录或管理扩展插件。",
    "设置消息发送键，查看常用的键盘操作。",
    "查看近期 Token 消耗、每日热力图与供应商配额。",
    "模型角色",
    "子代理",
];
fn matches_setting(i: usize, q: &str) -> bool {
    PAGES[i].contains(q)
        || SUMMARY[i].to_lowercase().contains(q)
        || matches!(i, 0 | 1)
            && ["深色", "浅色", "外观主题", "背景", "潮汐大道"]
                .iter()
                .any(|v| v.contains(q))
}
pub(super) fn go_page(s: &mut State, i: usize, tx: &mut Tx) {
    #[cfg(feature = "native")]
    if s.ui.settings_page == 3 && i != 3 {
        setup::leave(s);
    }
    match i {
        7 => open(s, Panel::Models, tx),
        8 => open(s, Panel::Agents, tx),
        _ => {
            s.ui.search = TextEdit::default();
            s.ui.panel = Some(Panel::Settings);
            s.ui.settings_page = i;
            tx.scroll_to_instant("settings-scroll", 0., 0.);
        }
    }
}

fn section(s: &State, p: Palette, page: usize, w: f32) -> El {
    let ui = &s.ui;
    let caption = |name: &str| label(name, 14., 500., p.ink).mt(30.).h(35.);
    let mut body = col().w_full();
    match page {
        0 | 1 => {
            let columns = if w < 390. { 1 } else { 2 };
            let width = if columns == 2 { (w - 14.) / 2. } else { w };
            let mut themes = row().w_full().flex_wrap().gap(14.);
            for dark in [false, true] {
                themes = themes.child(theme_card(s, p, width, dark));
            }
            let mut scenes = row().w_full().flex_wrap().gap(14.);
            for i in 0..4 {
                scenes = scenes.child(scene_card(s, p, width, i));
            }
            body = body
                .child(caption("外观主题"))
                .child(themes)
                .child(caption("动态背景"))
                .child(scenes);
            if page == 0 {
                body = body
                    .child(caption("输入框"))
                    .child(info(p, "发送快捷键", "Enter"))
                    .child(info(p, "插入换行", "Shift+Enter"))
                    .child(
                        action(s, row().h(36.).center_y().radius(8.).px(10.), "查看快捷键")
                            .child(label("查看快捷键", 14., 400., p.violet))
                            .on_press(|s: &mut State, tx: &mut Tx| go_page(s, 5, tx)),
                    );
            }
        }
        2 => {
            body = body
                .child(caption("操作权限"))
                .child(info(p, "电脑操作", "当前仅支持文本对话"))
        }
        3 => {
            body = body
                .child(caption("供应商"))
                .child(info(p, "当前供应商", "localtest · 本机兼容服务"))
                .child(info(p, "连接配置", "由启动环境提供，仅查看连接信息"))
        }
        4 => {
            body = body.child(caption("模型"));
            if ui.available_models.is_empty() {
                body = body.child(info(
                    p,
                    "当前模型",
                    if ui.model.is_empty() {
                        "未连接"
                    } else {
                        &ui.model
                    },
                ));
            }
            for model in &ui.available_models {
                body = body.child(info(
                    p,
                    model,
                    if *model == ui.model {
                        "当前模型"
                    } else {
                        ""
                    },
                ));
            }
            if !ui.context_label.is_empty() {
                body = body.child(info(p, "上下文", &ui.context_label));
            }
            if !ui.context_limit.is_empty() {
                body = body.child(info(p, "上下文窗口", &ui.context_limit));
            }
        }
        5 => {
            for (title, key) in [
                ("发送消息", "Enter"),
                ("插入换行", "Shift+Enter"),
                ("全局搜索", "Ctrl+K"),
                ("切换左侧栏", "Ctrl+B"),
                ("打开设置", "Ctrl+,"),
                ("在设置中搜索", "Ctrl+F"),
                ("关闭弹窗", "Esc"),
            ] {
                body = body.child(info(p, title, key));
            }
        }
        6 => {
            let mut ranges = row().gap(2.).mt(14.).flex_wrap();
            for title in [
                "今日",
                "近 7 天",
                "近 30 天",
                "近 90 天",
                "全部",
                "年度回顾",
                "刷新",
            ] {
                let chip = row().h(32.).center().px(11.).radius(8.).child(label(
                    title,
                    12.,
                    500.,
                    if title == "今日" { p.ink } else { p.muted },
                ));
                ranges = ranges.child(if title == "今日" {
                    chip.fill(p.hover)
                } else {
                    disabled(chip, "当前只接收宿主推送的今日用量")
                });
            }
            body = body.child(ranges).child(rule(p).mt(14.)).child(
                col()
                    .w_full()
                    .pt(68.)
                    .items_center()
                    .gap(10.)
                    .child(symbol("chart", 31., p.secondary))
                    .child(label(
                        ui.usage
                            .map_or_else(|| "暂无今日用量".into(), |v| format!("今日 {v} Token")),
                        14.,
                        500.,
                        p.ink,
                    ))
                    .child(label("当前仅显示本机宿主提供的用量", 12., 400., p.muted)),
            );
        }
        _ => {}
    }
    body
}

pub(super) fn info(p: Palette, title: &str, detail: &str) -> El {
    col()
        .w_full()
        .child(
            row()
                .min_h(46.)
                .center_y()
                .gap(12.)
                .px(8.)
                .child(label(title, 14., 400., p.ink).shrink().truncate())
                .child(spacer())
                .child(label(detail, 13., 400., p.secondary).shrink().wrap()),
        )
        .child(rule(p))
}

fn mark(s: &State, p: Palette, on: bool) -> El {
    let accent = Color::srgb(if s.ui.dark { 0x80b4ff } else { 0x2c73c9 });
    let disk = row().center().size(17., 17.).radius(9.);
    if on {
        disk.fill(accent).child(glyph("check", 12., p.stock))
    } else {
        disk.border(1., p.rule)
    }
}

fn tile(s: &State, p: Palette, w: f32, on: bool) -> El {
    let accent = Color::srgb(if s.ui.dark { 0x80b4ff } else { 0x2c73c9 });
    let e = col().w(w).radius(16.).clip_rounded(16.);
    if on {
        e.border(1.3, accent).fill(accent.alpha(0.09))
    } else {
        e.border(1., p.border)
    }
}

fn theme_card(s: &State, p: Palette, w: f32, dark: bool) -> El {
    let name = if dark { "深色" } else { "浅色" };
    let icon = if dark { "moon" } else { "sun" };
    let selected = s.ui.dark == dark;
    let ink = if dark { Color::WHITE } else { Color::BLACK };
    let bg = Color::srgb(if dark { 0x0d0e12 } else { 0xffffff });
    let rail = Color::srgb(if dark { 0x131417 } else { 0xf7f8fa });
    let line = |w| el().w(w).h(4.).radius(2.).fill(ink.alpha(0.16));
    let mini = row()
        .w_full()
        .h((w - 26.) * 0.359)
        .radius(8.)
        .clip_rounded(8.)
        .border(1., ink.alpha(0.08))
        .fill(bg)
        .child(
            col()
                .w_frac(0.23)
                .h_full()
                .pt(7.)
                .px(9.)
                .gap(7.)
                .fill(rail)
                .child(label("π", 13., 500., p.violet))
                .child(line(42.))
                .child(line(32.))
                .child(line(38.)),
        )
        .child(
            col()
                .grow(1.)
                .h_full()
                .px(20.)
                .pt(14.)
                .gap(6.)
                .child(
                    row()
                        .justify_end()
                        .child(el().size(70., 14.).radius(8.).fill(ink.alpha(0.08))),
                )
                .child(line(132.))
                .child(line(90.))
                .child(spacer())
                .child(
                    row()
                        .h(20.)
                        .w_full()
                        .mb(10.)
                        .pr(4.)
                        .justify_end()
                        .center_y()
                        .radius(9.)
                        .border(1., ink.alpha(0.11))
                        .fill(rail)
                        .child(
                            row()
                                .size(12., 12.)
                                .center()
                                .radius(6.)
                                .fill(p.violet)
                                .child(glyph("arrow-up", 9., Color::WHITE)),
                        ),
                ),
        )
        .child(el().absolute(0., 0.).w_full().h(2.).linear_gradient(
            std::f32::consts::FRAC_PI_2,
            [(0., p.pink), (0.5, p.violet), (1., p.cyan)],
        ));
    action(
        s,
        tile(s, p, w, selected)
            .key(format!("theme-{icon}"))
            .px(12.)
            .pt(12.),
        name,
    )
    .child(mini)
    .child(
        row()
            .h(44.)
            .center_y()
            .px(4.)
            .gap(8.)
            .child(glyph(icon, 16., p.ink))
            .child(label(name, 14., 500., p.ink))
            .child(spacer())
            .child(mark(s, p, selected)),
    )
    .on_press(move |s: &mut State| s.ui.dark = dark)
}

pub(super) fn preview(i: usize, dark: bool) -> rune::Pixels {
    use std::sync::{Arc, OnceLock};
    static THUMBS: [OnceLock<rune::Pixels>; 8] = [const { OnceLock::new() }; 8];
    macro_rules! pair {
        ($id:literal) => {
            if dark {
                &include_bytes!(concat!("../../scenery/previews/", $id, "-dark.webp"))[..]
            } else {
                &include_bytes!(concat!("../../scenery/previews/", $id, "-light.webp"))[..]
            }
        };
    }
    THUMBS[i * 2 + dark as usize]
        .get_or_init(|| {
            let bytes = match i {
                0 => pair!("vice"),
                1 => pair!("kingdom"),
                2 => pair!("hyrule"),
                _ => pair!("gameboy"),
            };
            // 首帧必须可画，临时缓存销毁后没有其他重绘通知。
            let source = rune::ImageCache::new(Arc::new(|| {})).load(bytes);
            source.wait().expect("设置页背景预览解码");
            source.pixels().clone()
        })
        .clone()
}

fn scene_card(s: &State, p: Palette, w: f32, i: usize) -> El {
    let (name, badge, description) = [
        (
            "潮汐大道",
            "海滨插画",
            "会话望向海湾，探索时沿岸跟车，等桥升起让船通过。",
        ),
        (
            "风车邮路",
            "像素田园",
            "轻点栈道齿轮，让小信使跳上梯田，送达邮章点亮风车。",
        ),
        (
            "云脊旷野",
            "山野绘景",
            "掠过草坡惊起鸟群，轻点营火，让远方的石塔亮起信标。",
        ),
        (
            "掌机星海",
            "四色液晶",
            "扫描矿带，派飞船采集，沿着轨道追踪回传的信号。",
        ),
    ][i];
    let thumb = el()
        .w_full()
        .h((w - 2.) * 9. / 16.)
        .pixels(&preview(i, s.ui.dark))
        .child(
            label(badge, 11., 500., Color::WHITE)
                .absolute(w - 71., 8.)
                .px(8.)
                .py(3.)
                .radius(12.)
                .fill(Color::BLACK.alpha(0.65))
                .border(1., Color::WHITE.alpha(0.18)),
        );
    let card = tile(s, p, w, i == 0).child(thumb).child(
        col()
            .w_full()
            .px(13.)
            .py(11.)
            .gap(5.)
            .child(
                row()
                    .center_y()
                    .child(label(name, 13.5, 500., p.ink))
                    .child(spacer())
                    .child(mark(s, p, i == 0)),
            )
            .child(label(description, 12., 400., p.secondary).wrap()),
    );
    if i == 0 {
        action(s, card.key("explore-scenery"), "探索潮汐大道")
            .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Explore, tx))
    } else {
        disabled(card, "本版仅开放潮汐大道")
    }
}

pub(super) fn field(s: &State, p: Palette, key: &str, hint: &str) -> El {
    text_input(&s.ui.search, crate::skin::font(13., 400.))
        .key(key)
        .label(hint)
        .single_line()
        .min_w(0.)
        .grow(1.)
        .shrink()
        .cursor(Cursor::Text)
        .placeholder(hint, p.muted)
        .caret_color(p.violet)
        .color(p.ink)
        .on_edit(|s: &mut State| &mut s.ui.search)
}
