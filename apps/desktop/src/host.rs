//! 单对话宿主。锁只防止同一资料目录被重复打开，历史和会话租约归 OMP。
use crate::rpc;
use serde_json::json;
use std::env;
use std::fs::{self, File};
use std::io;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, Prefix};
use std::process::{Child, Command, Stdio};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

pub struct Host {
    pub child: Child,
    pub pending: Option<rpc::Pending>,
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

fn profile(home: &Path, model: &str, port: u16) -> io::Result<File> {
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
        fs::create_dir_all(home.join(subdir))?;
    }
    // 只向专用资料目录写入本机模型元数据。配置引用环境变量名，不保存密钥。
    let provider = json!({"providers": {"localtest": {
        "baseUrl": format!("http://127.0.0.1:{port}/v1"),
        "api": "openai-completions",
        "apiKey": "M0_LOCAL_KEY",
        "models": [{"id": model, "name": "Rune", "reasoning": false}]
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
pub fn start(bundle: &Path, home: &Path, key: &str, model: &str, port: u16) -> io::Result<Host> {
    if key.trim().is_empty() || model.trim().is_empty() || port == 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "请检查本机模型配置",
        ));
    }
    if env::var_os("WIN_PROOF_RPC_IO").is_some() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "桌面端不接受外部驱动管道",
        ));
    }
    let writer = profile(home, model, port)?;
    let (pipe, pending) = rpc::create()?;
    let tmp = home.join("tmp");
    let mut cmd = Command::new(bundle.join("bun.exe"));
    cmd.env_clear();
    for name in ["PATH", "SystemRoot", "COMSPEC", "PATHEXT"] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    let child = cmd
        .arg(bundle.join("omp/node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"))
        .args(["--offline", "--continue", "--session-dir"])
        .arg(home.join("sessions"))
        .arg("--model")
        .arg(format!("localtest/{model}"))
        .args([
            "--no-tools",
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
        .env("OMP_SKIP_SETUP", "1")
        .env("TERM", "xterm-256color")
        .env("TERM_PROGRAM", "omp-bot")
        .env("M0_LOCAL_KEY", key)
        .env("M0_RPC_FD", pipe)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(Host {
        child,
        pending: Some(pending),
        _writer: writer,
    })
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod tests;
