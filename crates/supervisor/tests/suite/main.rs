use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

use omp_protocol::{
    AuthConfigInput, AuthStatus, BlockStatus, CommittedEntry, MAX_BLOB_CHUNK_BYTES, RenderBlock,
    RenderBlockCategory, SendPromptCmd, SessionSummary, SessionTemperature, SupervisorCommand,
    SupervisorNotification, WorkerMode, chunk_blob, classify_tool_category,
};
use omp_supervisor::{
    AMBIENT_PROVIDER_ENV_KEYS, BlobStore, LspCapTracker, MtpWriter, SupervisorEngine,
    WorkerPoolManager, WorkerRuntimeConfig,
};
use serde_json::{Value, json};
use tempfile::TempDir;

struct IsolatedEnv {
    _tmp: TempDir,
    root: PathBuf,
    repo_root: PathBuf,
    work_repo: PathBuf,
    agent_dir: PathBuf,
    session_dir: PathBuf,
    daemon_dir: PathBuf,
    home_dir: PathBuf,
    temp_dir: PathBuf,
    natives_dir: PathBuf,
}

impl IsolatedEnv {
    fn new(prefix: &str) -> Self {
        let tmp = tempfile::Builder::new().prefix(prefix).tempdir().expect("create isolated tempdir");
        let root = tmp.path().to_path_buf();
        let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().expect("canonicalize repo root");
        let natives_dir = repo_root.join("vendor/oh-my-pi/packages/natives/native");
        assert!(natives_dir.join("pi_natives.win32-x64.node").is_file(), "missing native addon at {}", natives_dir.display());
        let (work_repo, agent_dir, session_dir, daemon_dir, home_dir, temp_dir) = (
            root.join("repo"), root.join("agent"), root.join("sessions"),
            root.join("daemon"), root.join("home"), root.join("tmp"),
        );
        for d in [&work_repo, &agent_dir, &session_dir, &daemon_dir, &home_dir, &temp_dir] {
            std::fs::create_dir_all(d).expect("create isolated subdir");
        }
        Self { _tmp: tmp, root, repo_root, work_repo, agent_dir, session_dir, daemon_dir, home_dir, temp_dir, natives_dir }
    }

    fn worker_config(&self, repo_root_override: Option<&Path>) -> WorkerRuntimeConfig {
        WorkerRuntimeConfig {
            repo_root: repo_root_override.unwrap_or(&self.repo_root).to_path_buf(),
            agent_dir: self.agent_dir.clone(),
            session_dir: self.session_dir.clone(),
            daemon_dir: self.daemon_dir.clone(),
            home_dir: self.home_dir.clone(),
            temp_dir: self.temp_dir.clone(),
            natives_dir: self.natives_dir.clone(),
            persistent_auth: true,
            default_model: None,
            extra_env: Vec::new(),
            scrub_ambient_providers: true,
        }
    }
}

fn user_omp_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".omp"))
}

fn snapshot_dir(dir: &Path) -> BTreeMap<String, (Option<SystemTime>, u64)> {
    let mut out = BTreeMap::new();
    if !dir.exists() { return out; }
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&cur) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() { stack.push(path); } else if let Ok(meta) = entry.metadata() {
                let rel = path.strip_prefix(dir).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                out.insert(rel, (meta.modified().ok(), meta.len()));
            }
        }
    }
    out
}

fn assert_omp_untouched(before: &BTreeMap<String, (Option<SystemTime>, u64)>, after: &BTreeMap<String, (Option<SystemTime>, u64)>, spawned_pids: &HashSet<u32>) {
    let mut changed = Vec::new();
    for key in before.keys().chain(after.keys()).collect::<HashSet<_>>() {
        if before.get(key) == after.get(key) { continue; }
        if key.starts_with("logs/omp.") && key.ends_with(".log") {
            let parts: Vec<&str> = key.rsplitn(3, '.').collect();
            if parts.len() == 3 && parts[1].parse::<u32>().is_ok_and(|pid| !spawned_pids.contains(&pid)) { continue; }
        }
        changed.push(key.clone());
    }
    assert!(changed.is_empty(), "~/.omp/ was modified during L3 test: {changed:?}");
}

#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 { return false; }
    Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).lines().any(|l| l.contains(&format!("\"{pid}\""))))
}

