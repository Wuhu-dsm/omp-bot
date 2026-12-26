//! 风景选择器与外观抽屉。缩略图只取预览资源，切换前无需解码整幅背景。
use rune::{
    BackdropBlur, Color, Cursor, El, Icon, ScrollSpec, Shadow, SurfaceFit, TextStyle, Tx, col, el, icon, row,
    text,
};
use rune_kit::glyphs;

use super::{
    OmpAppShell,
    assets::BrandAssets,
    tokens::{LandscapeId, ShellTokens},
};

static SUN: Icon = Icon {
    name: "scene-sun",
    view: 24.0,
    body: r#"<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.1"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></g>"#,
};
static MOON: Icon = Icon {
    name: "scene-moon",
    view: 24.0,
    body: r#"<path d="M10 3a9.2 9.2 0 1 0 11 11A8.1 8.1 0 0 1 10 3Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>"#,
};

fn heading(title: &str, tok: &ShellTokens) -> El {
    text(title)
        .font(TextStyle::new(14.0, 600.0).lh(21.0))
        .color(tok.ink)
}

fn button(key: &str, title: &str, tok: &ShellTokens) -> El {
    row()
        .key(key)
        .role("button")
        .label(title)
        .focusable(true)
        .press_on_return()
        .focus_ring(2.0, 2.0, tok.accent)
        .items_center()
        .justify_center()
        .cursor(Cursor::Pointer)
        .radius(8.0)
        .gap(8.0)
        .hover_fill(tok.picked)
        .press_scale(0.98)
}

fn preview(assets: &BrandAssets, id: LandscapeId, tok: &ShellTokens, radius: f32) -> El {
    let frame = el().w_full().h_full().radius(radius).clip_rounded(radius);
    if let Some(image) = assets.landscape_preview(id) {
        frame.pixels_fit(image.pixels(), SurfaceFit::Fill)
    } else {
        frame
            .fill(tok.ink.alpha(0.07))
            .border(1.0, tok.border_strong)
            .items_center()
            .justify_center()
            .child(icon(&glyphs::EYE, 19.0).color(tok.secondary))
    }
}

fn card(assets: &BrandAssets, id: LandscapeId, tok: &ShellTokens, w: f32, h: f32) -> El {
    let selected = tok.landscape == id;
    let mut frame = el().size(w, h).shrink_by(0.0).radius(9.0);
    if selected {
        let ring = |spread, color| Shadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread,
            color,
            inset: false,
        };
        frame = frame
            .fill(tok.stock)
            .box_shadow(ring(4.0, tok.accent))
            .box_shadow(ring(2.0, tok.stock));
    }
    let label = text(id.label())
        .font(TextStyle::new(12.0, if selected { 600.0 } else { 400.0 }).lh(17.0))
        .color(if selected { tok.accent } else { tok.ink })
        .min_w(0.0)
        .truncate();
    let mut caption = row().w_full().items_center().justify_between().child(label);
    if let Some(dark) = id.is_dark() {
        caption = caption.child(
            icon(if dark { &MOON } else { &SUN }, 13.0)
                .color(tok.muted)
                .shrink_by(0.0),
        );
    }
    let mut tile = col()
        .key(format!("landscape-{}", id.id_str()))
        .role("button")
        .label(id.label())
        .a11y_selected(selected)
        .focusable(true)
        .press_on_return()
        .focus_ring(2.0, 5.0, tok.accent)
        .cursor(Cursor::Pointer)
        .hover_scale(1.018)
        .press_scale(0.98)
        .w(w)
        .gap(7.0)
        .radius(9.0)
        .shrink_by(0.0)
        .child(frame.child(preview(assets, id, tok, 9.0)))
        .child(caption)
        .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
            s.set_landscape(id);
            tx.set_color_scheme(s.color_scheme());
        });
    if selected {
        tile = tile.autofocus();
    }
    tile
}

