//! 单对话宿主。锁只防止同一资料目录被重复打开，历史和会话租约归 OMP。
use crate::{catalog::Catalog, rpc};
use serde_json::json;
use std::env;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Component, Path, Prefix};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
#[path = "job.rs"]
mod job;

/// 只在当前窗口进程内标记消息来源。Windows PID 可在旧通道排空前被复用。
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Source(u64);

impl Source {
    pub(crate) fn next() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        Self(NEXT.fetch_add(1, Ordering::Relaxed))
    }
}

pub struct Host {
    pub(crate) source: Source,
    pub child: Child,
    pub pending: Option<rpc::Pending>,
    _job: job::Job,
    _writer: File,
}

impl Drop for Host {
    fn drop(&mut self) {
        // 正常关闭由调用方断开 RPC 并等待原生退出。启动中断等异常也不得留下写进程。
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn lock(home: &Path) -> io::Result<File> {
    let mut components = home.components();
    if !matches!(components.next(), Some(Component::Prefix(prefix)) if prefix.kind() == Prefix::Disk(b'D'))
        || !home.is_absolute()
        || home.file_name().is_none()
        || components.any(|part| part == Component::ParentDir)
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "请选择 D 盘独立资料目录",
        ));
    }
    fs::create_dir_all(home)?;
    if !home.symlink_metadata()?.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let marker = home.join(".omp-bot.lock");
    // OMP 和用户的独立资料目录也可能叫 agent。只接管空目录，保留锁文件作为后续启动的标识。
    if !marker.try_exists()? && home.read_dir()?.next().is_some() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "不能使用已有的其他资料目录",
        ));
    }
    let writer = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(marker)?;
    writer.try_lock()?;

    for subdir in ["agent", "workspace", "sessions", "tmp", "daemon"] {
        let path = home.join(subdir);
        fs::create_dir_all(&path)?;
        if !path.symlink_metadata()?.is_dir() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(writer)
}

fn profile(home: &Path, catalog: &Catalog, port: u16) -> io::Result<File> {
    let writer = lock(home)?;
    // 只向专用资料目录写入本机模型元数据。配置引用环境变量名，不保存密钥。
    let provider = json!({"providers": {"localtest": {
        "baseUrl": format!("http://127.0.0.1:{port}/v1"),
        "api": "openai-completions",
        "apiKey": "M0_LOCAL_KEY",
        "models": catalog.models()
    }}});
    fs::write(home.join("agent/models.yml"), provider.to_string())?;
    let settings = home.join("agent/config.yml");
    if !settings.try_exists()? {
        // Rune 不使用终端行内补全。避免空闲 predict 单元在窗口关闭后继续保活 15 分钟。
        fs::write(
            settings,
            r#"input:
  bareExitOnEmptySession: false
  continueShortcuts: []
spelling:
  autocomplete: "off"
composer:
  predictions: false
retry:
  enabled: false
  modelFallback: false
"#,
        )?;
    }
    Ok(writer)
}

/// 私有标准流只承载 TSP。父进程处理窗口事件，Bun 不继承桌面驱动或其他账户凭据。
pub fn start(
    bundle: &Path,
    home: &Path,
    key: &str,
    catalog: &Catalog,
    port: u16,
    resume: Option<&str>,
    approval: bool,
) -> io::Result<Host> {
    if key.trim().is_empty() || catalog.active.trim().is_empty() || port == 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "请检查本机模型配置",
        ));
    }
    let mut cmd = command(bundle)?;
    let writer = profile(home, catalog, port)?;
    if let Some(id) = resume {
        if !crate::sessions::valid(id) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        cmd.args(["--session-id", id]);
    } else {
        cmd.arg("--continue");
    }
    if approval {
        cmd.args(["--tools", "write", "--approval-mode", "always-ask"]);
    } else {
        cmd.arg("--no-tools");
    }
    cmd.arg("--model")
        .arg(format!("localtest/{}", catalog.active))
        .env("OMP_SKIP_SETUP", "1")
        .env("M0_LOCAL_KEY", key);
    launch(cmd, home, writer)
}

/// 空配置单独启动，不加载已有账户、模型或会话。
pub(crate) fn wizard(bundle: &Path, home: &Path, token: &str) -> io::Result<Host> {
    let mut cmd = command(bundle)?;
    cmd.arg("--no-tools").env("WIN_PROOF_WIZARD", token);
    let writer = lock(home)?;
    // 已显式声明的空清单不会触发 OMP 的本机自动探测，也不隐藏登录选择器中的供应商。
    let empty = json!({"headers": {}, "models": []});
    let config = json!({"providers": {"ollama": empty, "llama.cpp": empty, "lm-studio": empty}});
    File::create_new(home.join("agent/models.yml"))?.write_all(config.to_string().as_bytes())?;
    launch(cmd, home, writer)
}

fn command(bundle: &Path) -> io::Result<Command> {
    if env::var_os("WIN_PROOF_RPC_IO").is_some() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "桌面端不接受外部驱动管道",
        ));
    }
    let mut cmd = Command::new(bundle.join("bun.exe"));
    cmd.env_clear();
    for name in ["PATH", "SystemRoot", "COMSPEC", "PATHEXT"] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    cmd.arg(bundle.join("omp/node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"))
        .arg("--offline");
    Ok(cmd)
}

fn launch(mut cmd: Command, home: &Path, writer: File) -> io::Result<Host> {
    let (pipe, pending) = rpc::create()?;
    let tmp = home.join("tmp");
    cmd.arg("--session-dir")
        .arg(home.join("sessions"))
        .args([
            "--no-extensions",
            "--no-skills",
            "--no-context-files",
            "--no-prewalk",
            "--no-rules",
            "--no-lsp",
            "--no-title",
        ])
        .current_dir(home.join("workspace"))
        .env("HOME", home)
        .env("USERPROFILE", home)
        .env("APPDATA", home.join("roaming"))
        .env("LOCALAPPDATA", home.join("local"))
        .env("TEMP", &tmp)
        .env("TMP", &tmp)
        .env("TMPDIR", &tmp)
        .env("XDG_CACHE_HOME", &tmp)
        .env("BUN_INSTALL_CACHE_DIR", tmp.join("bun"))
        .env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", tmp.join("transpiler"))
        .env("PI_CODING_AGENT_DIR", home.join("agent"))
        .env("OMP_DAEMON_DIR", home.join("daemon"))
        .env("OMP_DAEMON_RESUME_LEASE_GRACE_MS", "50")
        .env("OMP_DAEMON_IDLE_GRACE_MS", "50")
        .env("TERM", "xterm-256color")
        .env("TERM_PROGRAM", "omp-bot")
        .env("M0_RPC_FD", pipe)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let (guard, child) = job::Job::spawn(&mut cmd)?;
    Ok(Host {
        source: Source::next(),
        child,
        pending: Some(pending),
        _job: guard,
        _writer: writer,
    })
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod tests;
