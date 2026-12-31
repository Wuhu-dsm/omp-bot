import { Database } from "bun:sqlite";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdtempSync, openSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export const active = "('preparing','running','waiting','cancelling')";
export const blocker = "('queued','preparing','running','waiting','cancelling','uncertain')";
export const retentionMs = 7 * 86400000;
const application = 0x4f4d5035; // SQLite application_id "OMP5"

const previousChoices = `model_choices (
  scope TEXT NOT NULL CHECK(scope IN ('run','edit')), subject TEXT NOT NULL,
  model TEXT NOT NULL, effort TEXT, account TEXT, PRIMARY KEY(scope,subject)
)`;

const choicesTable = previousChoices.replace("PRIMARY KEY", "session TEXT, PRIMARY KEY");
const usageTable = "allowance_usage (model TEXT PRIMARY KEY, spent INTEGER NOT NULL CHECK(spent>=0))";
const billable = `kind!='local' AND state!='cancelled' AND coalesce(reason,'') NOT IN
  ('quota_exceeded','not_configured','attachment_unavailable','cannot_open_session')
  AND NOT (state='queued' AND coalesce(reason,'')='steer' AND worker IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM runs owner
    WHERE owner.attempt=runs.worker AND owner.conversation=runs.conversation
      AND (owner.receipt=runs.receipt OR
        (owner.state='completed' AND runs.state='failed' AND runs.reason='input_unavailable')))`;

// Delivered steers share a receipt. A confirmed preflight refusal has no
// receipt, but finishDelivery still binds it to the completed parent attempt.
// Independent failures and unknown deliveries keep their reservations.
export function reserved(db: Database, model: string, before: number) {
  return db.query<{ n: number }, [string, string, number]>(`
    SELECT coalesce((SELECT spent FROM allowance_usage WHERE model=?),0)+count(*) AS n
    FROM runs JOIN model_choices ON scope='run' AND subject=runs.id
    WHERE model=? AND seq<? AND ${billable}`).get(model, model, before)!.n;
}

// Installed on the sole writer. All terminal paths, including manual
// resolution, expiry and forgetting a failed input, release in this transaction.
function admissionStorage(db: Database) {
  db.exec("CREATE TABLE IF NOT EXISTS " + choicesTable);
  if (!columns(db, "model_choices").includes("session")) db.exec("ALTER TABLE model_choices ADD COLUMN session TEXT");
  db.exec("CREATE TABLE IF NOT EXISTS " + usageTable);
  db.exec(`CREATE TEMP TRIGGER release_target AFTER UPDATE OF input ON main.runs
    WHEN OLD.input IS NOT NULL AND NEW.input IS NULL BEGIN
      INSERT INTO allowance_usage(model,spent)
        SELECT model,1 FROM runs JOIN model_choices ON scope='run' AND subject=runs.id
        WHERE runs.id=NEW.id AND ${billable}
        ON CONFLICT(model) DO UPDATE SET spent=spent+1;
      DELETE FROM model_choices WHERE scope='run' AND subject=NEW.id;
      DELETE FROM model_choices WHERE scope='edit' AND subject=NEW.conversation
        AND NEW.kind='prompt' AND NEW.state='completed';
    END`);
}

const asideTable = `aside_topics (
  id TEXT PRIMARY KEY, conversation TEXT NOT NULL, title TEXT NOT NULL,
  note TEXT NOT NULL, branch INTEGER NOT NULL CHECK(branch IN (0,1))
)`;

// Accept only shipped definitions of each optional table. Names alone would also
// accept a view or a table missing the primary key, NOT NULL or CHECK constraints.
function validateSupplement(db: Database, name: string, ...tables: string[]) {
  const object = db.query<{ sql: string | null }, [string]>(
    "SELECT sql FROM sqlite_schema WHERE name=? COLLATE NOCASE",
  ).get(name);
  const normalize = (sql: string) => sql.trim().replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1");
  if (object && !tables.some(table => normalize(object.sql ?? "") === normalize("CREATE TABLE " + table)))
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
  validateSupplement(db, "aside_topics", asideTable);
  validateSupplement(db, "model_choices", choicesTable, previousChoices);
  validateSupplement(db, "allowance_usage", usageTable);
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all();
  if (!current && !tables.length) return "empty";

  const known = ["controller", "runs", "conversations", "decisions", "resolutions", "display_offsets",
    "aside_topics", "model_choices", "allowance_usage"];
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

// Failed requests keep their idempotency key after the retry payload expires.
export function retainedInputs(db: Database) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function expire() {
    timer = undefined;
    const now = Date.now();
    try {
      const next = expireInputs(db, now);
      if (next !== null) schedule(Math.min(next - now, retentionMs));
    } catch {
      console.error("failed input cleanup deferred");
      schedule(60000);
    }
  }

  function schedule(delay = retentionMs) {
    timer ??= setTimeout(expire, delay).unref();
  }

  function forget(id: string) {
    const result = db.run(
      "UPDATE runs SET input=NULL,inputExpiresAt=NULL WHERE id=? AND state='failed' AND input IS NOT NULL",
      [id],
    );
    return { cleared: result.changes === 1 };
  }

  expire();
  return { schedule, forget, close: () => clearTimeout(timer) };
}

// A browse profile may contain settings and history metadata, but no admitted runs.
export function mayUpgradeBrowseStore(file: string) {
  if (!existsSync(file)) return true;
  const db = new Database(file, { readonly: true, strict: true });
  try {
    return schema(db) === "empty" || !db.query("SELECT 1 FROM runs LIMIT 1").get();
  } finally { db.close(); }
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
        admissionStorage(db);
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
