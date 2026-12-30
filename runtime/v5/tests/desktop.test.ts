import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { credential, profile } from "../profile.ts";
import { Predictions } from "../server/completion.ts";
import { compileDesktop, desktop, peer, type Query } from "./desktop.ts";
import frames from "./desktop.json";

beforeAll(compileDesktop, 240000);

test("classify pasted text and bind local captions to one entry", async () => {
  const root = mkdtempSync("/private/tmp/omp-caption-");
  try {
    expect(await desktop(root, "attachment-policy")).toEqual({
      styles: ["inline", "capsule", "capsule", "local", "inline", "capsule"],
      caption: "2 行文本",
      a: ["原图 1.png", "原图 2.png"],
      b: ["另一个.png"],
      unknown: [],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("match command icons and availability in the native catalog", async () => {
  const catalog = await desktop(import.meta.dir, "command-catalog");
  expect(catalog).toEqual({
    menu: ["/usage", "/btw", "/prediction"],
    children: ["/usage show", "/usage context"],
    denied: ["/prediction"],
    icon: 15, row: 32, side: ["/btw"], sideIcon: "bubble.left.and.bubble.right",
    sideHint: expect.stringContaining("/btw 问题"), titles: ["usage", "btw", "usage show", "usage context"],
    usage: ["gauge.with.dots.needle.50percent", "gauge.with.dots.needle.50percent"],
    prediction: ["text.cursor"], idle: ["/prediction"], running: [],
  });
});

test("discard stale prediction feedback across replacement and release", async () => {
  const p = profile(mkdtempSync("/private/tmp/omp-hints-"));
  const service = new Predictions({ p, port: 0, sdkRoot: p.root, idleMs: 0, approvalMs: 0 });
  const owner = {}, other = {};
  const offer = async (suffix: string) => service.complete(owner, { before: "", prefix: "" }, suffix);
  const save = async (ticket: string, id = owner) => (await service.feedback(id, { ticket, accepted: true })).saved;
  try {
    const old = await offer("旧提示");
    expect(old.ticket).toBeString();
    expect(await offer("")).toEqual({});
    expect(await save(old.ticket!)).toBeFalse();
    const replaced = await offer("更新前");
    const current = await offer("更新后");
    expect(await save(replaced.ticket!)).toBeFalse();
    expect(await save(current.ticket!, other)).toBeFalse();
    expect(await save(current.ticket!)).toBeTrue();
    expect(await save(current.ticket!)).toBeFalse();
    const pending = await offer("断开前");
    service.release(owner, true);
    expect(await save(pending.ticket!)).toBeFalse();
  } finally {
    service.release(owner, true);
    rmSync(p.root, { recursive: true, force: true });
  }
});

test("route interleaved Swift requests and fail pending calls on disconnect", async () => {
  const calls: Query[] = [];
  const value = await peer("wire", (q, send, socket) => {
    calls.push(q);
    if (calls.length === 2) {
      const pending = calls.slice().reverse();
      for (const frame of [frames.approval, frames.delta, frames.closed, frames.rejected]) send(frame);
      for (const call of pending) {
        send({ ...(call.method === "runs.submit" ? frames.submitted : frames.conflict), id: call.id });
      }
      send(frames.changed);
    }
    if (calls.length === 4) socket.end('{"jsonrpc":"2.0","id":');
  });
  expect(calls.map((q) => q.method).sort()).toEqual(["runs.get", "runs.get", "runs.get", "runs.submit"]);
  const token = frames.approval.id;
  expect(value).toMatchObject({
    epoch: 2,
    receipt: "queued",
    duplicate: false,
    checks: [false, true],
    interrupted: 2,
  });
  const events = (value as { events: string[] }).events;
  expect(events.filter((e) => e !== "conflict")).toEqual([
    "ask:" + token + ":读取 note.txt",
    "task-1:示例",
    "closed:" + token,
    "rejected:" + token,
    "task-1:completed",
    "offline",
  ]);
  expect(events.filter((e) => e === "conflict")).toHaveLength(1);
});

test("reject unsafe Swift endpoints before sending credentials", async () => {
  const p = profile(mkdtempSync("/private/tmp/omp-owner-"));
  const token = join(p.bot, "server.token");
  credential(p, "server");
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  try {
    await new Promise<void>((ready) => server.listen(p.api, ready));
    chmodSync(p.api, 0o600);
    const alias = join(p.root, "alias");
    symlinkSync(p.root, alias);
    expect(await desktop(alias, "unsafe")).toEqual({ unsafe: true });
    chmodSync(p.root, 0o755);
    expect(await desktop(p.root, "unsafe")).toEqual({ unsafe: true });
    chmodSync(p.root, 0o700);
    renameSync(token, token + ".real");
    symlinkSync(token + ".real", token);
    expect(await desktop(p.root, "unsafe")).toEqual({ unsafe: true });
    renameSync(token + ".real", token);
    chmodSync(p.api, 0o666);
    expect(await desktop(p.root, "unsafe")).toEqual({ unsafe: true });
    expect(connections).toBe(0);
    await new Promise<void>((done) => server.close(() => done()));
    writeFileSync(p.api, "not a socket");
    expect(await desktop(p.root, "unsafe")).toEqual({ unsafe: true });
  } finally {
    if (server.listening) server.close();
    rmSync(p.root, { recursive: true, force: true });
  }
});

test("discard stale Swift selections and reload on stream gaps", async () => {
  let delayed = 0,
    reads = 0;
  let resumed = false, continued = false;
  const task = { id: "task-1", conversation: "a", state: "running", seq: 1 };
  let locks = 0,
    tickets = 0;
  const value = await peer("stale", (q, send) => {
    const reply = (result: unknown, id = q.id) => send({ jsonrpc: "2.0", id, result });
    const snapshot = (id: string) => ({ items: [{ id, role: "assistant", text: id }], version: id });
    const conversation = q.params.conversation;
    switch (q.method) {
      case "sessions.page":
        return reply({ items: [task], revision: 1, next: null });
      case "service.info":
        const info = { configured: true, active: 1, running: true, stopping: false };
        if (reads === 5) {
          const access = locks++ === 0 ? "locked" : "unexpected";
          if (access === "locked") reply(info);
          return send({ jsonrpc: "2.0", method: "sessions.access", params: { conversation: "lock", access } });
        }
        reply(info);
        if (reads === 2) {
          if (!continued) {
            continued = true;
            return send({ ...frames.delta, params: { ...frames.delta.params, seq: 3, text: "回来" } });
          }
          return send({ ...frames.delta, params: { ...frames.delta.params, seq: 5, text: "do not append" } });
        }
        if (reads === 3) {
          task.state = "completed";
          return send({ ...frames.changed, params: task });
        }
        return;
      case "sessions.edit":
        if (conversation === "a" && reads === 0) send(frames.delta);
        return reply({ conversation, access: conversation ? "edit" : "observe" });
      case "approvals.focus":
        return reply({ conversation });
      case "runs.list":
        if (conversation === "review")
          return reply([{ ...task, conversation, id: "lost", state: "uncertain" }]);
        return reply(conversation === "a" ? [task] : []);
      case "runs.review":
        tickets++;
        return reply({
          id: "lost",
          conversation: "review",
          kind: "prompt",
          recentIds: [],
          priorDecisionCount: 0,
          priorDecisions: [],
          retryCount: 0,
          hasCompletionEvidence: false,
          canRetry: true,
          replayMayRepeatEffects: true,
          token: "temporary" + tickets,
          validForMs: tickets === 1 ? 100 : 5000,
        });
      case "runs.resolve":
        throw Error("expired review was sent");
      case "sessions.snapshot":
        if (conversation === "b" && reads === 2)
          send({ ...frames.delta, params: { ...frames.delta.params, seq: 2, text: "后台" } });
        if (conversation !== "a") return reply({ items: [], version: null });
        if (reads === 2 && !resumed) {
          resumed = true;
          return reply(snapshot("new"));
        }
        reads++;
        if (reads === 1) {
          delayed = q.id;
          return send({ ...frames.changed, params: { ...task, conversation: "marker", id: "marker-1" } });
        }
        if (reads === 2) {
          reply(snapshot("new"));
          return reply(snapshot("old"), delayed);
        }
        if (reads === 3) return reply(snapshot("recovered"));
        if (reads === 4) return reply(snapshot("finished"));
        return send({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "stale_version" } });
    }
  });
  expect(reads).toBe(5);
  expect(tickets).toBe(2);
  expect(locks).toBe(2);
  expect(value).toEqual({
    latest: "recovered",
    selection: "lock",
    locks: [true, false, true],
    fragments: ["示例", "示例后台", "示例后台回来"],
    snapshots: ["finished", "new", "recovered"],
    send: false,
  });
});

test("reject corrupted Swift chunks before exposing bytes", async () => {
  const ids = ["offset", "size", "digest", "end"];
  const value = await peer("broken", (q, send) => {
    const reply = (result: object) => send({ jsonrpc: "2.0", id: q.id, result });
    if (q.method === "sessions.history")
      return reply({
        items: ids.map((id) => ({
          id,
          conversation: "x",
          role: "user",
          text: "abc",
          version: "v",
          canSelect: false,
        })),
        next: null,
        version: "v",
      });
    const { id, offset } = q.params;
    return reply({
      offset: id === "offset" ? 1 : offset,
      next: offset === 0 && id !== "end" ? 1 : null,
      total: id === "size" && offset === 1 ? 4 : 3,
      mimeType: "application/json",
      sha256: createHash("sha256")
        .update(id === "digest" ? "abd" : "abc")
        .digest("hex"),
      data: Buffer.from(offset === 0 ? "a" : "bc").toString("base64"),
    });
  });
  expect(value).toEqual({ bad: ids });
});

test("keep Swift transcript reads bound to one selection and version", async () => {
  let delayed = 0,
    histories = 0, refresh = 0;
  const pages: unknown[] = [];
  const order: string[] = [], terminalOrder: string[] = [];
  let draining = false, completed = false;
  let releaseFocus: (() => void) | undefined;
  const a = { id: "r2", conversation: "a", state: "completed", seq: 2 };
  const b = { ...a, id: "r1", conversation: "b", seq: 1 };
  const value = await peer("browse", (q, send) => {
    const reply = (result: unknown, id = q.id) => send({ jsonrpc: "2.0", id, result });
    const fail = (message: string) => send({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message } });
    const conversation = q.params.conversation;
    const first = conversation === "a" && histories === 0;
    const second = conversation === "b";
    if (first && q.method !== "sessions.history") order.push(q.method);
    if (second) terminalOrder.push(q.method);
    switch (q.method) {
      case "sessions.page":
        pages.push(q.params.cursor);
        if (pages.length === 1) return reply({ items: [b], revision: 1, next: "stale" });
        if (pages.length === 2) return fail("stale_cursor");
        if (pages.length === 3) return reply({ items: [a], revision: 2, next: "next" });
        return reply({ items: [b], revision: 2, next: null });
      case "service.info":
        if (draining) draining = false;
        else releaseFocus?.();
        return reply({ configured: true, active: 0, running: false, stopping: false });
      case "sessions.edit":
        return reply({ conversation, access: conversation ? "edit" : "observe" });
      case "approvals.focus":
        if (first || second) {
          draining = second;
          // Release a serial client too, so the failure identifies the incorrect request order.
          const fallback = setTimeout(() => releaseFocus?.(), 2000);
          releaseFocus = () => {
            clearTimeout(fallback);
            releaseFocus = undefined;
            (first ? order : terminalOrder).push("focus reply");
            reply({ conversation });
          };
          return;
        }
        return reply({ conversation });
      case "runs.list":
        if (first) {
          reply([a]);
          return send({ jsonrpc: "2.0", method: "sessions.access", params: { conversation, access: "locked" } });
        }
        if (second) {
          const terminal = { ...b, id: "b-finished", seq: 4 };
          if (completed) return reply([terminal]);
          completed = true;
          reply([b]);
          return send({ ...frames.changed, params: terminal });
        }
        return reply([a]);
      case "sessions.snapshot":
        const old = { id: "prior", role: "assistant", text: "previous" };
        const more = { id: "next", role: "user", text: "next" };
        if (histories === 3) {
          if (++refresh === 2) return reply({ items: [more], version: "replaced" });
          if (refresh === 3) return reply({ items: [old, more], version: "added" });
        }
        reply({ items: [old], version: "current" });
        if (conversation === "a" && delayed) {
          reply({ items: [], next: null, version: "current" }, delayed);
          delayed = 0;
        }
        return;
      case "sessions.history":
        histories++;
        if (histories > 1) return fail(histories === 2 ? "read_busy" : "history_unavailable");
        delayed = q.id;
        return send({ ...frames.changed, params: { ...a, conversation: "marker", id: "r3", seq: 3 } });
      case "sessions.branches":
        return reply({ items: [], next: null, version: "obsolete" });
      case "sessions.search":
        return reply({ items: [], next: null, version: "current" });
    }
  });
  expect(order).toEqual(["sessions.edit", "approvals.focus", "runs.list", "focus reply", "sessions.snapshot"]);
  expect(terminalOrder).toEqual(["sessions.edit", "approvals.focus", "runs.list", "focus reply", "runs.list", "sessions.snapshot"]);
  expect(refresh).toBe(4);
  expect(pages).toEqual([undefined, "stale", undefined, "next"]);
  expect(value).toEqual({ names: ["a", "b"], hits: 0, send: true });
});

test("limit preview paths to selected siblings", async () => {
  expect(await desktop(import.meta.dir, "reader-paths")).toEqual({ allowed: ["doc.md", "文档.html"] });
});

test("extract visible paragraphs without link destinations", async () => {
  expect(await desktop(import.meta.dir, "reader-visible")).toEqual({
    visible: ["FiLe 👨‍👩‍👧", "**file**"],
    hidden: [],
  });
});
