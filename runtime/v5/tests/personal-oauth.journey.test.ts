import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import authorization from "../authorizations.json";
import { oauthDirectory, type Options } from "../profile.ts";
import type { authorizing, deviceStatus, loginGroups } from "../public-values.ts";
import { until, type Peer } from "./fixture.ts";
import { attach, instance, launch, redirectSdk, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { Loopback } from "./loopback.ts";
import { responseText } from "./project-reply.ts";

const method = authorization.personal.oauth.method;
const capabilities = ["desktop", "providers", "deviceAuthorization", "models"];
const unpinned = ["--personal-oauth"];
const args = [...unpinned, "kimi-code/k3.2-flash"];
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

function supplier(base: Options & { port: number }, additional?: (source: string | null, body: string, bearer: string | null) => Response | undefined) {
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
    options: { ...base, port: 0, sdkRoot: redirectSdk(base, worker.url, false) }, auth, messages,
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

async function start(options: Options, selection = args) {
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
    return complete(result.state) ? result : false;
  }, 9500, "device authorization status");
}

test("M5.1 send and restart with a locally stored OAuth identity", () => withPrivateProfile(async base => {
  const provider = supplier(base), { options, auth, messages } = provider;
  let peer: Peer | undefined;
  try {
    writeFileSync(join(options.p.root, authorization.personal.credential), "unused-legacy-secret", { mode: 0o600 });
    await start(options);
    peer = await attach(options, "a", capabilities);
    const initial = await methods(peer);
    expect(initial.entry).toMatchObject({ browser: true, provider: method, accounts: [{ id: "local", state: "signedOut" }] });
    await expect(peer.submit("未配置时禁止投递")).rejects.toThrow("not_configured");
    expect(auth).toEqual([]);
    expect(messages).toEqual([]);

    const attempt = await begin(peer);
    expect(await progress(peer, attempt, state => state !== "waiting")).toMatchObject({ state: "browser", url: verification });
    expect(existsSync(oauthDirectory(options.p))).toBe(false);
    await peer.rpc("approvals.focus", { conversation: null });
    provider.set("allow");
    const ready = await progress(peer, attempt, state => state !== "waiting" && state !== "browser");
    expect(ready).toEqual({ account: "local", state: "signedIn" });
    await peer.rpc("approvals.focus", { conversation: "a" });
    expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedIn" }]);
    const { model } = await peer.rpc<{ model: string }>("models.list", { conversation: "a" });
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
    expect(reopened.entry.accounts).toEqual([{ id: "local", state: "signedIn" }]);
    const second = await peer.submit("OAuth 冷重启合成消息");
    await peer.wait(second.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual(messages[0]!);

    await expect(peer.rpc("providers.logout", { ...authorize(reopened.revision), scope: "remote" })).rejects.toThrow("forbidden");
    expect(await peer.rpc("providers.logout", { ...authorize(reopened.revision), scope: "local" }))
      .toEqual({ account: "local", state: "signedOut", remote: "notRequested" });
    expect(existsSync(oauthDirectory(options.p))).toBe(false);
    expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
    await expect(peer.submit("本地退出后禁止投递")).rejects.toThrow("not_configured");
    expect(await peer.rpc("models.list")).toEqual({ items: [], model: "" });
    const history = await peer.page();
    expect(JSON.stringify(history)).not.toContain(accessToken);
    expect(history.items.at(-1)?.text).toBe(answer);
    expect(messages).toHaveLength(2);
    expect(auth.every(row => row.url === device || row.url === exchange)).toBe(true);
  } finally { peer?.close(); provider.close(); }
}), 60000);

test("M5.1 confine browser authorization to its initiating window", async () => {
  await withPrivateProfile(async base => {
    const options = { ...base, port: 0 };
    await start(options, []);
    const peer = await attach(options, "a", capabilities);
    try {
      const standard = await methods(peer);
      expect(standard.entry.browser).toBeUndefined();
      await expect(peer.rpc("providers.login", authorize(standard.revision))).rejects.toThrow("forbidden");
      expect(await launch(options, args).exited).not.toBe(0);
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
      await expect(peer.rpc("providers.login", { ...choice, method: "kimi-code-global" })).rejects.toThrow("forbidden");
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
        expect(existsSync(oauthDirectory(options.p))).toBe(false);
        expect((await methods(peer)).entry.accounts).toEqual([{ id: "local", state: "signedOut" }]);
      }
      expect(messages).toEqual([]);
      expect(JSON.stringify(other.frames)).not.toContain(verification);
      expect(JSON.stringify(other.frames)).not.toContain(deviceCode);
    } finally { peer?.close(); other?.close(); provider.close(); }
  });
}, 60000);

