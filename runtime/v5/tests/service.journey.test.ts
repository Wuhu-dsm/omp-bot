import { expect, test } from "bun:test";
import { connect } from "node:net";
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, run, until } from "./fixture.ts";
import { longDelta, sample } from "./loopback.ts";

test("forward an oversized SSE delta before the model finishes", () =>
  run(async lab => {
    await lab.start();
    const peer = await lab.connect();
    const task = await peer.submit("V5_HOLDBURST");
    const fragments = () => peer.frames.filter(frame => frame.method === "message.delta" && frame.params?.id === task.id);
    await peer.event("message.delta", frame => String(frame.params?.text).includes("【首段结束】"));
    expect(fragments().map(frame => frame.params?.text).join("")).toBe(longDelta);
    expect(fragments().map(frame => frame.params?.seq)).toEqual(fragments().map((_, index) => index + 1));
    expect((await peer.get(task.id)).state).toBe("running");
    lab.model.release("V5_HOLDBURST");
    await peer.wait(task.id);
    expect(fragments().map(frame => frame.params?.text).join("")).toBe(longDelta + " FINISH_V5_HOLDBURST");
    expect(lab.model.posts).toHaveLength(1);
    peer.close();
  }), 30000);

test(
  "protect the local control endpoint",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect(),
        before = await peer.status();
      const contender = lab.launch();
      expect(await contender.exited).not.toBe(0);
      expect(await new Response(contender.stderr).text()).toContain("instance_alive");
      const hello = (token: string) =>
        JSON.stringify({ jsonrpc: "2.0", method: "hello", id: 1, params: { version: 1, token } }) + "\n";
      for (const payload of [
        hello("x".repeat(64)),
        "x".repeat(524289),
        hello(lab.secret) +
          JSON.stringify({ jsonrpc: "2.0", method: "runs.submit", id: 2, params: { text: 23 } }) +
          "\n",
      ]) {
        const s = connect(lab.p.api, () => s.write(payload));
        s.on("data", () => {});
        s.on("error", () => {});
        await until(() => s.destroyed, 4000, "invalid client disconnected");
      }
      expect((await peer.status()).pid).toBe(before.pid);
      expect(await peer.rpc("sessions.list")).toEqual([]);
      expect((await peer.status()).runnerPid).toBeNull();
    }),
  30000,
);

test(
  "recover committed queue and lost reply",
  () =>
    run(async (lab) => {
      await lab.start("afterSubmit");
      const peer = await lab.connect();
      peer.send({
        jsonrpc: "2.0",
        id: 99,
        method: "runs.submit",
        params: { request: "a", conversation: "a", text: "V5_ONE" },
      });
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      const rows = lab.sql<{ id: string; state: string }>("select id,state from runs");
      expect(rows).toHaveLength(1);
      expect(rows[0]!.state).toBe("queued");
      expect(lab.model.posts).toHaveLength(0);
      await lab.start();
      // No client issues a command to cause recovery.
      await until(() => lab.model.posts.length === 1);
      const client = await lab.connect();
      const b = await client.submit("V5_TWO", "a", "b");
      await client.wait(b.id);
      const again = await client.submit("V5_ONE", "a", "a");
      expect(again).toMatchObject({ id: rows[0]!.id, duplicate: true, state: "completed" });
      await expect(client.submit("V5_OTHER", "a", "a")).rejects.toThrow("request_conflict");
      expect(lab.model.posts).toHaveLength(2);
      const last = JSON.stringify(lab.model.posts[1]!.messages);
      expect(last).toContain("FINISH_V5_ONE");
      expect(last).toContain("V5_TWO");
      expect(lab.sql("SELECT input FROM runs WHERE input IS NOT NULL")).toEqual([]);
    }),
  30000,
);

