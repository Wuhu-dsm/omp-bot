import { expect, test } from "bun:test";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import authorization from "../authorizations.json";
import { personalKeyPath, type Options } from "../profile.ts";
import { dashboard } from "../protocol.ts";
import { attach, errorReply, launch, modelReply, preloadSdk, stopPrivateService, withPrivateProfile } from "./host.ts";
import { type Peer, until } from "./fixture.ts";
import { allowRecovery, capabilities as projectCapabilities, projectHost, rateLimit } from "./project-host.ts";
import { photo, upload } from "./photo.ts";
import { policyRows } from "./preference-scenario.ts";
import { responseText } from "./project-reply.ts";
import { readSessions } from "./session-pair.ts";
import { callTools, command, connected, lastResults, nonce, text } from "./tool-scenario.ts";

const capabilities = ["desktop", "usageDashboard", "usageDetails"];
const read = (peer: Peer, refresh = false) =>
  peer.rpc<ReturnType<typeof dashboard.parse>>("usage.dashboard", { refresh, details: true });

function quotaHost(base: Options & { port: number }, reply: (count: number) => Response) {
  const route = authorization.providers.find(row => row.usage)!;
  const calls: string[] = [];
  const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.headers.has("authorization") || request.headers.has("x-api-key")) return new Response(null, { status: 403 });
    calls.push(await request.text());
    return reply(calls.length);
  } });
  const sdkRoot = preloadSdk(base, `
    const send = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      const q = new Request(url, init);
      if (q.method !== "GET" || q.url !== ${JSON.stringify(route.usage)} || q.redirect !== "error" ||
          q.body !== null || [...q.headers.keys()].join() !== "authorization") throw Error("unexpected usage request");
      return send("${local.url}", { method:"POST", redirect:"error",
        body:Bun.hash(q.headers.get("authorization")).toString() });
    };
  `);
  return { route, calls, options: { ...base, sdkRoot, port: 0 }, close: () => local.stop(true) };
}

