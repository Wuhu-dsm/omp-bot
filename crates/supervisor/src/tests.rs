mod viewer;
mod windows;

use super::*;
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use crate::mtp_codec::{FencedInbound, WorkerInbound, parse_push_event};
use crate::session_actor::probe_external_session_lease;
use crate::worker_client::{
    WorkerLogSink, build_worker_env_plan, resolve_bun_bin_with, resolve_worker_cli_with, worker_command,
};
use omp_protocol::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, BlockStatus, CommittedEntry,
    MAX_BLOB_CHUNK_BYTES, RenderBlock, RenderBlockCategory, ResolveApprovalCmd, SendPromptCmd,
    SessionActivityState, SessionSummary, SessionTemperature, SupervisorCommand, SwitchGate,
    WorkerMode, chunk_blob,
};
use serde_json::json;
use tempfile::tempdir;

fn make_sample_entries(session_id: &str, count: u32) -> (Vec<CommittedEntry>, HashMap<String, String>) {
    let mut entries = Vec::with_capacity(count as usize);
    let mut bodies = HashMap::new();
    let mut prev: Option<String> = None;
    for seq in 0..count {
        let eid = format!("entry-{seq}");
        let blocks = vec![
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b0"), entry_id: eid.clone(), segment_id: "seg-0".into(),
                content_epoch: 1, category: RenderBlockCategory::Thinking, title: "Reasoning".into(),
                tool_name: Some("think".into()), status: BlockStatus::Done, summary: format!("Plan {seq}"), body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b1"), entry_id: eid.clone(), segment_id: "seg-1".into(),
                content_epoch: 1, category: RenderBlockCategory::FileRead, title: "Read".into(),
                tool_name: Some("read".into()), status: BlockStatus::Done, summary: "src/main.rs".into(), body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b2"), entry_id: eid.clone(), segment_id: "seg-2".into(),
                content_epoch: 1, category: RenderBlockCategory::FileEdit, title: "Edit".into(),
                tool_name: Some("edit".into()), status: BlockStatus::Done, summary: "Updated".into(), body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b3"), entry_id: eid.clone(), segment_id: "seg-3".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: format!("Done {seq}"), body_blob_id: None,
            },
        ];
        for b in &blocks { bodies.insert(b.block_id.clone(), format!("body {}", b.block_id)); }
        entries.push(CommittedEntry {
            session_id: session_id.into(), seq: u64::from(seq), entry_id: eid.clone(),
            parent_id: prev.replace(eid), role: if seq % 2 == 0 { "user" } else { "assistant" }.into(),
            preview_text: format!("Turn {seq}"), blocks, created_at_ms: 1_700_000_000_000 + i64::from(seq),
        });
    }
    (entries, bodies)
}

fn prompt_cmd(sid: &str, repo: &str, req_id: &str, mode: WorkerMode) -> SendPromptCmd {
    SendPromptCmd {
        extras: Default::default(),
        session_id: sid.into(), root_id: format!("root-{sid}"), repo_root: repo.into(),
        cwd: repo.into(), title_hint: sid.into(), mode, request_id: req_id.into(),
        text: format!("hello {req_id}"), model_override: None, start_meta: None,
    }
}

fn encode_b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((data.len() + 2) / 3) * 4);
    for c in data.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        out.push(if c.len() > 1 { T[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if c.len() > 2 { T[(n & 63) as usize] as char } else { '=' });
    }
    out
}

#[test]
fn worker_pool_and_lsp_cap_enforce_batch_reuse_and_lru_eviction() {
    let mut pool = WorkerPoolManager::new();
    let mut batch_ids = HashSet::new();
    for i in 0..10 {
        let placed = pool.place_session("d:/repo-0", &format!("wt-{i}"), false, 100 + i);
        assert_eq!(placed.mode, WorkerMode::BatchWorktree);
        batch_ids.insert(placed.worker_id);
    }
    assert_eq!(batch_ids.len(), 1);

    let mut lsp = LspCapTracker::new(3).unwrap();
    assert!(lsp.acquire("rust-analyzer:r0", "d:/r0", Some(101), 10).evicted.is_empty());
    lsp.release_lease("rust-analyzer:r0", 11);
    assert!(lsp.acquire("tsserver:r1", "d:/r1", Some(102), 20).evicted.is_empty());
    assert!(lsp.acquire("pyright:r2", "d:/r2", Some(103), 30).evicted.is_empty());
    let out = lsp.acquire("gopls:r3", "d:/r3", Some(104), 40);
    assert_eq!(out.evicted.len(), 1);
    assert_eq!(out.evicted[0].server_key, "rust-analyzer:r0");
    assert_eq!(lsp.active_count(), 3);
}

#[test]
fn approval_arbiter_enforces_500ms_guard_and_fail_closed_switch() {
    let mut router = ArbiterRouter::new();
    let gate = SwitchGate::new("win-1", "root-1", 5, 1);
    router.submit_request(ApprovalRequest {
        gate: gate.clone(), request_id: "req-1".into(), tool_call_id: "call-1".into(),
        tool_name: "bash".into(), summary: "Run cargo test".into(), requested_at_ms: 1_000,
    }, 1_000);

    let too_early = router.resolve(&gate, ApprovalDecision {
        gate: gate.clone(), request_id: "req-1".into(), approved: true, scope: ApprovalScope::AllowOnce, reason: None,
    }, 1_499);
    assert!(matches!(too_early, Err(ApprovalError::VisibleGuardActive { remaining_ms: 1, .. })));
    assert_eq!(router.pending_count(), 1);

    let next_gate = gate.next_switch("root-2");
    let closed = router.fail_close_for_gate(&next_gate, "switched session");
    assert_eq!(closed.len(), 1);
    assert!(!closed[0].approved);
    assert_eq!(router.pending_count(), 0);
}

#[test]
fn read_view_2400_entries_switch_under_16ms_with_zero_writes_and_zero_spawns() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("mtp_read_view.db");
    let mut session_ids = Vec::new();
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        for idx in 0..12 {
            let sid = format!("wt-session-{idx}");
            let (entries, bodies) = make_sample_entries(&sid, 200);
            writer.ingest_committed_session(&SessionSummary {
                session_id: sid.clone(), root_id: format!("root-{idx}"), repo_root: format!("d:/r/{}", idx % 4),
                cwd: format!("d:/wt-{idx}"), title: format!("WT {idx}"), temperature: SessionTemperature::ColdMtp,
                worker_mode: WorkerMode::BatchWorktree, turn_count: 200, last_activity_ms: 1_700_000_000_000 + idx,
                start_meta: None,
            }, None, &entries, &bodies).unwrap();
            session_ids.push(sid);
        }
    }
    let engine = SupervisorEngine::open(&db_path, 3).unwrap();
    let rv = engine.read_view();
    let before_meta = std::fs::metadata(&db_path).unwrap();

    let mut samples_ms = Vec::new();
    for i in 0..100 {
        let sid = &session_ids[i % session_ids.len()];
        let t0 = std::time::Instant::now();
        let snap = rv.get_session_view(sid, 30).unwrap();
        samples_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
        assert_eq!(snap.committed_entries.len(), 30);
        assert_eq!(snap.block_bodies.len(), 120);
    }
    samples_ms.sort_by(|a, b| a.total_cmp(b));
    let p95 = samples_ms[(samples_ms.len() as f64 * 0.95).ceil() as usize - 1];
    assert!(p95 < 16.0, "ReadView p95={p95:.3} ms >= 16 ms");

    let after_meta = std::fs::metadata(&db_path).unwrap();
    assert_eq!(before_meta.len(), after_meta.len());
    assert_eq!(rv.host_telemetry().1, 0);
    engine.shutdown().unwrap();
}

