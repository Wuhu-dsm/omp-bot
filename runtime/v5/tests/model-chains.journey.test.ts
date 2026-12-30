import { expect, test } from "bun:test";
import { type Peer, until } from "./fixture.ts";
import type { Center } from "../model-center.ts";
import { attach, errorReply, streamReply } from "./host.ts";
import { allowRecovery, capabilities, projectHost, rateLimit } from "./project-host.ts";
import { photo, upload } from "./photo.ts";
import { responseText } from "./project-reply.ts";
import { compileShell, windowCase } from "./shell.ts";
import { journal, nonce, rows } from "./tool-scenario.ts";

const conversation = "a";
const access = [...capabilities, "modelCenter"];
const inspect = (client: Peer) => client.rpc<Center>("models.browse", { conversation });
const mini = "gpt-5.4-mini", nano = "gpt-4.1-nano", text = "gpt-4";
const flash = "k3.2-flash", pro = "k3.1-pro";
const role = { type: "role", id: "default" };
const model = { type: "model", id: mini } as const;
const provider = { type: "provider", id: "openai" } as const;
const target = (model: string, effort?: string) => ({ model, effort });

function controls(client: Peer, page: Center, owner = conversation) {
  let revision = page.revision;
  async function change(change: object) {
    const result = await client.rpc<{ applied: boolean; revision: string }>("models.configure",
      { conversation: owner, revision, change, confirm: true });
    expect(result.applied).toBe(true);
    revision = result.revision;
  }
  return {
    set: (owner: object, ...targets: object[]) => change({ action: "fallback", owner, targets }),
    enable: (enabled: boolean) => change({ action: "policy", enabled }),
  };
}

test("M5.2 walk authorized fallback chains and enforce each edge", async () => {
  const authorized = { models: [mini, nano, text, flash], fallback: { [mini]: [nano, text] } };
  const config = "modelRoles:\n  default: openai/gpt-5.4-mini:high\n";
  let success = text;
  await projectHost({ conversation: "", grant: authorized, config, prepare: allowRecovery,
    answer: post => post.model === success ? responseText(nonce()) : rateLimit() },
  async ({ posts, options, restart, grant }) => {
    let client = await attach(options, conversation, access);
    try {
      const page = await inspect(client);
      expect(page.items.find(item => item.id === mini)).toMatchObject({
        allowedFallbacks: [nano, text], providerPattern: "openai/*",
      });
      const change = controls(client, page);
      for (const targets of [[target(flash)], [target(mini)], [target(text), target(text)], [target("unknown")]])
        await expect(change.set(model, ...targets)).rejects.toThrow("invalid_query");
      await expect(change.set({ type: "role", id: "image" }, target(text))).rejects.toThrow("invalid_query");
      await change.set(role, target(text));
      await change.set(provider, target(nano));
      await change.set(model, target(nano), target(text));
      const check = async (expected: string[]) => {
        const before = posts.length;
        const task = await client.wait((await client.submit(nonce())).id);
        expect(posts.slice(before).map(p => p.model)).toEqual(expected);
        expect(task).toMatchObject({ reason: "model_fallback" });
        expect(await client.rpc("models.list", { conversation })).toMatchObject({ model: mini, effort: "high" });
      };
      await check([mini, nano, text]);
      client.close();
      await restart();
      client = await attach(options, conversation, [...access, "usageDashboard"]);
      const cold = await inspect(client);
      expect(cold.chains).toContainEqual({ owner: provider, targets: [target(nano)] });
      expect(cold.chains).toContainEqual({ owner: model, targets: [{ model: nano }, { model: text }] });
      await controls(client, cold).set(model, target(text), target(nano));
      await check([mini, text]);
      // A completed SDK turn advances the conversation revision.
      await controls(client, await inspect(client)).set(model);
      success = nano;
      await check([mini, nano]);
      await controls(client, await inspect(client)).set(provider);
      success = text;
      await check([mini, text]);
      await controls(client, await inspect(client)).enable(false);
      expect((await inspect(client)).fallbackEnabled).toBe(false);
      const before = posts.length;
      const question = nonce();
      const denied = await client.submit(question);
      await client.wait(denied.id, "failed");
      expect(posts.slice(before).map(p => p.model)).toEqual([mini, mini]);
      expect(JSON.stringify(posts[before]!.input)).toContain(question);
      expect(posts[before]!.input).toEqual(posts[before + 1]!.input);
      const failure = rows(options.p).findLast(row => row.message?.role === "assistant")!;
      expect(failure.message).toMatchObject({ stopReason: "error", providerRetries: [{ attempt: 1, status: 429 }] });
      const { parseSessionFile } = await import(options.sdkRoot + "/packages/stats/src/parser.ts");
      const { stats } = await parseSessionFile(journal(options.p));
      expect(stats.filter((r: { entryId: string }) => r.entryId === failure.id)).toHaveLength(1);
      expect(stats).toHaveLength(before + 1);
      expect(await client.rpc("usage.dashboard", { refresh: false })).toMatchObject({
        totalRequests: stats.length, partial: true,
      });
      expect(posts).toHaveLength(before + 2);
      await client.rpc("runs.forget", { id: denied.id });
      await controls(client, await inspect(client)).enable(true);
      await check([mini, text]);
      grant({ ...authorized, limits: { [text]: 1 } });
      const limited = await inspect(client);
      expect(limited.items.find(item => item.id === mini)?.allowedFallbacks).toEqual([nano]);
      expect(limited.chains.flatMap(chain => chain.targets).some(t => t.model === text)).toBe(false);
      await expect(controls(client, limited).set(role, target(text))).rejects.toThrow("invalid_query");
      grant({ models: [mini, nano, text] });
      const revoked = await inspect(client);
      expect(revoked.fallbackEnabled).toBeUndefined();
      expect(revoked.chains).toEqual([]);
      await expect(controls(client, revoked).enable(true)).rejects.toThrow("invalid_query");
    } finally { client.close(); }
  });
}, 180_000);

