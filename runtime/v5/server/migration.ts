import { Database } from "bun:sqlite";
import { chmodSync, closeSync, fsyncSync, mkdtempSync, openSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export const active = "('preparing','running','waiting','cancelling')";
export const blocker = "('queued','preparing','running','waiting','cancelling','uncertain')";
export const retentionMs = 7 * 86400000;
const application = 0x4f4d5035; // SQLite application_id "OMP5"

const asideTable = `aside_topics (
  id TEXT PRIMARY KEY, conversation TEXT NOT NULL, title TEXT NOT NULL,
  note TEXT NOT NULL, branch INTEGER NOT NULL CHECK(branch IN (0,1))
)`;

// This optional table has a single shipped definition. Column names alone would
// also accept a view or a table missing the primary key, NOT NULL or branch check.
function validateAsides(db: Database) {
  const object = db.query<{ sql: string | null }, []>(
    "SELECT sql FROM sqlite_schema WHERE name='aside_topics' COLLATE NOCASE",
  ).get();
  const normalize = (sql: string) => sql.trim().replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1");
  if (object && normalize(object.sql ?? "") !== normalize("CREATE TABLE " + asideTable))
    throw Error("unsupported_schema");
}

function columns(db: Database, table: string) {
  return db
    .query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?)")
    .all(table)
    .map(({ name }) => name);
}

function schema(db: Database) {
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
  const owner = db.query<{ application_id: number }, []>("PRAGMA application_id").get()!.application_id;
  const current = version === 1 && owner === application;
  if (!current && (version !== 0 || owner !== 0)) throw Error("unsupported_schema");
  validateAsides(db);
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  if (!current && !tables.length) return "empty";

  const known = ["controller", "runs", "conversations", "decisions", "resolutions", "display_offsets", "aside_topics"];
  const base = "seq,id,request,digest,input,conversation,state,worker,attempt,receipt,reason";
  const recoverable = base + ",kind,checkpoint,retryVersion";
  const decision = "call,run,attempt,decision,epoch,decided";
  const resolution = "request,run,attempt,action,reason,epoch,decided";
  const runs = columns(db, "runs").join();
  const decisions = columns(db, "decisions").join();
  const resolutions = columns(db, "resolutions").join();
  if (
    columns(db, "controller").join() !== "id,epoch" ||
    columns(db, "conversations").join() !== "id,sdk,file" ||
    !["", "sdk,hint"].includes(columns(db, "display_offsets").join())
  )
    throw Error("unsupported_schema");
  if (current) {
    if (runs !== recoverable + ",inputExpiresAt" || decisions !== decision || resolutions !== resolution)
      throw Error("unsupported_schema");
    return "current";
  }
  if (
    tables.some(({ name }) => !known.includes(name)) ||
    ![base, recoverable].includes(runs) ||
    !["call,attempt,decision,epoch,decided", decision].includes(decisions) ||
    !["", resolution].includes(resolutions)
  )
    throw Error("unsupported_schema");
  return "legacy";
}

