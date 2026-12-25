use super::*;
use omp_protocol::{
    ApprovalScope, BlockStatus, MAX_BLOB_CHUNK_BYTES, RenderBlock, RenderBlockCategory,
    SessionTemperature, WorkerMode,
};
use tempfile::tempdir;

fn make_sample_turns(session_id: &str, count: u32) -> Vec<TurnProjection> {
    (0..count)
        .map(|seq| {
            let blocks = vec![
                RenderBlock {
                    block_id: format!("{session_id}-t{seq}-b0"),
                    entry_id: format!("entry-{seq}"),
                    segment_id: "seg-0".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::Thinking,
                    title: "Reasoning".into(),
                    tool_name: Some("think".into()),
                    status: BlockStatus::Done,
                    summary: format!("Plan step {seq}"),
                    body_blob_id: None,
                },
                RenderBlock {
                    block_id: format!("{session_id}-t{seq}-b1"),
                    entry_id: format!("entry-{seq}"),
                    segment_id: "seg-1".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::FileRead,
                    title: "Read file".into(),
                    tool_name: Some("read".into()),
                    status: BlockStatus::Done,
                    summary: "src/main.rs".into(),
                    body_blob_id: None,
                },
                RenderBlock {
                    block_id: format!("{session_id}-t{seq}-b2"),
                    entry_id: format!("entry-{seq}"),
                    segment_id: "seg-2".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::FileEdit,
                    title: "Edit file".into(),
                    tool_name: Some("edit".into()),
                    status: BlockStatus::Done,
                    summary: "Updated handler".into(),
                    body_blob_id: None,
                },
                RenderBlock {
                    block_id: format!("{session_id}-t{seq}-b3"),
                    entry_id: format!("entry-{seq}"),
                    segment_id: "seg-3".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::MarkdownText,
                    title: "Assistant".into(),
                    tool_name: None,
                    status: BlockStatus::Done,
                    summary: format!("Completed turn {seq}"),
                    body_blob_id: None,
                },
            ];
            TurnProjection {
                session_id: session_id.to_string(),
                turn_seq: seq,
                role: if seq % 2 == 0 { "user" } else { "assistant" }.into(),
                entry_id: format!("entry-{seq}"),
                preview_text: format!("Turn {seq} preview"),
                blocks,
                updated_at_ms: 1_700_000_000_000 + i64::from(seq),
            }
        })
        .collect()
}

#[test]
fn approval_arbiter_enforces_500ms_guard_and_fail_closed_switch() {
    let mut router = ArbiterRouter::new();
    let gate = SwitchGate::new("win-1", "root-1", 5, 1);
    router.submit_request(
        ApprovalRequest {
            gate: gate.clone(),
            request_id: "req-1".into(),
            tool_call_id: "call-1".into(),
            tool_name: "bash".into(),
            summary: "Run cargo test".into(),
            requested_at_ms: 1_000,
        },
        1_000,
    );

    let too_early = router.resolve(
        &gate,
        ApprovalDecision {
            gate: gate.clone(),
            request_id: "req-1".into(),
            approved: true,
            scope: ApprovalScope::AllowOnce,
            reason: None,
        },
        1_499,
    );
    assert!(matches!(
        too_early,
        Err(ApprovalError::VisibleGuardActive { remaining_ms: 1, .. })
    ));
    assert_eq!(router.pending_count(), 1);

    let next_gate = gate.next_switch("root-2");
    let closed = router.fail_close_for_gate(&next_gate, "switched session");
    assert_eq!(closed.len(), 1);
    assert!(!closed[0].approved);
    assert_eq!(closed[0].scope, ApprovalScope::Deny);
    assert_eq!(router.pending_count(), 0);

    router.submit_request(
        ApprovalRequest {
            gate: next_gate.clone(),
            request_id: "req-2".into(),
            tool_call_id: "call-2".into(),
            tool_name: "edit".into(),
            summary: "Edit file".into(),
            requested_at_ms: 2_000,
        },
        2_000,
    );
    let ok = router
        .resolve(
            &next_gate,
            ApprovalDecision {
                gate: next_gate.clone(),
                request_id: "req-2".into(),
                approved: true,
                scope: ApprovalScope::AllowOnce,
                reason: None,
            },
            2_500,
        )
        .expect("approval allowed after 500 ms");
    assert!(ok.approved);
}

