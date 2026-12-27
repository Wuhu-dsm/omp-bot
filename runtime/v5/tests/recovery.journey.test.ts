import { Ledger } from "../server/ledger.ts";
import { Reviews } from "../server/review.ts";
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { run, until, type Lab, type Peer } from "./fixture.ts";
import { sample } from "./loopback.ts";
import type { Resolution } from "../protocol.ts";

type Ticket = {
  id: string;
  token: string;
  input: string;
  canRetry: boolean;
  replayMayRepeatEffects: boolean;
  priorDecisions: { decision: string }[];
};
type Receipt = { id: string; action: string; duplicate: boolean; request: string };
const review = (p: Peer, id: string) => p.rpc<Ticket>("runs.review", { id });
const decide = (p: Peer, cmd: Resolution) => p.rpc<Receipt>("runs.resolve", cmd);
function action(ticket: Ticket, action: Resolution["action"], request = randomUUID()): Resolution {
  return { id: ticket.id, token: ticket.token, action, request };
}
async function stopBoth(lab: Lab, pid: number) {
  await lab.stopServer();
  await lab.stopRunner(pid);
  if (existsSync(lab.barrier)) unlinkSync(lab.barrier);
}
async function interrupted(lab: Lab, tag: string, conversation: string) {
  const peer = await lab.connect();
  const task = await peer.submit(tag, conversation, "pending-" + conversation);
  await peer.event("message.delta", (f) => f.params?.id === task.id);
  const queued = await peer.submit("V5_NEXT" + tag.slice(7), conversation);
  await stopBoth(lab, await lab.runnerPid(peer));
  lab.model.release(tag);
  return { id: task.id, queued: queued.id };
}

test(
  "resolve or abandon a quarantined task with a fresh review",
  () =>
    run(async (lab) => {
      await lab.start();
      for (const [index, choice] of (["confirm", "abandon"] as const).entries()) {
        const conversation = "c" + index,
          tag = "V5_HOLDX" + index;
        const { id, queued } = await interrupted(lab, tag, conversation);
        await lab.start();
        const a = await lab.connect(),
          b = await lab.connect();
        await a.wait(id, "uncertain");
        expect((await a.get(queued)).state).toBe("queued");
        expect(JSON.stringify(await a.get(id))).not.toContain(tag);
        await expect(review(a, queued)).rejects.toThrow("not_uncertain");
        const ticket = await review(a, id);
        expect(ticket.input).toBe(tag);
        const cmd = action(ticket, choice);
        await expect(decide(a, { ...cmd, id: queued })).rejects.toThrow("stale_review");
        await expect(decide(b, cmd)).rejects.toThrow("stale_review");
        await a.rpc("approvals.focus", { conversation: null });
        await a.rpc("approvals.focus", { conversation });
        await expect(decide(a, cmd)).rejects.toThrow("stale_review");
        const old = action(await review(a, id), choice);
        a.close();
        const newConnection = await lab.connect();
        await expect(decide(newConnection, old)).rejects.toThrow("stale_review");
        const beforeCrash = action(await review(b, id), choice);
        await lab.stopServer();
        await lab.start();
        const fresh = await lab.connect();
        await expect(decide(fresh, beforeCrash)).rejects.toThrow("stale_review");
        expect((await fresh.status()).runnerPid).toBeNull();
        const verified = action(await review(fresh, id), choice);
        expect((await decide(fresh, verified)).duplicate).toBe(false);
        expect((await decide(fresh, verified)).duplicate).toBe(true);
        await fresh.wait(queued);
        const state = choice === "confirm" ? "resolved" : "cancelled";
        expect(await fresh.submit(tag, conversation, "pending-" + conversation)).toMatchObject({
          id,
          state,
          duplicate: true,
        });
        expect(lab.sql("SELECT state,input,receipt,checkpoint FROM runs WHERE id='" + id + "'")).toEqual([
          { state, input: null, receipt: null, checkpoint: null },
        ]);
        await expect(review(fresh, id)).rejects.toThrow("not_uncertain");
        expect(lab.model.posts).toHaveLength((index + 1) * 2);
        expect(JSON.stringify(lab.sql("SELECT * FROM resolutions"))).not.toContain(ticket.token);
      }
      expect(lab.sql("SELECT action FROM resolutions ORDER BY rowid")).toEqual([
        { action: "confirm" },
        { action: "abandon" },
      ]);
    }),
  30000,
);

