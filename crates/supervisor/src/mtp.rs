use std::collections::HashMap;
use std::path::Path;
use std::ptr::NonNull;
use std::time::Instant;

use omp_protocol::{
    RenderBlock, SessionStartMeta, SessionSummary, SessionTemperature, TurnProjection,
};
use serde::Serialize;

use crate::mtp_codec::{
    SCHEMA_SQL, category_to_str, mode_to_str, percentile, status_to_str, str_to_category,
    str_to_mode, str_to_status, str_to_temp, temp_to_str,
};
use crate::winsqlite::{RawDb, SQLITE_ROW, SqliteError, sqlite3_stmt};

#[derive(Debug, Clone, Serialize)]
pub struct MtpBenchStats {
    pub sqlite_version: String,
    pub session_count: usize,
    pub total_turns: usize,
    pub total_blocks: usize,
    pub iterations: usize,
    pub tail_turns: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub max_ms: f64,
    pub mean_ms: f64,
}

struct PreparedCache {
    upsert_session: NonNull<sqlite3_stmt>,
    upsert_turn: NonNull<sqlite3_stmt>,
    upsert_block: NonNull<sqlite3_stmt>,
    delete_trailing_blocks: NonNull<sqlite3_stmt>,
    query_session: NonNull<sqlite3_stmt>,
    query_tail_turns: NonNull<sqlite3_stmt>,
    query_tail_blocks: NonNull<sqlite3_stmt>,
    list_sessions: NonNull<sqlite3_stmt>,
    update_temperature: NonNull<sqlite3_stmt>,
}

// SAFETY: All prepared statements belong exclusively to `MtpStore`'s single `RawDb` connection
// and are accessed only via `&mut self` and finalized before `RawDb` drops.
unsafe impl Send for PreparedCache {}

/// Real SQLite MTP (Materialized Transcript Projection) store backed by dynamic `winsqlite3.dll`.
pub struct MtpStore {
    db: RawDb,
    stmts: PreparedCache,
}

