use super::*;

struct Part {
    name: &'static str,
    color: Color,
    tokens: u64,
}
impl Part {
    fn new(t: &ShellTokens, item: &Value) -> Self {
        let (name, color) = match item["id"].as_str().unwrap_or_default() {
            "systemPrompt" => ("系统提示", t.accent),
            "systemContext" => ("系统上下文", t.secondary_accent),
            "systemTools" => ("工具定义", t.warn),
            "instructionFiles" => ("指令文件", t.ok.mix(t.accent, 0.5)),
            "skills" => ("技能", t.ok),
            "messages" => ("消息", t.accent.mix(t.secondary_accent, 0.65)),
            _ => ("其他", t.secondary),
        };
        Self { name, color, tokens: item["tokens"].as_u64().unwrap_or(0) }
    }
    fn caption(&self) -> String {
        format!("{} · {}", self.name, self.tokens)
    }
}

fn activate(element: El, index: usize) -> El {
    element
        .on_hover_change(move |s: &mut OmpAppShell, inside, _| {
            if inside || s.panels.hovered == Some(index) {
                s.panels.hovered = inside.then_some(index);
            }
        })
        .on_press(move |s: &mut OmpAppShell| {
            s.panels.category = (s.panels.category != Some(index)).then_some(index);
        })
}

impl OmpAppShell {
    pub(super) fn breakdown(&self, t: &ShellTokens, b: &Value, narrow: bool) -> El {
        let window = b["window"].as_u64().unwrap_or(0);
        let used = b["used"].as_u64().unwrap_or(0);
        let mut result = col().gap(10.).w_full().shrink_by(0.);
        let Some(items) = b["categories"].as_array().filter(|_| window > 0) else {
            if self.panels.request.is_some() {
                return result;
            }
            let pct = self.usage.context_percent_tenths as f64 / 10.;
            return result.child(pair(t, "上下文已用", &format!("{pct:.1}%")));
        };
        let free = b["free"].as_u64().unwrap_or(0);
        let reserved = b["reserve"].as_u64().unwrap_or(0);
        let mut parts = items.iter().map(|v| Part::new(t, v)).collect::<Vec<_>>();
        parts.push(Part { name: "可用空间", color: t.ink.alpha(0.11), tokens: free });
        parts.push(Part { name: "自动压缩预留", color: t.ink.alpha(0.30), tokens: reserved });
        let selected = self.panels.hovered.or(self.panels.category);
        let amount = format!("上下文已用 {}", share(used, window));
        let cap = b["threshold"]
            .as_u64()
            .map(|v| format!("压缩阈值 {v} · 距自动压缩还可用 {free} Token"))
            .unwrap_or_else(|| format!("自动压缩已关闭 · 还可用 {free} Token"));
        let mut track = row().key("context-track").w_full().radius(4.).h(6.).fill(t.hover).shrink_by(0.);
        for (i, p) in parts.iter().enumerate().filter(|(_, p)| p.tokens > 0) {
            let c = if selected.is_none_or(|id| id == i) { p.color } else { p.color.alpha(0.15) };
            track = track.child(activate(
                el().key(format!("segment-{i}"))
                    .w(0.)
                    .min_w(0.)
                    .h(6.)
                    .grow(p.tokens as f32)
                    .fill(c)
                    .help(p.caption()),
                i,
            ));
        }
        result = result
            .child(
                row()
                    .w_full()
                    .items_center()
                    .gap(8.)
                    .child(text(amount).font(rune::TextStyle::new(16., 600.)).color(t.ink))
                    .child(spacer())
                    .child(
                        text(format!("{used} / {window} Token"))
                            .font(t.mono_small_style())
                            .color(t.secondary)
                            .truncate(),
                    ),
            )
            .child(note(t, &cap, t.secondary))
            .child(track)
            .child(rule(t));
        let mut legend = col().min_w(0.).gap(2.).child(
            row().w_full().items_center().child(note(t, "分类（估算）", t.muted)).child(spacer()).child(note(
                t,
                "Token        占窗口",
                t.muted,
            )),
        );
        for (i, p) in parts.iter().enumerate() {
            let name = p.name;
            let percent = share(p.tokens, window);
            let label = format!("{name} {} {percent}", p.tokens);
            let btn = button(t, format!("category-{i}"), &label)
                .w_full()
                .px(5.)
                .fill(if selected == Some(i) { t.picked } else { t.hover.alpha(0.) })
                .child(el().size(9., 9.).shrink_by(0.).radius(2.).fill(p.color))
                .child(text(name).font(t.label_style()).color(t.ink).grow(1.).min_w(0.).truncate())
                .child(text(p.tokens.to_string()).font(t.mono_small_style()).color(t.ink))
                .child(row().w(55.).child(spacer()).child(note(t, &percent, t.secondary)));
            legend = legend.child(activate(btn, i));
        }
        let caption = selected
            .and_then(|i| parts.get(i))
            .map(|p| p.caption())
            .unwrap_or_else(|| "悬停查看分类，点击固定高亮".to_owned());
        let grid = col()
            .items_center()
            .gap(7.)
            .shrink_by(0.)
            .child(grid(t, &parts, window, selected, narrow))
            .child(note(t, &caption, t.secondary));
        if narrow {
            result.child(grid.w_full()).child(legend.w_full())
        } else {
            result.child(row().w_full().items_center().gap(22.).child(grid.w(240.)).child(legend.grow(1.)))
        }
    }
}

// A cell may span several small categories. The largest overlap owns it,
// while hovering any covered category must highlight even a sub-cell share.
fn grid(t: &ShellTokens, parts: &[Part], window: u64, selected: Option<usize>, narrow: bool) -> El {
    let gap = if narrow { 2. } else { 3. };
    let edge = if narrow { 9. } else { 12. };
    let mut grid = col().key("context-grid").gap(gap).shrink_by(0.);
    let step = window as f64 / 256.;
    for row_index in 0..16 {
        let mut line = row().gap(gap);
        for col_index in 0..16 {
            let start = (row_index * 16 + col_index) as f64 * step;
            let mut offset = 0.;
            let mut overlap = 0.;
            let mut owner = None;
            let mut hit = false;
            for (i, p) in parts.iter().enumerate() {
                let end = offset + p.tokens as f64;
                let covered = end.min(start + step) - start.max(offset);
                if covered > overlap {
                    overlap = covered;
                    owner = Some(i)
                }
                if selected == Some(i) && covered > 0. {
                    hit = true
                }
                offset = end;
            }
            let mut cell = el().size(edge, edge).radius(2.);
            if let Some(i) = owner {
                let color = parts[i].color;
                cell = activate(
                    cell.key(format!("ctx-cell-{row_index}-{col_index}"))
                        .fill(if selected.is_none() || hit { color } else { color.alpha(0.12) })
                        .help(parts[i].caption()),
                    i,
                );
                if hit {
                    cell = cell.border(1., t.secondary)
                }
            }
            line = line.child(cell)
        }
        grid = grid.child(line)
    }
    grid
}
