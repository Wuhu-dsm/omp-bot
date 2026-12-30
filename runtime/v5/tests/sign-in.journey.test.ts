import { test, expect } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import authorization from "../authorizations.json";
import { api, dashboard } from "../protocol.ts";
import { attach, modelReply, start, withPrivateProfile } from "./host.ts";
import { capabilities, projectHost } from "./project-host.ts";
import { withoutRunner } from "./parity.ts";
import { until, type Peer } from "./fixture.ts";
import { approval, answer, callTools, command, nonce, rows } from "./tool-scenario.ts";
import { readSessions } from "./session-pair.ts";
import { compileDesktop, desktop } from "./desktop.ts";
import { compileShell, windowCase } from "./shell.ts";
import { probe } from "./sign-in.ts";

type Method = { id: string; provider: string; kind: string; name: string; available: boolean;
  mark: { icon: string; text: string };
  accounts: { id: string; state: string }[] };
type Directory = { revision: string; groups: { title: string; methods: Method[] }[] };
const access = [...capabilities, "providers"], conversation = "a";
const methods = (client: Peer) => client.rpc<Directory>("providers.methods");
function device(data: Directory) {
  const choice = data.groups.flatMap(group => group.methods).find(m => m.kind === "device-code" &&
    authorization.providers.some(p => p.id === m.provider));
  if (!choice) throw Error("missing approved device method");
  return choice;
}
function change(data: Directory, account: string) {
  return { conversation, method: device(data).id, account, revision: data.revision, confirm: true };
}

test("M5.1 browse every listed SDK method before a model is configured", async () => {
  await withPrivateProfile(async base => {
    const options = { ...base, port: 0, idleMs: 30000 };
    await start(options);
    const bare = await attach(options);
    const client = await attach(options, conversation, access);
    try {
      await expect(methods(bare)).rejects.toThrow("capability_required");
      await withoutRunner(options.p, async () => {
        const data = await methods(client);
        type Registration = Pick<Method, "id" | "provider" | "kind" | "mark"> & { group?: string; order?: number };
        const expected: Registration[] = await probe(options, "directory");
        const rows = data.groups.flatMap(g => g.methods);
        expect(rows.map(r => r.id).sort()).toEqual(expected.map(r => r.id).sort());
        expect(rows.every(row => !row.accounts.length)).toBe(true);
        for (const info of expected) {
          const selected = rows.find(m => m.id === info.id);
          expect(selected?.provider).toBe(info.provider);
          expect(selected?.mark).toEqual(info.mark);
          expect(selected?.kind).toBe(info.kind);
        }
        for (const title of new Set(expected.map(p => p.group).filter(Boolean))) {
          const group = expected.filter(p => p.group === title).sort((a, b) => a.order! - b.order!);
          if (group.length > 1)
            expect(data.groups.find(g => g.title === title)?.methods.map(m => m.id)).toEqual(group.map(p => p.id));
        }
        const params = change(data, "alpha");
        await expect(client.rpc("providers.login", params)).rejects.toThrow("forbidden");
        for (const extra of [{ confirm: false }, { token: "private" }, { url: "https://invalid.invalid/" }])
          expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "providers.login",
            params: { ...params, ...extra } }).success).toBe(false);
        expect(existsSync(join(options.p.root, "project-logins.json"))).toBe(false);
      });
    } finally { bare.close(); client.close(); }
  });
});

function loopback() {
  const stages: string[] = [];
  let account = "alpha", wait: Promise<void> | undefined;
  return {
    stages,
    hold() {
      const deferred = Promise.withResolvers<void>();
      wait = deferred.promise;
      return () => { wait = undefined; deferred.resolve(); };
    },
    select(value: string) { account = value; },
    async authorize(req: Request) {
      const body = await req.text();
      // The project loopback sees no SDK headers, device fingerprint, identity, URL or nonce.
      expect(req.headers.has("cookie")).toBe(false);
      expect([...req.headers.keys()].filter(k => k.startsWith("x-"))).toEqual([]);
      expect(["device", "token"]).toContain(body);
      stages.push(body);
      await wait;
      if (body === "device") return Response.json({
        user_code: "synthetic-code", device_code: "synthetic-device", verification_uri: "https://invalid.invalid/",
        expires_in: 25, interval: 1,
      });
      if (account === "denied") return Response.json({ error: "access_denied" }, { status: 403 });
      // Non-credential fixture for the SDK's own account claim extraction.
      const payload = Buffer.from(JSON.stringify({ sub: account })).toString("base64url");
      return Response.json({ access_token: "isolated." + payload + ".synthetic", refresh_token: "unused", expires_in: 3600 });
    },
  };
}

