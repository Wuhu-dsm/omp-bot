import { project } from "@omp-bot/omp-adapter/history";
import { beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Ledger } from "../server/ledger.ts";
import { alive, writer, run, until } from "./fixture.ts";
import { seed } from "./archive.ts";
import { attach } from "./host.ts";
import { compileShell, windowCase } from "./shell.ts";
import { collect, corpus, history, readAll, search } from "./transcript.ts";

beforeAll(compileShell, 360000);

const stamp = (file: string) => {
  const s = statSync(file, { bigint: true });
  return [s.dev, s.ino, s.mtimeNs, s.ctimeNs, Bun.SHA256.hash(readFileSync(file), "hex")];
};

test("match ten thousand cold entries before and after deleting offsets", () =>
  run(async lab => {
    const refs = await corpus(lab);
    const entries = await seed(lab, "cold");
    const big = entries[2]!, truth = big.truth!, name = "archive10000";
    expect(truth).toHaveLength(10000);
    expect(new Set(truth.map(row => row[0])).size).toBe(10000);
    const path = join(lab.p.sessions, big.file);
    const journal = () => [...entries, ...refs.rows].map(r => stamp(join(lab.p.sessions, r.file)));
    const before = journal();
    const hint = (await project(lab.p.sessions, big)).hint;
    expect(hint).toBeTruthy();
    const db = new Ledger(lab.p.db);
    try { db.storeHint(big.sdk, hint!); } finally { db.close(); }
    lab.options.idleMs = 1300;
    const walk = async (indexed: boolean) => {
      await lab.start();
      const peer = await lab.connect(), entry = await peer.status();
      expect(entry).toMatchObject({ runnerPid: null, resident: 0, indexHits: 0 });
      const tail = await peer.page(name);
      expect(tail.items.map(r => [r.id, r.role, r.text])).toEqual(truth.slice(-50));
      expect((await peer.status()).indexHits).toBe(indexed ? 1 : 0);
      const page = await collect(peer, "sessions.history", { conversation: name, limit: 100 });
      expect(page.length).toBe(truth.length);
      for (const [index, { id, role, text, version }] of page.entries()) {
        expect([id, role, text]).toEqual(truth[index]!);
        expect(version).toBe(page[0]!.version);
      }
      expect((await search(peer, "line-10000-9999 ", name)).map(r => r.id)).toEqual([truth[9999]![0]]);
      expect((await search(peer, "line-10000-0 ", name)).map(r => r.id)).toEqual([truth[0]![0]]);
      if (indexed) {
        const actual = await windowCase<{ head: string; tail: string; ids: string[]; copied: string[] }>("session-cold", lab.p.root);
        expect(actual.head).toBe(truth[0]![0]);
        expect(actual.tail).toBe(truth.at(-1)![0]);
        expect(actual.ids).toEqual(truth.slice(4939, 5052).map(([id]) => id));
        expect(actual.copied).toEqual(truth.slice(4939, 5052).map(([, , text]) => text.trim()));
      }
      const other = await history(peer, "artifact"), item = other.find(row => row.id === refs.spillEntry)!;
      if (indexed) {
        expect((await readAll(peer, item, 0)).sha256).toBe(refs.spillHash);
        expect((await search(peer, "FINAL_SPILL_CONTENT", "artifact")).map(r => r.id)).toEqual([item.id]);
      } else {
        await expect(readAll(peer, item, 0)).rejects.toThrow("attachment_unavailable");
        await expect(search(peer, "FINAL_SPILL_CONTENT", "artifact")).rejects.toThrow("attachment_unavailable");
        expect(await history(peer, "artifact")).toEqual(other);
        expect(await peer.page(name)).toEqual(tail);
      }
      expect(await peer.status()).toMatchObject({ changes: entry.changes, runnerPid: null, resident: 0, epoch: entry.epoch });
      expect(existsSync(join(lab.p.bot, "runner.instance"))).toBeFalse();
      expect(lab.model.posts).toHaveLength(0);
      expect(journal()).toEqual(before);
      return peer;
    };
    await writer(lab.options, path).hold(async () => { await walk(true); });
    await lab.stopServer();
    const clean = new Ledger(lab.p.db);
    try {
      expect(clean.hint(big)).toBe(hint);
      clean.db.run("DELETE FROM display_offsets");
      expect(clean.hint(big)).toBeUndefined();
    } finally { clean.close(); }
    const spill = join(lab.p.sessions, refs.spillFile);
    unlinkSync(spill);
    const peer = await walk(false);
    expect(existsSync(spill)).toBeFalse();
    const job = await peer.submit("V5_LEASE_COLD", "other");
    await peer.wait(job.id);
    const pid = await lab.runnerPid(peer), after = await peer.status();
    let reads = 0;
    await until(async () => {
      const tail = await peer.page(name);
      expect(tail.items.at(-1)!.id).toBe(truth.at(-1)![0]);
      reads++;
      await Bun.sleep(70);
      return !alive(pid);
    }, 10500, "continuous browsing must not renew the execution lease");
    expect(reads).toBeGreaterThan(1);
    expect(lab.sql("SELECT sdk FROM display_offsets")).toHaveLength(0);
    expect(await peer.status()).toMatchObject({ runnerPid: null, changes: after.changes });
    expect(lab.model.posts).toHaveLength(1);
    expect(journal()).toEqual(before);
  }), 95000);

