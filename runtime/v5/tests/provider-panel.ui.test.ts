import { beforeAll, expect, test } from "bun:test";
import { dashboard } from "../protocol.ts";
import { providerConfigChange } from "../provider-config.ts";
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
  const adding = mode === "oauth-live-manage";
  const input = mode === "oauth-input";
  const prompt = "84d3c769-2220-41a3-a615-14f2ceb059c1";
  let answered = false;
  const confirmed = adding || input ? "2" : "local";
  const attempt = "ed11380a-32ce-4cb7-9614-e35e3efe0aa1";
  let polls = 0;
  let customGeneration = 10;
  let customItems: { id: string; api: string; baseUrl: string; anonymous: boolean; hasKey: boolean;
    models: { id: string; name?: string }[] }[] = [];
  const customDirectory = () => ({ revision: customGeneration.toString(16).repeat(64), writable: !readonly,
    apis: ["openai-completions"], items: customItems });
  const configured = () => mode === "oauth-focus" || (oauth ? adding || linked : !unconfigured);
  const candidates = [
    { id: "first", title: "云海", provider: "local", context: 32000, levels: ["low"], defaultLevel: "low", vision: true },
    { id: "second", title: "青山", provider: "local", context: 128000, levels: [], vision: false },
  ].slice(0, mode === "oauth-guide" ? 1 : 2);
  const revision = "a".repeat(64);
  const mark = { icon: "provider:sample-lab", text: "SL" };
  const model = "first";
  const accounts = () => [{ id: "starter", state: "available" },
    ...(linked ? [{ id: "second-id", state: "available" }] : []), { id: "gone", state: "expired" }];
  const list = () => oauth ? { providers: adding || linked ? [{
    id: "local", origin: "https://demo.invalid", method: adding || input ? "accounts" : "key",
    accounts: input ? [{ id: confirmed, state: "available", pinnable: false }] : adding ? [{ id: "1", state: "available" }, ...(linked ? [{ id: confirmed, state: "available" }] : [])] : [],
  }] : [], provider: adding || linked ? "local" : undefined } : ({ providers: mode === "empty" ? [] :
    [{ id: "local", origin: "https://demo.invalid", method: "accounts", accounts: stale ? accounts().slice(-1) : accounts() }],
    provider: unconfigured ? undefined : "local", account: stale ? "gone" : fixed });
  const byAccount = mode === "personal-accounts";
  const personal = mode === "personal" || byAccount, billing = mode === "project" || personal;
  const action = (billing ? "billing-panel-" : "provider-panel-") + mode;
  let reportCount = 0;
  const response = await peer(action, (q, send) => {
    const reply = (result: unknown) => send({ jsonrpc: "2.0", id: q.id, result });
    const { conversation, account } = q.params;
    switch (q.method) {
      case "sessions.page": return reply({ items: [], revision: 0, next: null });
      case "service.info": return reply({ configured: configured(), project: true, active: 0, running: false, stopping: false });
      case "sessions.edit":
        if (conversation) reads.push("edit");
        return reply({ conversation, access: conversation && !readonly ? "edit" : "observe" });
      case "approvals.focus": return reply({ conversation });
      case "runs.list": return reply([]);
      case "sessions.snapshot": return reply({ items: [], version: "empty", usage: mode === "project" ?
        { model, account: "starter", capacity: 32000, used: 16, categories: [0, 0, 0, 0, 0, 16], input: 8,
          output: 0, cacheRead: 6, cacheWrite: 2, total: 16, missing: 0, cost: 0 } : undefined });
      case "models.list": {
        if (mode === "oauth-custom-manage") {
          const items = customItems.flatMap(row => row.models.map(entry => ({
            id: row.id + "/" + entry.id, provider: row.id, title: entry.name ?? entry.id, context: 64000, levels: [],
          })));
          return reply({ items, model: items[0]?.id ?? "" });
        }
        return reply({ items: configured() ? candidates : [], model: configured() ? model : "" });
      }
      case "models.browse": return reply({
        revision, writable: !readonly && mode !== "denied-desktop", chains: [], recent: 0, kinds: ["chat"], presets: [], deletable: [],
        roles: [{ id: "default", section: "chat", automatic: true }], points: [],
        items: candidates.map(item => ({ ...item, kind: "chat", selector: "local/" + item.id })),
      });
      case "usage.dashboard": {
        writes.push([q.method, q.params]);
        if (++reportCount === 3)
          return send({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "unavailable" } });
        const report = usage(personal, reportCount);
        if (!byAccount) return reply(report);
        const { quota, ...details } = report.details!;
        const owner = quota!.provider;
        const account = (id: string, label?: string, remaining?: number) => ({
          provider: owner, account: id,
          report: label ? { provider: owner, fetchedAt: report.generatedAt,
            limits: [{ label, unit: "credits", remaining, limit: 100 }] } : undefined,
        });
        const first = account("101", "个人一号额度", 17);
        const accountQuotas = reportCount === 1 ? [first, account("102", "个人二号额度", 0), account("103")]
          : [account("102"), first, account("103")];
        return reply(dashboard.parse({ ...report, details: { ...details, accountQuotas } }));
      }
      case "providers.list": return reply(list());
      case "providers.custom": return reply(customDirectory());
      case "providers.configureCustom": {
        writes.push([q.method, q.params]);
        expect(q.params.revision).toBe(customDirectory().revision);
        const change = providerConfigChange.parse(q.params.change);
        const prior = customItems.find(row => row.id === change.id);
        customItems = change.action === "delete" ? [] : [{
          id: change.id, api: change.api ?? prior?.api ?? "openai-completions", baseUrl: change.baseUrl, anonymous: change.apiKey === null,
          hasKey: typeof change.apiKey === "string" || change.apiKey === undefined && prior?.hasKey === true,
          models: change.models,
        }];
        customGeneration++;
        return reply(customDirectory());
      }
      case "providers.methods":
        reads.push("methods");
        return reply({ revision, groups: [
          { title: "Other", label: "Other", methods: [
            { id: "disabled", mark, name: "已停用", provider: "other", kind: "custom", available: false, accounts: [] },
          ] },
          { title: "Local", label: "本地授权", methods: [
            { id: "password", mark, name: "独立密钥", provider: "different", kind: "api-key", available: true, accounts: [] },
            { id: "device", mark, name: "设备授权", provider: "local", kind: input ? "api-key" : browserKind, available: true,
              ...(input ? { interactive: true } : oauth && { browser: true }),
              accounts: input ? [{ id: linked ? confirmed : "local", state: linked ? "signedIn" : "signedOut" }] : adding ? [
                { id: "1", state: "signedIn" },
                ...(linked ? [{ id: confirmed, state: "signedIn" }] : []),
                { id: "local", state: "signedOut" },
              ] : stale ? [{ id: "gone", state: "expired" }] : unconfigured ? [] :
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
        if (input && polls > 0 && !answered) return reply({
          state: "input", id: prompt, message: "合成密钥输入", secret: true, placeholder: "示例",
        });
        if (++polls === 1 || !input && !oauthCancel && polls <= 4)
          return reply({ state: "browser", url: "https://demo.invalid/verify", instructions: "合成设备提示" });
        if (oauthCancel) {
          pending = () => reply({ state: "signedIn", account: "local" });
          return;
        }
        linked = true;
        return reply({ state: "signedIn", account: confirmed });
      case "providers.answer":
        writes.push([q.method, q.params]);
        answered = true;
        return reply({ accepted: true });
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
    ...(oauth ? ["deviceAuthorization"] : []), ...(input ? ["providerInput"] : [])]);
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

test("M5.1 manage custom providers from native settings", async () => {
  const { writes } = await panel("oauth-custom-manage");
  const draft = { id: "custom-fixture", baseUrl: "https://custom.invalid/v1", api: "openai-completions",
    models: [{ id: "demo", name: "示例模型" }] };
  expect(writes).toEqual([
    ["providers.configureCustom", { conversation: "main", revision: "a".repeat(64),
      change: { action: "add", ...draft, apiKey: "synthetic-panel-key" } }],
    ["providers.configureCustom", { conversation: "main", revision: "b".repeat(64),
      change: { action: "edit", ...draft, baseUrl: "https://updated.invalid/v1" } }],
    ["providers.configureCustom", { conversation: "main", revision: "c".repeat(64), change: { action: "delete", id: draft.id } }],
  ]);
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
  expect((await panel("oauth-live-manage", "oauth-code")).writes).toEqual([
    ["providers.login", personal], ["providers.logout", { ...personal, account: "2", scope: "local" }],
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

test("M5.5 keep personal quota windows separate by SDK account", async () => {
  expect((await panel("personal-accounts")).writes).toEqual([false, true].map(reportRequest));
});

test("M5.1 reconnect when the pinned provider has disappeared", async () => {
  expect((await panel("stale-manage")).writes).toEqual([]);
});

test("M5.1 preserve the confirmed session when desktop configuration is read only", async () => {
  expect((await panel("denied-desktop")).writes).toEqual([
    ["providers.choose", { ...choose, model: "second", account: "starter" }],
  ]);
});

test("M5.1 present the SDK credential prompt in the native wizard", async () => {
  expect((await panel("oauth-input")).writes).toEqual([
    ["providers.login", { ...login, account: "local" }],
    ["providers.answer", { attempt: "ed11380a-32ce-4cb7-9614-e35e3efe0aa1",
      prompt: "84d3c769-2220-41a3-a615-14f2ceb059c1", value: "sk-isolated-ui-fixture" }],
  ]);
});
