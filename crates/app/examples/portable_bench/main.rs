//! Headless consumer of the production Rune shell and Supervisor. Driven by
//! scripts/bench_4_0.py --portable. The worker, SDK and native addon come from the package.
//! No prompts, sessions or workers are prepared before each timed scenario.
mod memory_cases;
use memory_cases::{cold, parallel};
use omp_app::OmpAppShell;
use omp_app::shell::welcome::WorkspaceTarget;
use omp_protocol::{
    AuthStatus, SendPromptCmd, SessionListItem, SessionViewSnapshot, SupervisorCommand,
    SupervisorNotification, WorkerMode,
};
use omp_supervisor::{
    DEFAULT_MAX_CONCURRENT_LSP, FrontendWaker, SqliteError, SupervisorEngine, SupervisorFrontendBoundary,
    WorkerRuntimeConfig,
};
use rune::{Env, Key, KeyEvent, Runtime};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
type Rt = Runtime<OmpAppShell>;
// Share the OS monotonic clock with Python perf_counter for spawn/HTTP timings.
#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn QueryPerformanceCounter(ticks: *mut i64) -> i32;
    fn QueryPerformanceFrequency(hz: *mut i64) -> i32;
}
#[cfg(not(windows))]
fn now() -> f64 {
    panic!("Windows performance counters required")
}
#[cfg(windows)]
fn now() -> f64 {
    let mut t = 0;
    let mut hz = 0;
    // SAFETY: both counters receive valid writable i64s. Check each Win32 return value.
    unsafe {
        assert_ne!(0, QueryPerformanceFrequency(&mut hz));
        assert_ne!(0, QueryPerformanceCounter(&mut t));
    }
    t as f64 * 1000.0 / hz as f64
}

fn emit(x: Value) {
    println!("{x}");
    io::stdout().flush().unwrap();
}

fn memory() -> Value {
    let m = procwatch::memory_usage();
    json!({"private":m.anonymous_resident,"commit":m.private_commit,"ws":m.resident,"cpu_s":m.cpu_time.map(|v|v.as_secs_f64())})
}
#[derive(Default)]
struct Counts {
    views: usize,
    lists: usize,
    read_ms: f64,
    commands: usize,
    word_probes: usize,
}
struct Observed {
    engine: SupervisorEngine,
    c: Mutex<Counts>,
}
impl Observed {
    fn reset(&self) -> Value {
        let c = std::mem::take(&mut *self.c.lock().unwrap());
        json!({"views":c.views,"lists":c.lists,"read_ms":c.read_ms,"commands":c.commands,"word_probes":c.word_probes})
    }
}
impl SupervisorFrontendBoundary for Observed {
    fn list_session_items(&self, n: usize) -> Result<Vec<SessionListItem>, SqliteError> {
        let ts = now();
        let r = self.engine.list_session_items(n);
        let mut c = self.c.lock().unwrap();
        c.lists += 1;
        c.read_ms += now() - ts;
        r
    }
    fn get_session_view(&self, sid: &str, n: usize) -> Result<SessionViewSnapshot, SqliteError> {
        let ts = now();
        let r = self.engine.get_session_view(sid, n);
        let mut c = self.c.lock().unwrap();
        c.views += 1;
        c.read_ms += now() - ts;
        r
    }
    fn read_history(&self, sid: &str, n: usize) -> Result<SessionViewSnapshot, SqliteError> {
        self.engine.read_history(sid, n)
    }
    fn send_command(&self, cmd: SupervisorCommand) -> Result<(), String> {
        let mut c = self.c.lock().unwrap();
        c.commands += 1;
        if let SupervisorCommand::Composer(req) = &cmd
            && matches!(req.action, omp_protocol::ComposerAction::Predict { sentence: false, .. })
        {
            c.word_probes += 1;
        }
        drop(c);
        self.engine.send_command(cmd)
    }
    fn last_active_session_id(&self) -> Result<Option<String>, SqliteError> {
        self.engine.last_active_session_id()
    }
    fn session_file_for(&self, sid: &str) -> Result<Option<String>, SqliteError> {
        self.engine.session_file_for(sid)
    }
    fn auth_status(&self) -> AuthStatus {
        self.engine.auth_status()
    }
    fn host_telemetry(&self) -> (u64, usize) {
        self.engine.host_telemetry()
    }
    fn subscribe_notifications(&self) -> mpsc::Receiver<SupervisorNotification> {
        self.engine.subscribe_notifications()
    }
    fn set_waker(&self, w: Option<FrontendWaker>) {
        self.engine.set_waker(w)
    }
    fn get_blob(&self, s: &str) -> Option<Vec<u8>> {
        self.engine.get_blob(s)
    }
    fn shutdown(&self) -> Result<(), String> {
        self.engine.shutdown()
    }
}

