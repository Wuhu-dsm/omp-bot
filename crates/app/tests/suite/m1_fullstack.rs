use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use omp_app::{OmpAppShell, ShellScreen};
use omp_app::shell::welcome::WorkspaceTarget;
use omp_protocol::{BlockStatus, RenderBlock};
use serde_json::{Value, json};
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, SupervisorEngine, WorkerRuntimeConfig};
use rune::{Key, KeyEvent, Mods, Runtime};

use crate::harness::{IsoTempDir, has_text, launch_headless};
use crate::loopback_llm::{LoopbackLlmServer, LoopbackTurnScript, FOLLOW_UP, FRESH, RESUME, default_unique_turn, history_check};

const RESUME_REPLY: &str = "Continuing original session A after restart.";

type Message = (String, String, String); // entry ID, role, short body/preview

// Live projection folds toolResult into the call. A replay can expose it as an
// internal row and summarize the call from a different block. Compare the call ID.
fn message(id: &str, role: &str, preview: &str, blocks: &[RenderBlock]) -> Option<Message> {
    if role == "toolResult" { return None; }
    let body = blocks.iter().find(|b| b.segment_id.starts_with("tool-"))
        .map_or(preview, |b| b.segment_id.as_str());
    Some((id.into(), role.into(), body.into()))
}

fn transcript(rt: &Runtime<OmpAppShell>, sid: &str) -> Vec<Message> {
    assert_eq!(rt.state.active_session_id(), sid);
    rt.state.active_turns().iter().filter_map(|turn| {
        assert_eq!(turn.session_id, sid);
        message(&turn.entry_id, &turn.role, &turn.preview_text, &turn.blocks)
    }).collect()
}

fn valid_resume(before: &[Message], after: &[Message]) -> bool {
    let mut ids = HashSet::new();
    after.len() == before.len() + 2 && after.starts_with(before)
        && after.iter().all(|(id, _, _)| !id.is_empty() && ids.insert(id))
        && after[before.len()].1 == "user" && after[before.len()].2 == RESUME
        && after[before.len() + 1].1 == "assistant" && after[before.len() + 1].2 == RESUME_REPLY
}

fn assert_persisted(db: &Path, sid: &str, expected: &[Message], sessions: &Path) {
    // Read MTP directly so a JSONL overlay cannot hide a missed database commit.
    let tail = omp_supervisor::MtpReader::open(db).unwrap().get_committed_tail(sid, 256).unwrap().unwrap();
    let saved: Vec<Message> = tail.entries.iter().filter_map(|e| {
        assert_eq!(e.session_id, sid);
        message(&e.entry_id, &e.role, &e.preview_text, &e.blocks)
    }).collect();
    assert_eq!(saved, expected);
    let file = PathBuf::from(tail.meta.session_file.unwrap()).canonicalize().unwrap();
    assert!(file.starts_with(sessions.canonicalize().unwrap()));
    let mut new_messages = Vec::new();
    let mut ids = Vec::new();
    for line in std::fs::read_to_string(file).unwrap().lines().filter(|s| !s.is_empty()) {
        let row: Value = serde_json::from_str(line).unwrap();
        if row["type"] != "message" { continue; }
        let msg = &row["message"];
        if msg["role"] == "toolResult" { continue; }
        ids.push(row["id"].as_str().unwrap().to_owned());
        let text = match &msg["content"] {
            Value::String(s) => s.clone(),
            Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
            _ => continue,
        };
        if text == RESUME || text == RESUME_REPLY {
            new_messages.push((row["id"].as_str().unwrap().to_owned(), msg["role"].as_str().unwrap().to_owned(), text));
        }
    }
    assert!(ids.iter().eq(expected.iter().map(|m| &m.0)), "unexpected JSONL order: {ids:?}");
    assert_eq!(new_messages, &expected[expected.len() - 2..]);
}

