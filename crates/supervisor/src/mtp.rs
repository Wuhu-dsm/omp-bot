use std::collections::HashMap;
use std::path::Path;
use std::ptr::NonNull;
use std::time::Instant;

use omp_protocol::{CommittedEntry, RenderBlock, SessionSummary, SessionTemperature};
use serde::Serialize;
use serde_json::Value;

use crate::mtp_schema::{
    BlobStore, category_to_str, ensure_entry_schema, ensure_parent_dir, in_tx, mode_to_str,
    percentile, read_session_summary_row, status_to_str, str_to_category, str_to_status,
    temp_to_str,
};
use crate::winsqlite::{RawDb, SQLITE_ROW, SqliteError, sqlite3_stmt};

#[derive(Debug, Clone, Serialize)]
pub struct MtpBenchStats {
    pub sqlite_version: String, pub session_count: usize, pub total_turns: usize, pub total_blocks: usize,
    pub iterations: usize, pub tail_turns: usize, pub p50_ms: f64, pub p95_ms: f64, pub max_ms: f64, pub mean_ms: f64,
}

#[derive(Debug, Clone)]
pub struct MtpSessionMeta {
    pub summary: SessionSummary, pub session_file: Option<String>, pub synced_bytes: u64, pub synced_mtime_ms: i64,
}

#[derive(Debug, Clone)]
pub struct MtpCommittedTail {
    pub meta: MtpSessionMeta, pub entries: Vec<CommittedEntry>, pub block_bodies: HashMap<String, String>,
}

struct WriterStmts {
    upsert_session: NonNull<sqlite3_stmt>, update_sync_cursor: NonNull<sqlite3_stmt>, update_temperature: NonNull<sqlite3_stmt>,
    upsert_entry: NonNull<sqlite3_stmt>, has_entry: NonNull<sqlite3_stmt>, upsert_block: NonNull<sqlite3_stmt>,
    delete_trailing_blocks: NonNull<sqlite3_stmt>, upsert_body: NonNull<sqlite3_stmt>, sync_session_stats: NonNull<sqlite3_stmt>,
    next_seq: NonNull<sqlite3_stmt>, get_setting: NonNull<sqlite3_stmt>, set_setting: NonNull<sqlite3_stmt>,
    get_session_meta: NonNull<sqlite3_stmt>,
}

unsafe impl Send for WriterStmts {}

/// Actor-exclusive read/write SQLite MTP store using entry-granularity tables.
pub struct MtpWriter { db: RawDb, stmts: WriterStmts }