#[test]
fn background_approval_survives_session_and_window_switches_with_500ms_guard() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("approval_f09.db"), 3).unwrap();
    let win1_rx = engine.subscribe_notifications();
    let win2_rx = engine.subscribe_notifications();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-a", "d:/repo-a", "req-a1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();

    // Inject approval on worker full-1 incarnation 1
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::ApprovalRequested {
            session_id: "s-a".into(), request_id: "apr-1".into(), tool_call_id: "tc-1".into(),
            tool_name: "bash".into(), summary: "Run cargo test".into(), shell_command: Some("cargo test".into()),
            allows_session_grant: true, requested_at_ms: 1_000,
        },
    }).unwrap();
    sink.flush_for_test();

    // Multi-window notification fanout: draining win1 does not steal win2 notifications!
    let w1_notes: Vec<_> = win1_rx.try_iter().collect();
    let w2_notes: Vec<_> = win2_rx.try_iter().collect();
    assert!(!w1_notes.is_empty());
    assert_eq!(w1_notes.len(), w2_notes.len());

    // Simulate switching to s-b and back to s-a via pure ReadView (0 writes, 0 cancels).
    let _ = rv.get_session_view("s-b", 30).unwrap();
    let view_a = rv.get_session_view("s-a", 30).unwrap();
    assert_eq!(view_a.pending_approvals.len(), 1);
    assert!(matches!(view_a.activity, SessionActivityState::AwaitingApproval { count: 1 }));
    let list = rv.list_sessions(10).unwrap();
    assert!(list.iter().any(|item| item.summary.session_id == "s-a" && matches!(item.activity, SessionActivityState::AwaitingApproval { count: 1 })));

    // 1) Wrong incarnation is rejected and keeps pending approval intact.
    sink.post(SupervisorCommand::ResolveApproval(ResolveApprovalCmd {
        session_id: "s-a".into(), worker_incarnation: 999, gate: SwitchGate::new("win-1", "root-s-a", 2, 1),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true, scope: ApprovalScope::AllowOnce,
        shown_at_ms: 2_000, decided_at_ms: 3_000,
    })).unwrap();
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-a", 30).unwrap().pending_approvals.len(), 1);

    // 2) Switch-back < 500 ms guard rejects Allow while retaining pending approval.
    sink.post(SupervisorCommand::ResolveApproval(ResolveApprovalCmd {
        session_id: "s-a".into(), worker_incarnation: 1, gate: SwitchGate::new("win-1", "root-s-a", 2, 1),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true, scope: ApprovalScope::AllowOnce,
        shown_at_ms: 2_000, decided_at_ms: 2_499,
    })).unwrap();
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-a", 30).unwrap().pending_approvals.len(), 1);

    // 3) >= 500 ms after switch-back succeeds and clears approval.
    sink.post(SupervisorCommand::ResolveApproval(ResolveApprovalCmd {
        session_id: "s-a".into(), worker_incarnation: 1, gate: SwitchGate::new("win-1", "root-s-a", 2, 1),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true, scope: ApprovalScope::AllowOnce,
        shown_at_ms: 2_000, decided_at_ms: 2_500,
    })).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-a", 30).unwrap().pending_approvals.is_empty());

    // 4) Deny is immediate (0 ms).
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 2,
        payload: WorkerInbound::ApprovalRequested {
            session_id: "s-a".into(), request_id: "apr-2".into(), tool_call_id: "tc-2".into(),
            tool_name: "bash".into(), summary: "rm".into(), shell_command: None, allows_session_grant: false, requested_at_ms: 3_000,
        },
    }).unwrap();
    sink.post(SupervisorCommand::ResolveApproval(ResolveApprovalCmd {
        session_id: "s-a".into(), worker_incarnation: 1, gate: SwitchGate::new("win-1", "root-s-a", 2, 1),
        request_id: "apr-2".into(), tool_call_id: "tc-2".into(), approved: false, scope: ApprovalScope::Deny,
        shown_at_ms: 3_000, decided_at_ms: 3_000,
    })).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-a", 30).unwrap().pending_approvals.is_empty());
    engine.shutdown().unwrap();
}

#[test]
fn incarnation_fencing_and_multi_step_entry_committed_zero_collision() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("fenced_entries.db");
    {
        let engine = SupervisorEngine::open(&db_path, 3).unwrap();
        let sink = engine.command_sink();
        let rv = engine.read_view();

        sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-m", "d:/repo-m", "req-m1", WorkerMode::FullRepo))).unwrap();
        // Duplicate request_id is deduplicated idempotently.
        sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-m", "d:/repo-m", "req-m1", WorkerMode::FullRepo))).unwrap();
        sink.flush_for_test();

        // Stale incarnation (incarnation 99) is silently dropped.
        sink.send_inbound_for_test(FencedInbound {
            worker_id: "full-1".into(), incarnation: 99, seq: 1,
            payload: WorkerInbound::Error { session_id: "s-m".into(), message: "zombie".into() },
        }).unwrap();
        sink.flush_for_test();
        assert!(rv.get_session_view("s-m", 20).unwrap().last_error.is_none());

        // Multi-step turn: user -> assistant(thinking+toolCall) -> toolResult -> assistant(final).
        let steps = vec![
            ("e-user", None, "user", vec![RenderBlock {
                block_id: "e-user:text-0".into(), entry_id: "e-user".into(), segment_id: "text-0".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "User".into(),
                tool_name: None, status: BlockStatus::Done, summary: "run ls".into(), body_blob_id: None,
            }], "run ls"),
            ("e-asst-1", Some("e-user"), "assistant", vec![
                RenderBlock {
                    block_id: "e-asst-1:thinking-0".into(), entry_id: "e-asst-1".into(), segment_id: "thinking-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::Thinking, title: "Thinking".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "checking".into(), body_blob_id: None,
                },
                RenderBlock {
                    block_id: "e-asst-1:tool-tc1".into(), entry_id: "e-asst-1".into(), segment_id: "tool-tc1".into(),
                    content_epoch: 2, category: RenderBlockCategory::ShellExec, title: "bash".into(),
                    tool_name: Some("bash".into()), status: BlockStatus::Done, summary: "ls".into(), body_blob_id: None,
                },
            ], "checking"),
            ("e-tool-1", Some("e-asst-1"), "toolResult", vec![RenderBlock {
                block_id: "e-tool-1:tool-tc1".into(), entry_id: "e-tool-1".into(), segment_id: "tool-tc1".into(),
                content_epoch: 3, category: RenderBlockCategory::ShellExec, title: "bash".into(),
                tool_name: Some("bash".into()), status: BlockStatus::Done, summary: "Cargo.toml".into(), body_blob_id: None,
            }], "Cargo.toml"),
            ("e-asst-2", Some("e-tool-1"), "assistant", vec![RenderBlock {
                block_id: "e-asst-2:text-0".into(), entry_id: "e-asst-2".into(), segment_id: "text-0".into(),
                content_epoch: 4, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: "Found Cargo.toml".into(), body_blob_id: None,
            }], "Found Cargo.toml"),
        ];
        for (idx, (eid, pid, role, blocks, text)) in steps.into_iter().enumerate() {
            let mut bodies = HashMap::new();
            for b in &blocks { bodies.insert(b.block_id.clone(), text.to_string()); }
            sink.send_inbound_for_test(FencedInbound {
                worker_id: "full-1".into(), incarnation: 1, seq: (idx + 1) as u64,
                payload: WorkerInbound::EntryCommitted {
                    session_id: "s-m".into(), request_id: Some("req-m1".into()),
                    entry: CommittedEntry {
                        session_id: "s-m".into(), seq: 0, entry_id: eid.into(),
                        parent_id: pid.map(ToString::to_string), role: role.into(),
                        preview_text: text.into(), blocks, created_at_ms: 1_700_000_000_100 + idx as i64,
                    },
                    block_bodies: bodies,
                },
            }).unwrap();
        }
        // Stale seq <= 4 must be dropped.
        sink.send_inbound_for_test(FencedInbound {
            worker_id: "full-1".into(), incarnation: 1, seq: 3,
            payload: WorkerInbound::Error { session_id: "s-m".into(), message: "stale-seq".into() },
        }).unwrap();
        sink.send_inbound_for_test(FencedInbound {
            worker_id: "full-1".into(), incarnation: 1, seq: 5,
            payload: WorkerInbound::TurnCompleted {
                session_id: "s-m".into(), request_id: Some("req-m1".into()), turn_seq: 1,
                entry_id: Some("e-asst-2".into()), aborted: false, error: None, usage: None,
            },
        }).unwrap();
        sink.flush_for_test();

        let view = rv.get_session_view("s-m", 20).unwrap();
        assert!(view.live_tail.is_none());
        assert!(view.last_error.is_none());
        assert_eq!(view.committed_entries.len(), 4);
        assert_eq!(view.committed_entries.iter().map(|e| e.entry_id.as_str()).collect::<Vec<_>>(),
            vec!["e-user", "e-asst-1", "e-tool-1", "e-asst-2"]);
        assert_eq!(view.block_bodies.get("e-asst-2:text-0").map(String::as_str), Some("Found Cargo.toml"));
        engine.shutdown().unwrap();
    }

    let reopened = SupervisorEngine::open(&db_path, 3).unwrap();
    assert_eq!(reopened.read_view().get_session_view("s-m", 20).unwrap().committed_entries.len(), 4);
    assert_eq!(reopened.read_view().last_active_session_id().unwrap().as_deref(), Some("s-m"));
    reopened.shutdown().unwrap();
}

