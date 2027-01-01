import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { credential, profile } from "../profile.ts";
import { Predictions } from "../server/completion.ts";
import { compileDesktop, desktop, peer, drainPreview, type Query } from "./desktop.ts";
import frames from "./desktop.json";
import { api, success } from "../protocol.ts";

beforeAll(compileDesktop, 240000);

test("M5.2 negotiate model identities and capabilities in both directions", async () => {
  const sample = frames.catalog.result;
  const calls: Query[] = [];
  const exchange = (q: Query, send: (msg: object) => boolean) => {
    calls.push(q);
    const result = q.method === "models.list" ? sample : { ...sample, model: q.params.model, effort: q.params.effort };
    send(success(q.method as "models.list" | "models.choose", { ...frames.catalog, id: q.id, result }));
  };
  expect(await peer("models", exchange)).toEqual({ unavailable: true });
  expect(calls).toEqual([]);
  for (const extra of [{ credential: "not-public" }, { tools: 1 }]) {
    const result = { ...sample, items: [{ ...sample.items[1], ...extra }] };
    expect(() => success("models.list", { ...frames.catalog, result })).toThrow();
  }
  expect<unknown>(success("models.list", frames.catalog)).toEqual(frames.catalog);
  expect(await peer("models", exchange, undefined, ["models"])).toEqual({
    model: "beta", effort: "low", features: [[true, false], [false, true], [null, null]],
  });
  expect(calls.map(q => q.method)).toEqual(["models.list", "models.choose"]);
  expect<unknown>(api.parse(calls[1])).toEqual({ ...frames.selection, id: calls[1]!.id });
});