#[test]
fn worker_pool_and_lsp_cap_enforce_batch_reuse_and_lru_eviction() {
    let mut pool = WorkerPoolManager::new();
    let mut batch_ids = std::collections::HashSet::new();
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
fn winsqlite_mtp_store_ingests_2400_turns_and_switches_under_16ms() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("mtp.db");
    let mut store = MtpStore::open(&db_path).expect("open winsqlite3 MTP store");
    assert!(!store.sqlite_version().is_empty());

    let mut session_ids = Vec::new();
    let mut total_turns = 0usize;
    let mut total_blocks = 0usize;

    for idx in 0..12 {
        let sid = format!("wt-session-{idx}");
        let turns = make_sample_turns(&sid, 200);
        total_turns += turns.len();
        total_blocks += turns.iter().map(|t| t.blocks.len()).sum::<usize>();
        let summary = SessionSummary {
            session_id: sid.clone(),
            root_id: format!("root-{idx}"),
            repo_root: format!("d:/synthetic/repo-{}", idx % 4),
            cwd: format!("d:/synthetic/wt-{idx}"),
            title: format!("Worktree {idx}"),
            temperature: if idx < 10 { SessionTemperature::Hot } else { SessionTemperature::ColdMtp },
            worker_mode: WorkerMode::BatchWorktree,
            turn_count: turns.len() as u32,
            last_activity_ms: 1_700_000_000_000 + idx as i64,
            start_meta: None,
        };
        store.ingest_session(&summary, &turns).expect("ingest");
        session_ids.push(sid);
    }

    let stats = store
        .run_switch_benchmark(&session_ids, 100, 30, total_turns, total_blocks)
        .expect("benchmark");
    assert_eq!(stats.session_count, 12);
    assert_eq!(stats.total_turns, 2400);
    assert_eq!(stats.total_blocks, 9600);
    assert!(
        stats.p95_ms < 16.0,
        "expected Plane A p95 < 16 ms, got p50={:.3} ms p95={:.3} ms",
        stats.p50_ms,
        stats.p95_ms
    );
}

#[test]
fn switch_in_window_2_preserves_pending_approvals_in_window_1() {
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("multi_win.db"), 3).unwrap();
    let win1_gate = SwitchGate::new("win-1", "root-a", 1, 1);
    let win2_old_gate = SwitchGate::new("win-2", "root-b", 1, 1);
    let win2_new_gate = win2_old_gate.next_switch("root-c");

    engine.submit_approval(
        ApprovalRequest {
            gate: win1_gate.clone(),
            request_id: "req-win1".into(),
            tool_call_id: "call-1".into(),
            tool_name: "bash".into(),
            summary: "win-1 command".into(),
            requested_at_ms: 1_000,
        },
        1_000,
    );
    engine.submit_approval(
        ApprovalRequest {
            gate: win2_old_gate,
            request_id: "req-win2-old".into(),
            tool_call_id: "call-2".into(),
            tool_name: "edit".into(),
            summary: "win-2 stale edit".into(),
            requested_at_ms: 1_100,
        },
        1_100,
    );

    let _ = engine.switch_session(&win2_new_gate, "missing-session", 10).unwrap();

    assert_eq!(engine.arbiter.pending_count(), 1);
    assert!(engine.arbiter.get_pending("req-win1").is_some());
    assert!(engine.arbiter.get_pending("req-win2-old").is_none());

    let resolved = engine
        .resolve_approval(
            &win1_gate,
            ApprovalDecision {
                gate: win1_gate.clone(),
                request_id: "req-win1".into(),
                approved: true,
                scope: ApprovalScope::AllowOnce,
                reason: None,
            },
            1_600,
        )
        .expect("win-1 approval still resolves after win-2 switch");
    assert!(resolved.approved);
}