test(
  "finish after last client exits",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect(),
        task = await peer.submit("V5_HOLD1", "a", "intent-hold1");
      await peer.event("message.delta");
      peer.close();
      await Bun.sleep(60);
      lab.model.release("V5_HOLD1");
      await until(() => lab.sql<{ state: string }>("select state from runs")[0]?.state === "completed");
      const again = await lab.connect();
      expect((await again.get(task.id)).state).toBe("completed");
      expect((await again.page()).items.at(-1)?.text).toContain("FINISH_V5_HOLD1");
      expect((await again.submit("V5_HOLD1", "a", "intent-hold1")).id).toBe(task.id);
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "reattach to a live SDK stream",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_HOLD2", "a", "intent-hold2");
      const first = await a.event("message.delta"),
        old = await a.status();
      const runner = await lab.runnerPid(a);
      await lab.stopServer();
      expect(alive(runner)).toBe(true);
      await lab.start();
      const b = await lab.connect();
      expect(await lab.runnerPid(b)).toBe(runner);
      expect((await b.status()).epoch).toBeGreaterThan(old.epoch);
      expect((await b.get(task.id)).state).toBe("running");
      expect((await b.submit("V5_HOLD2", "a", "intent-hold2")).id).toBe(task.id);
      lab.model.release("V5_HOLD2");
      await b.wait(task.id);
      const tail = await b.event("message.delta", (v) =>
        String(v.params?.text).includes("FINISH_V5_HOLD2"),
      );
      expect(Number(tail.params?.seq)).toBeGreaterThan(Number(first.params?.seq));
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "finish offline and deliver once",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_HOLD3", "a", "intent-hold3");
      await a.event("message.delta");
      const runner = await lab.runnerPid(a);
      await lab.stopServer();
      lab.model.release("V5_HOLD3");
      await until(() =>
        readdirSync(lab.p.sessions)
          .filter((n) => n.endsWith(".jsonl"))
          .some((n) => readFileSync(join(lab.p.sessions, n), "utf8").includes("omp-bot.v5.completed")),
      );
      expect(lab.sql<{ state: string }>("select state from runs")[0]?.state).toBe("running");
      await lab.start();
      const b = await lab.connect();
      await b.wait(task.id);
      expect(await lab.runnerPid(b)).toBe(runner);
      const again = await b.submit("V5_HOLD3", "a", "intent-hold3");
      expect(again.id).toBe(task.id);
      expect(lab.model.posts).toHaveLength(1);
      expect(lab.sql("select id from runs where receipt is not null")).toHaveLength(1);
    }),
  30000,
);

test(
  "reconcile a durable SDK completion",
  () =>
    run(async (lab) => {
      await lab.start("beforeFinish");
      const a = await lab.connect(),
        task = await a.submit("V5_HOLD4");
      await a.event("message.delta");
      const runner = await lab.runnerPid(a);
      lab.model.release("V5_HOLD4");
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      await lab.stopRunner(runner);
      expect(lab.sql<{ state: string }>("select state from runs")[0]?.state).toBe("running");
      await lab.start();
      const b = await lab.connect();
      await b.wait(task.id);
      expect((await b.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(1);
      expect((await b.page()).items.at(-1)?.text).toContain("FINISH_V5_HOLD4");
      expect(lab.sql("select id from runs where receipt is not null and input is null")).toHaveLength(1);
    }),
  30000,
);

test(
  "never replay an ambiguous effect",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_HOLD5", "a", "intent-hold5");
      await a.event("message.delta");
      await lab.stopRunner(await lab.runnerPid(a));
      await a.wait(task.id, "uncertain");
      await lab.stopServer();
      lab.model.release("V5_HOLD5");
      await lab.start();
      const b = await lab.connect();
      expect((await b.submit("V5_HOLD5", "a", "intent-hold5")).state).toBe("uncertain");
      const next = await b.submit("V5_BLOCKED");
      const other = await b.submit("V5_OTHER", "b");
      await b.wait(other.id);
      expect((await b.get(next.id)).state).toBe("queued");
      expect(lab.sql<{ input: string }>("select input from runs where state='uncertain'")[0]?.input).toBe(
        "V5_HOLD5",
      );
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1])).not.toContain("V5_HOLD5");
    }),
  30000,
);

test(
  "rebind live approval and reject stale answers",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_READ1");
      const old = await a.event("approval.request");
      const owner = await lab.runnerPid(a);
      await lab.stopServer();
      await lab.start();
      const b = await lab.connect();
      const fresh = await b.event("approval.request");
      expect(await lab.runnerPid(b)).toBe(owner);
      expect(old.id).not.toBe(fresh.id);
      expect(old.params?.expires).toBe(fresh.params?.expires);
      b.answer(fresh.id, "once");
      await b.event("approval.rejected", (f) => f.params?.token === fresh.id);
      await Bun.sleep(520);
      b.answer(old.id, "once");
      await b.event("approval.rejected", (f) => f.params?.token === old.id);
      const stranger = await lab.connect();
      stranger.answer(fresh.id, "once");
      await stranger.event("approval.rejected");
      expect(lab.model.posts).toHaveLength(1);
      expect((await b.get(task.id)).state).toBe("waiting");
      b.answer(fresh.id, "once");
      b.answer(fresh.id, "once");
      await b.wait(task.id);
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages.filter((x) => x.role === "tool"))).toContain(
        sample,
      );
      expect(lab.sql("select decision from decisions")).toEqual([{ decision: "once" }]);
    }),
  30000,
);

