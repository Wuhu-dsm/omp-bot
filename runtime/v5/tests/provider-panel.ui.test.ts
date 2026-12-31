import { beforeAll, expect, test } from "bun:test";
import { dashboard } from "../protocol.ts";
import { peer } from "./desktop.ts";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

test("isolate the provisioned desktop profile from other workspaces", async () => {
  expect(await windowCase("personal")).toEqual(["default", "default", "kimi", "workspace"]);
});

async function panel(mode: string, browserKind: "device-code" | "oauth-code" = "device-code") {
  const writes: unknown[] = [], reads: string[] = [];
  let linked = false, fixed: string | undefined, pending: (() => void) | undefined;
  const stale = mode === "stale-manage", readonly = mode === "observe";
  const unconfigured = mode === "empty" || stale;
  const oauth = mode.startsWith("oauth-"), oauthCancel = mode === "oauth-cancel-manage";
  const attempt = "ed11380a-32ce-4cb7-9614-e35e3efe0aa1";
  let polls = 0;
  const configured = () => mode === "oauth-focus" || (oauth ? linked : !unconfigured);
  const candidates = [
    { id: "first", title: "云海", provider: "local", context: 32000, levels: ["low"], defaultLevel: "low", vision: true },
    { id: "second", title: "青山", provider: "local", context: 128000, levels: [], vision: false },
  ].slice(0, mode === "oauth-guide" ? 1 : 2);
  const revision = "a".repeat(64);
  const mark = { icon: "provider:sample-lab", text: "SL" };
  const model = "first";
  const accounts = () => [{ id: "starter", state: "available" },
    ...(linked ? [{ id: "second-id", state: "available" }] : []), { id: "gone", state: "expired" }];
  const list = () => oauth ? { providers: linked ? [{ id: "local", origin: "https://demo.invalid", method: "key", accounts: [] }] : [],
    provider: linked ? "local" : undefined } : ({ providers: mode === "empty" ? [] :
    [{ id: "local", origin: "https://demo.invalid", method: "accounts", accounts: stale ? accounts().slice(-1) : accounts() }],
    provider: unconfigured ? undefined : "local", account: stale ? "gone" : fixed });
  const personal = mode === "personal", billing = mode === "project" || personal;
  const action = (billing ? "billing-panel-" : "provider-panel-") + mode;
  let reportCount = 0;
  const response = await peer(action, (q, send) => {
    const reply = (result: unknown) => send({ jsonrpc: "2.0", id: q.id, result });
    const { conversation, account } = q.params;
    switch (q.method) {
      case "sessions.page": return reply({ items: [], revision: 0, next: null });
      case "service.info": return reply({ configured: configured(), ...(personal || oauth ? { chatOnly: true } : { project: true }), active: 0, running: false, stopping: false });
      case "sessions.edit":
        if (conversation) reads.push("edit");
        return reply({ conversation, access: conversation && !readonly ? "edit" : "observe" });
      case "approvals.focus": return reply({ conversation });
      case "runs.list": return reply([]);
      case "sessions.snapshot": return reply({ items: [], version: "empty", usage: mode === "project" ?
        { model, account: "starter", capacity: 32000, used: 16, categories: [0, 0, 0, 0, 0, 16], input: 8,
          output: 0, cacheRead: 6, cacheWrite: 2, total: 16, missing: 0, cost: 0 } : undefined });
      case "models.list": return reply({ items: configured() ? candidates : [], model: configured() ? model : "" });
      case "models.browse": return reply({
        revision, writable: !readonly && mode !== "denied-desktop", chains: [], recent: 0, kinds: ["chat"], presets: [], deletable: [],
        roles: [{ id: "default", section: "chat", automatic: true }], points: [],
        items: candidates.map(item => ({ ...item, kind: "chat", selector: "local/" + item.id })),
      });
      case "usage.dashboard": {
        writes.push([q.method, q.params]);
        if (++reportCount === 3)
          return send({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "unavailable" } });
        return reply(usage(personal, reportCount));
      }
      case "providers.list": return reply(list());
      case "providers.methods":
        reads.push("methods");
        return reply({ revision, groups: [
          { title: "Other", label: "Other", methods: [
            { id: "disabled", mark, name: "已停用", provider: "other", kind: "custom", available: false, accounts: [] },
          ] },
          { title: "Local", label: "本地授权", methods: [
            { id: "password", mark, name: "独立密钥", provider: "different", kind: "api-key", available: true, accounts: [] },
            { id: "device", mark, name: "设备授权", provider: "local", kind: browserKind, available: true,
              ...(oauth && { browser: true }),
              accounts: stale ? [{ id: "gone", state: "expired" }] : unconfigured ? [] :
                [{ id: oauth ? "local" : "second-id", state: linked ? "signedIn" : "signedOut" }] },
          ] },
        ] });
      case "providers.login":
        writes.push([q.method, q.params]);
        if (oauth) return reply({ account, state: "authorizing", attempt });
        if (mode === "cancel") {
          pending = () => reply({ account, state: "signedIn" });
          return;
        }
        linked = true;
        return reply({ account, state: "signedIn" });
      case "providers.deviceStatus":
        expect(q.params).toEqual({ attempt });
        if (mode === "oauth-focus") return reply({ state: "waiting" });
        if (++polls === 1 || !oauthCancel && polls <= 4)
          return reply({ state: "browser", url: "https://demo.invalid/verify", instructions: "合成设备提示" });
        if (oauthCancel) {
          pending = () => reply({ state: "signedIn", account: "local" });
          return;
        }
        linked = true;
        return reply({ state: "signedIn", account: "local" });
      case "providers.cancel":
        writes.push([q.method, q.params]);
        reply({ cancelled: true });
        return pending?.();
      case "providers.logout":
        writes.push([q.method, q.params]);
        linked = false;
        return reply({ account, state: "signedOut", remote: "notRequested" });
      case "providers.choose":
        writes.push([q.method, q.params]);
        fixed = typeof account === "string" ? account : undefined;
        return reply(list());
      case "models.configure":
        writes.push([q.method, q.params]);
        return reply({ revision: "b".repeat(64), applied: true });
      default:
        writes.push(q.method);
        return reply({});
    }
  }, (root, action) => windowCase(action, root), ["providers", "models", "modelCenter", "usageDashboard", "usageDetails",
    ...(oauth ? ["deviceAuthorization"] : [])]);
  expect(response).toEqual([action]);
  return { writes, reads };
}

