import { expect, test } from "bun:test";
import authorization from "../authorizations.json";
import { attach, modelReply } from "./host.ts";
import { capabilities, projectHost } from "./project-host.ts";
import { readSessions } from "./session-pair.ts";
import { nonce } from "./tool-scenario.ts";
import { withoutRunner } from "./parity.ts";
import type { Peer } from "./fixture.ts";

const conversation = "a", provider = "kimi-code";
const grants = ["alpha", "beta"].map(id => ({ provider, id }));
const access = [...capabilities, "providers"];
type Directory = { provider?: string; account?: string; providers: { id: string; accounts: object[] }[] };
const inspect = (peer: Peer) => peer.rpc<Directory>("providers.list", { conversation });
const choose = (peer: Peer, account?: string) => peer.rpc<Directory>("providers.choose",
  { conversation, provider, account });

test("M5.1 persist the serving SDK identity and stop on revocation", async () => {
  await projectHost({ conversation: "" }, async ({ peer, options, p, posts, grant, restart }) => {
    grant({ accounts: [...grants, { provider, id: "inactive", expiresAt: 1 }] });
    await expect(inspect(peer)).rejects.toThrow("capability_required");
    let client = await attach(options, conversation, access);
    const other = await attach(options, undefined, access);
    try {
      await withoutRunner(p, async () => {
        const directory = await inspect(client);
        const source = directory.providers.find(item => item.id === provider);
        expect(source).toMatchObject({ method: "accounts", origin: "https://api.kimi.com" });
        expect(source?.accounts).toEqual([
          { id: "alpha", state: "available" }, { id: "beta", state: "available" },
          { id: "inactive", state: "expired", expiresAt: 1 },
        ]);
        expect(JSON.stringify(directory)).not.toMatch(/access|refresh|authorization|credentialId|placeholder|bearer/i);
        await expect(choose(other, "alpha")).rejects.toThrow("read_only");
        await expect(choose(client, "inactive")).rejects.toThrow("not_configured");
        await expect(client.rpc("providers.choose", { conversation, provider: "openai", account: "beta" }))
          .rejects.toThrow("not_configured");
        expect(await choose(client, "beta")).toMatchObject({ provider, account: "beta" });
      });
      const deliver = async (id: string) => {
        await client.wait((await client.submit(nonce())).id);
        const rows = readSessions(p)[0]!.rows;
        const pin = rows.findLast(r => r.type === "credential_pin");
        expect(pin).toMatchObject({ provider, hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
        const snapshot = await client.rpc("sessions.snapshot", { conversation });
        expect(snapshot).toMatchObject({ usage: { account: id } });
        expect(JSON.stringify(rows)).not.toMatch(/isolated-placeholder|access_token|refresh_token|Bearer /i);
        return pin;
      };
      const first = await deliver("beta");
      client.close();
      other.close();
      await restart();
      client = await attach(options, conversation, access);
      expect(await inspect(client)).toMatchObject({ provider, account: "beta" });
      expect(await deliver("beta")).toEqual(first);
      grant({ accounts: [grants[0]!] });
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(posts).toHaveLength(2);
      expect(await choose(client, "alpha")).toMatchObject({ provider, account: "alpha" });
      expect(await deliver("alpha")).not.toEqual(first);
      expect((await choose(client)).account).toBeUndefined();
      await deliver("alpha");
      expect(posts).toHaveLength(4);
      expect(JSON.stringify(posts)).not.toMatch(/alpha|beta|isolated-placeholder|access_token|refresh_token/);
    } finally { other.close(); client.close(); }
  });
});

test("M5.1 expire cached grants before accepting any new work", async () => {
  await projectHost({ conversation: "" }, async ({ p, options, grant, posts }) => {
    const client = await attach(options, conversation, access);
    try {
      const expiresAt = Date.now() + 5000;
      grant({ accounts: [{ provider, id: "short", expiresAt }] });
      await withoutRunner(p, async () => {
        expect(await choose(client, "short")).toMatchObject({ account: "short" });
        expect((await client.rpc<{ items: unknown[] }>("models.list")).items.length).toBeGreaterThan(0);
        await Bun.sleep(Math.max(0, expiresAt - Date.now() + 1));
        expect((await inspect(client)).providers.find(item => item.id === provider)?.accounts)
          .toEqual([{ id: "short", state: "expired", expiresAt }]);
        expect((await client.rpc<{ items: unknown[] }>("models.list")).items).toEqual([]);
        await expect(client.submit(nonce())).rejects.toThrow("not_configured");
        expect(posts).toHaveLength(0);
      });
    } finally { client.close(); }
  });
});

const target = authorization.providers.find(item => item.models.length >= 2)!;
const [first, next] = target.models as [string, string];
const primary = { provider: target.id, id: "fixed" }, secondary = { provider: target.id, id: "other" };
const paired = { accounts: [primary, secondary], models: [first, next] };
const scenario = { conversation: "", grant: paired, answer: (post: { model?: string }) => modelReply(post.model, nonce()) };
const pin = (peer: Peer, account?: string) =>
  peer.rpc<Directory>("providers.choose", { conversation, provider: target.id, account, model: first });

async function serve(peer: Peer, model: string, account: string) {
  const text = nonce(), request = crypto.randomUUID();
  const { id } = await peer.submit(text, conversation, request);
  const result = await peer.wait(id);
  expect(result).toMatchObject({ model });
  expect(await peer.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { model, account } });
  return { id, text, request };
}

test("M5.1 block a replacement account when its pinned model is withdrawn", async () => {
  await projectHost(scenario, async ({ options, grant, restart, posts, p }) => {
    let client = await attach(options, conversation, access);
    try {
      expect(await pin(client, primary.id)).toMatchObject({ account: primary.id });
      const original = await serve(client, first, primary.id);
      grant({ models: [next], accounts: [secondary] });
      expect(await client.submit(original.text, conversation, original.request)).toMatchObject({ id: original.id, duplicate: true });
      await expect(client.rpc("runs.submit", { text: original.text, conversation, model: next, request: original.request }))
        .rejects.toThrow("request_conflict");
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      await expect(client.rpc("runs.submit", { text: nonce(), conversation, model: next, request: crypto.randomUUID() }))
        .rejects.toThrow("not_configured");
      expect(await client.rpc("models.choose", { conversation, model: next })).toMatchObject({ model: next });
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      client.close();
      await restart();
      client = await attach(options, conversation, access);
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(posts.map(post => post.model)).toEqual([first]);
      expect(await client.rpc("providers.choose", { conversation, provider: target.id })).not.toHaveProperty("account");
      await serve(client, next, secondary.id);
      expect(posts.map(post => post.model)).toEqual([first, next]);
      expect(readSessions(p)[0]!.rows.filter(row => row.message?.role === "assistant").map(row => row.message?.model))
        .toEqual([first, next]);
    } finally { client.close(); }
  });
}, 60000);

test("M5.1 retain the authorized pin across withdrawn models and a role edit", async () => {
  await projectHost(scenario, async ({ options, grant, restart, posts, p }) => {
    let client = await attach(options, conversation, [...access, "modelCenter"]);
    try {
      expect(await pin(client, primary.id)).toMatchObject({ account: primary.id });
      grant({ ...paired, models: [next] });
      await expect(client.rpc("runs.submit", { text: nonce(), conversation, model: next, request: crypto.randomUUID() }))
        .rejects.toThrow("not_configured");
      expect(posts).toHaveLength(0);
      await client.rpc("models.choose", { conversation, model: next });
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      await serve(client, next, primary.id);
      grant({ ...paired, models: [first] });
      const { revision } = await client.rpc<{ revision: string }>("models.browse", { conversation, role: "default" });
      await client.rpc("models.configure", { conversation, revision, scope: "session", confirm: true,
        change: { action: "assign", role: "default", model: first } });
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      await serve(client, first, primary.id);
      client.close();
      await restart();
      client = await attach(options, conversation, access);
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      expect(posts.map(post => post.model)).toEqual([next, first]);
      expect(readSessions(p)[0]!.rows.some(row => row.type === "credential_pin")).toBe(true);
    } finally { client.close(); }
  });
}, 60000);

test("M5.1 keep the provider pin when resetting only the model", async () => {
  await projectHost(scenario, async ({ options, grant, posts, restart }) => {
    let client = await attach(options, conversation, access);
    const reset = async () => {
      await client.rpc("models.choose", { conversation, model: next });
      expect(await client.rpc("models.reset", { conversation })).toMatchObject({ model: first });
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
    };
    try {
      await pin(client, primary.id);
      await reset();
      await serve(client, first, primary.id);
      grant({ ...paired, accounts: [secondary] });
      await reset();
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      client.close();
      await restart();
      client = await attach(options, conversation, access);
      expect(await inspect(client)).toMatchObject({ provider: target.id, account: primary.id });
      await expect(client.submit(nonce())).rejects.toThrow("not_configured");
      expect(posts.map(post => post.model)).toEqual([first]);
      expect(await pin(client)).not.toHaveProperty("account");
      await serve(client, first, secondary.id);
      expect(posts.map(post => post.model)).toEqual([first, first]);
    } finally { client.close(); }
  });
}, 60000);
