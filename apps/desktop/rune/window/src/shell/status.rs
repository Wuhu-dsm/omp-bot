//! Desktop process samples and the authorized OMP root's last reported status.
use super::*;
use crate::skin::{Glass, font, glass};
use rune::{Align, Icon, OverscrollBehavior, ScrollSpec, Side, Transition, icon};

#[derive(Default)]
pub(crate) struct View {
    received: bool,
    active: Option<(String, String)>,
    context: Option<Context>,
    session: Option<Totals>,
    models: Vec<ModelUsage>,
    spend: Option<Spend>,
    quotas: Vec<Quota>,
    rate: Option<f64>,
    location: Option<Location>,
    details: bool,
    opening: u64,
    read_at: Option<Result<rune::LocalTime, ()>>,
    memory_ascending: Option<bool>,
    selected: Option<Area>,
    hovered: Option<Area>,
    from_editor: bool,
}

struct Location {
    branch: Option<String>,
}

struct Context {
    used: u64,
    limit: u64,
    threshold: Option<u64>,
    categories: Vec<(Category, u64)>,
}

struct Totals {
    input: u64,
    output: u64,
    total: u64,
    cache_read: u64,
    cache_write: u64,
    cost: f64,
    requests: u64,
    incomplete: bool,
}

struct ModelUsage {
    provider: String,
    model: String,
    usage: Totals,
}

struct Spend {
    total: f64,
    days: Vec<f64>,
    incomplete: bool,
}

struct QuotaWindow {
    label: String,
    remaining: f64,
    resets_in_minutes: Option<u64>,
    weekly: bool,
}

struct Quota {
    provider: String,
    model: String,
    windows: Vec<QuotaWindow>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Category(usize);

const CATEGORIES: [(&str, &str, u32); 10] = [
    ("system-prompt", "系统提示", 0x778ba7),
    ("instruction-files", "指令文件", 0x61711a),
    ("skills", "技能", 0xb4a04f),
    ("built-in-tools", "内置工具", 0x229cae),
    ("custom-tools", "自定义工具", 0x337772),
    ("user-messages", "用户与开发者消息", 0x528bf5),
    ("assistant-messages", "助手回复", 0x337772),
    ("assistant-thinking", "助手思考", 0xcf7dc6),
    ("tool-calls", "工具调用", 0xf2784b),
    ("tool-output", "工具输出", 0x975e00),
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Area {
    Category(Category),
    Unclassified,
    Reserve,
    Free,
}

impl Area {
    fn label(self) -> &'static str {
        match self {
            Self::Category(Category(i)) => CATEGORIES[i].1,
            Self::Unclassified => "未分类上下文",
            Self::Reserve => "自动压缩预留",
            Self::Free => "可用空间",
        }
    }

    fn color(self, p: Palette, dark: bool) -> Color {
        match self {
            Self::Category(Category(1)) if dark => Color::srgb(0x40dc99),
            Self::Category(Category(4 | 6)) => p.active,
            Self::Category(Category(9)) if dark => Color::srgb(0xe5bf6f),
            Self::Category(Category(i)) => Color::srgb(CATEGORIES[i].2),
            Self::Unclassified => p.secondary,
            Self::Reserve => p.hover,
            Self::Free => p.ink.alpha(0.11),
        }
    }
}

impl Context {
    fn read(value: &Value) -> Option<Self> {
        let limit = value["limit"].as_u64().filter(|n| *n > 0)?;
        let used = value["used"].as_u64()?;
        let categories = array(&value["categories"])
            .filter_map(|entry| {
                let name = entry["id"].as_str()?;
                let i = CATEGORIES.iter().position(|v| v.0 == name)?;
                Some((Category(i), entry["tokens"].as_u64()?))
            })
            .collect();
        Some(Self {
            limit,
            used,
            threshold: value["threshold"]
                .as_u64()
                .filter(|n| *n > 0 && *n <= limit),
            categories,
        })
    }

