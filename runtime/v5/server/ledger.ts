import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import type { Binding, Page } from "@omp-bot/omp-adapter/history";

import type { State, Submit, Decision, Resolution } from "../protocol.ts";
import type { Key, Result, Prepare } from "../execution.ts";

export type Task = {
  id: string;
  conversation: string;
  state: State;
  attempt: string | null;
  worker: string | null;
  input: string | null;
  kind: "prompt" | "checkout";
  checkpoint: string | null;
  retryVersion: string | null;
  receipt: string | null;
  reason: string | null;
  seq: number;
};
// The same completion test must govern crash recovery and a later manual review.
export function receiptFor(task: Task, proof: Page["proof"]) {
  if (
    !proof ||
    proof.id !== task.id ||
    proof.attempt !== task.attempt ||
    proof.checkout !== (task.kind === "checkout")
  )
    return;
  if (proof.checkout && proof.answer !== JSON.parse(task.input!).target) return;
  return proof.receipt;
}

const active = "('preparing','running','waiting','cancelling')";
const blocker = "('queued','preparing','running','waiting','cancelling','uncertain')";
export const publicTask = ({ id, conversation, state, reason, seq }: Task) => ({
  id,
  conversation,
  state,
  reason,
  seq,
});

/** Sole writer. One DB per trusted local profile, with a single workspace in this slice. */
export class Ledger {
  readonly db: Database;
  readonly epoch: number;

