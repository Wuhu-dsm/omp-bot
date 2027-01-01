import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { center } from "../model-center.ts";
import { dashboard } from "../protocol.ts";
import { peer } from "./desktop.ts";
import { photo } from "./photo.ts";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

async function modelWindow(mode: "project-panels" | "project-quick" | "project-choice" | "project-vision" | "project-reply" | "project-usage" | "project-usage-details" | "personal-usage-details") {
  const personal = mode === "personal-usage-details";
  const details = personal || mode === "project-usage-details";
  const choices: string[] = [], submitted: string[] = [];
  const provider = "local", context = 32768;
  const items = [
    { id: "first", title: "星河", provider, selector: "local/first", context, vision: true, levels: ["low", "high", "max"], defaultLevel: "high" },
    { id: "second", title: "清风", provider, selector: "local/second", context, vision: false, levels: ["auto", "low", "high"], defaultLevel: "low" },
    { id: "opaque", title: "星河", provider: "external", selector: "external/opaque", context, levels: [] },
  ];
  let model = "first", effort = "high";
  let answerLate: (() => void) | undefined;
  const run = { id: "moving", conversation: "main", seq: 1, state: "running", model, effort };
  const previous = { id: "past", role: "assistant", text: "第一段答案", thinking: "公开摘要甲" };
  const answer = { id: "answer", role: "assistant", text: "修订🐾", thinking: "公开摘要乙" };
  let started = false, workspace = "";
  const counters = { input: 100, output: 22, cacheRead: 50, cacheWrite: 50, total: 222, missing: 0, cost: 0.125 };
  const usage = { model, ...counters, capacity: context, threshold: 24576, used: 2560,
    categories: [900, 400, 0, 200, 120, 940],
    context: { tokens: [900, 200, 120, 400, 0, 400, 200, 0, 165, 175], free: 22016, reserve: 8192 } };
  const ui = await peer(mode, (query, send) => {
    const reply = (result: unknown) => send({ jsonrpc: "2.0", id: query.id, result });
    const { conversation } = query.params;
    switch (query.method) {
      case "sessions.page": return reply({ items: [], revision: 0, next: null });
      case "service.info": return reply({ configured: true, model: "星河", vision: true,
        project: true, workspace,
        active: 0, running: false, stopping: false });
      case "sessions.edit": return reply({ conversation, access: conversation ? "edit" : "observe" });
      case "approvals.focus": return reply({ conversation });
      case "runs.list": return reply(started ? [run] : []);
      case "usage.dashboard":
        if (details) {
          const refresh = Boolean(query.params.refresh);
          submitted.push(JSON.stringify(query.params.details) + ":" + refresh);
          if (submitted.length === 2)
            return send({ jsonrpc: "2.0", id: query.id, error: { code: -32000, message: "unavailable" } });
          const generatedAt = Date.parse("2025-01-04T00:00:00Z"), resetAt = generatedAt + 18000000;
          const days = Array.from({ length: 371 }, (_, i) => {
            const day = new Date(generatedAt - (370 - i) * 86400000).toISOString().slice(0, 10);
            return i === 370 ? { day, level: 4, requests: 4, cost: 0.25 } : { day, level: 0, requests: 0, cost: 0 };
          });
          const available = personal && !refresh;
          const quota = { provider, fetchedAt: generatedAt, limits: [
            { label: "monthly", unit: "credits", remaining: 17, durationMs: 18000000, resetAt },
          ] };
          return reply(dashboard.parse({ generatedAt, partial: true, priced: true, days,
            quotaStatus: !personal ? "unsupported" : refresh ? "unavailable" : "available",
            providers: available ? [{ provider, name: provider, windows: [{ label: "monthly", resetAt }] }] : [],
            activeDays: 1, longestStreak: 1, totalRequests: 4, monthRequests: 4, totalCost: 0.25, monthCost: 0.25,
            models: [
              { ...counters, provider, model, requests: 1, output: 0, total: 200 },
              { ...counters, provider, model: "mixed", requests: 2, missing: 1 },
              { provider, model: "unknown", requests: 1, missing: 1,
                input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 },
            ], details: { timeZone: "Asia/Shanghai", quota: available ? quota : undefined,
              ...(!personal && {
                policy: { defaultReservePct: 11, accounts: [{ provider, id: "synthetic", priority: 12 }] },
                budgets: [{ model, limit: 1, remaining: 0, unit: "turns", paused: true }],
              }) },
          }));
        }
        return reply({ generatedAt: 123456, partial: true, quotaStatus: "unsupported", priced: true,
          providers: [], days: [{ day: "2025-01-01", level: 1, requests: 3, cost: 0.125 }],
          activeDays: 1, longestStreak: 1, totalRequests: 3, monthRequests: 3, totalCost: 0.125, monthCost: 0.125,
          models: [{ ...counters, missing: 2, provider, model, requests: 3 }] });
      case "sessions.snapshot":
        if (mode === "project-usage" && conversation === "main") return reply({ items: [], version: "seen", usage });
        if (mode === "project-usage" && conversation === "missing") return reply({ items: [], version: "partial",
          usage: { ...usage, model: "second", missing: 2, cost: 0, used: 1024, categories: [700, 0, 0, 0, 0, 324],
            context: { tokens: [700, 0, 0, 0, 0, 100, 224, 0, 0, 0], free: 23552, reserve: 8192 } } });
        if (mode !== "project-reply") return reply({ items: [], version: "empty" });
        return reply(run.state === "completed" ? { items: [previous, answer], version: "b" } :
          { items: [previous], version: "a" });
      case "runs.get": {
        const notify = (method: string, params: object) => send({ jsonrpc: "2.0", method, params });
        const delta = (seq: number, text: string, params = {}) =>
          notify("message.delta", { id: run.id, seq, text, ...params });
        const draft = "临时🐈";
        switch (query.params.id) {
          case "starting": started = true; notify("run.changed", run); break;
          case "thinking": delta(1, answer.thinking, { kind: "summary" }); break;
          case "draft": delta(2, draft); break;
          case "revise":
            delta(3, "修", { kind: "replace", replaceBytes: Buffer.byteLength(draft) });
            delta(4, "订🐾", { kind: "replace", replaceBytes: 0 });
            break;
          case "finish": run.state = "completed"; notify("run.changed", run); break;
          default: throw Error("unexpected checkpoint");
        }
        return reply(run);
      }
      case "commands.list": return reply({ commands: [
        { name: "modelpreset", aliases: [], kind: "builtin", arguments: true, subcommands: [
          { name: "list", argument: false }, { name: "save", argument: true }, { name: "switch", argument: true },
          { name: "clear", argument: false }, { name: "delete", argument: true },
        ] },
        { name: "model", aliases: ["models"], kind: "builtin", arguments: true },
        { name: "switch", aliases: [], kind: "builtin", arguments: true },
        { name: "settings", aliases: [], kind: "builtin", arguments: false },
        { name: "login", aliases: [], kind: "builtin", arguments: true },
        { name: "logout", aliases: [], kind: "builtin", arguments: true },
      ] });
      case "models.browse": {
        const roles = [
          { id: "slow", section: "chat", automatic: false, selector: items[1]!.selector, cycle: 1, effort: "high",
            quick: { model: "second", effort: "high" } },
          { id: "reviewer", section: "chat", automatic: false, selector: items[1]!.selector, cycle: 2, effort: "inherit",
            quick: { model: "second", effort: "high" } },
          { id: "default", section: "chat", automatic: true, selector: items[0]!.selector },
          { id: "vision", section: "chat", automatic: false, selector: items[0]!.selector },
        ];
        const catalog = items.map(item => ({
          ...item, kind: "chat", clamped: item.id === "second" ? { max: "high" } : undefined,
        }));
        if (query.params.query === "second") {
          return reply(center.parse({ revision: "c".repeat(64), writable: true, items: [catalog[1]],
            roles, currentRole: "reviewer", recent: 0, kinds: ["chat"], presets: [], deletable: [], points: [], chains: [] }));
        }
        return reply(center.parse({ revision: "c".repeat(64), writable: true, items: catalog,
          roles, currentRole: "reviewer", recent: 1, kinds: ["chat"], presets: ["日常"], active: "日常", deletable: [],
          points: [{ selector: items[0]!.selector, price: 2, intelligence: 47, routes: [items[0]!.selector] }],
          chains: [] }));
      }
      case "models.choose":
        choices.push([conversation, query.params.model, query.params.effort, query.params.role].filter(Boolean).join("/"));
        model = String(query.params.model);
        effort = String(query.params.effort);
        return reply({ items, model, effort, source: "session" });
      case "models.reset":
        choices.push(conversation + "/reset");
        model = "first"; effort = "high";
        return reply({ items, model, effort, source: "project" });
      case "models.list":
        if (conversation === "missing") return reply({ items, model: "second", effort: "auto" });
        if (conversation === "late") {
          answerLate = () => reply({ items, model: "opaque" });
          writeFileSync(join(workspace, "../late-request"), "received");
          return;
        }
        reply({ items, model, effort, source: model === "second" ? "session" : "project" });
        // Serialize the stale reply behind the new selection, regardless of window layout cost.
        if (conversation === "main" && answerLate) {
          answerLate();
          answerLate = undefined;
        }
        return;
      default:
        submitted.push(query.method);
        return reply({});
    }
  }, async (root, action) => {
    workspace = join(root, "workspace");
    writeFileSync(join(root, "draft.png"), photo(32));
    return windowCase(action, root);
  }, ["models", "richReply", "usageDashboard", ...(mode === "project-quick" || mode === "project-panels" ? ["modelCenter"] : []), ...(details ? ["usageDetails"] : [])]);
  expect(answerLate).toBeUndefined();
  return { ui, choices, submitted };
}

