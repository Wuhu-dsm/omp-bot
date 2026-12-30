import { Database } from "bun:sqlite";
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Reviews } from "../server/review.ts";
import { Ledger } from "../server/ledger.ts";
import { profile } from "../profile.ts";
import { projectGrant } from "../project.ts";

test("M5.1 constrain account grants and release a cancelled reservation", () => {
  const p = profile(mkdtempSync(join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), "v5-grants-")));
  const db = new Ledger(p.db, undefined, id => projectGrant(p).limits?.[id]);
  const first = { id: "team", provider: "kimi-code", expiresAt: Date.now() + 3600000 };
  const second = { id: "work", provider: first.provider };
  const allow = (accounts: object[]) => writeFileSync(join(p.root, "project.json"), JSON.stringify({
    accounts, limits: { "k3.1-pro": 1 },
  }), { mode: 0o600 });
  try {
    for (const bad of [first, { ...second, provider: "unknown" }, { ...second, apiKey: "private" },
      { ...second, endpoint: "https://invalid.invalid" }, { ...second, expiresAt: -1 }]) {
      allow([first, bad]);
      expect(() => projectGrant(p)).toThrow();
    }
    allow([first, second]);
    expect(projectGrant(p).accounts).toEqual([first, second]);
    expect(db.remaining("k3.2-flash")).toBeUndefined();
    const model = "k3.1-pro";
    expect(db.remaining(model)).toBe(1);
    const task = db.submit({ conversation: "a", request: "test", text: "a", model });
    expect(db.remaining(model)).toBe(0);
    db.cancel(task.id);
    expect(db.remaining(model)).toBe(1);
  } finally {
    db.close();
    rmSync(p.root, { recursive: true, force: true });
  }
});