test("M5.2 follow the active SDK role when fallback primaries share a model and effort", async () => {
  await compileShell();
  const accounts = ["alpha", "beta"].map(id => ({ id, provider: provider.id }));
  const authorized = { accounts: [...accounts, { id: "gamma", provider: "kimi-code" }],
    models: [mini, text, nano, flash], fallback: { [mini]: [text, nano] } };
  const config = "modelRoles:\n  default: openai/gpt-5.4-mini:high\n  reviewer: openai/gpt-5.4-mini:high\ncycleOrder: [default, reviewer]\n";
  await projectHost({ conversation: "", grant: authorized, config, prepare: allowRecovery,
    answer: post => post.model === mini ? rateLimit() : responseText(nonce()) },
  async ({ options, posts, p, grant, restart }) => {
    const [conversation] = await windowCase<[string]>("journey-project-welcome-pin", p.root);
    expect(conversation).toBeTruthy();
    expect(posts).toHaveLength(0);
    const connect = () => attach(options, conversation, [...access, "providers"]);
    let client = await connect();
    try {
      const browse = () => client.rpc<Center>("models.browse", { conversation, kind: "chat" });
      const initial = await browse();
      const reviewer = initial.roles.find(entry => entry.id === "reviewer")!;
      expect(reviewer).toMatchObject({ cycle: 2, quick: { model: mini, effort: "high" } });
      expect(initial.currentRole).toBe(reviewer.id);
      expect(await client.rpc("models.list", { conversation })).toMatchObject({ model: mini, effort: "xhigh" });
      expect(await client.rpc("providers.list", { conversation })).toMatchObject({ provider: provider.id, account: "beta" });
      const edit = controls(client, initial, conversation);
      await edit.set(role, target(text));
      await edit.set({ type: "role", id: reviewer.id }, target(nano));
      const changes = () => rows(p, conversation).filter(row => row.type === "model_change");
      const pin = () => rows(p, conversation).findLast(row => row.type === "credential_pin");
      async function preview() {
        const page = await browse();
        expect(page.currentRole).toBe(reviewer.id);
        return page.items.find(item => item.id === mini)!;
      }
      async function deliver(effort: string) {
        const projected = await preview();
        expect(projected.fallbacks).toEqual([{ model: nano }]);
        const before = posts.length;
        expect(await client.wait((await client.submit(nonce(), conversation)).id)).toMatchObject({ reason: "model_fallback" });
        expect(posts.slice(before).map(post => post.model)).toEqual([mini, ...projected.fallbacks!.map(item => item.model)]);
        expect(posts[before]!.reasoning?.effort).toBe(effort);
        expect(changes().at(-1)).toMatchObject({ role: "fallback", model: "openai/gpt-4.1-nano" });
        expect(await client.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { account: "beta" } });
      }
      await deliver("xhigh");
      expect(changes().at(-2)).toMatchObject({ role: "reviewer", model: "openai/gpt-5.4-mini" });
      await client.rpc("models.choose", { conversation, ...reviewer.quick, role: reviewer.id });
      await client.rpc("providers.choose", { conversation, provider: provider.id, account: "beta" });
      await client.rpc("models.choose", { conversation, model: mini, fromEffort: "high", effort: "low" });
      await deliver("low");
      expect(changes().at(-2)).toMatchObject({ role: "reviewer", model: "openai/gpt-5.4-mini" });
      const identity = pin();
      expect(identity).toMatchObject({ provider: provider.id });
      client.close();
      await restart();
      client = await connect();
      await deliver("low");
      grant({ ...authorized, models: [mini, text] });
      const revoked = await preview();
      expect(revoked.allowedFallbacks).toEqual([text]);
      expect(revoked.fallbacks).toBeUndefined();
      const before = posts.length;
      const run = await client.submit(nonce(), conversation);
      await client.wait(run.id, "failed");
      expect(posts.length).toBeGreaterThan(before);
      expect(posts.slice(before).every(post => post.model === mini)).toBe(true);
      await client.rpc("runs.forget", { id: run.id });
      grant({ ...authorized, accounts: [accounts[0]!] });
      const count = posts.length;
      await expect(client.submit(nonce(), conversation)).rejects.toThrow("not_configured");
      expect(posts).toHaveLength(count);
      expect(pin()).toEqual(identity);
    } finally { client.close(); }
  });
}, 90_000);