test("M5.1 activate two accounts and retire only the explicitly signed out identity", async () => {
  const flow = loopback();
  await projectHost({ conversation: "", authorize: flow.authorize }, async ({ options, p, grant, posts, restart }) => {
    let client = await attach(options, conversation, access);
    const other = await attach(options, undefined, access);
    try {
      const method = device(await methods(client)), provider = method.provider;
      const accounts = ["alpha", "beta"].map(id => ({ provider, id, login: method.id }));
      grant({ accounts });
      const linked = join(p.root, "project-logins.json");
      const initial = await methods(client);
      expect(device(initial).accounts.map(a => a.state)).toEqual(["signedOut", "signedOut"]);
      expect((await client.rpc<{ items: unknown[] }>("models.list")).items).toEqual([]);
      const params = change(initial, "alpha");
      await expect(other.rpc("providers.login", params)).rejects.toThrow("read_only");
      for (const bad of [{ method: "other" }, { account: "other" }])
        await expect(client.rpc("providers.login", { ...params, ...bad })).rejects.toThrow("forbidden");
      expect(flow.stages).toEqual([]);
      await withoutRunner(p, async () => {
        expect(await client.rpc("providers.login", params)).toEqual({ account: "alpha", state: "signedIn" });
        await expect(client.rpc("providers.login", params)).rejects.toThrow("stale_version");
        flow.select("beta");
        const data = await methods(client);
        expect(device(data).accounts.map(a => a.state)).toEqual(["signedIn", "signedOut"]);
        expect(await client.rpc("providers.login", change(data, "beta"))).toEqual({ account: "beta", state: "signedIn" });
      });
      expect(flow.stages).toEqual(["device", "token", "device", "token"]);
      client.close(); other.close();
      await restart();
      client = await attach(options, conversation, access);
      const restored = await methods(client);
      expect(device(restored).accounts.map(a => a.state)).toEqual(["signedIn", "signedIn"]);
      expect(JSON.stringify(restored) + readFileSync(linked, "utf8")).not.toMatch(
        /synthetic-|\\.synthetic|invalid\\.invalid|unused|refresh_token|access_token|credentialId/);
      const choose = (account: string) => client.rpc("providers.choose", { conversation, provider, account });
      await choose("beta");
      await client.wait((await client.submit(nonce())).id);
      expect(await client.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { account: "beta" } });
      const remove = change(restored, "beta");
      await expect(client.rpc("providers.logout", { ...remove, scope: "remote" })).rejects.toThrow("forbidden");
      expect(device(await methods(client)).accounts[1]?.state).toBe("signedIn");
      expect(await client.rpc("providers.logout", { ...remove, scope: "local" }))
        .toEqual({ state: "signedOut", account: "beta", remote: "notRequested" });
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(posts).toHaveLength(1);
      await choose("alpha");
      await client.wait((await client.submit(nonce())).id);
      expect(await client.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { account: "alpha" } });
      expect(posts).toHaveLength(2);
      expect(flow.stages).toHaveLength(4);
      unlinkSync(join(p.root, "project.json"));
      grant({ accounts });
      expect(device(await methods(client)).accounts.map(a => a.state)).toEqual(["signedOut", "signedOut"]);
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(await client.rpc("models.list", { conversation })).toMatchObject({ items: [] });
      expect(await client.rpc("providers.list", { conversation })).toMatchObject({ account: "alpha" });
      expect(posts).toHaveLength(2);
    } finally { client.close(); other.close(); }
  });
}, 60000);