    fn free(&self) -> u64 {
        self.threshold
            .unwrap_or(self.limit)
            .saturating_sub(self.used)
    }

    fn areas(&self) -> impl Iterator<Item = (Area, u64)> + '_ {
        let attributed = self.categories.iter().map(|(_, n)| n).sum::<u64>();
        self.categories
            .iter()
            .map(|&(id, n)| (Area::Category(id), n))
            .chain((self.used > attributed).then(|| (Area::Unclassified, self.used - attributed)))
            .chain(
                self.threshold
                    .filter(|&threshold| threshold < self.limit)
                    .map(|threshold| (Area::Reserve, self.limit - threshold)),
            )
            .chain(std::iter::once((Area::Free, self.free())))
    }
}

impl Totals {
    fn read(value: &Value) -> Option<Self> {
        Some(Self {
            input: value["input"].as_u64()?,
            output: value["output"].as_u64()?,
            total: value["total"].as_u64()?,
            cache_read: value["cacheRead"].as_u64()?,
            cache_write: value["cacheWrite"].as_u64()?,
            cost: nonnegative(&value["cost"])?,
            requests: value["requests"].as_u64()?,
            incomplete: value["incomplete"] == true,
        })
    }
}

fn array(value: &Value) -> std::slice::Iter<'_, Value> {
    value.as_array().map_or(&[][..], Vec::as_slice).iter()
}

fn nonnegative(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite() && *n >= 0.)
}

impl View {
    pub(super) fn update(&mut self, value: &Value) {
        self.received = true;
        self.active = value["active"]["provider"]
            .as_str()
            .zip(value["active"]["model"].as_str())
            .map(|(provider, model)| (provider.into(), model.into()));
        self.context = Context::read(&value["context"]);
        self.session = Totals::read(&value["session"]);
        self.models = array(&value["models"])
            .filter_map(|entry| {
                Some(ModelUsage {
                    provider: entry["provider"].as_str()?.into(),
                    model: entry["model"].as_str()?.into(),
                    usage: Totals::read(entry)?,
                })
            })
            .collect();
        self.spend = nonnegative(&value["spend"]["total"]).map(|total| Spend {
            total,
            days: array(&value["spend"]["days"])
                .filter_map(nonnegative)
                .collect(),
            incomplete: value["spend"]["incomplete"] == true,
        });
        self.quotas = array(&value["quotas"])
            .filter_map(|entry| {
                let windows: Vec<_> = array(&entry["windows"])
                    .filter_map(|window| {
                        Some(QuotaWindow {
                            label: window["label"].as_str()?.into(),
                            remaining: nonnegative(&window["remaining"]).filter(|&n| n <= 1.)?,
                            resets_in_minutes: window["resetsInMinutes"].as_u64(),
                            weekly: window["weekly"] == true,
                        })
                    })
                    .collect();
                if windows.is_empty() {
                    return None;
                }
                Some(Quota {
                    provider: entry["provider"].as_str()?.into(),
                    model: entry["model"].as_str()?.into(),
                    windows,
                })
            })
            .collect();
        self.rate = nonnegative(&value["rate"]).filter(|&v| v > 0.);
        self.location = value["location"].as_object().map(|location| Location {
            branch: location
                .get("branch")
                .and_then(Value::as_str)
                .map(String::from),
        });
    }

    fn active_quota(&self) -> Option<&Quota> {
        let (provider, model) = self.active.as_ref()?;
        self.quotas
            .iter()
            .find(|quota| &quota.provider == provider && &quota.model == model)
    }

    pub fn rate(&self) -> Option<f64> {
        self.rate
    }

    pub fn context_fraction(&self) -> Option<f32> {
        self.context
            .as_ref()
            .map(|c| (c.used as f32 / c.limit as f32).min(1.))
    }

    pub fn context_hint(&self) -> String {
        self.context.as_ref().map_or_else(
            || "查看上下文 · 暂无数据".into(),
            |c| {
                format!(
                    "上下文 · {} / {} Token · {}",
                    compact(c.used),
                    compact(c.limit),
                    percent(c.used, c.limit)
                )
            },
        )
    }