fn run_engine(base: &Path, runtime: &Path, db: &Path) -> SupervisorEngine {
    let native = runtime.join("runtime/native");
    let cfg = WorkerRuntimeConfig {
        repo_root: runtime.into(),
        agent_dir: base.join("agent"),
        session_dir: base.join("sessions"),
        daemon_dir: base.join("daemon"),
        home_dir: base.join("home"),
        temp_dir: base.join("tmp"),
        natives_dir: native,
        persistent_auth: true,
        default_model: Some("loopback/loopback-model".into()),
        extra_env: vec![],
        scrub_ambient_providers: true,
    };
    SupervisorEngine::open_with_config(db, DEFAULT_MAX_CONCURRENT_LSP, cfg).expect("engine")
}

fn contains(rt: &Rt, s: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.text.as_deref().is_some_and(|v| v.contains(s)))
}

fn frame(rt: &mut Rt) {
    rt.frame(0.016);
}

fn until(rt: &mut Rt, pred: impl Fn(&Rt) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(35);
    while !pred(rt) {
        assert!(
            Instant::now() < deadline,
            "frame timeout {:?}",
            rt.state.last_error()
        );
        thread::sleep(Duration::from_millis(15));
        frame(rt);
    }
}

fn send(rt: &mut Rt, obs: &Observed, stage: &str, mark: &str) -> String {
    let expected = format!("ANS{}", &mark[2..]);
    let done = format!("DONE{}", &mark[2..]);
    rt.click("composer-input");
    rt.state.composer_mut().insert(mark);
    obs.reset();
    let previous = rt.state.active_turns().len();
    let was_hot = rt
        .state
        .session_items()
        .iter()
        .any(|i| i.summary.session_id == rt.state.active_session_id() && i.is_hot);
    let start = now();
    rt.key(KeyEvent::from(Key::Enter));
    let after_key = now();
    let mut first = None;
    let mut echo = None;
    let mut state = None;
    let mut cancel = None;
    let mut hydrating = false;
    let mut n = 0;
    let mut max_frame: f64 = 0.0;
    let mut slow_frames = 0;
    let sid = rt.state.active_session_id().to_owned();
    while now() - start < 35000.0 {
        let f = now();
        frame(rt);
        let t = now();
        n += 1;
        max_frame = max_frame.max(t - f);
        if t - f > 16.67 {
            slow_frames += 1;
        }
        hydrating |= rt.state.is_active_hydrating();
        if echo.is_none() && contains(rt, mark) {
            echo = Some(t - start);
        }
        if state.is_none() && rt.state.block_bodies().values().any(|s| s.contains(&expected)) {
            state = Some(t - start);
        }
        if first.is_none() && contains(rt, &expected) {
            first = Some(t - start);
            if mark.starts_with("QZABORT") {
                cancel = Some(now());
                rt.click("composer-stop");
            }
        }
        if rt.state.last_error().is_some() {
            break;
        }
        if !rt.state.is_active_streaming() && (cancel.is_some() || contains(rt, &done)) {
            break;
        }
        thread::sleep(Duration::from_millis(15));
    }
    let end = now();
    let ok = first.is_some()
        && !rt.state.is_active_streaming()
        && rt.state.last_error().is_none()
        && (cancel.is_some() || contains(rt, &done));
    emit(
        json!({"case":"turn","stage":stage,"mark":mark,"start":start,"key":after_key-start,
          "echo":echo,"state":state,"body":first,"end":end-start,"cancel_end":cancel.map(|t|end-t),
          "was_hot":was_hot,"hydrating":hydrating,"workers":rt.state.active_workers(),"before":previous,
          "entries":rt.state.active_turns().len(),"frames":n,"max_frame":max_frame,"frames_gt16":slow_frames,
          "reads":obs.reset(),"ok":ok,"err":rt.state.last_error()}),
    );
    assert!(ok, "incomplete {stage} {}", mark);
    if let Some(t) = cancel {
        assert!(end - t < 1000.0, "abort took >=1s");
    }
    sid
}

