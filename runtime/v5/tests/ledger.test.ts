import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
    expect(l.claim("w")!.id).toBe(other.id);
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