test("M5.5 refresh negotiated usage details without carrying missing balances forward", async () => {
  expect(await modelWindow("project-usage-details")).toEqual({
    ui: ["Asia/Shanghai", 12, true, "unsupported"], choices: [], submitted: ["true:false"],
  });
  expect(await modelWindow("personal-usage-details")).toEqual({
    ui: ["Asia/Shanghai", "credits", 17, 18000000, Date.parse("2025-01-04T05:00:00Z"), "unavailable",
      true, [["200", "0", "50", "1"], ["—", "—", "—", "2"], ["—", "—", "—", "1"]], "—"],
    choices: [], submitted: ["true:false", "true:true", "true:false", "true:true"],
  });
});

test("M5.2 route signed model and preset surfaces without submitting commands", async () => {
  expect(await modelWindow("project-panels")).toEqual({
    ui: ["预设", "list", "save", "switch", "clear", "delete", "模型中心", "模型中心", "快选"],
    choices: [], submitted: [],
  });
});

test("M5.2 keep the anchored model and effort stable across pointer travel", async () => {
  expect(await modelWindow("project-quick")).toEqual({
    ui: ["first", "second", "已保留的草稿"], choices: ["main/first/max", "main/second/high", "main/second/high/reviewer"], submitted: [],
  });
});

