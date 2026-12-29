import { admission, payload, finishDelivery, publicTask, type Task } from "./delivery.ts";
import type { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import type { Binding } from "@omp-bot/omp-adapter/history";
import { active, blocker, expireInputs, openStore, retentionMs } from "./migration.ts";

import type { Submit, Decision, Resolution, PromptChip } from "../protocol.ts";
import type { Key, Result, Prepare } from "../execution.ts";

export { publicTask, type Task, receiptFor } from "./delivery.ts";

/** Sole writer. One DB per trusted local profile, with a single workspace in this slice. */
export class Ledger {
  readonly db: Database;
  readonly epoch: number;

  private expiry?: ReturnType<typeof setTimeout>;

  constructor(file: string, private reference?: (binding: Binding) => string | undefined) {
    const { db, epoch } = openStore(file);
    this.db = db;
    this.epoch = epoch;
    this.expire();
  }

  private expire() {
    this.expiry = undefined;
    const now = Date.now();
    try {
      const next = expireInputs(this.db, now);
      if (next !== null) this.scheduleExpiry(Math.min(next - now, retentionMs));
    } catch {
      console.error("failed input cleanup deferred");
      this.scheduleExpiry(60000);
    }
  }

  private scheduleExpiry(delay = retentionMs) {
    this.expiry ??= setTimeout(() => this.expire(), delay).unref();
  }

  forget(id: string) {
    const result = this.db.run(
      "UPDATE runs SET input=NULL,inputExpiresAt=NULL WHERE id=? AND state='failed' AND input IS NOT NULL",
      [id],
    );
    return { cleared: result.changes === 1 };
  }

  lookup(request: string) {
    return this.db
      .query<ReturnType<typeof publicTask>, [string]>(
        "SELECT id,conversation,state,reason,seq FROM runs WHERE request=?",
      )
      .get(request);
  }

  submit(intent: Submit, validate?: (version: string) => void, images?: Prepare["images"]) {
    const { conversation, request, version } = intent;
    const { checkout, kind, mode, pending, digest } = admission(intent, images);
    return this.db
      .transaction(() => {
        const existing = this.db
          .query<Task & { digest: string }, [string]>("SELECT * FROM runs WHERE request=?")
          .get(request);
        if (existing) {
          if (existing.digest !== digest) throw Error("request_conflict");
          return { ...publicTask(existing), duplicate: true };
        }
        if ("text" in intent) this.checkReferences(intent.text, intent.chips);
        // Both directions are fenced. A move cannot overtake admitted work and a stale window
        // cannot submit to the wrong branch, even after a restart or a lost acknowledgement.
        if (
          this.db
            .query(
              `SELECT 1 FROM runs WHERE conversation=? AND state IN ${blocker}
          AND (?=1 OR kind='checkout') LIMIT 1`,
            )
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
          `INSERT INTO runs(id,request,digest,input,conversation,state,kind,reason)
        VALUES(?,?,?,?,?,'queued',?,?)`,
          [id, request, digest, pending, conversation, kind, mode ?? null],
        );
        return { ...publicTask(this.get(id)!), duplicate: false };
      })
      .immediate();
  }

  resolution({ id, action, request }: Resolution) {
    const row = this.db
      .query<{ run: string; action: string }, [string]>("SELECT run,action FROM resolutions WHERE request=?")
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
          (!version || !command.acceptReplayRisk || !task.checkpoint || task.kind !== "prompt" || !task.input)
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

  chatReference(conversation: string) {
    const binding = this.binding(conversation);
    return binding && this.reference?.(binding);
  }

  checkReferences(text: string, chips?: PromptChip[]) {
    for (const chip of chips ?? []) {
      if (chip.reference?.kind !== "chat") continue;
      const sdk = URL.parse(text.slice(chip.offset, chip.offset + chip.length))?.host;
      if (!sdk) throw Error("attachment_unavailable");
      const binding = this.db.query<Binding, [string]>("SELECT sdk,file FROM conversations WHERE sdk=?")
        .get(sdk);
      if (!binding || this.reference?.(binding) !== sdk) throw Error("attachment_unavailable");
    }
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
    return this.page({ limit }).items;
  }

  page({ limit = 32, cursor }: { limit?: number; cursor?: string }) {
    const parts = cursor?.split(".");
    const top = parts ? Number(parts[0]) : Number.MAX_SAFE_INTEGER;
    const before = parts ? Number(parts[1]) : Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(top) || !Number.isSafeInteger(before) || before < 1 || before > top)
      throw Error("stale_cursor");
    const head = this.db
      .query<{ seq: number; id: string }, [number]>(
        "SELECT seq,id FROM runs WHERE seq<=? ORDER BY seq DESC LIMIT 1",
      )
      .get(top);
    if (!head) {
      if (cursor !== undefined) throw Error("stale_cursor");
      return { revision: 0, items: [], next: null };
    }
    const revision = head.seq;
    const token = (seq: number) => {
      const key = revision + "." + seq;
      return (
        key +
        "." +
        createHash("sha256")
          .update(key + "." + head.id)
          .digest("base64url")
      );
    };
    if (cursor !== undefined && cursor !== token(before)) throw Error("stale_cursor");
    type Item = Pick<Task, "id" | "conversation" | "state" | "seq">;
    const items = this.db
      .query<Item, [number, number, number]>(
        `SELECT id,conversation,state,seq FROM runs r WHERE r.seq<? AND NOT EXISTS (
        SELECT 1 FROM runs n WHERE n.conversation=r.conversation AND n.seq>r.seq AND n.seq<=?
      ) ORDER BY r.seq DESC LIMIT ?`,
      )
      .all(cursor === undefined ? revision + 1 : before, revision, limit + 1);
    const next = items.length > limit ? token(items[limit - 1]!.seq) : null;
    if (next) items.pop();
    return { revision, items, next };
  }

  live() {
    return this.db.query<Task, []>(`SELECT * FROM runs WHERE state IN ${active}`).all();
  }

  private head() {
    return this.db
      .query<Task, []>(
        `SELECT * FROM runs r WHERE state='queued' AND worker IS NULL AND
      NOT EXISTS (SELECT 1 FROM runs p WHERE p.conversation=r.conversation
      AND p.seq<r.seq AND p.state IN ${blocker}) ORDER BY seq LIMIT 1`,
      )
      .get();
  }

  hasWork() {
    return Boolean(this.head() || this.live().length);
  }

  failBeforeDispatch() {
    const ids = this.db
      .transaction(() => {
        const changed: string[] = [];
        const update = this.db.prepare(
          `UPDATE runs SET state=?, inputExpiresAt=?, reason='runner_unavailable', retryVersion=NULL
        WHERE id=? AND state='queued'`,
        );
        for (let job = this.head(); job; job = this.head()) {
          const retry = job.retryVersion !== null;
          update.run(retry ? "uncertain" : "failed", retry ? null : Date.now() + retentionMs, job.id);
          changed.push(job.id);
        }
        return changed;
      })
      .immediate();
    if (ids.length) this.scheduleExpiry();
    return ids;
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
        const topic = this.db.query<{ conversation: string }, [string]>(
          "SELECT conversation FROM aside_topics WHERE id=? AND branch=0",
        ).get(task.conversation);
        return {
          id: task.id, attempt, conversation: task.conversation,
          ...(task.kind === "checkout" ? { input: "" } : payload(task)),
          aside: topic ? { ...topic, binding: this.binding(topic.conversation) } : undefined,
          checkout: task.kind === "checkout" ? JSON.parse(task.input as string) : undefined,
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
        if (saved && (saved.sdk !== binding.sdk || saved.file !== binding.file)) throw Error("wrong_session");
        this.db.run("UPDATE conversations SET sdk=?,file=? WHERE id=?", [
          binding.sdk,
          binding.file,
          task.conversation,
        ]);
        this.db.run(
          "UPDATE runs SET state='running',reason=NULL,retryVersion=NULL,checkpoint=COALESCE(checkpoint,?) WHERE id=?",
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
    if (this.db.query("SELECT 1 FROM runs WHERE id=? AND state='queued' AND worker IS NOT NULL").get(id)) throw Error("busy");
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

  finish(key: Key, result: Result, committed?: (ids: string[]) => void) {
    const children = this.db.transaction(() => {
      if (!this.settle(key, result)) return false;
      return finishDelivery(this, key, result);
    }).immediate();
    if (children) committed?.([key.id, ...children]);
    return children !== false;
  }

  private settle({ id, attempt }: Key, result: Result) {
    if (result.state === "completed" && !result.receipt) throw Error("missing_receipt");
    const failed = result.state === "failed";
    const saved = this.db.run(
      `UPDATE runs SET state=?,receipt=?,reason=?,inputExpiresAt=?,
        retryVersion=NULL,
        checkpoint=CASE WHEN ?='uncertain' THEN checkpoint ELSE NULL END,
        input=CASE WHEN ? IN ('completed','cancelled') THEN NULL ELSE input END
        WHERE id=? AND attempt=? AND state IN ${active}`,
      [
        result.state,
        result.receipt ?? null,
        result.reason ?? null,
        failed ? Date.now() + retentionMs : null,
        result.state,
        result.state,
        id,
        attempt,
      ],
    );
    if (saved.changes && failed) this.scheduleExpiry();
    return saved.changes === 1;
  }

  /** Only after the prior writer is fenced. Never turn a possibly dispatched run into a retry. */
  lost(task: Task, recovered?: Result, committed?: (ids: string[]) => void) {
    if (task.state === "preparing") {
      if (this.db.run(
        `UPDATE runs SET state='queued',attempt=NULL,worker=NULL
        WHERE id=? AND attempt=? AND state='preparing'`,
        [task.id, task.attempt],
      ).changes) committed?.([task.id]);
    } else if (task.attempt) {
      this.finish(
        { id: task.id, attempt: task.attempt },
        recovered ?? { state: "uncertain", reason: "owner_lost" },
        committed,
      );
    }
  }

  close() {
    clearTimeout(this.expiry);
    this.db.close();
  }
}
