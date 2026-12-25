use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Once, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

use omp_protocol::{
    AuthConfigInput, AuthStatus, BlockStatus, MAX_BLOB_CHUNK_BYTES, OpenSessionSpec,
    PromptSubmission, RenderBlock, RenderBlockCategory, SessionSummary, SessionTemperature,
    SupervisorEvent, SwitchGate, TurnProjection, WorkerMode, chunk_blob, classify_tool_category,
};
use omp_supervisor::{
    BlobStore, LspCapTracker, SupervisorEngine, SupervisorFrontendBoundary, WorkerPoolManager,
    WorkerRuntimeConfig,
};
use serde_json::{Value, json};
use tempfile::TempDir;

const AMBIENT_API_KEY_VARS: &[&str] = &[
    "OPENAI_API_KEY",
    "OPENAI_API_BASE",
    "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_OAUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GROQ_API_KEY",
    "MISTRAL_API_KEY",
    "OPENROUTER_API_KEY",
    "XAI_API_KEY",
    "DEEPSEEK_API_KEY",
    "CEREBRAS_API_KEY",
    "TOGETHER_API_KEY",
    "FIREWORKS_API_KEY",
    "PERPLEXITY_API_KEY",
    "GITHUB_TOKEN",
    "COPILOT_GITHUB_TOKEN",
    "GH_TOKEN",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_BEARER_TOKEN_BEDROCK",
    "AZURE_OPENAI_API_KEY",
    "MINIMAX_API_KEY",
    "MOONSHOT_API_KEY",
    "ZAI_API_KEY",
    "OMP_BOT_API_KEY",
];

static SCRUB_ENV_ONCE: Once = Once::new();

fn scrub_ambient_api_keys_once() {
    SCRUB_ENV_ONCE.call_once(|| {
        for key in AMBIENT_API_KEY_VARS {
            // SAFETY: Synchronized via `Once` before any test thread spawns child processes.
            unsafe {
                std::env::remove_var(key);
            }
        }
    });
}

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
        let tmp = tempfile::Builder::new()
            .prefix(prefix)
            .tempdir()
            .expect("create isolated tempdir");
        let root = tmp.path().to_path_buf();
        let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .expect("canonicalize repo root");
        let natives_dir = repo_root.join("vendor/oh-my-pi/packages/natives/native");
        assert!(
            natives_dir.join("pi_natives.win32-x64.node").is_file(),
            "missing native addon at {}",
            natives_dir.display()
        );
        let work_repo = root.join("repo");
        let agent_dir = root.join("agent");
        let session_dir = root.join("sessions");
        let daemon_dir = root.join("daemon");
        let home_dir = root.join("home");
        let temp_dir = root.join("tmp");
        for d in [&work_repo, &agent_dir, &session_dir, &daemon_dir, &home_dir, &temp_dir] {
            std::fs::create_dir_all(d).expect("create isolated subdir");
        }
        Self {
            _tmp: tmp,
            root,
            repo_root,
            work_repo,
            agent_dir,
            session_dir,
            daemon_dir,
            home_dir,
            temp_dir,
            natives_dir,
        }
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
        }
    }
}

fn user_omp_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|h| PathBuf::from(h).join(".omp"))
}

fn snapshot_dir(dir: &Path) -> BTreeMap<String, (Option<SystemTime>, u64)> {
    let mut out = BTreeMap::new();
    if !dir.exists() {
        return out;
    }
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&cur) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let Ok(meta) = entry.metadata() {
                let rel = path
                    .strip_prefix(dir)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                out.insert(rel, (meta.modified().ok(), meta.len()));
            }
        }
    }
    out
}