test("select only advertised efforts and keep cancelled choices local", async () => {
  expect(await modelWindow("project-choice")).toEqual({
    ui: ["前文 ", "清风", "high", "first"], choices: ["main/second/high", "main/reset"], submitted: [],
  });
});

test("guard draft and queued images by the actual target capability", async () => {
  expect(await modelWindow("project-vision")).toEqual({
    ui: ["second", "opaque", "first"], choices: [], submitted: [],
  });
});

test("open only selected project roots in separate native windows", async () => {
  expect(await windowCase("project-picker")).toEqual(["甲", "乙", "甲", "原窗口草稿"]);
});

test("revise visible replies and fold summaries without changing effort", async () => {
  const complete = "公开摘要甲\n\n第一段答案\n\n公开摘要乙\n\n修订🐾";
  expect(await modelWindow("project-reply")).toEqual({
    ui: ["第一段答案\n\n临时🐈", "第一段答案\n\n公开摘要乙\n\n临时🐈", complete, complete],
    choices: [], submitted: [],
  });
});

test("separate measured project context from reserve and absent reports", async () => {
  expect(await modelWindow("project-usage")).toEqual({
    ui: [[900, 200, 120, 400, 0, 400, 200, 0, 165, 175, 8192, 22016],
      [700, 0, 0, 0, 0, 100, 224, 0, 0, 0, 8192, 23552], "暂无用量报告"], choices: [], submitted: [],
  });
});

function living(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") return false; throw e; }
}

