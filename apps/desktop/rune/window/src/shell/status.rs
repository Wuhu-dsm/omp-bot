//! Desktop process samples and the authorized OMP root's last reported status.
mod context;
mod popover;
#[cfg(test)]
mod tests;
mod usage;
use context::*;
pub(in crate::shell) use popover::popover;
use popover::*;
use usage::*;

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
    pub(super) return_ring: bool,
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
    s.live.is_client() && s.live.attached() && !s.show_approval && controls::active(s)
}
