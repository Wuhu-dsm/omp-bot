import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Options } from "../profile.ts";
import { dashboard } from "../protocol.ts";
import { attach, launch, modelReply, preloadSdk, seedCredentials, stopPrivateService, withPrivateProfile } from "./host.ts";
import type { Peer } from "./fixture.ts";
import { projectHost } from "./project-host.ts";
import { readSessions } from "./session-pair.ts";
import { callTools, command, connected, lastResults, nonce, text } from "./tool-scenario.ts";

const capabilities = ["desktop", "usageDashboard", "usageDetails"];
const read = (peer: Peer, refresh = false) =>
  peer.rpc<ReturnType<typeof dashboard.parse>>("usage.dashboard", { refresh, details: true });

function quotaHost(base: Options & { port: number }, reply: (count: number) => Response) {
  const route = { id: "kimi-code", usage: "https://api.kimi.com/coding/v1/usages" };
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
      if (q.method !== "GET" || q.url !== ${JSON.stringify(route.usage)} ||
          q.body !== null || !q.headers.has("authorization")) throw Error("unexpected usage request");
      return send("${local.url}", { method:"POST", redirect:"error",
        body:Bun.hash(q.headers.get("authorization")).toString() });
    };
  `);
  return { route, calls, options: { ...base, sdkRoot, port: 0 }, close: () => local.stop(true) };
}

test("M5.5 report quota windows from the unified SDK account store", () =>
  withPrivateProfile(async base => {
    const keys = [nonce(), nonce()], secret = nonce();
    const reset = Date.now() + 3600000;
    const { route, calls, options, close } = quotaHost(base, count => Response.json({
      usage: { limit: 100, remaining: 82 - count, resetTime: reset },
      limits: [{ detail: { limit: 200, used: 180, resetTime: reset }, window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" } }],
      private: secret,
    }));
    try {
      await seedCredentials(options, keys.map(key => ({ provider: route.id, key })));
      writeFileSync(join(options.p.agent, "models.yml"), JSON.stringify({ providers: {
        [route.id]: { baseUrl: "https://inference-fixture.invalid/v1" },
      } }), { mode: 0o600 });
      expect(await launch(options).exited).toBe(0);
      const reader = await attach(options, undefined, capabilities);
      const older = await attach(options, undefined, ["desktop", "usageDashboard"]);
      try {
        await expect(read(older)).rejects.toThrow("capability_required");
        expect(calls).toHaveLength(0);
        const result = await read(reader, true);
        expect(result.quotaStatus).toBe("available");
        const quotas = result.details?.accountQuotas;
        expect(quotas).toHaveLength(2);
        expect(quotas?.map(row => row.report?.limits[0]?.remaining).sort()).toEqual([80, 81]);
        for (const row of quotas ?? []) expect(row).toMatchObject({ provider: route.id, report: { limits: [
          expect.objectContaining({ limit: 100, resetAt: reset }),
          expect.objectContaining({ limit: 200, remaining: 20, resetAt: reset }),
        ] } });
        expect(new Set(calls)).toEqual(new Set(keys.map(key => Bun.hash("Bearer " + key).toString())));
        for (const word of [secret, ...keys, base.p.root]) expect(JSON.stringify(result)).not.toContain(word);
        expect(await reader.rpc("service.info", {}, 11_000)).toMatchObject({ running: false, active: 0 });
      } finally { reader.close(); older.close(); }
    } finally { close(); }
  }), 30000);

test("M5.5 keep private provider labels out of the public quota report", () =>
  withPrivateProfile(async base => {
    const privateLabel = "fixture@example.invalid";
    const { route, options, calls, close } = quotaHost(base, () => Response.json({
      usage: { name: privateLabel, limit: 100, remaining: 10 },
    }));
    try {
      await seedCredentials(options, [{ provider: route.id, key: nonce() }]);
      expect(await launch(options).exited).toBe(0);
      const peer = await attach(options, undefined, capabilities);
      try {
        const report = await read(peer);
        expect(calls).toHaveLength(1);
        expect(JSON.stringify(report)).not.toContain(privateLabel);
        expect(report).toMatchObject({ quotaStatus: "unavailable", providers: [] });
      } finally { peer.close(); }
    } finally { close(); }
  }), 30000);

test("M5.5 reopen after exhausted and missing provider windows without restoring stale credit", () =>
  withPrivateProfile(async base => {
    let reset = 0;
    const { route, options, calls, close } = quotaHost(base, count => {
      if (count === 1) reset = Date.now() + 3000;
      if (count === 3) return new Response(null, { status: 503 });
      return Response.json({ usage: count === 1 ? { limit: 30, remaining: 0, resetTime: reset } :
        { limit: 30 } });
    });
    try {
      await seedCredentials(options, [{ provider: route.id, key: nonce() }]);
      const open = async () => {
        expect(await launch(options).exited).toBe(0);
        return attach(options, undefined, capabilities);
      };
      const first = await open();
      try {
        expect(calls).toHaveLength(0);
        expect((await read(first)).details?.accountQuotas?.[0]?.report?.limits).toMatchObject([
          { status: "exhausted", used: 30, remaining: 0, unit: "unknown", resetAt: reset },
        ]);
        const missing = (await read(first, true)).details?.accountQuotas?.[0]?.report?.limits[0];
        expect(missing).toMatchObject({ status: "unknown", limit: 30, unit: "unknown" });
        expect(missing).not.toHaveProperty("remaining");
        expect(missing).not.toHaveProperty("used");
        const failed = await read(first, true);
        expect(failed).toMatchObject({ quotaStatus: "unavailable", providers: [] });
        expect(failed.details?.accountQuotas?.[0]?.report).toBeUndefined();
        expect(calls).toHaveLength(3);
      } finally { first.close(); }
      await stopPrivateService(options);
      await Bun.sleep(Math.max(0, reset + 10 - Date.now()));
      const reopened = await open();
      try {
        expect(calls).toHaveLength(3);
        // SDK usage failures persist across processes independently of quota-window resets.
        for (const refresh of [false, true]) {
          const later = await read(reopened, refresh);
          expect(later).toMatchObject({ quotaStatus: "unavailable", providers: [] });
          expect(later.details?.accountQuotas?.[0]?.report).toBeUndefined();
        }
        expect(calls).toHaveLength(3);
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
  const model = "k3.2-flash";
  const sample = nonce();
  const calls = [command("read", { path: "one.txt" }), command("read", { path: "two.txt" })];
  await projectHost({
    files: { "workspace/one.txt": sample + "-one", "workspace/two.txt": sample + "-two" },
    answer: (post, i) => i === 1 || i === 2 ? callTools(calls[i - 1]!) : modelReply(post.model, nonce()),
  }, async ({ peer, options, p, posts, restart }) => {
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
    const verify = async () => {
      const observer = await attach(options, undefined, capabilities);
      try {
        const report = await read(observer);
        expect(report.totalRequests).toBe(posts.length);
        expect(report.totalCost).toBeCloseTo(cost, 12);
        expect(report.days.reduce((sum, row) => sum + row.requests, 0)).toBe(4);
        expect(report.models).toMatchObject([{ model, requests: 4, input: 80, output: 36, total: 116, missing: 0 }]);
        expect(report.details?.advisors).toBeUndefined();
        expect(report.details?.attribution ?? []).toEqual([]);
      } finally { observer.close(); }
    };
    await verify();
    await restart();
    await verify();
    expect(posts).toHaveLength(4);
  });
}, 60000);

test("M5.5 separate independent side answers and preserve unknown provider usage", async () => {
  const model = "k3.2-flash", reply = nonce();
  await projectHost({ answer: async (post, i) => {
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
      expect(report.details?.attribution ?? []).toEqual([]);
      const summary = await observer.rpc("usage.dashboard", { refresh: false });
      expect(summary).toMatchObject({ totalRequests: 3, models: report.models, partial: true });
      expect(summary).not.toHaveProperty("details");
    } finally { observer.close(); topic.client.close(); }
  });
}, 60000);
