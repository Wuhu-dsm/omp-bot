// macOS-only endurance and contention measurements, separate from timing-sensitive unit tests.
// Arguments: active batches, cadence (seconds), hot idle intervals, post-release intervals, disconnected intervals.
import { strict as assert } from "node:assert";
import { statSync } from "node:fs";
import { join } from "node:path";
import { Ledger } from "../server/ledger.ts";
import { project } from "@omp-bot/omp-adapter/history";
import { seed, burst } from "./archive.ts";
import { run, alive, until, type Peer } from "./fixture.ts";
import { footprint } from "./footprint.ts";
import type { Page } from "./transcript.ts";

const compareOrder = process.argv[2] === "order";
if (process.argv[2] === "burst" || compareOrder) {
  const count = Number(process.argv[3] ?? 40);
  assert(Number.isSafeInteger(count) && count >= 2 && count <= 100);
  await run(async (lab) => {
    const files = await seed(lab);
    const large = files[2]!;
    const hint = (await project(lab.p.sessions, large)).hint;
    assert(hint);
    const samples = [];
    // Each block of eight contains all four conditions in mirrored order.
    if (compareOrder) assert.equal(count % 2, 0);
    for (let n = 0; n < count * (compareOrder ? 4 : 2); n++) {
      const snapshotFirst = compareOrder && (n % 8 < 2 || n % 8 >= 6);
      const useIndex = n % 4 === 1 || n % 4 === 2;
      const db = new Ledger(lab.p.db);
      try {
        db.db.run("DELETE FROM display_offsets");
        if (useIndex) db.storeHint(large.sdk, hint);
      } finally {
        db.close();
      }
      await lab.start();
      const client = await lab.connect();
      const before = await client.status();
      const elapsed = await burst(client, snapshotFirst);
      const after = await client.status();
      assert.equal(before.changes, after.changes);
      assert.equal(after.indexHits, useIndex ? 1 : 0);
      assert.equal(after.runnerPid, null);
      assert.equal(lab.model.posts.length, 0);
      samples.push({ useIndex, snapshotFirst, ...elapsed });
      client.close();
      await lab.stopServer();
    }
    console.log(
      JSON.stringify({ samples, bytes: large.bytes, bun: Bun.version, platform: process.platform }),
    );
  });
  process.exit(0);
}

if (process.platform !== "darwin") throw Error("requires macOS physical-footprint accounting");
const rounds = Number(process.argv[2] ?? 480);
const period = Number(process.argv[3] ?? 15) * 1000;
const idle = Number(process.argv[4] ?? 40);
const released = Number(process.argv[5] ?? 20);
const detached = Number(process.argv[6] ?? released);
assert([rounds, period, idle, released, detached].every(Number.isSafeInteger));
assert(rounds >= 16 && rounds <= 10000 && period >= 1000 && period <= 60000);
assert(idle >= 4 && released >= 2 && detached >= 2);
const time = () => performance.now();
const emit = (value: object) => console.log(JSON.stringify(value));
const archive = "archive10000";

async function snapshots(reader: Peer, n: number, finished?: () => boolean) {
  const times: number[] = [];
  for (let j = 0; j < n && !finished?.(); j++) {
    const length = j % 2 ? 100 : 10000;
    const start = time();
    const data = await reader.page("archive" + length);
    times.push(time() - start);
    assert.equal(data.items.length, 50);
    assert(data.items[0]!.text.startsWith("line-" + length + "-" + (length - 50) + " "));
    assert(data.items[49]!.text.startsWith("line-" + length + "-" + (length - 1) + " "));
  }
  return times;
}