#[test]
fn reingesting_turn_with_fewer_blocks_deletes_stale_trailing_blocks() {
    let dir = tempdir().expect("tempdir");
    let mut store = MtpStore::open(&dir.path().join("shrink.db")).unwrap();

    let sid = "shrink-session";
    let summary = SessionSummary {
        session_id: sid.into(),
        root_id: "root-shrink".into(),
        repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(),
        title: "Shrink".into(),
        temperature: SessionTemperature::Hot,
        worker_mode: WorkerMode::BatchWorktree,
        turn_count: 1,
        last_activity_ms: 1_700_000_000_000,
        start_meta: None,
    };

    let initial_turns = make_sample_turns(sid, 1);
    assert_eq!(initial_turns[0].blocks.len(), 4);
    store.ingest_session(&summary, &initial_turns).unwrap();

    let mut shrunk_turn = initial_turns[0].clone();
    shrunk_turn.blocks.truncate(2);
    store.ingest_session(&summary, &[shrunk_turn]).unwrap();

    let (_loaded_summary, loaded_turns) = store
        .query_session_switch(sid, 10)
        .unwrap()
        .expect("session exists");
    assert_eq!(loaded_turns.len(), 1);
    assert_eq!(loaded_turns[0].blocks.len(), 2);
    assert_eq!(loaded_turns[0].blocks[0].block_id, "shrink-session-t0-b0");
    assert_eq!(loaded_turns[0].blocks[1].block_id, "shrink-session-t0-b1");
}

#[test]
fn incremental_mtp_turn_upsert_and_kv_state_restart_recovery() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("restart.db");
    {
        let mut store = MtpStore::open(&db_path).unwrap();
        store.set_setting("last_active_session_id", "s-restart").unwrap();
        store.set_setting("theme_id", "catboy-dark").unwrap();
        let summary = SessionSummary {
            session_id: "s-restart".into(),
            root_id: "root-r".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title: "Restart".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 0,
            last_activity_ms: 100,
            start_meta: None,
        };
        store.upsert_session_summary(&summary).unwrap();
        let turns = make_sample_turns("s-restart", 2);
        store.upsert_turn(&turns[0]).unwrap();
        store.upsert_turn(&turns[1]).unwrap();
    }

    let mut reopened = MtpStore::open(&db_path).unwrap();
    assert_eq!(reopened.get_setting("last_active_session_id").unwrap().as_deref(), Some("s-restart"));
    assert_eq!(reopened.get_setting("theme_id").unwrap().as_deref(), Some("catboy-dark"));
    let (summary, turns) = reopened.query_session_switch("s-restart", 10).unwrap().unwrap();
    assert_eq!(summary.turn_count, 2);
    assert_eq!(turns.len(), 2);
    assert_eq!(reopened.get_turn_by_entry_id("s-restart", "entry-0").unwrap().unwrap().turn_seq, 0);
    assert_eq!(reopened.get_last_turn("s-restart").unwrap().unwrap().entry_id, "entry-1");
}

#[test]
fn single_writable_host_lock_forces_duplicate_open_read_only_and_rejects_prompt() {
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("lock.db"), 3).unwrap();
    let gate1 = SwitchGate::new("win-1", "root-shared", 1, 1);
    let gate2 = SwitchGate::new("win-2", "root-shared", 1, 1);

    let spec = OpenSessionSpec {
        session_id: "s-lock".into(),
        root_id: "root-shared".into(),
        repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(),
        session_file: None,
        mode: WorkerMode::FullRepo,
        title: "Lock".into(),
        read_only: false,
        start_meta: None,
    };
    engine.open_or_attach_session(&gate1, spec.clone()).unwrap();
    assert!(engine.pool.is_writable_by("root-shared", "s-lock", "win-1"));
    assert!(!engine.pool.claim_writable_session("root-shared", "s-lock", "win-2"));

    // Second window opening the same root/session is forced read_only = true.
    engine.open_or_attach_session(&gate2, spec).unwrap();
    let events = engine.poll_events();
    let opened = events.iter().find_map(|e| match e {
        SupervisorEvent::SessionOpened { gate, read_only, .. } if gate.window_id == "win-2" => Some(*read_only),
        _ => None,
    });
    assert_eq!(opened, Some(true));

    let err = engine.send_prompt(PromptSubmission {
        gate: gate2,
        session_id: "s-lock".into(),
        client_turn_id: "t1".into(),
        text: "hello".into(),
        model_override: None,
    }).unwrap_err();
    assert!(err.contains("read-only"));
}