fn switch(rt: &mut Rt, obs: &Observed, sid: &str, expected: &str, stage: &str) {
    let key = format!("sidebar-session-{sid}");
    let pre = rt.state.active_workers();
    obs.reset();
    let was_hot = rt
        .state
        .session_items()
        .iter()
        .find(|s| s.summary.session_id == sid)
        .unwrap()
        .is_hot;
    let t = now();
    rt.click(&key);
    let clicked = now();
    frame(rt);
    let end = now();
    let ready = contains(rt, expected);
    assert_eq!(pre, rt.state.active_workers());
    let ok = sid == rt.state.active_session_id()
        && rt.state.active_turns().iter().all(|i| i.session_id == sid)
        && ready;
    let reads = obs.reset();
    assert_eq!(reads["commands"], 0);
    emit(
        json!({"case":"switch","stage":stage,"click":clicked-t,"frame":end-t,"ready":ready,"ok":ok,"was_hot":was_hot,
               "workers_before":pre,"workers_after":rt.state.active_workers(),"entries":rt.state.active_turns().len(),"reads":reads}),
    );
    assert!(ok, "switch {stage} {expected}");
}

fn new_session(rt: &mut Rt, obs: &Observed) {
    obs.reset();
    let started = now();
    rt.click("sidebar-new-session");
    frame(rt);
    let elapsed = now() - started;
    assert_eq!(rt.state.screen(), omp_app::ShellScreen::Welcome);
    emit(json!({"case":"new_session","frame":elapsed,"reads":obs.reset()}));
}

