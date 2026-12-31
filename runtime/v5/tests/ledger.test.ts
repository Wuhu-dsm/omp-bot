import { Delivery } from "../server/delivery.ts";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../server/ledger.ts";

const a = { conversation: "alpha", request: "r1", text: "one" };
const b = { conversation: "alpha", request: "r2", text: "two" };
const c = { conversation: "beta", request: "r3", text: "three" };
const binding = { sdk: "s1", file: "s1.jsonl" };

function trial(fn: (l: Ledger, restart: () => Ledger) => void) {
  const temp = mkdtempSync(join(tmpdir(), "v5-ledger-"));
  const path = join(temp, "tasks.db");
  let ledger = new Ledger(path);
  try {
    fn(ledger, () => {
      ledger.close();
      return (ledger = new Ledger(path));
    });
  } finally {
    ledger.close();
    rmSync(temp, { recursive: true, force: true });
  }
}

test("recover FIFO before admitting later work", () =>
  trial((l, restart) => {
    const first = l.submit(a);
    for (let i = 0; i < 20; i++) {
      l = restart();
      expect(l.submit(a)).toMatchObject({ id: first.id, duplicate: true });
    }
    const second = l.submit(b),
      other = l.submit(c);
    const k = l.claim("w1")!;
    expect(k.id).toBe(first.id);
    l = restart();
    l.lost(l.get(k.id)!);
    const next = l.claim("w2")!;
    expect(next.id).toBe(first.id);
    expect(next.attempt).not.toBe(k.attempt);
    expect(l.authorize(k, binding)).toBe(false);
    expect(l.authorize(next, binding)).toBe(true);
    expect(l.claim("w2")!.id).toBe(other.id);
    expect(l.claim("w2")).toBeNull();
    l.finish(next, { state: "completed", receipt: "entry" });
    expect(l.claim("w2")!.id).toBe(second.id);
  }));

test("deduplicate and fence transitions", () =>
  trial((l, restart) => {
    const r = l.submit(a);
    expect(() => l.submit({ ...a, text: "changed" })).toThrow("request_conflict");
    expect(() => l.submit({ ...a, conversation: "other" })).toThrow("request_conflict");
    const k = l.claim("worker")!;
    expect(l.authorize(k, binding)).toBe(true);
    expect(l.finish({ ...k, attempt: "obsolete" }, { state: "failed" })).toBe(false);
    expect(() => l.finish(k, { state: "completed" })).toThrow("missing_receipt");
    l.waiting(k, true);
    expect(l.decide(k, "q", "deny")).toBe(true);
    expect(l.decide(k, "q", "once")).toBe(false);
    l = restart();
    expect(l.decision(k.attempt, "q")).toBe("deny");
    expect(l.finish(k, { state: "completed", receipt: "entry" })).toBe(true);
    expect(l.finish(k, { state: "failed" })).toBe(false);
    expect(l.get(r.id)).toMatchObject({ state: "completed", input: null });
    expect(l.submit(a).id).toBe(r.id);
  }));

test("preserve cancellation and quarantine uncertain runs", () =>
  trial((l, restart) => {
    const first = l.submit(a);
    const key = l.claim("w")!;
    l.authorize(key, binding);
    l.cancel(first.id);
    const cancelled = l.submit(c);
    l.cancel(cancelled.id);
    l = restart();
    expect(l.get(first.id)!.state).toBe("cancelling");
    expect(l.get(cancelled.id)!.state).toBe("cancelled");
    l.lost(l.get(first.id)!);
    expect(l.get(first.id)).toMatchObject({ state: "uncertain", input: a.text });
    l.submit(b);
    expect(l.claim("w")).toBeNull();
    const other = l.submit({ ...c, request: "r4" });
    const attempt = l.claim("w")!;
    expect(attempt.id).toBe(other.id);
    expect(l.authorize(attempt, { sdk: "s2", file: "s2.jsonl" })).toBe(true);
    expect(l.cancel(other.id)?.state).toBe("cancelling");
    expect(l.finish(attempt, { state: "cancelled" })).toBe(true);
    const summary = l.list().find(row => row.id === other.id);
    expect(summary?.state).toBe("cancelled");
    expect(summary).not.toHaveProperty("summaryState");
  }));