test("M5.1 connect a second SDK provider in an unpinned personal profile", () => withPrivateProfile(async base => {
  const codex = "openai-codex";
  const tokenUrl = "https://auth.openai.com/oauth/token";
  const responses = "https://chatgpt.com/backend-api/codex/responses";
  const claims = Buffer.from(JSON.stringify({
    "https://api.openai.com/auth": { chatgpt_account_id: "fixture-account", chatgpt_plan_type: "plus" },
    "https://api.openai.com/profile": { email: "synthetic@example.invalid" },
  })).toString("base64url");
  const codexToken = "synthetic." + claims + ".discardable";
  const exchanges: string[] = [];
  const codexMessages: { model: string; bearer: string | null }[] = [];
  const provider = supplier(base, (source, body, bearer) => {
    if (source === tokenUrl) {
      exchanges.push(body);
      return Response.json({ access_token: codexToken, refresh_token: "discardable-codex-refresh", expires_in: 3600 });
    }
    if (source === responses) {
      codexMessages.push({ model: JSON.parse(body).model, bearer });
      return responseText(answer);
    }
  });
  const { options } = provider;
  const browsing = [...capabilities, "modelCenter"];
  let peer: Peer | undefined;
  try {
    const old = await start(options, []);
    const pid = instance(options).pid;
    const browser = await attach(options, undefined, capabilities);
    try {
      expect((await methods(browser, codex)).entry.browser).toBeUndefined();
      const opened = await Promise.all([start(options, unpinned), start(options, unpinned)]);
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
    const delegated = await methods(peer, "devin");
    expect(delegated.entry.browser).toBeUndefined();
    await expect(peer.rpc("providers.login", authorize(delegated.revision, "devin"))).rejects.toThrow("forbidden");
    expect(await peer.rpc("models.list")).toEqual({ items: [], model: "" });

    const attempt = await begin(peer, codex);
    const challenge = await progress(peer, attempt, state => state !== "waiting");
    if (!challenge || challenge.state !== "browser") throw Error("missing browser challenge");
    const authorizeUrl = new URL(challenge.url);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe("https://auth.openai.com/oauth/authorize");
    const callback = new URL(authorizeUrl.searchParams.get("redirect_uri")!);
    expect(callback.origin).toMatch(/^http:\/\/localhost:(1455|1457)$/u);
    expect(callback.pathname).toBe("/auth/callback");
    const state = authorizeUrl.searchParams.get("state");
    expect(state).toBeTruthy();
    expect(exchanges).toEqual([]);
    callback.searchParams.set("code", "synthetic-authorization");
    callback.searchParams.set("state", "incorrect-fixture-state");
    expect((await fetch(callback, { redirect: "error" })).ok).toBe(false);
    expect(exchanges).toEqual([]);
    callback.searchParams.set("state", state!);
    expect((await fetch(callback, { redirect: "error" })).ok).toBe(true);
    expect(await progress(peer, attempt, status => status !== "waiting" && status !== "browser"))
      .toEqual({ account: "local", state: "signedIn" });
    expect(exchanges.map(body => new URLSearchParams(body).get("code"))).toEqual(["synthetic-authorization"]);
    expect((await methods(peer)).entry.accounts).toEqual([]);

    type Catalog = { model: string; items: { id: string; provider: string }[] };
    const catalog = await peer.rpc<Catalog>("models.list", { conversation: "a" });
    expect(catalog.model).toMatch(/^openai-codex\/.+/u);
    expect(catalog.items.length).toBeGreaterThan(0);
    expect(catalog.items.every(row => row.provider === codex && row.id.startsWith(codex + "/"))).toBe(true);
    const center = await peer.rpc<Catalog>("models.browse", { conversation: "a", kind: "chat", selector: catalog.model });
    expect(center).toMatchObject({ match: { model: catalog.model } });
    expect(center.items.map(row => row.id).sort()).toEqual(catalog.items.map(row => row.id).sort());
    await expect(peer.rpc("models.choose", { conversation: "a", model: "kimi-code/k3.2-flash" })).rejects.toThrow("not_configured");
    await peer.rpc("models.choose", { conversation: "a", model: catalog.model });
    const first = await peer.submit("使用第二个供应商");
    await peer.wait(first.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(codexMessages).toEqual([{ model: catalog.model.slice(codex.length + 1), bearer: Bun.hash("Bearer " + codexToken).toString() }]);
    expect(provider.messages).toEqual([]);

    peer.close();
    await stopPrivateService(options);
    await start(options, unpinned);
    peer = await attach(options, "a", browsing);
    const reopened = await methods(peer, codex);
    expect(reopened.entry.accounts).toEqual([{ id: "local", state: "signedIn" }]);
    const second = await peer.submit("重启后使用同一个供应商");
    await peer.wait(second.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(codexMessages).toEqual([codexMessages[0]!, codexMessages[0]!]);
    expect(await peer.rpc("providers.logout", { ...authorize(reopened.revision, codex), scope: "local" }))
      .toEqual({ account: "local", state: "signedOut", remote: "notRequested" });
    expect(existsSync(oauthDirectory(options.p))).toBe(false);

    const switchAttempt = await begin(peer);
    expect(await progress(peer, switchAttempt, status => status !== "waiting")).toMatchObject({ state: "browser" });
    provider.set("allow");
    expect(await progress(peer, switchAttempt, status => status !== "waiting" && status !== "browser"))
      .toEqual({ account: "local", state: "signedIn" });
    const previous = await peer.rpc<Catalog>("models.list", { conversation: "a" });
    expect(previous).toMatchObject({ model: "", source: "session" });
    expect(await peer.rpc("runs.get", { id: second.id })).toMatchObject({ model: catalog.model });
    expect(previous.items.length).toBeGreaterThan(0);
    expect(previous.items.every(row => row.provider === method)).toBe(true);
    await expect(peer.submit("旧会话不能自动换供应商")).rejects.toThrow("not_configured");
    expect(codexMessages).toHaveLength(2);
    expect(provider.messages).toHaveLength(0);
    const chosen = previous.items[0]!.id;
    await peer.rpc("models.choose", { conversation: "a", model: chosen });
    const third = await peer.submit("明确选模型后使用 Kimi");
    await peer.wait(third.id);
    expect((await peer.page()).items.at(-1)?.text).toBe(answer);
    expect(provider.messages).toEqual([{ model: chosen.slice(method.length + 1), bearer: Bun.hash("Bearer " + accessToken).toString() }]);
  } finally { peer?.close(); provider.close(); }
}, { desktop: true }), 75000);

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
    expect(await launch(desktop, unpinned).exited).not.toBe(0);
    expect((await start(loopback, ["--loopback"])).epoch).toBe(local.epoch);
    peer.close();
    await stopPrivateService(loopback);

    expect(await launch(desktop, unpinned).exited).not.toBe(0);
    expect((await start(loopback, ["--loopback"])).epoch).toBe(local.epoch + 1);
    peer = await attach(loopback, "a", capabilities);
    expect(await peer.get(sent.id)).toMatchObject({ state: "completed" });
    expect((await peer.page()).items.at(-1)?.text).toBe("REPLY_V5_BROWSEUPGRADE FINISH_V5_BROWSEUPGRADE");
    expect(model.posts).toHaveLength(1);
  } finally { peer?.close(); model.stop(); }
}, { desktop: true }), 45000);
