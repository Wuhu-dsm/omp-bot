use super::*;

// Independent root IDs force one FullRepo Worker per session. Use the same empty
// fixture directory so that each process sees the same project contents.
pub(super) fn parallel(base: &Path, runtime: &Path, n: usize) {
    let sup = run_engine(base, runtime, &base.join("home/mtp.db"));
    let sids: Vec<_> = (0..n).map(|i| format!("p{i}")).collect();
    let cwd = base.join("workspace").display().to_string();
    let start = now();
    let mut seen = vec![None; n];
    let mut done = vec![None; n];
    for (i, sid) in sids.iter().enumerate() {
        sup.send_command(SupervisorCommand::SendPrompt(SendPromptCmd {
            session_id: sid.clone(),
            root_id: format!("r{i}"),
            repo_root: cwd.clone(),
            cwd: cwd.clone(),
            title_hint: sid.clone(),
            mode: WorkerMode::FullRepo,
            request_id: format!("req{i}"),
            text: format!("QZHOLD{i:03}"),
            model_override: Some("loopback/loopback-model".into()),
            start_meta: None,
        }))
        .unwrap();
    }
    while now() - start < 45000. && seen.iter().any(Option::is_none) {
        for (i, sid) in sids.iter().enumerate() {
            if seen[i].is_some() {
                continue;
            }
            let snap = sup.get_session_view(sid, 3).unwrap();
            if let Some(e) = snap.last_error {
                panic!("{} {e}", i)
            }
            if snap.live_tail.is_some_and(|t| {
                t.block_bodies
                    .values()
                    .any(|v| v.contains(&format!("ANSHOLD{i:03}")))
            }) {
                seen[i] = Some(now() - start);
            }
        }
        thread::sleep(Duration::from_millis(15));
    }
    assert!(seen.iter().all(Option::is_some));
    assert_eq!(sup.host_telemetry().1, n);
    emit(
        json!({"case":"held","start":start,"n":n,"seen":seen,"workers":sup.host_telemetry().1,"procwatch":memory()}),
    );
    wait_client();
    let release = now();
    while now() - release < 25000. && done.iter().any(Option::is_none) {
        for (i, sid) in sids.iter().enumerate() {
            if done[i].is_some() {
                continue;
            }
            let snap = sup.get_session_view(sid, 3).unwrap();
            if let Some(e) = snap.last_error {
                panic!("{} {e}", i)
            }
            if !snap.activity.is_busy()
                && snap
                    .block_bodies
                    .values()
                    .any(|v| v.contains(&format!("DONEHOLD{i:03}")))
            {
                assert!(snap.committed_entries.iter().all(|x| x.session_id == *sid));
                done[i] = Some(now() - release);
            }
        }
        thread::sleep(Duration::from_millis(15));
    }
    assert!(done.iter().all(Option::is_some));
    emit(json!({"case":"done","n":n,"done":done,"workers":sup.host_telemetry().1,"procwatch":memory()}));
    wait_client();
    let items = sup.list_session_items(64).unwrap();
    emit(
        json!({"case":"settle","at":now()-release,"workers":sup.host_telemetry().1,"hot":items.iter().filter(|i|i.is_hot).count(),"procwatch":memory()}),
    );
    wait_client();
    sup.shutdown().unwrap();
}
// MTP-only profiles are seeded by the existing mtp_bench fixture.
pub(super) fn cold(base: &Path, runtime: &Path, n: usize, turns: usize) {
    assert!(n != 1 && turns > 0);
    let start = now();
    let obs = Arc::new(Observed {
        engine: run_engine(base, runtime, &base.join("home/mtp.db")),
        c: Mutex::default(),
    });
    let mut shell = OmpAppShell::new_with_ui_state(obs.clone(), Some(base.join("home/ui_state.json")));
    shell.refresh_sessions(32).unwrap();
    let mut rt = shell
        .into_app()
        .headless_runtime((1280., 820.), Env::new(false, 1.0));
    rt.frame(0.0);
    let opened = now() - start;
    let listed = rt.state.session_items().len();
    assert_eq!(listed, 32.min(n));
    assert!(rt.state.session_items().iter().all(|i| !i.is_hot));
    let mut switches = vec![];
    obs.reset();
    if n > 0 {
        for k in 0..100 {
            let i = if k % 2 == 0 {
                k / 2 % (n / 2)
            } else {
                n - 1 - (k / 2 % (n / 2))
            };
            let sid = format!("bench-wt-{i}");
            let root = format!("root-{i}");
            let ts = now();
            rt.state.select_sidebar_session(&root, &sid);
            let selected = now();
            frame(&mut rt);
            let end = now();
            assert_eq!(rt.state.active_session_id(), sid);
            assert_eq!(rt.state.active_turns().len(), turns.min(50));
            assert!(rt.state.active_turns().iter().all(|e| e.session_id == sid));
            assert!(
                rt.state
                    .block_bodies()
                    .values()
                    .any(|v| v.contains(&format!("body for {sid}-t{}-", turns - 1)))
            );
            assert_eq!(rt.state.active_workers(), 0);
            switches.push(json!({"index":i,"select":selected-ts,"frame":end-ts}));
        }
    }
    let reads = obs.reset();
    assert_eq!(reads["commands"], 0);
    assert_eq!(obs.engine.host_telemetry().1, 0);
    emit(
        json!({"case":"cold","n":n,"turns":turns,"mount":opened,"listed":listed,"reads":reads,
           "switches":switches,"workers":obs.engine.host_telemetry().1,"procwatch":memory()}),
    );
    wait_client();
    emit(json!({"procwatch":memory(),"workers":obs.engine.host_telemetry().1}));
    drop(rt);
    obs.shutdown().unwrap();
}
