import { test, beforeAll, expect } from "bun:test";
import { api, success } from "../protocol.ts";
import { compileDesktop, desktop, desktopBinary, peer, type Query } from "./desktop.ts";

const mark = { icon: "provider:sandbox", text: "Sa" };
beforeAll(compileDesktop, 240000);

function signIn(root: string, mode: string) {
  return desktop(root, "sign-in", desktopBinary, mode);
}

test("M5.1 navigate provider methods and confirm only permitted account changes", async () => {
  const directory = (n: number) => {
    const names = ["alpha", "beta", "gamma"];
    return { revision: String(n).repeat(64), groups: [{ title: "研究组", label: "研究服务", methods: [
      { id: "device", mark, provider: "workspace", name: "合成设备", available: n !== 3, kind: "device-code",
        accounts: names.map((id, i) => ({ id, state: i === 2 ? "expired" :
          (n === 2 && i === 0 || n === 3 || n === 4 && i === 1) ? "signedIn" : "signedOut" })) },
      { id: "subscription", mark: { icon: "provider:sample-lab", text: "SL" }, provider: "other", name: "订阅", available: true, kind: "oauth-code", accounts: [] },
    ] }] };
  };
  const calls: Query[] = [];
  let next = 1, pending: Query | undefined;
  const result = await peer("normal", (q, send) => {
    calls.push(q);
    const reply = (query: Query, result: unknown) => send(success(query.method as "providers.login",
      { jsonrpc: "2.0", id: query.id, result }));
    switch (q.method) {
      case "providers.methods": return reply(q, directory(next++));
      case "providers.login":
        if (next === 5) { pending = q; return; }
        return reply(q, { account: q.params.account, state: "signedIn" });
      case "providers.logout": return reply(q, { account: q.params.account, state: "signedOut", remote: "notRequested" });
      case "providers.cancel":
        reply(q, { cancelled: true });
        return send({ jsonrpc: "2.0", id: pending!.id, error: { code: -32000, message: "not_configured" } });
    }
  }, signIn, ["providers"]);
  expect(result).toBe(true);
  expect(calls.map(q => q.method)).toEqual([
    "providers.methods", "providers.login", "providers.methods", "providers.login", "providers.methods",
    "providers.logout", "providers.methods", "providers.login", "providers.cancel",
  ]);
  for (const q of calls) expect<unknown>(api.parse(q)).toEqual(q);
  const params = (n: number, account: string) => ({
    revision: String(n).repeat(64), conversation: "A", method: "device", account, confirm: true,
  });
  expect<unknown>(calls[1]?.params).toEqual(params(1, "alpha"));
  expect<unknown>(calls[3]?.params).toEqual(params(2, "beta"));
  expect<unknown>(calls[5]?.params).toEqual({ ...params(3, "alpha"), scope: "local" });
  expect<unknown>(calls[7]?.params).toEqual(params(4, "alpha"));
  expect<unknown>(calls[8]?.params).toEqual({ conversation: "A", account: "alpha" });
  for (const extra of [null, { icon: "provider:../other" }, { icon: "https://invalid.invalid/" },
    { text: "long" }, { path: "/outside" }]) {
    const invalid = directory(1);
    const method = invalid.groups[0]!.methods[0]!;
    if (extra) method.mark = { ...mark, ...extra };
    else Object.assign(method.accounts[0]!, { credentialId: 27 });
    expect(() => success("providers.methods", { jsonrpc: "2.0", id: 5, result: invalid })).toThrow();
    expect(await peer("malformed", (q, send) => send({ jsonrpc: "2.0", id: q.id, result: invalid }),
      signIn, ["providers"])).toBe(true);
  }
  expect(await peer("disabled", (_, __, socket) => socket.destroy(), signIn))
    .toBe(true);
}, 60000);

async function readOnlyDirectory(mode: string, methods: object[]) {
  const calls: string[] = [];
  const result = await peer(mode, (q, send, socket) => {
    calls.push(q.method);
    if (q.method !== "providers.methods") return socket.destroy();
    send(success("providers.methods", { jsonrpc: "2.0", id: q.id, result: {
      revision: "f".repeat(64), groups: [{ title: "研究组", label: "研究服务", methods }],
    } }));
  }, signIn, ["providers"]);
  expect(calls).toEqual(["providers.methods"]);
  return result;
}

test("F15 keep cancelled onboarding and missing desktop capabilities local", async () => {
  const methods = [{ id: "device", mark, provider: "demo", name: "设备登录", kind: "device-code", available: true,
    accounts: [{ id: "alpha", state: "signedOut" }] }];
  expect(await readOnlyDirectory("cancel-onboarding", methods)).toBe(true);
});

test("M5.1 explain each restricted login without enabling an unapproved method", async () => {
  const method = (id: string, kind = "device-code", state?: string) => ({
    id, kind, mark, name: id, provider: "workspace", available: id !== "disabled",
    accounts: state ? [{ id: "alpha", state }] : [],
  });
  const methods = [method("device"), method("browser", "oauth-code"), method("key", "api-key"), method("other", "custom"),
    method("disabled", "device-code", "signedOut"), method("expired", "device-code", "expired"),
    method("active", "device-code", "signedIn"), method("additional", "device-code", "signedOut")];
  const result = await readOnlyDirectory("restrictions", methods);
  expect(result).toEqual({
    device: "当前未授权设备登录。", browser: "当前未授权浏览器登录。", key: "当前未开放密钥录入。",
    other: "当前未授权此供应商的专用登录流程。", disabled: "此登录方式当前不可用。",
    expired: "账号授权均已过期。", active: "已登录，当前没有可追加的账号。",
  });
});