#[test]
fn base64_blob_reassembly_enforces_512kib_chunk_bound() {
    let mut store = BlobStore::default();
    let raw = b"hello blob world!".repeat(20);
    let chunks = omp_protocol::chunk_blob("b-1", "text/plain", &raw, MAX_BLOB_CHUNK_BYTES).unwrap();
    let b64 = encode_base64_for_test(&chunks[0].data);
    let done = store.ingest_chunk_json(&json!({
        "blob_id": "b-1",
        "chunk_index": 0,
        "total_chunks": 1,
        "total_bytes": raw.len(),
        "mime_type": "text/plain",
        "data_base64": b64,
    })).unwrap();
    assert_eq!(done.as_deref(), Some("b-1"));
    assert_eq!(store.get("b-1").unwrap(), raw);

    let oversized = vec![b'A'; MAX_BLOB_CHUNK_BYTES + 1];
    let oversized_b64 = encode_base64_for_test(&oversized);
    let err = store.ingest_chunk_json(&json!({
        "blob_id": "b-big",
        "chunk_index": 0,
        "total_chunks": 1,
        "total_bytes": oversized.len(),
        "mime_type": "text/plain",
        "data_base64": oversized_b64,
    })).unwrap_err();
    assert!(err.contains("512 KiB"));
}

#[test]
fn disconnect_blocks_send_prompt_until_reconcile_after_reconnect() {
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("reconcile.db"), 3).unwrap();
    let gate = SwitchGate::new("win-1", "root-1", 1, 1);
    engine.open_or_attach_session(&gate, OpenSessionSpec {
        session_id: "s-disc".into(),
        root_id: "root-1".into(),
        repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(),
        session_file: None,
        mode: WorkerMode::FullRepo,
        title: "Disc".into(),
        read_only: false,
        start_meta: None,
    }).unwrap();
    let _ = engine.poll_events();

    let turns = make_sample_turns("s-disc", 1);
    engine.mtp.upsert_turn(&turns[0]).unwrap();
    if let Some(st) = engine.sessions.get_mut("s-disc") {
        st.needs_reconcile = true;
        st.connection_state = WorkerConnectionState::Disconnected { reason: "eof".into() };
    }

    let blocked = engine.send_prompt(PromptSubmission {
        gate: gate.clone(),
        session_id: "s-disc".into(),
        client_turn_id: "t-2".into(),
        text: "retry".into(),
        model_override: None,
    }).unwrap_err();
    assert!(blocked.contains("reconcile_after_reconnect"));

    let reconciled = engine.reconcile_after_reconnect("s-disc").unwrap();
    assert_eq!(reconciled.len(), 1);
    assert_eq!(reconciled[0].entry_id, "entry-0");

    // Reconcile clears the disconnect block; without a spawned worker it now fails at worker lookup rather than disconnect.
    let after_reconcile = engine.send_prompt(PromptSubmission {
        gate,
        session_id: "s-disc".into(),
        client_turn_id: "t-2".into(),
        text: "next".into(),
        model_override: None,
    }).unwrap_err();
    assert!(!after_reconcile.contains("reconcile_after_reconnect"));
}

#[test]
fn poll_events_fences_stale_switch_gate() {
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("fence.db"), 3).unwrap();
    let gate1 = SwitchGate::new("win-1", "root-1", 1, 1);
    engine.open_or_attach_session(&gate1, OpenSessionSpec {
        session_id: "s-fence".into(),
        root_id: "root-1".into(),
        repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(),
        session_file: None,
        mode: WorkerMode::FullRepo,
        title: "Fence".into(),
        read_only: false,
        start_meta: None,
    }).unwrap();
    let _ = engine.poll_events();

    let gate2 = gate1.next_switch("root-1");
    let _ = engine.switch_session(&gate2, "s-fence", 10).unwrap();

    engine.pending_events.push_back(SupervisorEvent::TurnStarted {
        gate: gate1,
        session_id: "s-fence".into(),
        turn_seq: 0,
        entry_id: "stale".into(),
        user_text: "stale".into(),
    });
    engine.pending_events.push_back(SupervisorEvent::TurnStarted {
        gate: gate2.clone(),
        session_id: "s-fence".into(),
        turn_seq: 1,
        entry_id: "fresh".into(),
        user_text: "fresh".into(),
    });

    let events = engine.poll_events();
    assert_eq!(events.len(), 1);
    match &events[0] {
        SupervisorEvent::TurnStarted { gate, entry_id, .. } => {
            assert_eq!(gate, &gate2);
            assert_eq!(entry_id, "fresh");
        }
        other => panic!("unexpected event: {other:?}"),
    }
}

