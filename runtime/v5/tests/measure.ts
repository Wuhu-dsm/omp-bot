import { strict as assert } from "node:assert";
import { join, resolve } from "node:path";
import { footprint } from "./footprint.ts";
import { childEnv } from "../profile.ts";
import { Lab, alive, until } from "./fixture.ts";
import { sample } from "./loopback.ts";
import { corpus } from "./transcript.ts";
import { seed } from "./archive.ts";
import { project } from "@omp-bot/omp-adapter/history";
import { Ledger } from "../server/ledger.ts";

type Turn = { ack: number; first: number; done: number };
const started = () => performance.now();
const binary = resolve(process.argv[2]!);
const repeats = Number(process.argv[3] ?? 5);
assert(Number.isInteger(repeats) && repeats >= 1 && repeats <= 100);

function swift(lab: Lab) {
  const child = Bun.spawn([binary, lab.p.api, join(lab.p.bot, "server.token")], {
    env: childEnv(lab.options),
    cwd: lab.p.workspace,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const stream = child.stdout.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  async function line<T>(cmd?: string) {
    if (cmd) {
      child.stdin.write(cmd + "\n");
      await child.stdin.flush();
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    try {
      while (!rest.includes("\n")) {
        const out = await stream.read();
        if (out.done || rest.length > 524288) throw Error("Swift client stopped unexpectedly");
        rest += decoder.decode(out.value, { stream: true });
      }
      const index = rest.indexOf("\n");
      const parsed = JSON.parse(rest.slice(0, index)) as T;
      rest = rest.slice(index + 1);
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }
  return { child, line };
}

async function trial(memory: boolean) {
  const lab = new Lab();
  let conn: ReturnType<typeof swift> | undefined, reader: ReturnType<typeof swift> | undefined;
  try {
    const begin = started();
    await lab.start();
    conn = swift(lab);
    const ready = await conn.line<{ ready: number; rows: number }>();
    const list = started() - begin;
    assert.equal(ready.rows, 0);
    const peer = await lab.connect(),
      st = await peer.status();
    assert.equal(st.runnerPid, null);
    const pair = [conn.child.pid, st.pid];
    const cold = memory ? await footprint(lab, pair) : null;
    const turns = await conn.line<{ a: Turn; b: Turn }>("ask");
    const runner = await lab.runnerPid(peer);
    const hot = memory ? await footprint(lab, [...pair, runner]) : null;
    const before = await peer.status();
    const reads = (await conn.line<{ ms: number[] }>("read")).ms;
    assert.equal((await peer.status()).changes, before.changes);
    await peer.rpc("runner.release");
    await until(() => !alive(runner));
    const released = memory ? await footprint(lab, pair) : null;
    const after = await peer.status();
    const coldReads = (await conn.line<{ ms: number[] }>("read")).ms;
    const end = await peer.status();
    assert.equal(end.changes, after.changes);
    assert.equal(end.runnerPid, null);
    reader = swift(lab);
    assert.equal((await reader.line<{ rows: number }>()).rows, 2);
    const offset = peer.frames.length;
    const resuming = conn.line<Turn>("resume");
    await until(() => peer.frames.slice(offset).some((f) => f.params?.state === "preparing"));
    assert.equal(lab.model.posts.length, 2);
    const concurrentReads = (await reader.line<{ ms: number[] }>("read")).ms;
    // Verify that the entire batch ran before the resumed turn reached the model.
    assert.equal(lab.model.posts.length, 2);
    reader.child.stdin.end();
    assert.equal(await reader.child.exited, 0);
    const resume = await resuming;
    assert.equal(lab.model.posts.length, 3);
    const context = JSON.stringify(lab.model.posts[2]!.messages);
    assert(context.includes("FINISH_V5_ALPHA") && !context.includes("V5_BETA"));
    const live = await lab.runnerPid(peer);
    const deny = await conn.line<Turn>("deny");
    assert.equal(lab.model.posts.length, 5);
    assert.equal(
      lab.model.posts[4]!.messages.some((m) => m.role === "tool"),
      true,
    );
    assert(!JSON.stringify(lab.model.posts[4]).includes(sample));
    assert.deepEqual(lab.sql("SELECT decision FROM decisions"), [{ decision: "deny" }]);
    const job = await conn.line<{ id: string }>("leave");
    assert.equal(await conn.child.exited, 0);
    assert.equal((await peer.get(job.id)).state, "running");
    await lab.stopServer();
    const recoveryStart = started();
    await lab.start();
    const newPeer = await lab.connect();
    assert.equal(await lab.runnerPid(newPeer), live);
    assert.equal((await newPeer.get(job.id)).state, "running");
    const recovery = started() - recoveryStart;
    lab.model.release("V5_HOLD99");
    await newPeer.wait(job.id);
    assert.equal(lab.model.posts.length, 6);
    const accepted = lab.sql<{ request: string; input: string | null; state: string }>(
      "SELECT request,input,state FROM runs ORDER BY seq",
    );
    assert.equal(accepted.length, 5);
    assert(
      accepted.every(
        (row) => row.state === "completed" && row.input === null && !row.request.includes("V5_"),
      ),
    );
    return {
      list,
      swiftReady: ready.ready,
      turns,
      resume,
      deny,
      recovery,
      reads,
      coldReads,
      concurrentReads,
      cold,
      hot,
      released,
    };
  } finally {
    if (conn && conn.child.exitCode === null) conn.child.kill();
    if (reader && reader.child.exitCode === null) reader.child.kill();
    await lab.cleanup();
  }
}

async function archive(largestFirst = false) {
  const lab = new Lab();
  let client: ReturnType<typeof swift> | undefined;
  try {
    const files = await seed(lab);
    const samples = [];
    const large = files.find((f) => f.count === 10000)!;
    // Alternate order on the same SDK files. Both paths use freshly started Server/Swift processes.
    for (let i = 0; i < 2 * repeats; i++) {
      const useIndex = i % 4 === 1 || i % 4 === 2;
      const ledger = new Ledger(lab.p.db);
      let buildMs: number | null = null,
        hintBytes = 0;
      try {
        ledger.db.run("DELETE FROM display_offsets");
        if (useIndex) {
          const start = started();
          const hint = (await project(lab.p.sessions, large)).hint;
          assert(hint);
          hintBytes = Buffer.byteLength(hint);
          ledger.storeHint(large.sdk, hint);
          buildMs = started() - start;
        }
      } finally {
        ledger.close();
      }
      const begin = started();
      await lab.start();
      client = swift(lab);
      const ready = await client.line<{ rows: number }>();
      const list = started() - begin;
      assert.equal(ready.rows, 32);
      const peer = await lab.connect(),
        before = await peer.status();
      assert.equal(before.runnerPid, null);
      const reads = await client.line<Record<string, number[]>>(largestFirst ? "largest" : "archive");
      for (const { count } of files) assert.equal(reads[count]!.length, 101);
      const after = await peer.status();
      assert.equal(after.runnerPid, null);
      assert.equal(before.changes, after.changes);
      assert.equal(lab.model.posts.length, 0);
      client.child.stdin.end();
      assert.equal(await client.child.exited, 0);
      assert.equal(after.indexHits, useIndex ? 1 : 0);
      samples.push({ list, reads, useIndex, buildMs, hintBytes });
      peer.close();
      await lab.stopServer();
    }
    return { sizes: files.map(({ count, bytes }) => ({ count, bytes })), samples };
  } finally {
    if (client && client.child.exitCode === null) client.child.kill();
    await lab.cleanup();
  }
}

// A separate pass isolates Server and Runner retention from the Swift process.
async function rotation() {
  const laps = Number(process.argv[4] ?? 4);
  assert(Number.isInteger(laps) && laps >= 1 && laps <= 16);
  const lab = new Lab();
  lab.options.idleMs = 120000;
  try {
    await lab.start();
    const peer = await lab.connect();
    const server = (await peer.status()).pid;
    const idle = await footprint(lab, [server]);
    const samples = [];
    let runner = 0;
    let original: unknown[] | undefined;
    const bindings = () => lab.sql("SELECT id,sdk,file FROM conversations ORDER BY id");
    for (let n = 0; n < 64 * laps; n += 4) {
      const round = Math.floor(n / 64);
      await Promise.all(
        Array.from({ length: 4 }, async (_, offset) => {
          const slot = (n + offset) % 64;
          const name = "conversation" + slot;
          const tag = "V5_ROUND" + round + "SLOT" + slot;
          const task = await peer.submit(tag, name);
          await peer.wait(task.id);
          const page = await peer.page(name);
          assert.equal(page.items.length, 2 * (round + 1));
          assert(page.items.at(-1)!.text.includes("FINISH_" + tag));
          assert(page.items[1]!.text.includes("FINISH_V5_ROUND0SLOT" + slot));
        }),
      );
      const done = n + 4;
      const state = await peer.status();
      if (!runner) runner = await lab.runnerPid(peer);
      assert.equal(state.runnerPid, runner);
      assert.equal(state.resident, 4);
      assert.equal(state.pid, server);
      assert.equal(lab.model.posts.length, done);
      if (done === 4 || done % 64 === 0) {
        if (done === 64) original = bindings();
        if (done > 64) assert.deepEqual(bindings(), original);
        const all = lab.sql<{ n: number }>(
          "SELECT count(*) AS n FROM runs WHERE state='completed' AND receipt IS NOT NULL AND input IS NULL",
        );
        assert.equal(all[0]!.n, done);
        samples.push({ done, resident: state.resident, bytes: await footprint(lab, [server, runner]) });
        if (laps > 4) console.error("confirmed", done, "turns");
      }
    }
    await Bun.sleep(10000);
    const quiet = await footprint(lab, [server, runner]);
    await peer.rpc("runner.release");
    await until(() => !alive(runner));
    const released = await footprint(lab, [server]);
    assert.equal((await peer.status()).runnerPid, null);
    assert.equal((await peer.page("conversation0")).items.length, 2 * laps);
    assert.equal((await peer.status()).runnerPid, null);
    return {
      idle,
      samples,
      quiet,
      released,
      turns: lab.model.posts.length,
      conversations: bindings().length,
    };
  } finally {
    await lab.cleanup();
  }
}
async function inspect() {
  const lab = new Lab();
  let conn: ReturnType<typeof swift> | undefined;
  try {
    const fixture = await corpus(lab);
    await lab.start();
    const peer = await lab.connect(),
      before = await peer.status();
    conn = swift(lab);
    await conn.line();
    const reply = await conn.line<{
      ids: string[];
      hits: number;
      attachments: string[];
      spill: string;
      toolTextBytes: number;
    }>("inspect");
    conn.child.stdin.end();
    assert.equal(await conn.child.exited, 0);
    assert.deepEqual(reply.ids, fixture.rows[0]!.ids);
    assert.equal(reply.hits, fixture.hits.length);
    assert.deepEqual(
      reply.attachments,
      fixture.blobs.map((b) => b.hash),
    );
    assert.equal(reply.spill, fixture.spillHash);
    assert(reply.toolTextBytes > 512 * 1024);
    const after = await peer.status();
    assert.equal(after.changes, before.changes);
    assert.equal(after.runnerPid, null);
    assert.equal(lab.model.posts.length, 0);
    return {
      entries: reply.ids.length,
      searchHits: reply.hits,
      attachmentCount: reply.attachments.length,
      spillMatches: true,
      toolTextBytes: reply.toolTextBytes,
      writes: after.changes - before.changes,
      startedRunner: after.runnerPid !== null,
      modelPosts: lab.model.posts.length,
    };
  } finally {
    if (conn && conn.child.exitCode === null) conn.child.kill();
    await lab.cleanup();
  }
}

async function recovery() {
  const lab = new Lab();
  let client: ReturnType<typeof swift> | undefined;
  try {
    await lab.start();
    client = swift(lab);
    await client.line();
    const { id } = await client.line<{ id: string }>("interrupt");
    assert.equal(await client.child.exited, 0);
    const control = await lab.connect();
    const pid = await lab.runnerPid(control);
    assert.equal((await control.get(id)).state, "running");
    await lab.stopServer();
    await lab.stopRunner(pid);
    lab.model.release("V5_HOLD112");
    await lab.start();
    const peer = await lab.connect();
    await peer.wait(id, "uncertain");
    assert.equal((await peer.status()).runnerPid, null);
    assert.equal(lab.model.posts.length, 1);
    client = swift(lab);
    assert.equal((await client.line<{ rows: number }>()).rows, 1);
    const decision = await client.line<{ id: string; repeatedDecision: boolean }>("retryFixture");
    assert.equal(decision.id, id);
    assert(decision.repeatedDecision);
    await until(() => lab.model.posts.length === 2);
    lab.model.release("V5_HOLD112");
    await peer.wait(id);
    assert.notEqual(await lab.runnerPid(peer), pid);
    const { messages } = await client.line<{ messages: number }>("restored");
    assert.equal(messages, 2);
    client.child.stdin.end();
    assert.equal(await client.child.exited, 0);
    assert.deepEqual(lab.sql("SELECT action FROM resolutions"), [{ action: "retry" }]);
    assert.deepEqual(lab.sql("SELECT state,input,checkpoint FROM runs"), [
      { state: "completed", input: null, checkpoint: null },
    ]);
    assert.equal(lab.model.posts.length, 2);
    return {
      swiftClients: 2,
      attempts: 2,
      distinctTasks: 1,
      observedUncertain: true,
      decisions: 1,
      decisionReissued: true,
      messages,
      requests: lab.model.posts.length,
    };
  } finally {
    if (client && client.child.exitCode === null) client.child.kill();
    await lab.cleanup();
  }
}

if (process.argv[4] === "recovery") {
  console.log(JSON.stringify(await recovery()));
  process.exit(0);
}

if (process.argv[4] === "largest") {
  console.log(
    JSON.stringify({
      platform: process.platform,
      arch: process.arch,
      bun: Bun.version,
      order: [10000, 1000, 100],
      archives: await archive(true),
    }),
  );
  process.exit(0);
}

if (process.argv[4] === "inspect") {
  console.log(JSON.stringify(await inspect()));
  process.exit(0);
}

if (process.argv[2] === "rotation") {
  const rotations = [];
  for (let n = 0; n < repeats; n++) {
    rotations.push(await rotation());
    console.error("completed rotation", n + 1);
  }
  console.log(JSON.stringify({ platform: process.platform, bun: Bun.version, rotations }));
  process.exit(0);
}

const trials: Awaited<ReturnType<typeof trial>>[] = [];
for (let n = 0; n < repeats; n++) {
  trials.push(await trial(n < 3));
  console.error("completed validation sample", n + 1);
}
const stats = (values: number[]) => {
  const s = values.slice().sort((a, b) => a - b);
  const at = (fraction: number) => s[Math.ceil(s.length * fraction) - 1]!;
  const median = (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
  return { n: s.length, median, p95: at(0.95), max: at(1) };
};
const archives = await archive();
const archiveStats = archives.sizes.map(({ count, bytes }) => {
  const baseline = archives.samples.filter((s) => !s.useIndex);
  const first = baseline.map((s) => s.reads[count]![0]!);
  const cached = baseline.flatMap((s) => s.reads[count]!.slice(1));
  return {
    count,
    bytes,
    first: stats(first),
    cached: stats(cached),
    firstAtLeast16: first.filter((ms) => ms >= 16).length,
    cachedAtLeast16: cached.filter((ms) => ms >= 16).length,
  };
});
const indexed = archives.samples.filter((s) => s.useIndex);
const accelerated = indexed.map((s) => s.reads[10000]![0]!);
const allShort = trials.flatMap((t) => [...t.reads, ...t.coldReads, ...t.concurrentReads]);
const allArchive = archives.samples.flatMap((a) => Object.values(a.reads).flat());
const indexedCached = indexed.flatMap((a) => a.reads[10000]!.slice(1));
function latency(samples: number[]) {
  return { ...stats(samples), atLeast16: samples.filter((ms) => ms >= 16).length };
}
const memory = (key: "cold" | "hot" | "released") => {
  const medians = trials.flatMap((t) =>
    t[key] ? [stats(t[key].map((row) => row.reduce((a, b) => a + b, 0) / 1048576)).median] : [],
  );
  return medians.length ? stats(medians) : null;
};
const summary = {
  initial32: stats(archives.samples.map((t) => t.list)),
  archiveStats,
  indexed: {
    first: stats(accelerated),
    cached: latency(indexedCached),
    atLeast16: accelerated.filter((ms) => ms >= 16).length,
    build: stats(indexed.map((t) => t.buildMs!)),
    hintBytes: stats(indexed.map((t) => t.hintBytes)),
  },
  list: stats(trials.map((t) => t.list)),
  accept: stats(trials.map((t) => t.turns.a.ack)),
  swiftReady: stats(trials.map((t) => t.swiftReady)),
  completed: stats(trials.map((t) => t.turns.a.done)),
  first: stats(trials.map((t) => t.turns.a.first)),
  secondSession: stats(trials.map((t) => t.turns.b.first)),
  resume: stats(trials.map((t) => t.resume.first)),
  reattach: stats(trials.map((t) => t.recovery)),
  read: stats(trials.flatMap((t) => t.reads)),
  coldRead: stats(trials.flatMap((t) => t.coldReads)),
  concurrentRead: stats(trials.flatMap((t) => t.concurrentReads)),
  allShort: latency(allShort),
  allArchive: latency(allArchive),
  footprintMiB: { cold: memory("cold"), hot: memory("hot"), released: memory("released") },
};
console.log(
  JSON.stringify({
    platform: process.platform,
    arch: process.arch,
    bun: Bun.version,
    summary,
    trials,
    archives,
  }),
);
