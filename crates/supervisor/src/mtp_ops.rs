use std::collections::HashMap;
use std::ptr::NonNull;

use omp_protocol::{BlockStatus, RenderBlock, RenderBlockCategory, SessionSummary, TurnProjection};
use serde_json::Value;

use crate::mtp::MtpStore;
use crate::mtp_codec::{mode_to_str, str_to_category, str_to_status, temp_to_str};
use crate::winsqlite::{RawDb, SQLITE_ROW, SqliteError, sqlite3_stmt};

pub(crate) struct MtpOpsStmts {
    get_setting: NonNull<sqlite3_stmt>,
    set_setting: NonNull<sqlite3_stmt>,
    query_turn_by_entry: NonNull<sqlite3_stmt>,
    query_last_turn: NonNull<sqlite3_stmt>,
    query_turn_blocks: NonNull<sqlite3_stmt>,
    sync_session_stats: NonNull<sqlite3_stmt>,
}

unsafe impl Send for MtpOpsStmts {}

impl MtpOpsStmts {
    pub(crate) fn prepare(db: &RawDb) -> Result<Self, SqliteError> {
        Ok(Self {
            get_setting: db.prepare("SELECT value FROM kv_state WHERE key = ?1")?,
            set_setting: db.prepare(
                "INSERT INTO kv_state (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            )?,
            query_turn_by_entry: db.prepare(
                "SELECT session_id, turn_seq, role, entry_id, preview_text, updated_at_ms FROM turns WHERE session_id = ?1 AND entry_id = ?2 ORDER BY turn_seq DESC LIMIT 1",
            )?,
            query_last_turn: db.prepare(
                "SELECT session_id, turn_seq, role, entry_id, preview_text, updated_at_ms FROM turns WHERE session_id = ?1 ORDER BY turn_seq DESC LIMIT 1",
            )?,
            query_turn_blocks: db.prepare(
                "SELECT block_id, entry_id, segment_id, content_epoch, category, title, tool_name, status, summary, body_blob_id FROM render_blocks WHERE session_id = ?1 AND turn_seq = ?2 ORDER BY block_idx ASC",
            )?,
            sync_session_stats: db.prepare(
                "UPDATE sessions SET turn_count = (SELECT COUNT(*) FROM turns WHERE session_id = ?1), last_activity_ms = MAX(last_activity_ms, ?2) WHERE session_id = ?1",
            )?,
        })
    }

    pub(crate) fn finalize(&self, db: &RawDb) {
        for s in [self.get_setting, self.set_setting, self.query_turn_by_entry, self.query_last_turn, self.query_turn_blocks, self.sync_session_stats] {
            db.finalize(s);
        }
    }
}

impl MtpStore {
    pub fn get_setting(&mut self, key: &str) -> Result<Option<String>, SqliteError> {
        let stmt = self.ops_stmts.get_setting;
        self.db.reset(stmt);
        self.db.bind_text(stmt, 1, key)?;
        Ok((self.db.step(stmt)? == SQLITE_ROW).then(|| self.db.col_str(stmt, 0)))
    }

    pub fn set_setting(&mut self, key: &str, value: &str) -> Result<(), SqliteError> {
        let stmt = self.ops_stmts.set_setting;
        self.db.reset(stmt);
        self.db.bind_text(stmt, 1, key)?;
        self.db.bind_text(stmt, 2, value)?;
        self.db.step(stmt)?;
        Ok(())
    }

    pub fn set_session_file(&mut self, session_id: &str, path: &str) -> Result<(), SqliteError> {
        self.set_setting(&format!("session_file:{session_id}"), path)
    }

    pub fn get_session_file(&mut self, session_id: &str) -> Result<Option<String>, SqliteError> {
        self.get_setting(&format!("session_file:{session_id}"))
    }

    pub fn upsert_session_summary(&mut self, summary: &SessionSummary) -> Result<(), SqliteError> {
        let meta_json = summary.start_meta.as_ref().and_then(|m| serde_json::to_string(m).ok());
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
        Ok(())
    }

    pub fn upsert_turn(&mut self, turn: &TurnProjection) -> Result<(), SqliteError> {
        self.db.exec("BEGIN IMMEDIATE;")?;
        let res = (|| {
            self.write_single_turn(turn)?;
            let s = self.ops_stmts.sync_session_stats;
            self.db.reset(s);
            self.db.bind_text(s, 1, &turn.session_id)?;
            self.db.bind_i64(s, 2, turn.updated_at_ms)?;
            self.db.step(s)?;
            Ok(())
        })();
        match res {
            Ok(()) => self.db.exec("COMMIT;"),
            Err(err) => { let _ = self.db.exec("ROLLBACK;"); Err(err) }
        }
    }

