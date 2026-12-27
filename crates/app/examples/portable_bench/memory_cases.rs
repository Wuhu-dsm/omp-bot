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
            extras: Default::default(),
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

/// Compare the same cold Rune surface before first math, after the sandbox
/// settles, and after leaving the document. Pause for three Win32 samples at
/// each point. No model, GC request or warm-up of the formula renderer.
pub(super) fn math(base: &Path, runtime: &Path) {
    use omp_protocol::{CommittedEntry, SessionSummary, SessionTemperature};
    let db = base.join("home/mtp.db");
    let equation = r"\frac{1}{2}+\frac{1}{3}=\frac{5}{6}";
    {
        let mut writer = omp_supervisor::MtpWriter::open(&db).unwrap();
        for (sid, lang) in [("plain", "text"), ("formula", "math")] {
            let summary = SessionSummary {
                session_id: sid.into(),
                root_id: "benchmark".into(),
                title: sid.into(),
                cwd: base.display().to_string(),
                repo_root: base.display().to_string(),
                worker_mode: WorkerMode::FullRepo,
                temperature: SessionTemperature::ColdMtp,
                last_activity_ms: 1,
                turn_count: 1,
                start_meta: None,
            };
            let row = CommittedEntry {
                session_id: sid.into(),
                seq: 0,
                entry_id: format!("row-{sid}"),
                parent_id: None,
                role: "assistant".into(),
                preview_text: format!("计算结果\n\n~~~{lang}\n{equation}\n~~~"),
                blocks: Vec::new(),
                created_at_ms: 1,
            };
            writer.ingest_committed_session(&summary, None, &[row], &Default::default()).unwrap();
        }
    }
    let obs = Arc::new(Observed { engine: run_engine(base, runtime, &db), c: Mutex::default() });
    let mut shell = OmpAppShell::new_with_ui_state(obs.clone(), Some(base.join("home/ui_state.json")));
    shell.refresh_sessions(2).unwrap();
    shell.select_sidebar_session("benchmark", "plain");
    let mut rt = shell.into_app().headless_runtime((1280., 820.), Env::new(false, 1.0));
    frame(&mut rt);
    obs.reset();
    for (phase, sid) in [("text", "plain"), ("math", "formula"), ("returned", "plain")] {
        let start = now();
        rt.update(move |s, tx| {
            s.select_sidebar_session("benchmark", sid);
            tx.settle();
        });
        frame(&mut rt);
        if phase == "math" {
            until(&mut rt, |r| {
                r.elements().iter().any(|e| {
                    e.key.as_deref() == Some("math")
                        && e.label.as_deref() == Some(equation)
                        && e.rect[2] > 30.
                        && e.rect[3] > 15.
                })
            });
        } else {
            assert!(contains(&rt, equation));
            assert!(rt.find("math").is_none());
        }
        let ready = now() - start;
        for _ in 0..30 {
            frame(&mut rt);
        }
        assert_eq!(obs.engine.host_telemetry().1, 0);
        assert_eq!(obs.reset()["commands"], 0);
        emit(json!({"case":phase,"ready_ms":ready,"workers":0}));
        wait_client();
    }
    drop(rt);
    obs.shutdown().unwrap();
}

/// Time native events through the next headless Rune frame. These timings
/// exclude the GPU, compositor and display refresh interval.
fn exercise_input(rt: &mut Rt) -> Vec<f64> {
    rt.click("composer-input");
    frame(rt);
    let mut input_ms = Vec::new();
    for _ in 0..100 {
        let start = now();
        rt.key(KeyEvent::from(Key::Text("测".into())));
        frame(rt);
        input_ms.push(now() - start);
        assert_eq!(rt.state.composer().text, "测");
        assert!(contains(rt, "测"));
        rt.key(KeyEvent::from(Key::Backspace));
        frame(rt);
        assert!(rt.state.composer().text.is_empty());
    }
    input_ms
}