fn shell(base: &Path, runtime: &Path, stage: &str, tag: &str) {
    let start = now();
    let db = base.join("home/mtp.db");
    let obs = Arc::new(Observed {
        engine: run_engine(base, runtime, &db),
        c: Mutex::default(),
    });
    let opened = now();
    let mut shell = OmpAppShell::new_with_ui_state(obs.clone(), Some(base.join("home/ui_state.json")));
    let b = base.join("other");
    fs::create_dir_all(&b).unwrap();
    shell.register_workspace_target(WorkspaceTarget {
        root_id: "second".into(),
        label: "other".into(),
        repo_root: b.display().to_string(),
        cwd: b.display().to_string(),
        branch: "main".into(),
    });
    shell.refresh_sessions(32).unwrap();
    shell.probe_initial_auth();
    let mut rt = shell
        .into_app()
        .headless_runtime((1280., 820.), Env::new(false, 1.0));
    rt.frame(0.0);
    let mounted = now();
    until(&mut rt, |r| r.state.auth_status().configured);
    let auth = now();
    emit(
        json!({"case":"startup","stage":stage,"start":start,"engine":opened-start,"mount":mounted-start,
        "auth":auth-start,"workers":rt.state.active_workers(),"history":rt.state.active_turns().len(),"reads":obs.reset(),"procwatch":memory()}),
    );
    if stage == "probe" {
        wait_client();
        until(&mut rt, |r| r.state.active_workers() == 0);
        assert_eq!(obs.engine.host_telemetry().1, 0);
        emit(
            json!({"case":"reaped","after_auth":now()-auth,"workers":rt.state.active_workers(),"procwatch":memory()}),
        );
        wait_client();
    }
    let mark = |s: &str| format!("QZ{s}{tag}");
    if stage == "start" {
        let a = send(&mut rt, &obs, "fresh", &mark("FIRST"));
        for k in 0..3 {
            send(&mut rt, &obs, "hot", &mark(&format!("HOT{k}")));
        }
        new_session(&mut rt, &obs);
        let b = send(&mut rt, &obs, "same_new", &mark("SAME"));
        assert_ne!(a, b);
        for i in 0..10 {
            switch(&mut rt, &obs, &a, &format!("ANSHOT2{tag}"), "cold_a");
            switch(&mut rt, &obs, &b, &format!("ANSSAME{tag}"), "hot_b");
            if i == 9 {
                switch(&mut rt, &obs, &a, &format!("ANSHOT2{tag}"), "cold_a");
            }
        }
        send(&mut rt, &obs, "same_return", &mark("BACK"));
        new_session(&mut rt, &obs);
        rt.click("welcome-workspace-pill");
        frame(&mut rt);
        assert_eq!(rt.state.active_root_id(), "second");
        let c = send(&mut rt, &obs, "other_new", &mark("OTHER"));
        assert_ne!(a, c);
        switch(&mut rt, &obs, &a, &format!("ANSBACK{tag}"), "hot_a");
        send(&mut rt, &obs, "hot_return", &mark("RETURN"));
        fs::write(base.join("keys"), format!("{a}\n{b}\n{c}")).unwrap();
    } else if stage == "restart" {
        let f = fs::read_to_string(base.join("keys")).unwrap();
        let keys: Vec<_> = f.lines().collect();
        assert_eq!(rt.state.active_session_id(), keys[0]);
        assert_eq!(rt.state.active_workers(), 0);
        assert!(contains(&rt, &format!("ANSRETURN{tag}")));
        switch(&mut rt, &obs, keys[1], &format!("ANSSAME{tag}"), "restart_b");
        switch(&mut rt, &obs, keys[0], &format!("ANSRETURN{tag}"), "restart_a");
        send(&mut rt, &obs, "cold_restart", &mark("COLD"));
        send(&mut rt, &obs, "abort", &mark("ABORT"));
        send(&mut rt, &obs, "resend", &mark("RESEND"));
        send(&mut rt, &obs, "delay300", &mark("DELAY"));
        send(&mut rt, &obs, "stream75", &mark("FLOW"));
    }
    rt.state.flush_ui_state();
    drop(rt);
    let ts = now();
    obs.shutdown().unwrap();
    emit(json!({"case":"shutdown","stage":stage,"elapsed":now()-ts,"procwatch":memory()}));
}

// Synchronization points for whole-tree sampling while streams are held open.
fn wait_client() {
    let mut a = String::new();
    assert_ne!(io::stdin().read_line(&mut a).unwrap(), 0);
}

fn main() {
    let a: Vec<_> = env::args().collect();
    let base = PathBuf::from(&a[1]);
    let runtime = PathBuf::from(&a[2]);
    assert!(
        base.join("agent/models.yml").is_file(),
        "use scripts/bench_4_0.py --portable"
    );
    assert!(omp_supervisor::worker_client::portable_worker_entry(&runtime).is_some());
    assert!(env::var_os("OMP_WORKER_CLI").is_none() && env::var_os("OMP_BUN_BIN").is_none());
    match a[3].as_str() {
        "math" => memory_cases::math(&base, &runtime),
        "conversation" => memory_cases::conversation(&base, &runtime, a[5].parse().unwrap()),
        "cold" => cold(&base, &runtime, a[4].parse().unwrap(), a[5].parse().unwrap()),
        "parallel" => parallel(&base, &runtime, a[4].parse().unwrap()),
        "start" | "restart" | "probe" => shell(&base, &runtime, &a[3], &a[4]),
        _ => panic!("unknown portable benchmark"),
    }
}