test("M5.1 drop cancelled stale denied and mismatched sign ins", async () => {
  const flow = loopback();
  await projectHost({ conversation: "", authorize: flow.authorize }, async ({ options, p, grant, posts }) => {
    const client = await attach(options, conversation, access);
    const other = await attach(options, undefined, access);
    try {
      const { provider, id: login } = device(await methods(client));
      const row = { provider, login, id: "alpha" }, account = row.id;
      grant({ accounts: [row] });
      const params = change(await methods(client), account);
      const attempt = () => client.rpc("providers.login", params).catch(e => e.message);
      let release = flow.hold();
      let result = attempt();
      await until(() => flow.stages.length === 1);
      expect(await other.rpc("providers.cancel", { conversation, account })).toEqual({ cancelled: false });
      expect(await client.rpc("providers.cancel", { conversation, account })).toEqual({ cancelled: true });
      release();
      expect(await result).toBe("not_configured");
      for (const invalid of ["denied", "another"]) {
        flow.select(invalid);
        expect(await attempt()).toBe("not_configured");
      }
      flow.select(account);
      release = flow.hold();
      result = attempt();
      await until(() => flow.stages.length === 6);
      await client.rpc("sessions.edit", { conversation: null });
      release();
      expect(await result).toBe("not_configured");
      await client.rpc("sessions.edit", { conversation });
      release = flow.hold();
      result = attempt();
      await until(() => flow.stages.length === 7);
      grant({ accounts: [{ ...row, expiresAt: 1 }] });
      release();
      expect(await result).toBe("stale_version");
      const expired = await methods(client);
      expect(device(expired).accounts[0]?.state).toBe("expired");
      await expect(client.rpc("providers.login", change(expired, account))).rejects.toThrow("forbidden");
      grant({ accounts: [{ ...row, login: "unrelated" }] });
      expect(device(await methods(client)).accounts).toEqual([]);
      expect(flow.stages).toEqual(["device", "device", "token", "device", "token", "device", "device"]);
      expect(existsSync(join(p.root, "project-logins.json"))).toBe(false);
      expect(posts).toEqual([]);
    } finally { client.close(); other.close(); }
  });
}, 55000);

test("M5.5 prevent a signed out account from completing a pending write or transferring its usage", async () => {
  const flow = loopback();
  const file = "after-signout.txt", write = command("write", { path: file, content: nonce() });
  await projectHost({
    conversation: "", authorize: flow.authorize,
    answer: (post, index) => index === 1 ? callTools(write) : modelReply(post.model, nonce()),
  }, async ({ options, p, grant, posts, restart }) => {
    const caps = [...access, "usageDashboard", "usageDetails"];
    let client = await attach(options, conversation, caps);
    const usage = () => client.rpc<ReturnType<typeof dashboard.parse>>("usage.dashboard",
      { refresh: false, details: true });
    try {
      const { provider, id: login } = device(await methods(client));
      const model = authorization.providers.find(p => p.id === provider)!.models[0]!;
      grant({ accounts: [{ id: "alpha", provider, login }, { id: "beta", provider }],
        models: [model], tools: ["write"], policies: { write: "prompt" }, limits: { [model]: 2 } });
      await client.rpc("providers.login", change(await methods(client), "alpha"));
      await client.rpc("providers.choose", { conversation, provider, account: "alpha", model });
      await client.wait((await client.submit(nonce())).id);
      const first = await usage();
      expect(first.details?.attribution).toMatchObject([{ provider, account: "alpha", model, requests: 1 }]);
      expect(first.details?.budgets).toEqual([{ model, limit: 2, remaining: 1, unit: "turns", paused: false }]);
      const task = await client.submit(nonce());
      const pending = await approval(client, write.id);
      const exhausted = [{ model, limit: 2, remaining: 0, unit: "turns" as const, paused: true }];
      expect((await usage()).details?.budgets).toEqual(exhausted);
      await client.rpc("providers.logout", { ...change(await methods(client), "alpha"), scope: "local" });
      await answer(client, pending.id, "once");
      await client.wait(task.id, "uncertain");
      expect(existsSync(join(p.workspace, file))).toBe(false);
      expect(rows(p).filter(row => row.customType === "omp-bot.v5.completed")).toHaveLength(1);
      expect(posts).toHaveLength(2);
      client.close();
      await restart();
      client = await attach(options, conversation, caps);
      const after = await usage();
      expect(after.details?.policy?.accounts).toEqual([{ provider, id: "beta" }]);
      expect(after.details?.attribution).toEqual([]);
      expect(after.details?.budgets).toEqual(exhausted);
      const journal = rows(p).filter(row => row.message?.role === "assistant");
      expect(journal.at(-1)?.message).toMatchObject({ stopReason: "error", errorInternal: true });
      expect(after.totalRequests).toBe(posts.length);
      expect(after.days.reduce((n, d) => n + d.requests, 0)).toBe(posts.length);
      expect(posts).toHaveLength(2);
      expect(flow.stages).toEqual(["device", "token"]);
    } finally { client.close(); }
  });
}, 65000);