// A fresh gate profile is the only writer. Never parse model or worker text as evidence.
macro_rules! checkpoint {
    ($name:ident, $actual:expr, $expected:expr) => {{
        case_eq!($name, $actual, $expected);
        if std::env::var("OMP_TEST_CHECKPOINTS").as_deref() == Ok("1") {
            use std::io::Write;
            let path = std::env::temp_dir().join("l25-m1.checkpoints");
            let mut file = std::fs::OpenOptions::new().append(true).create(true).open(path).unwrap();
            writeln!(file, "{}", stringify!($name)).unwrap();
        }
    }};
}

fn exactly_once(contents: &str, marker: &str) -> bool {
    contents.lines().eq([marker])
}

#[test]
fn rejects_incomplete_resume_and_repeated_approval() {
    let user = |content: &str| json!({"role":"user", "content":content});
    let reply = ("3".into(), "assistant".into(), RESUME_REPLY.into());
    let before = vec![("1".into(), "user".into(), "[[FIRST_A]]".into())];
    let mut after = vec![before[0].clone(), ("2".into(), "user".into(), RESUME.into()), reply];
    assert!(valid_resume(&before, &after));
    let first = user("[[FIRST_A]]");
    let answer = json!({"role":"assistant", "content":"Architecture Overview"});
    for key in [FOLLOW_UP, RESUME] {
        assert_eq!(history_check(&[first.clone(), answer.clone(), user(key)]), Some((key, true)));
        assert_eq!(history_check(&[first.clone(), user(key)]), Some((key, false)));
        assert_eq!(history_check(&[answer.clone(), user(key)]), Some((key, false)));
        assert_eq!(history_check(&[first.clone(), answer.clone(), user("[[FIRST_B]]"), user(key)]), Some((key, false)));
    }
    assert_eq!(history_check(&[user(FRESH)]), Some((FRESH, true)));
    assert_eq!(history_check(&[first, answer, user(FRESH)]), Some((FRESH, false)));
    after[2].0 = "1".into();
    assert!(!valid_resume(&before, &after));
    assert!(exactly_once("ok\n", "ok"));
    for bad in ["", "other\n", "ok\nok\n"] {
        assert!(!exactly_once(bad, "ok"));
    }
}

pub(crate) fn pump_until<F>(rt: &mut Runtime<OmpAppShell>, timeout: Duration, label: &str, mut pred: F)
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

pub(crate) fn send_prompt_text(rt: &mut Runtime<OmpAppShell>, text: &str) {
    rt.click("composer-input");
    rt.state.composer_mut().insert(text);
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(0.016);
}

#[cfg(windows)]
#[test]
fn hold_external_history_writer() {
    use std::os::windows::fs::OpenOptionsExt;
    use std::io::Write;
    let Some(path) = std::env::var_os("OMP_TEST_HISTORY_WRITER") else { return };
    // The child inherits the isolated gate profile. Deny FILE_SHARE_WRITE
    // while keeping the history open for normal readers.
    let path = PathBuf::from(path).canonicalize().unwrap();
    assert!(path.starts_with(std::env::temp_dir().canonicalize().unwrap()));
    let _file = std::fs::OpenOptions::new().read(true).write(true).share_mode(1).open(path).unwrap();
    println!("held");
    std::io::stdout().flush().unwrap();
    std::io::stdin().read_line(&mut String::new()).unwrap();
}

#[cfg(windows)]
fn external_writer(path: &Path) -> std::process::Child {
    use std::io::BufRead;
    use std::process::{Command, Stdio};
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact","m1_fullstack::hold_external_history_writer","--nocapture"])
        .env("OMP_TEST_HISTORY_WRITER",path)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let ready = std::io::BufReader::new(child.stdout.as_mut().unwrap()).lines()
        .any(|line| line.unwrap().ends_with("held"));
    assert!(ready && child.try_wait().unwrap().is_none());
    child
}