#[test]
fn draining_settled_guard_and_same_repo_reuse_vs_busy_elastic_scaling() {
    // 1) Pool 3-tier reuse vs busy guard + Draining settled guard
    let mut pool = WorkerPoolManager::new();
    let p1 = pool.place_session("d:/repo-1", "s-1", true, 10);
    pool.note_session_file(&p1.worker_id, "d:/sessions/s-1.jsonl");
    assert_eq!(pool.current_workers().len(), 1);
    assert!(matches!(pool.plan_full_repo_placement("d:/repo-1", "s-2", |_| true), FullRepoPlan::SpawnElastic));
    assert!(matches!(
        pool.plan_full_repo_placement("d:/repo-1", "s-2", |_| false),
        FullRepoPlan::EvictAndReuse { ref worker_id, ref evict_sessions, .. }
            if worker_id == &p1.worker_id && evict_sessions == &vec!["s-1".to_string()]
    ));

    let (inc, _) = pool.mark_draining(&p1.worker_id).unwrap();
    assert!(pool.is_session_draining("s-1", None));
    assert!(pool.is_session_draining("other", Some("d:/sessions/s-1.jsonl")));
    assert!(!pool.is_current_incarnation(&p1.worker_id, inc));
    assert!(pool.settle_draining_worker(&p1.worker_id, inc));
    assert!(!pool.is_session_draining("s-1", Some("d:/sessions/s-1.jsonl")));

    // 2) Full Actor Draining settled guard + same-repo reuse
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("reuse.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    // s-1 finishes turn -> idle -> s-2 in same repo evicts s-1 and reuses worker full-1!
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-1", "d:/repo-x", "r1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::TurnCompleted { session_id: "s-1".into(), request_id: Some("r1".into()), turn_seq: 1, entry_id: None, aborted: false, error: None, usage: None },
    }).unwrap();
    sink.flush_for_test();

    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-2", "d:/repo-x", "r2", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-1", 10).unwrap().summary.unwrap().temperature, SessionTemperature::ColdMtp);
    assert!(rv.get_session_view("s-2", 10).unwrap().live_tail.is_some());

    // s-2 is busy (streaming), so s-3 in same repo scales elastically to full-2!
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-3", "d:/repo-x", "r3", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert_eq!(rv.host_telemetry().1, 2);
    assert!(rv.get_session_view("s-2", 10).unwrap().live_tail.is_some());
    assert!(rv.get_session_view("s-3", 10).unwrap().live_tail.is_some());
    engine.shutdown().unwrap();
}

#[test]
fn actor_draining_settled_guard_blocks_hydrate_until_worker_settled() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("drain_guard.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    // Hydrate s-d onto full-1 (incarnation 1), finish turn, evict cold, mark full-1 Draining.
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-d", "d:/repo-d", "rd-1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::TurnCompleted { session_id: "s-d".into(), request_id: Some("rd-1".into()), turn_seq: 1, entry_id: None, aborted: false, error: None, usage: None },
    }).unwrap();
    sink.flush_for_test();
    sink.mark_draining_for_test("full-1");
    sink.flush_for_test();

    // New prompt on s-d MUST stay queued (NOT Hydrating/Streaming) while full-1 is Draining!
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-d", "d:/repo-d", "rd-2", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert_ne!(rv.get_session_view("s-d", 10).unwrap().activity, SessionActivityState::Streaming);
    assert!(rv.get_session_view("s-d", 10).unwrap().live_tail.is_none());

    // Once full-1 settles, Actor immediately pumps queued Hydrate + SendPrompt onto fresh worker incarnation!
    sink.settle_draining_for_test("full-1", 1);
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-d", 10).unwrap().activity, SessionActivityState::Streaming);
    assert!(rv.get_session_view("s-d", 10).unwrap().live_tail.is_some());
    engine.shutdown().unwrap();
}

#[test]
fn idle_reaper_evicts_idle_session_and_never_evicts_busy_session() {
    let dir = tempdir().unwrap();
    let reaper = IdleReaperConfig {
        session_idle_evict_ms: 40,
        worker_idle_shutdown_ms: 40,
        probe_idle_shutdown_ms: 20,
        crash_window_ms: 60_000,
        approval_timeout_ms: 60_000,
        tick_interval_ms: 15,
    };
    let engine = SupervisorEngine::open_with_reaper_config(&dir.path().join("reap.db"), 3, None, reaper).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-idle", "d:/repo-i", "ri-1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    // While live_tail is active, IdleReaper MUST NOT evict!
    std::thread::sleep(Duration::from_millis(80));
    assert!(rv.get_session_view("s-idle", 10).unwrap().live_tail.is_some());
    assert_eq!(rv.host_telemetry().1, 1);

    // Finish turn with an active pending approval -> IdleReaper STILL MUST NOT evict!
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::ApprovalRequested {
            session_id: "s-idle".into(), request_id: "apr-busy".into(), tool_call_id: "tc-busy".into(),
            tool_name: "bash".into(), summary: "hold".into(), shell_command: None, allows_session_grant: false, requested_at_ms: u64::MAX / 2,
        },
    }).unwrap();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 2,
        payload: WorkerInbound::TurnCompleted { session_id: "s-idle".into(), request_id: Some("ri-1".into()), turn_seq: 1, entry_id: None, aborted: false, error: None, usage: None },
    }).unwrap();
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!(rv.get_session_view("s-idle", 10).unwrap().pending_approvals.len(), 1);
    assert_eq!(rv.get_session_view("s-idle", 10).unwrap().summary.unwrap().temperature, SessionTemperature::Hot);

    // Deny approval -> now idle -> after 40 ms evicts to ColdMtp, and after 40 ms empty worker shuts down to 宿主 待机!
    sink.post(SupervisorCommand::ResolveApproval(ResolveApprovalCmd {
        session_id: "s-idle".into(), worker_incarnation: 1, gate: SwitchGate::new("win-1", "root-s-idle", 1, 1),
        request_id: "apr-busy".into(), tool_call_id: "tc-busy".into(), approved: false, scope: ApprovalScope::Deny,
        shown_at_ms: 100, decided_at_ms: 100,
    })).unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    while std::time::Instant::now() < deadline {
        if rv.host_telemetry().1 == 0
            && rv.get_session_view("s-idle", 10).unwrap().summary.unwrap().temperature == SessionTemperature::ColdMtp
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    assert_eq!(rv.host_telemetry(), (0, 0));
    assert_eq!(rv.get_session_view("s-idle", 10).unwrap().summary.unwrap().temperature, SessionTemperature::ColdMtp);
    engine.shutdown().unwrap();
}

#[test]
fn m2_shutdown_clears_workers_from_cache_and_notification() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("closing.db"), 3).unwrap();
    let read = engine.read_view();
    let sink = engine.command_sink();
    let notifications = engine.handle().subscribe_notifications();
    sink.acquire_probe_for_test();
    sink.flush_for_test();
    assert_eq!(read.host_telemetry().1, 1);
    engine.shutdown().unwrap();
    assert_eq!(read.host_telemetry(), (0, 0));
    let reports: Vec<_> = notifications.try_iter().filter_map(|event| match event {
        SupervisorNotification::HostTelemetryChanged { host_rss_bytes, active_workers } => {
            Some((host_rss_bytes, active_workers))
        }
        _ => None,
    }).collect();
    assert!(reports.iter().any(|&(_, workers)| workers == 1));
    assert_eq!(reports.last(), Some(&(0, 0)));
}

#[test]
fn idle_reaper_shuts_down_probe_worker_after_probe_threshold() {
    let dir = tempdir().unwrap();
    let defaults = IdleReaperConfig::default();
    assert_eq!(defaults.probe_idle_shutdown_ms, 20_000);
    let reaper = IdleReaperConfig { probe_idle_shutdown_ms: 25, tick_interval_ms: 10, ..defaults };
    let engine = SupervisorEngine::open_with_reaper_config(&dir.path().join("probe_reap.db"), 3, None, reaper).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();
    sink.acquire_probe_for_test();
    sink.flush_for_test();
    assert_eq!(rv.host_telemetry().1, 1);

    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    while std::time::Instant::now() < deadline {
        if rv.host_telemetry() == (0, 0) {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(rv.host_telemetry(), (0, 0));
    engine.shutdown().unwrap();
}

#[test]
fn double_crash_within_60s_trips_circuit_breaker_until_reconcile() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("cb.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    // Crash 1 on full-1
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-c", "d:/repo-c", "rc-1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::Disconnected { reason: "crash 1".into() },
    }).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-c", 10).unwrap().needs_reconcile);

    // Crash a second independent session within 60s. A disconnected session cannot hydrate.
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-d", "d:/repo-d", "rc-2", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-2".into(), incarnation: 2, seq: 1,
        payload: WorkerInbound::Disconnected { reason: "crash 2".into() },
    }).unwrap();
    sink.flush_for_test();

    // 3rd prompt is blocked by circuit breaker until ReconcileSession clears it.
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-e", "d:/repo-e", "rc-3", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    let err = rv.get_session_view("s-e", 10).unwrap().last_error.unwrap_or_default();
    assert!(err.contains("熔断"), "expected circuit breaker error, got {err}");

    sink.send(SupervisorCommand::ReconcileSession { session_id: "s-c".into() }).unwrap();
    sink.flush_for_test();
    assert!(!rv.get_session_view("s-c", 10).unwrap().needs_reconcile);
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-c", "d:/repo-c", "rc-4", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-c", 10).unwrap().live_tail.is_some());
    engine.shutdown().unwrap();
}