test("M5.1 respect disabled login methods and their storage providers while retaining local logout", async () => {
  const flow = loopback();
  await projectHost({ conversation: "", authorize: flow.authorize }, async ({ options, p, grant, posts }) => {
    const client = await attach(options, conversation, access);
    try {
      const directory = await methods(client);
      const { id: login, provider } = device(directory);
      const alias = directory.groups.flatMap(g => g.methods).find(m => m.id !== m.provider)!;
      const account = "alpha", row = { provider, login, id: account };
      const file = join(p.agent, "config.yml"), original = readFileSync(file, "utf8");
      const disable = (...ids: string[]) => writeFileSync(file,
        original + "\ndisabledProviders: " + JSON.stringify(ids) + "\n");
      const entry = (data: Directory, id: string) => data.groups.flatMap(g => g.methods).find(m => m.id === id)!;
      grant({ accounts: [row] });
      disable(login, alias.provider);
      const off = await methods(client);
      expect(device(off).available).toBe(false);
      expect(entry(off, alias.id).available).toBe(false);
      await expect(client.rpc("providers.login", change(off, account))).rejects.toThrow("not_configured");
      expect(flow.stages).toEqual([]);
      disable(alias.id);
      const on = await methods(client);
      expect(entry(on, alias.id).available).toBe(false);
      expect(device(on).available).toBe(true);
      await client.rpc("providers.login", change(on, account));
      disable(provider);
      const now = await methods(client);
      expect(device(now)).toMatchObject({ available: false, accounts: [{ id: account, state: "signedIn" }] });
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(await client.rpc("providers.logout", { ...change(now, account), scope: "local" }))
        .toEqual({ state: "signedOut", remote: "notRequested", account });
      disable();
      const other = authorization.providers.find(item => item.id !== provider)!;
      grant({ accounts: [{ ...row, provider: other.id }] });
      const incompatible = await methods(client);
      expect(device(incompatible).accounts).toEqual([]);
      await expect(client.rpc("providers.login", change(incompatible, account))).rejects.toThrow("not_configured");
      expect(flow.stages).toEqual(["device", "token"]);
      expect(posts).toEqual([]);
    } finally { client.close(); }
  });
}, 48000);

async function approvedDevice(options: Parameters<typeof probe>[0]) {
  const methods: Method[] = await probe(options, "directory");
  const login = methods.find(m => m.kind === "device-code" &&
    authorization.providers.some(provider => provider.id === m.provider && provider.models.length >= 2))!;
  const target = authorization.providers.find(p => p.id === login.provider)!;
  return { target, login };
}

