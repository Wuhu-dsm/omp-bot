use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use omp_app::{OmpAppShell, ShellScreen};
use omp_app::shell::welcome::WorkspaceTarget;
use omp_protocol::BlockStatus;
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, SupervisorEngine, WorkerRuntimeConfig};
use rune::{Key, KeyEvent, Runtime};

use crate::harness::{IsoTempDir, has_text, launch_headless};
use crate::loopback_llm::{LoopbackLlmServer, LoopbackTurnScript, default_unique_turn};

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
        let Ok(entries) = std::fs::read_dir(&cur) else {
            continue;
        };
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
) {
    let mut changed = Vec::new();
    for key in before.keys().chain(after.keys()).collect::<HashSet<_>>() {
        if before.get(key) != after.get(key) {
            changed.push(key.clone());
        }
    }
    assert!(changed.is_empty(), "~/.omp/ was modified during L2.5 test: {changed:?}");
}

fn pump_until<F>(rt: &mut Runtime<OmpAppShell>, timeout: Duration, label: &str, mut pred: F)
where
    F: FnMut(&Runtime<OmpAppShell>) -> bool,
{
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        rt.frame(0.016);
        if pred(rt) {
            return;
        }
        thread::sleep(Duration::from_millis(15));
    }
    panic!(
        "timed out waiting for {label}; screen={:?}, sid={}, streaming={}, turns={}, err={:?}, auth={:?}",
        rt.state.screen(),
        rt.state.active_session_id(),
        rt.state.is_active_streaming(),
        rt.state.active_turns().len(),
        rt.state.last_error(),
        rt.state.auth_status(),
    );
}

fn send_prompt_text(rt: &mut Runtime<OmpAppShell>, text: &str) {
    rt.click("composer-input");
    rt.state.composer_mut().insert(text);
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
}