test(
  "retry in place without replaying a committed approval",
  () =>
    run(async (lab) => {
      await lab.start("afterDecision");
      const a = await lab.connect();
      await a.wait((await a.submit("V5_BASE")).id);
      const task = await a.submit("V5_READ74", "a", "read-intent"),
        req = await a.event("approval.request");
      const queued = await a.submit("V5_NEXT74"),
        pid = await lab.runnerPid(a);
      await Bun.sleep(520);
      a.answer(req.id, "once");
      await until(() => existsSync(lab.barrier));
      await stopBoth(lab, pid);
      expect(lab.model.posts).toHaveLength(2);
      await lab.start();
      const b = await lab.connect();
      await b.wait(task.id, "uncertain");
      const t = await review(b, task.id);
      expect(t).toMatchObject({ input: "V5_READ74", canRetry: true, replayMayRepeatEffects: true });
      expect(t.priorDecisions.map((d) => d.decision)).toEqual(["once"]);
      const replay = action(t, "retry");
      await expect(decide(b, replay)).rejects.toThrow("unsafe_retry");
      expect((await b.get(queued.id)).state).toBe("queued");
      const accepted = { ...replay, acceptReplayRisk: true };
      expect((await decide(b, accepted)).duplicate).toBe(false);
      expect((await decide(b, accepted)).duplicate).toBe(true);
      const fresh = await b.event("approval.request", (f) => f.params?.id === task.id);
      expect(fresh.id).not.toBe(req.id);
      expect((await b.get(queued.id)).state).toBe("queued");
      expect(lab.model.posts).toHaveLength(3);
      const context = JSON.stringify(lab.model.posts[2]!.messages);
      expect(context).toContain("FINISH_V5_BASE");
      expect(context.match(/V5_READ74/g)).toHaveLength(1);
      expect(context).not.toContain("call_read");
      await Bun.sleep(520);
      b.answer(req.id, "once");
      await b.event("approval.rejected", (f) => f.params?.token === req.id);
      expect((await b.get(task.id)).state).toBe("waiting");
      b.answer(fresh.id, "deny");
      await b.wait(queued.id);
      expect(await b.submit("V5_READ74", "a", "read-intent")).toMatchObject({
        id: task.id,
        state: "completed",
        duplicate: true,
      });
      expect(lab.model.posts).toHaveLength(5);
      expect(JSON.stringify(lab.model.posts)).not.toContain(sample);
      const rows = lab.sql<{ attempt: string; decision: string }>(
        "SELECT attempt,decision FROM decisions ORDER BY rowid",
      );
      expect(rows.map((r) => r.decision)).toEqual(["once", "deny"]);
      expect(new Set(rows.map((r) => r.attempt)).size).toBe(2);
      expect(lab.sql("SELECT attempt FROM resolutions")).toEqual([{ attempt: rows[0]!.attempt }]);
      expect(lab.sql("SELECT input FROM runs WHERE input IS NOT NULL")).toHaveLength(0);
    }),
  30000,
);