test("handoff an observed run and respect an independent writer through restart", () =>
  run(async lab => {
    await lab.start();
    const peer = await lab.connect(), second = await lab.connect();
    const seed = await peer.submit("V5_ORIGINAL");
    await peer.wait(seed.id);
    const baseline = await peer.page();
    expect(baseline.items.map(row => row.role)).toEqual(["user", "assistant"]);
    const transfer = await windowCase<{ approval: string; active: string; ids: string[] }>("session-transfer", lab.p.root);
    const runner = await lab.runnerPid(peer);
    expect(await peer.get(transfer.approval)).toMatchObject({ state: "completed" });
    expect(await peer.get(transfer.active)).toMatchObject({ state: "running" });
    expect(alive(runner)).toBeTrue();
    expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "deny" }]);
    expect(existsSync(join(lab.p.workspace, "approval-sentinel.txt"))).toBeFalse();
    expect(lab.model.posts).toHaveLength(4);
    expect(lab.model.posts[2]!.messages.at(-1)).toMatchObject({ role: "tool", content: "Tool call denied by user: bash" });
    lab.model.release("V5_HOLDWINDOW");
    await peer.wait(transfer.active);
    const tail = (await peer.page()).items;
    expect(tail.slice(0, -2).map(row => row.id)).toEqual(transfer.ids);
    expect(tail.slice(0, 2)).toEqual(baseline.items);
    expect(tail.at(-1)!.text).toContain("FINISH_V5_HOLDWINDOW");

    // Replay both the active and pending admissions beyond a small in-memory request cache.
    const first = await peer.submit("V5_HOLDTRANSFER", "queue", "transfer");
    await peer.wait(first.id, "running");
    await until(() => lab.model.posts.length === 5);
    const next = await second.submit("V5_FOLLOW", "queue", "follow");
    expect(next.state).toBe("queued");
    for (let n = 0; n < 66; n++) {
      const { id } = await peer.submit("V5_CANCEL" + n, "queue", "extra_" + n);
      expect(await second.rpc("runs.cancel", { id })).toMatchObject({ state: "cancelled" });
    }
    const other = await second.submit("V5_RECENT", "recent");
    await second.wait(other.id);
    const order = await peer.rpc<{ id: string }[]>("sessions.list");
    expect(order[0]!.id).toBe(other.id);
    expect(await second.submit("V5_HOLDTRANSFER", "queue", "transfer")).toMatchObject({
      duplicate: true, id: first.id, state: "running" });
    expect(await peer.submit("V5_FOLLOW", "queue", "follow")).toMatchObject({
      duplicate: true, id: next.id, state: "queued" });
    await expect(second.submit("V5_CHANGED", "queue", "follow")).rejects.toThrow("request_conflict");
    expect(await peer.rpc("sessions.list")).toEqual(order);
    expect(lab.model.posts).toHaveLength(6);
    lab.model.release("V5_HOLDTRANSFER");
    await second.wait(next.id);
    expect((await peer.page("queue")).items.map(row => row.text)).toEqual([
      "V5_HOLDTRANSFER", "REPLY_V5_HOLDTRANSFER FINISH_V5_HOLDTRANSFER",
      "V5_FOLLOW", "REPLY_V5_FOLLOW FINISH_V5_FOLLOW",
    ]);
    expect(lab.model.posts).toHaveLength(7);
    expect(JSON.stringify(lab.model.posts.at(-1)!.messages)).toContain("FINISH_V5_HOLDTRANSFER");
    const file = join(lab.p.sessions, lab.sql<{ file: string }>("SELECT file FROM conversations WHERE id='a'")[0]!.file);
    await peer.rpc("runner.release");
    await until(() => !alive(runner));
    const lock = writer(lab.options, file), bytes = stamp(file);
    await lab.stopServer();
    await lock.hold(async () => {
      await lab.start();
      const control = await lab.connect(), observer = await attach(lab.options);
      try {
        const before = await control.status();
        const locked = await windowCase<string[]>("session-locked", lab.p.root);
        expect(locked).toEqual(tail.map(row => row.id));
        expect(await observer.rpc("sessions.edit", { conversation: "a", takeover: true })).toEqual({
          conversation: "a", access: "locked" });
        await expect(observer.submit("V5_LOCKED")).rejects.toThrow("read_only");
        expect(await control.status()).toMatchObject({ changes: before.changes, runnerPid: null, resident: 0 });
        expect(stamp(file)).toEqual(bytes);
        expect(lab.model.posts).toHaveLength(7);
      } finally { observer.close(); }
    });
    const resumed = await lab.connect();
    expect(await resumed.submit("V5_HOLDTRANSFER", "queue", "transfer")).toMatchObject({
      id: first.id, state: "completed", duplicate: true });
    expect((await resumed.status()).runnerPid).toBeNull();
    const ids = await windowCase<string[]>("session-resume", lab.p.root);
    const full = (await resumed.page()).items;
    expect(ids).toEqual(full.map(row => row.id));
    expect(full.slice(0, -2)).toEqual(tail);
    expect(full.at(-2)!.text).toBe("V5_RESUMED");
    expect(lab.model.posts).toHaveLength(8);
    expect(lab.model.posts.map(post => post.messages.findLast(row => row.role === "user")!.content)).toEqual([
      "V5_ORIGINAL", "V5_WRITE2", "V5_WRITE2", "V5_HOLDWINDOW", "V5_HOLDTRANSFER", "V5_RECENT",
      "V5_FOLLOW", "V5_RESUMED",
    ].map(text => [{ type: "text", text }]));
    const pid = await lab.runnerPid(resumed);
    expect(pid).not.toBe(runner);
    const service = await attach(lab.options);
    try { await service.rpc("service.stop"); } finally { service.close(); }
    await until(() => !alive(pid) && !existsSync(lab.p.api) && !existsSync(lab.p.internal));
    expect(lock.locked()).toBeFalse();
    expect(lab.model.posts).toHaveLength(8);
  }), 105000);