const login = { conversation: "main", account: "second-id", method: "device", revision: "a".repeat(64), confirm: true };
const choose = { conversation: "main", provider: "local" };

test("M5.1 guide a new session and confirm desktop defaults separately", async () => {
  for (const mode of ["session", "desktop"]) {
    const { reads, writes } = await panel(mode);
    expect(reads.slice(0, 2)).toEqual(["methods", "edit"]);
    expect(writes).toEqual([
      ["providers.choose", { ...choose, model: "second", account: "starter" }],
      ...(mode === "desktop" ? [["models.configure", {
        conversation: "main", revision: "a".repeat(64), scope: "desktop", confirm: true,
        change: { action: "assign", role: "default", model: "second" },
      }]] : []),
    ]);
  }
});

test("M5.1 browse sign-in options and manage an authorized local account", async () => {
  expect((await panel("manage")).writes).toEqual([
    ["providers.login", login], ["providers.choose", { ...choose, account: "second-id" }],
    ["providers.logout", { ...login, scope: "local" }], ["providers.choose", choose],
  ]);
  for (const mode of ["observe", "empty"]) expect((await panel(mode)).writes).toEqual([]);
});

test("M5.1 cancel pending device sign-in when the sheet closes", async () => {
  expect((await panel("cancel")).writes).toEqual([
    ["providers.login", login], ["providers.cancel", { conversation: "main", account: "second-id" }],
  ]);
});