impl MtpStore {
    pub fn open(path: &Path) -> Result<Self, SqliteError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(parent);
            }
        }
        let path_str = path.to_string_lossy();
        let db = RawDb::open(&path_str)?;
        db.exec(SCHEMA_SQL)?;

        let stmts = PreparedCache {
            upsert_session: db.prepare(
                "INSERT INTO sessions (session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(session_id) DO UPDATE SET
                   root_id = excluded.root_id,
                   repo_root = excluded.repo_root,
                   cwd = excluded.cwd,
                   title = excluded.title,
                   temperature = excluded.temperature,
                   worker_mode = excluded.worker_mode,
                   turn_count = excluded.turn_count,
                   last_activity_ms = excluded.last_activity_ms,
                   start_meta_json = excluded.start_meta_json",
            )?,
            upsert_turn: db.prepare(
                "INSERT INTO turns (session_id, turn_seq, role, entry_id, preview_text, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(session_id, turn_seq) DO UPDATE SET
                   role = excluded.role,
                   entry_id = excluded.entry_id,
                   preview_text = excluded.preview_text,
                   updated_at_ms = excluded.updated_at_ms",
            )?,
            upsert_block: db.prepare(
                "INSERT INTO render_blocks (session_id, turn_seq, block_idx, block_id, entry_id, segment_id, content_epoch, category, title, tool_name, status, summary, body_blob_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(session_id, turn_seq, block_idx) DO UPDATE SET
                   block_id = excluded.block_id,
                   entry_id = excluded.entry_id,
                   segment_id = excluded.segment_id,
                   content_epoch = excluded.content_epoch,
                   category = excluded.category,
                   title = excluded.title,
                   tool_name = excluded.tool_name,
                   status = excluded.status,
                   summary = excluded.summary,
                   body_blob_id = excluded.body_blob_id",
            )?,
            delete_trailing_blocks: db.prepare(
                "DELETE FROM render_blocks WHERE session_id = ?1 AND turn_seq = ?2 AND block_idx >= ?3",
            )?,
            query_session: db.prepare(
                "SELECT session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json
                 FROM sessions WHERE session_id = ?1",
            )?,
            query_tail_turns: db.prepare(
                "SELECT session_id, turn_seq, role, entry_id, preview_text, updated_at_ms
                 FROM turns WHERE session_id = ?1 ORDER BY turn_seq DESC LIMIT ?2",
            )?,
            query_tail_blocks: db.prepare(
                "SELECT turn_seq, block_id, entry_id, segment_id, content_epoch, category, title, tool_name, status, summary, body_blob_id
                 FROM render_blocks
                 WHERE session_id = ?1 AND turn_seq >= ?2 AND turn_seq <= ?3
                 ORDER BY turn_seq ASC, block_idx ASC",
            )?,
            list_sessions: db.prepare(
                "SELECT session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json
                 FROM sessions ORDER BY last_activity_ms DESC LIMIT ?1",
            )?,
            update_temperature: db.prepare(
                "UPDATE sessions SET temperature = ?2 WHERE session_id = ?1",
            )?,
        };

        Ok(Self { db, stmts })
    }

    pub fn sqlite_version(&self) -> String {
        self.db.version()
    }

    /// Transactionally ingest or update a session and its turns/render_blocks.
    pub fn ingest_session(
        &mut self,
        summary: &SessionSummary,
        turns: &[TurnProjection],
    ) -> Result<(), SqliteError> {
        self.db.exec("BEGIN IMMEDIATE;")?;
        let res = self.ingest_session_inner(summary, turns);
        match res {
            Ok(()) => self.db.exec("COMMIT;"),
            Err(e) => {
                let _ = self.db.exec("ROLLBACK;");
                Err(e)
            }
        }
    }

    fn ingest_session_inner(
        &mut self,
        summary: &SessionSummary,
        turns: &[TurnProjection],
    ) -> Result<(), SqliteError> {
        let meta_json = summary
            .start_meta
            .as_ref()
            .and_then(|m| serde_json::to_string(m).ok());

        let s = self.stmts.upsert_session;
        self.db.reset(s);
        self.db.bind_text(s, 1, &summary.session_id)?;
        self.db.bind_text(s, 2, &summary.root_id)?;
        self.db.bind_text(s, 3, &summary.repo_root)?;
        self.db.bind_text(s, 4, &summary.cwd)?;
        self.db.bind_text(s, 5, &summary.title)?;
        self.db.bind_text(s, 6, temp_to_str(summary.temperature))?;
        self.db.bind_text(s, 7, mode_to_str(summary.worker_mode))?;
        self.db.bind_i64(s, 8, i64::from(summary.turn_count))?;
        self.db.bind_i64(s, 9, summary.last_activity_ms)?;
        self.db.bind_opt_text(s, 10, meta_json.as_deref())?;
        self.db.step(s)?;

        let t_stmt = self.stmts.upsert_turn;
        let b_stmt = self.stmts.upsert_block;
        let del_stmt = self.stmts.delete_trailing_blocks;

        for turn in turns {
            self.db.reset(t_stmt);
            self.db.bind_text(t_stmt, 1, &turn.session_id)?;
            self.db.bind_i64(t_stmt, 2, i64::from(turn.turn_seq))?;
            self.db.bind_text(t_stmt, 3, &turn.role)?;
            self.db.bind_text(t_stmt, 4, &turn.entry_id)?;
            self.db.bind_text(t_stmt, 5, &turn.preview_text)?;
            self.db.bind_i64(t_stmt, 6, turn.updated_at_ms)?;
            self.db.step(t_stmt)?;

            for (idx, block) in turn.blocks.iter().enumerate() {
                self.db.reset(b_stmt);
                self.db.bind_text(b_stmt, 1, &turn.session_id)?;
                self.db.bind_i64(b_stmt, 2, i64::from(turn.turn_seq))?;
                self.db.bind_i64(b_stmt, 3, idx as i64)?;
                self.db.bind_text(b_stmt, 4, &block.block_id)?;
                self.db.bind_text(b_stmt, 5, &block.entry_id)?;
                self.db.bind_text(b_stmt, 6, &block.segment_id)?;
                self.db.bind_i64(b_stmt, 7, block.content_epoch as i64)?;
                self.db.bind_text(b_stmt, 8, category_to_str(block.category))?;
                self.db.bind_text(b_stmt, 9, &block.title)?;
                self.db.bind_opt_text(b_stmt, 10, block.tool_name.as_deref())?;
                self.db.bind_text(b_stmt, 11, status_to_str(block.status))?;
                self.db.bind_text(b_stmt, 12, &block.summary)?;
                self.db.bind_opt_text(b_stmt, 13, block.body_blob_id.as_deref())?;
                self.db.step(b_stmt)?;
            }

            self.db.reset(del_stmt);
            self.db.bind_text(del_stmt, 1, &turn.session_id)?;
            self.db.bind_i64(del_stmt, 2, i64::from(turn.turn_seq))?;
            self.db.bind_i64(del_stmt, 3, turn.blocks.len() as i64)?;
            self.db.step(del_stmt)?;
        }
        Ok(())
    }

    pub fn update_temperature(
        &mut self,
        session_id: &str,
        temperature: SessionTemperature,
    ) -> Result<(), SqliteError> {
        let stmt = self.stmts.update_temperature;
        self.db.reset(stmt);
        self.db.bind_text(stmt, 1, session_id)?;
        self.db.bind_text(stmt, 2, temp_to_str(temperature))?;
        self.db.step(stmt)?;
        Ok(())
    }

    pub fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> {
        let stmt = self.stmts.list_sessions;
        self.db.reset(stmt);
        self.db.bind_i64(stmt, 1, limit as i64)?;
        let mut out = Vec::new();
        while self.db.step(stmt)? == SQLITE_ROW {
            out.push(self.read_session_row(stmt));
        }
        Ok(out)
    }

    /// Plane A fast session switch read (< 16 ms): loads session summary + tail turns + RenderBlocks.
    pub fn query_session_switch(
        &mut self,
        session_id: &str,
        tail_limit: usize,
    ) -> Result<Option<(SessionSummary, Vec<TurnProjection>)>, SqliteError> {
        let s_stmt = self.stmts.query_session;
        self.db.reset(s_stmt);
        self.db.bind_text(s_stmt, 1, session_id)?;
        if self.db.step(s_stmt)? != SQLITE_ROW {
            return Ok(None);
        }
        let summary = self.read_session_row(s_stmt);

        if tail_limit == 0 {
            return Ok(Some((summary, Vec::new())));
        }

        let t_stmt = self.stmts.query_tail_turns;
        self.db.reset(t_stmt);
        self.db.bind_text(t_stmt, 1, session_id)?;
        self.db.bind_i64(t_stmt, 2, tail_limit as i64)?;

        let mut turns_desc = Vec::with_capacity(tail_limit);
        while self.db.step(t_stmt)? == SQLITE_ROW {
            let sid = self.db.col_str(t_stmt, 0);
            let turn_seq = self.db.col_i64(t_stmt, 1).max(0) as u32;
            let role = self.db.col_str(t_stmt, 2);
            let entry_id = self.db.col_str(t_stmt, 3);
            let preview_text = self.db.col_str(t_stmt, 4);
            let updated_at_ms = self.db.col_i64(t_stmt, 5);
            turns_desc.push(TurnProjection {
                session_id: sid,
                turn_seq,
                role,
                entry_id,
                preview_text,
                blocks: Vec::new(),
                updated_at_ms,
            });
        }

        if turns_desc.is_empty() {
            return Ok(Some((summary, Vec::new())));
        }

        turns_desc.reverse();
        let min_seq = turns_desc.first().map(|t| i64::from(t.turn_seq)).unwrap_or(0);
        let max_seq = turns_desc.last().map(|t| i64::from(t.turn_seq)).unwrap_or(0);

        let b_stmt = self.stmts.query_tail_blocks;
        self.db.reset(b_stmt);
        self.db.bind_text(b_stmt, 1, session_id)?;
        self.db.bind_i64(b_stmt, 2, min_seq)?;
        self.db.bind_i64(b_stmt, 3, max_seq)?;

        let mut by_seq: HashMap<u32, Vec<RenderBlock>> = HashMap::new();
        while self.db.step(b_stmt)? == SQLITE_ROW {
            let turn_seq = self.db.col_i64(b_stmt, 0).max(0) as u32;
            let block = RenderBlock {
                block_id: self.db.col_str(b_stmt, 1),
                entry_id: self.db.col_str(b_stmt, 2),
                segment_id: self.db.col_str(b_stmt, 3),
                content_epoch: self.db.col_i64(b_stmt, 4).max(0) as u64,
                category: str_to_category(&self.db.col_str(b_stmt, 5)),
                title: self.db.col_str(b_stmt, 6),
                tool_name: self.db.col_opt_str(b_stmt, 7),
                status: str_to_status(&self.db.col_str(b_stmt, 8)),
                summary: self.db.col_str(b_stmt, 9),
                body_blob_id: self.db.col_opt_str(b_stmt, 10),
            };
            by_seq.entry(turn_seq).or_default().push(block);
        }

        for turn in &mut turns_desc {
            if let Some(blocks) = by_seq.remove(&turn.turn_seq) {
                turn.blocks = blocks;
            }
        }

        Ok(Some((summary, turns_desc)))
    }

    /// Execute deterministic pseudo-random Plane A session switches and measure latency percentiles.
    pub fn run_switch_benchmark(
        &mut self,
        session_ids: &[String],
        iterations: usize,
        tail_turns: usize,
        total_turns: usize,
        total_blocks: usize,
    ) -> Result<MtpBenchStats, SqliteError> {
        let mut samples_ms = Vec::with_capacity(iterations);
        let mut state: u64 = 0x9E37_79B9_7F4A_7C15;

        for _ in 0..iterations {
            state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = state;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^= z >> 31;

            let idx = (z as usize) % session_ids.len();
            let sid = &session_ids[idx];

            let start = Instant::now();
            let _ = self.query_session_switch(sid, tail_turns)?;
            let elapsed_ms = start.elapsed().as_secs_f64() * 1_000.0;
            samples_ms.push(elapsed_ms);
        }

        samples_ms.sort_by(|a, b| a.total_cmp(b));
        let p50_ms = percentile(&samples_ms, 0.50);
        let p95_ms = percentile(&samples_ms, 0.95);
        let max_ms = samples_ms.last().copied().unwrap_or(0.0);
        let mean_ms = if samples_ms.is_empty() {
            0.0
        } else {
            samples_ms.iter().sum::<f64>() / samples_ms.len() as f64
        };

        Ok(MtpBenchStats {
            sqlite_version: self.sqlite_version(),
            session_count: session_ids.len(),
            total_turns,
            total_blocks,
            iterations,
            tail_turns,
            p50_ms,
            p95_ms,
            max_ms,
            mean_ms,
        })
    }

    fn read_session_row(&self, stmt: NonNull<sqlite3_stmt>) -> SessionSummary {
        let meta_json = self.db.col_opt_str(stmt, 9);
        let start_meta = meta_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<SessionStartMeta>(raw).ok());

        SessionSummary {
            session_id: self.db.col_str(stmt, 0),
            root_id: self.db.col_str(stmt, 1),
            repo_root: self.db.col_str(stmt, 2),
            cwd: self.db.col_str(stmt, 3),
            title: self.db.col_str(stmt, 4),
            temperature: str_to_temp(&self.db.col_str(stmt, 5)),
            worker_mode: str_to_mode(&self.db.col_str(stmt, 6)),
            turn_count: self.db.col_i64(stmt, 7).max(0) as u32,
            last_activity_ms: self.db.col_i64(stmt, 8),
            start_meta,
        }
    }
}

impl Drop for MtpStore {
    fn drop(&mut self) {
        self.db.finalize(self.stmts.upsert_session);
        self.db.finalize(self.stmts.upsert_turn);
        self.db.finalize(self.stmts.upsert_block);
        self.db.finalize(self.stmts.delete_trailing_blocks);
        self.db.finalize(self.stmts.query_session);
        self.db.finalize(self.stmts.query_tail_turns);
        self.db.finalize(self.stmts.query_tail_blocks);
        self.db.finalize(self.stmts.list_sessions);
        self.db.finalize(self.stmts.update_temperature);
    }
}