    pub fn get_turn_by_entry_id(&mut self, session_id: &str, entry_id: &str) -> Result<Option<TurnProjection>, SqliteError> {
        let stmt = self.ops_stmts.query_turn_by_entry;
        self.db.reset(stmt);
        self.db.bind_text(stmt, 1, session_id)?;
        self.db.bind_text(stmt, 2, entry_id)?;
        if self.db.step(stmt)? != SQLITE_ROW { return Ok(None); }
        let mut turn = self.read_turn_row(stmt);
        turn.blocks = self.load_turn_blocks(session_id, turn.turn_seq)?;
        Ok(Some(turn))
    }

    pub fn get_last_turn(&mut self, session_id: &str) -> Result<Option<TurnProjection>, SqliteError> {
        let stmt = self.ops_stmts.query_last_turn;
        self.db.reset(stmt);
        self.db.bind_text(stmt, 1, session_id)?;
        if self.db.step(stmt)? != SQLITE_ROW { return Ok(None); }
        let mut turn = self.read_turn_row(stmt);
        turn.blocks = self.load_turn_blocks(session_id, turn.turn_seq)?;
        Ok(Some(turn))
    }

    fn read_turn_row(&self, stmt: NonNull<sqlite3_stmt>) -> TurnProjection {
        TurnProjection {
            session_id: self.db.col_str(stmt, 0),
            turn_seq: self.db.col_i64(stmt, 1).max(0) as u32,
            role: self.db.col_str(stmt, 2),
            entry_id: self.db.col_str(stmt, 3),
            preview_text: self.db.col_str(stmt, 4),
            blocks: Vec::new(),
            updated_at_ms: self.db.col_i64(stmt, 5),
        }
    }

    fn load_turn_blocks(&self, session_id: &str, turn_seq: u32) -> Result<Vec<RenderBlock>, SqliteError> {
        let b_stmt = self.ops_stmts.query_turn_blocks;
        self.db.reset(b_stmt);
        self.db.bind_text(b_stmt, 1, session_id)?;
        self.db.bind_i64(b_stmt, 2, i64::from(turn_seq))?;
        let mut blocks = Vec::new();
        while self.db.step(b_stmt)? == SQLITE_ROW {
            blocks.push(RenderBlock {
                block_id: self.db.col_str(b_stmt, 0), entry_id: self.db.col_str(b_stmt, 1),
                segment_id: self.db.col_str(b_stmt, 2), content_epoch: self.db.col_i64(b_stmt, 3).max(0) as u64,
                category: str_to_category(&self.db.col_str(b_stmt, 4)), title: self.db.col_str(b_stmt, 5),
                tool_name: self.db.col_opt_str(b_stmt, 6), status: str_to_status(&self.db.col_str(b_stmt, 7)),
                summary: self.db.col_str(b_stmt, 8), body_blob_id: self.db.col_opt_str(b_stmt, 9),
            });
        }
        Ok(blocks)
    }

    pub fn reconcile_history_entries(&mut self, session_id: &str, hist: &Value, now_ms: i64) -> Result<u32, String> {
        let mut next_seq = self.get_last_turn(session_id).map_err(|e| e.to_string())?.map_or(0, |t| t.turn_seq.saturating_add(1));
        let Some(entries) = hist.get("entries").and_then(Value::as_array) else { return Ok(next_seq); };
        for entry in entries {
            if entry.get("type").and_then(Value::as_str) != Some("message") { continue; }
            let Some(entry_id) = entry.get("entryId").and_then(Value::as_str) else { continue; };
            if self.get_turn_by_entry_id(session_id, entry_id).map_err(|e| e.to_string())?.is_some() { continue; }
            let blocks: Vec<RenderBlock> = entry.get("blocks").and_then(|b| serde_json::from_value(b.clone()).ok()).unwrap_or_default();
            let turn = TurnProjection {
                session_id: session_id.to_string(),
                turn_seq: next_seq,
                role: entry.get("role").and_then(Value::as_str).unwrap_or("assistant").to_string(),
                entry_id: entry_id.to_string(),
                preview_text: entry.get("textPreview").and_then(Value::as_str).unwrap_or("").to_string(),
                blocks,
                updated_at_ms: now_ms,
            };
            self.upsert_turn(&turn).map_err(|e| e.to_string())?;
            next_seq = next_seq.saturating_add(1);
        }
        Ok(next_seq)
    }
}

struct ActiveTurnPair {
    user_turn: TurnProjection,
    assistant_turn: Option<TurnProjection>,
}

pub(crate) struct SessionTurnState {
    pub(crate) next_turn_seq: u32,
    active_turns: HashMap<u32, ActiveTurnPair>,
}

impl SessionTurnState {
    pub(crate) fn new(next_turn_seq: u32) -> Self {
        Self { next_turn_seq, active_turns: HashMap::new() }
    }

