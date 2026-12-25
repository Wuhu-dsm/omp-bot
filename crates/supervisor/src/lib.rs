pub mod approval;
pub mod mtp;
mod mtp_codec;
pub mod pool;
pub mod winsqlite;

pub use approval::{APPROVAL_VISIBLE_GUARD_MS, ApprovalArbiter, ApprovalError, ArbiterRouter};
pub use mtp::{MtpBenchStats, MtpStore};
pub use pool::{
    DEFAULT_MAX_CONCURRENT_LSP, LspAcquireOutcome, LspCapTracker, LspServerSlot, PoolError,
    SessionPlacement, WorkerDescriptor, WorkerPoolManager,
};
pub use winsqlite::SqliteError;

use omp_protocol::{ApprovalDecision, ApprovalRequest, SessionSummary, SwitchGate, TurnProjection};

/// Decoupled boundary between `crates/app` (Rune UI) and `crates/supervisor` (process/MTP engine).
/// `crates/supervisor` has strictly zero dependency on `rune`, `rune-*`, or `procwatch`.
pub trait SupervisorFrontendBoundary: Send {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError>;
    fn switch_session(
        &mut self,
        gate: &SwitchGate,
        session_id: &str,
        tail_turns: usize,
    ) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError>;
    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64);
    fn resolve_approval(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError>;
}

/// Unified supervisor state coordinating worker pool, LSP cap, approval arbiter, and MTP store.
pub struct SupervisorEngine {
    pub pool: WorkerPoolManager,
    pub lsp: LspCapTracker,
    pub arbiter: ArbiterRouter,
    pub mtp: MtpStore,
}

impl SupervisorEngine {
    pub fn open(db_path: &std::path::Path, max_lsp: usize) -> Result<Self, Box<dyn std::error::Error>> {
        let lsp = LspCapTracker::new(max_lsp)?;
        let mtp = MtpStore::open(db_path)?;
        Ok(Self {
            pool: WorkerPoolManager::new(),
            lsp,
            arbiter: ArbiterRouter::new(),
            mtp,
        })
    }
}

impl SupervisorFrontendBoundary for SupervisorEngine {
    fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> {
        self.mtp.list_sessions(limit)
    }

    fn switch_session(
        &mut self,
        gate: &SwitchGate,
        session_id: &str,
        tail_turns: usize,
    ) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError> {
        // Any pending approvals for THIS window from older SwitchGates fail closed immediately on switch;
        // pending approvals in OTHER windows remain untouched.
        let _ = self
            .arbiter
            .fail_close_window_gate(gate, "window switched before approval");
        self.mtp.query_session_switch(session_id, tail_turns)
    }

    fn submit_approval(&mut self, request: ApprovalRequest, shown_at_ms: u64) {
        self.arbiter.submit_request(request, shown_at_ms);
    }

    fn resolve_approval(
        &mut self,
        active_gate: &SwitchGate,
        decision: ApprovalDecision,
        now_ms: u64,
    ) -> Result<ApprovalDecision, ApprovalError> {
        self.arbiter.resolve(active_gate, decision, now_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use omp_protocol::{
        ApprovalScope, BlockStatus, RenderBlock, RenderBlockCategory, SessionTemperature,
        WorkerMode,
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
            Err(ApprovalError::VisibleGuardActive {
                remaining_ms: 1,
                ..
            })
        ));
        assert_eq!(router.pending_count(), 1);

        // Stale gate fails closed
        let next_gate = gate.next_switch("root-2");
        let closed = router.fail_close_for_gate(&next_gate, "switched session");
        assert_eq!(closed.len(), 1);
        assert!(!closed[0].approved);
        assert_eq!(closed[0].scope, ApprovalScope::Deny);
        assert_eq!(router.pending_count(), 0);

        // After 500 ms on active gate, approval succeeds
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
        // 10 worktree sessions coalesce onto 1 BatchWorktree worker
        let mut batch_ids = std::collections::HashSet::new();
        for i in 0..10 {
            let placed = pool.place_session("d:/repo-0", &format!("wt-{i}"), false, 100 + i);
            assert_eq!(placed.mode, WorkerMode::BatchWorktree);
            batch_ids.insert(placed.worker_id);
        }
        assert_eq!(batch_ids.len(), 1);

        // LSP cap=3 evicts LRU when 4th server is acquired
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
                temperature: if idx < 10 {
                    SessionTemperature::Hot
                } else {
                    SessionTemperature::ColdMtp
                },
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

        let _ = engine
            .switch_session(&win2_new_gate, "missing-session", 10)
            .unwrap();

        // win-2 stale approval was fail-closed, while win-1's pending approval remains intact.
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
}