await run(async (lab) => {
  const idleMs = (idle + 0.5) * period;
  lab.options.idleMs = Math.max(idleMs, 10000);
  await seed(lab);
  await lab.start();
  const peer = await lab.connect(),
    reader = await lab.connect(),
    finder = await lab.connect();
  const service = await peer.status(),
    server = service.pid;
  const baseline = await footprint(lab, [server], 0.5);
  const started = time(),
    zero = Date.now();
  emit({
    phase: "start",
    bun: Bun.version,
    arch: process.arch,
    platform: process.platform,
    rounds,
    period,
    idle,
    idleMs: lab.options.idleMs,
    released,
    detached,
    baseline,
    utc: new Date(zero).toISOString(),
  });
  let worker = 0,
    completed = 0,
    lastJob = 0;
  let stable: { id: string; file: string; sdk: string }[] = [];
  const targets = () =>
    lab.sql<{ id: string; file: string; sdk: string }>(
      "SELECT id,file,sdk FROM conversations WHERE id GLOB 'room*' ORDER BY id",
    );
  const once = async (phase: "active" | "idle" | "released", n: number) => {
    const start = time();
    const before = await reader.status();
    const a = await snapshots(reader, 25);
    const stamp = time();
    const pages = finder
      .rpc<Page>("sessions.history", { conversation: archive, limit: 73 })
      .then((page) => {
        const ms = time() - stamp;
        assert(page.next && page.items.length === 73 && page.items[0]!.text.startsWith("line-10000-9927 "));
        return ms;
      });
    const needle = "line-10000-" + (n % 91) + " ";
    const stampSearch = time();
    const search = finder
      .rpc<Page>("sessions.search", { conversation: archive, query: needle })
      .then((page) => {
        const ms = time() - stampSearch;
        assert.equal(page.items.length, 1);
        assert(page.items[0]!.text.startsWith(needle));
        return ms;
      });
    let finished = false;
    const heavy = Promise.all([search, pages]).then((results) => {
      finished = true;
      return results;
    });
    // Time only reads started before both outstanding requests have finished.
    const b = await snapshots(reader, 500, () => finished);
    const [searchMs, pageMs] = await heavy;
    const after = await reader.status();
    assert.equal(after.changes, before.changes);
    assert.equal(after.pid, server);
    let turnMs: number | undefined;
    const overlap: number[] = [],
      updatedReads: number[] = [];
    if (phase === "active") {
      const lap = Math.trunc(n / 16);
      const at = time();
      const jobs = Promise.all(
        Array.from({ length: 4 }, async (_, i) => {
          const slot = (n * 4 + i) % 64,
            name = "room" + slot;
          const tag = "V5_SOAK" + lap + "ROOM" + slot;
          const task = await peer.submit(tag, name);
          await peer.wait(task.id);
          const requested = time();
          const snapshot = await peer.page(name);
          updatedReads[i] = time() - requested;
          assert.equal(snapshot.items.length, Math.min(50, 2 * (lap + 1)));
          assert(snapshot.items.at(-1)!.text.includes("FINISH_" + tag));
          if (lap)
            assert(snapshot.items.at(-3)!.text.includes("FINISH_V5_SOAK" + (lap - 1) + "ROOM" + slot));
        }),
      );
      let settled = false;
      const submitted = jobs.finally(() => {
        settled = true;
      });
      await Promise.all([
        submitted,
        snapshots(reader, 50, () => settled).then((xs) => {
          overlap.push(...xs);
        }),
      ]);
      turnMs = time() - at;
      lastJob = time();
      assert.equal(lab.model.posts.length, 4);
      lab.model.posts.length = 0;
      completed += 4;
      if (!worker) worker = await lab.runnerPid(peer);
      if (n === 15) stable = targets();
      if (n >= 15 && n % 16 === 15) {
        assert.equal(stable.length, 64);
        assert.deepEqual(targets(), stable);
      }
    } else assert.equal(lab.model.posts.length, 0);
    const state = await peer.status();
    const live = phase !== "released";
    assert.equal(state.pid, server);
    assert.equal(state.runnerPid, live ? worker : null);
    assert.equal(state.resident, live ? 4 : 0);
    assert.equal(
      lab.sql<{ n: number }>(
        "SELECT count(*) AS n FROM runs WHERE state='completed' " +
          "AND receipt IS NOT NULL AND input IS NULL AND checkpoint IS NULL",
      )[0]!.n,
      completed,
    );
    peer.frames.length = reader.frames.length = finder.frames.length = 0;
    const samples = await footprint(lab, live ? [server, worker] : [server], 0, 3);
    const totalHistory = targets().reduce((sum, b) => sum + statSync(join(lab.p.sessions, b.file)).size, 0);
    emit({
      phase,
      n,
      completed,
      elapsedMs: time() - started,
      wallMs: Date.now() - zero,
      afterWorkMs: time() - lastJob,
      sampleMs: time() - start,
      totalHistory,
      samples,
      resident: state.resident,
      searchMs,
      pageMs,
      turnMs,
      quietReads: a,
      queryReads: b,
      turnReads: overlap,
      updatedReads,
    });
    const remaining = period - (time() - start);
    if (remaining > 0) await Bun.sleep(remaining);
  };
  for (let i = 0; i < rounds; i++) await once("active", i);
  for (let i = 0; i < idle; i++) await once("idle", i);
  await until(
    async () => !alive(worker) && (await peer.status()).runnerPid === null,
    Math.max(20000, period * 2),
    "natural idle release",
  );
  const releasedMs = time() - lastJob;
  for (let i = 0; i < released; i++) await once("released", i);

  const changes = (await peer.status()).changes;
  for (const client of [peer, reader, finder]) client.close();
  for (let n = 0; n < detached; n++) {
    const tick = time();
    assert(alive(server) && !alive(worker));
    const samples = await footprint(lab, [server], 0, 3);
    emit({
      phase: "detached",
      n,
      completed,
      samples,
      elapsedMs: time() - started,
      wallMs: Date.now() - zero,
    });
    await Bun.sleep(Math.max(0, period - (time() - tick)));
  }
  const reconnect = time();
  const fresh = await lab.connect();
  const still = await fresh.status();
  const reconnectMs = time() - reconnect;
  assert.equal(still.pid, server);
  assert.equal(still.runnerPid, null);
  assert.equal(still.changes, changes);
  // More distinct files than the 32-entry display cache. Start with the
  // oldest room so a scan cannot be served by a pair of prewarmed pages.
  const reconnectedReads: number[] = [];
  for (let i = 0; i < 64; i++) {
    const stamp = time();
    const room = await fresh.page("room" + i);
    reconnectedReads.push(time() - stamp);
    const lap = Math.floor((rounds * 4 - 1 - i) / 64);
    assert(room.items.at(-1)!.text.includes("FINISH_V5_SOAK" + lap + "ROOM" + i));
  }
  const observed = await fresh.status();
  assert.equal(observed.changes, changes);
  assert.equal(observed.runnerPid, null);
  assert.equal(observed.pid, server);
  assert.equal(lab.model.posts.length, 0);
  const resumed = time();
  const next = await fresh.submit("V5_RESUME", "room0");
  await fresh.wait(next.id);
  const resumeMs = time() - resumed;
  const replacement = await lab.runnerPid(fresh);
  assert.notEqual(replacement, worker);
  assert.deepEqual(targets(), stable);
  assert.equal(lab.model.posts.length, 1);
  const body = JSON.stringify(lab.model.posts[0]!.messages);
  assert(body.includes("FINISH_V5_SOAK0ROOM0") && !body.includes("FINISH_V5_SOAK0ROOM1"));
  assert((await fresh.page("room0")).items.at(-1)!.text.includes("FINISH_V5_RESUME"));
  emit({
    phase: "done",
    completed: completed + 1,
    durationMs: time() - started,
    wallMs: Date.now() - zero,
    releasedMs,
    resumeMs,
    reconnectMs,
    reconnectedReads,
    resumedFootprint: await footprint(lab, [server, replacement]),
    conversations: stable.length,
  });
});
