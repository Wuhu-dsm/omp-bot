import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run, until, alive, type Lab } from "./fixture.ts";
import { sample } from "./loopback.ts";
import { footprint } from "./footprint.ts";

const time = () => performance.now();
type Binding = { id: string; attempt: string; file: string; sdk: string };
function recorded(lab: Lab, { id, attempt, file, sdk }: Binding) {
  const lines = readFileSync(join(lab.p.sessions, file), "utf8").split("\n");
  lines.pop(); // An unfinished physical line is never evidence.
  return lines.some((line) => {
    const row = JSON.parse(line);
    return (
      row.type === "custom" &&
      row.customType === "omp-bot.v5.completed" &&
      row.data?.id === id &&
      row.data.attempt === attempt &&
      row.data.sdk === sdk &&
      row.parentId === row.data.answer
    );
  });
}

// Short case in the automated suite, plus a timed run on a real host. Neither
// the driver nor the Runner can mark these tasks complete in the Server DB.
export async function disconnected(lab: Lab, seconds = 0) {
  const posts = () => lab.model.posts.length;
  const idleMs = seconds ? 15000 : 1000;
  const approvalMs = seconds ? 40000 : 4200;
  lab.options.idleMs = idleMs;
  lab.options.approvalMs = approvalMs;
  await lab.start();
  const peer = await lab.connect();
  const first = await peer.submit("V5_HOLD601", "one", "first");
  const second = await peer.submit("V5_HOLD602", "two", "second");
  const next = await peer.submit("V5_AFTER603", "one", "next");
  await peer.event("message.delta", (f) => f.params?.id === first.id);
  await peer.event("message.delta", (f) => f.params?.id === second.id);
  const third = await peer.submit("V5_READ604", "three", "third");
  const prompt = await peer.event("approval.request", (f) => f.params?.id === third.id);
  const runner = await lab.runnerPid(peer);
  const st = await peer.status();
  assert.equal(posts(), 3);
  assert.equal((await peer.get(next.id)).state, "queued");
  const bindings = lab.sql<Binding>(
    "SELECT r.id,r.attempt,c.file,c.sdk FROM runs r JOIN conversations c ON c.id=r.conversation WHERE r.attempt IS NOT NULL ORDER BY r.seq",
  );
  assert.deepEqual(
    bindings.map((r) => r.id),
    [first.id, second.id, third.id],
  );
  peer.close();
  await lab.stopServer();
  assert(!alive(st.pid));
  const start = time(),
    startWall = Date.now();
  const deadlineMs = Number(prompt.params!.expires) - startWall;
  const snapshots = [];
  lab.model.release("V5_HOLD601");
  await until(() => recorded(lab, bindings[0]!), 6000, "first offline result");
  const firstMs = time() - start;
  await Bun.sleep(Math.max(0, idleMs + 300 - (time() - start)));
  assert(alive(runner));
  assert.equal(posts(), 3);
  // Both a live model stream and an approval are outstanding past idle.
  if (seconds) snapshots.push({ atMs: time() - start, runner: await footprint(lab, [runner], 0) });
  lab.model.release("V5_HOLD602");
  await until(() => recorded(lab, bindings[1]!), 6000, "second offline result");
  const secondMs = time() - start;
  if (seconds) {
    await Bun.sleep(Math.max(0, deadlineMs - 6000 - (time() - start)));
    assert(alive(runner));
    snapshots.push({ atMs: time() - start, runner: await footprint(lab, [runner], 0) });
  }
  assert.equal(posts(), 3);
  await until(() => posts() === 4 && recorded(lab, bindings[2]!), approvalMs + 6000, "approval timeout");
  const deniedMs = time() - start;
  assert(deniedMs >= deadlineMs - 25);
  const fallback = lab.model.posts[3]!;
  assert(fallback.messages.some((m) => m.role === "tool"));
  assert(!JSON.stringify(fallback.messages).includes(sample));
  assert(alive(runner));
  if (seconds) snapshots.push({ atMs: time() - start, runner: await footprint(lab, [runner], 0) });
  await until(() => !alive(runner), idleMs + 2200, "exit after durable offline completion");
  const releasedMs = time() - start;
  assert(releasedMs >= deniedMs + idleMs - 100);
  const statuses = () =>
    lab.sql<{ state: string }>("SELECT state FROM runs ORDER BY seq").map((row) => row.state);
  let checks = 0;
  do {
    assert(!alive(runner));
    assert(bindings.every((b) => recorded(lab, b)));
    assert.deepEqual(statuses(), ["running", "running", "queued", "waiting"]);
    assert.equal(posts(), 4);
    checks++;
    const timeLeft = seconds * 1000 - (time() - start);
    if (timeLeft <= 0) break;
    await Bun.sleep(Math.min(15000, timeLeft));
  } while (true);
  const absentMs = time() - start;
  const reconnect = time();
  await lab.start();
  const fresh = await lab.connect();
  for (const key of [first.id, second.id, third.id]) await fresh.wait(key);
  const reconciledMs = time() - reconnect;
  assert((await fresh.submit("V5_HOLD601", "one", "first")).duplicate);
  await fresh.wait(next.id);
  const nextMs = time() - reconnect;
  const replacement = await lab.runnerPid(fresh);
  assert.notEqual(replacement, runner);
  assert.equal(posts(), 5);
  const follow = JSON.stringify(lab.model.posts[4]!.messages);
  assert(
    follow.includes("FINISH_V5_HOLD601") && !follow.includes("V5_HOLD602") && !follow.includes(sample),
  );
  const decisions = lab.sql("SELECT decision FROM decisions");
  assert.deepEqual(decisions, []);
  assert.deepEqual(statuses(), Array(4).fill("completed"));
  const done = lab.sql<{ done: number }>(
    "SELECT count(DISTINCT receipt) AS done FROM runs WHERE receipt IS NOT NULL AND input IS NULL",
  )[0]!.done;
  assert.equal(done, 4);
  return {
    idleMs,
    approvalMs,
    firstMs,
    secondMs,
    deadlineMs,
    deniedMs,
    releasedMs,
    checks,
    absentMs,
    wallMs: Date.now() - startWall,
    reconciledMs,
    nextMs,
    snapshots,
    receipts: done,
    posts: posts(),
    decisions: decisions.length,
  };
}

if (import.meta.main) {
  const seconds = Number(process.argv[2] ?? 600);
  assert(Number.isSafeInteger(seconds) && seconds >= 60 && seconds <= 3600);
  await run(async (lab) => console.log(JSON.stringify(await disconnected(lab, seconds))));
}
