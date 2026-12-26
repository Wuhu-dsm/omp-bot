use std::path::Path;
use std::ptr::NonNull;

use omp_protocol::SessionStartMeta;

use crate::winsqlite::{RawDb, SQLITE_ROW, SqliteError, sqlite3_stmt};

pub use crate::mtp_codec::BlobStore;
pub(crate) use crate::mtp_codec::{
    category_to_str, mode_to_str, percentile, status_to_str, str_to_category, str_to_mode,
    str_to_status, str_to_temp, temp_to_str,
};

pub(crate) const SCHEMA_VERSION: &str = "2";

pub(crate) const ENTRY_SCHEMA_SQL: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16384;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    repo_root TEXT NOT NULL,
    cwd TEXT NOT NULL,
    title TEXT NOT NULL,
    temperature TEXT NOT NULL,
    worker_mode TEXT NOT NULL,
    turn_count INTEGER NOT NULL DEFAULT 0,
    last_activity_ms INTEGER NOT NULL,
    session_file TEXT,
    synced_bytes INTEGER NOT NULL DEFAULT 0,
    synced_mtime_ms INTEGER NOT NULL DEFAULT 0,
    start_meta_json TEXT
);

CREATE TABLE IF NOT EXISTS session_entries (
    session_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    parent_id TEXT,
    role TEXT NOT NULL,
    preview_text TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    PRIMARY KEY (session_id, entry_id)
);

CREATE TABLE IF NOT EXISTS render_blocks (
    session_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    block_idx INTEGER NOT NULL,
    block_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    content_epoch INTEGER NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    tool_name TEXT,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    body_blob_id TEXT,
    PRIMARY KEY (session_id, entry_id, block_idx)
);

CREATE TABLE IF NOT EXISTS block_bodies (
    session_id TEXT NOT NULL,
    block_id TEXT NOT NULL,
    body_text TEXT NOT NULL,
    PRIMARY KEY (session_id, block_id)
);

CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_activity ON sessions (last_activity_ms DESC);
CREATE INDEX IF NOT EXISTS idx_entries_session_seq ON session_entries (session_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_blocks_session_entry ON render_blocks (session_id, entry_id, block_idx ASC);
"#;

const NEW_RENDER_BLOCKS_DDL: &str = r#"
CREATE TABLE render_blocks (
    session_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    block_idx INTEGER NOT NULL,
    block_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    content_epoch INTEGER NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    tool_name TEXT,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    body_blob_id TEXT,
    PRIMARY KEY (session_id, entry_id, block_idx)
);
"#;

fn table_columns(db: &RawDb, table: &str) -> Result<Vec<String>, SqliteError> {
    let sql = format!("PRAGMA table_info({table});");
    let stmt = db.prepare(&sql)?;
    let mut cols = Vec::new();
    let res = (|| {
        while db.step(stmt)? == SQLITE_ROW {
            cols.push(db.col_str(stmt, 1));
        }
        Ok(cols)
    })();
    db.finalize(stmt);
    res
}

fn table_exists(db: &RawDb, table: &str) -> Result<bool, SqliteError> {
    let stmt = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 LIMIT 1")?;
    let res = (|| {
        db.bind_text(stmt, 1, table)?;
        Ok(db.step(stmt)? == SQLITE_ROW)
    })();
    db.finalize(stmt);
    res
}

fn kv_schema_version(db: &RawDb) -> Result<Option<String>, SqliteError> {
    if !table_exists(db, "kv_state")? {
        return Ok(None);
    }
    let stmt = db.prepare("SELECT value FROM kv_state WHERE key = 'schema_version' LIMIT 1")?;
    let res = (|| Ok((db.step(stmt)? == SQLITE_ROW).then(|| db.col_str(stmt, 0))))();
    db.finalize(stmt);
    res
}

fn set_kv_schema_version(db: &RawDb, version: &str) -> Result<(), SqliteError> {
    let stmt = db.prepare(
        "INSERT INTO kv_state (key, value) VALUES ('schema_version', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )?;
    let res = (|| {
        db.bind_text(stmt, 1, version)?;
        db.step(stmt)?;
        Ok(())
    })();
    db.finalize(stmt);
    res
}

pub(crate) fn ensure_entry_schema(db: &RawDb) -> Result<(), SqliteError> {
    db.exec(
        "PRAGMA journal_mode = WAL;\
         PRAGMA synchronous = NORMAL;\
         PRAGMA temp_store = MEMORY;\
         PRAGMA cache_size = -16384;\
         PRAGMA foreign_keys = ON;",
    )?;

    let session_cols = table_columns(db, "sessions")?;
    if !session_cols.is_empty() {
        if !session_cols.iter().any(|c| c == "session_file") {
            db.exec("ALTER TABLE sessions ADD COLUMN session_file TEXT;")?;
        }
        if !session_cols.iter().any(|c| c == "synced_bytes") {
            db.exec("ALTER TABLE sessions ADD COLUMN synced_bytes INTEGER NOT NULL DEFAULT 0;")?;
        }
        if !session_cols.iter().any(|c| c == "synced_mtime_ms") {
            db.exec("ALTER TABLE sessions ADD COLUMN synced_mtime_ms INTEGER NOT NULL DEFAULT 0;")?;
        }
    }

    let rb_cols = table_columns(db, "render_blocks")?;
    let legacy_render_blocks = rb_cols.iter().any(|c| c == "turn_seq");
    let has_turns = table_exists(db, "turns")?;
    let version = kv_schema_version(db)?;

    if legacy_render_blocks || (has_turns && version.as_deref() != Some(SCHEMA_VERSION)) {
        migrate_legacy_schema(db, legacy_render_blocks, has_turns)?;
    }

    db.exec(ENTRY_SCHEMA_SQL)?;
    set_kv_schema_version(db, SCHEMA_VERSION)?;
    Ok(())
}

fn migrate_legacy_schema(
    db: &RawDb,
    legacy_render_blocks: bool,
    has_turns: bool,
) -> Result<(), SqliteError> {
    db.exec("BEGIN IMMEDIATE;")?;
    let res = (|| {
        db.exec(
            "CREATE TABLE IF NOT EXISTS session_entries (
                session_id TEXT NOT NULL,
                entry_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                parent_id TEXT,
                role TEXT NOT NULL,
                preview_text TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                PRIMARY KEY (session_id, entry_id)
            );
            CREATE TABLE IF NOT EXISTS block_bodies (
                session_id TEXT NOT NULL,
                block_id TEXT NOT NULL,
                body_text TEXT NOT NULL,
                PRIMARY KEY (session_id, block_id)
            );
            CREATE TABLE IF NOT EXISTS kv_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
        )?;

        if table_exists(db, "sessions")? {
            db.exec(
                "UPDATE sessions
                 SET session_file = (
                     SELECT kv.value FROM kv_state kv
                     WHERE kv.key = ('session_file:' || sessions.session_id)
                     LIMIT 1
                 )
                 WHERE session_file IS NULL;",
            )?;
        }

        if has_turns {
            db.exec(
                "INSERT OR IGNORE INTO session_entries (
                    session_id, entry_id, seq, parent_id, role, preview_text, created_at_ms
                 )
                 SELECT session_id,
                        CASE WHEN entry_id = '' THEN ('legacy-' || turn_seq) ELSE entry_id END,
                        turn_seq,
                        NULL,
                        role,
                        preview_text,
                        updated_at_ms
                 FROM turns
                 ORDER BY session_id ASC, turn_seq ASC;",
            )?;
        }

        if legacy_render_blocks {
            db.exec("DROP INDEX IF EXISTS idx_blocks_session_seq;")?;
            db.exec("ALTER TABLE render_blocks RENAME TO render_blocks_legacy;")?;
            db.exec(NEW_RENDER_BLOCKS_DDL)?;
            db.exec(
                "INSERT OR IGNORE INTO render_blocks (
                    session_id, entry_id, block_idx, block_id, segment_id,
                    content_epoch, category, title, tool_name, status, summary, body_blob_id
                 )
                 SELECT session_id,
                        CASE WHEN entry_id = '' THEN ('legacy-' || turn_seq) ELSE entry_id END,
                        block_idx,
                        block_id,
                        segment_id,
                        content_epoch,
                        category,
                        title,
                        tool_name,
                        status,
                        summary,
                        body_blob_id
                 FROM render_blocks_legacy;",
            )?;
            db.exec("DROP TABLE render_blocks_legacy;")?;
        }

        if has_turns {
            db.exec("DROP TABLE IF EXISTS turns;")?;
        }
        Ok(())
    })();

    match res {
        Ok(()) => db.exec("COMMIT;"),
        Err(e) => {
            let _ = db.exec("ROLLBACK;");
            Err(e)
        }
    }
}