#[cfg(not(windows))]
fn is_pid_alive(pid: u32) -> bool { pid != 0 && Path::new(&format!("/proc/{pid}")).exists() }

fn assert_pids_exited(pids: &[u32]) {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let alive: Vec<u32> = pids.iter().copied().filter(|&p| is_pid_alive(p)).collect();
        if alive.is_empty() { return; }
        assert!(Instant::now() < deadline, "orphan processes remained after shutdown: {alive:?}");
        thread::sleep(Duration::from_millis(100));
    }
}

fn run_git(cwd: &Path, args: &[&str], env: &IsolatedEnv) -> String {
    let out = Command::new("git").args(args).current_dir(cwd)
        .env("HOME", &env.home_dir).env("USERPROFILE", &env.home_dir).env("OMP_BOT_HOME", &env.home_dir)
        .env("PI_CODING_AGENT_DIR", &env.agent_dir).env("OMP_DAEMON_DIR", &env.daemon_dir)
        .env("TEMP", &env.temp_dir).env("TMP", &env.temp_dir).output().expect("spawn git");
    assert!(out.status.success(), "git {:?} failed: {}", args, String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

struct StdioWorkerDriver {
    pid: u32,
    stdin: Option<ChildStdin>,
    child: Option<Child>,
    next_id: AtomicU64,
    waiters: Arc<Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>>,
    stdout_thread: Option<JoinHandle<()>>,
    stderr_thread: Option<JoinHandle<()>>,
}

impl StdioWorkerDriver {
    fn spawn(env: &IsolatedEnv, max_lsp: usize) -> Self {
        let cli_path = env.repo_root.join("runtime/omp-worker/src/cli.ts");
        let bun_bin = std::env::var("OMP_BUN_BIN").unwrap_or_else(|_| "bun".into());
        let mut cmd = Command::new(&bun_bin);
        cmd.arg("--no-env-file").arg(&cli_path).arg("--stdio").current_dir(&env.repo_root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .env("OMP_MAX_CONCURRENT_LSP", max_lsp.to_string())
            .env("OMP_BOT_HOME", &env.home_dir).env("PI_CODING_AGENT_DIR", &env.agent_dir)
            .env("OMP_DAEMON_DIR", &env.daemon_dir).env("HOME", &env.home_dir)
            .env("USERPROFILE", &env.home_dir).env("TEMP", &env.temp_dir)
            .env("TMP", &env.temp_dir).env("TMPDIR", &env.temp_dir).env("PI_NATIVES_DIR", &env.natives_dir);
        for key in AMBIENT_PROVIDER_ENV_KEYS { cmd.env_remove(key); }
        cmd.env_remove("KIMI_API_KEY");
        cmd.env_remove("OMP_DEFAULT_MODEL");

        let mut child = cmd.spawn().expect("spawn omp-worker --stdio");
        let pid = child.id();
        let (stdin, stdout, stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let waiters: Arc<Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>> = Arc::new(Mutex::new(HashMap::new()));
        let w_clone = Arc::clone(&waiters);
        let stdout_thread = thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                if let Ok(val) = serde_json::from_str::<Value>(line.trim()) {
                    if let Some(id) = val.get("id").and_then(Value::as_u64) {
                        let res = match val.get("error").and_then(Value::as_str) {
                            Some(err) => Err(err.to_string()),
                            None => Ok(val.get("result").cloned().unwrap_or(Value::Null)),
                        };
                        if let Some(tx) = w_clone.lock().unwrap().remove(&id) { let _ = tx.send(res); }
                    }
                }
                line.clear();
            }
            for (_, tx) in w_clone.lock().unwrap().drain() { let _ = tx.send(Err("worker stdout closed".into())); }
        });
        let stderr_thread = thread::spawn(move || {
            let mut r = BufReader::new(stderr);
            let mut l = String::new();
            while r.read_line(&mut l).unwrap_or(0) > 0 { l.clear(); }
        });
        Self { pid, stdin: Some(stdin), child: Some(child), next_id: AtomicU64::new(1), waiters, stdout_thread: Some(stdout_thread), stderr_thread: Some(stderr_thread) }
    }

    fn call(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.waiters.lock().unwrap().insert(id, tx);
        let line = serde_json::to_string(&json!({ "id": id, "method": method, "params": params })).map_err(|e| e.to_string())?;
        let stdin = self.stdin.as_mut().ok_or("worker stdin closed")?;
        stdin.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        stdin.write_all(b"\n").map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())?;
        rx.recv_timeout(timeout).map_err(|_| format!("RPC {method} timed out after {} ms", timeout.as_millis()))?
    }

    fn shutdown(mut self) {
        let _ = self.call("shutdown", json!({}), Duration::from_secs(10));
        drop(self.stdin.take());
        if let Some(mut c) = self.child.take() {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if matches!(c.try_wait(), Ok(Some(_))) { break; }
                thread::sleep(Duration::from_millis(50));
            }
            if !matches!(c.try_wait(), Ok(Some(_))) { let _ = c.kill(); let _ = c.wait(); }
        }
        if let Some(h) = self.stdout_thread.take() { let _ = h.join(); }
        if let Some(h) = self.stderr_thread.take() { let _ = h.join(); }
    }
}

