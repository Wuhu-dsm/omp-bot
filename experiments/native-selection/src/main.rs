//! Windows 无窗口验证入口。标准流仅传输 TSP，独立管道只查询本次宿主。

mod driver;
#[path = "../../../apps/desktop/src/rpc.rs"]
mod rpc;

use serde_json::{Value, json};
use std::env;
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::windows::{io::AsHandle, process::CommandExt};
use std::process::{self, Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

enum Event {
    Listed(File, Value),
    InputClosed(ChildStdin),
    OutputClosed,
}

fn trace(file: &mut File, event: Value) -> io::Result<()> {
    // 驱动在宿主尚未退出时就读取回执，整行一次写出。
    file.write_all(format!("{event}\n").as_bytes())?;
    file.flush()
}

fn relay(mut from: impl Read, mut to: impl Write, count: &AtomicU64) -> io::Result<()> {
    let mut buf = [0; 65536];
    loop {
        let n = from.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        to.write_all(&buf[..n])?;
        to.flush()?;
        count.fetch_add(n as u64, Ordering::Relaxed);
    }
}

// 一次实验只创建一个宿主。退出时无需等待仍在读取驱动输入的线程。
static TSP_IN: AtomicU64 = AtomicU64::new(0);
static TSP_OUT: AtomicU64 = AtomicU64::new(0);

fn drive(child: &mut Child, pipe: driver::Pending, log: &mut File) -> io::Result<ExitStatus> {
    let (tx, rx) = mpsc::channel();
    let input = tx.clone();
    let mut stdin = child.stdin.take().unwrap();
    thread::spawn(move || {
        let result = relay(io::stdin().lock(), &mut stdin, &TSP_IN);
        let _ = input.send(result.map(|()| Event::InputClosed(stdin)));
    });
    let output = tx.clone();
    let stdout = child.stdout.take().unwrap();
    thread::spawn(move || {
        let result = relay(stdout, io::stdout().lock(), &TSP_OUT);
        let _ = output.send(result.map(|()| Event::OutputClosed));
    });
    let pid = child.id();
    let handle = child.as_handle().try_clone_to_owned()?;
    thread::spawn(move || {
        let result = driver::list(pipe, pid, handle);
        let _ = tx.send(result.map(|(pipe, proof)| Event::Listed(pipe, proof)));
    });

    // 多根稳态采样需要跨越多段 60 秒静置期。断连后的退出时限不变。
    let seconds = env::var("WIN_PROOF_TIMEOUT_SECS")
        .ok()
        .map(|value| value.parse::<u32>().map_err(io::Error::other))
        .transpose()?
        .unwrap_or(90);
    let mut deadline = Instant::now() + Duration::from_secs(seconds.into());
    let mut rpc = None;
    let mut _held_input = None;
    let mut drained = false;
    loop {
        if drained && let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if Instant::now() >= deadline {
            return Err(io::Error::new(io::ErrorKind::TimedOut, "等待宿主退出超时"));
        }
        match rx.recv_timeout(Duration::from_millis(10)) {
            Ok(Ok(Event::Listed(pipe, proof))) => {
                trace(log, proof)?;
                rpc = Some(pipe);
            }
            Ok(Ok(Event::InputClosed(stdin))) => {
                // 保持子进程标准输入开启，单独证明断开 RPC 能触发原生退出。
                _held_input = Some(stdin);
                driver::disconnect(
                    rpc.take()
                        .ok_or_else(|| io::Error::other("查询完成前驱动已断开"))?,
                )?;
                trace(log, json!({"event":"disconnect"}))?;
                deadline = Instant::now() + Duration::from_secs(10);
            }
            Ok(Ok(Event::OutputClosed)) => drained = true,
            Ok(Err(error)) => return Err(error),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => thread::sleep(Duration::from_millis(10)),
        }
    }
}

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let bun = args
        .next()
        .ok_or_else(|| io::Error::other("缺少 Bun 绝对路径"))?;
    let path = env::var_os("WIN_PROOF_TRACE").ok_or_else(|| io::Error::other("缺少记录路径"))?;
    let mut log = OpenOptions::new().create(true).append(true).open(path)?;
    let (name, pipe) = driver::create()?;
    let rpc_env = if env::var_os("OMP_CONTROL_LEGACY_ENV").is_some() {
        "M0_RPC_FD"
    } else {
        "OMP_RPC_PIPE"
    };
    let mut child = Command::new(bun)
        .args(args)
        .env_remove("WIN_PROOF_TRACE")
        .env_remove("WIN_PROOF_TIMEOUT_SECS")
        .env_remove("WIN_PROOF_RPC_IO")
        .env_remove("OMP_CONTROL_LEGACY_ENV")
        .env(rpc_env, &name)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let spawn = json!({"event":"spawn","pid":child.id(),"pipe":name});
    let run = trace(&mut log, spawn).and_then(|()| drive(&mut child, pipe, &mut log));
    let mut forced = false;
    let status = match &run {
        Ok(status) => *status,
        Err(error) => {
            if child.try_wait()?.is_none() {
                child.kill()?;
                forced = true;
            }
            let status = child.wait()?;
            trace(
                &mut log,
                json!({"event":"error","message":error.to_string()}),
            )?;
            status
        }
    };
    let code = status.code().unwrap_or(1);
    trace(
        &mut log,
        json!({
            "event":"exit", "code":code, "forced":forced,
            "tsp_in":TSP_IN.load(Ordering::Relaxed),
            "tsp_out":TSP_OUT.load(Ordering::Relaxed)
        }),
    )?;
    run?;
    process::exit(code)
}