#[test]
fn read_view_jsonl_sync_and_external_lease_probe() {
    use std::process::{Command, Stdio};

    // The same test binary can act as a separate writer in the private fixture directory.
    // EOF releases it even if a parent assertion panics.
    if std::env::var_os("OMP_TEST_LEASE_WRITER").is_some() {
        let mut lease = std::fs::File::create_new("ext.jsonl.lock").unwrap();
        writeln!(lease, "{{\"pid\":{}}}", std::process::id()).unwrap();
        lease.flush().unwrap();
        std::io::stdin().read_line(&mut String::new()).unwrap();
        return;
    }
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("jsonl_ro.db");
    let jsonl_path = dir.path().join("ext.jsonl");
    let l0 = "{\"type\":\"session\",\"version\":3,\"id\":\"s-ext\",\"timestamp\":\"2026-12-25T10:00:00.000Z\",\"cwd\":\"d:/repo\"}\n";
    let l1 = "{\"type\":\"message\",\"id\":\"e-1\",\"parentId\":null,\"timestamp\":\"2026-12-25T10:00:01.000Z\",\"message\":{\"role\":\"user\",\"content\":\"first\"}}\n";
    std::fs::write(&jsonl_path, format!("{l0}{l1}")).unwrap();
    let sf_str = jsonl_path.to_string_lossy().into_owned();

    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-ext".into(), root_id: "r-ext".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), title: "Ext".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 100, start_meta: None,
        }, Some(&sf_str)).unwrap();
        crate::jsonl_sync::sync_external_jsonl_to_writer(&mut writer, "s-ext", &jsonl_path, 0, 0, 0).unwrap();
    }

    let engine = SupervisorEngine::open(&db_path, 3).unwrap();
    let rv = engine.read_view();
    let sink = engine.command_sink();

    // External CLI appends a reply.
    let l2 = "{\"type\":\"message\",\"id\":\"e-2\",\"parentId\":\"e-1\",\"timestamp\":\"2026-12-25T10:00:02.000Z\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"cli reply\"}]}}\n";
    let mut f = std::fs::OpenOptions::new().append(true).open(&jsonl_path).unwrap();
    f.write_all(l2.as_bytes()).unwrap();
    f.flush().unwrap();

    // ReadView returns overlaid snapshot immediately without triggering a command or SQLite write.
    let snap = rv.get_session_view("s-ext", 20).unwrap();
    assert_eq!(snap.committed_entries.len(), 2);
    assert_eq!(snap.block_bodies.get("e-2:text-0").map(String::as_str), Some("cli reply"));
    sink.flush_for_test();

    // Lease probe detects foreign PID in .lock file and Actor sets external_read_only.
    let lock_path = format!("{sf_str}.lock");
    let mut writer = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "tests::read_view_jsonl_sync_and_external_lease_probe"])
        .current_dir(dir.path()).env("OMP_TEST_LEASE_WRITER", "1")
        .stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    let ready = format!("{{\"pid\":{}}}", writer.id());
    while std::fs::read_to_string(&lock_path).unwrap_or_default().trim() != ready {
        assert!(writer.try_wait().unwrap().is_none() && std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(writer.try_wait().unwrap().is_none());
    assert!(probe_external_session_lease(Some(&sf_str), &HashSet::new()));
    assert!(!probe_external_session_lease(Some(&sf_str), &HashSet::from([writer.id()])));
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-ext", "d:/repo", "req-ro", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-ext", 20).unwrap().external_read_only);

    assert!(writer.wait().unwrap().success()); // wait closes the child's stdin.
    // Own PID is ignored.
    std::fs::write(&lock_path, format!("{}", std::process::id())).unwrap();
    assert!(!probe_external_session_lease(Some(&sf_str), &HashSet::new()));
    engine.shutdown().unwrap();
}

#[test]
fn worker_log_rotation_env_scrubbing_and_path_resolution() {
    let dir = tempdir().unwrap();
    let home = dir.path().join("home");
    let sink = WorkerLogSink::new(&home);
    for i in 0..20 { sink.write_line(&format!("stderr line {i}")); }
    let log_text = std::fs::read_to_string(home.join("logs/worker.log")).unwrap();
    assert!(log_text.contains("stderr line 19"));

    let cfg = WorkerRuntimeConfig {
        repo_root: dir.path().to_path_buf(), agent_dir: dir.path().join("agent"),
        session_dir: dir.path().join("sessions"), daemon_dir: dir.path().join("daemon"),
        home_dir: home.clone(), temp_dir: dir.path().join("tmp"), natives_dir: dir.path().join("nat"),
        persistent_auth: true, default_model: Some("loopback/loopback-model".into()),
        extra_env: vec![("CUSTOM_FLAG".into(), "1".into())], scrub_ambient_providers: true,
    };
    assert_eq!(AMBIENT_PROVIDER_ENV_KEYS.len(), 32);
    let ambient = vec![
        OsString::from("OPENAI_API_KEY"), OsString::from("CODEX_API_KEY"),
        OsString::from("KIMI_API_KEY"), OsString::from("MY_AUTH_TOKEN"),
        OsString::from("FOO_OAUTH_TOKEN"), OsString::from("BAR_API_BASE"),
        OsString::from("BAZ_BASE_URL"), OsString::from("OMP_DEFAULT_MODEL"),
        OsString::from("PATH"),
    ];
    let (removals, sets) = build_worker_env_plan(&cfg, 3, ambient);
    for expected_removed in ["OPENAI_API_KEY", "CODEX_API_KEY", "KIMI_API_KEY", "MY_AUTH_TOKEN", "FOO_OAUTH_TOKEN", "BAR_API_BASE", "BAZ_BASE_URL", "OMP_DEFAULT_MODEL"] {
        assert!(removals.iter().any(|k| k == expected_removed), "missing removal for {expected_removed}");
    }
    assert!(!removals.iter().any(|k| k == "PATH"));
    assert!(sets.iter().any(|(k, v)| k == "OMP_DEFAULT_MODEL" && v == "loopback/loopback-model"));
    assert!(sets.iter().any(|(k, v)| k == "CUSTOM_FLAG" && v == "1"));

    // Portable & dev path resolution
    let root = dir.path().join("portable");
    let bun_rel = if cfg!(windows) { "bun/bun.exe" } else { "bun/bun" };
    std::fs::create_dir_all(root.join("bun")).unwrap();
    std::fs::create_dir_all(root.join("runtime/omp-worker")).unwrap();
    std::fs::write(root.join(bun_rel), b"").unwrap();
    std::fs::write(root.join("runtime/omp-worker/cli.js"), b"").unwrap();
    assert_eq!(resolve_bun_bin_with(None, &root), root.join(bun_rel));
    assert_eq!(resolve_worker_cli_with(None, &root).unwrap(), root.join("runtime/omp-worker/cli.js").canonicalize().unwrap());
    assert_eq!(resolve_bun_bin_with(Some(OsString::from("custom-bun")), &root), PathBuf::from("custom-bun"));
}

#[test]
fn worker_command_dispatches_compiled_and_script_entries() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("portable bundle");
    let worker = root.join("runtime/omp-worker");
    std::fs::create_dir_all(worker.join("src")).unwrap();
    for file in ["omp-engine.exe", "cli.js", "src/cli.ts"] {
        std::fs::write(worker.join(file), b"").unwrap();
    }
    let exe = resolve_worker_cli_with(None, &root).unwrap();
    assert_eq!(exe, worker.join("omp-engine.exe").canonicalize().unwrap());
    let compiled = worker_command(&exe, &root, Some("ignored-bun".into()));
    assert_eq!(compiled.get_program(), exe);
    assert_eq!(compiled.get_args().collect::<Vec<_>>(), ["--stdio"]);

    for file in ["cli.js", "src/cli.ts"] {
        let path = worker.join(file);
        let script = resolve_worker_cli_with(Some(path.clone().into_os_string()), &root).unwrap();
        assert_eq!(script, path.canonicalize().unwrap());
        let cmd = worker_command(&script, &root, Some("custom-bun".into()));
        assert_eq!(cmd.get_program(), "custom-bun");
        assert_eq!(cmd.get_args().collect::<Vec<_>>(), [
            std::ffi::OsStr::new("--no-env-file"), script.as_os_str(), std::ffi::OsStr::new("--stdio"),
        ]);
    }
}