test("survive both sides of the manual resolution commit", async () => {
  for (const cut of ["beforeResolution", "duringResolution", "afterResolution"] as const) {
    await run(async (lab) => {
      await lab.start("afterAuthorize");
      const first = await lab.connect(),
        job = await first.submit("V5_RETRY7");
      const pid = await lab.runnerPid(first);
      await until(() => existsSync(lab.barrier));
      await stopBoth(lab, pid);
      expect(lab.model.posts).toHaveLength(0);
      await lab.start(cut);
      const b = await lab.connect();
      await b.wait(job.id, "uncertain");
      const next = await b.submit("V5_NEXT7");
      const cmd = { ...action(await review(b, job.id), "retry"), acceptReplayRisk: true };
      const reply = decide(b, cmd).catch((e) => e.message);
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      expect(await reply).toBe("disconnected");
      const committed = cut === "afterResolution";
      expect(lab.sql("SELECT action FROM resolutions")).toHaveLength(committed ? 1 : 0);
      expect(lab.sql("SELECT state FROM runs ORDER BY seq")).toEqual([
        { state: committed ? "queued" : "uncertain" },
        { state: "queued" },
      ]);
      await lab.start();
      const c = await lab.connect();
      if (!committed) {
        await expect(decide(c, cmd)).rejects.toThrow("stale_review");
        expect((await c.get(next.id)).state).toBe("queued");
        expect((await c.status()).runnerPid).toBeNull();
        const fresh = await review(c, job.id);
        expect((await decide(c, { ...cmd, token: fresh.token })).duplicate).toBe(false);
      }
      expect((await decide(c, cmd)).duplicate).toBe(true);
      await expect(decide(c, { ...cmd, action: "abandon" })).rejects.toThrow("request_conflict");
      await c.wait(next.id);
      expect((await c.get(job.id)).state).toBe("completed");
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1])).toContain("FINISH_V5_RETRY7");
      expect(lab.sql("SELECT action FROM resolutions")).toEqual([{ action: "retry" }]);
    });
  }
}, 30000);

test(
  "fence concurrent reviewers and changed evidence",
  () =>
    run(async (lab) => {
      await lab.start();
      const { id, queued } = await interrupted(lab, "V5_HOLD161", "c");
      await lab.start();
      const a = await lab.connect(),
        b = await lab.connect();
      await a.wait(id, "uncertain");
      const old = await review(a, id);
      const file = join(
        lab.p.sessions,
        lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file,
      );
      utimesSync(file, 1700011111, 1700011111);
      await expect(decide(a, action(old, "confirm"))).rejects.toThrow("stale_review");
      const newer = await review(b, id);
      renameSync(file, file + ".moved");
      await expect(decide(b, action(newer, "abandon"))).rejects.toThrow("history_unavailable");
      await expect(review(a, id)).rejects.toThrow("history_unavailable");
      expect((await b.get(queued)).state).toBe("queued");
      expect(lab.model.posts).toHaveLength(1);
      renameSync(file + ".moved", file);
      const [t, u] = await Promise.all([review(a, id), review(b, id)]);
      const results = await Promise.allSettled([
        decide(a, action(t, "confirm")),
        decide(b, action(u, "abandon")),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")?.reason.message).toBe("stale_review");
      expect(lab.sql("SELECT * FROM resolutions")).toHaveLength(1);
      await b.wait(queued);
      expect(lab.model.posts).toHaveLength(2);
    }),
  30000,
);

test(
  "retry an unconfirmed response on the same live runner",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      const job = await a.submit("V5_CUTOFF");
      await a.wait(job.id, "uncertain");
      const pid = await lab.runnerPid(a);
      const before = await a.page();
      expect(before.items.at(-1)!.text).toContain("PARTIAL_ATTEMPT");
      const cmd = { ...action(await review(a, job.id), "retry"), acceptReplayRisk: true };
      expect((await decide(a, cmd)).duplicate).toBe(false);
      await a.wait(job.id);
      expect(await lab.runnerPid(a)).toBe(pid);
      expect(lab.model.posts).toHaveLength(2);
      expect(JSON.stringify(lab.model.posts[1]!.messages)).not.toContain("PARTIAL_ATTEMPT");
      expect((await a.page()).items.map((i) => i.role)).toEqual(["user", "assistant"]);
      const prior = await a.rpc<{ items: { text: string }[] }>("sessions.history", {
        conversation: "a",
        leaf: before.items.at(-1)!.id,
      });
      expect(prior.items.at(-1)!.text).toContain("PARTIAL_ATTEMPT");
    }),
  30000,
);