    pub fn show_location(&self) -> bool {
        !self.received || self.location.is_some()
    }

    pub fn branch(&self) -> Option<&str> {
        self.location.as_ref()?.branch.as_deref()
    }

    pub(super) fn begin(&mut self, from_editor: bool) {
        self.opening += 1;
        self.read_at = None;
        self.details = false;
        self.selected = None;
        self.hovered = None;
        self.from_editor = from_editor;
    }

    pub(super) fn from_editor(&self) -> bool {
        self.from_editor
    }
}

#[derive(Default)]
pub(super) struct Resources {
    client: Option<u64>,
    host: Option<u64>,
    helpers: Option<u64>,
}

impl Resources {
    pub(super) fn update(&mut self, value: &Value) {
        *self = Self::default();
        for row in array(&value["rows"]) {
            let Some(bytes) = row[2].as_u64() else {
                continue;
            };
            let bucket = match row[1].as_str() {
                Some("desktop" | "window") => &mut self.client,
                Some("omp") => &mut self.host,
                Some("helper") => &mut self.helpers,
                _ => continue,
            };
            *bucket = Some(bucket.unwrap_or_default() + bytes);
        }
    }

    fn total(&self) -> Option<u64> {
        let bytes = [self.client, self.host, self.helpers];
        bytes
            .iter()
            .any(Option::is_some)
            .then(|| bytes.into_iter().flatten().sum())
    }
}

fn size(bytes: u64) -> String {
    if bytes >= 1 << 30 {
        format!("{:.1} GB", bytes as f64 / (1_u64 << 30) as f64)
    } else {
        format!("{:.0} MB", bytes as f64 / (1_u64 << 20) as f64)
    }
}

fn compact(n: u64) -> String {
    let (divisor, suffix) = match n {
        0..1_000 => return n.to_string(),
        1_000..1_000_000 => (1_000., 'K'),
        _ => (1_000_000., 'M'),
    };
    let mut text = format!("{:.1}", n as f64 / divisor);
    if text.ends_with(".0") {
        text.truncate(text.len() - 2);
    }
    text.push(suffix);
    text
}

fn exact(n: u64) -> String {
    let mut text = n.to_string();
    let len = text.len();
    let groups = (len - 1) / 3;
    text.reserve(groups);
    for index in 1..=groups {
        text.insert(len - 3 * index, ',');
    }
    text
}

fn count(n: u64, incomplete: bool, format: impl FnOnce(u64) -> String) -> String {
    if !incomplete {
        format(n)
    } else if n == 0 {
        "—".into()
    } else {
        format!("{}*", format(n))
    }
}

fn recorded_cost(n: f64, incomplete: bool) -> String {
    if !incomplete {
        money(n)
    } else if n == 0. {
        "—".into()
    } else {
        format!("{}*", money(n))
    }
}

fn money(n: f64) -> String {
    if n == 0. || n >= 0.1 {
        format!("${n:.2}")
    } else if n < 0.001 {
        "<$0.001".into()
    } else {
        format!("${n:.3}")
    }
}

fn percent(n: u64, total: u64) -> String {
    if total == 0 {
        "—".into()
    } else if n == 0 {
        "0%".into()
    } else if (n as f64 / total as f64) < 0.001 {
        "<0.1%".into()
    } else {
        format!("{:.1}%", n as f64 * 100. / total as f64)
    }
}

fn or_empty<T>(data: Option<T>, format: impl FnOnce(T) -> String) -> String {
    data.map_or_else(|| "—".into(), format)
}

fn measure(body: impl Into<String>, size: f32, weight: f32, ink: Color) -> El {
    text(body.into())
        .font(font(size, weight).lh(size * 1.5).features("'tnum' 1"))
        .color(ink)
}

fn clipped(body: impl Into<String>, size: f32, weight: f32, ink: Color) -> El {
    let body = body.into();
    measure(body.clone(), size, weight, ink)
        .help(body)
        .shrink()
        .min_w(0.)
        .truncate()
}