test(
  "deny and expire without reading contents",
  () =>
    run(async (lab) => {
      lab.options.approvalMs = 1800;
      await lab.start();
      const a = await lab.connect();
      const denied = await a.submit("V5_READ2");
      const request = await a.event("approval.request");
      await Bun.sleep(530);
      a.answer(request.id, "deny");
      await a.wait(denied.id);
      const expired = await a.submit("V5_READ3", "b");
      await a.event("approval.request", (f) => f.params?.id === expired.id);
      a.close();
      await until(() => lab.model.posts.length === 4);
      const b = await lab.connect();
      await b.wait(expired.id);
      expect(lab.model.posts).toHaveLength(4);
      for (const i of [1, 3]) {
        const results = lab.model.posts[i]!.messages.filter((x) => x.role === "tool");
        expect(results.length).toBeGreaterThan(0);
        expect(JSON.stringify(results)).not.toContain(sample);
      }
      expect(lab.sql("select decision from decisions")).toEqual([{ decision: "deny" }]);
      for (const n of readdirSync(lab.p.sessions).filter((x) => x.endsWith(".jsonl")))
        expect(readFileSync(join(lab.p.sessions, n), "utf8")).not.toContain(sample);
    }),
  30000,
);

test(
  "cancel without disturbing other conversations",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        first = await a.submit("V5_HOLD6");
      await a.event("message.delta");
      const queued = await a.submit("V5_QUEUED");
      const other = await a.submit("V5_PARALLEL", "b");
      await a.rpc("runs.cancel", { id: queued.id });
      await a.wait(queued.id, "cancelled");
      await a.wait(other.id);
      await a.rpc("runs.cancel", { id: first.id });
      await a.wait(first.id, "cancelled");
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts)).not.toContain("V5_QUEUED");
      expect((await a.page("b")).items.at(-1)?.text).toContain("FINISH_V5_PARALLEL");
    }),
  30000,
);

test(
  "browse cold and resume the original branch",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      await a.wait((await a.submit("V5_ALPHA")).id);
      await a.wait((await a.submit("V5_BETA", "b")).id);
      const runner = await lab.runnerPid(a);
      await a.rpc("runner.release");
      await until(() => !alive(runner));
      await lab.stopServer();
      const directory = lab.p.sessions;
      const raw = () =>
        readdirSync(directory)
          .filter((x) => x.endsWith(".jsonl"))
          .map((n) => readFileSync(join(directory, n), "utf8"));
      const before = raw();
      const binding = lab.sql("select id,sdk,file from conversations order by id");
      await lab.start();
      const b = await lab.connect();
      const st = await b.status();
      for (let i = 0; i < 100; i++) {
        const page = await b.page(i % 2 ? "a" : "b");
        expect(page.items.map((x) => x.role)).toEqual(["user", "assistant"]);
        expect(page.items[1]!.text).toContain(i % 2 ? "FINISH_V5_ALPHA" : "FINISH_V5_BETA");
      }
      expect(await b.status()).toMatchObject({ runnerPid: null, changes: st.changes });
      expect(raw()).toEqual(before);
      const original = await b.page("a");
      const untouched = await b.page("b");
      await b.wait((await b.submit("V5_RESUME")).id);
      expect(lab.sql("select id,sdk,file from conversations order by id")).toEqual(binding);
      expect(lab.model.posts).toHaveLength(3);
      const sent = JSON.stringify(lab.model.posts[2]!.messages);
      expect(sent).toContain("FINISH_V5_ALPHA");
      expect(sent).toContain("V5_RESUME");
      expect(sent).not.toContain("V5_BETA");
      expect(sent).not.toContain("omp-bot.v5.completed");
      const continued = await b.page("a");
      expect(continued.items.slice(0, 2)).toEqual(original.items);
      expect(continued.items.slice(2).map((row) => row.role)).toEqual(["user", "assistant"]);
      expect(new Set(continued.items.map((row) => row.id)).size).toBe(4);
      expect(continued.items[2]!.text).toContain("V5_RESUME");
      expect(continued.items[3]!.text).toContain("FINISH_V5_RESUME");
      const resumed = await lab.runnerPid(b);
      await b.rpc("runner.release");
      await until(() => !alive(resumed));
      const afterClose = await b.page("a");
      expect(afterClose.items).toEqual(continued.items);
      await lab.stopServer();
      await lab.start();
      const cold = await lab.connect();
      expect(await cold.page("a")).toEqual(afterClose);
      expect(await cold.page("b")).toEqual(untouched);
      expect((await cold.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(3);
    }),
  30000,
);

