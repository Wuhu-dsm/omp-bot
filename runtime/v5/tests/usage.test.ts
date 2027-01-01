import { test, expect } from "bun:test";
import { join } from "node:path";
import { api, dashboard } from "../protocol.ts";
import { childEnv } from "../profile.ts";
import { withPrivateProfile } from "./host.ts";

function inspect(mode: "unsupported" | "accounts" | "resets", ...providers: string[]) {
  return withPrivateProfile(async opts => {
    const proc = Bun.spawn([
      "/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound)",
      process.execPath, "--no-env-file", "--no-install", "--config=" + join(opts.sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../../omp-adapter/tests/usage.ts"), mode, ...providers,
    ], { env: childEnv(opts), cwd: opts.p.workspace, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
    const body = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    return JSON.parse(body);
  });
}

test("M5.5 keep unsupported probes credential free and unknown amounts distinct from zero", async () => {
  const provider = "usage-fixture";
  const { result, calls } = await inspect("unsupported", provider);
  expect(calls).toBe(0);
  expect(dashboard.parse(result)).toMatchObject({ quotaStatus: "unsupported", providers: [] });
  const limit = { label: "Credits", unit: "credits" };
  const quota = { provider, fetchedAt: 1, limits: [limit, { ...limit, remaining: 0 }] };
  const report = { provider, account: "1", report: quota };
  const parse = (extra: object = {}) => dashboard.safeParse({ ...result, quotaStatus: "available",
    details: { ...result.details, accountQuotas: [report], ...extra } });
  const rows = parse().data?.details?.accountQuotas?.[0]?.report?.limits;
  expect(rows?.[0]).not.toHaveProperty("remaining");
  expect(rows?.[1]?.remaining).toBe(0);
  for (const bad of [{ accountQuotas: [{ ...report, report: { ...quota, raw: {} } }] },
    { accountQuotas: [{ ...report, report: { ...quota, limits: [{ ...limit, unit: "invented" }] } }] },
    { accountQuotas: [{ ...report, account: "private@example.invalid" }] },
    { attribution: [{ provider, account: "private@example.invalid", model: "x", requests: 1 }] }])
    expect(parse(bad).success).toBe(false);
});

test("M5.5 attribute only confirmed answers to current authorized identities", async () => {
  const provider = "usage-fixture";
  const { before, after, ids, usage, edit, committed } = await inspect("accounts", provider);
  expect(usage).not.toHaveProperty("account");
  expect(edit).toEqual({ model: "meter" });
  expect(committed).toEqual({ model: "meter", account: String(ids.red) });
  expect(before.totalRequests).toBe(9);
  expect(before.models).toMatchObject([
    { model: "meter", requests: 8 }, { model: "interrupted", requests: 1, total: 5, missing: 0 },
  ]);
  const red = { provider, account: String(ids.red), model: "meter", requests: 2, tokens: 5, cost: 0.25,
    input: 3, output: 2, cacheRead: 0, cacheWrite: 0 };
  const blue = { provider, account: String(ids.blue), model: "meter", requests: 1, tokens: 10, cost: 0.125,
    input: 3, output: 1, cacheRead: 4, cacheWrite: 2 };
  const missing = { provider, account: String(ids.unreported), model: "meter", requests: 1 };
  expect(dashboard.parse(before).details?.attribution).toEqual([red, blue, missing]);
  expect(after.details.attribution).toEqual([blue]);
  expect(JSON.stringify(after)).not.toContain("private@example.invalid");
});

test("M5.5 keep reset credits read only without an approved redemption route", async () => {
  const providers = ["openai-codex", "anthropic", "usage-fixture"];
  const { rows, calls } = await inspect("resets", ...providers);
  expect(calls).toBe(0);
  expect(rows).toEqual([
    { provider: "openai-codex", count: 0, code: "no_account", ok: false },
    { provider: "anthropic", count: 0, code: "no_account", ok: false },
    { provider: "usage-fixture", count: 0, code: "unsupported_provider", ok: false },
  ]);
  for (const id of providers) {
    const envelope = { jsonrpc: "2.0", id: 1 };
    expect(api.safeParse({ ...envelope, method: "usage.reset", params: { provider: id, confirm: true } }).success)
      .toBe(false);
    for (const refresh of [true, false]) {
      expect(api.safeParse({ ...envelope, method: "usage.dashboard", params: { refresh, details: true, reset: true } })
        .success).toBe(false);
    }
  }
}, 30000);