#[test]
fn base64_blob_reassembly_and_live_delta_entry_committed_parsing() {
    let mut store = BlobStore::default();
    let raw = b"hello blob world!".repeat(20);
    let chunks = chunk_blob("b-1", "text/plain", &raw, MAX_BLOB_CHUNK_BYTES).unwrap();
    let done = store.ingest_chunk_json(&json!({
        "blob_id": "b-1", "chunk_index": 0, "total_chunks": 1, "total_bytes": raw.len(),
        "mime_type": "text/plain", "data_base64": encode_b64(&chunks[0].data),
    })).unwrap();
    assert_eq!(done.as_deref(), Some("b-1"));
    assert_eq!(store.get("b-1").unwrap(), raw);

    let blobs = Mutex::new(BlobStore::default());
    let delta = parse_push_event(&json!({
        "event": "live_delta", "sessionId": "s-1",
        "payload": { "requestId": "req-1", "turnSeq": 1, "block": {
            "block_id": "live:req-1:text-0", "entry_id": "live:req-1", "segment_id": "text-0",
            "content_epoch": 1, "category": "MarkdownText", "title": "Assistant", "tool_name": null,
            "status": "streaming", "summary": "hi", "body_blob_id": null
        }, "bodyText": "hi" }
    }), &blobs).unwrap();
    assert!(matches!(delta, WorkerInbound::LiveDelta { request_id, .. } if request_id == "req-1"));

    let committed = parse_push_event(&json!({
        "event": "entry_committed", "sessionId": "s-1",
        "payload": { "requestId": "req-1", "entryId": "ent-1", "parentId": null, "role": "assistant",
            "previewText": "hi", "blocks": [], "blockBodies": { "ent-1:text-0": "hi" }, "createdAtMs": 123 }
    }), &blobs).unwrap();
    assert!(matches!(committed, WorkerInbound::EntryCommitted { entry, .. } if entry.entry_id == "ent-1"));
}

#[test]
fn abort_during_cold_to_hydrate_cancels_queued_prompt_immediately() {
    use crate::session_actor::{ObservedState, SessionActor, SessionOp};
    use omp_protocol::{AbortTurnCmd, LiveTailSnapshot};

    // 1) Direct SessionActor check: while Hydrate is in-flight, cancelling queued SendPrompt drops Hydrating -> Idle.
    let summary = SessionSummary {
        session_id: "s-h".into(), root_id: "r-h".into(), repo_root: "d:/repo-h".into(),
        cwd: "d:/repo-h".into(), title: "Hydrate Abort".into(), temperature: SessionTemperature::ColdMtp,
        worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 100, start_meta: None,
    };
    let mut actor = SessionActor::new(summary, None, 100);
    assert!(actor.enqueue_prompt(prompt_cmd("s-h", "d:/repo-h", "req-h1", WorkerMode::FullRepo)));
    assert!(matches!(actor.ops.start_next(), Some(SessionOp::Hydrate { .. })));
    actor.observed = ObservedState::Hydrating { worker_id: "full-1".into(), incarnation: 1 };
    assert_eq!(actor.activity_state(), SessionActivityState::Hydrating);

    assert_eq!(actor.ops.cancel_queued_prompts(), 1);
    actor.live_tail = None;
    assert_eq!(actor.activity_state(), SessionActivityState::Idle);

    // toolResult commit prunes matching live_tail tool block immediately.
    actor.live_tail = Some(LiveTailSnapshot {
        in_flight_request_id: Some("req-h2".into()),
        blocks: vec![RenderBlock {
            block_id: "live:req-h2:tool-tc1".into(), entry_id: "live:req-h2".into(),
            segment_id: "tool-tc1".into(), content_epoch: 1, category: RenderBlockCategory::ShellExec,
            title: "bash".into(), tool_name: Some("bash".into()), status: BlockStatus::Streaming,
            summary: "echo hi".into(), body_blob_id: None,
        }],
        ..Default::default()
    });
    actor.on_entry_committed("toolResult", &[RenderBlock {
        block_id: "ent-tr:tool-tc1".into(), entry_id: "ent-tr".into(),
        segment_id: "tool-tc1".into(), content_epoch: 2, category: RenderBlockCategory::ShellExec,
        title: "bash".into(), tool_name: Some("bash".into()), status: BlockStatus::Done,
        summary: "hi".into(), body_blob_id: None,
    }], 200, 200);
    assert!(actor.live_tail.as_ref().unwrap().blocks.is_empty());

    // 2) Full SupervisorEngine check: queued SendPrompt aborted before WorkerSettled is never dispatched.
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("abort_hydrate.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-ah", "d:/repo-ah", "r1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::TurnCompleted { session_id: "s-ah".into(), request_id: Some("r1".into()), turn_seq: 1, entry_id: None, aborted: false, error: None, usage: None },
    }).unwrap();
    sink.flush_for_test();
    sink.mark_draining_for_test("full-1");
    sink.flush_for_test();

    // Send prompt (queued behind Hydrate waiting on Draining), then abort immediately (< 5 ms).
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-ah", "d:/repo-ah", "r2", WorkerMode::FullRepo))).unwrap();
    sink.send(SupervisorCommand::AbortTurn(AbortTurnCmd { session_id: "s-ah".into(), reason: "user_stop".into() })).unwrap();
    sink.flush_for_test();

    let view_before = rv.get_session_view("s-ah", 10).unwrap();
    assert!(view_before.live_tail.is_none());
    assert_eq!(view_before.activity, SessionActivityState::Idle);

    // Even after Draining settles and Hydrate completes, cancelled prompt r2 is NOT dispatched!
    sink.settle_draining_for_test("full-1", 1);
    sink.flush_for_test();
    let view_after = rv.get_session_view("s-ah", 10).unwrap();
    assert!(view_after.live_tail.is_none());
    assert_eq!(view_after.activity, SessionActivityState::Idle);
    engine.shutdown().unwrap();
}

#[test]
fn last_auth_status_survives_cold_restart_with_zero_worker_spawns() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("auth_persist.db");

    {
        let engine = SupervisorEngine::open(&db_path, 3).unwrap();
        let sink = engine.command_sink();
        sink.acquire_probe_for_test();
        sink.flush_for_test();
        sink.send_inbound_for_test(FencedInbound {
            worker_id: "full-1".into(), incarnation: 1, seq: 1,
            payload: WorkerInbound::RpcCompleted {
                request_id: None,
                method: "probe_auth".into(),
                session_id: "__probe__".into(),
                result: Ok(json!({
                    "configured": true,
                    "provider": "kimi-code",
                    "modelId": "k3.2-flash",
                })),
            },
        }).unwrap();
        sink.flush_for_test();
        let auth = engine.read_view().auth_status();
        assert!(auth.configured);
        assert_eq!(auth.provider.as_deref(), Some("kimi-code"));
        assert_eq!(auth.model_id.as_deref(), Some("k3.2-flash"));
        engine.shutdown().unwrap();
    }

    let reopened = SupervisorEngine::open(&db_path, 3).unwrap();
    assert_eq!(reopened.read_view().host_telemetry().1, 0, "cold restart must keep 宿主 待机 (0 workers)");
    let restored = reopened.read_view().auth_status();
    assert!(restored.configured);
    assert_eq!(restored.provider.as_deref(), Some("kimi-code"));
    assert_eq!(restored.model_id.as_deref(), Some("k3.2-flash"));
    reopened.shutdown().unwrap();
}

fn pragma_data_version(db: &crate::winsqlite::RawDb) -> i64 {
    let stmt = db.prepare("PRAGMA data_version;").unwrap();
    let rc = db.step(stmt).unwrap();
    let val = if rc == crate::winsqlite::SQLITE_ROW { db.col_i64(stmt, 0) } else { 0 };
    db.finalize(stmt);
    val
}