test(
  "refuse missing SDK history",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      await a.wait((await a.submit("V5_BEFORE")).id);
      expect((await a.page()).items).toHaveLength(2);
      const pid = await lab.runnerPid(a);
      await a.rpc("runner.release");
      await until(() => !alive(pid));
      const file = lab.sql<{ file: string }>("select file from conversations")[0]!.file;
      unlinkSync(join(lab.p.sessions, file));
      await expect(a.page()).rejects.toThrow("history_unavailable");
      const task = await a.submit("V5_AFTER");
      expect((await a.wait(task.id, "failed")).reason).toBe("cannot_open_session");
      expect(lab.model.posts).toHaveLength(1);
      expect(existsSync(join(lab.p.sessions, file))).toBe(false);
    }),
  30000,
);

test(
  "recover prepared owner across dispatch gap",
  () =>
    run(async (lab) => {
      await lab.start("afterAuthorize");
      const a = await lab.connect(),
        task = await a.submit("V5_READY");
      const pid = await lab.runnerPid(a);
      await until(() => existsSync(lab.barrier), 17000);
      await lab.stopServer();
      expect(lab.model.posts).toHaveLength(0);
      expect(lab.sql("SELECT state FROM runs")).toEqual([{ state: "running" }]);
      await lab.start();
      const b = await lab.connect();
      await b.wait(task.id);
      expect(await lab.runnerPid(b)).toBe(pid);
      expect(lab.model.posts).toHaveLength(1);
      expect((await b.page()).items.at(-1)?.text).toContain("FINISH_V5_READY");
    }),
  30000,
);

test(
  "drop authority when approval owner dies",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_READ4");
      const prompt = await a.event("approval.request");
      await lab.stopRunner(await lab.runnerPid(a));
      await a.wait(task.id, "uncertain");
      a.answer(prompt.id, "once");
      await a.event("approval.rejected", (v) => v.params?.token === prompt.id);
      expect(lab.sql("select decision from decisions")).toEqual([]);
      expect(lab.model.posts).toHaveLength(1);
      expect(JSON.stringify(lab.model.posts)).not.toContain(sample);
    }),
  30000,
);

test(
  "advance FIFO after cancelling a live turn",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        task = await a.submit("V5_HOLD7");
      await a.event("message.delta");
      const next = await a.submit("V5_NEXT");
      expect((await a.get(next.id)).state).toBe("queued");
      await a.rpc("runs.cancel", { id: task.id });
      await a.wait(task.id, "cancelled");
      await a.wait(next.id);
      expect(lab.model.posts).toHaveLength(2);
      expect((await a.page()).items.at(-1)?.text).toContain("FINISH_V5_NEXT");
    }),
  30000,
);

test(
  "rediscover tasks after losing client state",
  () =>
    run(async (lab) => {
      await lab.start();
      const first = await lab.connect();
      const working = await first.submit("V5_HOLD101", "desk", "forgotten");
      await first.event("message.delta");
      const pending = await first.submit("V5_QUEUED101", "desk");
      const other = await first.submit("V5_ELSE", "other");
      await first.wait(other.id);
      await lab.stopServer();
      await lab.start();
      const fresh = await lab.connect();
      type Row = { id: string; conversation: string; seq: number; state: string; reason?: string | null };
      const top = await fresh.rpc<Row[]>("runs.list", { limit: 2 });
      expect(top.map((r) => r.id)).toEqual([other.id, pending.id]);
      const tail = await fresh.rpc<Row[]>("runs.list", { before: top[1]!.seq });
      expect(tail).toEqual([
        { id: working.id, conversation: "desk", state: "running", seq: 1, reason: null },
      ]);
      expect(await fresh.rpc("runs.list", { conversation: "desk" })).toEqual([top[1], tail[0]]);
      expect(JSON.stringify(top)).not.toContain("V5_");
      expect((await fresh.rpc<Row[]>("sessions.list")).map((x) => x.id)).toEqual([other.id, pending.id]);
      lab.model.release("V5_HOLD101");
      await fresh.wait(pending.id);
      expect(lab.model.posts).toHaveLength(3);
    }),
  30000,
);