impl Drop for StdioWorkerDriver {
    fn drop(&mut self) {
        drop(self.stdin.take());
        if let Some(mut c) = self.child.take() { let _ = c.kill(); let _ = c.wait(); }
    }
}

fn wait_notification<F, T>(rx: &mpsc::Receiver<SupervisorNotification>, timeout: Duration, mut pred: F) -> T
where
    F: FnMut(&SupervisorNotification) -> Option<T>,
{
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(note) = rx.recv_timeout(Duration::from_millis(50)) {
            if let Some(found) = pred(&note) { return found; }
        }
    }
    panic!("timed out waiting for expected SupervisorNotification");
}

fn encode_base64(data: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((data.len() + 2) / 3) * 4);
    for chunk in data.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TBL[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TBL[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn build_8cat_entry(session_id: &str, seq: u64, blob_id: &str) -> (CommittedEntry, HashMap<String, String>) {
    let tool_specs = [
        ("think", None, RenderBlockCategory::Thinking),
        ("read", None, RenderBlockCategory::FileRead),
        ("edit", None, RenderBlockCategory::FileEdit),
        ("bash", None, RenderBlockCategory::ShellExec),
        ("web_search", None, RenderBlockCategory::WebAndSearch),
        ("task", None, RenderBlockCategory::AgentAndPlan),
        ("memory_edit", None, RenderBlockCategory::MemoryAndMeta),
    ];
    let entry_id = format!("e-{seq}");
    let mut blocks = vec![RenderBlock {
        block_id: format!("{session_id}-t{seq}-md"), entry_id: entry_id.clone(), segment_id: "md-0".into(),
        content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
        tool_name: None, status: BlockStatus::Done, summary: "Large payload attached".into(),
        body_blob_id: Some(blob_id.to_string()),
    }];
    let mut bodies = HashMap::new();
    bodies.insert(format!("{session_id}-t{seq}-md"), "Full markdown body".into());
    for (idx, (tool, action, expected_cat)) in tool_specs.iter().enumerate() {
        let cat = classify_tool_category(tool, *action);
        assert_eq!(cat, *expected_cat);
        let bid = format!("{session_id}-t{seq}-b{idx}");
        bodies.insert(bid.clone(), format!("body {tool}"));
        blocks.push(RenderBlock {
            block_id: bid, entry_id: entry_id.clone(), segment_id: format!("seg-{idx}"),
            content_epoch: 1, category: cat, title: (*tool).into(), tool_name: Some((*tool).into()),
            status: BlockStatus::Done, summary: format!("tool {tool}"), body_blob_id: None,
        });
    }
    assert_eq!(blocks.len(), 8);
    (CommittedEntry {
        session_id: session_id.into(), seq, entry_id, parent_id: None, role: "assistant".into(),
        preview_text: "8-category render block entry".into(), blocks, created_at_ms: 1_735_000_000_000 + seq as i64,
    }, bodies)
}

#[test]
fn l3_worker_handshake_and_render_blocks() {
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-handshake-");
    let db_path = env.root.join("mtp.db");
    let cfg = env.worker_config(None);

    {
        let engine = SupervisorEngine::open_with_config(&db_path, 3, cfg.clone()).expect("open supervisor");
        let rx = engine.subscribe_notifications();
        let sink = engine.command_sink();
        let rv = engine.read_view();

        sink.send(SupervisorCommand::ProbeAuth { session_id: "__probe__".into() }).unwrap();
        let initial_auth: AuthStatus = wait_notification(&rx, Duration::from_secs(30), |n| match n {
            SupervisorNotification::AuthStatusChanged { auth } => Some(auth.clone()),
            _ => None,
        });
        assert!(!initial_auth.configured);

        // Unconfigured SendPrompt fails locally with AuthRequiredError (0 model calls).
        sink.send(SupervisorCommand::SendPrompt(SendPromptCmd {
            session_id: "l3-sess-1".into(), root_id: "root-l3-1".into(),
            repo_root: env.work_repo.to_string_lossy().into_owned(),
            cwd: env.work_repo.to_string_lossy().into_owned(),
            title_hint: "L3 Handshake".into(), mode: WorkerMode::FullRepo,
            request_id: "ct-unauth".into(), text: "ping".into(), model_override: None, start_meta: None,
        })).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut found_err = None;
        while Instant::now() < deadline {
            if let Some(err) = rv.get_session_view("l3-sess-1", 10).unwrap().last_error {
                found_err = Some(err);
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let err_msg = found_err.expect("AuthRequiredError recorded on session view");
        assert!(err_msg.contains("AuthRequiredError"), "unexpected error: {err_msg}");

        // Configure isolated auth (persisted to <agent_dir>/auth.db, zero LLM calls).
        sink.send(SupervisorCommand::ConfigureAuth {
            session_id: "l3-sess-1".into(),
            auth: AuthConfigInput { provider: "anthropic".into(), api_key: "sk-ant-isolated-l3-dummy".into(), model_id: None },
        }).unwrap();
        let configured_auth: AuthStatus = wait_notification(&rx, Duration::from_secs(15), |n| match n {
            SupervisorNotification::AuthStatusChanged { auth } if auth.configured => Some(auth.clone()),
            _ => None,
        });
        assert_eq!(configured_auth.provider.as_deref(), Some("anthropic"));
        assert!(configured_auth.model_id.is_some());
        assert!(env.agent_dir.join("auth.db").is_file(), "auth.db must persist in isolated agent_dir");

        // Verify <= 512 KiB BlobChunk reassembly.
        let big_payload = vec![b'Z'; MAX_BLOB_CHUNK_BYTES + 4096];
        let chunks = chunk_blob("blob-l3-1", "text/plain; charset=utf-8", &big_payload, MAX_BLOB_CHUNK_BYTES).unwrap();
        assert_eq!(chunks.len(), 2);
        let mut blobs = BlobStore::default();
        for c in &chunks {
            let _ = blobs.ingest_chunk_json(&json!({
                "blob_id": c.blob_id, "chunk_index": c.chunk_index, "total_chunks": c.total_chunks,
                "total_bytes": c.total_bytes, "mime_type": c.mime_type, "data_base64": encode_base64(&c.data),
            })).unwrap();
        }
        assert_eq!(blobs.get("blob-l3-1").as_deref(), Some(big_payload.as_slice()));
        engine.shutdown().expect("graceful supervisor shutdown");
    }

    // Persist 8-category entry via MtpWriter & verify M1.4 restart recovery (0-spawn ReadView < 16ms).
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        let (entry, bodies) = build_8cat_entry("l3-sess-1", 0, "blob-l3-1");
        writer.upsert_committed_entry(&entry, &bodies, None).unwrap();
        writer.update_temperature("l3-sess-1", SessionTemperature::ColdMtp).unwrap();
        writer.set_setting("last_active_session_id", "l3-sess-1").unwrap();
    }

    {
        let engine2 = SupervisorEngine::open_with_config(&db_path, 3, cfg).expect("reopen supervisor");
        let rv2 = engine2.read_view();
        let rx2 = engine2.subscribe_notifications();
        assert_eq!(rv2.host_telemetry().1, 0, "cold start with history stays 宿主 待机");
        assert_eq!(rv2.last_active_session_id().unwrap().as_deref(), Some("l3-sess-1"));
        let t0 = Instant::now();
        let view = rv2.get_session_view("l3-sess-1", 30).expect("get_session_view");
        let switch_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert!(switch_ms < 16.0, "MTP restart open took {switch_ms:.3} ms (>= 16 ms)");
        assert_eq!(view.committed_entries.len(), 1);
        assert_eq!(view.committed_entries[0].blocks.len(), 8);

        engine2.command_sink().send(SupervisorCommand::ProbeAuth { session_id: "__probe2__".into() }).unwrap();
        let auth2: AuthStatus = wait_notification(&rx2, Duration::from_secs(30), |n| match n {
            SupervisorNotification::AuthStatusChanged { auth } if auth.configured => Some(auth.clone()),
            _ => None,
        });
        assert_eq!(auth2.provider.as_deref(), Some("anthropic"));
        engine2.shutdown().expect("shutdown engine2");
    }

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}

#[test]
fn l3_multi_worktree_isolation_and_lsp_cap() {
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let mut spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-worktree-");
    run_git(&env.work_repo, &["init", "-b", "main"], &env);
    run_git(&env.work_repo, &["config", "user.email", "l3@omp-bot.local"], &env);
    run_git(&env.work_repo, &["config", "user.name", "L3"], &env);
    std::fs::write(env.work_repo.join("README.md"), "l3 worktree test\n").unwrap();
    run_git(&env.work_repo, &["add", "."], &env);
    run_git(&env.work_repo, &["commit", "-m", "init"], &env);

    let (wt0, wt1) = (env.root.join("wt-0"), env.root.join("wt-1"));
    run_git(&env.work_repo, &["worktree", "add", "-b", "wt/l3-0", wt0.to_str().unwrap()], &env);
    run_git(&env.work_repo, &["worktree", "add", "-b", "wt/l3-1", wt1.to_str().unwrap()], &env);

    let mut pool = WorkerPoolManager::new();
    let repo_str = env.work_repo.to_string_lossy().into_owned();
    let p0 = pool.place_session(&repo_str, "l3-wt-0", false, 100);
    let p1 = pool.place_session(&repo_str, "l3-wt-1", false, 101);
    assert_eq!(p0.worker_id, p1.worker_id, "batch_worktree sessions must share 1 worker");

    let mut worker = StdioWorkerDriver::spawn(&env, 2);
    let worker_pid = worker.pid;
    spawned_pids.insert(worker_pid);

    for (sid, cwd) in [("l3-wt-0", &wt0), ("l3-wt-1", &wt1)] {
        let res = worker.call("open_session", json!({
            "sessionId": sid, "cwd": cwd, "agentDir": env.agent_dir, "sessionDir": env.session_dir, "mode": "batch_worktree",
        }), Duration::from_secs(30)).expect("open batch_worktree session");
        assert_eq!(res["mode"].as_str(), Some("batch_worktree"));
    }

    let listed = worker.call("list_sessions", json!({}), Duration::from_secs(10)).unwrap();
    let arr = listed.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr.iter().filter_map(|s| s["agentId"].as_str()).collect::<HashSet<_>>().len(), 2);
    assert!(arr.iter().all(|s| s["spawns"].as_str() == Some("") && s["bindProcessState"].as_bool() == Some(false)));

    assert_eq!(worker.call("pause_session", json!({ "sessionId": "l3-wt-0" }), Duration::from_secs(5)).unwrap()["ok"], json!(true));
    assert_eq!(worker.call("enqueue_turn", json!({ "sessionId": "l3-wt-0", "prompt": "queued-0" }), Duration::from_secs(5)).unwrap()["deferred"], json!(true));
    assert_eq!(worker.call("enqueue_turn", json!({ "sessionId": "l3-wt-1", "prompt": "live-1" }), Duration::from_secs(5)).unwrap()["deferred"], json!(false));
    assert_eq!(worker.call("resume_session", json!({ "sessionId": "l3-wt-0" }), Duration::from_secs(5)).unwrap()["drained"].as_array().map(Vec::len), Some(1));

    let mut cap_tracker = LspCapTracker::new(2).unwrap();
    let bun_bin = std::env::var("OMP_BUN_BIN").unwrap_or_else(|_| "bun".into());
    let lsp_args = ["-e", "setInterval(() => {}, 1000);"];

    let acq0 = worker.call("acquire_lsp", json!({ "key": "lsp-0", "cwd": env.work_repo, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10)).unwrap();
    let pid0 = acq0["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid0);
    assert!(cap_tracker.acquire("lsp-0", "repo", Some(pid0), 10).evicted.is_empty());
    worker.call("release_lsp", json!({ "key": "lsp-0" }), Duration::from_secs(5)).unwrap();
    cap_tracker.release_lease("lsp-0", 11);

    let acq1 = worker.call("acquire_lsp", json!({ "key": "lsp-1", "cwd": &wt0, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10)).unwrap();
    let pid1 = acq1["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid1);
    assert!(cap_tracker.acquire("lsp-1", "wt0", Some(pid1), 20).evicted.is_empty());

    let acq2 = worker.call("acquire_lsp", json!({ "key": "lsp-2", "cwd": &wt1, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10)).unwrap();
    let pid2 = acq2["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid2);
    let rust_evicted = cap_tracker.acquire("lsp-2", "wt1", Some(pid2), 30).evicted;
    assert_eq!(rust_evicted.len(), 1);
    assert_eq!(rust_evicted[0].server_key, "lsp-0");
    assert_eq!(acq2["activeCount"].as_u64(), Some(2));
    assert_eq!(acq2["evictedPids"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u32).collect::<Vec<_>>(), vec![pid0]);
    assert_pids_exited(&[pid0]);

    worker.shutdown();
    assert_pids_exited(&[worker_pid, pid0, pid1, pid2]);

    run_git(&env.work_repo, &["worktree", "remove", "--force", wt0.to_str().unwrap()], &env);
    run_git(&env.work_repo, &["worktree", "remove", "--force", wt1.to_str().unwrap()], &env);
    let porcelain = run_git(&env.work_repo, &["worktree", "list", "--porcelain"], &env);
    assert!(!porcelain.contains("wt-0") && !porcelain.contains("wt-1"));

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}

#[test]
fn l3_hot_cold_mtp_dispose_and_rehydrate() {
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let mut spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-hotcold-");
    let db_path = env.root.join("mtp_hotcold.db");
    let mut worker = StdioWorkerDriver::spawn(&env, 3);
    spawned_pids.insert(worker.pid);

    let opened = worker.call("open_session", json!({
        "sessionId": "l3-hc-0", "cwd": env.work_repo, "agentDir": env.agent_dir,
        "sessionDir": env.session_dir, "mode": "full_repo",
    }), Duration::from_secs(30)).expect("open_session hot");
    assert_eq!(opened["temperature"].as_str(), Some("hot"));

    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        let (entry, bodies) = build_8cat_entry("l3-hc-0", 0, "blob-hc-0");
        writer.ingest_committed_session(&SessionSummary {
            session_id: "l3-hc-0".into(), root_id: "root-hc-0".into(),
            repo_root: env.work_repo.to_string_lossy().into_owned(),
            cwd: env.work_repo.to_string_lossy().into_owned(),
            title: "Hot Cold Test".into(), temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo, turn_count: 1, last_activity_ms: 1_735_000_000_000, start_meta: None,
        }, opened["sessionFile"].as_str(), &[entry], &bodies).unwrap();
    }

    let evicted = worker.call("evict_cold", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10)).unwrap();
    assert_eq!(evicted["ok"], json!(true));
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        writer.update_temperature("l3-hc-0", SessionTemperature::ColdMtp).unwrap();
    }

    let cold_err = worker.call("check_auth", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(5)).unwrap_err();
    assert!(cold_err.contains("cold_mtp"), "unexpected cold error: {cold_err}");

    let engine = SupervisorEngine::open(&db_path, 3).expect("open supervisor");
    let t0 = Instant::now();
    let view = engine.read_view().get_session_view("l3-hc-0", 30).expect("get_session_view");
    let switch_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert!(switch_ms < 16.0, "Cold-MTP switch took {switch_ms:.3} ms (>= 16 ms)");
    assert_eq!(view.summary.unwrap().temperature, SessionTemperature::ColdMtp);
    assert_eq!(view.committed_entries.len(), 1);
    assert_eq!(view.committed_entries[0].blocks.len(), 8);

    let rehydrated = worker.call("rehydrate_hot", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(30)).unwrap();
    assert_eq!(rehydrated["temperature"].as_str(), Some("hot"));
    assert_eq!(rehydrated["rehydrateCount"].as_u64(), Some(1));

    let auth_after = worker.call("check_auth", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10)).unwrap();
    assert_eq!(auth_after["configured"], json!(false));
    let hist = worker.call("get_session_history", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10)).unwrap();
    assert_eq!(hist["sessionFile"], opened["sessionFile"]);

    let worker_pid = worker.pid;
    worker.shutdown();
    engine.shutdown().expect("shutdown supervisor");
    assert_pids_exited(&[worker_pid]);

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}