test(
  "retire an old undelivered result after a manual retry",
  () =>
    run(async (lab) => {
      await lab.start("afterFinish");
      const a = await lab.connect();
      const job = await a.submit("V5_CUTOFF");
      const pid = await lab.runnerPid(a);
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      // Force the legal ordering in which the reviewer wins the race with the
      // new controller's asynchronous attach. The worker still holds the old result.
      const ledger = new Ledger(lab.p.db);
      try {
        const reviews = new Reviews(ledger, lab.p.sessions, {});
        const owner = {};
        const t = await reviews.open(owner, job.id);
        expect(t.canRetry).toBe(true);
        const cmd = {
          id: job.id,
          request: "requeued",
          token: t.token,
          action: "retry",
          acceptReplayRisk: true,
        } as const;
        expect(reviews.decide(owner, cmd).duplicate).toBe(false);
        expect(ledger.get(job.id)?.state).toBe("queued");
      } finally {
        ledger.close();
      }
      await lab.start();
      const b = await lab.connect();
      await until(async () => (await b.get(job.id)).state !== "queued", 3500, "retiring prior receipt");
      await b.wait(job.id);
      expect(await lab.runnerPid(b)).toBe(pid);
      expect(lab.model.posts).toHaveLength(2);
      expect(lab.sql("SELECT state FROM runs")).toEqual([{ state: "completed" }]);
      expect(lab.sql("SELECT action FROM resolutions")).toEqual([{ action: "retry" }]);
    }),
  30000,
);

test(
  "reject a completion referring to an earlier turn",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      await a.wait((await a.submit("V5_GOOD")).id);
      const first = (await a.page()).items.at(-1)!.id;
      await lab.stopServer();
      await lab.start("beforeFinish");
      const b = await lab.connect();
      const pid = await lab.runnerPid(b);
      const job = await b.submit("V5_ANOTHER");
      await until(() => existsSync(lab.barrier));
      await stopBoth(lab, pid);
      const file = join(
        lab.p.sessions,
        lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file,
      );
      const rows = readFileSync(file, "utf8").trimEnd().split("\n");
      const i = rows.findIndex((line) => JSON.parse(line).data?.id === job.id);
      expect(i).toBeGreaterThan(0);
      const marker = JSON.parse(rows[i]!);
      expect(marker.data.answer).not.toBe(first);
      marker.data.answer = first;
      rows[i] = JSON.stringify(marker);
      writeFileSync(file, rows.join("\n") + "\n");
      await lab.start();
      const c = await lab.connect();
      await c.wait(job.id, "uncertain");
      expect((await c.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(2);
      expect((await review(c, job.id)).input).toBe("V5_ANOTHER");
    }),
  30000,
);

test(
  "require a separate decision after losing a retry in flight",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      await a.wait((await a.submit("V5_PREVIOUS")).id);
      const tag = "V5_HOLD812";
      const { id, queued } = await interrupted(lab, tag, "a");
      await lab.start();
      const b = await lab.connect();
      await b.wait(id, "uncertain");
      const previous = await review(b, id);
      const first = { ...action(previous, "retry"), acceptReplayRisk: true };
      expect((await decide(b, first)).duplicate).toBe(false);
      await b.event("message.delta", (f) => f.params?.id === id);
      await stopBoth(lab, await lab.runnerPid(b));
      lab.model.release(tag);
      await lab.start();
      const c = await lab.connect();
      await c.wait(id, "uncertain");
      expect((await decide(c, first)).duplicate).toBe(true);
      await expect(decide(c, { ...first, request: randomUUID() })).rejects.toThrow("stale_review");
      expect((await c.get(id)).state).toBe("uncertain");
      expect((await c.get(queued)).state).toBe("queued");
      expect((await c.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(3);
      const second = await review(c, id);
      expect(second).toMatchObject({ canRetry: true, retryCount: 1, input: tag });
      expect((await decide(c, { ...action(second, "retry"), acceptReplayRisk: true })).duplicate).toBe(
        false,
      );
      await c.event("message.delta", (f) => f.params?.id === id);
      expect(lab.model.posts).toHaveLength(4);
      for (const post of lab.model.posts.slice(1)) {
        const body = JSON.stringify(post.messages);
        expect(body).toContain("FINISH_V5_PREVIOUS");
        expect(body.match(/V5_HOLD812/g)).toHaveLength(1);
      }
      lab.model.release(tag);
      await c.wait(queued);
      expect((await c.get(id)).state).toBe("completed");
      expect(lab.model.posts).toHaveLength(5);
      expect((await c.page()).items.filter((row) => row.role === "user" && row.text === tag)).toHaveLength(
        1,
      );
      expect(lab.sql("SELECT COUNT(DISTINCT attempt) AS n FROM resolutions")).toEqual([{ n: 2 }]);
      expect(lab.sql("SELECT input FROM runs WHERE input IS NOT NULL")).toHaveLength(0);
    }),
  30000,
);