test(
  "deduplicate simultaneous retries across clients",
  () =>
    run(async (lab) => {
      await lab.start();
      const clients = await Promise.all(Array.from({ length: 6 }, () => lab.connect()));
      const peer = clients[0]!;
      const jobs = await Promise.all(
        clients.flatMap((c) => Array.from({ length: 4 }, () => c.submit("V5_HOLD102", "a", "same"))),
      );
      expect(new Set(jobs.map((j) => j.id)).size).toBe(1);
      expect(jobs.filter((j) => !j.duplicate)).toHaveLength(1);
      await peer.event("message.delta", (f) => f.params?.id === jobs[0]!.id);
      const queued = await peer.submit("V5_QUEUE102");
      const parallel = await Promise.all(
        ["b", "c", "d"].map((name) => peer.submit("V5_HOLD" + name.toUpperCase(), name)),
      );
      await Promise.all(parallel.map((x) => peer.event("message.delta", (f) => f.params?.id === x.id)));
      expect(lab.model.posts).toHaveLength(4);
      expect((await peer.get(queued.id)).state).toBe("queued");
      const extra = await peer.submit("V5_EXTRA102", "e");
      expect((await peer.get(extra.id)).state).toBe("queued");
      for (const marker of ["B", "C", "D", "102"]) lab.model.release("V5_HOLD" + marker);
      await Promise.all([queued, extra, jobs[0]!, ...parallel].map((x) => peer.wait(x.id)));
      expect(lab.model.posts).toHaveLength(6);
      expect(lab.sql("SELECT id FROM runs")).toHaveLength(6);
    }),
  30000,
);

test(
  "cancel before initial authorization without poisoning the next run",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      const a = await peer.submit("V5_NEVER");
      await peer.event("run.changed", (f) => f.params?.id === a.id && f.params?.state === "preparing");
      await peer.rpc("runs.cancel", { id: a.id });
      const b = await peer.submit("V5_AFTERCANCEL");
      await peer.wait(a.id, "cancelled");
      await peer.wait(b.id);
      expect(lab.model.posts).toHaveLength(1);
      expect(JSON.stringify(lab.model.posts)).not.toContain("V5_NEVER");
      expect((await peer.page()).items.at(-1)?.text).toContain("FINISH_V5_AFTERCANCEL");
    }),
  30000,
);

test(
  "recover the same committed approval once",
  () =>
    run(async (lab) => {
      await lab.start("afterDecision");
      const peer = await lab.connect(),
        a = await peer.submit("V5_READ5");
      const old = await peer.event("approval.request");
      const runner = await lab.runnerPid(peer);
      await Bun.sleep(530);
      peer.answer(old.id, "once");
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
      expect(lab.model.posts).toHaveLength(1);
      await lab.start();
      const fresh = await lab.connect();
      expect(await lab.runnerPid(fresh)).toBe(runner);
      fresh.answer(old.id, "once");
      await fresh.event("approval.rejected");
      await fresh.wait(a.id);
      expect(fresh.frames.filter((f) => f.method === "approval.request")).toHaveLength(0);
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages.filter((x) => x.role === "tool"))).toContain(
        sample,
      );
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
    }),
  30000,
);

test(
  "recover a lost completion acknowledgement",
  () =>
    run(async (lab) => {
      await lab.start("afterFinish");
      const peer = await lab.connect(),
        a = await peer.submit("V5_HOLD103", "a", "intent-hold103");
      await peer.event("message.delta");
      const b = await peer.submit("V5_FOLLOW103");
      const runner = await lab.runnerPid(peer);
      lab.model.release("V5_HOLD103");
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      expect(lab.sql("SELECT state FROM runs ORDER BY seq")).toEqual([
        { state: "completed" },
        { state: "queued" },
      ]);
      await lab.start();
      const fresh = await lab.connect();
      expect(await lab.runnerPid(fresh)).toBe(runner);
      await fresh.wait(b.id);
      expect((await fresh.submit("V5_HOLD103", "a", "intent-hold103")).id).toBe(a.id);
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain("FINISH_V5_HOLD103");
    }),
  30000,
);