impl MtpWriter {
    pub fn open(path: &Path) -> Result<Self, SqliteError> {
        ensure_parent_dir(path);
        let db = RawDb::open(&path.to_string_lossy())?;
        ensure_entry_schema(&db)?;
        let stmts = WriterStmts {
            upsert_session: db.prepare(
                "INSERT INTO sessions (session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, session_file, start_meta_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(session_id) DO UPDATE SET
                   root_id = excluded.root_id, repo_root = excluded.repo_root, cwd = excluded.cwd, title = excluded.title,
                   temperature = excluded.temperature, worker_mode = excluded.worker_mode,
                   turn_count = MAX(sessions.turn_count, excluded.turn_count), last_activity_ms = MAX(sessions.last_activity_ms, excluded.last_activity_ms),
                   session_file = COALESCE(excluded.session_file, sessions.session_file),
                   start_meta_json = COALESCE(excluded.start_meta_json, sessions.start_meta_json)",
            )?,
            update_sync_cursor: db.prepare("UPDATE sessions SET session_file = COALESCE(?2, session_file), synced_bytes = ?3, synced_mtime_ms = ?4 WHERE session_id = ?1")?,
            update_temperature: db.prepare("UPDATE sessions SET temperature = ?2 WHERE session_id = ?1")?,
            upsert_entry: db.prepare(
                "INSERT INTO session_entries (session_id, entry_id, seq, parent_id, role, preview_text, created_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(session_id, entry_id) DO UPDATE SET
                   parent_id = COALESCE(excluded.parent_id, session_entries.parent_id),
                   role = excluded.role, preview_text = excluded.preview_text, created_at_ms = excluded.created_at_ms",
            )?,
            has_entry: db.prepare("SELECT 1 FROM session_entries WHERE session_id = ?1 AND entry_id = ?2 LIMIT 1")?,
            upsert_block: db.prepare(
                "INSERT INTO render_blocks (session_id, entry_id, block_idx, block_id, segment_id, content_epoch, category, title, tool_name, status, summary, body_blob_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(session_id, entry_id, block_idx) DO UPDATE SET
                   block_id = excluded.block_id, segment_id = excluded.segment_id, content_epoch = excluded.content_epoch,
                   category = excluded.category,
                   title = CASE WHEN excluded.title = '图片' AND excluded.segment_id GLOB 'image-[0-9]*'
                                     AND render_blocks.block_id = excluded.block_id
                                     AND render_blocks.segment_id = excluded.segment_id
                                THEN render_blocks.title ELSE excluded.title END,
                   tool_name = excluded.tool_name,
                   status = excluded.status, summary = excluded.summary, body_blob_id = excluded.body_blob_id",
            )?,
            delete_trailing_blocks: db.prepare("DELETE FROM render_blocks WHERE session_id = ?1 AND entry_id = ?2 AND block_idx >= ?3")?,
            upsert_body: db.prepare("INSERT INTO block_bodies (session_id, block_id, body_text) VALUES (?1, ?2, ?3) ON CONFLICT(session_id, block_id) DO UPDATE SET body_text = excluded.body_text")?,
            sync_session_stats: db.prepare("UPDATE sessions SET turn_count = (SELECT COUNT(*) FROM session_entries WHERE session_id = ?1), last_activity_ms = MAX(last_activity_ms, ?2) WHERE session_id = ?1")?,
            next_seq: db.prepare("SELECT COALESCE(MAX(seq) + 1, 0) FROM session_entries WHERE session_id = ?1")?,
            get_setting: db.prepare("SELECT value FROM kv_state WHERE key = ?1")?,
            set_setting: db.prepare("INSERT INTO kv_state (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")?,
            get_session_meta: db.prepare("SELECT session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json, session_file, synced_bytes, synced_mtime_ms FROM sessions WHERE session_id = ?1")?,
        };
        Ok(Self { db, stmts })
    }

    pub fn sqlite_version(&self) -> String { self.db.version() }

    pub fn get_session_meta(&mut self, session_id: &str) -> Result<Option<MtpSessionMeta>, SqliteError> {
        let s = self.stmts.get_session_meta;
        let _g = self.db.reset_guard(s);
        self.db.bind_text(s, 1, session_id)?;
        Ok((self.db.step(s)? == SQLITE_ROW).then(|| MtpSessionMeta {
            summary: read_session_summary_row(&self.db, s),
            session_file: self.db.col_opt_str(s, 10),
            synced_bytes: self.db.col_i64(s, 11).max(0) as u64,
            synced_mtime_ms: self.db.col_i64(s, 12),
        }))
    }

    pub fn upsert_session_meta(&mut self, summary: &SessionSummary, session_file: Option<&str>) -> Result<(), SqliteError> {
        self.write_session_meta(summary, session_file)
    }

    fn write_session_meta(&self, summary: &SessionSummary, session_file: Option<&str>) -> Result<(), SqliteError> {
        let meta_json = summary.start_meta.as_ref().and_then(|m| serde_json::to_string(m).ok());
        let s = self.stmts.upsert_session;
        let _g = self.db.reset_guard(s);
        self.db.bind_text(s, 1, &summary.session_id)?; self.db.bind_text(s, 2, &summary.root_id)?;
        self.db.bind_text(s, 3, &summary.repo_root)?; self.db.bind_text(s, 4, &summary.cwd)?;
        self.db.bind_text(s, 5, &summary.title)?; self.db.bind_text(s, 6, temp_to_str(summary.temperature))?;
        self.db.bind_text(s, 7, mode_to_str(summary.worker_mode))?; self.db.bind_i64(s, 8, i64::from(summary.turn_count))?;
        self.db.bind_i64(s, 9, summary.last_activity_ms)?; self.db.bind_opt_text(s, 10, session_file)?;
        self.db.bind_opt_text(s, 11, meta_json.as_deref())?;
        self.db.step(s)?;
        Ok(())
    }