test("M5.1 present interactive device authorization and local sign out", async () => {
  const personal = { ...login, account: "local" };
  expect((await panel("oauth-guide")).writes).toEqual([["providers.login", personal]]);
  expect((await panel("oauth-guide", "oauth-code")).writes).toEqual([["providers.login", personal]]);
  expect((await panel("oauth-live-manage")).writes).toEqual([
    ["providers.login", personal], ["providers.logout", { ...personal, scope: "local" }],
  ]);
  expect((await panel("oauth-cancel-manage")).writes).toEqual([
    ["providers.login", personal],
    ["providers.cancel", { conversation: "main", account: "local", attempt: "ed11380a-32ce-4cb7-9614-e35e3efe0aa1" }],
  ]);
});

test("M5.1 keep device authorization keystrokes out of the covered draft", async () => {
  const { writes } = await panel("oauth-focus");
  expect(writes).not.toContain("runs.submit");
  expect(writes.filter(write => Array.isArray(write) && write[0] === "providers.login").length).toBeLessThanOrEqual(1);
});

function usage(personal: boolean, visit: number) {
  const provider = "local", generatedAt = Date.parse("2026-12-05T13:00:00Z") + visit;
  const days = Array.from({ length: 370 }, (_, i) => ({
    day: new Date(generatedAt - (369 - i) * 86400000).toISOString().slice(0, 10),
    level: i === 369 ? 4 : 0, requests: i === 369 ? 3 : 0, cost: 0,
  }));
  const present = personal && visit < 4, resetAt = generatedAt + 18000000;
  const owner = visit === 1 ? provider : "other";
  const values = { input: 8, output: 0, cacheRead: 6, cacheWrite: 2 };
  const settled = { provider, model: "first", requests: 1, ...values, total: 16, missing: 0, cost: 0 };
  const quota = { provider, fetchedAt: generatedAt, limits: [
    { label: "Total quota", unit: "unknown", limit: 90, remaining: visit === 1 ? 20 : undefined },
    { label: "5h limit", unit: "credits", status: "exhausted", used: 100, remaining: 0,
      limit: 100, remainingFraction: 0, durationMs: 18000000, resetAt },
  ], resetCredits: { bankedCount: 1, redeemableCount: 0, expiresAt: resetAt } };
  return dashboard.parse({
    days, generatedAt, partial: true, priced: false, activeDays: 1, longestStreak: 1,
    totalRequests: 3, monthRequests: 3, totalCost: 0, monthCost: 0,
    models: [settled, { ...settled, model: "second", missing: 1, requests: 2 }],
    providers: present ? [{ provider, name: "Local", windows: [{ label: "5h limit", resetAt }] }] : [],
    quotaStatus: present ? "available" : personal ? "unavailable" : "unsupported",
    details: { timeZone: "Asia/Shanghai", ...(personal ? { quota: present ? quota : undefined } : {
      advisors: [{ ...settled, model: "second" }],
      policy: { defaultReservePct: 7, accounts: [{ id: "starter", provider: owner, priority: 0, reservePct: 12 }] },
      attribution: visit === 1 ? [{ provider, account: "starter", model: "first", requests: 1, ...values, tokens: 16, cost: 0 }] : [],
      budgets: [{ model: "first", unit: "turns", remaining: 0, limit: 4, paused: true }],
    }) },
  });
}

const reportRequest = (refresh: boolean) => ["usage.dashboard", { refresh, details: true }];

test("M5.5 show account policy and paused budgets in project billing", async () => {
  expect((await panel("project")).writes).toEqual([reportRequest(false), reportRequest(true)]);
});

test("M5.5 clear stale personal balances and keep reported zero distinct", async () => {
  expect((await panel("personal")).writes).toEqual([false, true, true, true].map(reportRequest));
});

test("M5.1 reconnect when the pinned provider has disappeared", async () => {
  expect((await panel("stale-manage")).writes).toEqual([]);
});

test("M5.1 preserve the confirmed session when desktop configuration is read only", async () => {
  expect((await panel("denied-desktop")).writes).toEqual([
    ["providers.choose", { ...choose, model: "second", account: "starter" }],
  ]);
});