fn assert_omp_untouched(
    before: &BTreeMap<String, (Option<SystemTime>, u64)>,
    after: &BTreeMap<String, (Option<SystemTime>, u64)>,
    spawned_pids: &HashSet<u32>,
) {
    let mut changed = Vec::new();
    let keys: HashSet<&String> = before.keys().chain(after.keys()).collect();
    for key in keys {
        if before.get(key) == after.get(key) {
            continue;
        }
        // Ignore background log files written by unrelated concurrent omp processes.
        if key.starts_with("logs/omp.") && key.ends_with(".log") {
            let parts: Vec<&str> = key.rsplitn(3, '.').collect();
            if parts.len() == 3 {
                if let Ok(pid) = parts[1].parse::<u32>() {
                    if !spawned_pids.contains(&pid) {
                        continue;
                    }
                }
            }
        }
        changed.push(key.clone());
    }
    assert!(changed.is_empty(), "~/.omp/ was modified during L3 test: {changed:?}");
}

#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let out = Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
        .output();
    match out {
        Ok(o) => {
            let txt = String::from_utf8_lossy(&o.stdout);
            let needle = format!("\"{pid}\"");
            txt.lines().any(|line| line.contains(&needle))
        }
        Err(_) => false,
    }
}

#[cfg(not(windows))]
fn is_pid_alive(pid: u32) -> bool {
    pid != 0 && Path::new(&format!("/proc/{pid}")).exists()
}