test(
  "reject a changed file behind a hot SDK session",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      await peer.wait((await peer.submit("V5_ORIGINAL")).id);
      const file = lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file;
      const path = join(lab.p.sessions, file);
      const original = readFileSync(path, "utf8");
      const changed = original.replaceAll("V5_ORIGINAL", "V5_REPLACED");
      expect(changed).not.toBe(original);
      writeFileSync(path, changed);
      const b = await peer.submit("V5_STOPHERE");
      expect((await peer.wait(b.id, "failed")).reason).toBe("cannot_open_session");
      expect(lab.model.posts).toHaveLength(1);
      expect(readFileSync(path, "utf8")).toBe(changed);
    }),
  30000,
);

test(
  "bound resident sessions while keeping active work",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      const active = await peer.submit("V5_HOLD104", "busy");
      await peer.event("message.delta");
      const pid = await lab.runnerPid(peer);
      for (let n = 0; n < 7; n++) await peer.wait((await peer.submit("V5_MSG" + n, "conv" + n)).id);
      const held = await peer.status();
      expect(held.resident).toBe(4);
      expect(held.runnerPid).toBe(pid);
      expect((await peer.get(active.id)).state).toBe("running");
      const before = lab.sql("select sdk,file from conversations where id='conv0'");
      await peer.wait((await peer.submit("V5_RETURN", "conv0")).id);
      expect(lab.sql("select sdk,file from conversations where id='conv0'")).toEqual(before);
      const sent = JSON.stringify(lab.model.posts.at(-1)!.messages);
      expect(sent).toContain("FINISH_V5_MSG0");
      expect(sent).not.toContain("V5_MSG6");
      lab.model.release("V5_HOLD104");
      await peer.wait(active.id);
      expect(lab.model.posts).toHaveLength(9);
    }),
  30000,
);

test(
  "revoke approval on focus change without mutating snapshots",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      await peer.rpc("approvals.focus", { conversation: "a" });
      const a = await peer.submit("V5_READ7");
      const old = await peer.event("approval.request");
      await Bun.sleep(525);
      const changes = (await peer.status()).changes;
      await peer.page("b");
      expect(peer.frames.filter((f) => f.method === "approval.closed")).toHaveLength(0);
      await peer.rpc("approvals.focus", { conversation: "b" });
      await peer.event("approval.closed", (f) => f.params?.token === old.id);
      peer.answer(old.id, "once");
      await peer.event("approval.rejected", (f) => f.params?.token === old.id);
      await peer.rpc("approvals.focus", { conversation: "a" });
      const fresh = await peer.event("approval.request", (f) => f.id !== old.id);
      expect(fresh.params?.expires).toBe(old.params?.expires);
      peer.answer(fresh.id, "once");
      await peer.event("approval.rejected", (f) => f.params?.token === fresh.id);
      expect((await peer.status()).changes).toBe(changes);
      expect(lab.model.posts).toHaveLength(1);
      await Bun.sleep(530);
      peer.answer(fresh.id, "deny");
      await peer.wait(a.id);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "deny" }]);
      expect(JSON.stringify(lab.model.posts)).not.toContain(sample);
    }),
  30000,
);

