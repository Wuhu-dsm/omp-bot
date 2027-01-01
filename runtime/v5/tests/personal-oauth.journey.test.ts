import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import authorization from "../authorizations.json";
import type { Options } from "../profile.ts";
import type { Center } from "../model-center.ts";
import type { authorizing, deviceStatus, loginGroups, providerList } from "../public-values.ts";
import { until, type Peer } from "./fixture.ts";
import { attach, instance, launch, redirectSdk, seedCredentials, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { Loopback } from "./loopback.ts";
import { responseText } from "./project-reply.ts";

const method = authorization.personal.oauth.method;
const codex = "openai-codex";
const codexAuthorize = "https://auth.openai.com/oauth/authorize";
const codexTokenUrl = "https://auth.openai.com/oauth/token";
const codexResponses = "https://chatgpt.com/backend-api/codex/responses";
const codexUsage = "https://chatgpt.com/backend-api/wham/usage";
const codexAccessCheck = "https://chatgpt.com/backend-api/accounts/verified_access";
const capabilities = ["desktop", "providers", "deviceAuthorization", "models"];
const personal: string[] = [];
const browse = ["--browse"];
const device = "https://auth.kimi.com/api/oauth/device_authorization";
const exchange = "https://auth.kimi.com/api/oauth/token";
const inference = authorization.providers.find(provider => provider.id === method)!.endpoint;
const verification = "https://www.kimi.com/verify?user_code=synthetic-user";
const deviceCode = "discardable-device-fixture";
const claim = Buffer.from(JSON.stringify({ sub: "synthetic-sdk-identity" })).toString("base64url");
const expiredToken = "synthetic." + claim + ".original";
const accessToken = "synthetic." + claim + ".refreshed";
const refreshToken = "discardable-refresh-fixture";
const answer = "合成 OAuth 回复";

function supplier(base: Options & { port: number },
  additional?: (source: string | null, body: string, bearer: string | null) => Response | undefined,
  reads: readonly string[] = []) {
  let state: "pending" | "allow" | "deny" | "expired" | "unsafe" = "pending";
  const auth: { url: string | null; body: string; bearer: string | null }[] = [];
  const messages: { model: string; bearer: string | null }[] = [];
  const worker = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const source = request.headers.get("source"), bearer = request.headers.get("auth");
    const body = request.headers.get("content-encoding") === "zstd"
      ? new TextDecoder().decode(Bun.zstdDecompressSync(new Uint8Array(await request.arrayBuffer())))
      : await request.text();
    const other = additional?.(source, body, bearer);
    if (other) return other;
    if (source === inference) {
      messages.push({ model: JSON.parse(body).model, bearer });
      return streamReply(answer);
    }
    auth.push({ url: source, body, bearer });
    if (source === device) return Response.json({
      user_code: "synthetic-user", device_code: deviceCode, expires_in: 35, interval: 1,
      verification_uri: state === "unsafe" ? "https://invalid.invalid/verify" : verification,
    });
    if (source !== exchange) return new Response(null, { status: 400 });
    if (new URLSearchParams(body).get("grant_type") === "refresh_token") {
      return Response.json({ access_token: accessToken, refresh_token: refreshToken, expires_in: 3600 });
    }
    if (state === "allow")
      return Response.json({ access_token: expiredToken, refresh_token: refreshToken, expires_in: 1 });
    return Response.json({ error: state === "deny" ? "access_denied" : state === "expired" ? "expired_token" :
      "authorization_pending" }, { status: 400 });
  } });
  return {
    options: { ...base, port: 0, sdkRoot: redirectSdk(base, worker.url, false, reads) }, auth, messages,
    set(next: typeof state) { state = next; },
    close() { worker.stop(true); },
  };
}

type Directory = { revision: string; groups: ReturnType<typeof loginGroups.parse> };
type Progress = ReturnType<typeof deviceStatus.parse>;
async function methods(peer: Peer, id = method) {
  const { revision, groups } = await peer.rpc<Directory>("providers.methods");
  return { revision, entry: groups.flatMap(group => group.methods).find(candidate => candidate.id === id)! };
}

function authorize(revision: string, id = method) {
  return { conversation: "a", account: "local", method: id, revision, confirm: true };
}

async function start(options: Options, selection = personal) {
  const child = launch(options, selection);
  expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
  return JSON.parse(await new Response(child.stdout).text()) as { epoch: number };
}

async function begin(peer: Peer, id = method) {
  const { revision } = await methods(peer, id);
  const request = await peer.rpc<ReturnType<typeof authorizing.parse>>("providers.login", authorize(revision, id));
  expect(request).toMatchObject({ account: "local", state: "authorizing" });
  return request.attempt;
}

function progress(peer: Peer, attempt: string, complete: (state: Progress["state"]) => boolean) {
  return until(async () => {
    const result = await peer.rpc<Progress>("providers.deviceStatus", { attempt });
    return complete(result.state) ? result : undefined;
  }, 9500, "device authorization status");
}

async function confirmed(peer: Peer, attempt: string) {
  const result = await progress(peer, attempt, state => state !== "waiting" && state !== "browser");
  expect(result).toMatchObject({ state: "signedIn", account: expect.stringMatching(/^[1-9][0-9]*$/u) });
  if (!result || result.state !== "signedIn") throw Error("missing stored identity");
  return result.account;
}

async function codexCallback(peer: Peer, code: string) {
  const attempt = await begin(peer, codex);
  const challenge = await progress(peer, attempt, state => state !== "waiting");
  if (!challenge || challenge.state !== "browser") throw Error("missing browser challenge");
  const authorizeUrl = new URL(challenge.url);
  expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(codexAuthorize);
  const callback = new URL(authorizeUrl.searchParams.get("redirect_uri")!);
  expect(callback.origin).toMatch(/^http:\/\/localhost:(1455|1457)$/u);
  expect(callback.pathname).toBe("/auth/callback");
  const state = authorizeUrl.searchParams.get("state");
  expect(state).toBeTruthy();
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", state!);
  return { attempt, callback };
}