fn assert_pids_exited(pids: &[u32]) {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let alive: Vec<u32> = pids.iter().copied().filter(|&p| is_pid_alive(p)).collect();
        if alive.is_empty() {
            return;
        }
        if Instant::now() >= deadline {
            panic!("orphan processes remained after shutdown: {alive:?}");
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn run_git(cwd: &Path, args: &[&str], env: &IsolatedEnv) -> String {
    let out = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("HOME", &env.home_dir)
        .env("USERPROFILE", &env.home_dir)
        .env("OMP_BOT_HOME", &env.home_dir)
        .env("PI_CODING_AGENT_DIR", &env.agent_dir)
        .env("OMP_DAEMON_DIR", &env.daemon_dir)
        .env("TEMP", &env.temp_dir)
        .env("TMP", &env.temp_dir)
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&out.stderr)
    );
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
        cmd.arg(&cli_path)
            .arg("--stdio")
            .current_dir(&env.repo_root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("OMP_MAX_CONCURRENT_LSP", max_lsp.to_string())
            .env("OMP_BOT_HOME", &env.home_dir)
            .env("PI_CODING_AGENT_DIR", &env.agent_dir)
            .env("OMP_DAEMON_DIR", &env.daemon_dir)
            .env("HOME", &env.home_dir)
            .env("USERPROFILE", &env.home_dir)
            .env("TEMP", &env.temp_dir)
            .env("TMP", &env.temp_dir)
            .env("TMPDIR", &env.temp_dir)
            .env("PI_NATIVES_DIR", &env.natives_dir);
        for key in AMBIENT_API_KEY_VARS {
            cmd.env_remove(key);
        }

        let mut child = cmd.spawn().expect("spawn omp-worker --stdio");
        let pid = child.id();
        let stdin = child.stdin.take().expect("worker stdin");
        let stdout = child.stdout.take().expect("worker stdout");
        let stderr = child.stderr.take().expect("worker stderr");

        let waiters: Arc<Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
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
                        if let Some(tx) = w_clone.lock().unwrap().remove(&id) {
                            let _ = tx.send(res);
                        }
                    }
                }
                line.clear();
            }
            for (_, tx) in w_clone.lock().unwrap().drain() {
                let _ = tx.send(Err("worker stdout closed".into()));
            }
        });
        let stderr_thread = thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                line.clear();
            }
        });

        Self {
            pid,
            stdin: Some(stdin),
            child: Some(child),
            next_id: AtomicU64::new(1),
            waiters,
            stdout_thread: Some(stdout_thread),
            stderr_thread: Some(stderr_thread),
        }
    }

    fn call(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.waiters.lock().unwrap().insert(id, tx);
        let line = serde_json::to_string(&json!({ "id": id, "method": method, "params": params }))
            .map_err(|e| e.to_string())?;
        let stdin = self.stdin.as_mut().ok_or("worker stdin closed")?;
        stdin.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        stdin.write_all(b"\n").map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())?;
        rx.recv_timeout(timeout)
            .map_err(|_| format!("RPC {method} timed out after {} ms", timeout.as_millis()))?
    }

    fn shutdown(mut self) {
        let _ = self.call("shutdown", json!({}), Duration::from_secs(10));
        drop(self.stdin.take());
        if let Some(mut c) = self.child.take() {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if matches!(c.try_wait(), Ok(Some(_))) {
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            if !matches!(c.try_wait(), Ok(Some(_))) {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        if let Some(h) = self.stdout_thread.take() {
            let _ = h.join();
        }
        if let Some(h) = self.stderr_thread.take() {
            let _ = h.join();
        }
    }
}

impl Drop for StdioWorkerDriver {
    fn drop(&mut self) {
        drop(self.stdin.take());
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn poll_until<F, T>(engine: &mut SupervisorEngine, timeout: Duration, mut pred: F) -> T
where
    F: FnMut(&SupervisorEvent) -> Option<T>,
{
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        for ev in engine.poll_events() {
            if let Some(found) = pred(&ev) {
                return found;
            }
        }
        thread::sleep(Duration::from_millis(25));
    }
    panic!("timed out waiting for expected SupervisorEvent");
}

fn encode_base64(data: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((data.len() + 2) / 3) * 4);
    for chunk in data.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 { u32::from(chunk[1]) } else { 0 };
        let b2 = if chunk.len() > 2 { u32::from(chunk[2]) } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TBL[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TBL[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn build_8cat_turn(session_id: &str, turn_seq: u32, blob_id: &str) -> TurnProjection {
    let tool_specs = [
        ("think", None, RenderBlockCategory::Thinking),
        ("read", None, RenderBlockCategory::FileRead),
        ("edit", None, RenderBlockCategory::FileEdit),
        ("bash", None, RenderBlockCategory::ShellExec),
        ("web_search", None, RenderBlockCategory::WebAndSearch),
        ("task", None, RenderBlockCategory::AgentAndPlan),
        ("memory_edit", None, RenderBlockCategory::MemoryAndMeta),
    ];
    let mut blocks = vec![RenderBlock {
        block_id: format!("{session_id}-t{turn_seq}-md"),
        entry_id: format!("e-{turn_seq}"),
        segment_id: "md-0".into(),
        content_epoch: 1,
        category: RenderBlockCategory::MarkdownText,
        title: "Assistant".into(),
        tool_name: None,
        status: BlockStatus::Done,
        summary: "Large payload attached".into(),
        body_blob_id: Some(blob_id.to_string()),
    }];
    for (idx, (tool, action, expected_cat)) in tool_specs.iter().enumerate() {
        let cat = classify_tool_category(tool, *action);
        assert_eq!(cat, *expected_cat);
        blocks.push(RenderBlock {
            block_id: format!("{session_id}-t{turn_seq}-b{idx}"),
            entry_id: format!("e-{turn_seq}"),
            segment_id: format!("seg-{idx}"),
            content_epoch: 1,
            category: cat,
            title: (*tool).into(),
            tool_name: Some((*tool).into()),
            status: BlockStatus::Done,
            summary: format!("tool {tool}"),
            body_blob_id: None,
        });
    }
    assert_eq!(blocks.len(), 8);
    TurnProjection {
        session_id: session_id.to_string(),
        turn_seq,
        role: "assistant".into(),
        entry_id: format!("e-{turn_seq}"),
        preview_text: "8-category render block turn".into(),
        blocks,
        updated_at_ms: 1_735_000_000_000 + i64::from(turn_seq),
    }
}

#[test]
fn l3_worker_handshake_and_render_blocks() {
    scrub_ambient_api_keys_once();
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let mut spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-handshake-");
    let db_path = env.root.join("mtp.db");
    let cfg = env.worker_config(None);

    let pid1 = {
        let mut engine =
            SupervisorEngine::open_with_config(&db_path, 3, cfg.clone()).expect("open supervisor");
        let gate = SwitchGate::new("win-l3", "root-l3-1", 1, 1);
        let spec = OpenSessionSpec {
            session_id: "l3-sess-1".into(),
            root_id: "root-l3-1".into(),
            repo_root: env.work_repo.to_string_lossy().into_owned(),
            cwd: env.work_repo.to_string_lossy().into_owned(),
            session_file: None,
            mode: WorkerMode::FullRepo,
            title: "L3 Handshake".into(),
            read_only: false,
            start_meta: None,
        };
        engine.open_or_attach_session(&gate, spec).expect("open_or_attach_session");

        let mut ready_pid = None;
        let mut initial_auth: Option<AuthStatus> = None;
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline && (ready_pid.is_none() || initial_auth.is_none()) {
            for ev in engine.poll_events() {
                match ev {
                    SupervisorEvent::WorkerReady { pid, .. } => ready_pid = Some(pid),
                    SupervisorEvent::AuthChecked { auth, .. } => initial_auth = Some(auth),
                    _ => {}
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        let worker_pid = ready_pid.expect("WorkerReady event received");
        assert!(worker_pid > 0);
        spawned_pids.insert(worker_pid);
        assert!(!initial_auth.expect("initial AuthChecked").configured);

        // Unconfigured send_prompt must fail locally with AuthRequiredError (0 model calls).
        engine
            .send_prompt(PromptSubmission {
                gate: gate.clone(),
                session_id: "l3-sess-1".into(),
                client_turn_id: "ct-unauth".into(),
                text: "ping".into(),
                model_override: None,
            })
            .expect("dispatch send_prompt");
        let err_msg = poll_until(&mut engine, Duration::from_secs(15), |ev| match ev {
            SupervisorEvent::TurnCompleted { error: Some(e), .. } => Some(e.clone()),
            _ => None,
        });
        assert!(err_msg.contains("AuthRequiredError"), "unexpected error: {err_msg}");

        // Configure isolated auth (persisted to <agent_dir>/auth.db, zero LLM calls).
        engine
            .configure_auth(
                "l3-sess-1",
                AuthConfigInput {
                    provider: "anthropic".into(),
                    api_key: "sk-ant-isolated-l3-dummy".into(),
                    model_id: None,
                },
            )
            .expect("configure_auth");
        let configured_auth = poll_until(&mut engine, Duration::from_secs(15), |ev| match ev {
            SupervisorEvent::AuthChecked { auth, .. } if auth.configured => Some(auth.clone()),
            _ => None,
        });
        assert_eq!(configured_auth.provider.as_deref(), Some("anthropic"));
        assert!(configured_auth.model_id.is_some());
        assert!(env.agent_dir.join("auth.db").is_file(), "auth.db must persist in isolated agent_dir");

        // Verify <= 512 KiB BlobChunk + 8 RenderBlock categories + MtpStore persistence.
        let big_payload = vec![b'Z'; MAX_BLOB_CHUNK_BYTES + 4096];
        let chunks = chunk_blob("blob-l3-1", "text/plain; charset=utf-8", &big_payload, MAX_BLOB_CHUNK_BYTES)
            .expect("chunk blob");
        assert_eq!(chunks.len(), 2);
        assert!(chunks.iter().all(|c| c.data.len() <= MAX_BLOB_CHUNK_BYTES));
        let mut blobs = BlobStore::default();
        for c in &chunks {
            let _ = blobs
                .ingest_chunk_json(&json!({
                    "blob_id": c.blob_id,
                    "chunk_index": c.chunk_index,
                    "total_chunks": c.total_chunks,
                    "total_bytes": c.total_bytes,
                    "mime_type": c.mime_type,
                    "data_base64": encode_base64(&c.data),
                }))
                .expect("ingest chunk");
        }
        assert_eq!(blobs.get("blob-l3-1").as_deref(), Some(big_payload.as_slice()));

        let turn = build_8cat_turn("l3-sess-1", 0, "blob-l3-1");
        engine.mtp.upsert_turn(&turn).expect("persist 8-cat turn");
        engine.mtp.set_setting("last_active_session_id", "l3-sess-1").expect("set kv_state");

        engine.shutdown().expect("graceful supervisor shutdown");
        worker_pid
    };
    assert_pids_exited(&[pid1]);

    // M1.4 Restart recovery from the same isolated directory & auth.db.
    let pid2 = {
        let mut engine2 =
            SupervisorEngine::open_with_config(&db_path, 3, cfg).expect("reopen supervisor");
        assert_eq!(
            engine2.mtp.get_setting("last_active_session_id").unwrap().as_deref(),
            Some("l3-sess-1")
        );
        let gate2 = SwitchGate::new("win-l3", "root-l3-1", 2, 1);
        let t0 = Instant::now();
        let (summary, turns) = engine2
            .switch_session(&gate2, "l3-sess-1", 30)
            .expect("switch_session")
            .expect("session persisted in MTP");
        let switch_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert!(switch_ms < 16.0, "MTP restart open took {switch_ms:.3} ms (>= 16 ms)");
        assert_eq!(summary.turn_count, 1);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].blocks.len(), 8);

        engine2
            .open_or_attach_session(
                &gate2,
                OpenSessionSpec {
                    session_id: "l3-sess-1".into(),
                    root_id: "root-l3-1".into(),
                    repo_root: env.work_repo.to_string_lossy().into_owned(),
                    cwd: env.work_repo.to_string_lossy().into_owned(),
                    session_file: None,
                    mode: WorkerMode::FullRepo,
                    title: "L3 Handshake".into(),
                    read_only: false,
                    start_meta: None,
                },
            )
            .expect("reattach after restart");

        let mut ready2 = None;
        let mut auth2: Option<AuthStatus> = None;
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline && (ready2.is_none() || auth2.is_none()) {
            for ev in engine2.poll_events() {
                match ev {
                    SupervisorEvent::WorkerReady { pid, .. } => ready2 = Some(pid),
                    SupervisorEvent::AuthChecked { auth, .. } => auth2 = Some(auth),
                    _ => {}
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        let pid2 = ready2.expect("WorkerReady after restart");
        spawned_pids.insert(pid2);
        let auth2 = auth2.expect("AuthChecked after restart");
        assert!(auth2.configured, "persisted auth.db must stay configured across restart");
        assert_eq!(auth2.provider.as_deref(), Some("anthropic"));

        engine2.shutdown().expect("shutdown engine2");
        pid2
    };
    assert_pids_exited(&[pid2]);

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}

#[test]
fn l3_multi_worktree_isolation_and_lsp_cap() {
    scrub_ambient_api_keys_once();
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let mut spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-worktree-");
    run_git(&env.work_repo, &["init", "-b", "main"], &env);
    run_git(&env.work_repo, &["config", "user.email", "l3@omp-bot.local"], &env);
    run_git(&env.work_repo, &["config", "user.name", "L3"], &env);
    std::fs::write(env.work_repo.join("README.md"), "l3 worktree test\n").expect("write readme");
    run_git(&env.work_repo, &["add", "."], &env);
    run_git(&env.work_repo, &["commit", "-m", "init"], &env);

    let wt0 = env.root.join("wt-0");
    let wt1 = env.root.join("wt-1");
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
        let res = worker
            .call(
                "open_session",
                json!({
                    "sessionId": sid,
                    "cwd": cwd,
                    "agentDir": env.agent_dir,
                    "sessionDir": env.session_dir,
                    "mode": "batch_worktree",
                }),
                Duration::from_secs(30),
            )
            .expect("open batch_worktree session");
        assert_eq!(res["mode"].as_str(), Some("batch_worktree"));
    }

    let listed = worker.call("list_sessions", json!({}), Duration::from_secs(10)).expect("list_sessions");
    let arr = listed.as_array().expect("sessions array");
    assert_eq!(arr.len(), 2);
    let agent_ids: HashSet<&str> = arr.iter().filter_map(|s| s["agentId"].as_str()).collect();
    assert_eq!(agent_ids.len(), 2, "batch_worktree sessions must have unique agentIds");
    assert!(arr.iter().all(|s| s["spawns"].as_str() == Some("") && s["bindProcessState"].as_bool() == Some(false)));

    // Per-session pause isolation.
    assert_eq!(
        worker.call("pause_session", json!({ "sessionId": "l3-wt-0" }), Duration::from_secs(5)).unwrap()["ok"],
        json!(true)
    );
    assert_eq!(
        worker.call("enqueue_turn", json!({ "sessionId": "l3-wt-0", "prompt": "queued-0" }), Duration::from_secs(5)).unwrap()["deferred"],
        json!(true)
    );
    assert_eq!(
        worker.call("enqueue_turn", json!({ "sessionId": "l3-wt-1", "prompt": "live-1" }), Duration::from_secs(5)).unwrap()["deferred"],
        json!(false)
    );
    assert_eq!(
        worker.call("resume_session", json!({ "sessionId": "l3-wt-0" }), Duration::from_secs(5)).unwrap()["drained"]
            .as_array()
            .map(Vec::len),
        Some(1)
    );

    // LspCapTracker + real acquire_lsp capped at 2 with LRU eviction.
    let mut cap_tracker = LspCapTracker::new(2).unwrap();
    let bun_bin = std::env::var("OMP_BUN_BIN").unwrap_or_else(|_| "bun".into());
    let lsp_args = ["-e", "setInterval(() => {}, 1000);"];

    let acq0 = worker
        .call("acquire_lsp", json!({ "key": "lsp-0", "cwd": env.work_repo, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10))
        .expect("acquire lsp-0");
    let pid0 = acq0["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid0);
    assert!(cap_tracker.acquire("lsp-0", "repo", Some(pid0), 10).evicted.is_empty());
    worker.call("release_lsp", json!({ "key": "lsp-0" }), Duration::from_secs(5)).unwrap();
    cap_tracker.release_lease("lsp-0", 11);

    let acq1 = worker
        .call("acquire_lsp", json!({ "key": "lsp-1", "cwd": &wt0, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10))
        .expect("acquire lsp-1");
    let pid1 = acq1["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid1);
    assert!(cap_tracker.acquire("lsp-1", "wt0", Some(pid1), 20).evicted.is_empty());

    let acq2 = worker
        .call("acquire_lsp", json!({ "key": "lsp-2", "cwd": &wt1, "command": &bun_bin, "args": lsp_args }), Duration::from_secs(10))
        .expect("acquire lsp-2");
    let pid2 = acq2["pid"].as_u64().unwrap() as u32;
    spawned_pids.insert(pid2);
    let rust_evicted = cap_tracker.acquire("lsp-2", "wt1", Some(pid2), 30).evicted;
    assert_eq!(rust_evicted.len(), 1);
    assert_eq!(rust_evicted[0].server_key, "lsp-0");
    assert_eq!(acq2["activeCount"].as_u64(), Some(2));
    let worker_evicted: Vec<u32> = acq2["evictedPids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_u64().unwrap() as u32)
        .collect();
    assert_eq!(worker_evicted, vec![pid0]);
    assert_pids_exited(&[pid0]);

    worker.shutdown();
    assert_pids_exited(&[worker_pid, pid0, pid1, pid2]);

    run_git(&env.work_repo, &["worktree", "remove", "--force", wt0.to_str().unwrap()], &env);
    run_git(&env.work_repo, &["worktree", "remove", "--force", wt1.to_str().unwrap()], &env);
    let porcelain = run_git(&env.work_repo, &["worktree", "list", "--porcelain"], &env);
    assert!(!porcelain.contains("wt-0") && !porcelain.contains("wt-1"), "stale worktrees: {porcelain}");

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}

#[test]
fn l3_hot_cold_mtp_dispose_and_rehydrate() {
    scrub_ambient_api_keys_once();
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    let mut spawned_pids = HashSet::new();

    let env = IsolatedEnv::new("omp-l3-hotcold-");
    let db_path = env.root.join("mtp_hotcold.db");
    let mut engine = SupervisorEngine::open(&db_path, 3).expect("open supervisor");
    let mut worker = StdioWorkerDriver::spawn(&env, 3);
    spawned_pids.insert(worker.pid);

    let opened = worker
        .call(
            "open_session",
            json!({
                "sessionId": "l3-hc-0",
                "cwd": env.work_repo,
                "agentDir": env.agent_dir,
                "sessionDir": env.session_dir,
                "mode": "full_repo",
            }),
            Duration::from_secs(30),
        )
        .expect("open_session hot");
    assert_eq!(opened["temperature"].as_str(), Some("hot"));

    let summary = SessionSummary {
        session_id: "l3-hc-0".into(),
        root_id: "root-hc-0".into(),
        repo_root: env.work_repo.to_string_lossy().into_owned(),
        cwd: env.work_repo.to_string_lossy().into_owned(),
        title: "Hot Cold Test".into(),
        temperature: SessionTemperature::Hot,
        worker_mode: WorkerMode::FullRepo,
        turn_count: 1,
        last_activity_ms: 1_735_000_000_000,
        start_meta: None,
    };
    let turn = build_8cat_turn("l3-hc-0", 0, "blob-hc-0");
    engine.mtp.ingest_session(&summary, &[turn]).expect("ingest MTP turn");

    // Hot -> Cold-MTP (session.dispose()).
    let evicted = worker
        .call("evict_cold", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10))
        .expect("evict_cold");
    assert_eq!(evicted["ok"], json!(true));
    engine.mtp.update_temperature("l3-hc-0", SessionTemperature::ColdMtp).expect("mark cold_mtp");

    let cold_err = worker
        .call("check_auth", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(5))
        .expect_err("cold_mtp must reject live session calls");
    assert!(cold_err.contains("cold_mtp"), "unexpected cold error: {cold_err}");

    // Switch query from winsqlite3 MTP while Cold-MTP must complete < 16 ms.
    let gate = SwitchGate::new("win-hc", "root-hc-0", 1, 1);
    let t0 = Instant::now();
    let (loaded_summary, loaded_turns) = engine
        .switch_session(&gate, "l3-hc-0", 30)
        .expect("switch_session")
        .expect("MTP session present");
    let switch_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert!(switch_ms < 16.0, "Cold-MTP switch_session took {switch_ms:.3} ms (>= 16 ms)");
    assert_eq!(loaded_summary.temperature, SessionTemperature::ColdMtp);
    assert_eq!(loaded_turns.len(), 1);
    assert_eq!(loaded_turns[0].blocks.len(), 8);

    // Cold-MTP -> Hot rehydration creates a fresh AgentSession + EditStore.
    let rehydrated = worker
        .call("rehydrate_hot", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(30))
        .expect("rehydrate_hot");
    assert_eq!(rehydrated["temperature"].as_str(), Some("hot"));
    assert_eq!(rehydrated["rehydrateCount"].as_u64(), Some(1));

    let auth_after = worker
        .call("check_auth", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10))
        .expect("check_auth on rehydrated AgentSession");
    assert_eq!(auth_after["configured"], json!(false));
    let hist = worker
        .call("get_session_history", json!({ "sessionId": "l3-hc-0" }), Duration::from_secs(10))
        .expect("get_session_history on rehydrated session");
    assert!(hist["sessionId"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(hist["sessionFile"], opened["sessionFile"]);
    engine.mtp.update_temperature("l3-hc-0", SessionTemperature::Hot).expect("mark hot");

    let worker_pid = worker.pid;
    worker.shutdown();
    engine.shutdown().expect("shutdown supervisor");
    assert_pids_exited(&[worker_pid]);

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after, &spawned_pids);
}