test(
  "reap only idle execution processes",
  () =>
    run(async (lab) => {
      lab.options.idleMs = 1200;
      await lab.start();
      const c = await lab.connect(),
        run = await c.submit("V5_HOLD105");
      await c.event("message.delta");
      const server = (await c.status()).pid;
      const worker = await lab.runnerPid(c);
      await expect(c.rpc("runner.release")).rejects.toThrow("busy");
      await Bun.sleep(1450);
      expect((await c.status()).runnerPid).toBe(worker);
      lab.model.release("V5_HOLD105");
      await c.wait(run.id);
      await until(async () => !alive(worker) && (await c.status()).runnerPid === null);
      expect((await c.page()).items.at(-1)?.text).toContain("FINISH_V5_HOLD105");
      expect(await c.status()).toMatchObject({ pid: server, runnerPid: null });
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "keep the backlog through repeated server kills",
  () =>
    run(async (lab) => {
      await lab.start();
      let peer = await lab.connect();
      const conversations = ["a", "b", "c", "d"];
      const heads = await Promise.all(
        conversations.map((c, n) => peer.submit("V5_HOLDX" + n, c, "head-" + n)),
      );
      await Promise.all(heads.map((task) => peer.event("message.delta", (f) => f.params?.id === task.id)));
      const owner = await lab.runnerPid(peer);
      const pending = [];
      for (let round = 0; round < 4; round++)
        for (const [n, c] of conversations.entries())
          pending.push(await peer.submit("V5_TURN" + n + "X" + round, c));
      const ids = [...heads, ...pending].map((r) => r.id);
      const expected = lab.sql<{ id: string }>("SELECT id FROM runs ORDER BY seq").map((r) => r.id);
      expect(new Set(expected)).toEqual(new Set(ids));
      let generation = (await peer.status()).epoch;
      for (let restart = 0; restart < 8; restart++) {
        await lab.stopServer();
        expect(alive(owner)).toBe(true);
        await lab.start();
        peer = await lab.connect();
        expect(await lab.runnerPid(peer)).toBe(owner);
        const { epoch } = await peer.status();
        expect(epoch).toBeGreaterThan(generation);
        generation = epoch;
        const all = await peer.rpc<{ id: string; state: string }[]>("runs.list");
        expect(all.map((r) => r.id)).toEqual(expected.toReversed());
        expect(all.filter((r) => r.state === "running")).toHaveLength(4);
        expect(all.filter((r) => r.state === "queued")).toHaveLength(16);
        expect((await peer.submit("V5_HOLDX0", "a", "head-0")).id).toBe(heads[0]!.id);
        expect(lab.model.posts).toHaveLength(4);
      }
      for (const n of [3, 1, 2, 0]) lab.model.release("V5_HOLDX" + n);
      await Promise.all(ids.map((id) => peer.wait(id)));
      expect(lab.model.posts).toHaveLength(20);
      expect(
        lab.sql(
          "SELECT receipt FROM runs WHERE state='completed' AND input IS NULL AND receipt IS NOT NULL",
        ),
      ).toHaveLength(20);
      for (const [n, c] of conversations.entries()) {
        const branch = (await peer.page(c)).items.filter((r) => r.role === "assistant");
        expect(branch).toHaveLength(5);
        for (const [i, item] of branch.entries())
          expect(item.text).toContain(
            i === 0 ? "FINISH_V5_HOLDX" + n : "FINISH_V5_TURN" + n + "X" + (i - 1),
          );
      }
    }),
  30000,
);

test(
  "requeue a lost preparation before any execution permit",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      const task = await peer.submit("V5_PREPARE");
      await peer.event("run.changed", (f) => f.params?.id === task.id && f.params?.state === "preparing");
      const owner = await lab.runnerPid(peer);
      const before = lab.sql<{ attempt: string; state: string }>("SELECT state,attempt FROM runs")[0]!;
      expect(before.state).toBe("preparing");
      await lab.stopRunner(owner);
      expect(lab.model.posts).toHaveLength(0);
      const newer = await peer.submit("V5_LATER");
      await peer.wait(newer.id);
      expect((await peer.get(task.id)).state).toBe("completed");
      expect(await lab.runnerPid(peer)).not.toBe(owner);
      expect(lab.sql<{ attempt: string }>("SELECT attempt FROM runs ORDER BY seq")[0]!.attempt).not.toBe(
        before.attempt,
      );
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain("FINISH_V5_PREPARE");
    }),
  30000,
);

test(
  "keep an issued permit uncertain when both processes disappear",
  () =>
    run(async (lab) => {
      await lab.start("afterAuthorize");
      const peer = await lab.connect(),
        original = await peer.submit("V5_GAP", "a", "intent-gap");
      const pid = await lab.runnerPid(peer);
      await until(() => existsSync(lab.barrier), 16000);
      await lab.stopServer();
      await lab.stopRunner(pid);
      expect(lab.model.posts).toHaveLength(0);
      await lab.start();
      const fresh = await lab.connect();
      await fresh.wait(original.id, "uncertain");
      const duplicate = await fresh.submit("V5_GAP", "a", "intent-gap");
      expect(duplicate).toMatchObject({ id: original.id, duplicate: true, state: "uncertain" });
      const queued = await fresh.submit("V5_NOREPLAY");
      expect((await fresh.get(queued.id)).state).toBe("queued");
      expect(lab.sql("SELECT state,input FROM runs ORDER BY seq")).toEqual([
        { state: "uncertain", input: "V5_GAP" },
        { state: "queued", input: "V5_NOREPLAY" },
      ]);
      expect((await fresh.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);