#[test]
fn challenger_read_view_concurrent_rw_writer_and_pragma_data_version_zero_writes() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("concurrent_rv.db");
    let mut session_ids = Vec::new();
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        for idx in 0..12 {
            let sid = format!("rv-s-{idx}");
            let (entries, bodies) = make_sample_entries(&sid, 200);
            writer.ingest_committed_session(&SessionSummary {
                session_id: sid.clone(), root_id: format!("root-{idx}"), repo_root: "d:/r/conc".into(),
                cwd: format!("d:/wt-{idx}"), title: format!("S {idx}"), temperature: SessionTemperature::ColdMtp,
                worker_mode: WorkerMode::BatchWorktree, turn_count: 200, last_activity_ms: 1_700_000_000_000 + idx,
                start_meta: None,
            }, None, &entries, &bodies).unwrap();
            session_ids.push(sid);
        }
    }

    let engine = SupervisorEngine::open(&db_path, 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    let observer = crate::winsqlite::RawDb::open_readonly(&db_path.to_string_lossy()).unwrap();
    let dv_initial = pragma_data_version(&observer);

    // Concurrent RW writer commits 60 entries on s-writer while ReadView switches across 12 sessions.
    let writer_db_path = db_path.clone();
    let writer_handle = std::thread::spawn(move || {
        let mut writer = MtpWriter::open(&writer_db_path).unwrap();
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-writer".into(), root_id: "root-writer".into(), repo_root: "d:/r/conc".into(),
            cwd: "d:/r/conc".into(), title: "Writer".into(), temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 1_700_000_050_000,
            start_meta: None,
        }, None).unwrap();
        for seq in 0..60_u64 {
            let eid = format!("w-ent-{seq}");
            let bid = format!("{eid}:text-0");
            writer.upsert_committed_entry(&CommittedEntry {
                session_id: "s-writer".into(), seq, entry_id: eid.clone(), parent_id: None,
                role: "assistant".into(), preview_text: format!("write {seq}"),
                blocks: vec![RenderBlock {
                    block_id: bid.clone(), entry_id: eid, segment_id: "text-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: format!("write {seq}"), body_blob_id: None,
                }],
                created_at_ms: 1_700_000_100_000 + seq as i64,
            }, &HashMap::from([(bid, format!("writer body {seq}"))]), None).unwrap();
            std::thread::yield_now();
        }
    });

    let mut samples_ms = Vec::with_capacity(120);
    for i in 0..120 {
        let sid = &session_ids[i % session_ids.len()];
        let t0 = std::time::Instant::now();
        let snap = rv.get_session_view(sid, 30).unwrap();
        samples_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
        assert_eq!(snap.committed_entries.len(), 30);
        assert_eq!(snap.block_bodies.len(), 120);
    }
    writer_handle.join().unwrap();
    sink.flush_for_test();

    samples_ms.sort_by(|a, b| a.total_cmp(b));
    let p95 = samples_ms[(samples_ms.len() as f64 * 0.95).ceil() as usize - 1];
    assert!(p95 < 16.0, "concurrent ReadView switch p95={p95:.3} ms >= 16 ms");
    assert_eq!(rv.host_telemetry().1, 0, "ReadView switches must spawn 0 workers");

    let dv_after_writes = pragma_data_version(&observer);
    assert!(dv_after_writes > dv_initial, "writer commits must advance PRAGMA data_version");

    // Once writer is idle, 50 ReadView switches must cause 0 SQLite writes (PRAGMA data_version & file sizes unchanged).
    let db_len_before = std::fs::metadata(&db_path).unwrap().len();
    let wal_path = dir.path().join("concurrent_rv.db-wal");
    let wal_len_before = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    for i in 0..50 {
        let snap = rv.get_session_view(&session_ids[i % session_ids.len()], 30).unwrap();
        assert_eq!(snap.committed_entries.len(), 30);
    }
    assert_eq!(pragma_data_version(&observer), dv_after_writes);
    assert_eq!(std::fs::metadata(&db_path).unwrap().len(), db_len_before);
    assert_eq!(std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0), wal_len_before);
    engine.shutdown().unwrap();
}

#[test]
fn challenger_approval_store_499_vs_500ms_guard_and_disconnect_fail_closed() {
    let mut store = ApprovalStore::default();
    store.insert(SessionPendingApproval {
        session_id: "s-1".into(), worker_incarnation: 3, request_id: "apr-1".into(),
        tool_call_id: "tc-1".into(), tool_name: "bash".into(), compact_summary: "ls".into(),
        shell_command: Some("ls".into()), allows_session_grant: true, requested_at_ms: 1_000,
        window_shown_at_ms: HashMap::from([("win-1".into(), 1_000)]),
    });
    let gate = SwitchGate::new("win-1", "root-1", 2, 1);

    // Switch-back resets window_shown_at_ms to 2_000, overriding stale cmd.shown_at_ms = 1_000.
    store.note_window_shown("win-1", 2_000);
    let too_early = store.resolve(&ResolveApprovalCmd {
        session_id: "s-1".into(), worker_incarnation: 3, gate: gate.clone(),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true,
        scope: ApprovalScope::AllowOnce, shown_at_ms: 1_000, decided_at_ms: 2_499,
    }, Some(&gate));
    assert_eq!(too_early, Err(ApprovalError::VisibleGuardActive { request_id: "apr-1".into(), remaining_ms: 1 }));
    assert_eq!(store.len(), 1);

    // Mismatched tool_call_id & stale SwitchGate rejected cleanly.
    assert_eq!(store.resolve(&ResolveApprovalCmd {
        session_id: "s-1".into(), worker_incarnation: 3, gate: gate.clone(),
        request_id: "apr-1".into(), tool_call_id: "tc-wrong".into(), approved: true,
        scope: ApprovalScope::AllowOnce, shown_at_ms: 2_000, decided_at_ms: 2_600,
    }, Some(&gate)), Err(ApprovalError::ToolCallMismatch { request_id: "apr-1".into() }));
    assert_eq!(store.resolve(&ResolveApprovalCmd {
        session_id: "s-1".into(), worker_incarnation: 3, gate: gate.next_switch("root-2"),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true,
        scope: ApprovalScope::AllowOnce, shown_at_ms: 2_000, decided_at_ms: 2_600,
    }, Some(&gate)), Err(ApprovalError::StaleGate { request_id: "apr-1".into() }));

    // Exact 500 ms succeeds.
    assert!(store.resolve(&ResolveApprovalCmd {
        session_id: "s-1".into(), worker_incarnation: 3, gate: gate.clone(),
        request_id: "apr-1".into(), tool_call_id: "tc-1".into(), approved: true,
        scope: ApprovalScope::AllowOnce, shown_at_ms: 2_000, decided_at_ms: 2_500,
    }, Some(&gate)).is_ok());
    assert!(store.is_empty());

    // Deny is immediate at 0 ms.
    store.insert(SessionPendingApproval {
        session_id: "s-1".into(), worker_incarnation: 3, request_id: "apr-deny".into(),
        tool_call_id: "tc-2".into(), tool_name: "bash".into(), compact_summary: "rm".into(),
        shell_command: None, allows_session_grant: false, requested_at_ms: 3_000,
        window_shown_at_ms: HashMap::from([("win-1".into(), 3_000)]),
    });
    assert!(store.resolve(&ResolveApprovalCmd {
        session_id: "s-1".into(), worker_incarnation: 3, gate: gate.clone(),
        request_id: "apr-deny".into(), tool_call_id: "tc-2".into(), approved: false,
        scope: ApprovalScope::Deny, shown_at_ms: 3_000, decided_at_ms: 3_000,
    }, Some(&gate)).is_ok());

    // SupervisorEngine: session switches preserve approval, while worker disconnect/crash fail-closes it!
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("apr_disc.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-a", "d:/repo-a", "r-a1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::ApprovalRequested {
            session_id: "s-a".into(), request_id: "apr-live".into(), tool_call_id: "tc-live".into(),
            tool_name: "bash".into(), summary: "echo hi".into(), shell_command: None,
            allows_session_grant: false, requested_at_ms: 4_000,
        },
    }).unwrap();
    sink.flush_for_test();

    // Switch s-a -> s-b -> s-a preserves approval.
    let _ = rv.get_session_view("s-b", 10).unwrap();
    assert_eq!(rv.get_session_view("s-a", 10).unwrap().pending_approvals.len(), 1);

    // Worker disconnect fail-closes pending approval.
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 2,
        payload: WorkerInbound::Disconnected { reason: "killed".into() },
    }).unwrap();
    sink.flush_for_test();
    let after_disc = rv.get_session_view("s-a", 10).unwrap();
    assert!(after_disc.pending_approvals.is_empty());
    assert!(matches!(after_disc.activity, SessionActivityState::Disconnected { .. }));
    assert!(after_disc.needs_reconcile);
    engine.shutdown().unwrap();
}

