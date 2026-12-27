import { test, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run, until, alive } from "./fixture.ts";
import { disconnected } from "./offline.ts";

test(
  "release a disconnected runner only after every result is durable",
  () =>
    run(async (lab) => {
      const row = await disconnected(lab);
      expect(row.posts).toBe(5);
      expect(row.receipts).toBe(4);
      expect(row.decisions).toBe(0);
      expect(row.secondMs).toBeGreaterThan(row.idleMs);
      expect(row.deniedMs).toBeGreaterThan(row.secondMs);
      expect(row.releasedMs - row.deniedMs).toBeGreaterThanOrEqual(row.idleMs - 100);
    }),
  30000,
);

test(
  "retain an unconfirmed result until acknowledged by the returning server",
  () =>
    run(async (lab) => {
      lab.options.idleMs = 1000;
      await lab.start("afterFinish");
      const peer = await lab.connect();
      const task = await peer.submit("V5_CUTOFF");
      const pid = await lab.runnerPid(peer);
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      expect(lab.sql("SELECT state FROM runs")).toEqual([{ state: "uncertain" }]);
      await Bun.sleep(1350);
      expect(alive(pid)).toBe(true);
      await lab.start();
      const fresh = await lab.connect();
      expect(await lab.runnerPid(fresh)).toBe(pid);
      await fresh.wait(task.id, "uncertain");
      await until(() => !alive(pid), 4000, "release after ACK");
      expect(await fresh.rpc("runs.review", { id: task.id })).toMatchObject({
        canRetry: true,
        hasCompletionEvidence: false,
      });
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "do not let an orphan deadline interrupt new work after takeover",
  () =>
    run(async (lab) => {
      lab.options.idleMs = 1800;
      await lab.start();
      const peer = await lab.connect();
      const first = await peer.submit("V5_HOLD174");
      await peer.event("message.delta");
      const pid = await lab.runnerPid(peer);
      const file = join(
        lab.p.sessions,
        lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file,
      );
      await lab.stopServer();
      lab.model.release("V5_HOLD174");
      await until(() => readFileSync(file, "utf8").includes("omp-bot.v5.completed"));
      await lab.start();
      const fresh = await lab.connect();
      await fresh.wait(first.id);
      expect(await lab.runnerPid(fresh)).toBe(pid);
      const second = await fresh.submit("V5_HOLD175");
      await fresh.event("message.delta", (f) => f.params?.id === second.id);
      await Bun.sleep(2050);
      expect((await fresh.get(second.id)).state).toBe("running");
      expect((await fresh.status()).runnerPid).toBe(pid);
      lab.model.release("V5_HOLD175");
      await fresh.wait(second.id);
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain("FINISH_V5_HOLD174");
      await until(() => !alive(pid), 5000, "release after second result");
      expect((await fresh.page()).items).toHaveLength(4);
    }),
  30000,
);

test(
  "start the grace period on loss of the receipt consumer",
  () =>
    run(async (lab) => {
      lab.options.idleMs = 1200;
      await lab.start("beforeFinish");
      const peer = await lab.connect();
      const task = await peer.submit("V5_GRACE", "a", "grace");
      const pid = await lab.runnerPid(peer);
      await until(() => existsSync(lab.barrier));
      await Bun.sleep(1500);
      expect(alive(pid)).toBe(true);
      expect(lab.sql("SELECT state,receipt FROM runs")).toEqual([{ state: "running", receipt: null }]);
      const start = performance.now();
      await lab.stopServer();
      await until(() => !alive(pid), 4200, "release unacknowledged successful result");
      expect(performance.now() - start).toBeGreaterThanOrEqual(1150);
      await lab.start();
      const b = await lab.connect();
      await b.wait(task.id);
      expect((await b.status()).runnerPid).toBeNull();
      expect((await b.submit("V5_GRACE", "a", "grace")).duplicate).toBe(true);
      expect((await b.page()).items.at(-1)?.text).toContain("FINISH_V5_GRACE");
      expect(lab.model.posts).toHaveLength(1);
      expect(lab.sql("SELECT input FROM runs WHERE receipt IS NOT NULL")).toEqual([{ input: null }]);
    }),
  30000,
);