test("M5.5 read approved quota windows and recheck rotation expiry and refresh", () =>
  withPrivateProfile(async base => {
    const path = personalKeyPath(base.p), one = nonce(), two = nonce(), secret = nonce();
    let reset = 0;
    const { route, calls, options: opts, close } = quotaHost(base, count => {
      if (count === 5) unlinkSync(path); // revoke between the GET and its reply
      reset = Date.now() + (count === 1 ? 4200 : 3600000);
      return Response.json({
        usage: { limit: 100, remaining: 82 - count, resetTime: reset },
        limits: [{ detail: { limit: 200, used: 180, resetTime: reset }, window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" } }],
        private: secret,
      });
    });
    try {
      writeFileSync(path, one, { mode: 0o600 });
      expect(await launch(opts, ["--personal"]).exited).toBe(0);
      const reader = await attach(opts, undefined, capabilities);
      const older = await attach(opts, undefined, ["desktop", "usageDashboard"]);
      const invalid = await attach(opts, undefined, capabilities);
      try {
        await expect(read(older)).rejects.toThrow("capability_required");
        await expect(invalid.rpc("usage.dashboard", { refresh: true, reset: true })).rejects.toThrow("disconnected");
        expect(calls).toHaveLength(0);
        const result = await read(reader);
        expect(result.quotaStatus).toBe("available");
        expect(result.details?.quota).toMatchObject({ provider: route.id, limits: [
          { unit: "unknown", used: 19, limit: 100, remaining: 81, resetAt: reset },
          { unit: "unknown", used: 180, limit: 200, remaining: 20, durationMs: 18_000_000, resetAt: reset },
        ] });
        for (const word of [secret, one, base.p.root]) expect(JSON.stringify(result)).not.toContain(word);
        const legacy = await older.rpc("usage.dashboard", { refresh: false });
        expect(legacy).not.toHaveProperty("details");
        expect(calls).toHaveLength(1);
        await Bun.sleep(Math.max(0, reset - Date.now() + 10));
        expect((await read(reader)).details?.quota?.limits[0]?.remaining).toBe(80);
        const [, refreshed] = await Promise.all([read(reader), read(reader, true)]);
        expect(refreshed.details?.quota?.limits[0]?.remaining).toBe(79);
        writeFileSync(path, two, { mode: 0o600 });
        expect((await read(reader)).details?.quota?.limits[0]?.remaining).toBe(78);
        const interrupted = await read(reader, true);
        expect(interrupted).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(interrupted.details?.quota).toBeUndefined();
        const revoked = await read(reader);
        expect(revoked).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(revoked.details?.quota).toBeUndefined();
        expect(calls).toEqual([one, one, one, two, two].map(key => Bun.hash("Bearer " + key).toString()));
        expect(await reader.rpc("service.info")).toMatchObject({ running: false, active: 0 });
      } finally { reader.close(); older.close(); invalid.close(); }
    } finally { close(); }
  }), 30000);

function policyAccounts(reserve: boolean) {
  const provider = authorization.providers[0]!.id;
  const low = { id: "low", provider }, high = { id: "high", provider };
  const policies = (priority: number) => "auth:\n  accountPolicies:\n" + [
    "    - {provider: " + provider + ", account: {accountId: high}, priority: " + priority + (reserve ? ", reservePct: 17" : "") + "}",
    "    - {provider: " + provider + ", account: {accountId: low}, priority: 1}",
    "    - {provider: " + provider + ", account: {email: private@example.invalid}, priority: 900}",
  ].join("\n") + "\n";
  return { provider, low, high, policies };
}

test("M5.5 match active project accounts against operator policy without inference", async () => {
  const { low, high, policies } = policyAccounts(true);
  await projectHost({ grant: { accounts: [low, high] }, config: "  usageReservePct: 11\n" + policies(12),
    files: { "workspace/.omp/config.yml": "retry:\n  usageAwareFallback: true\n  usageReservePct: 20\n" + policies(24) } }, async ({ options, grant, restart, posts, p }) => {
    const inspect = async () => {
      const peer = await attach(options, undefined, capabilities);
      try {
        const result = await read(peer);
        expect(result.quotaStatus).toBe("unsupported");
        expect(result.details?.quota).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain("private@example.invalid");
        return result.details?.policy;
      } finally { peer.close(); }
    };
    const policy = await inspect();
    const rows = await policyRows(options);
    expect(rows.get("retry.usageReservePct")).toMatchObject({
      visible: true, configured: 20, source: "project", access: "policy", effective: policy?.defaultReservePct,
    });
    expect(rows.get("auth.accountPolicies")).toMatchObject({ consumer: "policy", access: "dedicated" });
    expect(JSON.stringify([...rows.values()])).not.toContain("private@example.invalid");
    expect(policy).toEqual({ defaultReservePct: 11, accounts: [
      { ...low, priority: 1 }, { ...high, priority: 12, reservePct: 17 },
    ] });
    grant({ accounts: [low, { ...high, expiresAt: Date.now() - 1 }] });
    expect((await inspect())?.accounts).toEqual([{ ...low, priority: 1 }]);
    grant({ accounts: [high] });
    await restart();
    expect((await inspect())?.accounts).toEqual([{ ...high, priority: 12, reservePct: 17 }]);
    grant({ accounts: [] });
    expect((await inspect())?.accounts).toEqual([]);
    expect(posts).toHaveLength(0);
    expect(existsSync(p.internal)).toBe(false);
  });
}, 30000);

async function projectUsage(options: Options) {
  const observer = await attach(options, undefined, capabilities);
  try { return await read(observer); } finally { observer.close(); }
}

test("M5.5 keep reserved turn budgets separate from measured fallback activity", async () => {
  const [model, spare] = authorization.providers[0]!.models as [string, string];
  const allow = (limit: number) => ({ models: [model, spare], limits: { [model]: limit }, fallback: { [model]: [spare] } });
  await projectHost({ grant: allow(1), prepare: allowRecovery,
    answer: (post, i) => i ? modelReply(post.model, nonce()) : rateLimit() },
  async ({ peer, options, posts, restart, grant }) => {
    const inspect = () => projectUsage(options);
    const initial = await inspect();
    expect(initial.details?.budgets).toEqual([{ model, limit: 1, remaining: 1, unit: "turns", paused: false }]);
    const completed = await peer.wait((await peer.submit(nonce())).id);
    expect(completed).toMatchObject({ model, reason: "model_fallback" });
    expect(posts.map(post => post.model)).toEqual([model, spare]);
    const result = await inspect();
    expect(result.details?.budgets).toEqual([{ model, limit: 1, remaining: 0, unit: "turns", paused: true }]);
    expect(result.models.map(m => m.model).sort()).toEqual([model, spare].sort());
    expect(result.models.find(m => m.model === model)?.missing).toBe(1);
    expect(result.partial).toBe(true);
    expect(result.totalRequests).toBe(2);
    expect(result.days.reduce((n, point) => n + point.requests, 0)).toBe(2);
    expect(result.days.some(day => day.level > 0 && day.requests > 0)).toBe(true);
    const zone = result.details?.timeZone;
    expect(zone).toBeTruthy();
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(result.generatedAt);
    expect(result.days.at(-1)?.day).toBe(today);
    const reopened = await restart();
    expect((await inspect()).details?.budgets).toEqual(result.details?.budgets);
    await expect(reopened.submit(nonce())).rejects.toThrow("quota_exceeded");
    expect(posts).toHaveLength(2);
    grant(allow(2));
    await reopened.wait((await reopened.submit(nonce())).id);
    expect(posts.map(post => post.model)).toEqual([model, spare, model]);
    expect((await inspect()).details?.budgets?.[0]).toMatchObject({ remaining: 0, limit: 2 });
  });
}, 50000);

const accountAccess = [...projectCapabilities, "providers", "usageDashboard", "usageDetails"];
test("M5.5 route automatic and pinned turns using operator account priorities", async () => {
  const { provider, low, high, policies } = policyAccounts(false);
  const conversation = "a";
  await projectHost({ conversation: "", grant: { accounts: [low, high] }, config: policies(12),
    files: { "workspace/.omp/config.yml": policies(0) } }, async ({ options, restart, posts, p, grant }) => {
    const connect = () => attach(options, conversation, accountAccess);
    let peer = await connect();
    const deliver = async () => {
      await peer.wait((await peer.submit(nonce())).id);
      const snapshot = await peer.rpc<{ usage: { account: string } }>("sessions.snapshot", { conversation });
      const pin = readSessions(p)[0]!.rows.findLast(row => row.type === "credential_pin");
      expect(pin).toMatchObject({ provider, hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
      return { account: snapshot.usage.account, pin };
    };
    try {
      const first = await deliver();
      expect(first.account).toBe(high.id);
      await peer.rpc("providers.choose", { provider, conversation, account: low.id });
      const fixed = await deliver();
      expect(fixed.account).toBe(low.id);
      expect(fixed.pin).not.toEqual(first.pin);
      await peer.rpc("providers.choose", { provider, conversation });
      peer.close();
      await restart();
      peer = await connect();
      expect(await peer.rpc("providers.list", { conversation })).not.toHaveProperty("account");
      // Explicit unpin leaves the SDK's warm-cache affinity alone.
      const resumed = await deliver();
      expect(resumed).toEqual(fixed);
      const totals = (await read(peer)).details?.attribution;
      expect(totals?.find(row => row.account === low.id)?.requests).toBe(2);
      expect(totals?.find(row => row.account === high.id)?.requests).toBe(1);
      grant({ accounts: [high] });
      expect((await deliver()).account).toBe(high.id);
      expect(posts).toHaveLength(4);
    } finally { peer.close(); }
  });
}, 45000);

test("M5.5 refuse unmeasurable account reserves before admitting a turn", async () => {
  const { provider, low, high, policies } = policyAccounts(true);
  const conversation = "a";
  await projectHost({ conversation: "", grant: { accounts: [low, high] }, config: policies(12),
    answer: () => responseText(nonce()) }, async ({ options, posts, sources, grant }) => {
    const peer = await attach(options, conversation, accountAccess);
    try {
      const policy = (await read(peer)).details?.policy;
      expect(policy?.accounts.find(row => row.id === high.id)?.reservePct).toBe(17);
      await expect(peer.submit(nonce())).rejects.toThrow("not_configured");
      const rows = await peer.rpc<{ providers: { id: string; accounts: { state: string }[] }[] }>(
        "providers.list", { conversation });
      expect(rows.providers.find(p => p.id === provider)?.accounts.map(row => row.state))
        .toEqual(["unavailable", "unavailable"]);
      const other = authorization.providers.find(entry => entry.id !== provider)!;
      grant({ accounts: [low, high, { id: "other", provider: other.id }] });
      expect(await peer.rpc("providers.choose", { provider: other.id, model: other.models[0], conversation,
        account: "other" })).toMatchObject({ provider: other.id, account: "other" });
      expect(posts).toHaveLength(0);
      await peer.wait((await peer.submit(nonce())).id);
      expect(sources).toEqual([other.endpoint]);
      expect(posts[0]?.model).toBe(other.models[0]);
      expect((await read(peer)).details?.attribution).toMatchObject([
        { provider: other.id, model: other.models[0], account: "other", tokens: 320, requests: 1 },
      ]);
    } finally { peer.close(); }
  });
}, 30000);

test("M5.5 release queued reservations and retire attribution for a withdrawn model", async () => {
  const provider = authorization.providers.find(entry => entry.models.length >= 2)!;
  const [model, next] = provider.models as [string, string];
  const account = { id: "member", provider: provider.id };
  const rules = { accounts: [account], models: [model], limits: { [model]: 2 } };
  const release = Promise.withResolvers<void>();
  await projectHost({ grant: rules, answer: async post => {
    await release.promise;
    return modelReply(post.model, nonce());
  } }, async ({ options, peer, grant, posts }) => {
    const reader = await attach(options, undefined, capabilities);
    const budget = async () => (await read(reader)).details?.budgets;
    try {
      const active = await peer.submit(nonce());
      await until(() => posts.length === 1, 15000, "active reservation");
      expect(await budget()).toMatchObject([{ model, remaining: 1, paused: false }]);
      const text = nonce(), request = crypto.randomUUID();
      const queued = await peer.submit(text, "a", request);
      expect(queued.state).toBe("queued");
      expect(await peer.submit(text, "a", request)).toMatchObject({ id: queued.id, duplicate: true });
      expect(await budget()).toMatchObject([{ model, remaining: 0, paused: true }]);
      await expect(peer.submit(nonce())).rejects.toThrow("quota_exceeded");
      await peer.rpc("runs.cancel", { id: queued.id });
      await peer.wait(queued.id, "cancelled");
      expect(await budget()).toMatchObject([{ model, remaining: 1, paused: false }]);
      release.resolve();
      await peer.wait(active.id);
      const before = await read(reader);
      expect(before.details?.attribution).toMatchObject([{ account: account.id, model, requests: 1 }]);
      grant({ ...rules, models: [next] });
      const after = await read(reader);
      expect(after.details?.policy?.accounts).toEqual([account]);
      expect(after.totalRequests).toBe(1);
      expect(after.details?.budgets).toEqual([]);
      expect(after.details?.attribution).toEqual([]);
      grant(rules);
      expect(await budget()).toMatchObject([{ model, remaining: 1, paused: false }]);
      expect(posts).toHaveLength(1);
    } finally { release.resolve(); reader.close(); }
  });
}, 45000);

test("M5.5 reopen after exhausted and missing provider windows without restoring stale credit", () =>
  withPrivateProfile(async base => {
    let reset = 0;
    const { options, calls, close } = quotaHost(base, count => {
      if (count === 1) reset = Date.now() + 3000;
      if (count === 3) return new Response(null, { status: 503 });
      return Response.json({ usage: count === 1 ? { limit: 30, remaining: 0, resetTime: reset } :
        count === 2 ? { limit: 30 } : { limit: 40, remaining: 40, resetTime: reset + 3600000 } });
    });
    try {
      writeFileSync(personalKeyPath(base.p), nonce(), { mode: 0o600 });
      const open = async () => {
        expect(await launch(options, ["--personal"]).exited).toBe(0);
        return attach(options, undefined, capabilities);
      };
      const first = await open();
      try {
        expect(calls).toHaveLength(0);
        expect((await read(first)).details?.quota?.limits).toMatchObject([
          { status: "exhausted", used: 30, remaining: 0, unit: "unknown", resetAt: reset },
        ]);
        const missing = (await read(first, true)).details?.quota?.limits[0];
        expect(missing).toMatchObject({ status: "unknown", limit: 30, unit: "unknown" });
        expect(missing).not.toHaveProperty("remaining");
        expect(missing).not.toHaveProperty("used");
        const failed = await read(first, true);
        expect(failed).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(failed.details?.quota).toBeUndefined();
        expect(calls).toHaveLength(3);
      } finally { first.close(); }
      await stopPrivateService(options);
      await Bun.sleep(Math.max(0, reset + 10 - Date.now()));
      const reopened = await open();
      try {
        expect(calls).toHaveLength(3);
        const later = await read(reopened);
        expect(later.details?.quota?.limits).toMatchObject([
          { status: "ok", used: 0, remaining: 40, unit: "unknown", resetAt: reset + 3600000 },
        ]);
        expect((await read(reopened)).details?.quota).toEqual(later.details?.quota);
        expect(calls).toHaveLength(4);
      } finally { reopened.close(); }
    } finally { close(); }
  }), 45000);

async function sideTopic(options: Options, peer: Peer) {
  const id = "side-" + crypto.randomUUID();
  await peer.rpc("asides.save", { id, title: "独立核对", note: nonce(), conversation: "a", branch: false });
  const client = await connected(options, id);
  return { client, ask: async () => { await client.wait((await client.submit(nonce(), id)).id); } };
}

test("M5.5 count forked side tool requests once without rebilling their parent", async () => {
  const provider = authorization.providers[0]!, model = provider.models[0]!;
  const account = { provider: provider.id, id: "side-reader" }, sample = nonce();
  const calls = [command("read", { path: "one.txt" }), command("read", { path: "two.txt" })];
  await projectHost({ grant: { models: [model], accounts: [account] },
    files: { "workspace/one.txt": sample + "-one", "workspace/two.txt": sample + "-two" },
    answer: (post, i) => i === 1 || i === 2 ? callTools(calls[i - 1]!) : modelReply(post.model, nonce()),
  }, async ({ peer, options, p, posts, restart, grant }) => {
    await peer.wait((await peer.submit(nonce())).id);
    const parent = readSessions(p)[0]!;
    const topic = await sideTopic(options, peer);
    try { await topic.ask(); } finally { topic.client.close(); }
    expect(posts).toHaveLength(4);
    expect(text(lastResults(posts[2]!)[0]!)).toContain(sample + "-one");
    expect(text(lastResults(posts[3]!)[0]!)).toContain(sample + "-two");
    const fork = readSessions(p).find(item => item.id !== parent.id)!;
    expect(fork.rows.find(r => r.type === "session")).toMatchObject({
      parentSession: parent.id, inheritedThroughEntryId: parent.rows.at(-1)!.id,
    });
    const attempts = fork.rows.filter(row => row.type === "model_usage");
    expect(attempts.map(row => row.stopReason)).toEqual(["toolUse", "toolUse", "stop"]);
    const bill = (row: unknown) => (row as { usage: { cost: { total: number } } }).usage.cost.total;
    const parentCost = bill(parent.rows.find(row => row.message?.role === "assistant")!.message);
    const cost = attempts.reduce((sum, row) => sum + bill(row), parentCost);
    const verify = async (visible: boolean) => {
      const observer = await attach(options, undefined, capabilities);
      try {
        const report = await read(observer);
        expect(report.totalRequests).toBe(posts.length);
        expect(report.totalCost).toBeCloseTo(cost, 12);
        expect(report.days.reduce((sum, row) => sum + row.requests, 0)).toBe(4);
        expect(report.models).toMatchObject([{ model, requests: 4, input: 80, output: 36, total: 116, missing: 0 }]);
        expect(report.details?.advisors).toBeUndefined();
        if (visible) {
          expect(report.details?.attribution).toMatchObject([
            { account: account.id, model, requests: 2, input: 16, output: 20, tokens: 36 },
          ]);
          expect(report.details!.attribution![0]!.cost).toBeCloseTo(parentCost + bill(attempts.at(-1)), 12);
        } else { expect(report.details?.attribution).toEqual([]); }
      } finally { observer.close(); }
    };
    await verify(true);
    await restart();
    await verify(true);
    grant({ models: [model], accounts: [] });
    await verify(false);
    expect(posts).toHaveLength(4);
  });
}, 60000);

test("M5.5 separate independent side answers and preserve unknown provider usage", async () => {
  const provider = authorization.providers[0]!, model = provider.models[0]!, reply = nonce();
  const account = { provider: provider.id, id: "solo" };
  await projectHost({ grant: { models: [model], accounts: [account] }, answer: async (post, i) => {
    const response = modelReply(post.model, reply);
    if (i !== 2) return response;
    const bytes = (await response.text()).split("\n").map(line => {
      if (!line.startsWith("data: ")) return line;
      const data = JSON.parse(line.slice(6));
      delete data.usage;
      if (data.message) delete data.message.usage;
      return "data: " + JSON.stringify(data);
    });
    return new Response(bytes.join("\n"), { headers: response.headers });
  } }, async ({ peer, options, p, posts }) => {
    const topic = await sideTopic(options, peer);
    const observer = await attach(options, undefined, capabilities);
    try {
      await topic.ask();
      const side = readSessions(p)[0]!;
      expect(side.rows.find(row => row.type === "session")).not.toHaveProperty("parentSession");
      expect((await read(observer)).totalRequests).toBe(1);
      await peer.wait((await peer.submit(nonce())).id);
      expect((await read(observer)).models).toMatchObject([{ model, requests: 2, total: 36 }]);
      await topic.ask();
      expect(posts).toHaveLength(3);
      const report = await read(observer);
      expect(report.totalRequests).toBe(3);
      expect(report.partial).toBe(true);
      expect(report.models).toMatchObject([{ model, requests: 3, total: 36, missing: 1 }]);
      expect(report.details?.attribution).toEqual([
        { provider: account.provider, account: account.id, model, requests: 3 },
      ]);
      const summary = await observer.rpc("usage.dashboard", { refresh: false });
      expect(summary).toMatchObject({ totalRequests: 3, models: report.models, partial: true });
      expect(summary).not.toHaveProperty("details");
      expect(JSON.stringify(summary)).not.toContain(account.id);
    } finally { observer.close(); topic.client.close(); }
  });
}, 60000);

test("M5.5 exclude only confirmed preflight steering refusals from main turn budgets", async () => {
  const model = "gpt-5.4-mini", spare = "gpt-4", conversation = "a";
  const allow = (limit: number) => ({ models: [model, spare], limits: { [model]: limit }, fallback: { [model]: [spare] } });
  const fallback = Promise.withResolvers<void>(), interrupted = Promise.withResolvers<void>();
  await projectHost({ grant: allow(2), prepare: allowRecovery, config: "modelRoles:\n  default: openai/gpt-5.4-mini:high\n",
    answer: async (_, i) => {
      if (!i) return rateLimit();
      if (i === 1) { await fallback.promise; return responseText(nonce()); }
      await interrupted.promise;
      return errorReply("invalid_request_error", nonce(), 400);
    } }, async ({ peer, posts, options, restart, grant }) => {
    const budget = async (remaining: number) => expect((await projectUsage(options)).details?.budgets)
      .toMatchObject([{ model, remaining, paused: remaining === 0 }]);
    const refusal = { reason: "input_unavailable" };
    try {
      const owner = await peer.submit(nonce());
      await until(() => posts.length === 2, 15000, "text fallback");
      const part = upload(photo(32), conversation, nonce());
      await peer.rpc("attachments.put", part);
      await peer.rpc("queue.add", { conversation, request: part.request, mode: "steer", text: nonce(), images: [part.sha256] });
      const child = await peer.rpc<{ id: string }>("runs.lookup", { request: part.request });
      fallback.resolve();
      expect(await peer.wait(owner.id)).toMatchObject({ reason: "model_fallback" });
      expect(await peer.wait(child.id, "failed")).toMatchObject(refusal);
      expect(posts.map(post => post.model)).toEqual([model, spare]);
      await budget(1);
      await peer.rpc("runs.forget", { id: child.id });
      const resumed = await restart();
      await budget(1);

      const main = await resumed.submit("/skill:unavailable " + nonce());
      expect(await resumed.wait(main.id, "failed")).toMatchObject(refusal);
      await resumed.rpc("runs.forget", { id: main.id });
      await budget(0);
      await expect(resumed.submit(nonce())).rejects.toThrow("quota_exceeded");
      expect(posts).toHaveLength(2);

      grant(allow(4));
      const last = await resumed.submit(nonce()), request = nonce();
      await until(() => posts.length === 3, 15000, "last main turn");
      await resumed.rpc("queue.add", { conversation, request, mode: "steer", text: nonce() });
      const pending = await resumed.rpc<{ id: string }>("runs.lookup", { request });
      await resumed.event("run.changed", f => f.params?.id === pending.id && f.params?.reason === "steer_queued");
      interrupted.resolve();
      for (const id of [last.id, pending.id]) await resumed.wait(id, "uncertain");
      const cold = await restart();
      for (const id of [last.id, pending.id]) expect((await cold.get(id)).state).toBe("uncertain");
      await budget(0);
      expect(posts).toHaveLength(3);
    } finally { fallback.resolve(); interrupted.resolve(); }
  });
}, 60000);