pub(super) fn build_landscape_popover(
    tok: &ShellTokens,
    assets: &BrandAssets,
    width: f32,
    height: f32,
) -> El {
    let width = (width - 24.0).clamp(1.0, 612.0);
    let cols = if width >= 516.0 {
        4
    } else if width >= 312.0 {
        3
    } else {
        2
    };
    let w = ((width - 30.0 - (cols - 1) as f32 * 12.0) / cols as f32).max(1.0);
    let h = w * 9.0 / 16.0;
    let mut choices = LandscapeId::ALL_SCENES.to_vec();
    // 展示顺序与着色器编号解耦，四个游戏场景在第一行。
    choices.sort_by_key(|id| id.game().is_none());
    choices.push(LandscapeId::None);
    let rows = choices.len().div_ceil(cols) as f32;
    let full_height = 48.0 + rows * (h + 24.0) + (rows - 1.0) * 18.0 + 22.0;
    let mut grid = col().w_full().shrink_by(0.0).px(14.0).pt(6.0).pb(21.0).gap(18.0);
    for line in choices.chunks(cols) {
        let mut strip = row().w_full().gap(12.0).shrink_by(0.0);
        for &id in line {
            strip = strip.child(card(assets, id, tok, w, h));
        }
        grid = grid.child(strip);
    }
    let [outer, inner] = tok.elevated_shadow();
    let mut panel = col()
        .key("landscape-picker-popover")
        .role("dialog")
        .label("全部风景")
        .cursor(Cursor::Default)
        .hit()
        .focus_return("landscape-picker-toggle")
        .directional_focus()
        .w(width)
        .h(full_height.min((height - 68.0).max(1.0)))
        .radius(15.0)
        .border(1.0, tok.border_strong)
        .box_shadow(outer)
        .box_shadow(inner);
    panel = if tok.popover.a < 1.0 && !tok.high_contrast {
        panel
            .fill(tok.stock.alpha(0.90))
            .backdrop_blur(BackdropBlur::new(26.0))
    } else {
        panel.fill(tok.popover.alpha(1.0))
    };
    panel
        .child(
            row()
                .h(41.0)
                .pl(17.0)
                .pt(6.0)
                .items_center()
                .shrink_by(0.0)
                .child(heading("全部风景", tok)),
        )
        .child(
            col()
                .key("landscape-picker-grid")
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(ScrollSpec::default())
                .child(grid),
        )
}

fn details(id: LandscapeId) -> &'static str {
    match id {
        LandscapeId::Toussaint => {
            "掠过湖面，指尖会带起细波。轻点葡萄园，让风卷起花瓣。暮色降临时，留意港口的第一盏灯。"
        }
        LandscapeId::Commonwealth => {
            "移近车棚，油泵会短暂通电。轻点公路，绿磷扫描会勾出废车的轮廓。风暴里的第二道电弧落在路边。"
        }
        LandscapeId::Wulin => "移过石板，雨水会沿指尖荡开。轻点长街试刀。红绳绷紧时，顺着灯火向残旗看去。",
        LandscapeId::Unity => {
            "轻点屋顶，鹰眼的蓝色波纹会掠过石墙。右上方的三色旗下有一根木梁，顺着它望向街边的干草车。"
        }
        LandscapeId::Neon => {
            "指尖掠过港湾，水面倒影会随波折射。轻点右岸高塔，末班车穿过高架，岸灯沿海湾依次亮起。"
        }
        LandscapeId::Lunar => {
            "沿着陨石坑移动指针，观察月壤的亮边。轻点地球，卫星沿着冰蓝色的轨道从背面绕出。"
        }
        LandscapeId::Rooftops => "远山雾带会沿河谷缓缓移动。轻点铜穹顶，三阵金色光波先后掠过窗棂。",
        LandscapeId::Farm => {
            "沿溪流移动指针，看两岸的草叶摇摆。轻点红谷仓，像素彩虹从山间升起，溪面泛起彩光。"
        }
        LandscapeId::Wild => "轻点草坡，金色草浪会从落点向外扩散。点亮山脊上的石拱，一股风从拱门吹向湖畔。",
        LandscapeId::Mushroom => {
            "轻点浅滩，远处的小岛随水波弹起。再点大蘑菇，观察气泡里的天空和微微弯曲的地平线。"
        }
        LandscapeId::Frontier => {
            "试着沿河谷滑过，让薄雾染上暖色。轻点牧场风车，看落日沉入台地，碎金沿河面流动。"
        }
        LandscapeId::None => "",
    }
}

