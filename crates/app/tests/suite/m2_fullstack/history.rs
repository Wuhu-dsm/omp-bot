use super::*;

pub(super) fn seed_cold_history(db: &std::path::Path, cwd: &std::path::Path) {
    use omp_protocol::{BlockStatus, CommittedEntry, RenderBlock, RenderBlockCategory, SessionTemperature};
    let mut summary = crate::harness::sample_summary("f04", "r", "历史检索", SessionTemperature::ColdMtp, 10000);
    summary.cwd = cwd.display().to_string();
    summary.repo_root = summary.cwd.clone();
    let mut bodies = std::collections::HashMap::new();
    let entries = (0..10_000)
        .map(|seq| {
            let id = format!("cold-{seq}");
            let is_user = seq % 2 == 0;
            let text = format!("检索记录 {seq:05}");
            let mut blocks = Vec::new();
            if !is_user {
                let index = if seq >= 9985 { (seq - 9985) / 2 } else { 0 };
                let block_id = format!("{id}:body");
                bodies.insert(block_id.clone(), text.clone());
                blocks.push(RenderBlock {
                    entry_id: id.clone(),
                    block_id,
                    segment_id: "body".into(),
                    content_epoch: 1,
                    category: RenderBlockCategory::ALL[index],
                    tool_name: None,
                    title: "历史".into(),
                    status: BlockStatus::Done,
                    summary: text.clone(),
                    body_blob_id: None,
                });
            }
            CommittedEntry {
                session_id: "f04".into(),
                entry_id: id,
                parent_id: seq.checked_sub(1).map(|n| format!("cold-{n}")),
                seq: seq as u64,
                role: if is_user { "user" } else { "assistant" }.into(),
                blocks,
                preview_text: text,
                created_at_ms: seq as i64,
            }
        })
        .collect::<Vec<_>>();
    omp_supervisor::MtpWriter::open(db)
        .unwrap()
        .ingest_committed_session(&summary, None, &entries, &bodies)
        .unwrap();
}

pub(super) fn exercise_cold_history(rt: &mut Window, engine: &SupervisorEngine, sid: &str) {
    use rune::Mods;
    let view = engine.read_view();
    let mut reads = Vec::new();
    for _ in 0..80 {
        let start = std::time::Instant::now();
        let page = view.get_session_view("f04", 50).unwrap();
        reads.push(start.elapsed());
        assert_eq!(page.committed_entries.len(), 50);
    }
    reads.sort();
    eprintln!("M2 cold history, 10,000 entries, 50-entry read p95={:?}", reads[75]);
    assert!(reads[75] < Duration::from_millis(16));
    rt.update(|s, tx| {
        s.select_sidebar_session("r", "f04");
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.active_turns().len(), 50);
    let last = rt
        .state
        .active_turns()
        .iter()
        .rev()
        .flat_map(|t| &t.blocks)
        .take(8)
        .map(|b| b.category)
        .collect::<Vec<_>>();
    assert!(last.iter().rev().copied().eq(omp_protocol::RenderBlockCategory::ALL.iter().copied()));
    let start = std::time::Instant::now();
    rt.key(KeyEvent { key: Key::Text("/".into()), mods: Mods::ALT });
    rt.frame(0.016);
    input(rt, "检索记录 00001");
    ready(rt, "reader-match-0");
    eprintln!("M2 first search including MTP history load {:?}", start.elapsed());
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::CTRL | Mods::CMD });
    until(rt, "cold first result mounted", |r| r.find("turn-1-cold-1").is_some());
    assert_eq!(rt.state.active_turns().len(), 10_000);
    assert!(rt.elements().len() < 1500);
    rt.update(|s, tx| {
        s.select_sidebar_session("r", sid);
        tx.settle()
    });
    rt.frame(0.016);
    assert_eq!(rt.state.active_session_id(), sid);
    assert_eq!(side_count(rt), 1);
    assert_eq!(rt.state.active_workers(), 0);
}
