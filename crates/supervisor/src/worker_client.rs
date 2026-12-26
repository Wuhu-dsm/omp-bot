use std::collections::{HashMap, VecDeque};
use std::ffi::OsStr;
use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

use crate::mtp_codec::{BlobStore, FencedInbound, WorkerInbound, parse_push_event};

pub type FrontendWaker = Arc<dyn Fn() + Send + Sync>;

pub const WORKER_LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;
pub const SLOW_RPC_THRESHOLD_MS: u128 = 2_000;
/// First `open_session` on a freshly spawned Bun worker pays one-time cold startup + lazy SDK import.
pub const COLD_OPEN_SLOW_RPC_THRESHOLD_MS: u128 = 4_000;

pub const AMBIENT_PROVIDER_ENV_KEYS: &[&str] = &[
    "OPENAI_API_KEY", "OPENAI_API_BASE", "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT",
    "GROQ_API_KEY", "MISTRAL_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY",
    "CEREBRAS_API_KEY", "TOGETHER_API_KEY", "FIREWORKS_API_KEY", "PERPLEXITY_API_KEY",
    "GITHUB_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_BEARER_TOKEN_BEDROCK",
    "AZURE_OPENAI_API_KEY", "MINIMAX_API_KEY", "MOONSHOT_API_KEY", "ZAI_API_KEY",
    "OMP_BOT_API_KEY", "CODEX_API_KEY",
];

#[derive(Debug, Clone)]
pub struct WorkerRuntimeConfig {
    pub repo_root: PathBuf, pub agent_dir: PathBuf, pub session_dir: PathBuf, pub daemon_dir: PathBuf,
    pub home_dir: PathBuf, pub temp_dir: PathBuf, pub natives_dir: PathBuf, pub persistent_auth: bool,
    pub default_model: Option<String>, pub extra_env: Vec<(String, String)>, pub scrub_ambient_providers: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct WorkerLogSink { path: PathBuf, max_bytes: u64, lock: Arc<Mutex<()>> }

impl WorkerLogSink {
    pub(crate) fn new(home_dir: &Path) -> Self {
        Self { path: home_dir.join("logs").join("worker.log"), max_bytes: WORKER_LOG_MAX_BYTES, lock: Arc::new(Mutex::new(())) }
    }
    pub(crate) fn write_line(&self, line: &str) {
        let Ok(_g) = self.lock.lock() else { return; };
        if let Some(parent) = self.path.parent() { let _ = std::fs::create_dir_all(parent); }
        if std::fs::metadata(&self.path).is_ok_and(|m| m.len() >= self.max_bytes) {
            let rotated = self.path.with_extension("log.1");
            let _ = std::fs::remove_file(&rotated);
            let _ = std::fs::rename(&self.path, &rotated);
        }
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&self.path) {
            let ts = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
            let _ = writeln!(file, "[{ts}] {line}");
        }
    }
}

pub(crate) fn is_ambient_provider_env_key(key: &str) -> bool {
    let u = key.to_ascii_uppercase();
    AMBIENT_PROVIDER_ENV_KEYS.contains(&u.as_str()) || u == "OMP_DEFAULT_MODEL"
        || u.ends_with("_API_KEY") || u.ends_with("_AUTH_TOKEN") || u.ends_with("_OAUTH_TOKEN")
        || u.ends_with("_API_BASE") || u.ends_with("_BASE_URL")
}