    pub fn update_session_sync_cursor(&mut self, session_id: &str, session_file: Option<&str>, synced_bytes: u64, synced_mtime_ms: i64) -> Result<(), SqliteError> {
        let s = self.stmts.update_sync_cursor;
        let _g = self.db.reset_guard(s);
        self.db.bind_text(s, 1, session_id)?; self.db.bind_opt_text(s, 2, session_file)?;
        self.db.bind_i64(s, 3, synced_bytes as i64)?; self.db.bind_i64(s, 4, synced_mtime_ms)?;
        self.db.step(s)?;
        Ok(())
    }

    pub fn update_temperature(&mut self, session_id: &str, temp: SessionTemperature) -> Result<(), SqliteError> {
        let s = self.stmts.update_temperature;
        let _g = self.db.reset_guard(s);
        self.db.bind_text(s, 1, session_id)?; self.db.bind_text(s, 2, temp_to_str(temp))?;
        self.db.step(s)?;
        Ok(())
    }

    pub fn get_setting(&mut self, key: &str) -> Result<Option<String>, SqliteError> {
        let s = self.stmts.get_setting;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, key)?;
        Ok((self.db.step(s)? == SQLITE_ROW).then(|| self.db.col_str(s, 0)))
    }

    pub fn set_setting(&mut self, key: &str, value: &str) -> Result<(), SqliteError> {
        let s = self.stmts.set_setting;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, key)?; self.db.bind_text(s, 2, value)?;
        self.db.step(s)?;
        Ok(())
    }

    pub fn has_entry(&mut self, session_id: &str, entry_id: &str) -> Result<bool, SqliteError> {
        let s = self.stmts.has_entry;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, session_id)?; self.db.bind_text(s, 2, entry_id)?;
        Ok(self.db.step(s)? == SQLITE_ROW)
    }

    pub fn next_entry_seq(&mut self, session_id: &str) -> Result<u64, SqliteError> {
        let s = self.stmts.next_seq;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, session_id)?;
        Ok(if self.db.step(s)? == SQLITE_ROW { self.db.col_i64(s, 0).max(0) as u64 } else { 0 })
    }

    pub fn upsert_committed_entry(&mut self, entry: &CommittedEntry, block_bodies: &HashMap<String, String>, blobs: Option<&BlobStore>) -> Result<(), SqliteError> {
        in_tx(&self.db, || {
            self.write_committed_entry(entry, block_bodies, blobs)?;
            let s = self.stmts.sync_session_stats;
            let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, &entry.session_id)?; self.db.bind_i64(s, 2, entry.created_at_ms)?;
            self.db.step(s)?;
            Ok(())
        })
    }

    pub fn ingest_committed_session(&mut self, summary: &SessionSummary, session_file: Option<&str>, entries: &[CommittedEntry], block_bodies: &HashMap<String, String>) -> Result<(), SqliteError> {
        in_tx(&self.db, || {
            self.write_session_meta(summary, session_file)?;
            for entry in entries { self.write_committed_entry(entry, block_bodies, None)?; }
            let s = self.stmts.sync_session_stats;
            let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, &summary.session_id)?; self.db.bind_i64(s, 2, summary.last_activity_ms)?;
            self.db.step(s)?;
            Ok(())
        })
    }

    pub fn reconcile_history_entries(&mut self, session_id: &str, hist: &Value, now_ms: i64) -> Result<u64, String> {
        let mut next_seq = self.next_entry_seq(session_id).map_err(|e| e.to_string())?;
        let Some(entries) = hist.get("entries").and_then(Value::as_array) else { return Ok(next_seq); };
        for item in entries {
            if item.get("type").and_then(Value::as_str) != Some("message") { continue; }
            let Some(entry_id) = item.get("entryId").and_then(Value::as_str) else { continue; };
            if self.has_entry(session_id, entry_id).map_err(|e| e.to_string())? { continue; }
            let blocks: Vec<RenderBlock> = item.get("blocks").and_then(|b| serde_json::from_value(b.clone()).ok()).unwrap_or_default();
            let entry = CommittedEntry {
                session_id: session_id.to_string(), seq: next_seq, entry_id: entry_id.to_string(),
                parent_id: item.get("parentId").and_then(Value::as_str).map(ToString::to_string),
                role: item.get("role").and_then(Value::as_str).unwrap_or("assistant").to_string(),
                preview_text: item.get("textPreview").and_then(Value::as_str).unwrap_or("").to_string(),
                blocks, created_at_ms: now_ms,
            };
            self.upsert_committed_entry(&entry, &HashMap::new(), None).map_err(|e| e.to_string())?;
            next_seq = next_seq.saturating_add(1);
        }
        Ok(next_seq)
    }

    fn write_committed_entry(&self, entry: &CommittedEntry, block_bodies: &HashMap<String, String>, blobs: Option<&BlobStore>) -> Result<(), SqliteError> {
        let es = self.stmts.upsert_entry;
        let _eg = self.db.reset_guard(es);
        self.db.bind_text(es, 1, &entry.session_id)?; self.db.bind_text(es, 2, &entry.entry_id)?;
        self.db.bind_i64(es, 3, entry.seq as i64)?; self.db.bind_opt_text(es, 4, entry.parent_id.as_deref())?;
        self.db.bind_text(es, 5, &entry.role)?; self.db.bind_text(es, 6, &entry.preview_text)?;
        self.db.bind_i64(es, 7, entry.created_at_ms)?; self.db.step(es)?;

        let bs = self.stmts.upsert_block;
        let bbs = self.stmts.upsert_body;
        for (idx, block) in entry.blocks.iter().enumerate() {
            let _bg = self.db.reset_guard(bs);
            self.db.bind_text(bs, 1, &entry.session_id)?; self.db.bind_text(bs, 2, &entry.entry_id)?;
            self.db.bind_i64(bs, 3, idx as i64)?; self.db.bind_text(bs, 4, &block.block_id)?;
            self.db.bind_text(bs, 5, &block.segment_id)?; self.db.bind_i64(bs, 6, block.content_epoch as i64)?;
            self.db.bind_text(bs, 7, category_to_str(block.category))?; self.db.bind_text(bs, 8, &block.title)?;
            self.db.bind_opt_text(bs, 9, block.tool_name.as_deref())?; self.db.bind_text(bs, 10, status_to_str(block.status))?;
            self.db.bind_text(bs, 11, &block.summary)?; self.db.bind_opt_text(bs, 12, block.body_blob_id.as_deref())?;
            self.db.step(bs)?;

            let body = block_bodies.get(&block.block_id).map(std::borrow::Cow::Borrowed).or_else(|| {
                let bytes = blobs?.get(block.body_blob_id.as_deref()?)?;
                Some(std::borrow::Cow::Owned(String::from_utf8_lossy(&bytes).into_owned()))
            });
            if let Some(text) = body {
                let _bbg = self.db.reset_guard(bbs);
                self.db.bind_text(bbs, 1, &entry.session_id)?; self.db.bind_text(bbs, 2, &block.block_id)?;
                self.db.bind_text(bbs, 3, &text)?; self.db.step(bbs)?;
            }
        }
        let ds = self.stmts.delete_trailing_blocks;
        let _dg = self.db.reset_guard(ds);
        self.db.bind_text(ds, 1, &entry.session_id)?; self.db.bind_text(ds, 2, &entry.entry_id)?;
        self.db.bind_i64(ds, 3, entry.blocks.len() as i64)?; self.db.step(ds)?;
        Ok(())
    }
}