async function previewNetwork(port: number) {
  // Query only the client endpoint of this test's still-open page request.
  const proc = Bun.spawn(["/usr/sbin/lsof", "+c", "0", "-nP", "-a", "-iTCP@127.0.0.1:" + port, "-Fpcn"],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 4000 });
  const lines = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw Error("cannot observe the preview connection");
  for (const record of lines.split(/^p/m)) {
    if (record.includes("->127.0.0.1:" + port) && /^c.*WebKit.*Networking/im.test(record))
      return Number(record.split("\n")[0]);
  }
  throw Error("no WebKit network process for isolated preview");
}

test("close isolated local and network previews before removing their home", async () => {
  const root = mkdtempSync("/private/tmp/omp-preview-test-");
  const denied: string[] = [], requests: string[] = [], credentials: string[] = [];
  const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    denied.push(new URL(req.url).pathname);
    return new Response("body{background:red}", { headers: { "content-type": "text/css" } });
  } });
  let storage: string | undefined, network: number | undefined, failure: unknown;
  let recreate: Promise<boolean> | undefined;
  const origin = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const path = new URL(req.url).pathname;
    requests.push(path);
    if (req.headers.has("authorization") || req.headers.has("cookie")) credentials.push(path);
    if (path === "/") return new Response(`<title>回环手册</title><link rel=stylesheet href="/style.css">
      <img src="${other.url}no.png"><link rel=stylesheet href="${other.url}cross.css">
      <script>document.title='执行了';fetch('/script')</script><body>本机回环</body>`,
      { headers: { "content-type": "text/html; charset=utf-8", "set-cookie": "private=synthetic; Path=/" } });
    if (path === "/style.css") {
      try {
        network = await previewNetwork(Number(origin.port));
        const directory = readFileSync(join(root, "storage"), "utf8");
        if (!/^\/private\/tmp\/omp-client-[a-zA-Z0-9]{6}$/.test(directory) || !existsSync(directory))
          throw Error("unexpected preview storage location");
        storage = directory;
        recreate = (async () => {
          const deadline = Date.now() + 15000;
          while (existsSync(directory) && Date.now() < deadline) await Bun.sleep(5);
          if (existsSync(directory)) return false;
          mkdirSync(join(directory, "tmp"), { recursive: true, mode: 0o700 });
          writeFileSync(join(directory, "tmp", "late-cache"), "recreated");
          return true;
        })();
      } catch (error) { failure = error; }
      return new Response("body{background:green}", { headers: { "content-type": "text/css" } });
    }
    return new Response("", { status: 404 });
  } });
  try {
    writeFileSync(join(root, "origin"), origin.url.href);
    const [a, b, swift] = await windowCase<[string, string, number]>("project-preview", root).catch(e => {
      console.error({ requests, denied, credentials, failure });
      throw e;
    });
    expect([a, b]).toEqual(["项目手册", "回环手册"]);
    if (failure) throw failure;
    if (!network || !storage) throw Error("unobserved preview process");
    expect(network).not.toBe(swift);
    expect(living(swift)).toBeFalse();
    const deadline = Date.now() + 6000;
    while (living(network) && Date.now() < deadline) await Bun.sleep(50);
    expect(living(network)).toBeFalse();
    expect(await recreate).toBeTrue();
    for (let i = 0; i < 4; ++i) {
      await Bun.sleep(50);
      expect(existsSync(storage)).toBeFalse();
    }
    expect(requests).toEqual(["/", "/style.css"]);
    expect(credentials).toEqual([]);
    expect(denied).toEqual([]);
  } finally {
    origin.stop(true);
    other.stop(true);
    await recreate;
    if (storage) rmSync(storage, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
}, 45000);

test("retain reading anchors and visible content across rapid panel changes", async () => {
  const root = mkdtempSync("/private/tmp/omp-pages-");
  try {
    for (let i = 0; i < 3; ++i) writeFileSync(join(root, "page-" + i + ".png"), photo(31 + i));
    expect(await windowCase("project-reading", root)).toEqual([
      [1160, 640], [2, 2], [false, false, true, false, false, true],
    ]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("preserve shell controls and focus while project surfaces move", async () => {
  expect(await windowCase("project-shell")).toEqual([["project", "service", "window"], 1, "编辑草稿", 1, 640]);
});