function codexAccess(id: string) {
  const claims = Buffer.from(JSON.stringify({
    "https://api.openai.com/auth": { chatgpt_account_id: id, chatgpt_plan_type: "plus" },
    "https://api.openai.com/profile": { email: id + "@example.invalid" },
  })).toString("base64url");
  return "synthetic." + claims + ".discardable";
}

type Catalog = { model: string; items: { id: string; provider: string }[] };
type ProviderList = ReturnType<typeof providerList.parse>;
const listModels = (peer: Peer) => peer.rpc<Catalog>("models.list", { conversation: "a" });
const hashedBearer = (token: string) => Bun.hash("Bearer " + token).toString();

test("M5.1 send and restart with a locally stored OAuth identity", () => withPrivateProfile(async base => {
  const usageEndpoint = authorization.providers.find(row => row.id === method)?.usage;
  if (!usageEndpoint) throw Error("missing Kimi quota fixture");
  const usage: (string | null)[] = [];
  const provider = supplier(base, (source, _, bearer) => {
    if (source !== usageEndpoint) return;
    usage.push(bearer);
    return Response.json({});
  }, [usageEndpoint]);
  const { options, auth, messages } = provider;
  let peer: Peer | undefined;
  try {
    writeFileSync(join(options.p.root, authorization.personal.credential), "unused-legacy-secret", { mode: 0o600 });
    await start(options);
    peer = await attach(options, "a", capabilities);
    const initial = await methods(peer);
    expect(initial.entry).toMatchObject({ browser: true, provider: method, accounts: [{ id: "local", state: "signedOut" }] });
    await expect(peer.submit("未配置时禁止投递")).rejects.toThrow("not_configured");
    expect(auth).toEqual([]);
    expect(usage).toEqual([]);
    expect(messages).toEqual([]);

    const attempt = await begin(peer);
    expect(await progress(peer, attempt, state => state !== "waiting")).toMatchObject({ state: "browser", url: verification });
    expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
    await peer.rpc("approvals.focus", { conversation: null });
    provider.set("allow");
    const id = await confirmed(peer, attempt);
    await peer.rpc("approvals.focus", { conversation: "a" });
    expect((await methods(peer)).entry.accounts).toContainEqual({ id, state: "signedIn" });
    const menu = await listModels(peer);
    expect(menu.items).toContainEqual(expect.objectContaining({ id: menu.model, provider: method }));
    const model = "kimi-code/k3.2-flash";
    expect(await peer.rpc("models.choose", { conversation: "a", model })).toMatchObject({ model });
    const first = await peer.submit("OAuth 第一轮合成消息");
    await peer.wait(first.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(auth.map(row => row.url)).toContain(device);
    expect(auth.filter(row => new URLSearchParams(row.body).get("grant_type") === "refresh_token")
      .map(row => [row.url, new URLSearchParams(row.body).get("refresh_token")])).toEqual([[exchange, refreshToken]]);
    expect(messages).toEqual([{ model: "k3.2-flash", bearer: Bun.hash("Bearer " + accessToken).toString() }]);

    peer.close();
    await stopPrivateService(options);
    await start(options);
    peer = await attach(options, "a", capabilities);
    const reopened = await methods(peer);
    expect(reopened.entry.accounts).toContainEqual({ id, state: "signedIn" });
    expect(await peer.rpc("service.info")).toMatchObject({ configured: true });
    const second = await peer.submit("OAuth 冷重启合成消息");
    await peer.wait(second.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual(messages[0]!);

    const logout = { ...authorize(reopened.revision), account: id };
    await expect(peer.rpc("providers.logout", { ...logout, scope: "remote" })).rejects.toThrow("forbidden");
    expect(await peer.rpc("providers.logout", { ...logout, scope: "local" }))
      .toEqual({ account: id, state: "signedOut", remote: "notRequested" });
    expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
    await expect(peer.submit("本地退出后禁止投递")).rejects.toThrow("not_configured");
    expect(await peer.rpc("models.list")).toEqual({ items: [], model: "" });
    const history = await peer.page();
    expect(JSON.stringify(history)).not.toContain(accessToken);
    expect(history.items.at(-1)?.text).toBe(answer);
    expect(messages).toHaveLength(2);
    // The SDK may resolve its Codex model cache version while building the registry.
    // This public metadata request must stay separate from the credential exchange.
    const versionProbe = "GET https://registry.npmjs.org/@openai/codex/latest [follow]";
    const credentials = auth.filter(row => row.url !== versionProbe);
    expect(new Set(credentials.map(row => row.url))).toEqual(new Set([device, exchange]));
    for (const probe of auth.filter(row => row.url === versionProbe))
      expect(probe).toMatchObject({ body: "", bearer: Bun.hash("").toString() });
    expect(usage.every(bearer => bearer === hashedBearer(accessToken))).toBe(true);
  } finally { peer?.close(); provider.close(); }
}), 60000);

test("M5.1 confine browser authorization to its initiating window", async () => {
  await withPrivateProfile(async base => {
    const options = { ...base, port: 0 };
    await start(options, browse);
    const peer = await attach(options, "a", capabilities);
    try {
      const standard = await methods(peer);
      expect(standard.entry.browser).toBeUndefined();
      await expect(peer.rpc("providers.login", authorize(standard.revision))).rejects.toThrow("forbidden");
      expect(await launch(options, personal).exited).not.toBe(0);
    } finally { peer.close(); }
  });
  await withPrivateProfile(async base => {
    const provider = supplier(base), { options, auth, messages } = provider;
    let peer: Peer | undefined, other: Peer | undefined;
    try {
      await start(options);
      peer = await attach(options, "a", capabilities);
      other = await attach(options, undefined, capabilities);
      const legacy = await attach(options, undefined, ["desktop", "providers"]);
      try {
        expect((await methods(legacy)).entry.browser).toBeUndefined();
        await expect(legacy.rpc("providers.deviceStatus", { attempt: crypto.randomUUID() })).rejects.toThrow("capability_required");
      } finally { legacy.close(); }
      const choice = authorize((await methods(peer)).revision);
      await expect(peer.rpc("providers.login", { ...choice, method: "absent-provider" })).rejects.toThrow("forbidden");
      await expect(other.rpc("providers.login", choice)).rejects.toThrow("read_only");
      expect(auth).toHaveLength(0);

      const attempt = await begin(peer);
      expect(await progress(peer, attempt, state => state !== "waiting")).toMatchObject({ state: "browser" });
      await expect(other.rpc("providers.deviceStatus", { attempt })).rejects.toThrow("forbidden");
      expect(await other.rpc("providers.cancel", { conversation: "a", account: "local", attempt })).toEqual({ cancelled: false });
      expect(await peer.rpc("providers.cancel", { conversation: "a", account: "local", attempt })).toEqual({ cancelled: true });
      expect(await progress(peer, attempt, state => state !== "waiting")).toEqual({ state: "cancelled" });
      await expect(peer.rpc("providers.deviceStatus", { attempt })).rejects.toThrow("forbidden");

      for (const failure of ["deny", "expired", "unsafe"] as const) {
        provider.set(failure);
        const rejected = await begin(peer);
        expect(await progress(peer, rejected, state => state !== "waiting" && state !== "browser")).toEqual({ state: "failed" });
        expect(await listModels(peer)).toEqual({ items: [], model: "" });
        expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
      }
      expect(messages).toEqual([]);
      expect(JSON.stringify(other.frames)).not.toContain(verification);
      expect(JSON.stringify(other.frames)).not.toContain(deviceCode);
    } finally { peer?.close(); other?.close(); provider.close(); }
  });
}, 60000);

test("M5.1 connect a second SDK provider in an unpinned personal profile", () => withPrivateProfile(async base => {
  const codexToken = codexAccess("fixture-account");
  const exchanges: string[] = [];
  const codexMessages: { model: string; bearer: string | null }[] = [];
  const firstDispatch = Promise.withResolvers<void>();
  const allowReply = Promise.withResolvers<void>();
  const provider = supplier(base, (source, body, bearer) => {
    if (source === codexTokenUrl) {
      exchanges.push(body);
      return Response.json({ access_token: codexToken, refresh_token: "discardable-codex-refresh", expires_in: 3600 });
    }
    if (source === codexResponses) {
      codexMessages.push({ model: JSON.parse(body).model, bearer });
      const response = responseText(answer);
      if (codexMessages.length !== 1) return response;
      const held = new ReadableStream<Uint8Array>({
        async start(stream) {
          firstDispatch.resolve();
          await allowReply.promise;
          stream.enqueue(new Uint8Array(await response.arrayBuffer()));
          stream.close();
        },
      });
      return new Response(held, { headers: response.headers });
    }
  });
  const { options } = provider;
  const browsing = [...capabilities, "modelCenter"];
  let peer: Peer | undefined;
  try {
    const old = await start(options, browse);
    const pid = instance(options).pid;
    const browser = await attach(options, undefined, capabilities);
    try {
      expect((await methods(browser, codex)).entry.browser).toBeUndefined();
      const opened = await Promise.all([start(options, personal), start(options, personal)]);
      expect(opened.map(entry => entry.epoch)).toEqual([old.epoch + 1, old.epoch + 1]);
      expect(instance(options).pid).not.toBe(pid);
    } finally { browser.close(); }
    peer = await attach(options, "a", browsing);
    expect((await methods(peer, codex)).entry).toMatchObject({
      kind: "oauth-code", browser: true, available: true, accounts: [{ id: "local", state: "signedOut" }],
    });
    expect((await methods(peer, "kimi-code-global")).entry).toMatchObject({
      kind: "device-code", browser: true, available: true,
    });
    expect(await listModels(peer)).toEqual({ items: [], model: "" });
    await expect(peer.rpc("models.choose", { conversation: "a", model: "kimi-code/k3.2-flash" })).rejects.toThrow("not_configured");

    const kimiAttempt = await begin(peer);
    expect(await progress(peer, kimiAttempt, state => state !== "waiting")).toMatchObject({ state: "browser" });
    provider.set("allow");
    const kimiAccount = await confirmed(peer, kimiAttempt);
    const kimiModel = (await listModels(peer)).items.find(row => row.provider === method)?.id;
    if (!kimiModel) throw Error("missing Kimi model");
    await peer.rpc("models.choose", { conversation: "a", model: kimiModel });
    const another = (await methods(peer, codex)).entry;
    expect(another).toMatchObject({ kind: "oauth-code", browser: true, available: true });
    expect(another.accounts).toContainEqual({ id: "local", state: "signedOut" });

    const { attempt, callback } = await codexCallback(peer, "synthetic-authorization");
    expect(exchanges).toEqual([]);
    const wrong = new URL(callback);
    wrong.searchParams.set("state", "incorrect-fixture-state");
    expect((await fetch(wrong, { redirect: "error" })).ok).toBe(false);
    expect(exchanges).toEqual([]);
    expect((await fetch(callback, { redirect: "error" })).ok).toBe(true);
    const codexAccount = await confirmed(peer, attempt);
    expect(exchanges.map(body => new URLSearchParams(body).get("code"))).toEqual(["synthetic-authorization"]);
    expect((await methods(peer)).entry.accounts).toContainEqual({ id: kimiAccount, state: "signedIn" });
    expect((await methods(peer, codex)).entry.accounts).toContainEqual({ id: codexAccount, state: "signedIn" });

    const catalog = await listModels(peer);
    expect(catalog.model).toBe(kimiModel);
    const selected = catalog.items.find(row => row.provider === codex)?.id;
    if (!selected) throw Error("missing Codex model");
    expect(selected).toMatch(/^openai-codex\/.+/u);
    expect(new Set(catalog.items.map(row => row.provider))).toEqual(new Set([method, codex]));
    const center = await peer.rpc<Center>("models.browse", { conversation: "a", kind: "chat", selector: selected });
    expect(center).toMatchObject({ match: { model: selected } });
    expect(center.items.map(row => row.id).sort()).toEqual(catalog.items.map(row => row.id).sort());
    expect(await peer.rpc("models.configure", { conversation: "a", revision: center.revision, scope: "session",
      confirm: true, change: { action: "assign", role: "default", model: selected } })).toMatchObject({ applied: true });
    expect(await peer.rpc("providers.choose", {
      conversation: "a", provider: codex, account: codexAccount, model: selected,
    })).toMatchObject({ account: codexAccount });
    const first = await peer.submit("固定第二个供应商的账号");
    await firstDispatch.promise;
    expect(await peer.get(first.id)).toMatchObject({ state: "running" });
    expect(codexMessages).toEqual([{ model: selected.slice(codex.length + 1), bearer: hashedBearer(codexToken) }]);
    expect(provider.messages).toEqual([]);

    const previousPid = instance(options).pid;
    const ownerFile = join(options.p.bot, "server.instance");
    const legacy = JSON.parse(readFileSync(ownerFile, "utf8")) as { revision?: number };
    expect(legacy.revision).toBeGreaterThan(2);
    legacy.revision = 2;
    const stagedOwner = join(options.p.temp, "legacy-owner-" + crypto.randomUUID());
    writeFileSync(stagedOwner, JSON.stringify(legacy), { mode: 0o600, flag: "wx" });
    renameSync(stagedOwner, ownerFile);
    const [left, right] = await Promise.all([
      start(options, personal), start(options, personal),
      until(() => existsSync(join(options.p.bot, "stopping")), 5000, "old service starts draining")
        .finally(() => allowReply.resolve()),
    ]);
    expect([left.epoch, right.epoch]).toEqual([old.epoch + 2, old.epoch + 2]);
    expect(instance(options).pid).not.toBe(previousPid);
    expect(JSON.parse(readFileSync(ownerFile, "utf8")).revision).toBeGreaterThan(2);
    peer.close();
    peer = await attach(options, "a", browsing);
    expect(await peer.rpc("runs.get", { id: first.id })).toMatchObject({ model: selected, state: "completed" });
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    const reopened = await methods(peer, codex);
    expect(reopened.entry.accounts).toContainEqual({ id: codexAccount, state: "signedIn" });
    expect((await methods(peer)).entry.accounts).toContainEqual({ id: kimiAccount, state: "signedIn" });
    const second = await peer.submit("重启后使用同一个供应商");
    await peer.wait(second.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(codexMessages).toEqual([codexMessages[0]!, codexMessages[0]!]);
    expect(await peer.rpc("providers.logout", { ...authorize(reopened.revision, codex), account: codexAccount, scope: "local" }))
      .toEqual({ account: codexAccount, state: "signedOut", remote: "notRequested" });

    expect((await methods(peer, codex)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
    expect((await methods(peer)).entry.accounts).toContainEqual({ id: kimiAccount, state: "signedIn" });
    const previous = await listModels(peer);
    expect(previous).toMatchObject({ model: "", source: "session" });
    expect(await peer.rpc("runs.get", { id: second.id })).toMatchObject({ model: selected });
    expect(previous.items.length).toBeGreaterThan(0);
    expect(previous.items.every(row => row.provider === method)).toBe(true);
    await expect(peer.submit("旧会话不能自动换供应商")).rejects.toThrow("not_configured");
    expect(codexMessages).toHaveLength(2);
    expect(provider.messages).toHaveLength(0);
    await peer.rpc("models.choose", { conversation: "a", model: kimiModel });
    expect((await peer.rpc<ProviderList>("providers.list", { conversation: "a" })).account).toBeUndefined();
    const third = await peer.submit("明确选模型后使用 Kimi");
    await peer.wait(third.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(provider.messages).toEqual([{ model: kimiModel.slice(method.length + 1), bearer: hashedBearer(accessToken) }]);
  } finally { allowReply.resolve(); peer?.close(); provider.close(); }
}, { desktop: true }), 75000);

test("M5.1 append and remove individual Codex browser accounts", () => withPrivateProfile(async base => {
  const tokens = new Map([["alpha", codexAccess("alpha")], ["beta", codexAccess("beta")]]);
  writeFileSync(join(base.p.agent, "config.yml"), JSON.stringify({ auth: { accountPolicies: [
    { provider: codex, account: { accountId: "alpha" }, priority: 1 },
    { provider: codex, account: { accountId: "beta" }, priority: 12 },
  ] } }), { mode: 0o600 });
  const alphaBearer = hashedBearer(tokens.get("alpha")!);
  const betaBearer = hashedBearer(tokens.get("beta")!);
  const quotaReads: string[] = [];
  const received: string[] = [];
  const provider = supplier(base, (source, body, bearer) => {
    if (source === codexTokenUrl) {
      const code = new URLSearchParams(body).get("code")!;
      const access = tokens.get(code);
      if (access) return Response.json({ access_token: access, refresh_token: "discardable-" + code, expires_in: 3600 });
    }
    if (source === codexUsage && (bearer === alphaBearer || bearer === betaBearer)) {
      quotaReads.push(bearer);
      return Response.json({
        plan_type: "plus",
        rate_limit: {
          allowed: true, limit_reached: false,
          primary_window: { used_percent: bearer === alphaBearer ? 25 : 50, limit_window_seconds: 18_000, reset_after_seconds: 7_200 },
        },
      });
    }
    if (source === codexAccessCheck) return Response.json({ programs: [] });
    if (source === codexResponses && bearer) {
      received.push(bearer);
      return responseText(answer);
    }
  }, [codexUsage, codexAccessCheck]);
  const { options } = provider;
  let peer: Peer | undefined;
  try {
    await start(options, personal);
    const client = peer = await attach(options, "a", [...capabilities, "usageDashboard", "usageDetails"]);
    const login = async (code: string) => {
      const { attempt, callback } = await codexCallback(client, code);
      expect((await fetch(callback, { redirect: "error" })).ok).toBe(true);
      return confirmed(client, attempt);
    };
    const first = await login("alpha");
    expect((await methods(client, codex)).entry.accounts).toContainEqual({ id: "local", state: "signedOut" });
    const second = await login("beta");
    expect(second).not.toBe(first);
    expect(await login("beta")).toBe(second);
    const { providers } = await client.rpc<ProviderList>("providers.list", { conversation: "a" });
    const entry = providers.find(row => row.id === codex);
    expect(entry?.method).toBe("accounts");
    expect(entry?.accounts.map(row => row.id).sort()).toEqual([first, second].sort());

    const beforeQuota = quotaReads.length;
    const usage = await client.rpc("usage.dashboard", { refresh: true, details: true });
    const quota = (account: string, usedFraction: number) => ({ provider: codex, account,
      report: { provider: codex, limits: [{ usedFraction, durationMs: 18_000_000 }] } });
    expect(usage).toMatchObject({ quotaStatus: "available",
      details: { accountQuotas: [quota(first, 0.25), quota(second, 0.5)] } });
    expect(new Set(quotaReads.slice(beforeQuota))).toEqual(new Set([alphaBearer, betaBearer]));
    expect(JSON.stringify(usage)).not.toContain("@example.invalid");

    const model = (await listModels(client)).items.find(row => row.provider === codex)?.id;
    if (!model) throw Error("missing Codex model");
    const selection = { conversation: "a", provider: codex, model };
    const choose = (account?: string) => client.rpc<ProviderList>("providers.choose", { ...selection, account });
    const deliver = async (text: string) => {
      const before = received.length;
      await client.wait((await client.submit(text)).id);
      expect((await client.page()).items.at(-1)?.text).toBe(answer);
      expect(received).toHaveLength(before + 1);
      return received[before]!;
    };
    expect((await choose()).account).toBeUndefined();
    expect(await deliver("自动使用 SDK 高优先级账号")).toBe(betaBearer);
    expect(await choose(first)).toMatchObject({ account: first });
    expect(await deliver("固定第一账号覆盖自动排序")).toBe(alphaBearer);
    expect(await choose(second)).toMatchObject({ account: second });
    expect(await deliver("固定第二个账号")).toBe(betaBearer);
    const directory = await methods(client, codex);
    expect(await client.rpc("providers.logout", { ...authorize(directory.revision, codex), account: second, scope: "local" }))
      .toEqual({ account: second, state: "signedOut", remote: "notRequested" });
    expect((await methods(client, codex)).entry.accounts).toContainEqual({ id: first, state: "signedIn" });
    expect((await methods(client, codex)).entry.accounts.some(row => row.id === second)).toBe(false);
    const remaining = await client.rpc("usage.dashboard", { refresh: true, details: true });
    expect(remaining).toMatchObject({ quotaStatus: "available", details: { accountQuotas: [quota(first, 0.25)] } });
    const before = received.length;
    await expect(client.submit("固定账号已退出时不得代发")).rejects.toThrow("not_configured");
    expect(received).toHaveLength(before);
    expect((await choose()).account).toBeUndefined();
    expect(await deliver("恢复自动后只使用剩余账号")).toBe(alphaBearer);

    peer.close();
    await stopPrivateService(options);
    await start(options);
    peer = await attach(options, "a", [...capabilities, "usageDashboard", "usageDetails"]);
    expect(await peer.rpc("usage.dashboard", { refresh: true, details: true }))
      .toMatchObject({ quotaStatus: "available", details: { accountQuotas: [quota(first, 0.25)] } });
  } finally { peer?.close(); provider.close(); }
}), 75000);

test("M5.1 keep an existing execution profile separate from desktop login", () => withPrivateProfile(async base => {
  const model = new Loopback();
  const loopback = { ...base, port: model.port }, desktop = { ...base, port: 0 };
  let peer: Peer | undefined;
  try {
    model.configure(base.p.agent, base.p.workspace);
    const local = await start(loopback, ["--loopback"]);
    peer = await attach(loopback, "a", capabilities);
    const sent = await peer.submit("V5_BROWSEUPGRADE");
    await peer.wait(sent.id);
    expect(model.posts).toHaveLength(1);
    expect(await launch(desktop, personal).exited).not.toBe(0);
    expect((await start(loopback, ["--loopback"])).epoch).toBe(local.epoch);
    peer.close();
    await stopPrivateService(loopback);

    expect(await launch(desktop, personal).exited).not.toBe(0);
    expect((await start(loopback, ["--loopback"])).epoch).toBe(local.epoch + 1);
    peer = await attach(loopback, "a", capabilities);
    expect(await peer.get(sent.id)).toMatchObject({ state: "completed" });
    expect((await peer.page()).items.at(-1)?.text).toBe("REPLY_V5_BROWSEUPGRADE FINISH_V5_BROWSEUPGRADE");
    expect(model.posts).toHaveLength(1);
  } finally { peer?.close(); model.stop(); }
}, { desktop: true }), 45000);


test("M5.1 manage the complete SDK account pool even when a provider is disabled", () => withPrivateProfile(async base => {
  const provider = supplier(base);
  const { options } = provider;
  let peer: Peer | undefined;
  try {
    await seedCredentials(options, Array.from({ length: 33 }, (_, i) =>
      ({ provider: codex, access: codexAccess("pool-" + i) })));
    await start(options, personal);
    peer = await attach(options, "a", capabilities);
    const { entry } = await methods(peer, codex);
    const accounts = entry.accounts.filter(row => row.state === "signedIn").map(row => row.id);
    expect(new Set(accounts).size).toBe(33);
    expect(entry.accounts).toContainEqual({ id: "local", state: "signedOut" });
    const before = await peer.rpc<ProviderList>("providers.list", { conversation: "a" });
    expect(before.providers.find(row => row.id === codex)?.accounts.map(row => row.id).sort()).toEqual(accounts.sort());
    const config = join(options.p.agent, "config.yml");
    writeFileSync(config, "disabledProviders: [openai-codex]\n", { mode: 0o600 });
    expect((await listModels(peer)).items).toEqual([]);
    const disabled = await methods(peer, codex);
    expect(disabled.entry).toMatchObject({ available: false });
    expect(disabled.entry.accounts.map(row => row.id).sort()).toEqual(accounts);
    expect((await peer.rpc<ProviderList>("providers.list", { conversation: "a" })).providers)
      .toContainEqual(expect.objectContaining({ id: codex }));
    const account = accounts[0]!;
    const logout = { ...authorize(disabled.revision, codex), account, scope: "local" };
    const observer = await attach(options, undefined, capabilities);
    try { await expect(observer.rpc("providers.logout", logout)).rejects.toThrow("read_only"); }
    finally { observer.close(); }
    expect(await peer.rpc("providers.logout", logout)).toEqual({ account, state: "signedOut", remote: "notRequested" });
    expect((await methods(peer, codex)).entry.accounts.map(row => row.id).sort()).toEqual(accounts.slice(1));
    expect(provider.messages).toEqual([]);
  } finally { peer?.close(); provider.close(); }
}), 45000);

test("M5.1 use SDK model defaults and presets from the normal personal profile", () => withPrivateProfile(async base => {
  const provider = supplier(base);
  const { options } = provider;
  let peer: Peer | undefined;
  const controls = [...capabilities, "modelCenter"];
  try {
    await seedCredentials(options, [{ provider: method, access: accessToken }]);
    await start(options, personal);
    peer = await attach(options, "a", controls);
    const { commands } = await peer.rpc<{ commands: { name: string; reason?: string; subcommands?: unknown[] }[] }>("commands.list");
    const desktop = commands.filter(action => !action.reason).map(action => action.name);
    expect(desktop).toEqual(expect.arrayContaining(["model", "modelpreset", "setup", "settings", "login", "logout"]));
    expect(commands.find(action => action.name === "modelpreset")?.subcommands?.length).toBeGreaterThan(0);
    expect(commands.find(action => action.name === "handoff")).toMatchObject({ reason: "unsupported" });
    const browse = () => peer!.rpc<Center>("models.browse", { conversation: "a" });
    const page = await browse();
    expect(page.writable).toBe(true);
    const target = page.items.find(row => row.id === "kimi-code/k3.1-pro");
    if (!target) throw Error("Kimi role target missing");
    const change = { action: "assign", role: "default", model: target.id, effort: "low" };
    const params = { conversation: "a", revision: page.revision, confirm: true, scope: "desktop", change };
    const observer = await attach(options, undefined, controls);
    try { await expect(observer.rpc("models.configure", params)).rejects.toThrow("read_only"); }
    finally { observer.close(); }
    expect(await peer.rpc("models.configure", params)).toMatchObject({ applied: true });
    expect(await listModels(peer)).toMatchObject({ model: target.id, effort: "low" });
    const save = await browse();
    expect(await peer.rpc("models.configure", { ...params, revision: save.revision,
      change: { action: "save", preset: "personal-audit" } })).toMatchObject({ applied: true });
    const preset = await browse();
    expect(preset.presets).toContain("personal-audit");
    expect(await peer.rpc("models.configure", { ...params, revision: preset.revision, scope: "session",
      change: { action: "use", preset: "personal-audit" } })).toMatchObject({ applied: true });
    peer.close();
    await stopPrivateService(options);
    await start(options, personal);
    peer = await attach(options, "a", controls);
    expect(await listModels(peer)).toMatchObject({ model: target.id, effort: "low" });
    const run = await peer.submit("默认角色的实际请求");
    expect(await peer.wait(run.id)).toMatchObject({ model: target.id, effort: "low" });
    expect(provider.messages).toEqual([{ model: "k3.1-pro", bearer: hashedBearer(accessToken) }]);
  } finally { peer?.close(); provider.close(); }
}), 60000);

test("M5.1 forward the SDK login input and persist the selected key", () => withPrivateProfile(async base => {
  const owner = "deepseek", validation = "https://api.deepseek.com/v1/models";
  const credentials = ["sk-fixture-one-only", "sk-fixture-two-only"], validated: (string | null)[] = [];
  const sends: (string | null)[] = [];
  const oauthCode = "paste-code-from-isolated-fixture", codexToken = codexAccess("manual-codex");
  const exchanges: string[] = [];
  const provider = supplier(base, (url, body, bearer) => {
    if (url === codexTokenUrl) {
      exchanges.push(new URLSearchParams(body).get("code") ?? "");
      return Response.json({ access_token: codexToken, refresh_token: "discardable-manual-refresh", expires_in: 3600 });
    }
    if (url === validation) {
      validated.push(bearer);
      return Response.json({ data: [{ id: "deepseek-chat" }] });
    }
    if (url && /^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/u.test(url)) {
      sends.push(bearer);
      const text = { choices: [{ delta: { content: answer }, index: 0, finish_reason: null }] };
      const end = { choices: [{ delta: {}, index: 0, finish_reason: "stop" }] };
      return new Response("data: " + JSON.stringify(text) + "\n\ndata: " + JSON.stringify(end) + "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    }
  }, [validation]);
  const { options } = provider;
  const modern = [...capabilities, "providerInput"];
  let peer: Peer | undefined;
  async function prompt(client: Peer, attempt: string) {
    const challenge = await progress(client, attempt, state => state !== "waiting");
    expect(challenge).toMatchObject({ state: "browser" });
    const result = await progress(client, attempt, state => state === "input");
    if (result?.state !== "input") throw Error("SDK input was not delivered");
    return result;
  }
  try {
    await start(options, personal);
    peer = await attach(options, "a", modern);
    const legacy = await attach(options, undefined, capabilities);
    try { expect((await methods(legacy, owner)).entry.accounts).toEqual([]); }
    finally { legacy.close(); }
    const identities: string[] = [];
    for (const key of credentials) {
      const attempt = await begin(peer, owner);
      const input = await prompt(peer, attempt);
      expect(input).toMatchObject({ secret: true, message: expect.stringContaining("DeepSeek") });
      const response = { attempt, prompt: input.id, value: "Bearer " + key };
      const other = await attach(options, undefined, modern);
      try { await expect(other.rpc("providers.answer", response)).rejects.toThrow("forbidden"); }
      finally { other.close(); }
      expect(await peer.rpc("providers.answer", response)).toEqual({ accepted: true });
      await expect(peer.rpc("providers.answer", response)).rejects.toThrow("forbidden");
      identities.push(await confirmed(peer, attempt));
    }
    expect(new Set(identities).size).toBe(2);
    expect(validated).toEqual(credentials.map(hashedBearer));
    const catalog = await listModels(peer);
    const model = catalog.items.find(item => item.provider === owner);
    if (!model) throw Error("SDK key models missing");
    await peer.rpc("models.choose", { conversation: "a", model: model.id });
    peer.close();
    await stopPrivateService(options);
    await start(options, personal);
    peer = await attach(options, "a", modern);
    const active = await methods(peer, owner);
    expect(active.entry.accounts.filter(row => row.state === "signedIn").map(row => row.id).sort()).toEqual(identities.sort());
    await peer.rpc("providers.logout", { ...authorize(active.revision, owner), account: identities[0], scope: "local" });
    const run = await peer.submit("使用仍保留的密钥");
    await peer.wait(run.id);
    expect(sends).toEqual([hashedBearer(credentials[1]!)]);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(JSON.stringify(await methods(peer, owner))).not.toContain(credentials[1]!);

    const { attempt, callback } = await codexCallback(peer, oauthCode);
    const manual = await progress(peer, attempt, state => state === "input");
    if (manual?.state !== "input") throw Error("SDK callback input was not delivered");
    expect(await peer.rpc("providers.answer", { attempt, prompt: manual.id, value: callback.href })).toEqual({ accepted: true });
    await confirmed(peer, attempt);
    expect(exchanges).toEqual([oauthCode]);
  } finally { peer?.close(); provider.close(); }
}), 75000);

test("M5.1 retain the SDK OpenRouter catalog and dispatch Gemini through its SDK transport", () => withPrivateProfile(async base => {
  const router = "openrouter", routerKey = "sk-or-fixture-to-discard", routerURL = "https://openrouter.ai/api/v1/auth/key";
  const google = "google", googleKey = "AIza-fixture-to-discard";
  const calls: { url: string; model: string; body: string }[] = [];
  const provider = supplier(base, (url, body, bearer) => {
    if (url === routerURL && bearer === hashedBearer(routerKey)) return Response.json({ data: { is_free_tier: true } });
    if (url === "https://openrouter.ai/api/v1/responses") {
      expect(bearer).toBe(hashedBearer(routerKey));
      calls.push({ url, model: JSON.parse(body).model, body });
      return responseText(answer);
    }
    if (url?.startsWith("https://generativelanguage.googleapis.com/")) {
      calls.push({ url, model: url.split("/").at(-1)!.split(":")[0]!, body });
      const data = { candidates: [{ content: { role: "model", parts: [{ text: answer }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } };
      return new Response("data: " + JSON.stringify(data) + "\n\n", { headers: { "Content-Type": "text/event-stream" } });
    }
  }, [routerURL]);
  const { options } = provider;
  const controls = [...capabilities, "modelCenter", "providerInput"];
  let peer: Peer | undefined;
  let phase = "start";
  try {
    await start(options, personal);
    peer = await attach(options, "a", controls);
    for (const [id, key] of [[router, routerKey], [google, googleKey]] as const) {
      phase = "login " + id;
      const attempt = await begin(peer, id);
      expect(await progress(peer, attempt, state => state !== "waiting")).toMatchObject({ state: "browser" });
      const input = await progress(peer, attempt, state => state === "input");
      if (input?.state !== "input") throw Error("missing SDK input");
      expect(await peer.rpc("providers.answer", { attempt, prompt: input.id, value: key })).toEqual({ accepted: true });
      await confirmed(peer, attempt);
    }
    phase = "models.list";
    const catalog = await listModels(peer);
    const routed = catalog.items.filter(item => item.provider === router);
    expect(routed.length).toBeGreaterThan(64);
    phase = "models.browse";
    const page = await peer.rpc<Center>("models.browse", { conversation: "a", kind: "chat", provider: router });
    expect(page.items.map(item => item.id).sort()).toEqual(routed.map(item => item.id).sort());
    const googleModel = catalog.items.find(row => row.provider === google);
    if (!googleModel) throw Error("Gemini catalog missing");
    for (const item of [routed.at(-1)!, googleModel]) {
      phase = "dispatch " + item.id;
      expect(await peer.rpc("models.choose", { conversation: "a", model: item.id })
        .catch(error => { throw new Error("choose " + item.id, { cause: error }); })).toMatchObject({ model: item.id });
      const run = await peer.submit("锁定 SDK 传输回环")
        .catch(error => { throw new Error("submit " + item.id, { cause: error }); });
      await peer.wait(run.id);
      expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    }
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/responses",
      model: routed.at(-1)!.id.slice(router.length + 1) });
    expect(calls[1]).toMatchObject({ model: googleModel.id.slice(google.length + 1) });
    expect(calls.every(call => call.body.includes("锁定 SDK 传输回环"))).toBe(true);
  } catch (error) {
    throw new Error(phase, { cause: error });
  } finally { peer?.close(); provider.close(); }
}), 75000);

test("M5.1 show SDK quota by stored key and remove the selected identity", () => withPrivateProfile(async base => {
  const endpoint = authorization.providers.find(row => row.id === method)?.usage;
  if (!endpoint) throw Error("missing usage fixture");
  const tokens = ["sk-kimi-quota-first", "sk-kimi-quota-second"];
  const reads: string[] = [];
  const provider = supplier(base, (source, _, bearer) => {
    if (source !== endpoint || !bearer) return;
    const index = tokens.map(hashedBearer).indexOf(bearer);
    if (index < 0) return;
    reads.push(bearer);
    return Response.json({ usage: { limit: 100, remaining: 25 * (index + 1) } });
  }, [endpoint]);
  const { options } = provider;
  let peer: Peer | undefined;
  try {
    await seedCredentials(options, tokens.map(key => ({ provider: method, key })));
    await start(options, personal);
    peer = await attach(options, "a", [...capabilities, "usageDashboard", "usageDetails"]);
    const { providers } = await peer.rpc<ProviderList>("providers.list", { conversation: "a" });
    const accounts = providers.find(row => row.id === method)!.accounts;
    expect(accounts).toHaveLength(2);
    const report = () => peer!.rpc<{ details: { accountQuotas: { account: string; report?: {
      limits: { remaining?: number }[];
    } }[] } }>("usage.dashboard", { refresh: true, details: true });
    const quotas = (await report()).details.accountQuotas;
    expect(quotas.map(row => row.account).sort()).toEqual(accounts.map(row => row.id).sort());
    expect(new Set(reads)).toEqual(new Set(tokens.map(hashedBearer)));
    const deleted = quotas.find(row => row.report?.limits.some(limit => limit.remaining === 25))?.account;
    const retained = quotas.find(row => row.report?.limits.some(limit => limit.remaining === 50))?.account;
    if (!deleted || !retained) throw Error("SDK quota reports lost an account or an amount");
    expect(deleted).not.toBe(retained);
    const { revision } = await methods(peer);
    await peer.rpc("providers.logout", { ...authorize(revision), account: deleted, scope: "local" });
    expect((await report()).details.accountQuotas.map(row => row.account)).toEqual([retained]);
  } finally { peer?.close(); provider.close(); }
}), 45000);

test("M5.1 call the Copilot login hook with the SDK prompt", () => withPrivateProfile(async base => {
  const copilot = "github-copilot";
  const deviceUrl = "https://github.com/login/device/code", tokenUrl = "https://github.com/login/oauth/access_token";
  const browserUrl = "https://github.com/login/device";
  const apiUrl = "https://api.github.com/copilot_internal/user";
  const chat = "https://api.individual.githubcopilot.com";
  const token = "gho_sdk_fixture_for_copilot";
  const requests: string[] = [];
  const replies: { body: string; auth: string | null }[] = [];
  let approved = false;
  const fixture = supplier(base, (url, body, bearer) => {
    if (url === deviceUrl) {
      requests.push("device");
      return Response.json({ device_code: "device-fixture", user_code: "1234-5678",
        verification_uri: browserUrl, expires_in: 60, interval: 1 });
    }
    if (url === tokenUrl) {
      requests.push("token");
      return Response.json(approved ? { access_token: token } : { error: "authorization_pending" });
    }
    if (url === apiUrl) {
      requests.push("account");
      expect(bearer).toBe(Bun.hash("token " + token).toString());
      return Response.json({ endpoints: { api: chat } });
    }
    if (url?.startsWith(chat + "/models/") && url.endsWith("/policy")) return Response.json({});
    if (url === chat + "/v1/messages" || url === chat + "/v1/messages?beta=true") {
      replies.push({ body, auth: bearer });
      return streamReply(answer);
    }
    if (url === chat + "/responses" || url === chat + "/chat/completions") {
      replies.push({ body, auth: bearer });
      if (url.endsWith("/responses")) return responseText(answer);
      const chunk = { choices: [{ delta: { content: answer }, index: 0, finish_reason: null }] };
      const done = { choices: [{ delta: {}, index: 0, finish_reason: "stop" }] };
      return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: " + JSON.stringify(done) + "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    }
  }, [apiUrl]);
  const { options } = fixture;
  const access = [...capabilities, "providerInput"];
  let peer: Peer | undefined;
  try {
    await start(options, personal);
    peer = await attach(options, "a", access);
    const cancelled = await begin(peer, copilot);
    expect(await progress(peer, cancelled, state => state === "input")).toMatchObject({ secret: false, allowEmpty: true });
    expect(await peer.rpc("providers.cancel", { conversation: "a", account: "local", attempt: cancelled }))
      .toEqual({ cancelled: true });
    await progress(peer, cancelled, state => state === "cancelled");
    expect(requests).toEqual([]);

    const attempt = await begin(peer, copilot);
    const input = await progress(peer, attempt, state => state === "input");
    if (input?.state !== "input") throw Error("SDK enterprise prompt is missing");
    expect(input.message).toContain("GitHub Enterprise");
    expect(await peer.rpc("providers.answer", { attempt, prompt: input.id, value: "" })).toEqual({ accepted: true });
    expect(await progress(peer, attempt, state => state === "browser")).toMatchObject({ url: browserUrl });
    approved = true;
    const id = await confirmed(peer, attempt);
    expect(requests[0]).toBe("device");
    expect(requests.at(-1)).toBe("account");
    const model = (await listModels(peer)).items.find(item => item.provider === copilot)?.id;
    if (!model) throw Error("Copilot catalog absent after SDK login");
    await peer.rpc("models.choose", { conversation: "a", model });
    peer.close();
    await stopPrivateService(options);
    await start(options, personal);
    peer = await attach(options, "a", access);
    const saved = await methods(peer, copilot);
    expect(saved.entry.accounts).toContainEqual({ id, state: "signedIn" });
    await peer.wait((await peer.submit("使用 SDK 的 Copilot 账号")).id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(replies).toEqual([{ body: expect.stringContaining("使用 SDK 的 Copilot 账号"), auth: hashedBearer(token) }]);
    expect(await peer.rpc("providers.logout", { ...authorize(saved.revision, copilot), account: id, scope: "local" }))
      .toMatchObject({ account: id, state: "signedOut" });
  } finally { peer?.close(); fixture.close(); }
}), 65000);
