//! 桌面入口持有子进程，Rune 只接收显示数据和本窗口的输入授权。
#![windows_subsystem = "windows"]
mod attachments;
mod bridge;
mod catalog;
mod host;
mod metrics;
mod rpc;
mod sessions;
mod surface;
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
    Output(u32, Vec<u8>),
    End(u32),
    Connected(u32, io::Result<(File, Value)>),
}

fn deliver(out: &mut impl Write, message: &Value) -> io::Result<()> {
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
        let _ = rpc.send(Event::Connected(pid, rpc::list(pipe, pid, handle)));
    });
    thread::spawn(move || {
        let mut buf = vec![0; 65536];
        while let Ok(n) = output.read(&mut buf) {
            if n == 0 || sender.send(Event::Output(pid, buf[..n].to_vec())).is_err() {
                break;
            }
        }
        let _ = sender.send(Event::End(pid));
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
    let mut catalog = catalog::Catalog::new(&model, env::var("OMP_BOT_MODELS").ok().as_deref())?;
    let port = env::var("OMP_BOT_PORT")
        .unwrap_or_else(|_| "7863".into())
        .parse()
        .map_err(|_| io::ErrorKind::InvalidInput)?;
    let approval = env::var("OMP_BOT_APPROVAL").as_deref() == Ok("write");
    let mut resume: Option<String> = None;
    let mut checkpoint = None;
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
        let result = serve(events, ui, &mut host, &mut bridge, resume.as_deref());
        match result {
            Err(ref e)
                if (resume.is_none() || bridge.checkpoint.is_some())
                    && bridge.root().is_some()
                    && matches!(
                        e.kind(),
                        io::ErrorKind::TimedOut
                            | io::ErrorKind::BrokenPipe
                            | io::ErrorKind::UnexpectedEof
                    ) =>
            {
                // 仅重建原根的读取通道，丢弃所有未结算调用。旧宿主释放资料锁后才能启动替代进程。
                resume = bridge.root().map(str::to_owned);
                checkpoint = bridge.checkpoint.take();
                catalog.active = bridge.model().to_owned();
                deliver(
                    ui,
                    &json!({"op":"notice","text":"连接已断开。正在核对原会话，消息不会自动重发。","readonly":true}),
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
) -> io::Result<()> {
    let mut input = host.child.stdin.take().unwrap();
    let pid = host.child.id();
    let start = Instant::now();
    loop {
        match events.recv_timeout(Duration::from_millis(250)) {
            Ok(Event::Connected(source, result)) if source == pid => {
                let (pipe, identity) = result?;
                bridge.connect(pipe, &identity, resume, ui)?;
            }
            Ok(Event::Output(source, bytes)) if source == pid => {
                bridge.feed(&bytes, &mut input, ui)?
            }
            Ok(Event::Intent(intent)) => bridge.send(&intent, &mut input, ui)?,
            Ok(Event::Closed) => break,
            Ok(Event::End(source)) if source == pid => return Err(io::ErrorKind::BrokenPipe.into()),
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => bridge.poll(ui)?,
            _ => {} // 上次连接迟到的输出无权作用于新宿主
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
            && source == pid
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
