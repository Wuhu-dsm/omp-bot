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

pub const BUNDLE_ERROR: &str = "OMP 预打包入口缺失或损坏，请重新安装客户端。";

#[derive(Debug)]
pub struct BundleError;

impl std::fmt::Display for BundleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(BUNDLE_ERROR)
    }
}

impl std::error::Error for BundleError {}

fn digest(path: &Path) -> io::Result<String> {
    use std::io::Read;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Security::Cryptography::{
        BCRYPT_SHA256_ALG_HANDLE, BCryptCreateHash, BCryptDestroyHash, BCryptFinishHash,
        BCryptHashData,
    };
    let mut file = File::open(path)?;
    let mut handle = null_mut();
    let mut buf = vec![0u8; 256 * 1024];
    let mut hash = [0u8; 32];
    // Windows 10+ SHA-256 伪句柄。分块读取，避免启动时把整个可执行文件复制到堆。
    unsafe {
        if BCryptCreateHash(
            BCRYPT_SHA256_ALG_HANDLE,
            &mut handle,
            null_mut(),
            0,
            null(),
            0,
            0,
        ) != 0
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let result = loop {
            match file.read(&mut buf) {
                Err(e) => break Err(e),
                Ok(0) => break Ok(BCryptFinishHash(handle, hash.as_mut_ptr(), 32, 0)),
                Ok(n) if BCryptHashData(handle, buf.as_ptr(), n as u32, 0) != 0 => {
                    break Err(io::ErrorKind::InvalidData.into());
                }
                _ => {}
            }
        };
        BCryptDestroyHash(handle);
        if result? != 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(hash.iter().map(|b| format!("{b:02x}")).collect())
}

fn verify_bundle(bundle: &Path) -> io::Result<()> {
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(bundle.join("desktop.json"))?)?;
    for name in ["omp/omp.exe", "omp/19.8.4/pi_natives.win32-x64.node"] {
        if manifest["files"][name] != digest(&bundle.join(name))? {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(())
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
    verify_bundle(bundle).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, BundleError))?;
    let writer = profile(home, model, port)?;
    let (pipe, pending) = rpc::create()?;
    let tmp = home.join("tmp");
    let mut cmd = Command::new(bundle.join("omp/omp.exe"));
    cmd.env_clear();
    for name in ["PATH", "SystemRoot", "COMSPEC", "PATHEXT"] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    let child = cmd
        .env("PI_NATIVES_DIR", bundle.join("omp"))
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
        .env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", "0")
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
