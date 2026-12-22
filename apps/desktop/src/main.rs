//! 桌面入口持有子进程，Rune 只接收显示数据和本窗口的输入授权。
#![windows_subsystem = "windows"]
mod attachments;
mod bridge;
mod catalog;
mod host;
mod metrics;
mod rpc;
mod sessions;
mod startup;
mod stderr;
mod wire;

use omp_protocol::ipc::{
    HostToUi, MAX_IPC_LINE_BYTES, UiToHost, read_bounded_line, write_json_line,
};
use serde_json::Value;
use std::env;
use std::fs::File;
use std::io::{self, BufReader, Read, Write};
use std::os::windows::{io::AsHandle, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

const MAX_CONSECUTIVE_RECONNECTS: u32 = 3;
const DEFAULT_MODEL: &str = "cn:deepseek-v4-flash";
const BUILTIN_MODELS: &str = r#"[{"id":"cn:deepseek-v4-flash","input":["text"]},{"id":"cn:minimax-m4","input":["text","image"]}]"#;

fn resolve_catalog(
    configured_model: Option<&str>,
    configured_models: Option<&str>,
) -> io::Result<catalog::Catalog> {
    let model = configured_model.unwrap_or(DEFAULT_MODEL);
    let models = match configured_models {
        Some(value) => Some(value),
        None if matches!(model, "cn:deepseek-v4-flash" | "cn:minimax-m4") => Some(BUILTIN_MODELS),
        None => None,
    };
    catalog::Catalog::new(model, models)
}

enum Event {
    Intent(Value),
    Closed,
    Output(host::Source, Vec<u8>),
    End(host::Source),
    Connected(host::Source, io::Result<(File, Value)>),
}

impl Event {
    fn stale(&self, current: host::Source) -> bool {
        match self {
            Self::Output(source, _) | Self::End(source) | Self::Connected(source, _) => {
                *source != current
            }
            Self::Intent(_) | Self::Closed => false,
        }
    }
}

fn deliver(out: &mut impl Write, message: &HostToUi) -> io::Result<()> {
    write_json_line(out, message)
}

fn default_home() -> PathBuf {
    env::var_os("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("omp-bot/profile"))
        .unwrap_or_else(|| env::temp_dir().join("omp-bot/profile"))
}

fn should_reconnect(
    kind: io::ErrorKind,
    has_root: bool,
    healthy: bool,
    consecutive: &mut u32,
) -> bool {
    if !has_root
        || !matches!(
            kind,
            io::ErrorKind::TimedOut | io::ErrorKind::BrokenPipe | io::ErrorKind::UnexpectedEof
        )
    {
        return false;
    }
    if healthy {
        *consecutive = 0;
    }
    if *consecutive >= MAX_CONSECUTIVE_RECONNECTS {
        return false;
    }
    *consecutive += 1;
    true
}

fn window(dir: &Path, sender: SyncSender<Event>) -> io::Result<(Child, stderr::StderrTail)> {
    let mut command = Command::new(dir.join("rune-bin/rune-window.exe"));
    let temp = env::temp_dir();
    command
        .arg("--native")
        .current_dir(dir)
        .env_clear()
        // 驱动读取 ProgramData，输入法还会展开 %SystemDrive%\ProgramData。缺失时会写入当前目录。
        .env("ProgramData", &temp)
        .env("SystemDrive", temp)
        .env("OMP_CLIENT", "1");
    // 窗口无需模型环境或用户的提供商配置。仅离屏构建读取 OMP_HEADLESS。
    for key in [
        "SystemRoot",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "OMP_HEADLESS",
    ] {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let output = child.stdout.take().unwrap();
    let tail = stderr::StderrTail::spawn(child.stderr.take().unwrap(), None);
    let diag_tail = tail.clone();
    thread::spawn(move || {
        let mut reader = BufReader::new(output);
        while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_IPC_LINE_BYTES) {
            let Ok(message) = serde_json::from_str::<UiToHost>(&line) else {
                eprintln!("rune-window sent malformed IPC frame");
                break;
            };
            match message {
                UiToHost::Closed { .. } => break,
                UiToHost::Error { message, .. } => {
                    let clean = stderr::sanitize(message.as_deref().unwrap_or("unknown"), None);
                    eprintln!("rune-window error: {clean}");
                }
                UiToHost::Intent { .. } => {
                    if let Ok(event) = serde_json::to_value(message)
                        && sender.send(Event::Intent(event)).is_err()
                    {
                        return;
                    }
                }
                UiToHost::Applied { .. } | UiToHost::Loaded { .. } => {}
            }
        }
        let summary = diag_tail.summary();
        if !summary.is_empty() {
            eprintln!("rune-window stderr tail: {summary}");
        }
        let _ = sender.send(Event::Closed);
    });
    Ok((child, tail))
}

fn connect(host: &mut host::Host, sender: SyncSender<Event>) -> io::Result<()> {
    let mut output = host.child.stdout.take().unwrap();
    let pid = host.child.id();
    let source = host.source;
    let handle = host.child.as_handle().try_clone_to_owned()?;
    let pipe = host.pending.take().unwrap();
    let rpc = sender.clone();
    // 首帧握手早于 RPC 就绪。两条流都要从进程启动时开始排空。
    thread::spawn(move || {
        let _ = rpc.send(Event::Connected(source, rpc::list(pipe, pid, handle)));
    });
    thread::spawn(move || {
        let mut buf = vec![0; 65536];
        while let Ok(n) = output.read(&mut buf) {
            if n == 0
                || sender
                    .send(Event::Output(source, buf[..n].to_vec()))
                    .is_err()
            {
                break;
            }
        }
        let _ = sender.send(Event::End(source));
    });
    Ok(())
}

fn run(
    dir: &Path,
    events: &Receiver<Event>,
    sender: SyncSender<Event>,
    ui: &mut ChildStdin,
) -> io::Result<()> {
    let home = env::var_os("OMP_BOT_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(default_home);
    let configured_model = env::var("OMP_BOT_MODEL").ok();
    let configured_models = env::var("OMP_BOT_MODELS").ok();
    let mut catalog = resolve_catalog(configured_model.as_deref(), configured_models.as_deref())?;
    let model = catalog.active.clone();
    let port = env::var("OMP_BOT_PORT")
        .unwrap_or_else(|_| "7863".into())
        .parse::<u16>()
        .ok()
        .filter(|p| *p != 0)
        .ok_or(io::ErrorKind::InvalidInput)?;
    let key = match env::var("OMP_BOT_API_KEY") {
        Ok(key) if !key.trim().is_empty() => key,
        _ => match startup::configure(dir, &home, events, &sender, ui, &model, port)? {
            Some(key) => key,
            None => return Ok(()),
        },
    };
    let approval = env::var("OMP_BOT_APPROVAL").as_deref() == Ok("write");
    let mut resume: Option<String> = None;
    let mut checkpoint = None;
    let mut resume_files = None;
    let mut consecutive_reconnects = 0u32;
    loop {
        let mut host = host::start(
            dir,
            &home,
            &key,
            &catalog,
            port,
            resume.as_deref(),
            approval,
        )?;
        connect(&mut host, sender.clone())?;
        let mut bridge = bridge::Bridge::new(&home, &catalog, approval);
        if let Some(root) = &resume {
            bridge.recovered = Some(sessions::recovery(&home, root, checkpoint.as_ref()));
        }
        let result = serve(
            events,
            ui,
            &mut host,
            &mut bridge,
            resume.as_deref(),
            resume_files.take(),
        );
        if result.is_err() {
            let summary = host.stderr_summary();
            if !summary.is_empty() {
                eprintln!("omp stderr tail: {summary}");
            }
        }
        match result {
            Err(ref e)
                if should_reconnect(
                    e.kind(),
                    bridge.root().is_some(),
                    bridge.was_healthy(),
                    &mut consecutive_reconnects,
                ) =>
            {
                // 仅重建原根的读取通道，丢弃所有未结算调用。旧宿主释放资料锁后才能启动替代进程。
                resume = bridge.root().map(str::to_owned);
                resume_files = Some(bridge.take_rechecked_files());
                checkpoint = bridge.checkpoint.take();
                catalog.active = bridge.model().to_owned();
                deliver(
                    ui,
                    &HostToUi::notice(
                        "连接已断开。正在核对原会话，消息不会自动重发。",
                        true,
                    ),
                )?;
            }
            _ => return result,
        }
    }
}

fn serve(
    events: &Receiver<Event>,
    ui: &mut ChildStdin,
    host: &mut host::Host,
    bridge: &mut bridge::Bridge<'_>,
    resume: Option<&str>,
    mut resume_files: Option<attachments::Files>,
) -> io::Result<()> {
    let mut input = host.child.stdin.take().unwrap();
    let start = Instant::now();
    loop {
        match events.recv_timeout(Duration::from_millis(250)) {
            Ok(event) if event.stale(host.source) => continue,
            Ok(Event::Connected(_, result)) => {
                let (pipe, identity) = result?;
                if let Some(root) = resume
                    && identity["root"].as_str() == Some(root)
                    && let Some(files) = resume_files.take()
                {
                    bridge.restore_files(files);
                }
                bridge.connect(pipe, &identity, resume, ui)?;
            }
            Ok(Event::Output(_, bytes)) => bridge.feed(&bytes, &mut input, ui)?,
            Ok(Event::Intent(intent)) if intent["event"]["ev"] != "setup" => {
                bridge.send(&intent, &mut input, ui)?
            }
            Ok(Event::Closed) => break,
            Ok(Event::End(_)) => return Err(io::ErrorKind::BrokenPipe.into()),
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => bridge.poll(&mut input, ui)?,
            Ok(Event::Intent(_)) => {} // 配置完成后不再接受引导输入。
        }
        if bridge.exiting() {
            break;
        }
        if !bridge.connected() && start.elapsed() > Duration::from_secs(90) {
            return Err(io::ErrorKind::TimedOut.into());
        }
    }
    if !bridge.connected() {
        return Ok(());
    }
    // 从这里开始只等待用户已请求的退出。不得因收尾时断流再建宿主。
    let deadline = Instant::now() + Duration::from_secs(15);
    if let Err(error) = bridge.close(&mut input) {
        return Err(io::Error::other(error));
    }
    while Instant::now() < deadline {
        if let Some(status) = host.child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::other("OMP 退出失败"))
            };
        }
        if let Ok(Event::Output(source, bytes)) = events.recv_timeout(Duration::from_millis(30))
            && source == host.source
        {
            let _ = bridge.drain(&bytes, &mut input);
        }
    }
    Err(io::Error::other("OMP 未在期限内退出"))
}