fn provider_mark(provider: &str, p: Palette) -> El {
    match dock::provider_logo(provider) {
        Some(logo) => icon(logo, 15.).color(p.ink),
        None => glyph("box", 15., p.active),
    }
}

pub(super) fn bar(s: &State, p: Palette) -> El {
    let narrow = s.ui.width <= 600. || s.ui.panel == Some(Panel::Drawer);
    let trigger = |id: &str, title: &str, panel: Panel| {
        action(
            s,
            row()
                .key(id)
                .h(20.)
                .px(if narrow { 4. } else { 6. })
                .gap(5.)
                .center_y()
                .radius(4.),
            title,
        )
        .fill(if s.ui.panel == Some(panel) {
            p.picked
        } else {
            Color::TRANSPARENT
        })
        .on_press(move |s: &mut State, tx: &mut Tx| {
            s.ui.status.begin(false);
            open(s, panel, tx);
        })
    };
    let mut usage = trigger("usageTrigger", "模型用量", Panel::Usage).child(label(
        "用量",
        11.5,
        400.,
        p.secondary,
    ));
    let rail = s.ui.width - s.ui.stage();
    if !narrow && rail > 0. {
        usage = usage.w(rail - 12.).pr(16.).gap(3.).justify_between();
    }
    // Only known weekly windows fit in the bar. The panel carries the model scope and other windows.
    let status = &s.ui.status;
    let quotas = if narrow {
        status.active_quota().map_or(&[][..], std::slice::from_ref)
    } else {
        &status.quotas
    };
    let mut providers = [None; 4];
    let mut count = 0;
    for quota in quotas {
        let Some(week) = quota.windows.iter().find(|window| window.weekly) else {
            continue;
        };
        let provider = quota.provider.as_str();
        if providers[..count].contains(&Some(provider)) {
            continue;
        }
        providers[count] = Some(provider);
        count += 1;
        let remaining = format!("{:.0}%", week.remaining * 100.);
        usage = usage.child(
            row()
                .center_y()
                .gap(6.)
                .help(format!(
                    "{} · {} · 7 天剩余 {remaining}",
                    quota.provider, quota.model
                ))
                .child(provider_mark(provider, p))
                .child(measure(
                    remaining,
                    11.5,
                    500.,
                    if count == 1 { p.ink } else { p.secondary },
                )),
        );
        if count == providers.len() {
            break;
        }
    }
    let memory = or_empty(s.ui.resources.total(), size);
    let cluster = row()
        .key("status")
        .h(30.)
        .center_y()
        .px(if narrow { 4. } else { 12. })
        .gap(if narrow { 3. } else { 6. })
        .child(usage)
        .child(
            trigger("memoryTrigger", "客户端和宿主内存", Panel::Resources)
                .child(glyph("memory", 15., p.secondary))
                .child(label("内存", 11.5, 400., p.secondary))
                .child(measure(memory, 11.5, 500., p.ink)),
        );
    if s.ui.show_scenery {
        cluster
            .corners([0., 13., 0., 0.])
            .fill(p.chrome.alpha(0.73))
            .backdrop_blur(20.)
    } else {
        cluster
    }
}