test("F15 apply a temporary shortcut once and recover the signed in model and usage after restart", async () => {
  await compileDesktop();
  const flow = loopback();
  await projectHost({ conversation: "", authorize: flow.authorize, answer: (post, index) =>
    modelReply(post.model, index ? "已回到会话模型" : "仅这一轮") }, async ({ p, options, grant, posts, sources, restart }) => {
    const { target, login } = await approvedDevice(options);
    const [once, preferred] = target.models as [string, string];
    const account = "alpha", provider = target.id;
    grant({ models: [once, preferred], accounts: [{ provider, login: login.id, id: account }],
      limits: { [once]: 1, [preferred]: 1 } });
    const ready = await desktop(p.root, "account-start");
    expect(ready).toEqual({ provider, account, model: preferred, modified: ["temporary"], configured: true });
    expect(flow.stages).toEqual(["device", "token"]);
    expect(posts).toHaveLength(0);
    const first = await desktop(p.root, "account-override");
    expect(first).toEqual({ account, active: preferred, served: once, reply: "仅这一轮", cancelled: true,
      spent: [once], actual: [[account, once, 1, 18]], total: 1 });
    expect(posts.map(post => post.model)).toEqual([once]);
    await restart();
    expect(existsSync(join(p.agent, "desktop", "config.yml"))).toBe(false);
    const second = await desktop(p.root, "account-reopen");
    expect(second).toEqual({ account, active: preferred, served: preferred, reply: "已回到会话模型", rejected: true,
      spent: [once, preferred], actual: [[account, once, 1, 18], [account, preferred, 1, 18]], total: 2 });
    expect(await desktop(p.root, "account-signout")).toEqual({
      state: "signedOut", configured: false, total: 2, owners: 0, models: 0,
    });
    expect(sources).toEqual([target.endpoint, target.endpoint]);
    expect(posts.map(post => post.model)).toEqual([once, preferred]);
    expect(flow.stages).toEqual(["device", "token"]);
    const journal = readSessions(p)[0]!.rows;
    expect(journal.filter(r => r.message?.role === "assistant").map(r => r.message?.model)).toEqual([once, preferred]);
    expect(journal.some(r => r.type === "credential_pin")).toBe(true);
  });
}, 300000);

test("M5.1 apply the native setup and switch authorized identities across reopened panels", async () => {
  await compileShell();
  const auth = loopback();
  await projectHost({ conversation: "", authorize: auth.authorize, answer: post => modelReply(post.model, nonce()) },
    async ({ p, options, grant, posts, sources, restart }) => {
      const { target, login } = await approvedDevice(options);
      const provider = target.id, session = "main";
      grant({ models: target.models.slice(0, 2), accounts: ["alpha", "beta"].map(id => ({ id, provider, login: login.id })) });
      const start = await windowCase("provider-panel-live-start", p.root);
      const model = target.models[1]!;
      expect(start).toEqual([provider, "alpha", model]);
      expect(posts).toHaveLength(0);
      const send = async (account: string, fixed: boolean) => {
        const client = await attach(options, session, access);
        try {
          expect(await client.rpc("models.list")).toMatchObject({ model });
          const choice = await client.rpc<{ account?: string }>("providers.list", { conversation: session });
          expect(choice.account).toBe(fixed ? account : undefined);
          expect(await client.wait((await client.submit(nonce(), session)).id)).toMatchObject({ model });
          expect(await client.rpc("sessions.snapshot", { conversation: session })).toMatchObject({ usage: { account } });
        } finally { client.close(); }
      };
      await send("alpha", true);
      auth.select("beta");
      expect(await windowCase("provider-panel-live-manage", p.root)).toEqual([provider, "beta", model]);
      await restart();
      await send("beta", true);
      expect(await windowCase("provider-panel-live-restore", p.root)).toEqual([provider, "alpha", model]);
      await send("alpha", false);
      expect(await windowCase("provider-panel-live-finish", p.root)).toEqual(["signedOut"]);
      const cold = await attach(options, session, access);
      try {
        expect(await cold.rpc("models.list")).toMatchObject({ items: [] });
        await expect(cold.submit(nonce(), session)).rejects.toThrow("not_configured");
      } finally { cold.close(); }
      expect(auth.stages).toEqual(["device", "token", "device", "token"]);
      expect(sources).toEqual(Array(3).fill(target.endpoint));
      expect(posts.map(post => post.model)).toEqual([model, model, model]);
    });
}, 360000);

test("M5.5 recheck the paused account and measured tokens through the billing panel", async () => {
  await compileShell();
  const target = authorization.providers[0]!, model = target.models[0]!;
  const account = { provider: target.id, id: "direct" };
  await projectHost({ conversation: "", grant: { models: [model], accounts: [account], limits: { [model]: 1 } } },
    async ({ p, options, restart, posts }) => {
      const client = await attach(options, "main", access);
      try { await client.wait((await client.submit(nonce(), "main")).id); }
      finally { client.close(); }
      await restart();
      expect(await windowCase("billing-panel-live", p.root)).toEqual([model, account.id, "8", "10", "0", "0"]);
      expect(posts.map(post => post.model)).toEqual([model]);
    });
}, 360000);