pub(crate) fn build_worker_env_plan<I, S>(cfg: &WorkerRuntimeConfig, max_lsp: usize, ambient_keys: I) -> (Vec<String>, Vec<(String, String)>)
where I: IntoIterator<Item = S>, S: AsRef<OsStr> {
    let mut removals = Vec::new();
    if cfg.scrub_ambient_providers {
        removals.extend(AMBIENT_PROVIDER_ENV_KEYS.iter().map(|k| (*k).to_string()));
        removals.push("OMP_DEFAULT_MODEL".to_string());
        for raw in ambient_keys {
            let key = raw.as_ref().to_string_lossy();
            if is_ambient_provider_env_key(&key) && !removals.iter().any(|r| r.eq_ignore_ascii_case(&key)) {
                removals.push(key.into_owned());
            }
        }
    }
    let mut sets = vec![
        ("OMP_MAX_CONCURRENT_LSP".into(), max_lsp.to_string()),
        ("OMP_BOT_HOME".into(), cfg.home_dir.to_string_lossy().into_owned()),
        ("PI_CODING_AGENT_DIR".into(), cfg.agent_dir.to_string_lossy().into_owned()),
        ("OMP_DAEMON_DIR".into(), cfg.daemon_dir.to_string_lossy().into_owned()),
        ("HOME".into(), cfg.home_dir.to_string_lossy().into_owned()),
        ("USERPROFILE".into(), cfg.home_dir.to_string_lossy().into_owned()),
        ("TEMP".into(), cfg.temp_dir.to_string_lossy().into_owned()),
        ("TMP".into(), cfg.temp_dir.to_string_lossy().into_owned()),
        ("TMPDIR".into(), cfg.temp_dir.to_string_lossy().into_owned()),
        ("PI_NATIVES_DIR".into(), cfg.natives_dir.to_string_lossy().into_owned()),
    ];
    sets.extend(cfg.extra_env.iter().cloned());
    if let Some(model) = cfg.default_model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        sets.push(("OMP_DEFAULT_MODEL".into(), model.to_string()));
    }
    (removals, sets)
}

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::ptr;
    use libloading::{Library, Symbol};

    #[repr(C)]
    #[derive(Default)]
    struct JobExtendedLimit {
        per_proc_time: i64, per_job_time: i64, limit_flags: u32, min_ws: usize, max_ws: usize,
        active_proc_limit: u32, affinity: usize, priority_class: u32, scheduling_class: u32,
        io_counters: [u64; 6], proc_mem: usize, job_mem: usize, peak_proc_mem: usize, peak_job_mem: usize,
    }
    type CreateJobFn = unsafe extern "system" fn(*const c_void, *const u16) -> *mut c_void;
    type SetInfoFn = unsafe extern "system" fn(*mut c_void, u32, *const c_void, u32) -> i32;
    type AssignFn = unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32;
    type CloseFn = unsafe extern "system" fn(*mut c_void) -> i32;

    pub(crate) struct JobObject { _lib: Library, handle: *mut c_void, assign_fn: AssignFn, close_fn: CloseFn }
    unsafe impl Send for JobObject {}
    unsafe impl Sync for JobObject {}

    impl JobObject {
        pub(crate) fn new_kill_on_close() -> Result<Self, String> {
            unsafe {
                let lib = Library::new("kernel32.dll").map_err(|e| e.to_string())?;
                let (create, set_info, assign_fn, close_fn) = {
                    let create: Symbol<CreateJobFn> = lib.get(b"CreateJobObjectW\0").map_err(|e| e.to_string())?;
                    let set_info: Symbol<SetInfoFn> = lib.get(b"SetInformationJobObject\0").map_err(|e| e.to_string())?;
                    let assign: Symbol<AssignFn> = lib.get(b"AssignProcessToJobObject\0").map_err(|e| e.to_string())?;
                    let close: Symbol<CloseFn> = lib.get(b"CloseHandle\0").map_err(|e| e.to_string())?;
                    (*create, *set_info, *assign, *close)
                };
                let handle = create(ptr::null(), ptr::null());
                if handle.is_null() { return Err("CreateJobObjectW returned null".into()); }
                let mut info = JobExtendedLimit::default();
                info.limit_flags = 0x2000;
                if set_info(handle, 9, (&info as *const JobExtendedLimit).cast(), std::mem::size_of::<JobExtendedLimit>() as u32) == 0 {
                    close_fn(handle);
                    return Err("SetInformationJobObject failed".into());
                }
                Ok(Self { _lib: lib, handle, assign_fn, close_fn })
            }
        }
        pub(crate) fn assign_process(&self, proc_handle: *mut c_void) -> Result<(), String> {
            if unsafe { (self.assign_fn)(self.handle, proc_handle) } == 0 { Err("AssignProcessToJobObject failed".into()) } else { Ok(()) }
        }
    }
    impl Drop for JobObject {
        fn drop(&mut self) {
            if !self.handle.is_null() { unsafe { (self.close_fn)(self.handle) }; self.handle = ptr::null_mut(); }
        }
    }
}