#[test]
fn l25_m1_fullstack_journey() {
    let omp_dir = user_omp_dir();
    let omp_before = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();

    let tmp = IsoTempDir::new("omp-l25-m1-");
    let root = tmp.path();
    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("canonicalize repo root");
    // Only take binaries from the bundle. The profile, model and workspaces stay isolated.
    let (repo_root, natives_dir) = if let Some(path) = std::env::var_os("OMP_TEST_PORTABLE_ROOT") {
        let pkg = PathBuf::from(path);
        assert!(pkg.is_absolute() && omp_supervisor::worker_client::portable_worker_entry(&pkg).is_some());
        assert!(std::env::var_os("OMP_WORKER_CLI").is_none(), "worker override would invalidate the package test");
        (pkg.clone(), pkg.join("runtime/native"))
    } else {
        let native = repo_root.join("vendor/oh-my-pi/packages/natives/native");
        assert!(native.join("pi_natives.win32-x64.node").is_file(), "missing native addon at {}", native.display());
        (repo_root, native)
    };

    let work_a = root.join("work-a");
    let work_b = root.join("work-b");
    let agent_dir = root.join("agent");
    let session_dir = root.join("sessions");
    let daemon_dir = root.join("daemon");
    let home_dir = root.join("home");
    let temp_dir = root.join("tmp");
    for d in [&work_a, &work_b, &agent_dir, &session_dir, &daemon_dir, &home_dir, &temp_dir] {
        std::fs::create_dir_all(d).unwrap();
    }

    // Configure always-ask bash approval mode + isolated Loopback LLM provider.
    std::fs::write(agent_dir.join("config.yml"), "tools:\n  approvalMode: always-ask\n").unwrap();
    let llm = LoopbackLlmServer::start();
    llm.write_models_yml(&agent_dir);

    let cfg = WorkerRuntimeConfig {
        repo_root,
        agent_dir,
        session_dir,
        daemon_dir,
        home_dir: home_dir.clone(),
        temp_dir,
        natives_dir,
        persistent_auth: true,
        default_model: Some("loopback/loopback-model".into()),
        extra_env: Vec::new(),
        scrub_ambient_providers: true,
    };

    let db_path = home_dir.join("mtp.db");
    let ui_state_path = home_dir.join("ui_state.json");
    let sentinel_deny = work_a.join("sentinel_deny.txt");
    let sentinel_allow = work_a.join("sentinel_allow.txt");
    let sentinel_deny_bash = sentinel_deny.to_string_lossy().replace('\\', "/");
    let sentinel_allow_bash = sentinel_allow.to_string_lossy().replace('\\', "/");

    let (t1_r, t1_b) = default_unique_turn(1, "Architecture Overview");
    let (t2_r, t2_b) = default_unique_turn(2, "Follow-up Verification");
    let (tb_r, tb_b) = default_unique_turn(3, "Session B Context");
    let (resend_r, resend_b) = default_unique_turn(4, "Post-Abort Resend");
    let (deny_r, deny_b) = default_unique_turn(5, "Denied Bash Follow-up");
    let (allow_r, allow_b) = default_unique_turn(6, "Allowed Bash Execution Completed");

    let committed_turns_before_restart: usize;
    let sid_a: String;

    {
        let engine = Arc::new(
            SupervisorEngine::open_with_config(&db_path, DEFAULT_MAX_CONCURRENT_LSP, cfg.clone())
                .expect("open supervisor"),
        );
        let mut shell = OmpAppShell::new_with_ui_state(engine.clone(), Some(ui_state_path.clone()));
        shell.register_workspace_target(WorkspaceTarget {
            root_id: "root-a".into(),
            label: "work-a".into(),
            repo_root: work_a.to_string_lossy().into_owned(),
            cwd: work_a.to_string_lossy().into_owned(),
            branch: "main".into(),
        });
        shell.register_workspace_target(WorkspaceTarget {
            root_id: "root-b".into(),
            label: "work-b".into(),
            repo_root: work_b.to_string_lossy().into_owned(),
            cwd: work_b.to_string_lossy().into_owned(),
            branch: "main".into(),
        });
        // Select root-a as primary welcome target.
        shell.cycle_welcome_target();
        assert_eq!(shell.active_root_id(), "root-a");
        shell.probe_initial_auth();

        let mut rt = launch_headless(shell);
        pump_until(&mut rt, Duration::from_secs(30), "initial auth configured", |r| {
            r.state.auth_status().configured
        });
        assert_eq!(rt.state.auth_status().provider.as_deref(), Some("loopback"));
        assert_eq!(rt.state.auth_status().model_id.as_deref(), Some("loopback-model"));

        // 1. Multi-turn follow-up on Session A (zero overwrite).
        llm.push_turn(LoopbackTurnScript::Text { reasoning: t1_r, body: t1_b });
        send_prompt_text(&mut rt, "第一轮问题：请介绍架构概览");
        sid_a = rt.state.active_session_id().to_string();
        pump_until(&mut rt, Duration::from_secs(30), "turn 1 completed", |r| {
            !r.state.is_active_streaming() && r.state.active_turns().len() >= 2
        });
        let turn1_asst_id = rt.state.active_turns()[1].entry_id.clone();

        llm.push_turn(LoopbackTurnScript::Text { reasoning: t2_r, body: t2_b });
        send_prompt_text(&mut rt, "第二轮追问：确认历史未被覆盖");
        pump_until(&mut rt, Duration::from_secs(30), "turn 2 completed", |r| {
            !r.state.is_active_streaming() && r.state.active_turns().len() >= 4
        });
        assert_eq!(rt.state.active_turns()[1].entry_id, turn1_asst_id);
        assert_ne!(rt.state.active_turns()[3].entry_id, turn1_asst_id);
        assert!(has_text(&rt, "Architecture Overview"));
        assert!(has_text(&rt, "Follow-up Verification"));

        // 2. Create Session B on root-b so we can exercise A -> B -> A pure read-only switches.
        rt.click("sidebar-new-session");
        rt.frame(0.016);
        rt.click("welcome-workspace-pill");
        rt.frame(0.016);
        assert_eq!(rt.state.active_root_id(), "root-b");
        llm.push_turn(LoopbackTurnScript::Text { reasoning: tb_r, body: tb_b });
        send_prompt_text(&mut rt, "会话B初始化");
        let sid_b = rt.state.active_session_id().to_string();
        assert_ne!(sid_a, sid_b);
        pump_until(&mut rt, Duration::from_secs(30), "session B turn completed", |r| {
            !r.state.is_active_streaming() && r.state.active_turns().len() >= 2
        });

        // Switch back to Session A (read-only, 0 worker spawns).
        let workers_before_switch = rt.state.active_workers();
        rt.click(&format!("sidebar-session-{sid_a}"));
        rt.frame(0.016);
        assert_eq!(rt.state.active_session_id(), sid_a);
        assert_eq!(rt.state.active_workers(), workers_before_switch);
        assert_eq!(rt.state.active_turns().len(), 4);

        // 3. < 1s abort + resend on Session A.
        llm.push_turn(LoopbackTurnScript::SlowStream {
            reasoning: "Starting long stream analysis for abort latency check.".into(),
            initial_chunk: "Slow stream started...".into(),
            hold_ms: 8_000,
        });
        send_prompt_text(&mut rt, "触发慢流式以便测试中断");
        pump_until(&mut rt, Duration::from_secs(20), "slow stream active", |r| {
            r.state.is_active_streaming()
                && r.find("composer-stop").is_some()
                && has_text(r, "Slow stream started...")
        });
        let abort_t0 = Instant::now();
        rt.click("composer-stop");
        assert!(rt.state.is_abort_requested());
        pump_until(&mut rt, Duration::from_secs(5), "abort completed", |r| {
            !r.state.is_active_streaming()
        });
        let abort_ms = abort_t0.elapsed().as_millis();
        assert!(abort_ms < 1_000, "abort took {abort_ms} ms (>= 1000 ms)");

        llm.push_turn(LoopbackTurnScript::Text { reasoning: resend_r, body: resend_b });
        send_prompt_text(&mut rt, "中断后重发消息");
        pump_until(&mut rt, Duration::from_secs(30), "post-abort resend completed", |r| {
            !r.state.is_active_streaming() && has_text(r, "Post-Abort Resend")
        });

        // 4. Real bash tool approval: A -> B -> A during pending approval, 500ms guard, Deny (0 side-effect), AllowOnce (creates sentinel).
        llm.push_turn(LoopbackTurnScript::ToolCall {
            tool_call_id: "tc-deny-1".into(),
            tool_name: "bash".into(),
            arguments_json: format!(r#"{{"command":"echo denied > \"{}\""}}"#, sentinel_deny_bash),
            follow_up_reasoning: deny_r,
            follow_up_body: deny_b,
        });
        send_prompt_text(&mut rt, "请执行会被拒绝的 bash 工具");
        pump_until(&mut rt, Duration::from_secs(20), "deny approval prompted", |r| {
            r.state.pending_approval().is_some()
        });
        assert!(
            rt.state
                .active_turns()
                .iter()
                .flat_map(|t| &t.blocks)
                .filter(|b| b.segment_id == "tool-tc-deny-1")
                .all(|b| b.status != BlockStatus::Done),
            "pending toolCall must NOT show Done before toolResult"
        );

        // Switch A -> B -> A while A has a pending approval!
        rt.click(&format!("sidebar-session-{sid_b}"));
        rt.frame(0.016);
        assert_eq!(rt.state.active_session_id(), sid_b);
        assert!(rt.state.pending_approval().is_none());
        assert!(has_text(&rt, "待确认审批"));

        thread::sleep(Duration::from_millis(550));
        rt.click(&format!("sidebar-session-{sid_a}"));
        rt.frame(0.016);
        assert_eq!(rt.state.active_session_id(), sid_a);
        assert!(rt.state.pending_approval().is_some());

        // Right after switch-back, 500ms guard MUST block immediate allow!
        rt.state.resolve_active_approval(true);
        assert!(rt.state.pending_approval().is_some(), "500ms guard must reset on switch-back");

        // Deny executes immediately with 0 side effects.
        rt.click("approval-deny");
        pump_until(&mut rt, Duration::from_secs(20), "denied turn completed", |r| {
            !r.state.is_active_streaming() && has_text(r, "Denied Bash Follow-up")
        });
        assert!(!sentinel_deny.exists(), "denied bash tool must NOT create sentinel_deny.txt");

        // Now AllowOnce real bash tool call.
        llm.push_turn(LoopbackTurnScript::ToolCall {
            tool_call_id: "tc-allow-1".into(),
            tool_name: "bash".into(),
            arguments_json: format!(r#"{{"command":"echo allowed-ok > \"{}\""}}"#, sentinel_allow_bash),
            follow_up_reasoning: allow_r,
            follow_up_body: allow_b,
        });
        send_prompt_text(&mut rt, "请执行允许一次的 bash 工具");
        pump_until(&mut rt, Duration::from_secs(20), "allow approval prompted", |r| {
            r.state.pending_approval().is_some()
        });
        thread::sleep(Duration::from_millis(550));
        rt.frame(0.6);
        rt.click("approval-allow-once");
        pump_until(&mut rt, Duration::from_secs(30), "allowed turn completed", |r| {
            !r.state.is_active_streaming() && has_text(r, "Allowed Bash Execution Completed")
        });
        assert!(sentinel_allow.is_file(), "allowed bash tool must create sentinel_allow.txt");
        committed_turns_before_restart = rt.state.active_turns().len();

        rt.state.flush_ui_state();
        drop(rt);
        engine.shutdown().expect("shutdown supervisor 1");
    }

    // 5. Cold restart fidelity + 宿主 待机 (0 worker spawns on restart!) + post-restart new session send.
    let engine2 = Arc::new(
        SupervisorEngine::open_with_config(&db_path, DEFAULT_MAX_CONCURRENT_LSP, cfg)
            .expect("reopen supervisor"),
    );
    let shell2 = OmpAppShell::new_with_ui_state(engine2.clone(), Some(ui_state_path));
    let mut rt2 = launch_headless(shell2);
    assert_eq!(rt2.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt2.state.active_session_id(), sid_a);
    assert_eq!(rt2.state.active_workers(), 0, "cold restart with history must stay 宿主 待机");
    assert!(rt2.state.auth_status().configured, "cold restart must restore cached auth_status");
    assert!(rt2.state.auth_status().model_id.is_some(), "cold restart must restore model_id");
    assert!(has_text(&rt2, "宿主 待机"));
    assert!(!has_text(&rt2, "未选择模型"));
    assert_eq!(rt2.state.active_turns().len(), committed_turns_before_restart);
    assert!(has_text(&rt2, "Allowed Bash Execution Completed"));

    // 6. Post-restart new session send: guards against MtpReader WAL snapshot pinning by startup get_setting!
    let (post_r, post_b) = default_unique_turn(7, "Post-Restart New Session Visible");
    llm.push_turn(LoopbackTurnScript::Text { reasoning: post_r, body: post_b });
    rt2.click("sidebar-new-session");
    rt2.frame(0.016);
    assert_eq!(rt2.state.screen(), ShellScreen::Welcome);
    send_prompt_text(&mut rt2, "重启后新建会话 2+2");
    pump_until(&mut rt2, Duration::from_secs(30), "post-restart new session completed", |r| {
        !r.state.is_active_streaming()
            && r.state.active_turns().len() >= 2
            && has_text(r, "Post-Restart New Session Visible")
    });
    assert!(has_text(&rt2, "重启后新建会话 2+2"));
    let (scroll_rect, _) = rt2.presented("transcript-scroll").expect("post-restart transcript-scroll");
    let turn0_key = omp_app::shell::transcript::turn_row_key(&rt2.state.active_turns()[0]);
    let turn1_key = omp_app::shell::transcript::turn_row_key(&rt2.state.active_turns()[1]);
    let (t0_rect, t0_op) = rt2.presented(&turn0_key).expect("post-restart user turn presented");
    let (t1_rect, t1_op) = rt2.presented(&turn1_key).expect("post-restart assistant turn presented");
    assert!(t0_op > 0.9 && t1_op > 0.9 && t0_rect[3] > 20.0 && t1_rect[3] > 20.0);
    assert!(t0_rect[1] >= scroll_rect[1] - 1.0 && t1_rect[1] + t1_rect[3] <= scroll_rect[1] + scroll_rect[3] + 1.0);

    drop(rt2);
    engine2.shutdown().expect("shutdown supervisor 2");

    assert_clean_runtime_logs(&home_dir);

    let omp_after = omp_dir.as_deref().map(snapshot_dir).unwrap_or_default();
    assert_omp_untouched(&omp_before, &omp_after);
}

fn assert_clean_runtime_logs(home_dir: &Path) {
    let worker_log = home_dir.join("logs/worker.log");
    if worker_log.is_file() {
        let text = std::fs::read_to_string(&worker_log).unwrap_or_default();
        for bad in ["panicked at", "FATAL", "UnhandledPromiseRejection", "SIGSEGV"] {
            assert!(!text.contains(bad), "fatal marker '{bad}' in worker.log:\n{text}");
        }
        for local_rpc in [
            " slow-rpc] method=open_session ",
            " slow-rpc] method=evict_cold ",
            " slow-rpc] method=probe_auth ",
            " slow-rpc] method=check_auth ",
            " slow-rpc] method=configure_auth ",
            " slow-rpc] method=abort_turn ",
            " slow-rpc] method=resolve_approval ",
            " slow-rpc] method=shutdown ",
        ] {
            assert!(!text.contains(local_rpc), "local slow-rpc '{local_rpc}' in worker.log:\n{text}");
        }
    }
    let omp_logs = home_dir.join(".omp/logs");
    if omp_logs.is_dir() {
        for entry in std::fs::read_dir(&omp_logs).into_iter().flatten().flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) != Some("log") {
                continue;
            }
            let text = std::fs::read_to_string(&p).unwrap_or_default();
            for bad in [
                "Session lease request timed out",
                "Cannot find module",
                "Usage: bun runtime/omp-worker",
            ] {
                assert!(!text.contains(bad), "OMP log anomaly '{bad}' in {}:\n{text}", p.display());
            }
        }
    }
}