const pictureConfig = "modelRoles:\n  default: openai/gpt-5.4-mini:high\nimages:\n  noAutoResize: true\n";

test("M5.2 retain image input across authorized fallback turns", async () => {
  const grant = { models: [mini, text, nano], fallback: { [mini]: [text, nano] } };
  let limited = false;
  await projectHost({ conversation: "", grant, config: pictureConfig, prepare: allowRecovery,
    answer: post => limited && post.model === mini ? rateLimit() : responseText(nonce()) },
  async ({ options, posts }) => {
    const client = await attach(options, conversation, access);
    async function picture() {
      const part = upload(photo(32), conversation, nonce());
      await client.rpc("attachments.put", part);
      const run = await client.rpc<{ id: string }>("runs.submit",
        { conversation, request: part.request, text: nonce(), images: [part.sha256] });
      const block = expect.objectContaining({ type: "input_image", image_url: "data:image/png;base64," + part.data });
      return { id: run.id, user: expect.objectContaining({ role: "user", content: expect.arrayContaining([block]) }) };
    }
    try {
      await controls(client, await inspect(client)).set(model, target(text), target(nano));
      await client.wait((await client.submit(nonce())).id);
      limited = true;
      const image = await picture();
      expect(await client.wait(image.id)).toMatchObject({ reason: "model_fallback" });
      expect(posts.map(post => post.model)).toEqual([mini, mini, nano]);
      for (const post of posts.slice(1)) expect(post.input).toContainEqual(image.user);
      await client.wait((await client.submit(nonce())).id);
      expect(posts.slice(3).map(post => post.model)).toEqual([mini, text]);
      // A successful primary keeps its session. Its image filter must expire too.
      limited = false;
      await client.wait((await picture()).id);
      limited = true;
      await client.wait((await client.submit(nonce())).id);
      expect(posts.slice(5).map(post => post.model)).toEqual([mini, mini, text]);
      const page = await inspect(client);
      expect(page.chains).toContainEqual({ owner: model, targets: [{ model: text }, { model: nano }] });
      await controls(client, page).set(model, target(text));
      const before = posts.length, blocked = await picture();
      await client.wait(blocked.id, "failed");
      expect(posts.length).toBeGreaterThan(before);
      for (const post of posts.slice(before)) {
        expect(post.model).toBe(mini);
        expect(post.input).toContainEqual(blocked.user);
      }
    } finally { client.close(); }
  });
}, 60_000);

async function steerImage(peer: Peer) {
  const part = upload(photo(32), conversation, nonce()), suggestion = nonce();
  await peer.rpc("attachments.put", part);
  await peer.rpc("queue.add", { conversation, request: part.request, text: suggestion, images: [part.sha256], mode: "steer" });
  const child = await peer.rpc<{ id: string }>("runs.lookup", { request: part.request });
  return { child, suggestion, part };
}