impl Drop for MtpWriter {
    fn drop(&mut self) {
        for s in [
            self.stmts.upsert_session, self.stmts.update_sync_cursor, self.stmts.update_temperature,
            self.stmts.upsert_entry, self.stmts.has_entry, self.stmts.upsert_block,
            self.stmts.delete_trailing_blocks, self.stmts.upsert_body, self.stmts.sync_session_stats,
            self.stmts.next_seq, self.stmts.get_setting, self.stmts.set_setting, self.stmts.get_session_meta,
        ] { self.db.finalize(s); }
    }
}

struct ReaderStmts {
    list_sessions: NonNull<sqlite3_stmt>, query_session: NonNull<sqlite3_stmt>, query_tail_entries: NonNull<sqlite3_stmt>,
    query_tail_blocks: NonNull<sqlite3_stmt>, get_setting: NonNull<sqlite3_stmt>,
}

unsafe impl Send for ReaderStmts {}

/// ReadView-exclusive read-only SQLite MTP reader (`SQLITE_OPEN_READONLY` + `query_only=ON`).
pub struct MtpReader { db: RawDb, stmts: ReaderStmts }

impl MtpReader {
    pub fn open(path: &Path) -> Result<Self, SqliteError> {
        let db = RawDb::open_readonly(&path.to_string_lossy())?;
        let stmts = ReaderStmts {
            list_sessions: db.prepare("SELECT session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json, session_file, synced_bytes, synced_mtime_ms FROM sessions ORDER BY last_activity_ms DESC LIMIT ?1")?,
            query_session: db.prepare("SELECT session_id, root_id, repo_root, cwd, title, temperature, worker_mode, turn_count, last_activity_ms, start_meta_json, session_file, synced_bytes, synced_mtime_ms FROM sessions WHERE session_id = ?1")?,
            query_tail_entries: db.prepare("SELECT session_id, seq, entry_id, parent_id, role, preview_text, created_at_ms FROM session_entries WHERE session_id = ?1 ORDER BY seq DESC LIMIT ?2")?,
            query_tail_blocks: db.prepare("SELECT rb.entry_id, rb.block_id, rb.segment_id, rb.content_epoch, rb.category, rb.title, rb.tool_name, rb.status, rb.summary, rb.body_blob_id, bb.body_text FROM (SELECT entry_id FROM session_entries WHERE session_id = ?1 ORDER BY seq DESC LIMIT ?2) te CROSS JOIN render_blocks rb ON rb.session_id = ?1 AND rb.entry_id = te.entry_id LEFT JOIN block_bodies bb ON bb.session_id = ?1 AND bb.block_id = rb.block_id ORDER BY rb.entry_id ASC, rb.block_idx ASC")?,
            get_setting: db.prepare("SELECT value FROM kv_state WHERE key = ?1")?,
        };
        Ok(Self { db, stmts })
    }

