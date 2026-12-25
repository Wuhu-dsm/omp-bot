use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde_json::{Value, json};

use crate::mtp_codec::{BlobStore, WorkerInbound, parse_push_event};

pub type FrontendWaker = Arc<dyn Fn() + Send + Sync>;

#[derive(Debug, Clone)]
pub struct WorkerRuntimeConfig {
    pub repo_root: PathBuf,
    pub agent_dir: PathBuf,
    pub session_dir: PathBuf,
    pub daemon_dir: PathBuf,
    pub home_dir: PathBuf,
    pub temp_dir: PathBuf,
    pub natives_dir: PathBuf,
    pub persistent_auth: bool,
}

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::ptr;
    use libloading::{Library, Symbol};

    #[repr(C)]
    #[derive(Default)]
    struct JobExtendedLimit {
        per_proc_time: i64,
        per_job_time: i64,
        limit_flags: u32,
        min_ws: usize,
        max_ws: usize,
        active_proc_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
        io_counters: [u64; 6],
        proc_mem: usize,
        job_mem: usize,
        peak_proc_mem: usize,
        peak_job_mem: usize,
    }

    type CreateJobFn = unsafe extern "system" fn(*const c_void, *const u16) -> *mut c_void;
    type SetInfoFn = unsafe extern "system" fn(*mut c_void, u32, *const c_void, u32) -> i32;
    type AssignFn = unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32;
    type CloseFn = unsafe extern "system" fn(*mut c_void) -> i32;

    pub(crate) struct JobObject {
        _lib: Library,
        handle: *mut c_void,
        assign_fn: AssignFn,
        close_fn: CloseFn,
    }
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
                info.limit_flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                let sz = std::mem::size_of::<JobExtendedLimit>() as u32;
                if set_info(handle, 9, (&info as *const JobExtendedLimit).cast(), sz) == 0 {
                    close_fn(handle);
                    return Err("SetInformationJobObject failed".into());
                }
                Ok(Self { _lib: lib, handle, assign_fn, close_fn })
            }
        }

        pub(crate) fn assign_process(&self, proc_handle: *mut c_void) -> Result<(), String> {
            if unsafe { (self.assign_fn)(self.handle, proc_handle) } == 0 {
                Err("AssignProcessToJobObject failed".into())
            } else {
                Ok(())
            }
        }
    }

    impl Drop for JobObject {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe { (self.close_fn)(self.handle) };
                self.handle = ptr::null_mut();
            }
        }
    }
}

struct SharedRpcState {
    sync_waiters: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    async_waiters: Mutex<HashMap<u64, (String, String)>>,
    inbound: Mutex<VecDeque<WorkerInbound>>,
    waker: Mutex<Option<FrontendWaker>>,
    blobs: Arc<Mutex<BlobStore>>,
    connected: AtomicBool,
    shutting_down: AtomicBool,
}

impl SharedRpcState {
    fn push_inbound(&self, ev: WorkerInbound) {
        if let Ok(mut q) = self.inbound.lock() { q.push_back(ev); }
        if let Ok(guard) = self.waker.lock() {
            if let Some(w) = guard.as_ref() { w(); }
        }
    }
}