struct SharedRpcState {
    worker_id: String,
    incarnation: u64,
    next_seq: AtomicU64,
    sync_waiters: Mutex<HashMap<u64, (String, Instant, mpsc::Sender<Result<Value, String>>)>>,
    async_waiters: Mutex<HashMap<u64, (String, String, Instant)>>,
    inbound_tx: Option<mpsc::Sender<FencedInbound>>,
    inbound: Mutex<VecDeque<FencedInbound>>,
    blobs: Arc<Mutex<BlobStore>>,
    log: WorkerLogSink,
    connected: AtomicBool,
    shutting_down: AtomicBool,
    first_open_done: AtomicBool,
}

impl SharedRpcState {
    fn rpc_slow_threshold_ms(&self, method: &str) -> u128 {
        if method == "open_session" && !self.first_open_done.swap(true, Ordering::AcqRel) {
            COLD_OPEN_SLOW_RPC_THRESHOLD_MS
        } else {
            SLOW_RPC_THRESHOLD_MS
        }
    }

    fn push_inbound(&self, ev: WorkerInbound) {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let fenced = FencedInbound {
            worker_id: self.worker_id.clone(),
            incarnation: self.incarnation,
            seq,
            payload: ev,
        };
        if let Some(tx) = &self.inbound_tx {
            let _ = tx.send(fenced);
        } else if let Ok(mut q) = self.inbound.lock() {
            q.push_back(fenced);
        }
    }
}

pub(crate) struct WorkerClient {
    pid: u32,
    incarnation: u64,
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    #[cfg(windows)]
    job: Option<win_job::JobObject>,
    next_id: AtomicU64,
    shared: Arc<SharedRpcState>,
    stdout_thread: Option<JoinHandle<()>>,
    stderr_thread: Option<JoinHandle<()>>,
}

