/** 真实父进程死亡期间，暂停于离线模型入口的 Bun 写者不能被第二个控制面越过。 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ControlPlane } from "../control.js";
import { isConfirmedDead } from "../writer-lock.js";

const root = process.env.USERPROFILE;
const bun = process.env.OMP_BOT_BUN;
assert(bun && root && root === process.env.HOME && process.env.NODE_ENV === "test");
const cwd = join(root, "project");
const entered = join(cwd, "entered");
const release = join(cwd, "release");
const options = {
  bun,
  dataDir: join(root, "data"),
  agentDir: join(root, "agent"),
  entry: resolve("packages/worker/src/__tests__/interrupted-worker.ts"),
};

async function until(done: () => boolean) {
  const deadline = performance.now() + 18_000;
  while (!done()) {
    if (performance.now() > deadline) throw new Error("旧写者的进程状态未按期转换");
    await delay(30);
  }
}
if (process.send) {
  mkdirSync(cwd);
  mkdirSync(options.agentDir);
  const host = new ControlPlane(options);
  const id = host.register(cwd);
  await host.execute({
    sessionId: id,
    clientRequestId: randomUUID(),
    command: { type: "send_prompt", text: "原进程断联测试" },
  });
  await until(() => existsSync(entered));
  process.send({ id, cursor: host.snapshot(id).latestCursor });
} else {
  const host = fork(import.meta.filename, [], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const exit = once(host, "exit");
  let plane: ControlPlane | undefined;
  try {
    const [{ id, cursor }] = await Promise.race([
      once(host, "message"),
      exit.then(() => assert.fail("控制面提前退出")),
    ]);
    assert.equal(typeof id, "string");
    const pid = Number(readFileSync(entered, "utf8"));
    assert.ok(pid > 0);
    host.kill("SIGKILL");
    await exit;
    assert.equal(isConfirmedDead(pid), false);
    plane = new ControlPlane({ ...options, maxActiveWorkers: 1 });
    assert.equal(plane.snapshot(id).isolationState, "readonly_quarantined");
    assert.equal(plane.snapshot(id).pendingOutcomeUnknown.length, 1);
    const add = () => ({
      type: "add_schedule" as const,
      text: "恢复后唯一新增",
      dueAt: Date.now() + 60_000,
    });
    await assert.rejects(plane.schedule(id, randomUUID(), add()), {
      code: "session_readonly_quarantined",
    });
    assert.equal(plane.activeWorkers, 1);
    const other = plane.register(cwd);
    await assert.rejects(plane.schedule(other, randomUUID(), add()), { code: "lease_conflict" });
    assert.equal(plane.activeWorkers, 1);
    const server = await plane.listen();
    try {
      const headers = { Origin: server.origin, Authorization: `Bearer ${server.token}` };
      const stale = await fetch(`${server.origin}/events?sessionId=${id}&cursor=${cursor}`, {
        headers,
      });
      assert.equal(stale.status, 409);
      const response = await fetch(`${server.origin}/snapshot?sessionId=${id}`, { headers });
      const snapshot = JSON.parse(await response.text());
      assert.ok(snapshot.latestCursor > cursor);
      assert.equal(snapshot.pendingOutcomeUnknown[0].status, "outcome_unknown");
    } finally {
      await server.close();
    }
    writeFileSync(release, "");
    await until(() => isConfirmedDead(pid));
    await until(() => plane?.snapshot(id).isolationState === "normal");
    const record = await plane.schedule(id, randomUUID(), add());
    assert.equal(record.status, "completed");
    assert.equal(record.leaseEpoch, 2);
    assert.equal(plane.snapshot(id).pendingOutcomeUnknown.length, 1);
  } finally {
    if (existsSync(cwd)) writeFileSync(release, "");
    if (host.exitCode === null && !host.signalCode) host.kill();
    await exit;
    await plane?.close();
  }
}
