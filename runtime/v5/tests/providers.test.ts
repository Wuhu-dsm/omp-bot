import { beforeAll, expect, test } from "bun:test";
import { api, success } from "../protocol.ts";
import { compileDesktop, desktop, desktopBinary, peer, type Query } from "./desktop.ts";

beforeAll(compileDesktop, 240000);

const alias = { id: "team.2", state: "available" };
const expired = { id: "demo_1", state: "expired", expiresAt: 1700000000000 };
const kimi = { id: "kimi-code", method: "accounts", origin: "https://api.kimi.com", accounts: [alias, expired, { id: "reserve", state: "unavailable" }] };
const key = { id: "openai", method: "key", origin: "https://api.openai.com", accounts: [] };
const isolated = { id: "preview", method: "isolated", origin: "https://demo.invalid:8443", accounts: [] };
const providers = [kimi, key, isolated];
const automatic = { providers, provider: "kimi-code" };
const pinned = { ...automatic, account: alias.id };

function roundtrip(action: string, replies: object[], capabilities = ["providers", "models"]) {
  const calls: Query[] = [];
  const result = peer(action, (q, send, socket) => {
    calls.push(q);
    const reply = replies[calls.length - 1];
    if (!reply) { socket.destroy(); return; }
    const frame = { jsonrpc: "2.0", id: q.id, result: reply };
    if (action === "malformed") send(frame);
    else send(success(q.method as "providers.list" | "providers.choose", frame));
  }, (root, mode) => desktop(root, "providers", desktopBinary, mode, String(replies.length)), capabilities);
  return result.then(value => {
    for (const q of calls) expect<unknown>(api.parse(q)).toEqual(q);
    return { value, calls: calls.map(({ method, params }) => [method, params]) };
  });
}

test("M5.1 exchange strict provider frames with the Swift client", async () => {
  const primary = await roundtrip("directory", [{ providers }, { providers, provider: "openai" }, pinned, automatic]);
  expect(primary.calls).toEqual([
    ["providers.list", {}],
    ["providers.list", { conversation: "A" }],
    ["providers.choose", { conversation: "A", provider: "kimi-code", account: "team.2", model: "k3.1-pro" }],
    ["providers.choose", { conversation: "A", provider: "kimi-code" }],
  ]);
  expect(primary.value).toEqual({
    providers: [
      { id: "kimi-code", auth: "accounts", origin: "https://api.kimi.com", aliases: [
        { id: "team.2", state: "available", expiry: null },
        { id: "demo_1", state: "expired", expiry: 1700000000000 },
        { id: "reserve", state: "unavailable", expiry: null },
      ] },
      { id: "openai", auth: "key", origin: "https://api.openai.com", aliases: [] },
      { id: "preview", auth: "isolated", origin: "https://demo.invalid:8443", aliases: [] },
    ],
    none: true, prior: "openai", selected: "kimi-code", account: "team.2", auto: true,
  });
  expect(await roundtrip("inactive", [], [])).toEqual({ value: true, calls: [] });
  expect(await roundtrip("local", [])).toEqual({ value: true, calls: [] });
  expect(await roundtrip("providerOnly", [pinned], ["providers"])).toEqual({
    value: true, calls: [["providers.choose", { conversation: "A", provider: "kimi-code", account: "team.2" }]],
  });

  const envelope = { jsonrpc: "2.0", id: 2 };
  const request = { ...envelope, method: "providers.choose" };
  for (const params of [{ provider: "invalid/name" }, { account: "a".repeat(65) },
    { account: null }, { account: "" }, { token: "unpublished" }, { model: "" }, { model: "x".repeat(129) },
    { conversation: "" }, { origin: "https://demo.invalid" }]) {
    expect(api.safeParse({ ...request, params: { provider: "kimi-code", conversation: "A", ...params } }).success)
      .toBeFalse();
  }
  expect(api.safeParse({ ...request, params: { provider: "kimi-code" } }).success).toBeFalse();
  expect(api.safeParse({ ...request, method: "providers.list", params: { account: "user" } }).success).toBeFalse();

  const provider = (changes: object) => ({ providers: [{ ...kimi, ...changes }] });
  const account = (changes: object) => provider({ accounts: [{ ...alias, ...changes }] });
  const bad = [
    { ...pinned, accessToken: "private" }, { ...pinned, account: null }, { ...pinned, provider: "bad/name" },
    { providers: Array(33).fill(key) }, provider({ id: "A" }), provider({ method: "oauth" }),
    provider({ endpoint: "https://demo.invalid/v1" }), provider({ accounts: Array(33).fill(alias) }),
    ...["http://example.invalid", "https://example.invalid/", "https://user@example.invalid",
      "https://example.invalid?a=1", "https://example.invalid#private", "file:///tmp"].map(origin => provider({ origin })),
    account({ id: "a".repeat(65) }), account({ id: "α" }), account({ expiresAt: 0 }), account({ expiresAt: null }),
    account({ expiresAt: 1.5 }), account({ state: "paused" }), account({ credentialId: 1 }),
  ];
  for (const result of bad) {
    for (const method of ["providers.list", "providers.choose"] as const) {
      expect(() => success(method, { ...envelope, result })).toThrow();
    }
  }
  const refused = await roundtrip("malformed", bad);
  expect(refused.calls).toHaveLength(bad.length);
  expect(refused.value).toBe(bad.length);
}, 45000);

test("M5.1 distinguish SDK sign out failures from local credential removal", async () => {
  const { withPrivateProfile } = await import("./host.ts");
  const { probe } = await import("./sign-in.ts");
  expect(await withPrivateProfile(options => probe(options, "actions"))).toEqual({
    key: "api_key", stored: 1, prompted: 1,
    outcomes: [
      { removed: true, failed: false, calls: 0, count: 2 },
      { removed: true, failed: true, calls: 1, count: 1 },
      { removed: true, failed: false, calls: 2, count: 0 },
    ],
  });
}, 30000);