fn encode_base64_for_test(data: &[u8]) -> String {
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

#[test]
fn handle_inbound_separates_user_and_assistant_turns_and_reconciles_without_duplicates() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("sep_turns.db");
    let gate = SwitchGate::new("win-1", "root-sep", 1, 1);

    {
        let mut engine = SupervisorEngine::open(&db_path, 3).unwrap();
        engine.open_or_attach_session(&gate, OpenSessionSpec {
            session_id: "s-sep".into(), root_id: "root-sep".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), session_file: None, mode: WorkerMode::FullRepo,
            title: "Sep".into(), read_only: false, start_meta: None,
        }).unwrap();
        let _ = engine.poll_events();

        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::TurnStarted {
            session_id: "s-sep".into(), turn_seq: 1, entry_id: "ct-1".into(), user_text: "hello".into(),
        });
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::TurnUserEntry {
            session_id: "s-sep".into(), turn_seq: 1, entry_id: "usr-entry-1".into(), user_text: "hello".into(),
        });
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::BlockUpdated {
            session_id: "s-sep".into(), turn_seq: 1,
            block: RenderBlock {
                block_id: "ct-1:text-0".into(), entry_id: "ct-1".into(), segment_id: "text-0".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Streaming, summary: "hi".into(), body_blob_id: None,
            },
            body_text: Some("hi".into()),
        });
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::BlockUpdated {
            session_id: "s-sep".into(), turn_seq: 1,
            block: RenderBlock {
                block_id: "asst-entry-1:text-0".into(), entry_id: "asst-entry-1".into(), segment_id: "text-0".into(),
                content_epoch: 2, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: "hi there".into(), body_blob_id: None,
            },
            body_text: Some("hi there".into()),
        });
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::TurnCompleted {
            session_id: "s-sep".into(), turn_seq: 1, entry_id: Some("asst-entry-1".into()),
            aborted: false, error: None, usage: None,
        });
    }

    let mut reopened = MtpStore::open(&db_path).unwrap();
    let (_summary, turns) = reopened.query_session_switch("s-sep", 10).unwrap().unwrap();
    assert_eq!(turns.len(), 2);
    assert_eq!(turns[0].role, "user");
    assert_eq!(turns[0].entry_id, "usr-entry-1");
    assert_eq!(turns[0].blocks[0].entry_id, "usr-entry-1");
    assert_eq!(turns[0].blocks[0].block_id, "usr-entry-1:text-0");
    assert_eq!(turns[1].role, "assistant");
    assert_eq!(turns[1].entry_id, "asst-entry-1");
    assert_eq!(turns[1].blocks.len(), 1);
    assert_eq!(turns[1].blocks[0].entry_id, "asst-entry-1");

    let hist = serde_json::json!({
        "entries": [
            { "type": "message", "entryId": "usr-entry-1", "role": "user", "textPreview": "hello", "blocks": [] },
            { "type": "message", "entryId": "asst-entry-1", "role": "assistant", "textPreview": "hi there", "blocks": [] }
        ]
    });
    reopened.reconcile_history_entries("s-sep", &hist, 200).unwrap();
    let (_summary2, turns_after) = reopened.query_session_switch("s-sep", 10).unwrap().unwrap();
    assert_eq!(turns_after.len(), 2);
}

