//! 无配置入口只投影当前挂载的控件。引导跳转、登录和取消仍由同一个 OMP 处理。
use crate::{
    Event,
    bridge::Connection,
    connect, deliver, host,
    wire::{Wire, bound_header, packet},
};
use omp_protocol::{ipc::HostToUi, surface::malformed};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::ChildStdin,
    sync::mpsc::{Receiver, RecvTimeoutError, SyncSender},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
};

fn nonce() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    // 使用系统提供的随机源，缓冲区只在同步调用期间借出。
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        return Err(io::Error::other("无法获取启动凭证"));
    }
    Ok(format!("{:032x}", u128::from_le_bytes(bytes)))
}

/// 只移除本次独占创建的临时目录，绝不接管或清理 OMP_BOT_HOME。
struct Scratch(PathBuf);

impl Scratch {
    fn create() -> io::Result<Self> {
        let parent = env::var_os("OMP_BOT_TMP")
            .map(PathBuf::from)
            .unwrap_or_else(env::temp_dir);
        fs::create_dir_all(&parent)?;
        let path = parent.join(format!("omp-setup-{}", nonce()?));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        // Windows 可能在 Job 已结束后才释放 SQLite 和 Bun 缓存句柄。
        for _ in 0..20 {
            if fs::remove_dir_all(&self.0).is_ok() || !self.0.exists() {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
    }
}

struct Trial {
    rpc: Option<Connection>,
    input: ChildStdin,
    host: host::Host,
    // Rust 按字段声明顺序释放。子树及资料锁必须在临时目录之前释放。
    scratch: Scratch,
    update: Option<bool>,
    wire: Wire,
    token: String,
    grant: Value,
}

impl Trial {
    fn new(bundle: &Path, home: &Path, sender: &SyncSender<Event>) -> io::Result<Self> {
        let scratch = Scratch::create()?;
        let token = nonce()?;
        let mut host = host::wizard(bundle, home, &scratch.0, &token)?;
        connect(&mut host, sender.clone())?;
        Ok(Self {
            input: host.child.stdin.take().unwrap(),
            host,
            rpc: None,
            scratch,
            update: None,
            wire: Wire::default(),
            token,
            grant: Value::Null,
        })
    }

    fn receive(&mut self, event: Event, home: &Path) -> io::Result<bool> {
        if event.stale(self.host.source) {
            return Ok(false);
        }
        match event {
            Event::Output(_, bytes) => self.wire.feed(&bytes, &mut self.input),
            Event::Connected(_, result) => {
                let (pipe, identity) = result?;
                let mut rpc = Connection::new(pipe);
                let (grant, _) = rpc.grant()?;
                if grant["root"] != identity["root"] || grant["approval"] != "" {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                if let Some(auto) = self.update.take() {
                    host::save_update(home, &self.scratch.0, auto)?;
                }
                self.grant = grant;
                self.rpc = Some(rpc);
                self.token.clear();
                Ok(true)
            }
            Event::End(_) => Err(io::ErrorKind::BrokenPipe.into()),
            _ => Ok(false),
        }
    }

    fn press(&mut self, page: &Page, key: &str) -> io::Result<()> {
        let current = mounted(&self.wire, self.rpc.is_some()).ok_or_else(malformed)?;
        if &current != page {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        if let Some(rpc) = &mut self.rpc {
            // 用户看到页面时的授权必须仍然有效，不用新授权替换它。
            if rpc.grant()?.0 != self.grant {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            let (verb, payload) = match page.name {
                "ready" => (
                    "e",
                    json!({"ev":"send","sf":self.wire.surface().unwrap().id,
                    "id":page.node,"text":"/login"}),
                ),
                "login" => ("raw", json!("\u{1b}")),
                _ => return Err(malformed()),
            };
            let header = bound_header(verb, &self.grant).ok_or_else(malformed)?;
            packet(&mut self.input, &header, &payload)
        } else {
            // OMP 欢迎页会自动切换。此时投递 Enter 可能命中新挂载的供应商确认。
            if page.name == "start" {
                return Ok(());
            }
            if page.can_choose(key) {
                packet(
                    &mut self.input,
                    &format!("e;wizard={}", self.token),
                    &json!({"ev":"activate","sf":page.surface,"id":page.node,
                    "item":format!("{}/{key}",page.node)}),
                )?;
                self.update = Some(key == "auto");
                self.token.clear();
                return Ok(());
            }
            if key != "skip" || !matches!(page.name, "providers" | "model" | "updates") {
                return Err(malformed());
            }
            packet(
                &mut self.input,
                &format!("setup;wizard={}", self.token),
                &json!("\x1b"),
            )
        }
    }
}

#[derive(Default, Eq, PartialEq)]
struct Page {
    name: &'static str,
    surface: String,
    node: String,
    names: Vec<String>,
    selected: Option<String>,
    progress: Option<(usize, usize)>,
}

impl Page {
    fn can_choose(&self, key: &str) -> bool {
        self.name == "updates"
            && matches!(key, "auto" | "notify")
            && self.names == ["auto", "notify"]
            && matches!(self.selected.as_deref(), Some("auto" | "notify"))
    }

    fn new(name: &'static str) -> Self {
        Self {
            name,
            ..Self::default()
        }
    }

    fn show(&self, ui: &mut impl Write, rev: &mut u64) -> io::Result<()> {
        *rev += 1;
        let message = HostToUi::Setup {
            page: self.name.into(),
            rev: *rev,
            names: self.names.clone(),
            can_login: (self.name == "ready").then(|| !self.node.is_empty()),
            selected: self.selected.clone(),
            step: self.progress.map(|(step, _)| step),
            steps: self.progress.map(|(_, steps)| steps),
        };
        deliver(ui, &message)
    }
}

fn mounted(wire: &Wire, connected: bool) -> Option<Page> {
    let surface = wire.surface().filter(|s| !s.suspended)?;
    if connected == wire.in_setup() {
        return None;
    }
    let rows = || surface.nodes.values().map(|n| &n.data);
    let picker = rows().find(|n| n["k"] == "picker");
    let (name, node) = if let Some(picker) = picker {
        let action = |id: &str| {
            picker["p"]["actions"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v["id"] == id))
        };
        let name = match picker["p"]["noun"].as_str()? {
            "providers" if connected && action("close") => "login",
            "providers" if !connected && action("skip") => "providers",
            "models" if !connected && action("skip") => "model",
            _ => return None,
        };
        (name, picker)
    } else if connected {
        (
            "ready",
            rows().find(|n| n["k"] == "editor" && n["p"]["sendable"] == true)?,
        )
    } else {
        let role = |id: &str| rows().find(|n| n["p"]["role"] == id);
        if let Some(splash) = role("omp.setup.splash") {
            ("start", splash)
        } else {
            let updates = role("omp.setup.updates")?;
            let select =
                rows().find(|n| n["p"]["role"] == "omp.select" && n["parent"] == updates["id"])?;
            let list = surface
                .nodes
                .values()
                .find(|n| n.data["p"]["role"] == "omp.setup.auto-update")
                .or_else(|| surface.nodes.get("main/0/scene/body:auto-update/0/1/list"))?;
            if list.data["k"] != "list"
                || list.data["parent"] != select["id"]
                || !surface.interactive(list)
            {
                return None;
            }
            ("updates", &list.data)
        }
    };
    let mut names: Vec<String> = node["p"]["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["label"].as_str())
        .filter(|label| {
            !label.is_empty() && label.len() <= 160 && !label.contains(char::is_control)
        })
        .map(str::to_owned)
        .collect();
    let mut selected = None;
    if name == "updates" {
        names.clear();
        let children = surface.rows();
        let mut items = children.iter().filter(|n| n["parent"] == node["id"]);
        for key in ["auto", "notify"] {
            let item = items.next()?;
            let id = format!("{}/{key}", node["id"].as_str()?);
            if item["id"] != id
                || item["k"] != "item"
                || !surface.interactive(surface.nodes.get(&id)?)
            {
                return None;
            }
            names.push(key.into());
            if node["p"]["selected"] == id {
                selected = Some(key.into());
            }
        }
        if items.next().is_some() || selected.is_none() {
            return None;
        }
    }
    // StepMark 只在第二步起绘制前导线。实际步数取决于原生场景筛选。
    let progress = || {
        let strip = rows().find(|n| n["p"]["role"] == "omp.setup.steps")?;
        let mut step = 1;
        let mut steps = 1;
        for line in rows().filter(|n| {
            n["parent"] == strip["id"]
                && n["k"] == "rule"
                && n["p"]["role"] == "omp.setup.step.line"
        }) {
            match line["p"]["tone"].as_str()? {
                "success" => step += 1,
                "muted" => (),
                _ => return None,
            }
            steps += 1;
        }
        (steps > 1).then_some((step, steps))
    };
    Some(Page {
        name,
        surface: surface.id.clone(),
        node: node["id"].as_str()?.into(),
        names,
        selected,
        progress: if matches!(name, "providers" | "model" | "updates") {
            progress()
        } else {
            None
        },
    })
}

/// 窗口不能转发原始按键、提供商、路径或命令。只有 connect 能带一次性密钥。
fn action<'a>(intent: &'a Value, rev: u64, page: &Page) -> Option<&'a str> {
    let event = &intent["event"];
    let key = event["key"].as_str()?;
    if intent["kind"] != "intent"
        || intent["window"] != "main"
        || event["ev"] != "setup"
        || event["rev"].as_u64() != Some(rev)
        || event.as_object()?.len() != if key == "connect" { 4 } else { 3 }
    {
        return None;
    }
    let allowed = match key {
        "begin" | "connect" => matches!(page.name, "notice" | "ready"),
        "start" => page.name == "start",
        "auto" | "notify" => page.can_choose(key),
        "skip" => matches!(page.name, "providers" | "model" | "updates"),
        "login" => page.name == "ready" && !page.node.is_empty(),
        "cancel" => page.name != "notice" && (page.name != "ready" || !page.node.is_empty()),
        _ => false,
    };
    allowed.then_some(key)
}

pub(crate) fn configure(
    dir: &Path,
    home: &Path,
    events: &Receiver<Event>,
    sender: &SyncSender<Event>,
    ui: &mut impl Write,
    model: &str,
    port: u16,
) -> io::Result<Option<String>> {
    deliver(
        ui,
        &HostToUi::Notice {
            text: "请输入本机模型密钥，或设置 OMP_BOT_API_KEY 后重新打开。".into(),
            readonly: true,
            setup: Some(true),
            rev: Some(0),
            port: Some(port),
            model: Some(model.into()),
            recover: None,
        },
    )?;
    let mut rev = 0;
    let mut page = Page::new("notice");
    let mut trial: Option<Trial> = None;
    let mut loading = Instant::now();
    let mut submitted = "";
    loop {
        if page.name == "loading" && loading.elapsed() > Duration::from_secs(90) {
            return Err(io::ErrorKind::TimedOut.into());
        }
        match events.recv_timeout(Duration::from_millis(250)) {
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) | Ok(Event::Closed) => return Ok(None),
            Ok(Event::Intent(mut intent)) => {
                let Some(key) = action(&intent, rev, &page) else {
                    continue;
                };
                match key {
                    "connect" => {
                        if let Value::String(key) = intent["event"]["secret"].take()
                            && !key.trim().is_empty()
                            && !key.contains(char::is_control)
                        {
                            return Ok(Some(key));
                        }
                        continue;
                    }
                    "begin" => {
                        trial = None;
                        submitted = "";
                    }
                    "cancel" if page.name != "login" => {
                        trial = None;
                        page = Page::new("ready");
                        page.show(ui, &mut rev)?;
                        continue;
                    }
                    _ => {
                        let Some(active) = trial.as_mut() else {
                            continue;
                        };
                        active.press(&page, key)?;
                        submitted = page.name;
                    }
                }
                page = Page::new("loading");
                loading = Instant::now();
                page.show(ui, &mut rev)?;
                if trial.is_none() {
                    trial = Some(Trial::new(dir, home, sender)?);
                }
            }
            Ok(event) => {
                let Some(active) = trial.as_mut() else {
                    continue;
                };
                if !active.receive(event, home)? {
                    continue;
                }
                let next = mounted(&active.wire, active.rpc.is_some())
                    .unwrap_or_else(|| Page::new("loading"));
                if next != page && next.name != submitted {
                    if next.name == "loading" {
                        loading = Instant::now();
                    }
                    submitted = "";
                    page = next;
                    page.show(ui, &mut rev)?;
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "startup_tests.rs"]
mod tests;