impl WorkerClient {
    pub(crate) fn spawn(
        worker_id: &str,
        incarnation: u64,
        config: &WorkerRuntimeConfig,
        max_lsp: usize,
        inbound_tx: Option<mpsc::Sender<FencedInbound>>,
        blobs: Arc<Mutex<BlobStore>>,
    ) -> Result<Self, String> {
        for dir in [&config.agent_dir, &config.session_dir, &config.daemon_dir, &config.home_dir, &config.temp_dir] {
            std::fs::create_dir_all(dir).map_err(|e| format!("create_dir_all {}: {e}", dir.display()))?;
        }
        let cli_path = resolve_worker_cli(&config.repo_root)?;
        let mut cmd = worker_command(&cli_path, &config.repo_root, std::env::var_os("OMP_BUN_BIN"));
        cmd.current_dir(&config.repo_root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let (removals, sets) = build_worker_env_plan(config, max_lsp, std::env::vars_os().map(|(k, _)| k));
        for k in removals { cmd.env_remove(k); }
        for (k, v) in sets { cmd.env(k, v); }

        let mut child = cmd.spawn().map_err(|e| format!("spawn OMP worker {}: {e}", cli_path.display()))?;
        let pid = child.id();
        #[cfg(windows)]
        let job = {
            use std::os::windows::io::AsRawHandle;
            let job = win_job::JobObject::new_kill_on_close()?;
            let _ = job.assign_process(child.as_raw_handle());
            Some(job)
        };
        let stdin = child.stdin.take().ok_or("worker stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("worker stdout unavailable")?;
        let stderr = child.stderr.take().ok_or("worker stderr unavailable")?;
        let log = WorkerLogSink::new(&config.home_dir);

        let shared = Arc::new(SharedRpcState {
            worker_id: worker_id.to_string(),
            incarnation,
            next_seq: AtomicU64::new(0),
            sync_waiters: Mutex::new(HashMap::new()),
            async_waiters: Mutex::new(HashMap::new()),
            inbound_tx,
            inbound: Mutex::new(VecDeque::new()),
            blobs,
            log: log.clone(),
            connected: AtomicBool::new(true),
            shutting_down: AtomicBool::new(false),
            first_open_done: AtomicBool::new(false),
        });
        let stdout_shared = Arc::clone(&shared);
        let stdout_thread = thread::Builder::new()
            .name(format!("omp-worker-stdout-{worker_id}"))
            .spawn(move || read_stdout_loop(stdout, stdout_shared))
            .map_err(|e| e.to_string())?;
        let wid = worker_id.to_string();
        let stderr_thread = thread::Builder::new()
            .name(format!("omp-worker-stderr-{worker_id}"))
            .spawn(move || {
                let mut r = BufReader::new(stderr);
                let mut buf = String::new();
                while r.read_line(&mut buf).unwrap_or(0) > 0 {
                    let trimmed = buf.trim_end_matches(['\r', '\n']);
                    if !trimmed.is_empty() {
                        log.write_line(&format!("[worker:{wid}#{incarnation} stderr] {trimmed}"));
                    }
                    buf.clear();
                }
            })
            .map_err(|e| e.to_string())?;

        Ok(Self {
            pid, incarnation, stdin: Mutex::new(Some(stdin)), child: Mutex::new(Some(child)),
            #[cfg(windows)] job, next_id: AtomicU64::new(1), shared,
            stdout_thread: Some(stdout_thread), stderr_thread: Some(stderr_thread),
        })
    }

    pub(crate) fn pid(&self) -> u32 { self.pid }
    pub(crate) fn incarnation(&self) -> u64 { self.incarnation }
    pub(crate) fn is_connected(&self) -> bool { self.shared.connected.load(Ordering::Acquire) }

    pub(crate) fn send_async_rpc(&self, method: &str, session_id: &str, params: Value) -> Result<u64, String> {
        if !self.is_connected() { return Err("worker is disconnected".into()); }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut map) = self.shared.async_waiters.lock() {
            map.insert(id, (method.to_string(), session_id.to_string(), Instant::now()));
        }
        if let Err(err) = self.write_rpc(id, method, params) {
            if let Ok(mut map) = self.shared.async_waiters.lock() { map.remove(&id); }
            return Err(err);
        }
        Ok(id)
    }

    pub(crate) fn call_rpc_blocking(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        if !self.is_connected() { return Err("worker is disconnected".into()); }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.shared.sync_waiters.lock().map_err(|_| "waiter lock poisoned")?
            .insert(id, (method.to_string(), Instant::now(), tx));
        if let Err(err) = self.write_rpc(id, method, params) {
            if let Ok(mut map) = self.shared.sync_waiters.lock() { map.remove(&id); }
            return Err(err);
        }
        rx.recv_timeout(timeout).unwrap_or_else(|_| {
            if let Ok(mut map) = self.shared.sync_waiters.lock() { map.remove(&id); }
            Err(format!("RPC {method} timed out after {} ms", timeout.as_millis()))
        })
    }

    pub(crate) fn shutdown_graceful(&mut self) -> Result<(), String> {
        self.shared.shutting_down.store(true, Ordering::Release);
        if self.is_connected() { let _ = self.call_rpc_blocking("shutdown", json!({}), Duration::from_secs(3)); }
        self.shared.connected.store(false, Ordering::Release);
        if let Ok(mut g) = self.stdin.lock() { drop(g.take()); }
        if let Ok(mut g) = self.child.lock() {
            if let Some(mut c) = g.take() {
                let deadline = Instant::now() + Duration::from_millis(800);
                while Instant::now() < deadline {
                    if matches!(c.try_wait(), Ok(Some(_))) { break; }
                    thread::sleep(Duration::from_millis(20));
                }
                if !matches!(c.try_wait(), Ok(Some(_))) { let _ = c.kill(); let _ = c.wait(); }
            }
        }
        if let Some(h) = self.stdout_thread.take() { let _ = h.join(); }
        if let Some(h) = self.stderr_thread.take() { let _ = h.join(); }
        #[cfg(windows)]
        { self.job.take(); }
        Ok(())
    }

    fn write_rpc(&self, id: u64, method: &str, params: Value) -> Result<(), String> {
        let line = serde_json::to_string(&json!({ "id": id, "method": method, "params": params })).map_err(|e| e.to_string())?;
        let mut guard = self.stdin.lock().map_err(|_| "stdin lock poisoned")?;
        let stdin = guard.as_mut().ok_or("worker stdin closed")?;
        stdin.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        stdin.write_all(b"\n").map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())
    }
}