fn exercise_scroll(rt: &mut Rt) -> Vec<f64> {
    let mut scroll_ms = Vec::new();
    const ROW: &str = "turn-5000-entry-5000";
    rt.update(|_, tx| {
        tx.release_stick_bottom("transcript-scroll");
        tx.scroll_key_to(ROW, 80.);
    });
    until(rt, |r| r.find(ROW).is_some());
    let (x, y) = rt.find("transcript-scroll").unwrap();
    for _ in 0..120 {
        let start = now();
        rt.wheel(x, y, -120.);
        frame(rt);
        scroll_ms.push(now() - start);
    }
    assert!(rt.find(ROW).is_none(), "wheel failed to move past the first mounted row");
    assert!(rt.state.is_transcript_far_from_bottom());
    assert!(rt.elements().len() < 1500);
    scroll_ms
}

/// The MTP fixture is built in a different process. Reopen all 10,000 entries
/// via the same background read as Alt+/ and sample without forcing collection.
pub(super) fn conversation(base: &Path, runtime: &Path, count: usize) {
    let obs = Arc::new(Observed {
        engine: run_engine(base, runtime, &base.join("home/mtp.db")),
        c: Mutex::default(),
    });
    let mut shell = OmpAppShell::new_with_ui_state(obs.clone(), Some(base.join("home/ui_state.json")));
    shell.refresh_sessions(2).unwrap();
    shell.select_sidebar_session("root-0", "bench-wt-0");
    let mut rt = shell.into_app().headless_runtime((1280., 820.), Env::new(false, 1.0));
    frame(&mut rt);
    assert_eq!(rt.state.active_turns().len(), 50);
    obs.reset();
    let sample = |phase: &str, detail: Value| {
        assert_eq!(obs.engine.host_telemetry().1, 0);
        let reads = obs.reset();
        assert_eq!(reads["commands"], 0);
        emit(json!({"case":phase, "reads":reads, "results":detail, "workers":0}));
        wait_client();
    };
    sample("tail", json!({"rows":50}));
    let mut times = Vec::new();
    for i in 0..=20 {
        if i != 0 {
            for (root, sid) in [("root-1", "bench-wt-1"), ("root-0", "bench-wt-0")] {
                rt.update(move |s, tx| {
                    s.select_sidebar_session(root, sid);
                    tx.settle();
                });
                frame(&mut rt);
                assert_eq!(rt.state.active_session_id(), sid);
                assert_eq!(rt.state.active_turns().len(), 50);
            }
        }
        let start = now();
        rt.key(KeyEvent { key: Key::Text("/".into()), mods: rune::Mods::ALT });
        frame(&mut rt);
        assert!(rt.find("reader-search").is_some());
        until(&mut rt, |r| r.state.active_turns().len() == count);
        times.push(now() - start);
        rt.key(KeyEvent::from(Key::Escape));
        frame(&mut rt);
        assert!(rt.find("reader-search").is_none());
        assert_eq!(rt.state.active_turns()[0].entry_id, "entry-0");
        assert_eq!(rt.state.active_turns().last().unwrap().entry_id, format!("entry-{}", count - 1));
        if i == 0 {
            let scroll = exercise_scroll(&mut rt);
            sample("history", json!({"history_ms":times, "wheel_ms":scroll, "rows":count}));
            times.clear();
        } else if i % 5 == 0 {
            sample(&format!("round{i}"), json!({"history_ms":times, "rows":rt.state.active_turns().len()}));
            times.clear();
        }
    }
    // Typing can start the spelling engine. Keep it outside all read-only samples.
    let edits = exercise_input(&mut rt);
    let reads = obs.reset();
    assert_eq!(reads["commands"], reads["word_probes"]);
    let active = obs.engine.host_telemetry().1;
    drop(rt);
    obs.shutdown().unwrap();
    assert_eq!(obs.engine.host_telemetry().1, 0);
    emit(json!({"case":"typing", "input_ms":edits, "reads":reads, "workers_before_exit":active}));
}