#[test]
fn l25_m1_fullstack_journey() {
    let tmp = IsoTempDir::new("omp-l25-m1-");
    let root = tmp.path();
    let (repo_root, natives_dir) = crate::harness::worker_paths();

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
        session_dir: session_dir.clone(),
        daemon_dir,
        home_dir: home_dir.clone(),
        temp_dir,
        natives_dir,
        persistent_auth: true,
        default_model: Some("loopback/loopback-model".into()),
        extra_env: Vec::new(),
        scrub_ambient_providers: true,
    };

    for path in [&cfg.agent_dir, &cfg.session_dir, &cfg.daemon_dir, &cfg.home_dir, &cfg.temp_dir] {
        assert!(path.canonicalize().unwrap().starts_with(root.canonicalize().unwrap()));
    }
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

    let marker = format!("allowed-{}", root.file_name().unwrap().to_string_lossy());
    let before_restart;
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
        send_prompt_text(&mut rt, "第一轮问题：请介绍架构概览 [[FIRST_A]]");
        sid_a = rt.state.active_session_id().to_string();
        assert!(rt.find("composer-card").is_some() && rt.find("composer-tray").is_none());
        let nodes = rt.elements();
        // The sidebar title contains the question too. Only count the actual transcript.
        let question = nodes.iter().find(|e| e.path.contains("/transcript-content/")
            && e.text.as_deref() == Some("第一轮问题：请介绍架构概览 [[FIRST_A]]"))
            .expect("first paint contains the submitted question");
        assert!(nodes.iter().any(|e| e.radius == 21.0 && question.path.starts_with(&e.path)),
            "expected a 21 px user bubble around {}", question.path);
        pump_until(&mut rt, Duration::from_secs(30), "turn 1 completed", |r| {
            !r.state.is_active_streaming() && r.state.active_turns().len() >= 2
        });
        let turn1_asst_id = rt.state.active_turns()[1].entry_id.clone();
        case_eq!(first_turn, (rt.state.active_turns().len(), has_text(&rt, "Architecture Overview")), (2, true));

        llm.push_turn(LoopbackTurnScript::Text { reasoning: t2_r, body: t2_b });
        send_prompt_text(&mut rt, FOLLOW_UP);
        pump_until(&mut rt, Duration::from_secs(30), "turn 2 completed", |r| {
            !r.state.is_active_streaming() && r.state.active_turns().len() >= 4
        });
        assert_eq!(rt.state.active_turns()[1].entry_id, turn1_asst_id);
        assert_ne!(rt.state.active_turns()[3].entry_id, turn1_asst_id);
        assert!(has_text(&rt, "Architecture Overview"));
        assert!(has_text(&rt, "Follow-up Verification"));
        let turns = rt.state.active_turns();
        assert_eq!(turns.len(), 4);
        assert_eq!(turns.iter().map(|t| &t.entry_id).collect::<HashSet<_>>().len(), 4);
        case_eq!(follow_up, llm.history_for(FOLLOW_UP), [true]);

        let thoughts: Vec<_> = turns.iter().flat_map(|t| &t.blocks)
            .filter(|b| b.category == omp_protocol::RenderBlockCategory::Thinking)
            .map(|b| b.block_id.clone()).collect();
        assert_eq!(thoughts.len(), 2);
        assert!(rt.state.expanded_thinking().is_empty());
        for expected in [2, 0] {
            rt.key(KeyEvent { key: Key::Command('t'), mods: Mods::CTRL | Mods::CMD });
            rt.frame(0.016);
            assert_eq!(thoughts.iter().filter(|id| rt.state.is_thinking_expanded(id)).count(), expected);
        }
        case_eq!(all_thoughts, rt.state.expanded_thinking().len(), 0);

        // 2. Create Session B on root-b so we can exercise A -> B -> A pure read-only switches.
        rt.click("sidebar-new-session");
        rt.frame(0.016);
        rt.click("welcome-workspace-pill");
        rt.frame(0.016);
        assert_eq!(rt.state.active_root_id(), "root-b");
        llm.push_turn(LoopbackTurnScript::Text { reasoning: tb_r, body: tb_b });
        send_prompt_text(&mut rt, "会话B初始化 [[FIRST_B]]");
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

        // Real Worker delivery continues behind the Paris backdrop.
        rt.click("landscape-picker-toggle");
        rt.frame(0.016);
        rt.click("landscape-unity");
        rt.frame(0.016);
        assert!(rt.find("scenery-backdrop").is_some());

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
        rt.click("landscape-egg");
        rt.frame(0.016);
        assert!(rt.find("scenery-egg-active").is_some());
        assert!(rt.find("composer-stop").is_none());
        rt.key(KeyEvent::from(Key::Escape));
        rt.frame(0.016);
        case_eq!(scenery_stream, (rt.state.is_active_streaming(), rt.state.is_abort_requested(),
            has_text(&rt, "Slow stream started...")), (true, false, true));
        assert!(rt.find("composer-stop").is_some());
        let abort_t0 = Instant::now();
        rt.click("composer-stop");
        assert!(rt.state.is_abort_requested());
        pump_until(&mut rt, Duration::from_secs(5), "abort completed", |r| {
            !r.state.is_active_streaming()
        });
        let abort_ms = abort_t0.elapsed().as_millis();
        assert!(abort_ms < 1_000, "abort took {abort_ms} ms (>= 1000 ms)");

        assert!(has_text(&rt, "Slow stream started..."));
        assert!(rt.find("composer-send").is_some());
        llm.push_turn(LoopbackTurnScript::Text { reasoning: resend_r, body: resend_b });
        send_prompt_text(&mut rt, "中断后重发消息");
        pump_until(&mut rt, Duration::from_secs(30), "post-abort resend completed", |r| {
            !r.state.is_active_streaming() && has_text(r, "Post-Abort Resend")
        });

        case_eq!(abort_resend, has_text(&rt, "Post-Abort Resend"), true);

        // 4. Real bash tool approval: A -> B -> A during pending approval, 500ms guard, Deny (0 side-effect), AllowOnce (creates sentinel).
        llm.push_turn(LoopbackTurnScript::ToolCall {
            tool_call_id: "tc-deny-1".into(),
            tool_name: "bash".into(),
            arguments_json: format!(r#"{{"command":"echo denied >> \"{}\""}}"#, sentinel_deny_bash),
            follow_up_reasoning: deny_r,
            follow_up_body: deny_b,
        });
        send_prompt_text(&mut rt, "请执行会被拒绝的 bash 工具");
        pump_until(&mut rt, Duration::from_secs(20), "deny approval prompted", |r| {
            r.state.pending_approval().is_some()
        });
        let pending = rt.state.active_turns().iter().flat_map(|t| &t.blocks)
            .find(|b| b.segment_id == "tool-tc-deny-1").expect("pending bash call must exist");
        assert_ne!(pending.status, BlockStatus::Done);
        let before_switch = rt.state.active_workers();
        // Switch A -> B -> A while A has a pending approval!
        rt.click(&format!("sidebar-session-{sid_b}"));
        rt.frame(0.016);
        assert_eq!(rt.state.active_session_id(), sid_b);
        assert!(rt.state.pending_approval().is_none());
        assert!(has_text(&rt, "待确认审批"));

        thread::sleep(Duration::from_millis(550));
        rt.click(&format!("sidebar-session-{sid_a}"));
        rt.frame(0.016);
        case_eq!(switch_back, (rt.state.active_session_id(), rt.state.active_workers(),
            rt.state.is_active_read_only()), (sid_a.as_str(), before_switch, false));
        assert!(rt.state.pending_approval().is_some());

        // Right after switch-back, 500ms guard MUST block immediate allow!
        rt.state.resolve_active_approval(true);
        case_eq!(rearm, rt.state.pending_approval().is_some(), true);

        // Deny executes immediately with 0 side effects.
        rt.click("approval-deny");
        pump_until(&mut rt, Duration::from_secs(20), "denied turn completed", |r| {
            !r.state.is_active_streaming() && has_text(r, "Denied Bash Follow-up")
        });
        checkpoint!(deny, sentinel_deny.exists(), false);

        // A second tool call targets the exact same file. Two independent
        // Rune runtimes must see one request and keep separate drafts.
        llm.push_turn(LoopbackTurnScript::ToolCall {
            tool_call_id: "tc-deny-2".into(),
            tool_name: "bash".into(),
            arguments_json: json!({"command":format!("echo denied >> \"{sentinel_deny_bash}\"")}).to_string(),
            follow_up_reasoning: "Second refusal".into(),
            follow_up_body: "Denied again".into(),
        });
        send_prompt_text(&mut rt,"再请求一次相同路径");
        pump_until(&mut rt, Duration::from_secs(20), "second approval", |r| r.state.pending_approval().is_some());
        let mut peer = launch_headless(OmpAppShell::new_with_ui_state(engine.clone(), None));
        let left = rt.state.pending_approval().unwrap();
        let right = peer.state.pending_approval().expect("second window restores pending approval");
        assert_eq!(left.view, right.view);
        assert_ne!(left.gate.window_id, right.gate.window_id);
        assert_eq!(left.view.tool_call_id, "tc-deny-2");
        assert_eq!(peer.state.active_session_id(),sid_a);
        rt.state.composer_mut().insert("左窗草稿");
        peer.state.composer_mut().insert("右窗草稿");
        peer.click("approval-deny");
        pump_until(&mut peer, Duration::from_secs(20), "peer denied", |r| {
            !r.state.is_active_streaming() && has_text(r, "Denied again")
        });
        // No frame on the original window yet. Its still-displayed card is stale.
        thread::sleep(Duration::from_millis(520));
        assert!(rt.state.pending_approval().is_some());
        rt.state.resolve_active_approval(true);
        rt.frame(0.016);
        case_eq!(peer_approval, (rt.state.pending_approval().is_none(),rt.state.composer().text.as_str(),
            peer.state.composer().text.as_str()), (true,"左窗草稿","右窗草稿"));
        case_eq!(same_path, (sentinel_deny.exists(),has_text(&rt,"Denied again")), (false,true));
        rt.state.composer_mut().replace_text_recorded("");
        peer.state.composer_mut().replace_text_recorded("");

        // Hold the first response until we have observed the peer's queued
        // request. Replay its ID through the second handle while still queued.
        let count = llm.main_request_count();
        llm.push_turn(LoopbackTurnScript::SlowStream {
            reasoning: "Ordering".into(), initial_chunk: "Left is writing".into(), hold_ms: 15_000,
        });
        llm.push_turn(LoopbackTurnScript::Text { reasoning: String::new(), body: "Right done".into() });
        send_prompt_text(&mut rt,"左窗提交");
        pump_until(&mut peer,Duration::from_secs(10),"left writing in peer",|r| has_text(r,"Left is writing"));
        send_prompt_text(&mut peer, "右窗排队");
        pump_until(&mut rt, Duration::from_secs(10), "peer queue", |_| {
            !engine.read_view().get_session_view(&sid_a,5).unwrap().conversation.queue.is_empty()
        });
        let queued = engine.read_view().get_session_view(&sid_a,5).unwrap();
        assert_eq!(queued.conversation.queue.len(),1);
        let item = &queued.conversation.queue[0];
        let meta = queued.summary.unwrap();
        assert_eq!(item.text,"右窗排队");
        engine.handle().command_sink().send(omp_protocol::SupervisorCommand::SendPrompt(omp_protocol::SendPromptCmd {
            session_id: sid_a.clone(), root_id: meta.root_id, repo_root: meta.repo_root, cwd: meta.cwd,
            title_hint: meta.title, mode: meta.worker_mode, request_id: item.id.clone(), text: item.text.clone(),
            extras: Default::default(), model_override: None, start_meta: meta.start_meta,
        })).unwrap();
        assert_eq!(llm.main_request_count(),count+1);
        llm.release_main();
        pump_until(&mut rt,Duration::from_secs(15),"peer queue drained",|r| {
            !r.state.is_active_streaming() && has_text(r,"Right done")
        });
        pump_until(&mut peer,Duration::from_secs(10),"peer caught up",|r| has_text(r,"Right done"));
        let turns = transcript(&rt,&sid_a);
        assert_eq!(turns, transcript(&peer,&sid_a));
        let order = turns.iter().rev().take(4).map(|t| t.2.as_str()).collect::<Vec<_>>();
        case_eq!(peer_queue, (order,llm.main_request_count()-count),
            (vec!["Right done","右窗排队","Left is writing","左窗提交"],2));
        drop(peer);

        // Now AllowOnce real bash tool call.
        llm.push_turn(LoopbackTurnScript::ToolCall {
            tool_call_id: "tc-allow-1".into(),
            tool_name: "bash".into(),
            arguments_json: format!(r#"{{"command":"echo {marker} >> \"{}\""}}"#, sentinel_allow_bash),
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
        assert!(rt.state.pending_approval().is_none() && rt.find("approval-card").is_none());
        checkpoint!(allow_once, exactly_once(&std::fs::read_to_string(&sentinel_allow).unwrap(), &marker), true);
        // Granting the session scope goes through OMP. No local permission
        // cache may turn a one-off answer into a grant.
        let session_file = work_a.join("grant.txt");
        let path = session_file.to_string_lossy().replace('\\',"/");
        for (i, expected) in [(1,"grant-one"),(2,"grant-two")] {
            llm.push_turn(LoopbackTurnScript::ToolCall {
                tool_call_id: format!("tc-scope-{i}"), tool_name:"bash".into(),
                arguments_json: json!({"command":format!("echo line-{i} >> \"{path}\"")}).to_string(),
                follow_up_reasoning:"Session scope".into(), follow_up_body: expected.into(),
            });
            send_prompt_text(&mut rt,&format!("在当前会话追加第 {i} 行"));
            if i == 1 {
                pump_until(&mut rt,Duration::from_secs(15),"scope offered",|r| r.state.pending_approval().is_some());
                assert!(rt.find("approval-allow-session").is_none());
                assert!(rt.state.pending_approval().unwrap().view.allows_session_grant);
                rt.click("approval-more");
                rt.frame(0.);
                assert!(rt.find("approval-allow-session").is_some());
                thread::sleep(Duration::from_millis(550));
                rt.frame(0.55);
                rt.click("approval-allow-session");
            }
            pump_until(&mut rt,Duration::from_secs(20),"session grant result",|r| {
                assert!(i == 1 || r.state.pending_approval().is_none(), "OMP requested a second approval");
                !r.state.is_active_streaming() && has_text(r,expected)
            });
            if i == 1 {
                assert!(exactly_once(&std::fs::read_to_string(&session_file).unwrap(),"line-1"));
            }
        }
        case_eq!(session_grant, std::fs::read_to_string(&session_file).unwrap().lines().map(str::trim).collect::<Vec<_>>(),
            vec!["line-1","line-2"]);
        before_restart = transcript(&rt, &sid_a);

        rt.state.flush_ui_state();
        drop(rt);
        engine.shutdown().expect("shutdown supervisor 1");
    }

    // 5. Cold restart fidelity + 宿主 待机 (0 worker spawns on restart!) + post-restart new session send.
    let engine2 = Arc::new(
        SupervisorEngine::open_with_config(&db_path, DEFAULT_MAX_CONCURRENT_LSP, cfg.clone())
            .expect("reopen supervisor"),
    );
    let shell2 = OmpAppShell::new_with_ui_state(engine2.clone(), Some(ui_state_path.clone()));
    let mut rt2 = launch_headless(shell2);
    assert_eq!(rt2.state.screen(), ShellScreen::Conversation);
    assert_eq!(rt2.state.active_session_id(), sid_a);
    assert_eq!(rt2.state.active_workers(), 0, "cold restart with history must stay 宿主 待机");
    assert!(rt2.state.auth_status().configured, "cold restart must restore cached auth_status");
    assert!(rt2.state.auth_status().model_id.is_some(), "cold restart must restore model_id");
    assert!(has_text(&rt2, "宿主 待机"));
    assert!(!has_text(&rt2, "未选择模型"));
    assert!(has_text(&rt2, "Allowed Bash Execution Completed"));
    checkpoint!(restore, transcript(&rt2, &sid_a), before_restart);

    // Continue A before creating any new session. Check the real request, not just its reply.
    let main_before = llm.main_request_count();
    llm.push_turn(LoopbackTurnScript::Text { reasoning: String::new(), body: RESUME_REPLY.into() });
    send_prompt_text(&mut rt2, RESUME);
    pump_until(&mut rt2, Duration::from_secs(30), "same-session follow-up", |r| {
        !r.state.is_active_streaming() && has_text(r, RESUME_REPLY)
    });
    assert_eq!(llm.main_request_count(), main_before + 1);
    assert_eq!(llm.history_for(RESUME), [true], "one request must carry A history without B");
    let resumed = transcript(&rt2, &sid_a);
    assert!(valid_resume(&before_restart, &resumed), "invalid resumed sequence: {resumed:?}");
    rt2.state.flush_ui_state();
    drop(rt2);
    engine2.shutdown().expect("shutdown supervisor 2");
    drop(engine2);
    assert_persisted(&db_path, &sid_a, &resumed, &session_dir);

    // Reopen again before sending anything else, preserving the cold-start WAL regression.
    let engine3 = Arc::new(SupervisorEngine::open_with_config(&db_path, DEFAULT_MAX_CONCURRENT_LSP, cfg).unwrap());
    let mut rt3 = launch_headless(OmpAppShell::new_with_ui_state(engine3.clone(), Some(ui_state_path)));
    assert_eq!(rt3.state.active_workers(), 0);
    assert!(has_text(&rt3, RESUME_REPLY));
    checkpoint!(resume_same, transcript(&rt3, &sid_a), resumed);

    // 6. Post-restart new session send: guards against MtpReader WAL snapshot pinning by startup get_setting!
    let (post_r, post_b) = default_unique_turn(7, "Post-Restart New Session Visible");
    llm.push_turn(LoopbackTurnScript::Text { reasoning: post_r, body: post_b });
    rt3.click("sidebar-new-session");
    rt3.frame(0.016);
    assert_eq!(rt3.state.screen(), ShellScreen::Welcome);
    send_prompt_text(&mut rt3, FRESH);
    pump_until(&mut rt3, Duration::from_secs(30), "post-restart new session completed", |r| {
        !r.state.is_active_streaming()
            && r.state.active_turns().len() >= 2
            && has_text(r, "Post-Restart New Session Visible")
    });
    assert!(has_text(&rt3, "重启后新建会话 2+2"));
    let (scroll_rect, _) = rt3.presented("transcript-scroll").expect("post-restart transcript-scroll");
    let turn0_key = omp_app::shell::transcript::turn_row_key(&rt3.state.active_turns()[0]);
    let turn1_key = omp_app::shell::transcript::turn_row_key(&rt3.state.active_turns()[1]);
    let (t0_rect, t0_op) = rt3.presented(&turn0_key).expect("post-restart user turn presented");
    let (t1_rect, t1_op) = rt3.presented(&turn1_key).expect("post-restart assistant turn presented");
    assert!(t0_op > 0.9 && t1_op > 0.9 && t0_rect[3] > 20.0 && t1_rect[3] > 20.0);
    assert!(t0_rect[1] >= scroll_rect[1] - 1.0 && t1_rect[1] + t1_rect[3] <= scroll_rect[1] + scroll_rect[3] + 1.0);

    assert_ne!(rt3.state.active_session_id(), sid_a);
    assert_eq!(rt3.state.active_turns().len(), 2);
    checkpoint!(new_after_restart, llm.history_for(FRESH), [true]);
    assert!(engine3.read_view().host_telemetry().1 > 0, "must exercise a live worker");
    #[cfg(windows)]
    {
        // Session A is still cold. Simulate a peer acquiring write access
        // after the last read, before this window submits.
        let path = PathBuf::from(engine3.read_view().session_file_for(&sid_a).unwrap().unwrap());
        let original = std::fs::read(&path).unwrap();
        let count = llm.main_request_count();
        rt3.click(&format!("sidebar-session-{sid_a}"));
        rt3.frame(0.016);
        let mut writer = external_writer(&path);
        let draft = "接管后手动续问";
        send_prompt_text(&mut rt3,draft);
        pump_until(&mut rt3,Duration::from_secs(6),"external read-only",|r| r.state.is_active_read_only());
        assert_eq!(rt3.state.composer().text,draft);
        rt3.click("composer-takeover");
        rt3.frame(0.);
        rt3.click("cancel-takeover");
        rt3.frame(0.);
        assert!(rt3.state.is_active_read_only());
        rt3.state.clear_last_error();
        rt3.click("composer-takeover");
        rt3.frame(0.);
        rt3.click("confirm-takeover");
        pump_until(&mut rt3,Duration::from_secs(6),"lease still held",|r| {
            r.state.is_active_read_only() && r.state.last_error().is_some_and(|e| e.contains("租约"))
        });
        assert_eq!(std::fs::read(&path).unwrap(),original);
        assert!(writer.wait().unwrap().success());
        rt3.click("composer-takeover");
        rt3.frame(0.);
        rt3.click("confirm-takeover");
        pump_until(&mut rt3,Duration::from_secs(15),"edit recovered",|r| !r.state.is_active_read_only());
        assert_eq!(llm.main_request_count(),count);
        assert_eq!(rt3.state.composer().text,draft);
        assert_eq!(transcript(&rt3,&sid_a),resumed);
        llm.push_turn(LoopbackTurnScript::Text { reasoning: String::new(), body: "Takeover done".into() });
        rt3.state.submit_active_prompt();
        pump_until(&mut rt3,Duration::from_secs(20),"manual send",|r| {
            !r.state.is_active_streaming() && has_text(r,"Takeover done")
        });
        let after = transcript(&rt3,&sid_a);
        assert!(after.starts_with(&resumed));
        assert_eq!(engine3.read_view().session_file_for(&sid_a).unwrap().unwrap(),path.to_string_lossy());
        case_eq!(external_takeover, (after.len()-resumed.len(),llm.main_request_count()-count), (2,1));
    }
    drop(rt3);
    engine3.shutdown().expect("shutdown supervisor 3");
    case_eq!(shutdown, engine3.read_view().host_telemetry(), (0, 0));

    assert_clean_runtime_logs(&home_dir);

    assert_eq!(llm.history_for(RESUME), [true]);
    assert!(!sentinel_deny.exists());
    assert!(exactly_once(&std::fs::read_to_string(&sentinel_allow).unwrap(), &marker));
}

pub(crate) fn assert_clean_runtime_logs(home_dir: &Path) {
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
                "text-predict: lease release failed",
                "text-predict: feedback dropped",
                "text-predict: persist failed",
                "Cannot find module",
                "Usage: bun runtime/omp-worker",
            ] {
                assert!(!text.contains(bad), "OMP log anomaly '{bad}' in {}:\n{text}", p.display());
            }
        }
    }
}