async function cutAfterTool(lab: Lab, torn: boolean) {
  await lab.start("beforeFinish");
  const a = await lab.connect();
  const job = await a.submit("V5_READ276");
  const prompt = await a.event("approval.request");
  const pid = await lab.runnerPid(a);
  const queued = await a.submit("V5_AFTERTOOL");
  await Bun.sleep(520);
  a.answer(prompt.id, "once");
  await until(() => existsSync(lab.barrier));
  expect(lab.model.posts).toHaveLength(2);
  expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain(sample);
  await stopBoth(lab, pid);
  const file = join(lab.p.sessions, lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file);
  const good = readFileSync(file);
  const rows = good.toString().trimEnd().split("\n");
  const i = rows.findIndex((line) => JSON.parse(line).data?.id === job.id);
  expect(i).toBeGreaterThan(0);
  const prefix = rows.slice(0, i).join("\n") + "\n";
  expect(prefix).toContain(sample);
  expect(prefix).toContain("FINISH_V5_READ276");
  // Simulate a lost or torn final record in the disposable SDK fixture.
  writeFileSync(file, prefix + (torn ? rows[i]!.slice(0, 15) : ""));
  await lab.start();
  const peer = await lab.connect();
  await peer.wait(job.id, "uncertain");
  expect((await peer.get(queued.id)).state).toBe("queued");
  expect((await peer.status()).runnerPid).toBeNull();
  expect(lab.model.posts).toHaveLength(2);
  return { peer, id: job.id, queued: queued.id, file, good };
}

test(
  "do not repeat an approved tool after losing its final marker",
  () =>
    run(async (lab) => {
      const { peer, id, queued } = await cutAfterTool(lab, false);
      const ticket = await review(peer, id);
      expect(ticket.priorDecisions.map((d) => d.decision)).toEqual(["once"]);
      expect((await peer.page()).items.at(-1)?.text).toContain("FINISH_V5_READ276");
      expect((await decide(peer, action(ticket, "confirm"))).duplicate).toBe(false);
      await peer.wait(queued);
      expect(lab.sql("SELECT state,receipt,input FROM runs ORDER BY seq LIMIT 1")).toEqual([
        { state: "resolved", receipt: null, input: null },
      ]);
      expect(lab.model.posts).toHaveLength(3);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
      expect(JSON.stringify(lab.model.posts[2]!.messages)).toContain("V5_AFTERTOOL");
    }),
  30000,
);

test(
  "block a manual retry when the missing receipt reappears",
  () =>
    run(async (lab) => {
      const { peer, id, queued, file, good } = await cutAfterTool(lab, true);
      await expect(review(peer, id)).rejects.toThrow("history_unavailable");
      expect((await peer.get(id)).state).toBe("uncertain");
      writeFileSync(file, good);
      const ticket = await review(peer, id);
      expect(ticket.canRetry).toBe(false);
      expect(ticket).toMatchObject({ hasCompletionEvidence: true });
      await expect(decide(peer, { ...action(ticket, "retry"), acceptReplayRisk: true })).rejects.toThrow(
        "unsafe_retry",
      );
      expect((await peer.get(queued)).state).toBe("queued");
      expect(lab.model.posts).toHaveLength(2);
      const cmd = action(ticket, "confirm");
      expect((await decide(peer, cmd)).duplicate).toBe(false);
      await peer.wait(queued);
      expect((await decide(peer, cmd)).duplicate).toBe(true);
      expect((await peer.get(id)).state).toBe("resolved");
      expect(lab.model.posts).toHaveLength(3);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
    }),
  30000,
);

