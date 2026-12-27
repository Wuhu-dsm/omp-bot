use super::*;

fn send(sink: &CommandSink, session: &str, key: &str) {
    sink.send(SupervisorCommand::SendPrompt(prompt_cmd(
        session,
        session,
        key,
        WorkerMode::FullRepo,
    )))
    .unwrap();
}

fn approval(sink: &CommandSink, worker: u64, seq: u64, id: &str) {
    sink.send_inbound_for_test(FencedInbound {
        worker_id: format!("full-{worker}"),
        incarnation: worker,
        seq,
        payload: WorkerInbound::ApprovalRequested {
            session_id: "a".into(),
            request_id: id.into(),
            tool_call_id: format!("tool-{id}"),
            tool_name: "bash".into(),
            summary: "run".into(),
            shell_command: Some("echo ok >> same.txt".into()),
            allows_session_grant: false,
            requested_at_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64,
        },
    })
    .unwrap();
    sink.flush_for_test();
}

fn decision(id: &str, scope: ApprovalScope) -> ResolveApprovalCmd {
    ResolveApprovalCmd {
        gate: SwitchGate::new("left", "root-a", 1, 1),
        session_id: "a".into(),
        worker_incarnation: 1,
        request_id: id.into(),
        tool_call_id: format!("tool-{id}"),
        scope,
        approved: scope != ApprovalScope::Deny,
        shown_at_ms: 100,
        decided_at_ms: 600,
    }
}

#[test]
fn m3_approval_owner_and_order() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("owner.db"), 3).unwrap();
    let sink = engine.command_sink();
    send(&sink, "a", "one");
    send(&sink, "b", "two");
    approval(&sink, 1, 1, "first");
    approval(&sink, 1, 2, "second");
    approval(&sink, 2, 1, "foreign");
    let pending = || {
        sink.flush_for_test();
        engine
            .read_view()
            .get_session_view("a", 10)
            .unwrap()
            .pending_approvals
            .into_iter()
            .map(|p| p.request_id)
            .collect::<Vec<_>>()
    };
    assert_eq!(pending(), ["first", "second"]);
    let deny = decision("first", ApprovalScope::Deny);
    let first = engine
        .read_view()
        .get_session_view("a", 5)
        .unwrap()
        .pending_approvals[0]
        .clone();
    let shown = ApprovalPresentation::new(deny.gate.clone(), &first);
    assert!(
        sink.send(SupervisorCommand::ResolveApproval(deny.clone()))
            .is_err()
    );
    assert!(
        sink.submit_approval(&shown, decision("first", ApprovalScope::AllowOnce))
            .is_err()
    );
    let mut stale = deny.clone();
    stale.gate.switch_seq += 1;
    assert!(sink.submit_approval(&shown, stale).is_err());
    let mut wrong = deny.clone();
    wrong.gate.root_id = "root-b".into();
    for bad in [
        wrong,
        decision("second", ApprovalScope::Deny),
        decision("first", ApprovalScope::AllowSession),
    ] {
        sink.post(SupervisorCommand::ResolveApproval(bad)).unwrap();
        assert_eq!(pending(), ["first", "second"]);
    }
    sink.submit_approval(&shown, deny.clone()).unwrap();
    assert_eq!(pending(), ["second"]);
    assert!(sink.submit_approval(&shown, deny.clone()).is_err());
    sink.post(SupervisorCommand::ResolveApproval(deny)).unwrap();
    assert_eq!(pending(), ["second"]);
    engine.shutdown().unwrap();
}

#[test]
fn m3_expiry_before_reaper() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open_with_reaper_config(
        &dir.path().join("expire.db"),
        3,
        None,
        IdleReaperConfig {
            approval_timeout_ms: 30,
            tick_interval_ms: 60_000,
            ..Default::default()
        },
    )
    .unwrap();
    let sink = engine.command_sink();
    send(&sink, "a", "one");
    approval(&sink, 1, 1, "late");
    std::thread::sleep(Duration::from_millis(45));
    assert_eq!(
        engine
            .read_view()
            .get_session_view("a", 10)
            .unwrap()
            .pending_approvals
            .len(),
        1
    );
    sink.post(SupervisorCommand::ResolveApproval(decision(
        "late",
        ApprovalScope::AllowOnce,
    )))
    .unwrap();
    sink.flush_for_test();
    let view = engine.read_view().get_session_view("a", 10).unwrap();
    assert!(view.pending_approvals.is_empty());
    assert!(view.last_error.as_deref().is_some_and(|s| s.contains("超时")));
    engine.shutdown().unwrap();
}