fn swatches(tok: &ShellTokens, id: LandscapeId) -> El {
    let p = ShellTokens::resolve(id.is_dark().unwrap_or(tok.dark), id, false);
    let colors = [
        ("底色", p.stock),
        ("侧栏", p.chrome),
        ("正文", p.ink),
        ("强调", p.accent),
        ("辅助", p.secondary_accent),
        ("发送", p.primary_button),
    ];
    let mut strip = row().w_full().gap(6.0);
    for (i, (name, color)) in colors.into_iter().enumerate() {
        let mut hex = color.hex();
        hex.truncate(7);
        let label = format!("{name} {hex} · 复制色值");
        let key = format!("drawer-color-{i}");
        strip = strip.child(
            button(&key, &label, tok)
                .help(label)
                .grow(1.0)
                .h(30.0)
                .radius(7.0)
                .border(1.0, tok.border_strong)
                .fill(color)
                .hover_fill(color)
                .hover_scale(1.06)
                .on_press(move |_: &mut OmpAppShell, tx: &mut Tx| {
                    let value = hex.clone();
                    tx.copy_then(hex.as_str(), move |_: &mut OmpAppShell, result, tx| {
                        let status = if result.is_ok() {
                            "已复制"
                        } else {
                            "复制失败"
                        };
                        tx.announce(format!("{status}，{name} {value}"), rune::LiveRegion::Polite);
                    });
                }),
        );
    }
    strip
}

fn switch(key: &str, label: &str, on: bool, tok: &ShellTokens) -> El {
    let dot = el().size(13.0, 13.0).radius(7.0).fill(tok.stock);
    let track = row()
        .size(32.0, 19.0)
        .radius(12.0)
        .items_center()
        .pl(if on { 16.0 } else { 3.0 })
        .fill(if on { tok.accent } else { tok.ink.alpha(0.25) })
        .child(dot);
    row()
        .key(key)
        .label(label)
        .role("switch")
        .checked(on)
        .cursor(Cursor::Pointer)
        .focusable(true)
        .press_on_return()
        .focus_ring(2.0, 2.0, tok.accent)
        .radius(7.0)
        .hover_fill(tok.hover)
        .items_center()
        .justify_between()
        .w_full()
        .h(34.0)
        .child(text(label).font(tok.label_style()).color(tok.ink))
        .child(track)
}

fn controls(shell: &OmpAppShell, tok: &ShellTokens) -> El {
    let visible = tok.landscape != LandscapeId::None;
    let wallpaper =
        switch("drawer-wallpaper", "显示风景", visible, tok).on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
            s.toggle_wallpaper();
            tx.set_color_scheme(s.color_scheme());
        });
    let motion = switch("drawer-motion", "播放动效", !shell.scenery.paused, tok)
        .on_press(|s: &mut OmpAppShell, _: &mut Tx| s.toggle_motion());
    let opaque = switch("drawer-solid", "减少透明度", shell.scenery.solid, tok)
        .on_press(|s: &mut OmpAppShell, _: &mut Tx| s.toggle_solid());
    col()
        .w_full()
        .py(10.0)
        .border_sides([1.0, 0.0, 1.0, 0.0], tok.line)
        .child(wallpaper)
        .child(motion)
        .child(opaque)
}

fn portrait(shell: &OmpAppShell, id: LandscapeId, tok: &ShellTokens) -> El {
    let expand = row()
        .size(28.0, 28.0)
        .radius(8.0)
        .items_center()
        .justify_center()
        .absolute(212.0, 89.0)
        .fill(Color::srgb(0x000000).alpha(0.35))
        .child(icon(&glyphs::FIT, 16.0).color(Color::srgb(0xffffff)));
    let title = if shell.scenery.zen {
        "返回工作区"
    } else {
        "查看完整风景"
    };
    button("drawer-view", title, tok)
        .help(title)
        .w_full()
        .h(125.0)
        .radius(12.0)
        .hover_scale(1.012)
        .child(preview(&shell.assets, id, tok, 12.0))
        .child(expand)
        .on_press(move |s: &mut OmpAppShell, tx: &mut Tx| {
            s.set_landscape(id);
            s.toggle_view();
            tx.set_color_scheme(s.color_scheme());
        })
}