test("M5.1 recover an unavailable desktop default only through an authorized explicit choice", async () => {
  await projectHost({ conversation: "", answer: post => modelReply(post.model, nonce()) },
    async ({ p, options, grant, posts, sources, restart }) => {
      const { target } = await approvedDevice(options);
      const provider = target.id, [first, next] = target.models as [string, string];
      const permissions = (model: string, id: string) => ({ models: [model], accounts: [{ id, provider }] });
      grant(permissions(first, "former"));
      const client = await attach(options, conversation, [...access, "modelCenter"]);
      const browse = () => client.rpc<{ revision: string; items: { id: string }[] }>(
        "models.browse", { conversation, role: "default" });
      const assign = (revision: string, model: string) => client.rpc("models.configure",
        { conversation, revision, change: { action: "assign", role: "default", model }, confirm: true, scope: "desktop" });
      try {
        await assign((await browse()).revision, first);
        expect(await client.rpc("models.list")).toMatchObject({ model: first });
        grant(permissions(next, "active"));
        expect(await client.rpc("models.list", { conversation })).toMatchObject({ model: "", items: [{ id: next }] });
        await expect(client.submit(nonce())).rejects.toThrow("not_configured");
        const restricted = await browse();
        expect(restricted.items.map(item => item.id)).toEqual([next]);
        await expect(assign(restricted.revision, first)).rejects.toThrow("invalid_query");
        const pick = (account: string) => client.rpc("providers.choose", { conversation, model: next, provider, account });
        await expect(pick("former")).rejects.toThrow("not_configured");
        expect(await client.rpc("models.choose", { conversation, model: next }))
          .toMatchObject({ model: next, source: "session" });
        expect(await client.rpc("models.list")).toMatchObject({ model: "" });
        expect(posts).toHaveLength(0);
        expect(await pick("active")).toMatchObject({ provider, account: "active" });
        expect(await client.rpc("models.list")).toMatchObject({ model: "" });
        expect(await client.wait((await client.submit(nonce())).id)).toMatchObject({ model: next });
        expect(await client.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { account: "active" } });
        await assign((await browse()).revision, next);
        expect(readFileSync(join(p.agent, "desktop", "config.yml"), "utf8")).toContain(next);
      } finally { client.close(); }
      await restart();
      const fresh = await attach(options, "new", access);
      try {
        expect(await fresh.rpc("models.list", { conversation: "new" })).toMatchObject({ model: next });
        expect(await fresh.wait((await fresh.submit(nonce(), "new")).id)).toMatchObject({ model: next });
      } finally { fresh.close(); }
      expect(posts.map(post => post.model)).toEqual([next, next]);
      expect(sources).toEqual([target.endpoint, target.endpoint]);
    });
}, 90000);

test("F15 use the window wizard and key events on the same reopened conversation", async () => {
  await compileShell();
  const { id: provider, models } = authorization.providers[0]!;
  const [first, other] = models as [string, string];
  await projectHost({ conversation: "", grant: { models: [first, other], limits: { [other]: 1 },
    accounts: ["alpha", "beta"].map(id => ({ provider, id })) },
    answer: (post, index) => modelReply(post.model, index ? "重新打开" : "只发一轮") },
    async ({ p, posts, restart }) => {
      const start = await windowCase<string[]>("journey-project-window-wizard", p.root);
      expect(start.slice(1)).toEqual(["beta", first, other]);
      expect(posts.map(row => row.model)).toEqual([first]);
      expect(JSON.stringify(posts[0]!.messages)).not.toContain("/setup");
      expect(JSON.stringify(posts[0]!.messages)).toContain("临时提问");
      await restart();
      expect(await windowCase("journey-project-window-again", p.root)).toEqual([start[0], "beta", other, other]);
      expect(posts.map(row => row.model)).toEqual([first, other]);
      expect(readSessions(p)).toHaveLength(1);
      expect(existsSync(join(p.agent, "desktop/config.yml"))).toBeFalse();
    });
}, 90000);
