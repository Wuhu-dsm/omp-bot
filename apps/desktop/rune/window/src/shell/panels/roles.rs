use super::settings::{dialog, dismiss, field, info};
use super::*;

/// 工作区列表来自宿主。只把本次点击的相对路径交给输入器，Rune 不读取磁盘。
pub(super) fn drawer(s: &State, p: Palette) -> El {
    let ui = &s.ui;
    let w = ui.stage().min(980.);
    let h = (ui.height - 74.).max(0.);
    let head = row()
        .w_full()
        .h(40.)
        .center_y()
        .px(8.)
        .fill(p.stock)
        .child(
            row()
                .h(28.)
                .px(8.)
                .radius(6.)
                .center_y()
                .gap(6.)
                .border(1., p.rule)
                .fill(p.picked)
                .child(glyph("folder", 13., p.ink))
                .child(label("文件", 12., 500., p.ink))
                .child(dismiss(s, "close-file").size(14., 14.).on_press(close)),
        )
        .child(spacer())
        .child(disabled(
            glyph("plus", 15., p.muted).mr(12.),
            "当前只开放文件附件",
        ))
        .child(el().size(1., 28.).fill(p.line))
        .child(dismiss(s, "drawer-close"));
    let nav_w = if w < 510. { w } else { 220. };
    let mut tree = col()
        .key("workspace-tree")
        .w(nav_w)
        .min_h(0.)
        .h_full()
        .scroll(ScrollSpec::default())
        .child(
            label(ui.project.to_uppercase(), 11.5, 600., p.secondary)
                .px(8.)
                .h(32.)
                .pt(7.)
                .truncate(),
        )
        .child(rule(p));
    let mut paths = ui.files.iter().enumerate().collect::<Vec<_>>();
    paths.sort_by_key(|(_, path)| path.to_lowercase());
    let mut branch = String::new();
    for (i, file) in paths {
        let (dir, title) = file.rsplit_once(['/', '\\']).unwrap_or(("", file));
        if branch != dir {
            if !dir.is_empty() {
                tree = tree.child(
                    row()
                        .key(format!("branch-{dir}"))
                        .h(28.)
                        .gap(6.)
                        .center_y()
                        .px(8.)
                        .child(glyph("folder", 13., p.muted))
                        .child(label(dir, 12., 500., p.secondary).truncate().shrink()),
                );
            }
            dir.clone_into(&mut branch);
        }
        let path = file.clone();
        let item = row()
            .key(format!("workspace-file-{i}"))
            .h(30.)
            .center_y()
            .pl(if dir.is_empty() { 8. } else { 20. })
            .pr(8.)
            .gap(6.)
            .child(glyph("file-text", 14., p.muted))
            .child(label(title, 12.5, 400., p.ink).grow(1.).shrink().truncate());
        tree = tree.child(if dock::can_attach(s, file) {
            action(s, item, format!("添加到输入 · {path}"))
                .child(glyph("plus", 13., p.secondary))
                .on_press(move |s: &mut State, tx: &mut Tx| {
                    if dock::attach(s, &path, tx) {
                        close(s, tx);
                    }
                })
        } else if ui.attachments.contains(file) {
            disabled(item.child(glyph("check", 13., p.cyan)), "已添加到输入")
        } else {
            disabled(item, "等待当前操作完成，且编辑器可输入时才可添加附件")
        });
    }
    if ui.files.is_empty() {
        tree = tree.child(label("暂无可添加的文件", 12., 400., p.muted).padding(12.));
    }
    let mut content = row().grow(1.).min_h(0.).child(tree);
    if w > nav_w {
        content = content.child(el().w(1.).h_full().fill(p.line)).child(
            col()
                .grow(1.)
                .h_full()
                .min_w(0.)
                .child(
                    row()
                        .h(33.)
                        .px(14.)
                        .gap(12.)
                        .center_y()
                        .fill(p.chrome)
                        .child(glyph("sidebar", 14., p.secondary))
                        .child(label("从左侧文件树选择附件", 12., 400., p.muted)),
                )
                .child(
                    col()
                        .grow(1.)
                        .w_full()
                        .center()
                        .gap(9.)
                        .child(glyph("file-text", 24., p.faint))
                        .child(label("选择文件以添加到输入", 13., 600., p.ink))
                        .child(label("仅添加所选文件，发送前可以移除", 12., 400., p.muted)),
                ),
        );
    }
    col()
        .key("drawer-files")
        .absolute(ui.width - w, 44.)
        .size(w, h)
        .fill(if ui.dark {
            Color::srgb(0x0e0818)
        } else {
            p.popover
        })
        .hit()
        .child(head)
        .child(rule(p))
        .child(content)
}

pub(super) fn project(s: &State, p: Palette) -> El {
    let w = (s.ui.width - 36.).clamp(220., 420.);
    dialog(
        s,
        p,
        "workspace-panel",
        [(s.ui.width - w) * 0.5, (s.ui.height - 188.) * 0.5, w, 188.],
        18.,
    )
    .padding(16.)
    .gap(12.)
    .child(
        row()
            .center_y()
            .gap(8.)
            .child(glyph("folder", 16., p.ink))
            .child(label("添加工作区", 16., 500., p.ink))
            .child(spacer())
            .child(dismiss(s, "close-workspace")),
    )
    .child(info(
        p,
        "当前工作区",
        if s.ui.project.is_empty() {
            "未连接"
        } else {
            &s.ui.project
        },
    ))
    .child(
        label(
            "当前版本仅使用启动时指定的独立工作区，无法添加其他目录。",
            13.,
            400.,
            p.secondary,
        )
        .wrap(),
    )
}