    pub fn sqlite_version(&self) -> String { self.db.version() }

    pub fn get_setting(&mut self, key: &str) -> Result<Option<String>, SqliteError> {
        let s = self.stmts.get_setting;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, key)?;
        Ok((self.db.step(s)? == SQLITE_ROW).then(|| self.db.col_str(s, 0)))
    }

    pub fn list_sessions(&mut self, limit: usize) -> Result<Vec<SessionSummary>, SqliteError> {
        let s = self.stmts.list_sessions;
        let _g = self.db.reset_guard(s); self.db.bind_i64(s, 1, limit as i64)?;
        let mut out = Vec::new();
        while self.db.step(s)? == SQLITE_ROW { out.push(read_session_summary_row(&self.db, s)); }
        Ok(out)
    }

    pub fn get_session_meta(&mut self, session_id: &str) -> Result<Option<MtpSessionMeta>, SqliteError> {
        let s = self.stmts.query_session;
        let _g = self.db.reset_guard(s); self.db.bind_text(s, 1, session_id)?;
        Ok((self.db.step(s)? == SQLITE_ROW).then(|| MtpSessionMeta {
            summary: read_session_summary_row(&self.db, s),
            session_file: self.db.col_opt_str(s, 10),
            synced_bytes: self.db.col_i64(s, 11).max(0) as u64,
            synced_mtime_ms: self.db.col_i64(s, 12),
        }))
    }

    pub fn get_committed_tail(&mut self, session_id: &str, tail_entries: usize) -> Result<Option<MtpCommittedTail>, SqliteError> {
        let Some(meta) = self.get_session_meta(session_id)? else { return Ok(None); };
        if tail_entries == 0 {
            return Ok(Some(MtpCommittedTail { meta, entries: Vec::new(), block_bodies: HashMap::new() }));
        }
        let mut entries = Vec::with_capacity(tail_entries.min(4096));
        {
            let es = self.stmts.query_tail_entries;
            let _eg = self.db.reset_guard(es); self.db.bind_text(es, 1, session_id)?; self.db.bind_i64(es, 2, tail_entries as i64)?;
            while self.db.step(es)? == SQLITE_ROW {
                entries.push(CommittedEntry {
                    session_id: self.db.col_str(es, 0), seq: self.db.col_i64(es, 1).max(0) as u64,
                    entry_id: self.db.col_str(es, 2), parent_id: self.db.col_opt_str(es, 3),
                    role: self.db.col_str(es, 4), preview_text: self.db.col_str(es, 5),
                    blocks: Vec::new(), created_at_ms: self.db.col_i64(es, 6),
                });
            }
        }
        if entries.is_empty() {
            return Ok(Some(MtpCommittedTail { meta, entries, block_bodies: HashMap::new() }));
        }
        entries.reverse();
        let mut by_entry: HashMap<String, Vec<RenderBlock>> = HashMap::new();
        let mut block_bodies = HashMap::new();
        {
            let bs = self.stmts.query_tail_blocks;
            let _bg = self.db.reset_guard(bs); self.db.bind_text(bs, 1, session_id)?; self.db.bind_i64(bs, 2, tail_entries as i64)?;
            while self.db.step(bs)? == SQLITE_ROW {
                let eid = self.db.col_str(bs, 0);
                let block = read_block_row(&self.db, bs, 1, 2, eid.clone());
                if let Some(body) = self.db.col_opt_str(bs, 10) { block_bodies.insert(block.block_id.clone(), body); }
                by_entry.entry(eid).or_default().push(block);
            }
        }
        for entry in &mut entries {
            if let Some(blocks) = by_entry.remove(&entry.entry_id) { entry.blocks = blocks; }
        }
        Ok(Some(MtpCommittedTail { meta, entries, block_bodies }))
    }

    pub fn run_switch_benchmark(&mut self, session_ids: &[String], iterations: usize, tail_turns: usize, total_turns: usize, total_blocks: usize) -> Result<MtpBenchStats, SqliteError> {
        run_bench_loop(self.sqlite_version(), session_ids, iterations, tail_turns, total_turns, total_blocks, |sid| {
            let _ = self.get_committed_tail(sid, tail_turns)?;
            Ok(())
        })
    }
}