pub(crate) fn ensure_parent_dir(path: &Path) {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
}

pub(crate) fn in_tx<F: FnOnce() -> Result<(), SqliteError>>(db: &RawDb, f: F) -> Result<(), SqliteError> {
    db.exec("BEGIN IMMEDIATE;")?;
    match f() {
        Ok(()) => db.exec("COMMIT;"),
        Err(e) => {
            let _ = db.exec("ROLLBACK;");
            Err(e)
        }
    }
}

pub(crate) fn read_session_summary_row(db: &RawDb, stmt: NonNull<sqlite3_stmt>) -> omp_protocol::SessionSummary {
    let start_meta = db.col_opt_str(stmt, 9).as_deref().and_then(|r| serde_json::from_str::<SessionStartMeta>(r).ok());
    omp_protocol::SessionSummary {
        session_id: db.col_str(stmt, 0),
        root_id: db.col_str(stmt, 1),
        repo_root: db.col_str(stmt, 2),
        cwd: db.col_str(stmt, 3),
        title: db.col_str(stmt, 4),
        temperature: str_to_temp(&db.col_str(stmt, 5)),
        worker_mode: str_to_mode(&db.col_str(stmt, 6)),
        turn_count: db.col_i64(stmt, 7).max(0) as u32,
        last_activity_ms: db.col_i64(stmt, 8),
        start_meta,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use omp_protocol::{
        BlockStatus, CommittedEntry, MAX_BLOB_CHUNK_BYTES, RenderBlock, RenderBlockCategory,
        SessionSummary, SessionTemperature, TurnProjection, WorkerMode, chunk_blob,
    };
    use tempfile::tempdir;

    use crate::mtp::{MtpReader, MtpStore, MtpWriter};
    use crate::mtp_schema::{BlobStore, kv_schema_version, table_columns, table_exists};
    use crate::winsqlite::RawDb;

    #[test]
    fn migrates_legacy_turn_seq_schema_to_entry_granularity_and_blob_bodies() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("migrate.db");
        {
            let mut legacy = MtpStore::open(&db_path).unwrap();
            let summary = SessionSummary {
                session_id: "s-mig".into(), root_id: "r-1".into(), repo_root: "d:/repo".into(),
                cwd: "d:/repo".into(), title: "Migrate".into(), temperature: SessionTemperature::ColdMtp,
                worker_mode: WorkerMode::FullRepo, turn_count: 1, last_activity_ms: 1_700_000_000_100,
                start_meta: None,
            };
            let turn = TurnProjection {
                session_id: "s-mig".into(), turn_seq: 0, role: "assistant".into(), entry_id: "ent-0".into(),
                preview_text: "legacy preview".into(), updated_at_ms: 1_700_000_000_100,
                blocks: vec![RenderBlock {
                    block_id: "ent-0:text-0".into(), entry_id: "ent-0".into(), segment_id: "text-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: "legacy body".into(), body_blob_id: None,
                }],
            };
            legacy.ingest_session(&summary, &[turn]).unwrap();
            legacy.set_session_file("s-mig", "d:/sessions/s-mig.jsonl").unwrap();
        }

        let mut writer = MtpWriter::open(&db_path).unwrap();
        let check_db = RawDb::open(&db_path.to_string_lossy()).unwrap();
        assert_eq!(kv_schema_version(&check_db).unwrap().as_deref(), Some("2"));
        assert!(!table_exists(&check_db, "turns").unwrap());
        let rb_cols = table_columns(&check_db, "render_blocks").unwrap();
        assert!(!rb_cols.iter().any(|c| c == "turn_seq"));
        assert!(rb_cols.iter().any(|c| c == "entry_id"));

        // Persist an entry with > 512 KiB BlobStore payload and verify idempotent upsert.
        let large_text = "Z".repeat(MAX_BLOB_CHUNK_BYTES + 256);
        let chunks = chunk_blob("blob-big-1", "text/plain", large_text.as_bytes(), MAX_BLOB_CHUNK_BYTES).unwrap();
        let mut blobs = BlobStore::default();
        for c in chunks {
            let b64 = encode_b64(&c.data);
            blobs.ingest_chunk_json(&serde_json::json!({
                "blob_id": c.blob_id, "chunk_index": c.chunk_index, "total_chunks": c.total_chunks,
                "total_bytes": c.total_bytes, "mime_type": c.mime_type, "data_base64": b64,
            })).unwrap();
        }
        let next_seq = writer.next_entry_seq("s-mig").unwrap();
        let entry1 = CommittedEntry {
            session_id: "s-mig".into(), seq: next_seq, entry_id: "ent-1".into(),
            parent_id: Some("ent-0".into()), role: "assistant".into(), preview_text: "large".into(),
            created_at_ms: 1_700_000_000_200,
            blocks: vec![RenderBlock {
                block_id: "ent-1:text-0".into(), entry_id: "ent-1".into(), segment_id: "text-0".into(),
                content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                tool_name: None, status: BlockStatus::Done, summary: "large".into(), body_blob_id: Some("blob-big-1".into()),
            }],
        };
        writer.upsert_committed_entry(&entry1, &HashMap::new(), Some(&blobs)).unwrap();
        writer.upsert_committed_entry(&entry1, &HashMap::new(), Some(&blobs)).unwrap();

        let mut reader = MtpReader::open(&db_path).unwrap();
        let tail = reader.get_committed_tail("s-mig", 10).unwrap().unwrap();
        assert_eq!(tail.meta.summary.turn_count, 2);
        assert_eq!(tail.meta.session_file.as_deref(), Some("d:/sessions/s-mig.jsonl"));
        assert_eq!(tail.entries.len(), 2);
        assert_eq!(tail.entries[1].parent_id.as_deref(), Some("ent-0"));
        assert_eq!(tail.block_bodies.get("ent-1:text-0").map(String::len), Some(MAX_BLOB_CHUNK_BYTES + 256));
    }

    #[test]
    fn concurrent_ro_reader_and_rw_writer_across_threads() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("concurrent.db");
        let mut writer = MtpWriter::open(&db_path).unwrap();
        writer.upsert_session_meta(&SessionSummary {
            session_id: "s-conc".into(), root_id: "r".into(), repo_root: "d:/r".into(),
            cwd: "d:/r".into(), title: "Conc".into(), temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo, turn_count: 0, last_activity_ms: 100, start_meta: None,
        }, None).unwrap();

        let ro_db = RawDb::open_readonly(&db_path.to_string_lossy()).unwrap();
        assert!(ro_db.exec("INSERT INTO kv_state (key, value) VALUES ('x', 'y');").is_err());

        let db_path_r = db_path.clone();
        let reader_handle = std::thread::spawn(move || {
            let mut reader = MtpReader::open(&db_path_r).unwrap();
            for _ in 0..30 {
                let tail = reader.get_committed_tail("s-conc", 10).unwrap().unwrap();
                assert!(tail.entries.len() <= 20);
            }
        });
        for i in 0..20_u64 {
            let bid = format!("e-{i}:text-0");
            writer.upsert_committed_entry(&CommittedEntry {
                session_id: "s-conc".into(), seq: i, entry_id: format!("e-{i}"),
                parent_id: None, role: "assistant".into(), preview_text: format!("msg {i}"),
                created_at_ms: 200 + i as i64,
                blocks: vec![RenderBlock {
                    block_id: bid.clone(), entry_id: format!("e-{i}"), segment_id: "text-0".into(),
                    content_epoch: 1, category: RenderBlockCategory::MarkdownText, title: "Assistant".into(),
                    tool_name: None, status: BlockStatus::Done, summary: format!("msg {i}"), body_blob_id: None,
                }],
            }, &HashMap::from([(bid, format!("full body {i}"))]), None).unwrap();
        }
        reader_handle.join().unwrap();
        let mut reader = MtpReader::open(&db_path).unwrap();
        let tail = reader.get_committed_tail("s-conc", 5).unwrap().unwrap();
        assert_eq!(tail.entries.len(), 5);
        assert_eq!(tail.block_bodies.get("e-19:text-0").map(String::as_str), Some("full body 19"));
    }

    fn encode_b64(data: &[u8]) -> String {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for c in data.chunks(3) {
            let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
            out.push(T[((n >> 18) & 63) as usize] as char);
            out.push(T[((n >> 12) & 63) as usize] as char);
            out.push(if c.len() > 1 { T[((n >> 6) & 63) as usize] as char } else { '=' });
            out.push(if c.len() > 2 { T[(n & 63) as usize] as char } else { '=' });
        }
        out
    }
}