// VACUUM INTO includes committed WAL pages. Run on a reader while the upgrader holds BEGIN IMMEDIATE.
function backup(file: string) {
  const copy = file + ".pre-v1";
  const temp = mkdtempSync(copy + "-");
  const stage = join(temp, "copy");
  try {
    const reader = new Database(file, { readonly: true });
    try {
      reader.run("VACUUM INTO ?", [stage]);
    } finally {
      reader.close();
    }
    chmodSync(stage, 0o600);
    sync(stage);
    renameSync(stage, copy);
    sync(dirname(copy));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function sync(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function upgrade(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS controller (id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, sdk TEXT UNIQUE, file TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS runs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      request TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, input TEXT,
      conversation TEXT NOT NULL REFERENCES conversations(id), state TEXT NOT NULL,
      worker TEXT, attempt TEXT UNIQUE, receipt TEXT, reason TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS single_writer ON runs(conversation) WHERE state IN ${active};
    CREATE INDEX IF NOT EXISTS fifo ON runs(conversation,seq) WHERE state IN ${blocker};
    CREATE INDEX IF NOT EXISTS history ON runs(conversation,seq);
    CREATE INDEX IF NOT EXISTS ready ON runs(seq) WHERE state='queued';
    CREATE TABLE IF NOT EXISTS resolutions (
      request TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), attempt TEXT NOT NULL UNIQUE,
      action TEXT NOT NULL, reason TEXT, epoch INTEGER NOT NULL, decided INTEGER NOT NULL
    );`);
  if (!columns(db, "runs").includes("kind")) {
    db.exec(`ALTER TABLE runs ADD COLUMN kind TEXT NOT NULL DEFAULT 'prompt';
      ALTER TABLE runs ADD COLUMN checkpoint TEXT;
      ALTER TABLE runs ADD COLUMN retryVersion TEXT;`);
  }
  const decisions = columns(db, "decisions");
  if (!decisions.includes("run")) {
    if (decisions.length) db.exec("ALTER TABLE decisions RENAME TO old_decisions");
    db.exec(`CREATE TABLE decisions (
      call TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), attempt TEXT NOT NULL,
      decision TEXT NOT NULL, epoch INTEGER NOT NULL, decided INTEGER NOT NULL
    )`);
    if (decisions.length)
      db.exec(`INSERT INTO decisions
        SELECT call,(SELECT id FROM runs WHERE runs.attempt=d.attempt),attempt,decision,epoch,decided
        FROM old_decisions d;
        DROP TABLE old_decisions;`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS run_decisions ON decisions(run);
    CREATE INDEX IF NOT EXISTS past_resolutions ON resolutions(run);
    CREATE INDEX IF NOT EXISTS branch_moves ON runs(conversation) WHERE kind='checkout';
    ALTER TABLE runs ADD COLUMN inputExpiresAt INTEGER;
    CREATE INDEX failed_expiry ON runs(inputExpiresAt) WHERE inputExpiresAt IS NOT NULL;
    UPDATE runs SET input=NULL WHERE state IN ('completed','resolved','cancelled') AND input IS NOT NULL;
    PRAGMA application_id=${application};
    PRAGMA user_version=1;`);
  db.run("UPDATE runs SET inputExpiresAt=? WHERE state='failed' AND input IS NOT NULL", [
    Date.now() + retentionMs,
  ]);
  if (db.query("PRAGMA foreign_key_check").get()) throw Error("broken_ledger");
}

export function expireInputs(db: Database, now: number) {
  db.run("UPDATE runs SET input=NULL,inputExpiresAt=NULL WHERE state='failed' AND inputExpiresAt<=?", [now]);
  return db.query<{ next: number | null }, []>(
    "SELECT min(inputExpiresAt) AS next FROM runs WHERE inputExpiresAt IS NOT NULL AND state='failed'",
  ).get()!.next;
}

export function openStore(file: string) {
  const db = new Database(file, { create: true, strict: true });
  try {
    db.exec("PRAGMA busy_timeout=1500; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;");
    const epoch = db
      .transaction(() => {
        const state = schema(db);
        if (state === "legacy") backup(file);
        if (state !== "current") upgrade(db);
        db.exec("CREATE TABLE IF NOT EXISTS " + asideTable);
        db.exec(`CREATE TABLE IF NOT EXISTS display_offsets (
        sdk TEXT PRIMARY KEY REFERENCES conversations(sdk) ON DELETE CASCADE,
        hint TEXT NOT NULL CHECK(length(hint)<=8192)
      )`);
        return db
          .query<{ epoch: number }, []>(
            `INSERT INTO controller VALUES(1,1)
         ON CONFLICT(id) DO UPDATE SET epoch=epoch+1 RETURNING epoch`,
          )
          .get()!.epoch;
      })
      .immediate();
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0;");
    return { db, epoch };
  } catch (error) {
    db.close();
    throw error;
  }
}
