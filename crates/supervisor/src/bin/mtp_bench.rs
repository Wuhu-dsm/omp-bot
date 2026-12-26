use std::collections::HashMap;
use std::env;
use std::path::PathBuf;
use std::time::Instant;

use omp_protocol::{
    BlockStatus, CommittedEntry, RenderBlock, RenderBlockCategory, SessionSummary,
    SessionTemperature, WorkerMode,
};
use omp_supervisor::mtp::{MtpReader, MtpWriter};

fn build_entries(session_id: &str, count: u32) -> (Vec<CommittedEntry>, HashMap<String, String>) {
    let mut entries = Vec::with_capacity(count as usize);
    let mut bodies = HashMap::with_capacity(count as usize * 5);
    let mut prev_id: Option<String> = None;

    for seq in 0..count {
        let entry_id = format!("entry-{seq}");
        let blocks = vec![
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b0"),
                entry_id: entry_id.clone(),
                segment_id: "seg-0".into(),
                content_epoch: 1,
                category: RenderBlockCategory::Thinking,
                title: "Thinking".into(),
                tool_name: Some("think".into()),
                status: BlockStatus::Done,
                summary: format!("Reasoning step {seq}"),
                body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b1"),
                entry_id: entry_id.clone(),
                segment_id: "seg-1".into(),
                content_epoch: 1,
                category: RenderBlockCategory::FileRead,
                title: "Read".into(),
                tool_name: Some("read".into()),
                status: BlockStatus::Done,
                summary: "src/lib.rs".into(),
                body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b2"),
                entry_id: entry_id.clone(),
                segment_id: "seg-2".into(),
                content_epoch: 1,
                category: RenderBlockCategory::FileEdit,
                title: "Edit".into(),
                tool_name: Some("edit".into()),
                status: BlockStatus::Done,
                summary: "Applied patch".into(),
                body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b3"),
                entry_id: entry_id.clone(),
                segment_id: "seg-3".into(),
                content_epoch: 1,
                category: RenderBlockCategory::ShellExec,
                title: "Bash".into(),
                tool_name: Some("bash".into()),
                status: BlockStatus::Done,
                summary: "cargo test".into(),
                body_blob_id: None,
            },
            RenderBlock {
                block_id: format!("{session_id}-t{seq}-b4"),
                entry_id: entry_id.clone(),
                segment_id: "seg-4".into(),
                content_epoch: 1,
                category: RenderBlockCategory::MarkdownText,
                title: "Response".into(),
                tool_name: None,
                status: BlockStatus::Done,
                summary: format!("Completed turn {seq}"),
                body_blob_id: None,
            },
        ];
        for b in &blocks {
            bodies.insert(b.block_id.clone(), format!("Full body for {}", b.block_id));
        }
        entries.push(CommittedEntry {
            session_id: session_id.to_string(),
            seq: u64::from(seq),
            entry_id: entry_id.clone(),
            parent_id: prev_id.replace(entry_id),
            role: if seq % 2 == 0 { "user" } else { "assistant" }.into(),
            preview_text: format!("Turn {seq} summary"),
            blocks,
            created_at_ms: 1_700_000_000_000 + i64::from(seq),
        });
    }
    (entries, bodies)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    let mut db_path: Option<PathBuf> = None;
    let mut sessions: usize = 12;
    let mut turns_per_session: u32 = 200;
    let mut iterations: usize = 100;
    let mut tail_turns: usize = 30;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--db" if i + 1 < args.len() => {
                db_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--sessions" if i + 1 < args.len() => {
                sessions = args[i + 1].parse()?;
                i += 2;
            }
            "--turns" if i + 1 < args.len() => {
                turns_per_session = args[i + 1].parse()?;
                i += 2;
            }
            "--iterations" if i + 1 < args.len() => {
                iterations = args[i + 1].parse()?;
                i += 2;
            }
            "--tail" if i + 1 < args.len() => {
                tail_turns = args[i + 1].parse()?;
                i += 2;
            }
            other => {
                return Err(format!("unknown argument: {other}").into());
            }
        }
    }

    let db_path = db_path.unwrap_or_else(|| env::temp_dir().join("omp_mtp_bench.db"));
    let mut writer = MtpWriter::open(&db_path)?;

    let ingest_start = Instant::now();
    let mut session_ids = Vec::with_capacity(sessions);
    let mut total_turns = 0usize;
    let mut total_blocks = 0usize;

    for idx in 0..sessions {
        let sid = format!("bench-wt-{idx}");
        let (entries, bodies) = build_entries(&sid, turns_per_session);
        total_turns += entries.len();
        total_blocks += entries.iter().map(|e| e.blocks.len()).sum::<usize>();
        let summary = SessionSummary {
            session_id: sid.clone(),
            root_id: format!("root-{idx}"),
            repo_root: format!("repo-{}", idx % 4),
            cwd: format!("wt-{idx}"),
            title: format!("Bench Session {idx}"),
            temperature: SessionTemperature::ColdMtp,
            worker_mode: WorkerMode::BatchWorktree,
            turn_count: entries.len() as u32,
            last_activity_ms: 1_700_000_000_000 + idx as i64,
            start_meta: None,
        };
        writer.ingest_committed_session(&summary, None, &entries, &bodies)?;
        session_ids.push(sid);
    }
    let ingest_ms = ingest_start.elapsed().as_secs_f64() * 1_000.0;

    let mut reader = MtpReader::open(&db_path)?;
    let stats = reader.run_switch_benchmark(
        &session_ids,
        iterations,
        tail_turns,
        total_turns,
        total_blocks,
    )?;

    let report = serde_json::json!({
        "db_path": db_path.to_string_lossy(),
        "ingest_ms": ingest_ms,
        "stats": stats,
    });
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}