impl Drop for MtpReader {
    fn drop(&mut self) {
        for s in [self.stmts.list_sessions, self.stmts.query_session, self.stmts.query_tail_entries, self.stmts.query_tail_blocks, self.stmts.get_setting] {
            self.db.finalize(s);
        }
    }
}

fn read_block_row(db: &RawDb, stmt: NonNull<sqlite3_stmt>, block_id_col: i32, seg_col: i32, entry_id: String) -> RenderBlock {
    RenderBlock {
        block_id: db.col_str(stmt, block_id_col), entry_id, segment_id: db.col_str(stmt, seg_col),
        content_epoch: db.col_i64(stmt, seg_col + 1).max(0) as u64, category: str_to_category(&db.col_str(stmt, seg_col + 2)),
        title: db.col_str(stmt, seg_col + 3), tool_name: db.col_opt_str(stmt, seg_col + 4),
        status: str_to_status(&db.col_str(stmt, seg_col + 5)), summary: db.col_str(stmt, seg_col + 6),
        body_blob_id: db.col_opt_str(stmt, seg_col + 7),
    }
}

fn run_bench_loop<F: FnMut(&str) -> Result<(), SqliteError>>(
    sqlite_version: String, session_ids: &[String], iterations: usize, tail_turns: usize, total_turns: usize, total_blocks: usize, mut step: F,
) -> Result<MtpBenchStats, SqliteError> {
    let mut samples_ms = Vec::with_capacity(iterations);
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    for _ in 0..iterations {
        state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        let start = Instant::now();
        step(&session_ids[(z as usize) % session_ids.len()])?;
        samples_ms.push(start.elapsed().as_secs_f64() * 1_000.0);
    }
    samples_ms.sort_by(|a, b| a.total_cmp(b));
    let mean_ms = if samples_ms.is_empty() { 0.0 } else { samples_ms.iter().sum::<f64>() / samples_ms.len() as f64 };
    Ok(MtpBenchStats {
        sqlite_version, session_count: session_ids.len(), total_turns, total_blocks, iterations, tail_turns,
        p50_ms: percentile(&samples_ms, 0.50), p95_ms: percentile(&samples_ms, 0.95),
        max_ms: samples_ms.last().copied().unwrap_or(0.0), mean_ms,
    })
}

#[cfg(test)]
pub(crate) struct MtpStore { db: RawDb }