fn main() -> io::Result<()> {
    let path = env::current_exe()?;
    let dir = path.parent().unwrap();
    let (sender, events) = mpsc::sync_channel(64);
    let (mut child, ui_stderr) = window(dir, sender.clone())?;
    let mut ui = child.stdin.take().unwrap();
    let result = run(dir, &events, sender, &mut ui);
    if let Err(ref err) = result {
        let message = match err.kind() {
            io::ErrorKind::WouldBlock => "此会话已打开，请回到原窗口。",
            io::ErrorKind::InvalidInput => "请检查本机模型、端口及资料目录设置。",
            io::ErrorKind::TimedOut => "等待 OMP 超时，重开后请先核对历史。",
            io::ErrorKind::InvalidData
                if err.get_ref().is_some_and(|e| e.is::<host::BundleError>()) =>
            {
                host::BUNDLE_ERROR
            }
            _ => "OMP 连接已断开，请重新打开并核对历史。消息不会自动重发。",
        };
        if deliver(&mut ui, &HostToUi::notice(message, true)).is_ok() {
            while let Ok(event) = events.recv() {
                if matches!(event, Event::Closed) {
                    break;
                }
            }
        }
    }
    let _ = deliver(&mut ui, &HostToUi::quit());
    drop(ui);
    let status = child.wait()?;
    if !status.success() {
        let summary = ui_stderr.summary();
        if !summary.is_empty() {
            eprintln!("rune-window exited ({status}): {summary}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnect_is_bounded_and_resets_after_healthy_session() {
        let mut count = 0;
        assert!(should_reconnect(io::ErrorKind::BrokenPipe, true, false, &mut count));
        assert!(should_reconnect(io::ErrorKind::TimedOut, true, false, &mut count));
        assert!(should_reconnect(io::ErrorKind::UnexpectedEof, true, false, &mut count));
        assert_eq!(count, 3);
        assert!(!should_reconnect(io::ErrorKind::BrokenPipe, true, false, &mut count));
        // 健康运行后清零计数。
        assert!(should_reconnect(io::ErrorKind::BrokenPipe, true, true, &mut count));
        assert_eq!(count, 1);
        assert!(!should_reconnect(io::ErrorKind::PermissionDenied, true, true, &mut count));
        assert!(!should_reconnect(io::ErrorKind::BrokenPipe, false, true, &mut count));
    }

    #[test]
    fn builtin_models_enable_switching_and_multimodal_minimax() -> io::Result<()> {
        let mut default = resolve_catalog(None, None)?;
        assert_eq!(default.active, "cn:deepseek-v4-flash");
        assert_eq!(default.ids, ["cn:deepseek-v4-flash", "cn:minimax-m4"]);
        assert!(!default.pictures());
        default.active = "cn:minimax-m4".into();
        assert!(default.pictures());
        assert_eq!(
            default.models()[1]["input"],
            serde_json::json!(["text", "image"])
        );

        let minimax_first = resolve_catalog(Some("cn:minimax-m4"), None)?;
        assert_eq!(minimax_first.active, "cn:minimax-m4");
        assert_eq!(minimax_first.ids, ["cn:minimax-m4", "cn:deepseek-v4-flash"]);
        assert!(minimax_first.pictures());

        let deepseek_first = resolve_catalog(Some("cn:deepseek-v4-flash"), None)?;
        assert_eq!(deepseek_first.active, "cn:deepseek-v4-flash");
        assert_eq!(
            deepseek_first.ids,
            ["cn:deepseek-v4-flash", "cn:minimax-m4"]
        );
        assert!(!deepseek_first.pictures());

        let custom = resolve_catalog(Some("fake-model"), None)?;
        assert_eq!(custom.active, "fake-model");
        assert_eq!(custom.ids, ["fake-model"]);
        assert!(!custom.pictures());

        let overridden = resolve_catalog(
            Some("cn:minimax-m4"),
            Some(r#"[{"id":"cn:minimax-m4","input":["text"]}]"#),
        )?;
        assert_eq!(overridden.ids, ["cn:minimax-m4"]);
        assert!(!overridden.pictures());

        assert!(resolve_catalog(None, Some("not json")).is_err());
        assert!(resolve_catalog(Some(""), None).is_err());
        Ok(())
    }
}