test("classify pasted text and bind local captions to image keys", async () => {
  const root = mkdtempSync("/private/tmp/omp-caption-");
  try {
    expect(await desktop(root, "attachment-policy")).toEqual({
      styles: ["inline", "capsule", "capsule", "local", "inline", "capsule"],
      caption: "2 行文本",
      a: ["原图 1.png", "原图 2.png"],
      b: ["另一个.png"],
      repeat: ["新标题.png"],
      new: [],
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
  const service = new Predictions({ p, sdkRoot: p.root, idleMs: 0, approvalMs: 0 });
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
    service.release(owner);
    expect(await save(pending.ticket!)).toBeFalse();
  } finally {
    service.release(owner);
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

test("drain recreated preview storage without touching sibling profiles", async () => {
  const root = mkdtempSync("/private/tmp/omp-client-");
  const adjacent = mkdtempSync("/private/tmp/omp-client-");
  const sentinel = join(adjacent, "keep");
  writeFileSync(sentinel, "unrelated");
  function recreate() {
    mkdirSync(root, { mode: 0o700, recursive: true });
    writeFileSync(join(root, "late-cache"), "pending");
    symlinkSync(adjacent, join(root, "outside"));
  }
  try {
    const pending = drainPreview(root);
    for (let i = 0; i < 2; ++i) {
      await Bun.sleep(55);
      expect(existsSync(root)).toBeFalse();
      recreate();
    }
    await pending;
    await Bun.sleep(100);
    expect(existsSync(root)).toBeFalse();
    expect(readFileSync(sentinel, "utf8")).toBe("unrelated");

    const wake = setInterval(() => { if (!existsSync(root)) recreate(); }, 20);
    try { await expect(drainPreview(root, 580)).rejects.toThrow("preview storage is still active"); }
    finally { clearInterval(wake); }
    expect(readFileSync(sentinel, "utf8")).toBe("unrelated");
    await expect(drainPreview(join(root, "..", "malformed"))).rejects.toThrow("invalid preview root");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(adjacent, { recursive: true, force: true });
  }
});

test("M5.2 exchange model browser data and explicit role edits over Swift IPC", async () => {
  const selector = "two/beta", backup = "one/alpha", revision = "5".repeat(64);
  const catalog = frames.catalog.result;
  const sample = { ...catalog, model: backup, items: [
    { ...catalog.items[0], id: backup }, { ...catalog.items[1], id: selector },
  ] };
  const owner = { type: "model", id: selector };
  const targets = [{ model: backup, effort: "low" }];
  const row = { ...sample.items[1], selector, kind: "chat", input: ["text"], maximum: 2048,
    providerPattern: "two/*", fallbacks: targets, clamped: { high: "low" },
    accepted: ["slow"], providerTitle: "第二个供应商",
    cost: { input: 1.25, output: 10, cacheRead: 0 }, speed: 36, intelligence: 47 };
  const role = { id: "slow", section: "chat", selector, automatic: false, effort: "low", cycle: 2 };
  const point = { selector, price: 3.5, intelligence: 47, routes: [selector] };
  const custom = { ...role, id: "research", custom: true };
  const detail = { id: "Work", available: true, roles: [role, custom], effort: "high" };
  const page = { revision, writable: true, roles: [role, custom], recent: 1, kinds: ["chat"], detail,
    chains: [{ owner, targets }], fallbackEnabled: true,
    presets: ["Work"], deletable: ["Work"], active: "Work", points: [point], items: [row] };
  const actions = [
    { action: "assign", role: "slow", model: selector, effort: "low" }, { action: "assign", role: "slow" },
    { action: "order", roles: ["default", "slow"] }, { action: "fallback", owner, targets },
    { action: "fallback", owner, targets: [] }, { action: "policy", enabled: false }, { action: "policy", enabled: true },
    { action: "fallback", owner: { type: "provider", id: "two" }, targets: [{ model: backup }] },
    { action: "fallback", owner: { type: "role", id: "slow" }, targets: [{ model: backup }, ...targets] },
    { action: "save", preset: "Work" }, { action: "save", preset: "Work", overwrite: true },
    { action: "use", preset: "Work" }, { action: "use" }, { action: "delete", preset: "Work" },
  ];
  const calls: Query[] = [];
  const exchange = (q: Query, send: (msg: object) => boolean) => {
    calls.push(q);
    const result = q.method === "models.browse" ? page : q.method === "models.cycle" ? sample :
      { revision, applied: q.params.confirm };
    send(success(q.method as "models.browse" | "models.configure" | "models.cycle", { ...frames.catalog, id: q.id, result }));
  };
  for (const negotiated of [["models"], ["modelCenter"]])
    expect(await peer("model-center", exchange, undefined, negotiated)).toEqual({ unavailable: true });
  expect(calls).toBeEmpty();
  const access = ["models", "modelCenter"];
  expect(await peer("model-center", exchange, undefined, access)).toEqual({ selected: backup, revision, compact: null });
  for (const q of calls) expect<unknown>(api.parse(q)).toEqual(q);
  expect<unknown>(calls.map(q => [q.method, q.params])).toEqual([
    ["models.browse", { conversation: "a", provider: "two", query: "同名", role: "slow", kind: "chat", preset: "Work" }],
    ...actions.map((change, index) => ["models.configure", { conversation: "a", revision, change, confirm: index !== 0,
      ...index < 2 && { scope: index ? "session" : "desktop" } }]),
    ["models.cycle", { conversation: "a", direction: "backward" }],
  ]);
  for (const extra of [{ accounts: [] }, { recent: -1 }, { revision: "invalid" }, { roles: [{ ...role, credential: "private" }] },
    { points: [{ ...point, endpoint: "private" }] }, { items: [{ ...row, token: "private" }] },
    { items: [{ ...row, compact: null }] }, { items: [{ ...row, cost: { ...row.cost, secret: "private" } }] },
    { detail: { ...detail, credential: "private" } }, { detail: { ...detail, roles: [{ ...role, token: "private" }] } },
    { chains: [{ owner: { ...owner, key: "private" }, targets }] }, { fallbackEnabled: 1 },
    { chains: [{ owner, targets: [{ model: backup, endpoint: "private" }] }] },
    { items: [{ ...row, fallbacks: [{ model: backup, account: "private" }] }] },
    { items: [{ ...row, accepted: ["invalid/role"] }] },
    { roles: [{ ...role, custom: "yes" }] },
    { detail: { ...detail, roles: [{ ...role, custom: 1 }] } },
    { items: [{ ...row, providerTitle: "" }] },
    { items: [{ ...row, clamped: { max: "missing" } }] },
    { items: [{ ...row, clamped: { low: "auto" } }] },
    { items: [{ ...row, speed: -1 }] }]) {
    const frame = { ...frames.catalog, result: { ...page, ...extra } };
    expect(() => success("models.browse", frame)).toThrow();
    expect(await peer("model-center", (q, send) => send({ ...frame, id: q.id }), undefined, access)).toEqual({ rejected: true });
  }
});