test("no acknowledgement on failed commit", () =>
  trial((l, restart) => {
    // Both inserts succeed. The missing deferred parent makes COMMIT itself fail.
    l.db.exec(`CREATE TABLE receipt_guard(id INTEGER PRIMARY KEY);
    CREATE TABLE blocked(id INTEGER REFERENCES receipt_guard(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER fail AFTER INSERT ON runs BEGIN INSERT INTO blocked VALUES(1); END;`);
    expect(() => l.submit(a)).toThrow(/FOREIGN KEY/i);
    l = restart();
    expect(l.hasWork()).toBe(false);
    expect(l.db.query("SELECT id FROM conversations").all()).toHaveLength(0);
  }));

function legacy(check: (file: string, old: Database) => void) {
  const root = mkdtempSync(join(tmpdir(), "v5-upgrade-"));
  const file = join(root, "tasks.db");
  const old = new Database(file, { create: true, strict: true });
  try {
    old.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE controller(id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL);
      CREATE TABLE conversations(id TEXT PRIMARY KEY, sdk TEXT UNIQUE, file TEXT UNIQUE);
      CREATE TABLE display_offsets(sdk TEXT PRIMARY KEY REFERENCES conversations(sdk), hint TEXT NOT NULL);
      CREATE TABLE runs(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, request TEXT NOT NULL UNIQUE,
        digest TEXT NOT NULL, input TEXT, conversation TEXT NOT NULL REFERENCES conversations(id), state TEXT NOT NULL,
        worker TEXT, attempt TEXT UNIQUE, receipt TEXT, reason TEXT, kind TEXT NOT NULL DEFAULT 'prompt',
        checkpoint TEXT, retryVersion TEXT);
      CREATE TABLE decisions(call TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), attempt TEXT NOT NULL,
        decision TEXT NOT NULL, epoch INTEGER NOT NULL, decided INTEGER NOT NULL);
      CREATE TABLE resolutions(request TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), attempt TEXT NOT NULL UNIQUE,
        action TEXT NOT NULL, reason TEXT, epoch INTEGER NOT NULL, decided INTEGER NOT NULL);
      INSERT INTO controller VALUES(1,7);
      INSERT INTO conversations VALUES('alpha','s1','s1.jsonl'), ('beta',NULL,NULL);
      INSERT INTO display_offsets VALUES('s1','old');
      INSERT INTO runs(id,request,digest,input,conversation,state,attempt) VALUES
        ('u','q1','d1','inspect','alpha','uncertain','current'),
        ('q','q2','d2','wait','alpha','queued',NULL),
        ('f','q3','d3','failed','beta','failed','prior');
      INSERT INTO decisions VALUES('tool','u','current','once',7,1);
      INSERT INTO resolutions VALUES('retry','u','previous','retry','lost',6,2);`);
    check(file, old);
  } finally {
    old.close();
    rmSync(root, { recursive: true, force: true });
  }
}

test("upgrade and reopen a populated unversioned ledger", () =>
  legacy((file) => {
    let ledger = new Ledger(file);
    try {
      const backup = file + ".pre-v1";
      expect(statSync(backup).mode & 0o777).toBe(0o600);
      const copy = new Database(backup, { readonly: true });
      try {
        expect(copy.query("PRAGMA user_version").get()).toEqual({ user_version: 0 });
        expect(copy.query("SELECT epoch FROM controller").get()).toEqual({ epoch: 7 });
        expect(copy.query("SELECT input FROM runs ORDER BY seq").all()).toEqual([
          { input: "inspect" }, { input: "wait" }, { input: "failed" },
        ]);
      } finally {
        copy.close();
      }
      const saved = readFileSync(backup);
      ledger.db.exec("DROP TABLE display_offsets");
      ledger.close();
      ledger = new Ledger(file);
      expect(readFileSync(backup)).toEqual(saved);
      expect(ledger.epoch).toBe(9);
      expect(ledger.hint(binding)).toBeUndefined();
      expect(ledger.db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 });
      expect(ledger.binding("alpha")).toEqual(binding);
      expect(ledger.decision("current", "tool")).toBe("once");
      expect(ledger.audit("u", "current")).toMatchObject({ retryCount: 1, priorDecisionCount: 1 });
      expect(ledger.get("u")).toMatchObject({ attempt: "current", state: "uncertain", input: "inspect" });
      expect(ledger.get("f")?.input).toBe("failed");
      expect(ledger.runs({})).toHaveLength(3);
      expect(ledger.claim("worker")).toBeNull();
      ledger.resolve({ id: "u", request: "checked", token: "checked", action: "confirm" }, "current", "");
      expect(ledger.claim("worker")).toMatchObject({ id: "q", input: "wait", binding });
    } finally {
      ledger.close();
    }
  }));

test("roll back schema and work on interrupted upgrade", () =>
  legacy((file, old) => {
    old.exec(`CREATE TRIGGER stop BEFORE UPDATE ON controller BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
    const schema = () => old.query("SELECT type,name,sql FROM sqlite_schema ORDER BY name").all();
    const before = schema();
    expect(() => new Ledger(file)).toThrow("interrupted");
    expect(schema()).toEqual(before);
    expect(old.query("PRAGMA user_version").get()).toEqual({ user_version: 0 });
    expect(old.query("SELECT epoch FROM controller").get()).toEqual({ epoch: 7 });
    old.exec("DROP TRIGGER stop");
    const db = new Ledger(file);
    try {
      expect(db.epoch).toBe(8);
      expect(db.get("u")).toMatchObject({ input: "inspect", state: "uncertain", attempt: "current" });
      expect(db.decision("current", "tool")).toBe("once");
    } finally {
      db.close();
    }
  }));