    fn alloc_seq(&mut self) -> u32 {
        let s = self.next_turn_seq;
        self.next_turn_seq = self.next_turn_seq.saturating_add(1);
        s
    }

    pub(crate) fn on_turn_started(
        &mut self, mtp: &mut MtpStore, session_id: &str, worker_seq: u32, entry_id: &str, user_text: &str, now_ms: i64,
    ) -> u32 {
        let user_seq = self.alloc_seq();
        let user_block = RenderBlock {
            block_id: format!("{entry_id}:text-0"), entry_id: entry_id.to_string(), segment_id: "text-0".into(),
            content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "User".into(),
            tool_name: None, status: BlockStatus::Done, summary: user_text.to_string(), body_blob_id: None,
        };
        let user_turn = TurnProjection {
            session_id: session_id.to_string(), turn_seq: user_seq, role: "user".into(),
            entry_id: entry_id.to_string(), preview_text: user_text.to_string(),
            blocks: vec![user_block], updated_at_ms: now_ms,
        };
        let _ = mtp.upsert_turn(&user_turn);
        self.active_turns.insert(worker_seq, ActiveTurnPair { user_turn, assistant_turn: None });
        user_seq
    }

    pub(crate) fn on_user_entry(
        &mut self, mtp: &mut MtpStore, worker_seq: u32, entry_id: &str, user_text: &str, now_ms: i64,
    ) {
        let Some(pair) = self.active_turns.get_mut(&worker_seq) else { return; };
        pair.user_turn.entry_id = entry_id.to_string();
        if !user_text.is_empty() { pair.user_turn.preview_text = user_text.to_string(); }
        if let Some(b) = pair.user_turn.blocks.get_mut(0) {
            b.entry_id = entry_id.to_string();
            b.block_id = format!("{entry_id}:text-0");
            if !user_text.is_empty() { b.summary = user_text.to_string(); }
        }
        pair.user_turn.updated_at_ms = now_ms;
        let _ = mtp.upsert_turn(&pair.user_turn);
    }

    pub(crate) fn on_block_updated(
        &mut self, mtp: &mut MtpStore, session_id: &str, worker_seq: u32, block: &RenderBlock, now_ms: i64,
    ) -> u32 {
        let new_seq = if self.active_turns.get(&worker_seq).is_some_and(|p| p.assistant_turn.is_none()) {
            Some(self.alloc_seq())
        } else {
            None
        };
        let Some(pair) = self.active_turns.get_mut(&worker_seq) else { return worker_seq; };
        let asst = pair.assistant_turn.get_or_insert_with(|| TurnProjection {
            session_id: session_id.to_string(),
            turn_seq: new_seq.unwrap_or(worker_seq),
            role: "assistant".into(),
            entry_id: block.entry_id.clone(),
            preview_text: block.summary.clone(),
            blocks: Vec::new(),
            updated_at_ms: now_ms,
        });
        if asst.entry_id != block.entry_id && !block.entry_id.is_empty() {
            migrate_turn_entry_id(asst, &block.entry_id);
        }
        asst.upsert_block(block.clone());
        if block.category == RenderBlockCategory::MarkdownText && !block.summary.is_empty() {
            asst.preview_text = block.summary.clone();
        }
        asst.updated_at_ms = now_ms;
        let _ = mtp.upsert_turn(asst);
        asst.turn_seq
    }

    pub(crate) fn on_turn_completed(
        &mut self, mtp: &mut MtpStore, worker_seq: u32, entry_id: Option<String>, now_ms: i64,
    ) -> u32 {
        let Some(pair) = self.active_turns.remove(&worker_seq) else { return worker_seq; };
        if let Some(mut asst) = pair.assistant_turn {
            if let Some(eid) = entry_id.filter(|s| !s.is_empty()) {
                migrate_turn_entry_id(&mut asst, &eid);
            }
            asst.updated_at_ms = now_ms;
            let _ = mtp.upsert_turn(&asst);
            asst.turn_seq
        } else {
            pair.user_turn.turn_seq
        }
    }
}

fn migrate_turn_entry_id(turn: &mut TurnProjection, new_entry_id: &str) {
    let old = turn.entry_id.clone();
    turn.entry_id = new_entry_id.to_string();
    for b in &mut turn.blocks {
        if b.entry_id == old || b.entry_id.is_empty() {
            b.entry_id = new_entry_id.to_string();
            b.block_id = format!("{new_entry_id}:{}", b.segment_id);
        }
    }
}