test("migrate prior decisions and atomically resolve only the reviewed attempt", () => {
  const root = mkdtempSync(join(tmpdir(), "v5-migration-")),
    path = join(root, "product.db");
  let db = new Ledger(path);
  try {
    const input = { conversation: "a", request: "one", text: "V5_REVIEW" };
    const first = db.submit(input);
    const key = db.claim("old")!;
    db.authorize(key, { sdk: "s", file: "s.jsonl" });
    db.waiting(key, true);
    db.decide(key, "old_authority", "once");
    db.lost(db.get(first.id)!);
    // Valid optional tables must survive restoring a prior decision schema.
    db.db.run("ALTER TABLE model_choices DROP COLUMN session");
    db.db.run("INSERT INTO model_choices VALUES('edit','a','k3.2-flash','high',NULL)");
    db.db.run("INSERT INTO aside_topics VALUES(?,?,?,?,?)", ["side-" + crypto.randomUUID(), "a", "主题", "迁移便笺", 0]);
    // Exact previous decision schema. No old approval can depend on a mutable retry attempt.
    db.close();
    const previous = new Database(path);
    previous.exec(
      "PRAGMA user_version=0; PRAGMA application_id=0; DROP INDEX failed_expiry; ALTER TABLE runs DROP COLUMN inputExpiresAt;" +
        "DROP INDEX branch_moves; ALTER TABLE runs DROP COLUMN kind;" +
        "ALTER TABLE runs DROP COLUMN retryVersion; ALTER TABLE runs DROP COLUMN checkpoint; ALTER TABLE decisions RENAME TO newer;" +
        "CREATE TABLE decisions(call TEXT PRIMARY KEY,attempt TEXT NOT NULL REFERENCES runs(attempt)," +
        "decision TEXT NOT NULL, epoch INTEGER NOT NULL, decided INTEGER NOT NULL);" +
        "INSERT INTO decisions SELECT call,attempt,decision,epoch,decided FROM newer;" +
        "DROP TABLE newer; DROP TABLE resolutions;",
    );
    previous.close();
    db = new Ledger(path);
    expect(db.get(first.id)).toMatchObject({ kind: "prompt", checkpoint: null, state: "uncertain" });
    expect(db.db.query("SELECT conversation,note FROM aside_topics").all()).toEqual([{ conversation: "a", note: "迁移便笺" }]);
    expect(db.db.query("SELECT * FROM model_choices").all()).toEqual([
      { scope: "edit", subject: "a", model: "k3.2-flash", effort: "high", account: null, session: null },
    ]);
    expect(db.submit(input)).toMatchObject({ id: first.id, duplicate: true });
    expect(db.decision(key.attempt, "old_authority")).toBe("once");
    const cmd = {
      id: first.id,
      action: "retry",
      request: "manual",
      token: "t",
      acceptReplayRisk: true,
    } as const;
    expect(() => db.resolve(cmd, key.attempt, "observed")).toThrow("unsafe_retry");
    expect(() => db.resolve({ ...cmd, action: "confirm" }, "newer", "observed")).toThrow("stale_review");
    db.db.run("UPDATE runs SET checkpoint='position' WHERE id=?", [first.id]);
    db.db.exec(
      "CREATE TABLE guard(id INTEGER PRIMARY KEY);" +
        "CREATE TABLE block(id INTEGER REFERENCES guard(id) DEFERRABLE INITIALLY DEFERRED);" +
        "CREATE TRIGGER stop_commit AFTER INSERT ON resolutions BEGIN INSERT INTO block VALUES(1); END;",
    );
    expect(() => db.resolve(cmd, key.attempt, "observed")).toThrow(/FOREIGN KEY/i);
    db.close();
    db = new Ledger(path);
    expect(db.get(first.id)).toMatchObject({ state: "uncertain", input: input.text, attempt: key.attempt });
    expect(db.resolution(cmd)).toBeUndefined();
    db.db.exec("DROP TRIGGER stop_commit");
    expect(db.resolve(cmd, key.attempt, "observed").duplicate).toBe(false);
    expect(db.resolve(cmd, key.attempt, "observed").duplicate).toBe(true);
    expect(() => db.resolve({ ...cmd, action: "confirm" }, key.attempt, "observed")).toThrow(
      "request_conflict",
    );
    const next = db.claim("new")!;
    expect(next).toMatchObject({ id: first.id, rewind: "position", retryVersion: "observed" });
    expect(next.attempt).not.toBe(key.attempt);
    expect(db.decision(next.attempt, "old_authority")).toBeUndefined();
    expect(db.decision(key.attempt, "old_authority")).toBe("once");
    expect(db.finish(key, { state: "completed", receipt: "stale" })).toBe(false);
    expect(db.db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    db.authorize(next, { sdk: "s", file: "s.jsonl" }, "later");
    db.lost(db.get(first.id)!);
    expect(db.get(first.id)).toMatchObject({ checkpoint: "position", retryVersion: null });
    expect(() => db.resolve({ ...cmd, request: "second" }, key.attempt, "observed")).toThrow(
      "stale_review",
    );
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("require a live review and the original position on the active path", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-review-"));
  const db = new Ledger(join(root, "ledger.db"));
  try {
    const { id } = db.submit({ conversation: "a", request: "q", text: "value" });
    const key = db.claim("old")!;
    db.authorize(key, { sdk: "s", file: "s.jsonl" }, "before");
    db.lost(db.get(id)!);
    const review = new Reviews(db, root, {});
    const owner: Parameters<Reviews["open"]>[0] = {};
    const cmd = { id, request: "retry", action: "retry", acceptReplayRisk: true } as const;
    const write = (from: string | null) =>
      writeFileSync(
        join(root, "s.jsonl"),
        [
          { type: "session", id: "s", version: 3 },
          { type: "custom", id: "before", parentId: null, customType: "begin" },
          ...Array.from({ length: 70 }, (_, i) => ({
            type: "message",
            id: "m" + i,
            parentId: i === 0 ? from : "m" + (i - 1),
            message: { role: "user", content: "visible" },
          })),
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
      );
    write("before");
    const expired = await review.open(owner, id);
    expect(expired.canRetry).toBe(true);
    owner.review!.deadline = 0;
    expect(() => review.decide(owner, { ...cmd, token: expired.token })).toThrow("stale_review");
    write(null);
    const off = await review.open(owner, id);
    expect(off.canRetry).toBe(false);
    expect(() => review.decide(owner, { ...cmd, token: off.token })).toThrow("unsafe_retry");
    expect(db.get(id)?.state).toBe("uncertain");
    expect(db.hasWork()).toBe(false);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("bound review work and disclose past approvals across retries", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-prior-"));
  const db = new Ledger(join(root, "ledger.db"));
  try {
    const { id } = db.submit({ conversation: "a", request: "q", text: "pending" });
    const binding = { sdk: "s", file: "s.jsonl" };
    writeFileSync(
      join(root, binding.file),
      [
        JSON.stringify({ type: "session", id: "s", version: 3 }),
        JSON.stringify({ type: "custom", id: "start", parentId: null }),
      ].join("\n") + "\n",
    );
    const key = db.claim("old")!;
    db.authorize(key, binding, "start");
    db.waiting(key, true);
    for (let i = 0; i < 40; i++) db.decide(key, "old" + i, "deny");
    db.lost(db.get(id)!);
    db.resolve(
      { id, request: "reissue", token: "synthetic", action: "retry", acceptReplayRisk: true },
      key.attempt,
      "observed",
    );
    const second = db.claim("new")!;
    db.authorize(second, binding, "start");
    db.waiting(second, true);
    db.decide(second, "latest", "once");
    db.lost(db.get(id)!);
    const reviews = new Reviews(db, root, {});
    const changes = () => db.db.query("SELECT total_changes() AS n").get();
    const before = changes();
    const pending = [reviews.open({}, id), reviews.open({}, id)];
    const third = reviews.open({}, id);
    const [first, other, extra] = await Promise.allSettled([...pending, third]);
    expect(first!.status).toBe("fulfilled");
    expect(other!.status).toBe("fulfilled");
    expect(extra!.status).toBe("rejected");
    if (extra?.status === "rejected") expect(extra.reason.message).toBe("read_busy");
    const data = await reviews.open({}, id);
    expect(data).toMatchObject({ priorDecisionCount: 41, retryCount: 1 });
    expect(data.priorDecisions).toHaveLength(32);
    expect(data.priorDecisions[0]).toMatchObject({ decision: "deny", currentAttempt: false });
    expect(data.priorDecisions.at(-1)).toMatchObject({ decision: "once", currentAttempt: true });
    expect(JSON.stringify(data)).not.toContain(key.attempt);
    expect(db.decision(second.attempt, "old0")).toBeUndefined();
    expect(changes()).toEqual(before);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("reject an altered aside schema before claiming the epoch", () => {
  const root = mkdtempSync(join(tmpdir(), "v5-aside-schema-"));
  try {
    for (const [id, altered] of [
      "CREATE TABLE aside_topics(id TEXT,conversation TEXT,title TEXT,note TEXT,branch INTEGER)",
      "CREATE TABLE aside_topics(id TEXT PRIMARY KEY,conversation TEXT NOT NULL,title TEXT NOT NULL,note TEXT NOT NULL,branch INTEGER NOT NULL)",
      "CREATE TABLE aside_topics(id TEXT PRIMARY KEY,conversation TEXT NOT NULL,title TEXT NOT NULL,note BLOB NOT NULL,branch INTEGER NOT NULL CHECK(branch IN (0,1)))",
      "CREATE VIEW aside_topics AS SELECT 1 id, 2 conversation, 3 title, 4 note, 5 branch",
      "CREATE VIEW model_choices AS SELECT 1 scope, 2 subject, 3 model, 4 effort",
      "CREATE TABLE model_choices(scope TEXT NOT NULL,subject TEXT NOT NULL,model TEXT NOT NULL,effort TEXT,PRIMARY KEY(scope,subject))",
    ].entries()) {
      const file = join(root, id + ".db");
      const prior = new Ledger(file);
      const table = altered.includes("model_choices") ? "model_choices" : "aside_topics";
      prior.db.exec("DROP TABLE " + table);
      prior.close();
      const ready = new Ledger(file);
      expect(ready.db.query("SELECT * FROM " + table).all()).toEqual([]);
      const epoch = ready.epoch;
      ready.db.exec("DROP TABLE " + table + "; " + altered);
      ready.close();
      expect(() => new Ledger(file)).toThrow("unsupported_schema");
      const saved = new Database(file, { readonly: true });
      try { expect(saved.query("SELECT epoch FROM controller").get()).toEqual({ epoch }) }
      finally { saved.close() }
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
});
