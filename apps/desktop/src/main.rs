//! 桌面入口持有子进程，Rune 只接收显示数据和本窗口的输入授权。
#![windows_subsystem = "windows"]
mod bridge;
mod host;
#[path = "../../../experiments/native-selection/src/rpc.rs"]
mod rpc;
mod wire;

use serde_json::{Value, json};
use std::env;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::windows::{io::AsHandle, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

enum Event {
    Intent(Value),
    Closed,
    Output(Vec<u8>),
    End,
    Connected(io::Result<(File, Value)>),
}

fn deliver(out: &mut ChildStdin, message: &Value) -> io::Result<()> {
    writeln!(out, "{message}")
}

fn window(dir: &Path, sender: SyncSender<Event>) -> io::Result<Child> {
    let mut command = Command::new(dir.join("rune-bin/rune-window.exe"));
    command
        .arg("--native")
        .current_dir(dir)
        .env_clear()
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
        .stderr(Stdio::null())
        .spawn()?;
    let output = child.stdout.take().unwrap();
    thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let Ok(event) = serde_json::from_str::<Value>(&line) else {
                break;
            };
            if event["kind"] == "closed" {
                break;
            }
            if event["kind"] == "intent" && sender.send(Event::Intent(event)).is_err() {
                return;
            }
        }
        let _ = sender.send(Event::Closed);
    });
    Ok(child)
}

fn connect(host: &mut host::Host, sender: SyncSender<Event>) -> io::Result<()> {
    let mut output = host.child.stdout.take().unwrap();
    let pid = host.child.id();
    let handle = host.child.as_handle().try_clone_to_owned()?;
    let pipe = host.pending.take().unwrap();
    let rpc = sender.clone();
    // 首帧握手早于 RPC 就绪。两条流都要从进程启动时开始排空。
    thread::spawn(move || {
        let _ = rpc.send(Event::Connected(rpc::list(pipe, pid, handle)));
    });
    thread::spawn(move || {
        let mut buf = vec![0; 65536];
        while let Ok(n) = output.read(&mut buf) {
            if n == 0 || sender.send(Event::Output(buf[..n].to_vec())).is_err() {
                break;
            }
        }
        let _ = sender.send(Event::End);
    });
    Ok(())
}

fn run(
    dir: &Path,
    events: &Receiver<Event>,
    sender: SyncSender<Event>,
    ui: &mut ChildStdin,
) -> io::Result<()> {
    let key = env::var("OMP_BOT_API_KEY").unwrap_or_default();
    if key.trim().is_empty() {
        return Err(io::ErrorKind::NotFound.into());
    }
    let home = env::var_os("OMP_BOT_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"D:\Codex\work\omp-bot\profile"));
    let model = env::var("OMP_BOT_MODEL").unwrap_or_else(|_| "cn:deepseek-v4-flash".into());
    let port = env::var("OMP_BOT_PORT")
        .unwrap_or_else(|_| "7863".into())
        .parse()
        .map_err(|_| io::ErrorKind::InvalidInput)?;
    let mut host = host::start(dir, &home, &key, &model, port)?;
    connect(&mut host, sender)?;
    let mut input = host.child.stdin.take().unwrap();
    let mut bridge = bridge::Bridge::default();
    let start = Instant::now();
    loop {
        match events.recv_timeout(Duration::from_millis(250)) {
            Ok(Event::Connected(result)) => {
                let (pipe, identity) = result?;
                bridge.connect(pipe, &identity, ui)?;
            }
            Ok(Event::Output(bytes)) => bridge.feed(&bytes, &mut input, ui)?,
            Ok(Event::Intent(intent)) => bridge.send(&intent, &mut input, ui)?,
            Ok(Event::Closed) => break,
            Ok(Event::End) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if !bridge.connected() && start.elapsed() > Duration::from_secs(90) {
            return Err(io::ErrorKind::TimedOut.into());
        }
    }
    if !bridge.connected() {
        return Ok(());
    }
    // 关闭 RPC 触发 OMP 自身的 requestShutdown。保留输入与帧确认直至宿主完成落盘。
    bridge.close(&mut input)?;
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        if let Some(status) = host.child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::ErrorKind::BrokenPipe.into())
            };
        }
        if let Ok(Event::Output(bytes)) = events.recv_timeout(Duration::from_millis(30)) {
            let _ = bridge.feed(&bytes, &mut input, ui);
        }
    }
    Err(io::ErrorKind::TimedOut.into())
}

fn main() -> io::Result<()> {
    let path = env::current_exe()?;
    let dir = path.parent().unwrap();
    let (sender, events) = mpsc::sync_channel(64);
    let mut child = window(dir, sender.clone())?;
    let mut ui = child.stdin.take().unwrap();
    let result = run(dir, &events, sender, &mut ui);
    if let Err(ref err) = result {
        let message = match err.kind() {
            io::ErrorKind::NotFound
                if env::var("OMP_BOT_API_KEY")
                    .unwrap_or_default()
                    .trim()
                    .is_empty() =>
            {
                "请设置本机模型密钥 OMP_BOT_API_KEY 后重新打开。"
            }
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
        if deliver(
            &mut ui,
            &json!({"op":"notice","text":message,"readonly":true}),
        )
        .is_ok()
        {
            while let Ok(event) = events.recv() {
                if matches!(event, Event::Closed) {
                    break;
                }
            }
        }
    }
    let _ = deliver(&mut ui, &json!({"op":"quit"}));
    drop(ui);
    child.wait()?;
    Ok(())
}