impl Drop for WorkerClient {
    fn drop(&mut self) {
        self.shared.shutting_down.store(true, Ordering::Release);
        self.shared.connected.store(false, Ordering::Release);
        if let Ok(mut g) = self.stdin.lock() { drop(g.take()); }
        if let Ok(mut g) = self.child.lock() { if let Some(mut c) = g.take() { let _ = c.kill(); } }
        #[cfg(windows)]
        { self.job.take(); }
    }
}

#[derive(Default)]
pub(crate) struct WorkerRegistry {
    clients: HashMap<String, WorkerClient>,
}

impl WorkerRegistry {
    pub(crate) fn ensure_spawned(
        &mut self,
        worker_id: &str,
        incarnation: u64,
        cfg: &WorkerRuntimeConfig,
        max_lsp: usize,
        inbound_tx: Option<mpsc::Sender<FencedInbound>>,
        blobs: Arc<Mutex<BlobStore>>,
    ) -> Result<Option<u32>, String> {
        if self.clients.get(worker_id).is_none_or(|w| !w.is_connected() || w.incarnation() != incarnation) {
            if let Some(mut old) = self.clients.remove(worker_id) {
                let _ = old.shutdown_graceful();
            }
            let client = WorkerClient::spawn(worker_id, incarnation, cfg, max_lsp, inbound_tx, blobs)?;
            let pid = client.pid();
            self.clients.insert(worker_id.to_string(), client);
            return Ok(Some(pid));
        }
        Ok(None)
    }

    pub(crate) fn get_connected(&self, worker_id: &str) -> Result<&WorkerClient, String> {
        let client = self.clients.get(worker_id).ok_or_else(|| format!("worker {worker_id} not running"))?;
        if !client.is_connected() { return Err(format!("worker {worker_id} is disconnected")); }
        Ok(client)
    }

    pub(crate) fn take_client(&mut self, worker_id: &str) -> Option<WorkerClient> {
        self.clients.remove(worker_id)
    }

    pub(crate) fn active_pids(&self) -> std::collections::HashSet<u32> {
        self.clients.values().filter(|c| c.is_connected()).map(WorkerClient::pid).collect()
    }

    pub(crate) fn shutdown_all(&mut self) -> Result<(), String> {
        let mut first_err = None;
        for (_, mut w) in self.clients.drain() {
            if let Err(err) = w.shutdown_graceful() { if first_err.is_none() { first_err = Some(err); } }
        }
        first_err.map_or(Ok(()), Err)
    }
}

pub(crate) fn resolve_bun_bin_with(override_bin: Option<std::ffi::OsString>, repo_root: &Path) -> PathBuf {
    if let Some(bin) = override_bin.filter(|v| !v.is_empty()) { return PathBuf::from(bin); }
    let bundled = if cfg!(windows) { repo_root.join("bun/bun.exe") } else { repo_root.join("bun/bun") };
    if bundled.is_file() { bundled } else { PathBuf::from("bun") }
}