test(
  "fence a committed retry when the reviewed journal is restored before dispatch",
  () =>
    run(async (lab) => {
      const { id, queued, file, good } = await cutAfterTool(lab, false);
      await lab.stopServer();
      await lab.start("afterResolution");
      const author = await lab.connect();
      const first = await review(author, id);
      expect(first.canRetry).toBe(true);
      const cmd = { ...action(first, "retry"), acceptReplayRisk: true };
      const reply = decide(author, cmd).catch((error) => error.message);
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      expect(await reply).toBe("disconnected");
      expect(lab.sql("SELECT action FROM resolutions")).toEqual([{ action: "retry" }]);
      expect(lab.sql("SELECT state FROM runs ORDER BY seq")).toEqual([
        { state: "queued" },
        { state: "queued" },
      ]);
      // The restored marker belongs to the retired attempt. The consent to replay
      // was given against the old bytes and cannot authorize a different journal.
      writeFileSync(file, good);
      await lab.start();
      const fresh = await lab.connect();
      await until(async () => {
        const job = await fresh.get(id);
        return ["uncertain", "waiting", "completed", "failed"].includes(job.state);
      });
      expect(lab.model.posts).toHaveLength(2);
      expect((await fresh.get(id)).state).toBe("uncertain");
      expect((await fresh.get(queued)).state).toBe("queued");
      expect(fresh.frames.some((f) => f.method === "approval.request")).toBe(false);
      expect((await decide(fresh, cmd)).duplicate).toBe(true);
      expect((await fresh.get(id)).state).toBe("uncertain");
      expect(readFileSync(file).equals(good)).toBe(true);
      const latest = await review(fresh, id);
      expect(latest).toMatchObject({ canRetry: false, hasCompletionEvidence: true, retryCount: 1 });
      await expect(decide(fresh, { ...action(latest, "retry"), acceptReplayRisk: true })).rejects.toThrow(
        "unsafe_retry",
      );
      await decide(fresh, action(latest, "confirm"));
      await fresh.wait(queued);
      expect(lab.model.posts).toHaveLength(3);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
      expect(lab.sql("SELECT action FROM resolutions ORDER BY rowid")).toEqual([
        { action: "retry" },
        { action: "confirm" },
      ]);
      expect((await fresh.get(id)).state).toBe("resolved");
    }),
  30000,
);

test(
  "reject a plausible receipt outside the authorized branch",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect();
      await a.wait((await a.submit("V5_OLD")).id);
      const first = (await a.page()).items.at(-1)!.id;
      const pid = await lab.runnerPid(a);
      await lab.stopServer();
      await lab.start("beforeFinish");
      const b = await lab.connect();
      const job = await b.submit("V5_NEW");
      await until(() => existsSync(lab.barrier));
      await stopBoth(lab, pid);
      const file = join(
        lab.p.sessions,
        lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file,
      );
      const rows = readFileSync(file, "utf8").trimEnd().split("\n");
      const i = rows.findIndex((line) => JSON.parse(line).data?.id === job.id);
      expect(i).toBeGreaterThan(0);
      const marker = JSON.parse(rows[i]!);
      expect(marker.parentId).toBe(marker.data.answer);
      expect(marker.parentId).not.toBe(first);
      marker.parentId = marker.data.answer = first;
      rows[i] = JSON.stringify(marker);
      writeFileSync(file, rows.join("\n") + "\n");
      await lab.start();
      const c = await lab.connect();
      await c.wait(job.id, "uncertain");
      expect(await review(c, job.id)).toMatchObject({
        input: "V5_NEW",
        canRetry: false,
        hasCompletionEvidence: false,
      });
      expect((await c.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(2);
    }),
  30000,
);