#[test]
fn challenger_incarnation_fencing_draining_settled_race_and_request_id_lru() {
    // 1) RequestIdLru cap=64 with LRU recency promotion
    let mut lru = crate::session_actor::RequestIdLru::default();
    for i in 0..64 {
        assert!(lru.check_and_record(&format!("r-{i}")));
    }
    // Hit r-0 so it becomes MRU, making r-1 the LRU victim.
    assert!(!lru.check_and_record("r-0"));
    assert!(lru.check_and_record("r-64"));
    assert!(!lru.contains("r-1"));
    assert!(lru.contains("r-0"));
    assert!(lru.contains("r-64"));

    // 2) Rapid draining / wrong-incarnation settle / crash / reopen race on SupervisorEngine
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("race.db"), 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-r", "d:/repo-r", "q-1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::TurnCompleted {
            session_id: "s-r".into(), request_id: Some("q-1".into()), turn_seq: 1,
            entry_id: None, aborted: false, error: None, usage: None,
        },
    }).unwrap();
    sink.flush_for_test();

    // Mark full-1 draining; send q-2 while draining.
    sink.mark_draining_for_test("full-1");
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-r", "d:/repo-r", "q-2", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-r", 10).unwrap().live_tail.is_none());

    // Wrong-incarnation WorkerSettled & stale incarnation=1 inbound events MUST NOT unblock or mutate state!
    sink.settle_draining_for_test("full-1", 99);
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 2,
        payload: WorkerInbound::Error { session_id: "s-r".into(), message: "draining-ghost".into() },
    }).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-r", 10).unwrap().live_tail.is_none());
    assert!(rv.get_session_view("s-r", 10).unwrap().last_error.is_none());

    // Real WorkerSettled(full-1, 1) unblocks q-2 onto fresh full-2 (incarnation 2).
    sink.settle_draining_for_test("full-1", 1);
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-r", 10).unwrap().activity, SessionActivityState::Streaming);

    // Crash full-2 (inc 2), then verify stale inc 2 error is dropped after retire, then reconcile & reopen onto full-3 (inc 3).
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-2".into(), incarnation: 2, seq: 1,
        payload: WorkerInbound::Disconnected { reason: "crash-2".into() },
    }).unwrap();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-2".into(), incarnation: 2, seq: 2,
        payload: WorkerInbound::Error { session_id: "s-r".into(), message: "post-crash-ghost".into() },
    }).unwrap();
    sink.flush_for_test();
    assert!(rv.get_session_view("s-r", 10).unwrap().last_error.is_none());
    assert!(rv.get_session_view("s-r", 10).unwrap().needs_reconcile);

    sink.send(SupervisorCommand::ReconcileSession { session_id: "s-r".into() }).unwrap();
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-r", "d:/repo-r", "q-3", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    assert_eq!(rv.get_session_view("s-r", 10).unwrap().activity, SessionActivityState::Streaming);
    engine.shutdown().unwrap();
}

#[test]
fn challenger_jsonl_sync_partial_utf8_and_incomplete_line_while_cold_mtp() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("utf8_jsonl.db");
    let jsonl_path = dir.path().join("utf8.jsonl");
    let l0 = "{\"type\":\"session\",\"version\":3,\"id\":\"s-u8\",\"timestamp\":\"2026-12-25T10:00:00.000Z\",\"cwd\":\"d:/repo\"}\n";
    let l1 = "{\"type\":\"message\",\"id\":\"e-1\",\"parentId\":null,\"timestamp\":\"2026-12-25T10:00:01.000Z\",\"message\":{\"role\":\"user\",\"content\":\"init\"}}\n";
    std::fs::write(&jsonl_path, format!("{l0}{l1}")).unwrap();
    let sf_str = jsonl_path.to_string_lossy().into_owned();

    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-u8".into(), root_id: "r-u8".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), title: "UTF8".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 100, start_meta: None,
        }, Some(&sf_str)).unwrap();
        crate::jsonl_sync::sync_external_jsonl_to_writer(&mut writer, "s-u8", &jsonl_path, 0, 0, 0).unwrap();
    }

    let engine = SupervisorEngine::open(&db_path, 3).unwrap();
    let rv = engine.read_view();
    let sink = engine.command_sink();

    // Split a 4-byte UTF-8 emoji '🚀' (F0 9F 9A 80) and 3-byte '世' mid-codepoint with no trailing newline.
    let full_l2 = "{\"type\":\"message\",\"id\":\"e-2\",\"parentId\":\"e-1\",\"timestamp\":\"2026-12-25T10:00:02.000Z\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"你好🚀世界\"}]}}\n";
    let full_bytes = full_l2.as_bytes();
    let rocket_pos = full_l2.find('🚀').unwrap();
    let split_at = rocket_pos + 2; // mid-4-byte UTF-8 sequence!

    let mut f = std::fs::OpenOptions::new().append(true).open(&jsonl_path).unwrap();
    f.write_all(&full_bytes[..split_at]).unwrap();
    f.flush().unwrap();

    // ReadView while ColdMtp MUST NOT panic or emit corrupt partial entry.
    let mid_snap = rv.get_session_view("s-u8", 20).unwrap();
    assert_eq!(mid_snap.committed_entries.len(), 1);
    assert_eq!(mid_snap.committed_entries[0].entry_id, "e-1");

    // Complete the split UTF-8 character and trailing newline.
    f.write_all(&full_bytes[split_at..]).unwrap();
    f.flush().unwrap();

    let done_snap = rv.get_session_view("s-u8", 20).unwrap();
    assert_eq!(done_snap.committed_entries.len(), 2);
    assert_eq!(done_snap.committed_entries[1].entry_id, "e-2");
    assert_eq!(done_snap.block_bodies.get("e-2:text-0").map(String::as_str), Some("你好🚀世界"));

    sink.flush_for_test();
    engine.shutdown().unwrap();
}

#[test]
fn read_view_sees_new_entries_after_cold_restart_with_cached_settings() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("restart_wal_pin.db");

    // 1) Simulate a prior run that wrote sessions + kv_state settings (`last_active_session_id` + `last_auth_status`).
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        let (entries, bodies) = make_sample_entries("s-prior", 2);
        writer.ingest_committed_session(&SessionSummary {
            session_id: "s-prior".into(), root_id: "root-default".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), title: "你好".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 2, last_activity_ms: 1_700_000_000_100,
            start_meta: None,
        }, None, &entries, &bodies).unwrap();
        writer.set_setting("last_active_session_id", "s-prior").unwrap();
        writer.set_setting("last_auth_status", r#"{"configured":true,"provider":"kimi-code","model_id":"k3.2-flash"}"#).unwrap();
    }

    // 2) Cold restart: SupervisorEngine::open calls MtpReader::get_setting() on populated kv_state.
    //    If get_setting or get_session_meta leaves a prepared statement un-reset (at SQLITE_ROW),
    //    SQLite WAL pins MtpReader's read snapshot at startup and ALL subsequent writes are invisible!
    let engine = SupervisorEngine::open(&db_path, 3).unwrap();
    let sink = engine.command_sink();
    let rv = engine.read_view();

    // Read prior session first (exercises get_session_meta -> SQLITE_ROW as well).
    let prior_view = rv.get_session_view("s-prior", 50).unwrap();
    assert_eq!(prior_view.committed_entries.len(), 2);

    // Now create a brand-new session and commit user "2+2" + assistant "4" after restart!
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s-new-2plus2", "d:/repo", "req-new-1", WorkerMode::FullRepo))).unwrap();
    sink.flush_for_test();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 1,
        payload: WorkerInbound::EntryCommitted {
            session_id: "s-new-2plus2".into(), request_id: Some("req-new-1".into()),
            entry: CommittedEntry {
                session_id: "s-new-2plus2".into(), seq: 0, entry_id: "u-2plus2".into(), parent_id: None,
                role: "user".into(), preview_text: "2+2".into(), blocks: vec![], created_at_ms: 1_700_000_001_000,
            },
            block_bodies: HashMap::new(),
        },
    }).unwrap();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 2,
        payload: WorkerInbound::EntryCommitted {
            session_id: "s-new-2plus2".into(), request_id: Some("req-new-1".into()),
            entry: CommittedEntry {
                session_id: "s-new-2plus2".into(), seq: 1, entry_id: "a-4".into(), parent_id: Some("u-2plus2".into()),
                role: "assistant".into(), preview_text: "4".into(),
                blocks: vec![RenderBlock {
                    block_id: "a-4:text-0".into(), entry_id: "a-4".into(), segment_id: "text-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "4".into(), body_blob_id: None,
                }],
                created_at_ms: 1_700_000_001_100,
            },
            block_bodies: HashMap::from([("a-4:text-0".into(), "4".into())]),
        },
    }).unwrap();
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(), incarnation: 1, seq: 3,
        payload: WorkerInbound::TurnCompleted {
            session_id: "s-new-2plus2".into(), request_id: Some("req-new-1".into()),
            turn_seq: 1, entry_id: Some("a-4".into()), aborted: false, error: None,
            usage: Some(omp_protocol::UsageSnapshot { input_tokens: 172, output_tokens: 43, ..Default::default() }),
        },
    }).unwrap();
    sink.flush_for_test();

    // ReadView MUST immediately see BOTH committed entries and block body (not empty snapshot!).
    let view = rv.get_session_view("s-new-2plus2", 50).unwrap();
    assert_eq!(view.committed_entries.len(), 2, "ReadView must see newly committed entries after restart");
    assert_eq!(view.committed_entries[0].preview_text, "2+2");
    assert_eq!(view.committed_entries[1].preview_text, "4");
    assert_eq!(view.block_bodies.get("a-4:text-0").map(String::as_str), Some("4"));

    // Also verify MtpReader directly sees new sessions via list_sessions after get_session_meta!
    let mut reader = MtpReader::open(&db_path).unwrap();
    let _ = reader.get_session_meta("s-prior").unwrap().expect("s-prior exists");
    {
        let mut writer = MtpWriter::open(&db_path).unwrap();
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-after-meta".into(), root_id: "root-default".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), title: "After Meta".into(), temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 1_700_000_009_000,
            start_meta: None,
        }, None).unwrap();
    }
    let listed = reader.list_sessions(32).unwrap();
    assert!(
        listed.iter().any(|s| s.session_id == "s-after-meta"),
        "list_sessions must not be pinned to stale WAL snapshot by prior get_session_meta"
    );

    engine.shutdown().unwrap();
}