#[test]
fn persists_session_file_last_active_and_parses_host_rss_bytes_and_async_reconcile() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("session_file.db");
    let gate = SwitchGate::new("win-1", "root-sf", 1, 1);

    {
        let mut engine = SupervisorEngine::open(&db_path, 3).unwrap();
        engine.open_or_attach_session(&gate, OpenSessionSpec {
            session_id: "s-sf".into(), root_id: "root-sf".into(), repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(), session_file: None, mode: WorkerMode::FullRepo,
            title: "SF".into(), read_only: false, start_meta: None,
        }).unwrap();
        let _ = engine.poll_events();
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::RpcCompleted {
            method: "open_session".into(),
            session_id: "s-sf".into(),
            result: Ok(serde_json::json!({ "sessionFile": "/iso/sessions/s-sf.jsonl" })),
        });
        assert_eq!(engine.last_active_session_id().unwrap().as_deref(), Some("s-sf"));
        assert_eq!(engine.session_file_for("s-sf").unwrap().as_deref(), Some("/iso/sessions/s-sf.jsonl"));

        let blobs = Mutex::new(BlobStore::default());
        let parsed = crate::mtp_codec::parse_push_event(&serde_json::json!({
            "event": "turn_completed",
            "sessionId": "s-sf",
            "payload": {
                "turnSeq": 1,
                "aborted": false,
                "usage": {
                    "inputTokens": 10, "outputTokens": 20, "cacheReadTokens": 5,
                    "costUsdMicros": 100, "contextPercentTenths": 50, "hostRssBytes": 98_765_432
                }
            }
        }), &blobs).unwrap();
        match parsed {
            crate::mtp_codec::WorkerInbound::TurnCompleted { usage: Some(u), .. } => {
                assert_eq!(u.host_rss_bytes, 98_765_432);
            }
            other => panic!("unexpected parsed event: {other:?}"),
        }

        // Async get_session_history completion reconciles and clears needs_reconcile.
        engine.sessions.get_mut("s-sf").unwrap().needs_reconcile = true;
        engine.handle_inbound("w1", crate::mtp_codec::WorkerInbound::RpcCompleted {
            method: "get_session_history".into(),
            session_id: "s-sf".into(),
            result: Ok(serde_json::json!({ "entries": [
                { "type": "message", "entryId": "e-hist-1", "role": "user", "textPreview": "hist", "blocks": [] }
            ]})),
        });
        assert!(!engine.sessions.get("s-sf").unwrap().needs_reconcile);
        let events = engine.poll_events();
        assert!(events.iter().any(|e| matches!(e, SupervisorEvent::SessionOpened { turns, .. } if turns.len() == 1)));
        assert!(events.iter().any(|e| matches!(e, SupervisorEvent::ConnectionStateChanged { state: WorkerConnectionState::Reconnected, .. })));
    }

    let mut reopened = SupervisorEngine::open(&db_path, 3).unwrap();
    assert_eq!(reopened.last_active_session_id().unwrap().as_deref(), Some("s-sf"));
    assert_eq!(reopened.session_file_for("s-sf").unwrap().as_deref(), Some("/iso/sessions/s-sf.jsonl"));
    reopened.open_or_attach_session(&gate, OpenSessionSpec {
        session_id: "s-sf".into(), root_id: "root-sf".into(), repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(), session_file: None, mode: WorkerMode::FullRepo,
        title: "SF".into(), read_only: false, start_meta: None,
    }).unwrap();
    assert_eq!(reopened.sessions.get("s-sf").unwrap().session_file.as_deref(), Some("/iso/sessions/s-sf.jsonl"));
}