test("refuse future and unrelated storage before writing", () => {
  const root = mkdtempSync(join(tmpdir(), "v5-unknown-"));
  try {
    for (const version of [0, 1, 99]) {
      const file = join(root, version + ".db");
      const whole = new Database(file);
      whole.exec(`CREATE TABLE personal(id INTEGER); INSERT INTO personal VALUES(9); PRAGMA user_version=${version};`);
      whole.close();
      const before = readFileSync(file);
      expect(() => new Ledger(file)).toThrow("unsupported_schema");
      expect(readFileSync(file)).toEqual(before);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wait for the prior writer and back up its committed work", () =>
  legacy((file, old) => {
    old.exec("BEGIN IMMEDIATE; UPDATE runs SET input='changed' WHERE id='q'");
    expect(() => new Ledger(file)).toThrow(/locked|busy/i);
    old.exec("COMMIT");
    const db = new Ledger(file);
    try {
      expect(db.get("q")?.input).toBe("changed");
      const backup = new Database(file + ".pre-v1", { readonly: true });
      try {
        expect(backup.query("SELECT input FROM runs WHERE id='q'").get()).toEqual({ input: "changed" });
      } finally {
        backup.close();
      }
    } finally {
      db.close();
    }
  }));

test("forget only failed payloads without releasing idempotency keys", () =>
  trial((l, restart) => {
    const first = l.submit(a);
    const before = Date.now();
    l.finish(l.claim("worker")!, { state: "failed" });
    const expiry = l.db.query<{ inputExpiresAt: number }, []>("SELECT inputExpiresAt FROM runs").get()!;
    expect(expiry.inputExpiresAt).toBeGreaterThanOrEqual(before + 7 * 86400000);
    expect(expiry.inputExpiresAt).toBeLessThanOrEqual(Date.now() + 7 * 86400000);
    const second = l.submit(b);
    const key = l.claim("worker")!;
    l.authorize(key, binding);
    expect(l.forget(key.id)).toEqual({ cleared: false });
    l.lost(l.get(key.id)!);
    const third = l.submit(c);
    expect(l.forget(second.id)).toEqual({ cleared: false });
    expect(l.forget(third.id)).toEqual({ cleared: false });
    expect(l.forget(first.id)).toEqual({ cleared: true });
    l = restart();
    expect(l.forget(first.id)).toEqual({ cleared: false });
    expect(l.get(first.id)).toMatchObject({ state: "failed", input: null });
    expect(l.get(second.id)).toMatchObject({ state: "uncertain", input: b.text });
    expect(l.get(third.id)).toMatchObject({ state: "queued", input: c.text });
    expect(l.submit(a)).toMatchObject({ id: first.id, duplicate: true });
    expect(() => l.submit({ ...a, text: "other" })).toThrow("request_conflict");
  }));

test("expire failed payloads at startup and while open", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-expire-"));
  const file = join(root, "tasks.db");
  let db = new Ledger(file);
  try {
    const old = db.submit(a);
    db.finish(db.claim("w")!, { state: "failed" });
    const recent = db.submit(b);
    db.finish(db.claim("w")!, { state: "failed" });
    const pending = db.submit(c);
    db.finish(db.claim("w")!, { state: "uncertain" });
    db.db.run("UPDATE runs SET inputExpiresAt=1 WHERE id=?", [old.id]);
    db.db.run("UPDATE runs SET inputExpiresAt=? WHERE id=?", [Date.now() + 500, recent.id]);
    db.close();
    db = new Ledger(file);
    expect(db.get(old.id)?.input).toBeNull();
    expect(db.get(recent.id)?.input).toBe(b.text);
    const deadline = performance.now() + 4000;
    while (db.get(recent.id)?.input && performance.now() < deadline) await Bun.sleep(20);
    expect(db.get(recent.id)?.input).toBeNull();
    expect(db.get(pending.id)?.input).toBe(c.text);
    expect(db.submit(a)).toMatchObject({ id: old.id, duplicate: true });
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("page a stable conversation order across writes and reopen", () => {
  trial((l, restart) => {
    const completed = l.submit(a);
    const key = l.claim("writer")!;
    expect(l.authorize(key, binding)).toBe(true);
    expect(l.finish(key, { state: "completed", receipt: "entry" })).toBe(true);
    const withdrawn = l.submit({ ...b, mode: "followUp" });
    const names = Array.from({ length: 1003 }, (_, i) => "c" + i);
    const ids = new Map<string, string>([[a.conversation, withdrawn.id]]);
    l.db.transaction(() => {
      for (const name of [...names, "c10", "c80"])
        ids.set(name, l.submit({ conversation: name, request: crypto.randomUUID(), text: "same" }).id);
    })();
    const expected = ["c80", "c10", ...names.reverse().filter((n) => n !== "c10" && n !== "c80"), a.conversation];
    const changes = () => l.db.query("SELECT total_changes() AS n").get();
    const before = changes();
    const first = l.page({ limit: 63 });
    expect(first.revision).toBe(1007);
    expect(first.items).toHaveLength(63);
    expect(l.list()).toEqual(first.items.slice(0, 32));
    expect(changes()).toEqual(before);
    l.submit({ conversation: "c11", request: "move", text: "new" });
    l.submit({ conversation: "c1002", request: "seen", text: "new" });
    l.submit({ conversation: "fresh", request: "fresh", text: "new" });
    l.cancel(ids.get("c12")!);
    l.cancel(withdrawn.id);
    l = restart();
    const prior = changes();
    const rows = [...first.items];
    let cursor = first.next;
    while (cursor && rows.length <= expected.length) {
      const page = l.page({ cursor, limit: 73 });
      expect(page.revision).toBe(1007);
      expect(page.items.length).toBeGreaterThan(0);
      rows.push(...page.items);
      cursor = page.next;
    }
    expect(cursor).toBeNull();
    expect(rows.map((row) => row.conversation)).toEqual(expected);
    expect(rows.map((row) => row.id)).toEqual(expected.map((name) => ids.get(name)!));
    expect(rows.find((row) => row.conversation === "c12")).not.toHaveProperty("summaryState");
    expect(rows.find((row) => row.conversation === "c12")?.state).toBe("cancelled");
    expect(rows.at(-1)).toMatchObject({
      id: withdrawn.id, seq: withdrawn.seq, state: "cancelled", summaryState: "completed",
    });
    expect(l.get(withdrawn.id)?.state).toBe("cancelled");
    expect(l.get(completed.id)?.state).toBe("completed");
    expect(l.page({ limit: 3 }).items.map((row) => row.conversation)).toEqual(["fresh", "c1002", "c11"]);
    expect(changes()).toEqual(prior);
  });

  for (const adopted of [true, false]) {
    trial((l, restart) => {
      const first = l.submit(a), owner = l.claim("writer")!;
      expect(owner.id).toBe(first.id);
      expect(l.authorize(owner, binding)).toBe(true);
      const followUp = l.submit({ ...b, mode: "followUp" });
      const steer = l.submit({ ...b, request: "steer", mode: "steer" });
      const delivery = new Delivery(l);
      expect(delivery.claim(steer, "writer")).toMatchObject({ parent: { id: owner.id, attempt: owner.attempt } });
      const withdrawn = l.submit({ ...b, request: "withdrawn", mode: "followUp" });
      delivery.remove(withdrawn);
      expect(l.finish(owner, { state: "completed", receipt: "parent-receipt", joined: adopted ? [steer.id] : undefined })).toBe(true);
      const expected = adopted ? "failed" : "uncertain";
      if (adopted) {
        const attempt = l.claim("writer")!;
        expect(attempt.id).toBe(followUp.id);
        expect(l.authorize(attempt, binding)).toBe(true);
        expect(delivery.sidebarSummary(a.conversation)).toEqual({ id: withdrawn.id, state: "running" });
        expect(l.finish(attempt, { state: "failed", reason: "request_failed" })).toBe(true);
      } else {
        expect(l.claim("writer")).toBeNull();
        expect(l.get(followUp.id)?.state).toBe("queued");
      }
      expect(delivery.sidebarSummary(a.conversation)).toEqual({ id: withdrawn.id, state: expected });
      l = restart();
      expect(l.page({}).items).toEqual([{
        id: withdrawn.id, conversation: a.conversation, seq: withdrawn.seq, state: "cancelled", summaryState: expected,
      }]);
      expect(l.get(steer.id)).toMatchObject({ state: adopted ? "completed" : "uncertain", worker: owner.attempt });
      expect(l.get(withdrawn.id)?.state).toBe("cancelled");
    });
  }
});

test("reject damaged or foreign conversation cursors", () =>
  trial((l) => {
    expect(l.page({})).toEqual({ items: [], next: null, revision: 0 });
    l.submit(a);
    l.submit(c);
    expect(l.page({ limit: 2 }).next).toBeNull();
    const first = l.page({ limit: 1 });
    expect(first.next).toBeString();
    for (const cursor of ["invalid", first.next + "0", "", "9.2.1"])
      expect(() => l.page({ cursor })).toThrow("stale_cursor");
    trial((other) => {
      other.submit(a);
      other.submit(c);
      expect(() => other.page({ cursor: first.next! })).toThrow("stale_cursor");
    });
  }));

test("recover a public task by request after restart", () =>
  trial((db, restart) => {
    expect(db.lookup(a.request)).toBeNull();
    const { id } = db.submit(a);
    db.claim("worker");
    db = restart();
    expect(db.lookup(a.request)).toEqual({ id, conversation: "alpha", seq: 1, state: "preparing", reason: null });
    expect(db.lookup(id)).toBeNull();
  }));

test("refuse an incomplete stamped ledger without claiming its epoch", () => {
  const root = mkdtempSync(join(tmpdir(), "v5-schema-"));
  const file = join(root, "tasks.db");
  try {
    const first = new Ledger(file);
    first.submit(a);
    first.db.exec("DROP TABLE decisions");
    first.close();
    expect(() => new Ledger(file)).toThrow("unsupported_schema");
    const inspect = new Database(file, { readonly: true });
    try {
      expect(inspect.query("SELECT epoch FROM controller").get()).toEqual({ epoch: 1 });
      expect(inspect.query("SELECT input FROM runs").get()).toEqual({ input: a.text });
    } finally {
      inspect.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("isolate queued edits from retries and stale completions after reopen", () =>
  trial((l, restart) => {
    const time = Date.now;
    Date.now = () => 1730000000000;
    try {
      const failed = l.submit({ ...a, taskModel: "secondary" });
      const first = l.claim("w")!;
      expect(first.taskModel).toBe("secondary");
      l.finish(first, { state: "failed" });
      const twin = { ...b, text: a.text, mode: "followUp" as const };
      const queued = l.submit({ ...twin, taskModel: "another-target" });
      const neighbor = l.submit({ ...twin, request: "another" });
      expect(queued.id).not.toBe(neighbor.id);
      l = restart();
      const queue = new Delivery(l);
      expect(queue.list("alpha").items.map(x => x.id)).toEqual([queued.id, neighbor.id]);
      const change = { conversation: "alpha", id: queued.id, request: "edit", text: "changed" };
      queue.edit(change);
      queue.edit(change);
      expect(() => queue.edit({ ...change, text: "wrong" })).toThrow("request_conflict");
      expect(() => queue.edit({ ...change, conversation: "beta" })).toThrow("not_found");
      const retry = { conversation: "alpha", request: "again", id: failed.id };
      expect(() => queue.retry({ ...retry, conversation: "beta" })).toThrow("unsafe_retry");
      const accepted = queue.retry(retry);
      expect(queue.retry(retry)).toMatchObject({ id: accepted.id, duplicate: true });
      expect(l.finish(first, { state: "completed", receipt: "late" })).toBe(false);
      expect(queue.list("alpha").items.map(x => x.text)).toEqual(["changed", "one"]);
      const head = l.claim("w")!;
      expect(head).toMatchObject({ id: queued.id, taskModel: "another-target" });
      const payload = l.get(accepted.id)?.input;
      expect(payload).toBeInstanceOf(Uint8Array);
      expect(JSON.parse(Buffer.from(payload!).toString())).toMatchObject({ taskModel: "secondary" });
      l.finish(head, { state: "uncertain" });
      expect(l.claim("w")).toBeNull();
      expect(() => queue.retry({ ...retry, request: "unsafe", id: queued.id })).toThrow("unsafe_retry");
      l.forget(failed.id);
      expect(() => queue.retry({ ...retry, request: "new" })).toThrow("unsafe_retry");
    } finally { Date.now = time }
  }));

test("requeue a steer only when its owner confirms non-delivery", () => {
  for (const live of [true, false]) trial((l, restart) => {
    l.submit(a);
    const owner = l.claim("worker")!;
    expect(l.authorize(owner, binding)).toBe(true);
    const child = l.submit({ ...b, mode: "steer" });
    const bound = new Delivery(l).claim(child, "worker")!;
    expect(bound.parent).toEqual({ id: owner.id, attempt: owner.attempt });
    expect(l.claim("worker")).toBeNull();
    const observed: string[][] = [];
    const committed = (ids: string[]) => {
      expect(l.db.inTransaction).toBe(false);
      observed.push(ids);
    };
    if (live) {
      l.finish(owner, { state: "completed", receipt: "main", joined: [] }, committed);
      const next = l.claim("worker")!;
      expect(next).toMatchObject({ id: child.id, input: b.text });
      expect(next.attempt).not.toBe(bound.attempt);
    } else {
      l = restart();
      l.lost(l.get(owner.id)!, { state: "completed", receipt: "main" }, committed);
      expect(l.get(child.id)).toMatchObject({ state: "uncertain", input: b.text, receipt: null });
      expect(l.claim("worker")).toBeNull();
    }
    expect(l.finish(owner, { state: "completed", receipt: "late" }, committed)).toBe(false);
    expect(observed).toEqual([[owner.id, child.id]]);
  });
});

test("reject repeated retries after a newer turn and fence branch versions", () =>
  trial((l, restart) => {
    const queue = new Delivery(l);
    const first = l.submit(a);
    l.failBeforeDispatch();
    l.submit(b);
    const next = l.claim("w")!;
    l.authorize(next, binding);
    l.finish(next, { state: "completed", receipt: "one" });
    expect(() => queue.retry({ conversation: a.conversation, request: "old", id: first.id })).toThrow("unsafe_retry");
    const fresh = (value: string) => { if (value !== "latest") throw Error("stale_version"); };
    l.submit({ conversation: "alpha", request: "branch", target: "x", version: "latest" }, fresh);
    const start = l.claim("w")!;
    l.authorize(start, binding);
    l.finish(start, { state: "completed", receipt: "branch" });
    const failure = l.submit({ ...b, request: "new", version: "latest" }, fresh);
    l.failBeforeDispatch();
    const command = { conversation: a.conversation, request: "manual", id: failure.id };
    expect(() => queue.retry(command, fresh)).toThrow("version_required");
    expect(() => queue.retry({ ...command, version: "stale" }, fresh)).toThrow("stale_version");
    const retry = queue.retry({ ...command, version: "latest" }, fresh);
    l = restart();
    const recovered = new Delivery(l);
    expect(() => recovered.retry({ ...command, request: "twice", version: "latest" }, fresh)).toThrow("unsafe_retry");
    expect(recovered.retry({ ...command, version: "latest" }, fresh)).toMatchObject({ duplicate: true, id: retry.id });
    const active = l.claim("w")!;
    l.authorize(active, binding);
    const changed = () => { throw Error("stale_version") };
    const input = { ...a, request: "during", mode: "followUp" as const, version: "latest" };
    expect(() => recovered.add({ ...input, version: "earlier" }, changed)).toThrow("stale_version");
    expect(recovered.add(input, changed).duplicate).toBe(false);
  }));

test("fence delayed attempts and deduplicate earlier admissions across recovery", () =>
  trial((ledger, restart) => {
    const first = ledger.submit(a), second = ledger.submit(b);
    const stale = ledger.claim("closed-window")!;
    for (let i = 0; i < 65; i++) {
      ledger.submit({ ...a, request: "other-" + i });
    }
    const sequence = () => ledger.db.query("SELECT seq,id,conversation FROM runs ORDER BY seq").all();
    const initial = sequence();
    ledger = restart();
    ledger.lost(ledger.get(first.id)!);
    const live = ledger.claim("owner")!;
    expect(live.id).toBe(first.id);
    expect(live.attempt).not.toBe(stale.attempt);
    expect(ledger.authorize(stale, binding)).toBeFalse();
    expect(ledger.authorize(live, binding)).toBeTrue();
    ledger.waiting(live, true);
    expect(ledger.decide(stale, "call", "once")).toBeFalse();
    expect(ledger.decide(live, "call", "deny")).toBeTrue();
    expect(ledger.decide(live, "call", "once")).toBeFalse();
    expect(ledger.finish(stale, { state: "completed", receipt: "unrelated" })).toBeFalse();
    expect(ledger.submit(a)).toMatchObject({ id: first.id, duplicate: true, state: "waiting" });
    expect(ledger.submit(b)).toMatchObject({ id: second.id, duplicate: true, state: "queued" });
    expect(() => ledger.submit({ ...b, text: "late replacement" })).toThrow("request_conflict");
    expect(sequence()).toEqual(initial);
    ledger = restart();
    ledger.lost(ledger.get(first.id)!);
    expect(ledger.decision(live.attempt, "call")).toBe("deny");
    expect(ledger.get(first.id)).toMatchObject({ state: "uncertain", attempt: live.attempt });
    expect(ledger.finish(live, { state: "failed" })).toBeFalse();
    expect(ledger.claim("another-window")).toBeNull();
    expect(sequence()).toEqual(initial);
  }));