/// The packaged engine embeds Bun, split modules and bytecode. Older bundles ship a script.
pub fn portable_worker_entry(root: &Path) -> Option<PathBuf> {
    let dir = root.join("runtime/omp-worker");
    [dir.join("omp-engine.exe"), dir.join("cli.js")].into_iter().find(|p| p.is_file())
}

pub(crate) fn worker_command(entry: &Path, root: &Path, bun: Option<std::ffi::OsString>) -> Command {
    let mut command = if entry.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")) {
        Command::new(entry)
    } else {
        let mut bun = Command::new(resolve_bun_bin_with(bun, root));
        bun.arg("--no-env-file").arg(entry);
        bun
    };
    command.arg("--stdio");
    command
}

pub(crate) fn resolve_worker_cli_with(override_cli: Option<std::ffi::OsString>, repo_root: &Path) -> Result<PathBuf, String> {
    for cand in [
        override_cli.filter(|v| !v.is_empty()).map(PathBuf::from),
        portable_worker_entry(repo_root),
        Some(repo_root.join("runtime/omp-worker/src/cli.ts")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../runtime/omp-worker/src/cli.ts")),
    ].into_iter().flatten() {
        if cand.is_file() { return Ok(cand.canonicalize().unwrap_or(cand)); }
    }
    Err("unable to locate omp-engine.exe, cli.js or src/cli.ts under runtime/omp-worker".into())
}

fn resolve_worker_cli(repo_root: &Path) -> Result<PathBuf, String> {
    resolve_worker_cli_with(std::env::var_os("OMP_WORKER_CLI"), repo_root)
}

fn read_stdout_loop(stdout: std::process::ChildStdout, shared: Arc<SharedRpcState>) {
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let reason = loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break "worker stdout EOF".to_string(),
            Ok(_) => {
                let Ok(val) = serde_json::from_str::<Value>(line.trim()) else { continue; };
                if let Some(id) = val.get("id").and_then(Value::as_u64) {
                    let res = match val.get("error").and_then(Value::as_str) {
                        Some(err) => Err(err.to_string()),
                        None => Ok(val.get("result").cloned().unwrap_or(Value::Null)),
                    };
                    if let Some((method, sent_at, tx)) = shared.sync_waiters.lock().ok().and_then(|mut m| m.remove(&id)) {
                        let elapsed = sent_at.elapsed().as_millis();
                        if elapsed > shared.rpc_slow_threshold_ms(&method) {
                            shared.log.write_line(&format!("[worker:{}#{} slow-rpc] method={method} elapsed_ms={elapsed}", shared.worker_id, shared.incarnation));
                        }
                        let _ = tx.send(res);
                    } else if let Some((method, session_id, sent_at)) = shared.async_waiters.lock().ok().and_then(|mut m| m.remove(&id)) {
                        let elapsed = sent_at.elapsed().as_millis();
                        if elapsed > shared.rpc_slow_threshold_ms(&method) {
                            shared.log.write_line(&format!("[worker:{}#{} slow-rpc] method={method} session={session_id} elapsed_ms={elapsed}", shared.worker_id, shared.incarnation));
                        }
                        shared.push_inbound(WorkerInbound::RpcCompleted { method, session_id, result: res });
                    }
                } else if let Some(ev) = parse_push_event(&val, &shared.blobs) {
                    shared.push_inbound(ev);
                }
            }
            Err(err) => break format!("worker stdout read error: {err}"),
        }
    };
    shared.connected.store(false, Ordering::Release);
    if let Ok(mut w) = shared.sync_waiters.lock() { for (_, (_, _, tx)) in w.drain() { let _ = tx.send(Err(reason.clone())); } }
    if let Ok(mut w) = shared.async_waiters.lock() {
        for (_, (method, session_id, _)) in w.drain() {
            shared.push_inbound(WorkerInbound::RpcCompleted { method, session_id, result: Err(reason.clone()) });
        }
    }
    if !shared.shutting_down.load(Ordering::Acquire) { shared.push_inbound(WorkerInbound::Disconnected { reason }); }
}