#[test]
fn challenger_blob_524288_vs_524289_boundary_and_epoch_fencing() {
    // 1. Exact 524_288 inline vs 524_289 (2-chunk) boundary across parse_push_event -> BlobStore
    let blobs = Mutex::new(BlobStore::default());
    let inline_body = "A".repeat(MAX_BLOB_CHUNK_BYTES);
    let inline_ev = crate::mtp_codec::parse_push_event(&serde_json::json!({
        "event": "block_updated",
        "sessionId": "s-b",
        "payload": {
            "turnSeq": 1,
            "block": {
                "block_id": "e1:text-0",
                "entry_id": "e1",
                "segment_id": "text-0",
                "content_epoch": 1,
                "category": "MarkdownText",
                "title": "Assistant",
                "tool_name": null,
                "status": "done",
                "summary": "inline",
                "body_blob_id": null
            },
            "bodyText": inline_body
        }
    }), &blobs).expect("524_288 inline body must parse");
    match inline_ev {
        crate::mtp_codec::WorkerInbound::BlockUpdated { body_text, .. } => {
            assert_eq!(body_text.as_deref().map(str::len), Some(MAX_BLOB_CHUNK_BYTES));
        }
        other => panic!("expected BlockUpdated, got {other:?}"),
    }

    let oversized_inline = "A".repeat(MAX_BLOB_CHUNK_BYTES + 1);
    let err_ev = crate::mtp_codec::parse_push_event(&serde_json::json!({
        "event": "block_updated",
        "sessionId": "s-b",
        "payload": {
            "turnSeq": 1,
            "block": {
                "block_id": "e1:text-0",
                "entry_id": "e1",
                "segment_id": "text-0",
                "content_epoch": 2,
                "category": "MarkdownText",
                "title": "Assistant",
                "tool_name": null,
                "status": "done",
                "summary": "oversized",
                "body_blob_id": null
            },
            "bodyText": oversized_inline
        }
    }), &blobs).expect("oversized inline must emit error");
    assert!(matches!(err_ev, crate::mtp_codec::WorkerInbound::Error { .. }));

    let payload_524289 = vec![b'X'; MAX_BLOB_CHUNK_BYTES + 1];
    let chunks = omp_protocol::chunk_blob("blob-524289", "text/plain", &payload_524289, MAX_BLOB_CHUNK_BYTES).unwrap();
    assert_eq!(chunks.len(), 2);
    for c in &chunks {
        let ev = crate::mtp_codec::parse_push_event(&serde_json::json!({
            "event": "blob_chunk",
            "sessionId": "s-b",
            "payload": {
                "blob_id": c.blob_id,
                "chunk_index": c.chunk_index,
                "total_chunks": c.total_chunks,
                "total_bytes": c.total_bytes,
                "mime_type": c.mime_type,
                "data_base64": encode_base64_for_test(&c.data),
            }
        }), &blobs);
        assert!(ev.is_none(), "valid blob_chunk must not emit Error");
    }
    assert_eq!(blobs.lock().unwrap().get("blob-524289").as_deref(), Some(payload_524289.as_slice()));

    // 2. 0ms Deny + stale window_id/root_id/switch_seq/epoch rejection + pre-eviction epoch fencing
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("epoch_gate.db"), 3).unwrap();
    let gate_e1 = SwitchGate::new("win-1", "root-1", 1, 1);
    engine.open_or_attach_session(&gate_e1, OpenSessionSpec {
        session_id: "s-ep".into(), root_id: "root-1".into(), repo_root: "d:/repo".into(),
        cwd: "d:/repo".into(), session_file: None, mode: WorkerMode::FullRepo,
        title: "Epoch".into(), read_only: false, start_meta: None,
    }).unwrap();
    let _ = engine.poll_events();

    // 0 ms immediate Deny works
    engine.arbiter.submit_for_session("s-ep", ApprovalRequest {
        gate: gate_e1.clone(), request_id: "req-deny-0ms".into(), tool_call_id: "tc-0".into(),
        tool_name: "bash".into(), summary: "deny 0ms".into(), requested_at_ms: 5000,
    }, 5000);
    let denied = engine.resolve_approval(&gate_e1, ApprovalDecision {
        gate: gate_e1.clone(), request_id: "req-deny-0ms".into(),
        approved: false, scope: ApprovalScope::Deny, reason: Some("now".into()),
    }, 5000).expect("0ms deny must succeed immediately");
    assert!(!denied.approved);
    let _ = engine.poll_events();

    // Stale window_id, root_id, switch_seq, and epoch must all fail closed
    for (idx, stale_gate) in [
        SwitchGate::new("win-2", "root-1", 1, 1),
        SwitchGate::new("win-1", "root-2", 1, 1),
        SwitchGate::new("win-1", "root-1", 2, 1),
        gate_e1.next_epoch(),
    ].into_iter().enumerate() {
        let rid = format!("req-stale-{idx}");
        engine.arbiter.submit_for_session("s-ep", ApprovalRequest {
            gate: gate_e1.clone(), request_id: rid.clone(), tool_call_id: format!("tc-{idx}"),
            tool_name: "bash".into(), summary: "stale".into(), requested_at_ms: 6000,
        }, 6000);
        let res = engine.resolve_approval(&stale_gate, ApprovalDecision {
            gate: gate_e1.clone(), request_id: rid.clone(),
            approved: true, scope: ApprovalScope::AllowOnce, reason: None,
        }, 7000);
        assert!(matches!(res, Err(ApprovalError::StaleGate { .. })), "gate {stale_gate:?} must fail closed");
        assert!(engine.arbiter.get_pending(&rid).is_none(), "stale request must be evicted");
    }

    // Post-eviction epoch bump fences pre-eviction events in poll_events
    let gate_e2 = gate_e1.next_epoch();
    let _ = engine.switch_session(&gate_e2, "s-ep", 10).unwrap();
    engine.pending_events.push_back(SupervisorEvent::TurnStarted {
        gate: gate_e1, session_id: "s-ep".into(), turn_seq: 99, entry_id: "pre-evict".into(), user_text: "old".into(),
    });
    engine.pending_events.push_back(SupervisorEvent::TurnStarted {
        gate: gate_e2.clone(), session_id: "s-ep".into(), turn_seq: 100, entry_id: "post-rehydrate".into(), user_text: "new".into(),
    });
    let polled = engine.poll_events();
    assert_eq!(polled.len(), 1);
    assert!(matches!(&polled[0], SupervisorEvent::TurnStarted { gate, entry_id, .. } if gate == &gate_e2 && entry_id == "post-rehydrate"));
}
#[test]
fn probe_auth_preserves_status_and_reuses_worker_without_ghost_session() {
    let dir = tempdir().expect("tempdir"); let mut engine = SupervisorEngine::open(&dir.path().join("probe.db"), 3).unwrap();
    assert!(engine.check_auth("").unwrap_err().contains("未找到会话"));
    assert!(engine.configure_auth("", AuthConfigInput { provider: "".into(), api_key: "".into(), model_id: None }).unwrap_err().contains("不能为空"));
    let p0 = engine.pool.place_session("d:/repo", "__auth_probe__", true, 1);
    engine.pool.release_session(&p0.worker_id, "__auth_probe__", 1);
    assert_eq!(engine.pool.place_session("d:/repo", "s-p", true, 2).worker_id, p0.worker_id);
    engine.handle_inbound(&p0.worker_id, crate::mtp_codec::WorkerInbound::RpcCompleted { method: "probe_auth".into(), session_id: "".into(), result: Ok(serde_json::json!({ "configured": true, "provider": "openai", "modelId": "gpt-5" })) });
    assert!(engine.mtp.list_sessions(10).unwrap().is_empty());
    let gate = SwitchGate::new("win-1", "root-p", 1, 1);
    engine.open_or_attach_session(&gate, OpenSessionSpec { session_id: "s-p".into(), root_id: "root-p".into(), repo_root: "d:/repo".into(), cwd: "d:/repo".into(), session_file: None, mode: WorkerMode::FullRepo, title: "P".into(), read_only: false, start_meta: None }).unwrap();
    engine.handle_inbound(&p0.worker_id, crate::mtp_codec::WorkerInbound::RpcCompleted { method: "open_session".into(), session_id: "s-p".into(), result: Ok(serde_json::json!({})) });
    assert!(engine.poll_events().iter().any(|e| matches!(e, SupervisorEvent::WorkerReady { auth, .. } if auth.configured && auth.provider.as_deref() == Some("openai"))));
}