#[test]
fn m2_rpc_failure_and_stale_end_cannot_release_the_queue() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("queue.db"), 3).unwrap();
    let sink = engine.command_sink();
    for id in ["live", "next"] {
        sink.send(SupervisorCommand::SendPrompt(prompt_cmd("s", "d:/repo", id, WorkerMode::FullRepo))).unwrap();
    }
    sink.flush_for_test();
    let send = |seq, payload| {
        sink.send_inbound_for_test(FencedInbound { worker_id: "full-1".into(), incarnation: 1, seq, payload })
            .unwrap();
        sink.flush_for_test();
    };
    let current =
        || engine.read_view().get_session_view("s", 10).unwrap().live_tail.and_then(|t| t.in_flight_request_id);
    send(
        1,
        WorkerInbound::RpcCompleted {
            request_id: Some("other".into()),
            method: "composer".into(),
            session_id: "s".into(),
            result: Err("busy".into()),
        },
    );
    send(
        2,
        WorkerInbound::TurnCompleted {
            session_id: "s".into(),
            request_id: Some("old".into()),
            turn_seq: 0,
            entry_id: None,
            aborted: false,
            error: None,
            usage: None,
        },
    );
    assert_eq!(current().as_deref(), Some("live"));
    send(
        3,
        WorkerInbound::TurnCompleted {
            session_id: "s".into(),
            request_id: Some("live".into()),
            turn_seq: 1,
            entry_id: None,
            aborted: false,
            error: None,
            usage: None,
        },
    );
    assert_eq!(current().as_deref(), Some("next"));
    send(
        4,
        WorkerInbound::RpcCompleted {
            request_id: Some("live".into()),
            method: "send_prompt".into(),
            session_id: "s".into(),
            result: Err("late".into()),
        },
    );
    assert_eq!(current().as_deref(), Some("next"));
}

#[test]
fn m2_probe_unavailable_replies_without_creating_a_session() {
    use omp_protocol::{ComposerAction, ComposerRequest, SupervisorNotification};
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("probe.db"), 3).unwrap();
    let rx = engine.subscribe_notifications();
    let sink = engine.command_sink();
    let cmd = prompt_cmd("probe", "d:/repo", "search1", WorkerMode::FullRepo);
    sink.send(SupervisorCommand::Composer(ComposerRequest {
        target: Box::new(cmd),
        action: ComposerAction::Complete { scope: "files".into(), query: "test".into() },
    }))
    .unwrap();
    sink.flush_for_test();
    let notes = rx.try_iter().collect::<Vec<_>>();
    assert!(notes.iter().any(|e| matches!(e,SupervisorNotification::Composer(r) if
        r.request_id=="search1"&&r.session_id=="probe"&&r.data["error"].is_string())));
    assert!(engine.read_view().get_session_view("probe", 10).unwrap().summary.is_none());
}

#[test]
fn m2_blob_boundaries_and_tail_rewrites() {
    let mut tail = omp_protocol::LiveTailSnapshot::default();
    let mut block = RenderBlock {
        block_id: "live:v:text-0".into(),
        entry_id: "live:v".into(),
        segment_id: "text-0".into(),
        content_epoch: 1,
        category: RenderBlockCategory::MarkdownText,
        title: "回复".into(),
        tool_name: None,
        status: BlockStatus::Streaming,
        summary: "first".into(),
        body_blob_id: None,
    };
    tail.upsert_block(block.clone(), Some("inline prefix".into()));
    block.content_epoch = 2;
    block.body_blob_id = Some("new".into());
    assert!(tail.upsert_block(block.clone(), None));
    assert!(tail.block_bodies.is_empty(), "old inline body shadows chunked rewrite");
    block.content_epoch = 1;
    assert!(!tail.upsert_block(block.clone(), Some("stale".into())));
    assert!(tail.block_bodies.is_empty());
    let mut store = BlobStore::default();
    let part = |i: u64, text: &str| {
        json!({"blob_id":"new","chunk_index":i,"total_chunks":2,
        "total_bytes":6,"mime_type":"text/plain","data_base64":encode_b64(text.as_bytes())})
    };
    assert!(store.ingest_chunk_json(&part(1u64 << 32, "abc")).is_err());
    assert!(store.ingest_chunk_json(&part(1, "def")).unwrap().is_none());
    assert!(store.ingest_chunk_json(&part(1, "def")).unwrap().is_none());
    assert!(store.ingest_chunk_json(&part(1, "xyz")).is_err());
    assert!(store.ingest_chunk_json(&part(1, "def")).unwrap().is_none());
    assert_eq!(store.ingest_chunk_json(&part(0, "abc")).unwrap().as_deref(), Some("new"));
    assert_eq!(store.get("new").unwrap(), b"abcdef");
    let blobs = Mutex::new(store);
    let commit = json!({"event":"entry_committed","sessionId":"s","payload":{
        "entryId":"v","requestId":"request-1","role":"assistant","blocks":[block]}});
    let Some(WorkerInbound::EntryCommitted { block_bodies, .. }) = parse_push_event(&commit, &blobs) else {
        panic!("missing completed entry")
    };
    assert_eq!(block_bodies["live:v:text-0"], "abcdef");
    assert!(blobs.lock().unwrap().get("new").is_none());
    assert!(
        matches!(parse_push_event(&commit, &blobs), Some(WorkerInbound::Error { .. })),
        "missing blob cannot silently commit a summary"
    );
    let mut live = BlobStore::default();
    live.publish("s", "old", vec![1]);
    live.publish("s", "new", vec![2]);
    live.publish("elsewhere", "other", vec![3]);
    live.retain_live("s", Some(&tail));
    assert!(live.get("old").is_none());
    assert_eq!(live.get("new"), Some(vec![2]));
    live.retain_live("s", None);
    assert!(live.get("new").is_none());
    assert_eq!(live.get("other"), Some(vec![3]));
}

#[test]
fn m2_late_commits_and_unrequested_model_replies_do_not_overwrite_a_new_turn() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("late.db"), 3).unwrap();
    let sink = engine.command_sink();
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd("active", "d:/repo", "current", WorkerMode::FullRepo)))
        .unwrap();
    sink.flush_for_test();
    let send = |seq, payload| {
        sink.send_inbound_for_test(FencedInbound { worker_id: "full-1".into(), incarnation: 1, seq, payload })
            .unwrap();
        sink.flush_for_test();
    };
    send(
        1,
        WorkerInbound::LiveDelta {
            session_id: "active".into(),
            request_id: "current".into(),
            turn_seq: 2,
            block: RenderBlock {
                block_id: "live:text-0".into(),
                entry_id: "live".into(),
                segment_id: "text-0".into(),
                content_epoch: 1,
                category: RenderBlockCategory::MarkdownText,
                title: "Assistant".into(),
                tool_name: None,
                status: BlockStatus::Streaming,
                summary: "当前内容".into(),
                body_blob_id: None,
            },
            body_text: Some("当前内容".into()),
            blob: None,
        },
    );
    let view = || engine.read_view().get_session_view("active", 10).unwrap();
    assert_eq!(view().live_tail.unwrap().blocks.len(), 1);
    send(
        2,
        WorkerInbound::EntryCommitted {
            session_id: "active".into(),
            request_id: Some("previous".into()),
            entry: CommittedEntry {
                session_id: "active".into(),
                seq: 0,
                entry_id: "old".into(),
                parent_id: None,
                role: "assistant".into(),
                preview_text: "迟到的回复".into(),
                blocks: Vec::new(),
                created_at_ms: 1,
            },
            block_bodies: HashMap::new(),
        },
    );
    send(
        3,
        WorkerInbound::RpcCompleted {
            request_id: Some("old-picker".into()),
            method: "composer".into(),
            session_id: "active".into(),
            result: Ok(json!({"activeModel":"late/selection","vision":false})),
        },
    );
    let snapshot = view();
    let tail = snapshot.live_tail.unwrap();
    assert_eq!(tail.block_bodies.get("live:text-0").map(String::as_str), Some("当前内容"));
    assert!(snapshot.committed_entries.is_empty());
    assert!(snapshot.conversation.model.is_none());
}