pub(super) fn roles(s: &State, p: Palette, agents: bool) -> El {
    let ui = &s.ui;
    let small = ui.width < 700.;
    let (w, h) = if small {
        (ui.width - 20., ui.height - 20.)
    } else {
        ((ui.width * 0.94).min(1096.), (ui.height * 0.92).min(748.))
    };
    let rail_width = if small { w } else { 248. };
    let mut tabs = row().h(40.).center_y().gap(6.).child(
        action(
            s,
            row()
                .key("settings-back")
                .size(28., 32.)
                .radius(6.)
                .center(),
            "返回设置",
        )
        .child(glyph("chevron-right", 15., p.secondary).rotate(std::f32::consts::PI))
        .on_press(|s: &mut State, tx: &mut Tx| open(s, Panel::Settings, tx)),
    );
    for (i, title) in [(false, "模型角色"), (true, "子代理")] {
        let selected = i == agents;
        let target = if i { Panel::Agents } else { Panel::Models };
        let item = row()
            .key(format!("roles-{i}"))
            .h(36.)
            .grow(1.)
            .center()
            .radius(8.);
        tabs = tabs.child(
            action(
                s,
                if selected {
                    item.fill(p.popover).border(1., p.border)
                } else {
                    item.fill(p.control)
                },
                title,
            )
            .child(label(
                title,
                13.5,
                if selected { 500. } else { 400. },
                if selected { p.ink } else { p.secondary },
            ))
            .on_press(move |s: &mut State, tx: &mut Tx| {
                if s.ui.panel != Some(target) {
                    open(s, target, tx);
                }
                tx.focus("catalog-search", false);
            }),
        );
    }
    let hint = if agents {
        "搜索子代理"
    } else {
        "搜索模型或供应商"
    };
    let mut rail = col()
        .w(rail_width)
        .pt(20.)
        .px(16.)
        .gap(12.)
        .fill(p.chrome)
        .child(tabs.mr(if small { 34. } else { 0. }))
        .child(disabled(
            row()
                .h(37.)
                .px(11.)
                .center_y()
                .gap(8.)
                .radius(8.)
                .border(1., p.border)
                .child(symbol("eye", 15., p.secondary))
                .child(label("审阅顾问", 13., 500., p.secondary))
                .child(spacer())
                .child(glyph("chevron-right", 13., p.secondary)),
            "当前会话未启用审阅顾问",
        ))
        .child(
            row()
                .h(36.)
                .px(9.)
                .center_y()
                .gap(8.)
                .radius(8.)
                .border(1., p.violet)
                .child(glyph("search", 14., p.secondary))
                .child(field(s, p, "catalog-search", hint)),
        );
    let query = ui.search.text.trim().to_lowercase();
    if !agents {
        let mut list = col()
            .key("available-models")
            .min_h(0.)
            .scroll(ScrollSpec::default());
        for name in ui
            .available_models
            .iter()
            .filter(|m| m.to_lowercase().contains(&query))
        {
            list = list.child(
                label(name, 13., 400., p.secondary)
                    .key(format!("role-model-{name}"))
                    .h(32.)
                    .truncate(),
            );
        }
        rail = rail.child(if small {
            list.max_h(64.)
        } else {
            list.grow(1.)
        });
    } else if !small {
        rail = rail.child(spacer());
    }
    rail = rail
        .child(rule(p))
        .child(label(&ui.project, 12., 400., p.muted).h(32.).truncate());
    let mut detail = col()
        .key("role-details")
        .grow(1.)
        .min_w(0.)
        .min_h(0.)
        .padding(if small { 16. } else { 36. })
        .gap(12.)
        .scroll(ScrollSpec::default());
    if agents {
        #[cfg(feature = "native")]
        let entries = s.live.agents.listed().collect::<Vec<_>>();
        #[cfg(not(feature = "native"))]
        let entries: Vec<(&str, &str)> = Vec::new();
        if entries.is_empty() {
            detail = detail.child(label("当前会话未启用子代理。", 13., 400., p.muted).wrap());
        } else {
            let mut count = 0;
            for (id, status) in entries {
                if id.to_lowercase().contains(&query) {
                    detail = detail.child(info(p, id, status).key(format!("agent-{count}")));
                    count += 1;
                }
            }
            if count == 0 {
                detail = detail.child(label("没有匹配的子代理", 13., 400., p.muted));
            }
        }
    } else {
        detail = detail
            .child(label("当前会话使用本机模型，未启用角色配置。", 13., 400., p.muted).wrap());
    }
    if !agents && !ui.model.is_empty() {
        detail = detail.child(info(p, "当前模型", &ui.model));
    }
    let content = if small { col() } else { row() }
        .grow(1.)
        .min_h(0.)
        .child(rail)
        .child(detail);
    dialog(
        s,
        p,
        "roles",
        [(ui.width - w) / 2., (ui.height - h) / 2., w, h],
        19.,
    )
    .clip_rounded(19.)
    .child(content)
    .child(rule(p))
    .child(
        label(
            "角色设置只读，配置来自当前 OMP 宿主。",
            12.,
            400.,
            p.secondary,
        )
        .px(16.)
        .py(12.)
        .fill(p.chrome),
    )
    .child(dismiss(s, "roles-close").absolute(w - 46., 14.))
}