#[cfg(test)]
impl MtpStore {
    pub(crate) fn open(path: &Path) -> Result<Self, SqliteError> {
        ensure_parent_dir(path);
        let db = RawDb::open(&path.to_string_lossy())?;
        db.exec(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;\
             CREATE TABLE IF NOT EXISTS sessions (session_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, repo_root TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, temperature TEXT NOT NULL, worker_mode TEXT NOT NULL, turn_count INTEGER NOT NULL, last_activity_ms INTEGER NOT NULL, start_meta_json TEXT);\
             CREATE TABLE IF NOT EXISTS turns (session_id TEXT NOT NULL, turn_seq INTEGER NOT NULL, role TEXT NOT NULL, entry_id TEXT NOT NULL, preview_text TEXT NOT NULL, updated_at_ms INTEGER NOT NULL, PRIMARY KEY (session_id, turn_seq));\
             CREATE TABLE IF NOT EXISTS render_blocks (session_id TEXT NOT NULL, turn_seq INTEGER NOT NULL, block_idx INTEGER NOT NULL, block_id TEXT NOT NULL, entry_id TEXT NOT NULL, segment_id TEXT NOT NULL, content_epoch INTEGER NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, tool_name TEXT, status TEXT NOT NULL, summary TEXT NOT NULL, body_blob_id TEXT, PRIMARY KEY (session_id, turn_seq, block_idx));\
             CREATE TABLE IF NOT EXISTS kv_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        Ok(Self { db })
    }

    pub(crate) fn ingest_session(&mut self, summary: &SessionSummary, turns: &[omp_protocol::TurnProjection]) -> Result<(), SqliteError> {
        let s = self.db.prepare("INSERT OR REPLACE INTO sessions VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,NULL)")?;
        self.db.bind_text(s, 1, &summary.session_id)?; self.db.bind_text(s, 2, &summary.root_id)?;
        self.db.bind_text(s, 3, &summary.repo_root)?; self.db.bind_text(s, 4, &summary.cwd)?;
        self.db.bind_text(s, 5, &summary.title)?; self.db.bind_text(s, 6, temp_to_str(summary.temperature))?;
        self.db.bind_text(s, 7, mode_to_str(summary.worker_mode))?; self.db.bind_i64(s, 8, i64::from(summary.turn_count))?;
        self.db.bind_i64(s, 9, summary.last_activity_ms)?;
        let sr = self.db.step(s); self.db.finalize(s); sr?;
        for turn in turns {
            let t = self.db.prepare("INSERT OR REPLACE INTO turns VALUES (?1,?2,?3,?4,?5,?6)")?;
            self.db.bind_text(t, 1, &turn.session_id)?; self.db.bind_i64(t, 2, i64::from(turn.turn_seq))?;
            self.db.bind_text(t, 3, &turn.role)?; self.db.bind_text(t, 4, &turn.entry_id)?;
            self.db.bind_text(t, 5, &turn.preview_text)?; self.db.bind_i64(t, 6, turn.updated_at_ms)?;
            let tr = self.db.step(t); self.db.finalize(t); tr?;
            for (idx, b) in turn.blocks.iter().enumerate() {
                let bs = self.db.prepare("INSERT OR REPLACE INTO render_blocks VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)")?;
                self.db.bind_text(bs, 1, &turn.session_id)?; self.db.bind_i64(bs, 2, i64::from(turn.turn_seq))?;
                self.db.bind_i64(bs, 3, idx as i64)?; self.db.bind_text(bs, 4, &b.block_id)?;
                self.db.bind_text(bs, 5, &b.entry_id)?; self.db.bind_text(bs, 6, &b.segment_id)?;
                self.db.bind_i64(bs, 7, b.content_epoch as i64)?; self.db.bind_text(bs, 8, category_to_str(b.category))?;
                self.db.bind_text(bs, 9, &b.title)?; self.db.bind_opt_text(bs, 10, b.tool_name.as_deref())?;
                self.db.bind_text(bs, 11, status_to_str(b.status))?; self.db.bind_text(bs, 12, &b.summary)?;
                self.db.bind_opt_text(bs, 13, b.body_blob_id.as_deref())?;
                let br = self.db.step(bs); self.db.finalize(bs); br?;
            }
        }
        Ok(())
    }

    pub(crate) fn set_session_file(&mut self, session_id: &str, path: &str) -> Result<(), SqliteError> {
        let s = self.db.prepare("INSERT OR REPLACE INTO kv_state VALUES (?1,?2)")?;
        self.db.bind_text(s, 1, &format!("session_file:{session_id}"))?; self.db.bind_text(s, 2, path)?;
        let res = self.db.step(s); self.db.finalize(s); res?;
        Ok(())
    }
}