#[test]
fn m4_dedup_keeps_pending_and_last_session() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("ids.db"), 3).unwrap();
    let sink = engine.command_sink();
    for n in 0..70 {
        send(&sink, "a", &format!("ask-{n}"));
    }
    send(&sink, "b", "ask-0");
    for n in [0, 1, 69] {
        send(&sink, "a", &format!("ask-{n}"));
    }
    sink.flush_for_test();
    let rv = engine.read_view();
    let view = rv.get_session_view("a", 10).unwrap();
    assert_eq!(
        view.live_tail.unwrap().in_flight_request_id.as_deref(),
        Some("ask-0")
    );
    assert_eq!(
        view.conversation
            .queue
            .iter()
            .map(|p| &p.id)
            .cloned()
            .collect::<Vec<_>>(),
        (1..70).map(|i| format!("ask-{i}")).collect::<Vec<_>>()
    );
    assert_eq!(rv.last_active_session_id().unwrap().as_deref(), Some("b"));
    engine.shutdown().unwrap();
}

#[test]
fn m4_late_send_after_disconnect() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("lost.db"), 3).unwrap();
    let sink = engine.command_sink();
    send(&sink, "a", "first");
    sink.send_inbound_for_test(FencedInbound {
        worker_id: "full-1".into(),
        incarnation: 1,
        seq: 1,
        payload: WorkerInbound::Disconnected {
            reason: "lost".into(),
        },
    })
    .unwrap();
    sink.send(SupervisorCommand::ClearSessionError {
        session_id: "a".into(),
    })
    .unwrap();
    send(&sink, "a", "late");
    sink.flush_for_test();
    let rv = engine.read_view();
    let lost = rv.get_session_view("a", 5).unwrap();
    assert!(lost.needs_reconcile);
    assert_eq!(rv.host_telemetry().1, 0);
    assert!(lost.conversation.queue.is_empty());
    sink.send(SupervisorCommand::ReconcileSession {
        session_id: "a".into(),
    })
    .unwrap();
    send(&sink, "a", "manual");
    sink.flush_for_test();
    let view = rv.get_session_view("a", 5).unwrap();
    assert_eq!(
        view.live_tail.unwrap().in_flight_request_id.as_deref(),
        Some("manual")
    );
    assert!(view.conversation.queue.is_empty());
    engine.shutdown().unwrap();
}

#[test]
fn m4_window_wakers_follow_lifetime() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("wakers.db"), 3).unwrap();
    let handle = engine.handle();
    let counter = || {
        let count = Arc::new(AtomicUsize::new(0));
        let n = count.clone();
        let waker: FrontendWaker = Arc::new(move || {
            n.fetch_add(1, Ordering::SeqCst);
        });
        (count, waker)
    };
    let (left, first) = counter();
    let (right, second) = counter();
    engine.watch_window(&first);
    handle.watch_window(&second);
    handle.watch_window(&second);
    let sink = engine.command_sink();
    send(&sink, "a", "ask");
    sink.flush_for_test();
    let prior = left.load(Ordering::SeqCst);
    assert!(prior > 0);
    assert_eq!(right.load(Ordering::SeqCst), prior);
    drop(first);
    send(&sink, "a", "next");
    sink.flush_for_test();
    assert_eq!(left.load(Ordering::SeqCst), prior);
    assert!(right.load(Ordering::SeqCst) > prior);
    engine.shutdown().unwrap();
}

#[test]
fn m3_abort_removes_only_the_bound_approval() {
    let dir = tempdir().unwrap();
    let engine = SupervisorEngine::open(&dir.path().join("cancel.db"), 3).unwrap();
    let sink = engine.command_sink();
    send(&sink, "a", "first");
    send(&sink, "b", "other");
    approval(&sink, 1, 1, "first");
    approval(&sink, 1, 2, "second");
    let cancel = |worker: &str, incarnation, seq, call: &str| {
        let frame = json!({"event":"approval_cancelled","sessionId":"a",
            "payload":{"requestId":"first","toolCallId":call}});
        let payload = parse_push_event(&frame, &Mutex::new(BlobStore::default())).expect("cancel event");
        sink.send_inbound_for_test(FencedInbound {
            worker_id: worker.into(),
            incarnation,
            seq,
            payload,
        })
        .unwrap();
        sink.flush_for_test();
        engine
            .read_view()
            .get_session_view("a", 5)
            .unwrap()
            .pending_approvals
            .into_iter()
            .map(|p| p.request_id)
            .collect::<Vec<_>>()
    };
    assert_eq!(cancel("full-1", 9, 3, "tool-first"), ["first", "second"]);
    assert_eq!(cancel("full-2", 2, 1, "tool-first"), ["first", "second"]);
    assert_eq!(cancel("full-1", 1, 3, "tool-second"), ["first", "second"]);
    assert_eq!(cancel("full-1", 1, 4, "tool-first"), ["second"]);
    engine.shutdown().unwrap();
}