pub(crate) struct WorkerClient {
    pid: u32,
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
        config: &WorkerRuntimeConfig,
        max_lsp: usize,
        waker: Option<FrontendWaker>,
        blobs: Arc<Mutex<BlobStore>>,
    ) -> Result<Self, String> {
        for dir in [&config.agent_dir, &config.session_dir, &config.daemon_dir, &config.home_dir, &config.temp_dir] {
            std::fs::create_dir_all(dir).map_err(|e| format!("create_dir_all {}: {e}", dir.display()))?;
        }
        let cli_path = resolve_worker_cli(&config.repo_root)?;
        let bun_bin = resolve_bun_bin(&config.repo_root);
        let mut cmd = Command::new(&bun_bin);
        cmd.arg("--no-env-file").arg(&cli_path).arg("--stdio").current_dir(&config.repo_root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .env("OMP_MAX_CONCURRENT_LSP", max_lsp.to_string());
        for (k, v) in [
            ("OMP_BOT_HOME", &config.home_dir), ("PI_CODING_AGENT_DIR", &config.agent_dir),
            ("OMP_DAEMON_DIR", &config.daemon_dir), ("HOME", &config.home_dir),
            ("USERPROFILE", &config.home_dir), ("TEMP", &config.temp_dir),
            ("TMP", &config.temp_dir), ("TMPDIR", &config.temp_dir),
            ("PI_NATIVES_DIR", &config.natives_dir),
        ] { cmd.env(k, v); }

        let mut child = cmd.spawn().map_err(|e| format!("spawn bun worker: {e}"))?;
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

        let shared = Arc::new(SharedRpcState {
            sync_waiters: Mutex::new(HashMap::new()),
            async_waiters: Mutex::new(HashMap::new()),
            inbound: Mutex::new(VecDeque::new()),
            waker: Mutex::new(waker),
            blobs,
            connected: AtomicBool::new(true),
            shutting_down: AtomicBool::new(false),
        });
        let stdout_shared = Arc::clone(&shared);
        let stdout_thread = thread::Builder::new().name("omp-worker-stdout".into())
            .spawn(move || read_stdout_loop(stdout, stdout_shared)).map_err(|e| e.to_string())?;
        let stderr_thread = thread::Builder::new().name("omp-worker-stderr".into())
            .spawn(move || {
                let mut r = BufReader::new(stderr);
                let mut buf = String::new();
                while r.read_line(&mut buf).unwrap_or(0) > 0 { buf.clear(); }
            }).map_err(|e| e.to_string())?;

        Ok(Self {
            pid, stdin: Mutex::new(Some(stdin)), child: Mutex::new(Some(child)),
            #[cfg(windows)] job, next_id: AtomicU64::new(1), shared,
            stdout_thread: Some(stdout_thread), stderr_thread: Some(stderr_thread),
        })
    }

    pub(crate) fn pid(&self) -> u32 { self.pid }
    pub(crate) fn is_connected(&self) -> bool { self.shared.connected.load(Ordering::Acquire) }
    pub(crate) fn set_waker(&self, waker: Option<FrontendWaker>) {
        if let Ok(mut guard) = self.shared.waker.lock() { *guard = waker; }
    }

    pub(crate) fn send_async_rpc(&self, method: &str, session_id: &str, params: Value) -> Result<u64, String> {
        if !self.is_connected() { return Err("worker is disconnected".into()); }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut map) = self.shared.async_waiters.lock() {
            map.insert(id, (method.to_string(), session_id.to_string()));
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
        self.shared.sync_waiters.lock().map_err(|_| "waiter lock poisoned")?.insert(id, tx);
        if let Err(err) = self.write_rpc(id, method, params) {
            if let Ok(mut map) = self.shared.sync_waiters.lock() { map.remove(&id); }
            return Err(err);
        }
        rx.recv_timeout(timeout).unwrap_or_else(|_| {
            if let Ok(mut map) = self.shared.sync_waiters.lock() { map.remove(&id); }
            Err(format!("RPC {method} timed out after {} ms", timeout.as_millis()))
        })
    }

    pub(crate) fn drain_inbound(&self) -> Vec<WorkerInbound> {
        self.shared.inbound.lock().map(|mut q| q.drain(..).collect()).unwrap_or_default()
    }

    pub(crate) fn shutdown_graceful(&mut self) -> Result<(), String> {
        self.shared.shutting_down.store(true, Ordering::Release);
        if self.is_connected() { let _ = self.call_rpc_blocking("shutdown", json!({}), Duration::from_secs(3)); }
        self.shared.connected.store(false, Ordering::Release);
        if let Ok(mut g) = self.stdin.lock() { drop(g.take()); }
        if let Ok(mut g) = self.child.lock() {
            if let Some(mut c) = g.take() {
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
        if let Ok(mut g) = self.child.lock() {
            if let Some(mut c) = g.take() { let _ = c.kill(); }
        }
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
        cfg: &WorkerRuntimeConfig,
        max_lsp: usize,
        waker: Option<FrontendWaker>,
        blobs: Arc<Mutex<BlobStore>>,
    ) -> Result<Option<u32>, String> {
        if self.clients.get(worker_id).is_none_or(|w| !w.is_connected()) {
            let client = WorkerClient::spawn(cfg, max_lsp, waker, blobs)?;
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

    pub(crate) fn pid_of(&self, worker_id: &str) -> u32 { self.clients.get(worker_id).map_or(0, WorkerClient::pid) }
    pub(crate) fn set_waker_all(&self, waker: Option<FrontendWaker>) { for w in self.clients.values() { w.set_waker(waker.clone()); } }
    pub(crate) fn drain_all(&self) -> Vec<(String, Vec<WorkerInbound>)> {
        self.clients.iter().map(|(id, w)| (id.clone(), w.drain_inbound())).filter(|(_, v)| !v.is_empty()).collect()
    }
    pub(crate) fn shutdown_all(&mut self) -> Result<(), String> {
        let mut first_err = None;
        for (_, mut w) in self.clients.drain() {
            if let Err(err) = w.shutdown_graceful() { if first_err.is_none() { first_err = Some(err); } }
        }
        first_err.map_or(Ok(()), Err)
    }
}

fn resolve_bun_bin_with(override_bin: Option<std::ffi::OsString>, repo_root: &Path) -> PathBuf {
    if let Some(bin) = override_bin.filter(|v| !v.is_empty()) {
        return PathBuf::from(bin);
    }
    let bundled = if cfg!(windows) {
        repo_root.join("bun/bun.exe")
    } else {
        repo_root.join("bun/bun")
    };
    if bundled.is_file() {
        return bundled;
    }
    PathBuf::from("bun")
}

fn resolve_bun_bin(repo_root: &Path) -> PathBuf {
    resolve_bun_bin_with(std::env::var_os("OMP_BUN_BIN"), repo_root)
}

fn resolve_worker_cli_with(override_cli: Option<std::ffi::OsString>, repo_root: &Path) -> Result<PathBuf, String> {
    for cand in [
        override_cli.filter(|v| !v.is_empty()).map(PathBuf::from),
        Some(repo_root.join("runtime/omp-worker/cli.js")),
        Some(repo_root.join("runtime/omp-worker/src/cli.ts")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../runtime/omp-worker/src/cli.ts")),
    ]
    .into_iter()
    .flatten()
    {
        if cand.is_file() {
            return Ok(cand.canonicalize().unwrap_or(cand));
        }
    }
    Err("unable to locate runtime/omp-worker/cli.js or runtime/omp-worker/src/cli.ts".into())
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
                    if let Some(tx) = shared.sync_waiters.lock().ok().and_then(|mut m| m.remove(&id)) {
                        let _ = tx.send(res);
                    } else if let Some((method, session_id)) = shared.async_waiters.lock().ok().and_then(|mut m| m.remove(&id)) {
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
    if let Ok(mut w) = shared.sync_waiters.lock() { for (_, tx) in w.drain() { let _ = tx.send(Err(reason.clone())); } }
    if let Ok(mut w) = shared.async_waiters.lock() {
        for (_, (method, session_id)) in w.drain() {
            shared.push_inbound(WorkerInbound::RpcCompleted { method, session_id, result: Err(reason.clone()) });
        }
    }
    if !shared.shutting_down.load(Ordering::Acquire) { shared.push_inbound(WorkerInbound::Disconnected { reason }); }
}

#[cfg(test)]
mod tests {
    use super::{resolve_bun_bin_with, resolve_worker_cli_with};
    use std::ffi::OsString;
    use std::path::PathBuf;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-sup-wc-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolves_portable_bundle_cli_js_and_bundled_bun() {
        let root = temp_dir("portable");
        let bun_rel = if cfg!(windows) { "bun/bun.exe" } else { "bun/bun" };
        std::fs::create_dir_all(root.join("bun")).unwrap();
        std::fs::create_dir_all(root.join("runtime/omp-worker")).unwrap();
        std::fs::write(root.join(bun_rel), b"").unwrap();
        std::fs::write(root.join("runtime/omp-worker/cli.js"), b"").unwrap();

        assert_eq!(resolve_bun_bin_with(None, &root), root.join(bun_rel));
        assert_eq!(
            resolve_worker_cli_with(None, &root).unwrap(),
            root.join("runtime/omp-worker/cli.js").canonicalize().unwrap()
        );
        assert_eq!(resolve_bun_bin_with(Some(OsString::from("custom-bun")), &root), PathBuf::from("custom-bun"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn resolves_dev_repo_cli_ts_and_falls_back_to_path_bun() {
        let root = temp_dir("dev");
        std::fs::create_dir_all(root.join("runtime/omp-worker/src")).unwrap();
        std::fs::write(root.join("runtime/omp-worker/src/cli.ts"), b"").unwrap();

        assert_eq!(resolve_bun_bin_with(None, &root), PathBuf::from("bun"));
        assert_eq!(
            resolve_worker_cli_with(None, &root).unwrap(),
            root.join("runtime/omp-worker/src/cli.ts").canonicalize().unwrap()
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
