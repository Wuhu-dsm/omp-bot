//! 单对话宿主。锁只防止同一资料目录被重复打开，历史和会话租约归 OMP。
use crate::{catalog::Catalog, rpc, stderr};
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
    stderr: Option<stderr::StderrTail>,
    _job: job::Job,
    _writer: File,
}

impl Host {
    pub(crate) fn stderr_summary(&self) -> String {
        self.stderr
            .as_ref()
            .map_or_else(String::new, stderr::StderrTail::summary)
    }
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

fn is_system_root_dir(name: &std::ffi::OsStr) -> bool {
    let lower = name.to_string_lossy().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "windows" | "program files" | "program files (x86)"
    )
}

fn validate_home(home: &Path) -> io::Result<()> {
    let mut components = home.components();
    let is_local_disk = matches!(
        components.next(),
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    );
    let root_ok = components.next() == Some(Component::RootDir);
    let first_normal = components.next();
    let bad_root = matches!(first_normal, Some(Component::Normal(name)) if is_system_root_dir(name));
    if !is_local_disk
        || !root_ok
        || !home.is_absolute()
        || home.file_name().is_none()
        || first_normal.is_none()
        || bad_root
        || matches!(first_normal, Some(Component::ParentDir))
        || components.any(|part| part == Component::ParentDir)
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "请选择本地磁盘上的独立资料目录",
        ));
    }
    Ok(())
}

fn writer_lock(home: &Path) -> io::Result<File> {
    validate_home(home)?;
    fs::create_dir_all(home)?;
    if !home.symlink_metadata()?.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let marker = home.join(".omp-bot.lock");
    if marker.try_exists()? && !marker.symlink_metadata()?.is_file() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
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
    Ok(writer)
}

fn lock(home: &Path) -> io::Result<File> {
    let writer = writer_lock(home)?;
    for subdir in ["agent", "workspace", "sessions", "tmp", "daemon"] {
        let path = home.join(subdir);
        fs::create_dir_all(&path)?;
        if !path.symlink_metadata()?.is_dir() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(writer)
}

const UPDATES: &str = "omp-bot-updates.yml";
const AUTO: &str = r#"{"update":{"auto":true}}"#;
const NOTIFY: &str = r#"{"update":{"auto":false}}"#;

/// 仅允许原生回调导出的单个布尔值。既有目录中的其他内容不可作为设置注入。
fn update_choice(path: &Path) -> io::Result<Option<bool>> {
    let meta = match path.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    if meta.is_file() && meta.len() <= NOTIFY.len() as u64 {
        match fs::read_to_string(path)?.as_str() {
            AUTO => return Ok(Some(true)),
            NOTIFY => return Ok(Some(false)),
            _ => (),
        }
    }
    Err(io::ErrorKind::InvalidInput.into())
}

/// 核实 OMP 已刷盘的选择后才创建用户目录。不导入其他字段，不跨卷移动临时根中的文件。
pub(crate) fn save_update(home: &Path, scratch: &Path, auto: bool) -> io::Result<()> {
    let source = scratch.join("agent/setup-update.json");
    if update_choice(&source)? != Some(auto) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let _writer = writer_lock(home)?;
    let dest = home.join(UPDATES);
    if update_choice(&dest)? == Some(auto) {
        return Ok(());
    }
    let pending = home.join(format!(".omp-update-{}.tmp", std::process::id()));
    let mut file = File::create_new(&pending)?;
    let result = (|| {
        file.write_all(if auto { AUTO } else { NOTIFY }.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&pending, dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&pending);
    }
    result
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
        // 词预测使用本机引擎。整句预测另计模型用量，只由用户显式开启。
        fs::write(
            settings,
            r#"input:
  bareExitOnEmptySession: false
  continueShortcuts: []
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
    for name in ["omp/omp.exe", "omp/19.8.6/pi_natives.win32-x64.node"] {
        if manifest["files"][name] != digest(&bundle.join(name))? {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(())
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
    let skills = home.join("agent/skills");
    if skills.is_dir() {
        cmd.arg("--skill").arg(skills);
    }
    if let Some(auto) = update_choice(&home.join(UPDATES))? {
        cmd.env("OMP_BOT_UPDATE_AUTO", auto.to_string());
    }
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
    launch(cmd, home, writer, Some(key.to_owned()))
}

/// 空配置单独启动，不加载已有账户、模型或会话。
pub(crate) fn wizard(bundle: &Path, home: &Path, scratch: &Path, token: &str) -> io::Result<Host> {
    let mut cmd = command(bundle)?;
    cmd.arg("--no-tools").env("OMP_WIZARD_TOKEN", token);
    let writer = lock(scratch)?;
    validate_home(home)?;
    if home.join(".omp-bot.lock").try_exists()? {
        let _read = writer_lock(home)?;
        if let Some(auto) = update_choice(&home.join(UPDATES))? {
            fs::write(
                scratch.join("agent/config.yml"),
                if auto { AUTO } else { NOTIFY },
            )?;
        }
    }
    launch(cmd, scratch, writer, Some(token.to_owned()))
}

fn command(bundle: &Path) -> io::Result<Command> {
    if env::var_os("WIN_PROOF_RPC_IO").is_some() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "桌面端不接受外部驱动管道",
        ));
    }
    verify_bundle(bundle).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, BundleError))?;
    let mut cmd = Command::new(bundle.join("omp/omp.exe"));
    cmd.env_clear();
    for name in ["PATH", "SystemRoot", "COMSPEC", "PATHEXT"] {
        if let Some(value) = env::var_os(name) {
            cmd.env(name, value);
        }
    }
    cmd.env("PI_NATIVES_DIR", bundle.join("omp"))
        .arg("--offline");
    Ok(cmd)
}

fn launch(
    mut cmd: Command,
    home: &Path,
    writer: File,
    secret: Option<String>,
) -> io::Result<Host> {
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
        .env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", "0")
        .env("PI_CODING_AGENT_DIR", home.join("agent"))
        .env("OMP_DAEMON_DIR", home.join("daemon"))
        .env("OMP_DAEMON_RESUME_LEASE_GRACE_MS", "50")
        .env("OMP_DAEMON_IDLE_GRACE_MS", "50")
        .env("TERM", "xterm-256color")
        .env("TERM_PROGRAM", "omp-bot")
        .env("OMP_RPC_PIPE", pipe)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let (guard, mut child) = job::Job::spawn(&mut cmd)?;
    let tail = child
        .stderr
        .take()
        .map(|err| stderr::StderrTail::spawn(err, secret));
    Ok(Host {
        source: Source::next(),
        child,
        pending: Some(pending),
        stderr: tail,
        _job: guard,
        _writer: writer,
    })
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod tests;