  constructor(file: string) {
    const db = (this.db = new Database(file, { create: true, strict: true }));
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS controller (id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, sdk TEXT UNIQUE, file TEXT UNIQUE
      );
      CREATE TABLE IF NOT EXISTS display_offsets (
        sdk TEXT PRIMARY KEY REFERENCES conversations(sdk) ON DELETE CASCADE,
        hint TEXT NOT NULL CHECK(length(hint)<=8192)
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
    this.migrate();
    this.epoch = db
      .query<{ epoch: number }, []>(
        `INSERT INTO controller VALUES(1,1)
      ON CONFLICT(id) DO UPDATE SET epoch=epoch+1 RETURNING epoch`,
      )
      .get()!.epoch;
  }

  // A retry rotates the attempt. Preserve old approval rows against the stable run ID,
  // never against a mutable foreign key. The upgrade and data copy commit together.
  private migrate() {
    const db = this.db;
    const fields = (table: string) =>
      db.query<{ name: string }, []>("PRAGMA table_info(" + table + ")").all();
    db.transaction(() => {
      const runs = fields("runs");
      if (!runs.some((r) => r.name === "kind"))
        db.exec("ALTER TABLE runs ADD COLUMN kind TEXT NOT NULL DEFAULT 'prompt'");
      if (!runs.some((r) => r.name === "checkpoint"))
        db.exec("ALTER TABLE runs ADD COLUMN checkpoint TEXT");
      if (!runs.some((r) => r.name === "retryVersion"))
        db.exec("ALTER TABLE runs ADD COLUMN retryVersion TEXT");
      const decisions = fields("decisions");
      if (!decisions.some((d) => d.name === "run")) {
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
      db.exec("CREATE INDEX IF NOT EXISTS run_decisions ON decisions(run)");
      db.exec("CREATE INDEX IF NOT EXISTS past_resolutions ON resolutions(run)");
      db.exec("CREATE INDEX IF NOT EXISTS branch_moves ON runs(conversation) WHERE kind='checkout'");
    }).immediate();
  }

  submit(intent: Submit, validate?: (version: string) => void) {
    const { conversation, request, version } = intent;
    const checkout = "target" in intent;
    const kind = checkout ? "checkout" : "prompt";
    const text = checkout ? JSON.stringify({ target: intent.target, version }) : intent.text;
    const digest = createHash("sha256")
      .update(JSON.stringify(version ? [conversation, kind, text, version] : [conversation, text]))
      .digest("hex");
    return this.db
      .transaction(() => {
        const existing = this.db
          .query<Task & { digest: string }, [string]>("SELECT * FROM runs WHERE request=?")
          .get(request);
        if (existing) {
          if (existing.digest !== digest) throw Error("request_conflict");
          return { ...publicTask(existing), duplicate: true };
        }
        // Both directions are fenced. A move cannot overtake admitted work and a stale window
        // cannot submit to the wrong branch, even after a restart or a lost acknowledgement.
        if (
          this.db
            .query(`SELECT 1 FROM runs WHERE conversation=? AND state IN ${blocker}
          AND (?=1 OR kind='checkout') LIMIT 1`)
            .get(conversation, checkout ? 1 : 0)
        )
          throw Error("busy");
        if (version) {
          if (!validate) throw Error("stale_version");
          validate(version);
        } else if (
          this.db
            .query("SELECT 1 FROM runs WHERE conversation=? AND kind='checkout' LIMIT 1")
            .get(conversation)
        )
          throw Error("version_required");
        this.db.run("INSERT OR IGNORE INTO conversations(id) VALUES(?)", [conversation]);
        const id = randomUUID();
        this.db.run(
          `INSERT INTO runs(id,request,digest,input,conversation,state,kind)
        VALUES(?,?,?,?,?,'queued',?)`,
          [id, request, digest, text, conversation, kind],
        );
        return { ...publicTask(this.get(id)!), duplicate: false };
      })
      .immediate();
  }

  resolution({ id, action, request }: Resolution) {
    const row = this.db
      .query<{ run: string; action: string }, [string]>(
        "SELECT run,action FROM resolutions WHERE request=?",
      )
      .get(request);
    if (!row) return;
    if (row.run !== id || row.action !== action) throw Error("request_conflict");
    return { id, request, action, duplicate: true };
  }

  resolve(command: Resolution, attempt: string, version: string, during?: () => void) {
    return this.db
      .transaction(() => {
        const duplicate = this.resolution(command);
        if (duplicate) return duplicate;
        const { id, request, action } = command;
        const task = this.get(id);
        if (!task || task.state !== "uncertain" || task.attempt !== attempt) throw Error("stale_review");
        const retry = action === "retry";
        if (
          retry &&
          (!version ||
            !command.acceptReplayRisk ||
            !task.checkpoint ||
            task.kind !== "prompt" ||
            !task.input)
        )
          throw Error("unsafe_retry");
        this.db.run("INSERT INTO resolutions VALUES(?,?,?,?,?,?,?)", [
          request,
          id,
          attempt,
          action,
          task.reason,
          this.epoch,
          Date.now(),
        ]);
        during?.();
        if (retry) {
          this.db.run(
            `UPDATE runs SET state='queued',worker=NULL,attempt=NULL,reason=NULL,
          receipt=NULL,retryVersion=? WHERE id=?`,
            [version, id],
          );
        } else {
          // A human closing a case is never evidence that the SDK completed it.
          this.db.run(
            `UPDATE runs SET state=?,reason=?,input=NULL,checkpoint=NULL,retryVersion=NULL WHERE id=?`,
            [
              action === "confirm" ? "resolved" : "cancelled",
              action === "confirm" ? "confirmed_by_user" : "abandoned_by_user",
              id,
            ],
          );
        }
        return { id, request, action, duplicate: false };
      })
      .immediate();
  }

  audit(id: string, attempt: string) {
    const counts = this.db
      .query<{ priorDecisionCount: number; retryCount: number }, [string, string]>(
        "SELECT (SELECT count(*) FROM decisions WHERE run=?) AS priorDecisionCount," +
          "(SELECT count(*) FROM resolutions WHERE run=? AND action='retry') AS retryCount",
      )
      .get(id, id)!;
    const recent = this.db
      .query<{ decision: Decision; decided: number; active: number }, [string, string]>(
        "SELECT decision,decided,attempt=? AS active FROM decisions WHERE run=? ORDER BY rowid DESC LIMIT 32",
      )
      .all(attempt, id);
    return {
      ...counts,
      priorDecisions: recent.reverse().map(({ decision, decided, active }) => ({
        decision,
        decided,
        currentAttempt: Boolean(active),
      })),
    };
  }

  wasRetried({ id, attempt }: Key) {
    return Boolean(
      this.db
        .query("SELECT 1 FROM resolutions WHERE run=? AND attempt=? AND action='retry'")
        .get(id, attempt),
    );
  }

  streams(id: string, attempt: string, worker: string) {
    return Boolean(
      this.db
        .query("SELECT 1 FROM runs WHERE id=? AND attempt=? AND worker=? AND state='running'")
        .get(id, attempt, worker),
    );
  }

  get(id: string) {
    return this.db.query<Task, [string]>("SELECT * FROM runs WHERE id=?").get(id);
  }

  binding(conversation: string) {
    return this.db
      .query<Binding, [string]>("SELECT sdk,file FROM conversations WHERE id=? AND sdk IS NOT NULL")
      .get(conversation);
  }

  sources(conversation?: string) {
    if (conversation !== undefined) {
      const binding = this.binding(conversation);
      if (!binding) throw Error("not_found");
      return [{ conversation, ...binding }];
    }
    return this.db
      .query<Binding & { conversation: string }, []>(
        "SELECT id AS conversation,sdk,file FROM conversations WHERE sdk IS NOT NULL ORDER BY id",
      )
      .all();
  }

  hint(b: Binding) {
    return this.db
      .query<{ hint: string }, [string]>("SELECT hint FROM display_offsets WHERE sdk=?")
      .get(b.sdk)?.hint;
  }

  // Best effort, isolated from the transaction that accepts work or confirms completion.
  storeHint(sdk: string, hint: string) {
    this.db.transaction(() => {
      this.db.run("INSERT OR REPLACE INTO display_offsets VALUES(?,?)", [sdk, hint]);
      this.db.run(`DELETE FROM display_offsets WHERE rowid IN (
        SELECT rowid FROM display_offsets ORDER BY rowid DESC LIMIT -1 OFFSET 1024)`);
    })();
  }

  runs({
    conversation,
    before = Number.MAX_SAFE_INTEGER,
    limit = 32,
  }: {
    conversation?: string;
    before?: number;
    limit?: number;
  }) {
    const fields = "SELECT id,conversation,state,reason,seq FROM runs";
    if (conversation)
      return this.db
        .query(fields + " WHERE conversation=? AND seq<? ORDER BY seq DESC LIMIT ?")
        .all(conversation, before, limit);
    return this.db.query(fields + " WHERE seq<? ORDER BY seq DESC LIMIT ?").all(before, limit);
  }

  list(limit = 32) {
    return this.db
      .query(
        `SELECT id,conversation,state,seq FROM runs WHERE seq IN (
      SELECT max(seq) FROM runs GROUP BY conversation ORDER BY max(seq) DESC LIMIT ?
    ) ORDER BY seq DESC`,
      )
      .all(limit);
  }

  live() {
    return this.db.query<Task, []>(`SELECT * FROM runs WHERE state IN ${active}`).all();
  }

  private head() {
    return this.db
      .query<Task, []>(
        `SELECT * FROM runs r WHERE state='queued' AND
      NOT EXISTS (SELECT 1 FROM runs p WHERE p.conversation=r.conversation
      AND p.seq<r.seq AND p.state IN ${blocker}) ORDER BY seq LIMIT 1`,
      )
      .get();
  }

  hasWork() {
    return Boolean(this.head() || this.live().length);
  }

  /** A preparing runner may open the file, but cannot call prompt until authorize() commits. */
  claim(worker: string): Prepare | null {
    return this.db
      .transaction(() => {
        const task = this.head();
        if (!task) return null;
        const attempt = randomUUID();
        const result = this.db.run(
          "UPDATE runs SET attempt=?,worker=?,state='preparing' WHERE id=? AND state='queued'",
          [attempt, worker, task.id],
        );
        if (result.changes !== 1) throw Error("claim_lost");
        return {
          id: task.id,
          attempt,
          conversation: task.conversation,
          input: task.kind === "checkout" ? "" : task.input!,
          checkout: task.kind === "checkout" ? JSON.parse(task.input!) : undefined,
          rewind: task.checkpoint ?? undefined,
          retryVersion: task.retryVersion ?? undefined,
          binding: this.binding(task.conversation),
        };
      })
      .immediate();
  }

  authorize(key: Key, binding: Binding, checkpoint?: string) {
    return this.db
      .transaction(() => {
        const task = this.get(key.id);
        if (!task || task.attempt !== key.attempt || task.state !== "preparing") return false;
        const saved = this.binding(task.conversation);
        if (saved && (saved.sdk !== binding.sdk || saved.file !== binding.file))
          throw Error("wrong_session");
        this.db.run("UPDATE conversations SET sdk=?,file=? WHERE id=?", [
          binding.sdk,
          binding.file,
          task.conversation,
        ]);
        this.db.run(
          "UPDATE runs SET state='running',retryVersion=NULL,checkpoint=COALESCE(checkpoint,?) WHERE id=?",
          [checkpoint ?? null, task.id],
        );
        return true;
      })
      .immediate();
  }

  waiting({ id, attempt }: Key, waiting: boolean) {
    this.db.run("UPDATE runs SET state=? WHERE id=? AND attempt=? AND state=?", [
      waiting ? "waiting" : "running",
      id,
      attempt,
      waiting ? "running" : "waiting",
    ]);
  }

  decide({ id, attempt }: Key, call: string, decision: Decision) {
    return (
      this.db.run(
        `INSERT OR IGNORE INTO decisions(call,run,attempt,decision,epoch,decided)
      SELECT ?,id,attempt,?,?,? FROM runs WHERE id=? AND attempt=? AND state='waiting'`,
        [call, decision, this.epoch, Date.now(), id, attempt],
      ).changes === 1
    );
  }

  decision(attempt: string, call: string) {
    return this.db
      .query<{ decision: Decision }, [string, string]>(
        "SELECT decision FROM decisions WHERE attempt=? AND call=?",
      )
      .get(attempt, call)?.decision;
  }

  cancel(id: string) {
    this.db.run(
      `UPDATE runs SET state=CASE WHEN state='queued' THEN 'cancelled' ELSE 'cancelling' END,
      retryVersion=NULL,
      checkpoint=CASE WHEN state='queued' THEN NULL ELSE checkpoint END,
      input=CASE WHEN state='queued' THEN NULL ELSE input END
      WHERE id=? AND state IN ('queued','preparing','running','waiting')`,
      [id],
    );
    return this.get(id);
  }

  finish({ id, attempt }: Key, result: Result) {
    if (result.state === "completed" && !result.receipt) throw Error("missing_receipt");
    return (
      this.db.run(
        `UPDATE runs SET state=?,receipt=?,reason=?,
      retryVersion=NULL,
      checkpoint=CASE WHEN ?='uncertain' THEN checkpoint ELSE NULL END,
      input=CASE WHEN ? IN ('completed','cancelled') THEN NULL ELSE input END
      WHERE id=? AND attempt=? AND state IN ${active}`,
        [
          result.state,
          result.receipt ?? null,
          result.reason ?? null,
          result.state,
          result.state,
          id,
          attempt,
        ],
      ).changes === 1
    );
  }

  /** Only after the prior writer is fenced. Never turn a possibly dispatched run into a retry. */
  lost(task: Task, recovered?: Result) {
    if (task.state === "preparing") {
      this.db.run(
        `UPDATE runs SET state='queued',attempt=NULL,worker=NULL
        WHERE id=? AND attempt=? AND state='preparing'`,
        [task.id, task.attempt],
      );
    } else if (task.attempt) {
      this.finish(
        { id: task.id, attempt: task.attempt },
        recovered ?? { state: "uncertain", reason: "owner_lost" },
      );
    }
  }

  close() {
    this.db.close();
  }
}