#[test]
fn auth_probe_worker_is_adopted_by_first_external_workspace_session() {
    let dir = tempdir().expect("tempdir");
    let mut engine = SupervisorEngine::open(&dir.path().join("adopt.db"), 3).unwrap();
    let probe_wid = engine.pool.acquire_probe_worker(1);
    assert_eq!(engine.pool.worker_count(), 1);
    assert_eq!(engine.pool.acquire_probe_worker(2), probe_wid);
    assert_eq!(engine.pool.worker_count(), 1);

    let gate = SwitchGate::new("win-1", "root-ext", 1, 1);
    engine.open_or_attach_session(&gate, OpenSessionSpec {
        session_id: "s-ext".into(),
        root_id: "root-ext".into(),
        repo_root: "C:/external-user-repo".into(),
        cwd: "C:/external-user-repo".into(),
        session_file: None,
        mode: WorkerMode::FullRepo,
        title: "External".into(),
        read_only: false,
        start_meta: None,
    }).unwrap();

    assert_eq!(engine.pool.worker_count(), 1);
    let adopted = engine.pool.get_worker(&probe_wid).expect("probe worker adopted");
    assert_eq!(adopted.repo_root, "C:/external-user-repo");
    assert!(adopted.active_sessions.contains("s-ext"));
}