pub(super) fn popover(s: &State, p: Palette, panel: Panel) -> El {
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

fn rule(p: Palette) -> El {
    el().w_full().h(1.).fill(p.line).inert()
}

fn blank(message: &'static str, p: Palette) -> El {
    label(message, 12.5, 400., p.secondary)
        .w_full()
        .py(10.)
        .wrap_anywhere()
}

fn memory(s: &State, p: Palette, narrow: bool) -> El {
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

fn figure_column(divided: bool, line: Color) -> El {
    let column = col().grow(1.).min_w(0.);
    if divided {
        column.child(el().absolute(0., 0.).w(1.).h_full().fill(line).inert())
    } else {
        column
    }
}

fn spend_note(spend: Option<&Spend>, p: Palette) -> El {
    let Some(spend) = spend else {
        return label("暂无费用记录", 12., 400., p.muted);
    };
    let max = spend.days.iter().copied().fold(0., f64::max);
    if max <= 0. {
        return label("暂无逐日费用", 12., 400., p.muted);
    }
    let mut bars = row().w_full().h(21.).gap(2.).items_end();
    for &cost in &spend.days {
        bars = bars.child(
            el().grow(1.)
                .min_w(0.)
                .h(if cost > 0. {
                    ((cost / max) as f32 * 21.).max(2.)
                } else {
                    0.
                })
                .radius(1.)
                .fill(p.active.mix(p.ink, 0.32).alpha(0.78)),
        );
    }
    bars.inert()
}

fn model_title(provider: &str, model: &str) -> String {
    format!("{provider} · {model}")
}

#[cfg(feature = "native")]
impl Ui {
    pub(crate) fn usage_reply(&mut self, opening: u64, accepted: bool, result: &Value) {
        if self.panel != Some(Panel::Usage) || opening != self.status.opening {
            return;
        }
        self.status.read_at = Some(if accepted && result.is_object() {
            self.status.update(result);
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            Ok(rune::LocalTime::at(now.as_millis() as i64))
        } else {
            Err(())
        });
    }
}

#[cfg(feature = "native")]
fn can_refresh(s: &State) -> bool {
    s.live.client && s.live.attached() && !s.show_approval && controls::active(s)
}

fn usage_tools(s: &State, tabs: El, p: Palette, narrow: bool) -> El {
    let button = row()
        .key("usage-refresh")
        .h(31.)
        .px(12.)
        .gap(8.)
        .center_y()
        .radius(8.)
        .fill(p.hover)
        .child(glyph("refresh", 14., p.ink))
        .child(label("刷新", 13., 500., p.ink));
    #[cfg(feature = "native")]
    let button = if can_refresh(s) {
        action(s, button, "重新读取本地用量")
            .label("刷新")
            .hover(p.picked)
            .press_on_return()
            .on_press(|s: &mut State| {
                if can_refresh(s) {
                    s.intent = Some(Intent::Usage(s.ui.status.opening));
                }
            })
    } else {
        button.disabled(true).opacity(0.48)
    };
    #[cfg(not(feature = "native"))]
    let button = button.disabled(true).opacity(0.48);
    let note = match s.ui.status.read_at {
        Some(Ok(at)) => measure(
            format!("已读取本地记录 · {:02}:{:02}:{:02}", at.hour, at.minute, at.second),
            12.,
            400.,
            p.muted,
        )
        .key("usage-updated"),
        Some(Err(())) => label("读取失败，已保留上次记录", 12., 400., p.muted).key("usage-failed"),
        None => label("本地记录", 12., 400., p.muted),
    };
    let bar = row().w_full().gap(8.).center_y().child(tabs).child(spacer());
    if narrow {
        col().w_full().gap(4.).child(bar.child(button)).child(note)
    } else {
        bar.child(note.min_w(0.).shrink().truncate()).child(button)
    }
}

fn usage(s: &State, p: Palette, narrow: bool) -> El {
    let status = &s.ui.status;
    let mut tabs = row()
        .h(35.)
        .center_y()
        .padding(4.)
        .radius(9.)
        .border(1., p.line)
        .fill(p.hover);
    for (details, name, key) in [
        (false, "概览", "usage-overview"),
        (true, "明细", "usage-details"),
    ] {
        let active = status.details == details;
        let tab = row().key(key).h(27.).px(15.).center_y().radius(7.);
        let tab = if active {
            tab.fill(p.popover)
                .shadow(1., 3., Color::srgb(0x121524).alpha(0.10))
        } else {
            tab
        };
        tabs = tabs.child(
            action(s, tab, name)
                .child(label(
                    name,
                    13.,
                    if active { 550. } else { 400. },
                    if active { p.ink } else { p.secondary },
                ))
                .on_press(move |s: &mut State| s.ui.status.details = details),
        );
    }
    let rows = &status.models;
    let weekly = status.active_quota().and_then(|quota| {
        quota
            .windows
            .iter()
            .find(|window| window.weekly)
            .map(|week| (quota, week))
    });
    let any = |select: fn(&Totals) -> u64| {
        (!rows.is_empty()).then(|| rows.iter().map(|r| select(&r.usage)).sum())
    };
    let cost = (!rows.is_empty()).then(|| rows.iter().map(|r| r.usage.cost).sum());
    let today = any(|u| u.total);
    let incomplete = rows.iter().any(|row| row.usage.incomplete);
    let stats = [
        (
            "一周额度剩余",
            or_empty(weekly, |(_, w)| format!("{:.0}%", w.remaining * 100.)),
            clipped(
                weekly.map_or("暂无额度", |(q, _)| q.provider.as_str()),
                12.,
                400.,
                p.muted,
            ),
        ),
        (
            "今日 Token",
            or_empty(today, |n| count(n, incomplete, compact)),
            measure(
                or_empty(any(|u| u.requests), |n| format!("{} 次用量记录", exact(n))),
                12.,
                400.,
                p.muted,
            )
            .truncate(),
        ),
        (
            "近 30 天",
            or_empty(status.spend.as_ref(), |spend| {
                recorded_cost(spend.total, spend.incomplete)
            }),
            spend_note(status.spend.as_ref(), p),
        ),
        (
            "今日费用",
            or_empty(cost, |n| recorded_cost(n, incomplete)),
            measure(
                or_empty(any(|u| u.cache_read), |n| {
                    format!("缓存读取 {}", count(n, incomplete, compact))
                }),
                12.,
                400.,
                p.muted,
            )
            .truncate(),
        ),
    ];
    let columns = if narrow { 2 } else { 4 };
    let inset = if narrow || s.ui.width <= 715. {
        10.
    } else {
        17.
    };
    let mut figures = col()
        .w_full()
        .gap(10.)
        .py(if narrow { 10. } else { 13. })
        .radius(12.)
        .border(1., p.line)
        .fill(p.chrome.alpha(0.48));
    let mut figures_row = row().w_full();
    for (i, (title, value, note)) in stats.into_iter().enumerate() {
        if i > 0 && i % columns == 0 {
            figures = figures.child(figures_row);
            figures_row = row().w_full();
        }
        let divided = i % columns != 0;
        figures_row = figures_row.child(
            figure_column(divided, p.border)
                .pl(inset)
                .pr(inset)
                .gap(4.)
                .child(label(title, 13., 400., p.secondary).truncate())
                .child(clipped(
                    value,
                    if narrow { 19. } else { 23. },
                    610.,
                    if i == 0 { p.active } else { p.ink },
                ))
                .child(note),
        );
    }

    let mut body = col()
        .w_full()
        .px(if narrow { 16. } else { 18. })
        .py(if narrow { 12. } else { 16. })
        .child(usage_tools(s, tabs, p, narrow))
        .child(
            figures
                .child(figures_row)
                .mt(if narrow { 10. } else { 16. })
                .mb(if narrow { 10. } else { 20. }),
        );
    if incomplete || status.spend.as_ref().is_some_and(|spend| spend.incomplete) {
        body = body.child(label("* 部分请求用量不完整。", 12., 400., p.muted).mb(5.));
    }
    let mut heading = row()
        .w_full()
        .center_y()
        .justify_between()
        .gap(8.)
        .mb(5.)
        .child(label(
            if status.details {
                "今日用量"
            } else {
                "模型额度"
            },
            15.,
            550.,
            p.ink,
        ));
    if status.details {
        if let Some(total) = today {
            heading = heading.child(
                measure(
                    format!("共 {} Token", count(total, incomplete, exact)),
                    13.,
                    400.,
                    p.muted,
                )
                .min_w(0.)
                .shrink()
                .truncate(),
            );
        }
        body = body.child(heading);
        return if rows.is_empty() {
            body.child(rule(p))
                .child(blank("本会话今天没有已记录的模型用量。", p))
        } else {
            body.child(usage_table(rows, p, narrow)).child(
                label("输入含缓存读取和写入。", 12.5, 400., p.secondary)
                    .mt(10.)
                    .wrap_anywhere(),
            )
        };
    }
    let providers = status
        .quotas
        .iter()
        .enumerate()
        .filter(|(i, quota)| {
            !status.quotas[..*i]
                .iter()
                .any(|previous| previous.provider == quota.provider)
        })
        .count();
    if providers > 0 {
        heading = heading.child(measure(
            format!("{} 个供应商", exact(providers as u64)),
            13.,
            400.,
            p.muted,
        ));
    }
    body = body.child(heading).child(rule(p));
    if status.quotas.is_empty() {
        return body.child(blank("宿主尚未报告可归属到模型的额度。", p));
    }
    for (index, quota) in status.quotas.iter().enumerate() {
        if index > 0 {
            body = body.child(rule(p));
        }
        body = body.child(quota_block(s, quota, p, narrow));
    }
    body
}

fn metric_cell(value: El, width: f32) -> El {
    value.w(width).align(Align::End)
}

fn usage_table(models: &[ModelUsage], p: Palette, narrow: bool) -> El {
    const COLUMNS: [(&str, f32); 5] = [
        ("输入", 77.),
        ("输出", 77.),
        ("缓存读取", 92.),
        ("请求", 66.),
        ("费用", 78.),
    ];
    let table_row = || row().w_full().h(44.).px(8.).center_y().gap(8.);
    let mut header = table_row().child(label("模型", 13., 400., p.secondary).grow(1.));
    for (title, width) in COLUMNS {
        header = header.child(metric_cell(label(title, 13., 400., p.secondary), width));
    }
    let mut table = col().w_full().min_w(536.).child(header).child(rule(p));
    for (index, model) in models.iter().enumerate() {
        let u = &model.usage;
        let color = if index == 0 { p.ink } else { p.secondary };
        let metric = |n| count(n, u.incomplete, exact);
        let values = [
            metric(u.input),
            metric(u.output),
            metric(u.cache_read),
            exact(u.requests),
            recorded_cost(u.cost, u.incomplete),
        ];
        let mut line = table_row()
            .fill(if index == 0 {
                p.hover
            } else {
                Color::TRANSPARENT
            })
            .child(provider_mark(&model.provider, p))
            .child(
                clipped(model_title(&model.provider, &model.model), 13., 400., color)
                    .key(format!("usage-model-{}-{}", model.provider, model.model))
                    .grow(1.),
            );
        for ((_, width), value) in COLUMNS.into_iter().zip(values) {
            line = line.child(metric_cell(clipped(value, 13., 400., color), width));
        }
        table = table.child(line).child(rule(p));
    }
    if narrow {
        col().w_full().min_w(0.).scroll_x().child(table)
    } else {
        table
    }
}

fn quota_block(s: &State, quota: &Quota, p: Palette, narrow: bool) -> El {
    let mid = s.ui.width <= 715.;
    let provider = clipped(&quota.provider, 14., 550., p.ink);
    let model = clipped(&quota.model, 12., 400., p.muted);
    let mark = provider_mark(&quota.provider, p);
    let identity = if narrow {
        row()
            .w_full()
            .center_y()
            .gap(8.)
            .child(mark)
            .child(provider)
            .child(model)
    } else {
        row()
            .w(if mid { 145. } else { 175. })
            .items_start()
            .gap(8.)
            .child(mark)
            .child(col().grow(1.).min_w(0.).child(provider).child(model))
    };
    let windows = col().min_w(0.).gap(8.);
    let mut windows = if narrow {
        windows.w_full()
    } else {
        windows.grow(1.)
    };
    for window in &quota.windows {
        let right = format!("剩余 {:.0}%", window.remaining * 100.);
        let warn = Color::srgb(if s.ui.dark { 0xe5bf6f } else { 0x975e00 });
        let fill = if window.remaining < 0.3 {
            warn.mix(p.ink, 0.22)
        } else {
            p.active.mix(p.ink, 0.32)
        };
        let meter = row()
            .grow(1.)
            .min_w(8.)
            .h(7.)
            .radius(4.)
            .fill(p.ink.alpha(0.11))
            .child(
                el().h_full()
                    .w_frac(window.remaining as f32)
                    .radius(4.)
                    .fill(fill),
            );
        let reset = clipped(reset_label(window.resets_in_minutes), 12., 400., p.muted);
        let reset = if narrow {
            reset
        } else {
            metric_cell(reset, if mid { 107. } else { 120. })
        };
        let remaining = measure(right, if narrow { 12. } else { 13. }, 550., p.ink);
        windows = windows.child(
            row()
                .w_full()
                .center_y()
                .gap(if narrow { 5. } else { 8. })
                .child(
                    clipped(
                        &window.label,
                        if narrow { 12. } else { 13. },
                        400.,
                        p.secondary,
                    )
                    .w(if narrow {
                        45.
                    } else if mid {
                        48.
                    } else {
                        55.
                    }),
                )
                .child(meter)
                .child(if narrow {
                    remaining
                } else {
                    metric_cell(remaining, if mid { 70. } else { 80. })
                })
                .child(reset),
        );
    }
    let group = if narrow { col() } else { row().items_start() };
    group
        .w_full()
        .py(15.)
        .gap(12.)
        .child(identity)
        .child(windows)
}

fn reset_label(minutes: Option<u64>) -> String {
    match minutes {
        Some(n) if n >= 1_440 => format!("{} 天 {} 小时后重置", n / 1_440, n / 60 % 24),
        Some(n) if n >= 60 => format!("{} 小时后重置", n.div_ceil(60)),
        Some(n) => format!("{n} 分钟后重置"),
        None => String::new(),
    }
}

fn context(s: &State, p: Palette, narrow: bool, body_w: f32) -> El {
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
    let mut grid = col().w(width).padding(1.5).gap(gap);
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
            .help(area.label())
            .on_hover_change(move |s: &mut State, over, _| hover_area(s, area, over))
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn overflow_consumes_headroom_without_showing_negative_space() {
        let data =
            Context::read(&json!({"used": 101, "limit":100, "threshold":85, "categories":[]}))
                .unwrap();
        assert_eq!(data.free(), 0);
        assert_eq!(percent(data.used, data.limit), "101.0%");
        assert_eq!(
            data.areas()
                .find(|(area, _)| *area == Area::Unclassified)
                .unwrap()
                .1,
            101
        );
    }

    #[test]
    fn new_empty_snapshot_clears_previous_usage_and_branch() {
        let mut view = View::default();
        view.update(
            &json!({"context":{"used":50,"limit":100},"rate":22.5,"location":{"branch":"main"}}),
        );
        assert_eq!(view.context_fraction(), Some(0.5));
        assert_eq!(view.branch(), Some("main"));
        view.update(&Value::Null);
        assert_eq!(view.context_fraction(), None);
        assert_eq!(view.rate(), None);
        assert!(!view.show_location());
    }

    #[test]
    fn weekly_quota_is_not_borrowed_from_another_model() {
        let mut view = View::default();
        view.update(&json!({
            "active":{"provider":"local","model":"b"},
            "quotas":[{"provider":"local","model":"a","windows":[{"label":"7 days","weekly":true,"remaining":0.4}]}]
        }));
        assert!(view.active_quota().is_none());
        assert_eq!(view.quotas[0].windows[0].remaining, 0.4);
    }

    #[test]
    fn working_sets_do_not_mislabel_missing_host_or_helper_as_client() {
        let mut sample = Resources::default();
        sample.update(&json!({"rows":[[1,"desktop",10],[2,"window",15],[3,"helper",7]]}));
        assert_eq!(sample.client, Some(25));
        assert_eq!(sample.host, None);
        assert_eq!(sample.total(), Some(32));
    }
}