fn interactions(id: LandscapeId, tok: &ShellTokens) -> El {
    let explain = text(details(id))
        .w_full()
        .wrap()
        .color(tok.secondary)
        .font(TextStyle::new(13.0, 400.0).lh(22.5));
    let egg = button("drawer-egg", id.clue(), tok)
        .w_full()
        .h(38.0)
        .help(id.egg_name())
        .fill(tok.accent.alpha(0.11))
        .child(icon(&glyphs::SPARKLE, 16.0).color(tok.accent))
        .child(text(id.clue()).font(tok.small_style()).color(tok.accent))
        .on_press(|s: &mut OmpAppShell, tx: &mut Tx| {
            s.trigger_egg();
            tx.set_color_scheme(s.color_scheme());
        });
    col()
        .w_full()
        .gap(10.0)
        .child(heading("场景互动", tok))
        .child(explain)
        .child(egg)
}

pub(super) fn build_landscape_drawer(shell: &OmpAppShell, tok: ShellTokens, height: f32) -> El {
    let visible = tok.landscape != LandscapeId::None;
    let id = if visible {
        tok.landscape
    } else {
        shell.scenery.last
    };
    let mode = if id.is_dark().unwrap_or(tok.dark) {
        "深色"
    } else {
        "浅色"
    };
    let subtitle = format!("{} · {mode}", id.game().unwrap_or("经典风景"));
    let close = button("drawer-close", "关闭外观设置", &tok)
        .no_window_drag()
        .size(30.0, 30.0)
        .child(icon(&glyphs::CLOSE, 16.0).color(tok.ink))
        .on_press(|s: &mut OmpAppShell, _: &mut Tx| s.toggle_drawer());
    // Windows 的窗口控制按钮覆盖标题栏最右侧，关闭抽屉的按钮留在左边。
    let header = row()
        .window_drag()
        .w_full()
        .h(46.0)
        .pl(10.0)
        .pr(if cfg!(windows) { 148.0 } else { 12.0 })
        .gap(6.0)
        .shrink_by(0.0)
        .items_center()
        .child(close)
        .child(heading("外观设置", &tok));
    let picker = button("drawer-picker", "全部风景", &tok)
        .h(35.0)
        .w_full()
        .fill(tok.hover)
        .child(text("全部风景").font(tok.label_style()).color(tok.ink))
        .child(icon(&glyphs::CHEVRON_DOWN, 13.0).color(tok.muted))
        .on_press(|s: &mut OmpAppShell, _: &mut Tx| s.toggle_landscape_picker());
    let intro = col()
        .w_full()
        .gap(12.0)
        .child(portrait(shell, id, &tok))
        .child(
            col()
                .w_full()
                .gap(4.0)
                .child(
                    text(id.label())
                        .font(TextStyle::new(22.0, 650.0).lh(33.0))
                        .color(tok.ink),
                )
                .child(text(subtitle).font(tok.label_style()).color(tok.secondary)),
        )
        .child(swatches(&tok, id));
    let tips = text(if visible {
        "← → 切换　G 全部风景　F 纯风景\n空格 暂停或播放　E 彩蛋　Esc 返回"
    } else {
        "打开「显示风景」可恢复上次的背景和配色。"
    })
    .font(TextStyle::new(12.0, 400.0).lh(21.0))
    .color(tok.muted)
    .wrap();
    let content = col()
        .w_full()
        .shrink_by(0.0)
        .gap(18.0)
        .pt(8.0)
        .pb(22.0)
        .px(18.0)
        .child(intro)
        .child(picker)
        .child(interactions(id, &tok))
        .child(controls(shell, &tok))
        .child(tips);
    let drawer = col()
        .key("landscape-drawer")
        .label("外观设置")
        .role("region")
        .cursor(Cursor::Default)
        .on_background_press(OmpAppShell::close_landscape_picker)
        .w(286.0)
        .h(height.max(1.0))
        .shrink_by(0.0)
        .border_sides([0.0, 0.0, 0.0, 1.0], tok.line)
        .child(header)
        .child(
            col()
                .key("drawer-content")
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(ScrollSpec::default())
                .child(content),
        );
    if !visible || shell.scenery.solid || tok.high_contrast {
        drawer.fill(tok.chrome)
    } else {
        drawer
            .fill(tok.rail_surface)
            .backdrop_blur(BackdropBlur::new(24.0).saturate(1.12))
    }
}