test("M5.2 check image steering against the active fallback model", async () => {
  const grant = { models: [mini, text], fallback: { [mini]: [text] } };
  const hold = Promise.withResolvers<void>();
  await projectHost({ grant, config: pictureConfig, prepare: allowRecovery,
    answer: async post => {
      if (post.model === mini) return rateLimit();
      await hold.promise;
      return responseText(nonce());
    } },
  async ({ peer, posts, p }) => {
    try {
      const owner = await peer.submit(nonce());
      await until(() => posts.length === 2, 15000, "text fallback on the wire");
      expect(posts[1]?.model).toBe(text);
      const { child, suggestion } = await steerImage(peer);
      hold.resolve();
      expect(await peer.wait(owner.id)).toMatchObject({ reason: "model_fallback" });
      expect(posts.map(post => post.model)).toEqual([mini, text]);
      expect(await peer.wait(child.id, "failed")).toMatchObject({ reason: "input_unavailable" });
      expect(JSON.stringify(rows(p))).not.toContain(suggestion);
      expect(peer.frames.some(f => f.params?.id === child.id && f.params?.reason === "steer_queued")).toBe(false);
    } finally { hold.resolve(); }
  });
}, 60_000);

test("M5.2 keep a queued image when the primary returns a rate limit", async () => {
  const grant = { models: [mini, text, nano], fallback: { [mini]: [text, nano] } };
  const hold = Promise.withResolvers<void>();
  await projectHost({ grant, config: pictureConfig, prepare: allowRecovery,
    answer: async post => {
      if (post.model === mini) { await hold.promise; return rateLimit(); }
      return responseText(nonce());
    } },
  async ({ peer, posts, p, restart }) => {
    try {
      const owner = await peer.submit(nonce());
      await until(() => posts.length === 1, 15000, "primary on the wire");
      const { child, suggestion, part } = await steerImage(peer);
      await peer.event("run.changed", f => f.params?.id === child.id && f.params?.reason === "steer_queued");
      hold.resolve();
      expect(await peer.wait(owner.id)).toMatchObject({ reason: "model_fallback" });
      await peer.wait(child.id);
      expect(posts.map(p => [p.model, JSON.stringify(p.input).includes(suggestion), JSON.stringify(p.input).includes(part.data)]))
        .toEqual([[mini, false, false], [nano, true, true]]);
      const users = rows(p).filter(row => row.message?.role === "user");
      expect(users).toHaveLength(2);
      expect(users[1]?.message).toMatchObject({ steering: true });
      expect(users[1]?.message?.content).toContainEqual(expect.objectContaining({
        type: "image", data: expect.stringContaining(part.sha256),
      }));
      const reopened = await restart();
      for (const id of [owner.id, child.id]) expect((await reopened.get(id)).state).toBe("completed");
      expect(posts).toHaveLength(2);
    } finally { hold.resolve(); }
  });
}, 60_000);

test("M5.2 preserve fallback effort and refuse invalid recovery", async () => {
  const grant = { models: [flash, pro], fallback: { [flash]: [pro] } };
  const owner = { type: "model", id: flash } as const;
  let broken = false;
  await projectHost({ grant, conversation: "", prepare: allowRecovery,
    answer: post => broken ? errorReply("invalid_request_error", nonce(), 400) :
      post.model === pro ? streamReply(nonce()) : rateLimit() },
  async ({ options, posts }) => {
    const client = await attach(options, conversation, access);
    try {
      const change = controls(client, await inspect(client));
      for (const level of ["auto", "xhigh"])
        await expect(change.set(owner, target(pro, level))).rejects.toThrow("invalid_query");
      await change.set(owner, target(pro, "low"), target(pro, "max"));
      const saved = await inspect(client);
      expect(saved.chains).toContainEqual({ owner, targets: [target(pro, "low"), target(pro, "max")] });
      await client.wait((await client.submit(nonce())).id);
      expect(posts.map(p => [p.model, p.output_config?.effort])).toEqual([[flash, "high"], [pro, "low"]]);
      await controls(client, await inspect(client)).set(owner, target(pro));
      await client.wait((await client.submit(nonce())).id);
      expect(posts.at(-1)).toMatchObject({ model: pro, output_config: { effort: "high" } });
      broken = true;
      const before = posts.length;
      expect(await client.wait((await client.submit(nonce())).id, "uncertain"))
        .toMatchObject({ reason: "unconfirmed_turn" });
      expect(posts.slice(before).map(p => p.model)).toEqual([flash]);
    } finally { client.close(); }
  });
}, 60_000);
