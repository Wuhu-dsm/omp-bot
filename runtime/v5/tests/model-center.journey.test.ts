import { expect, test } from "bun:test";
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nonce } from "./tool-scenario.ts";
import { attach, preloadSdk, streamReply } from "./host.ts";
import { withoutRunner } from "./parity.ts";
import { allowRecovery, capabilities, projectHost, rateLimitWithReset } from "./project-host.ts";
import { alive, until, type Peer } from "./fixture.ts";
import type { Center } from "../model-center.ts";

const conversation = "a";
const access = [...capabilities, "modelCenter"];
const inspect = (client: Peer, filter: object = {}) => client.rpc<Center>("models.browse", { conversation, ...filter });

test("M5.2 inspect SDK role assignments browser filters and frontier data", async () => {
  const config = "modelRoles:\n  default: kimi-code/k3.1-pro:max\n  slow: kimi-code/k3.1-pro:high\n" +
    "enabledModels: [kimi-code/k3.1-pro, kimi-code/k3.2-flash, openai/gpt-5.4-mini, openai/gpt-4.1-nano, openai/gpt-4]\n";
  const workspace = "workspace/.omp/config.yml";
  const files = { [workspace]: "tier:\n  openai: flex\nmodelPresets:\n  Ops:\n    modelRoles:\n      slow: kimi-code/k3.1-pro\n" };
  await projectHost({ conversation: "", files, before(options) {
    options.sdkRoot = preloadSdk(options, `
      import { appendFileSync } from "node:fs";
      if (process.argv.includes("--catalog"))
        appendFileSync(process.env.TMPDIR + "/catalog-starts", process.pid + "\\n");
    `);
  }, config }, async ({ p, options, peer, posts }) => {
    await expect(inspect(peer)).rejects.toThrow("capability_required");
    const client = await attach(options, conversation, access);
    try {
      await withoutRunner(p, async () => {
        const starts = () => readFileSync(join(p.temp, "catalog-starts"), "utf8").trim().split("\n").map(Number);
        const directory = await inspect(client);
        const readers = starts();
        expect(readers).toHaveLength(1);
        expect(alive(readers[0]!)).toBeTrue();
        expect(directory.kinds).toContain("image");
        expect(directory.presets).toEqual(["Ops"]);
        expect(directory.deletable).toEqual([]);
        expect((await inspect(client, { role: "reviewer" })).items.length).toBeGreaterThan(0);
        await expect(configure(client, directory.revision, { action: "delete", preset: "Ops" }))
          .rejects.toThrow("invalid_query");
        expect(directory.kinds).toContain("chat");
        expect(directory.roles.filter(r => r.section === "chat")).toHaveLength(11);
        expect(directory.roles.filter(r => r.section === "kind")).toHaveLength(5);
        expect(directory.roles.find(r => r.id === "default")).toMatchObject({
          selector: "kimi-code/k3.1-pro", effort: "max", cycle: 2, automatic: false,
        });
        expect(directory.roles.find(r => r.id === "advisor")?.automatic).toBe(true);
        expect(directory.items).toHaveLength(5);
        const current = directory.items.find(i => i.selector === "kimi-code/k3.1-pro")!;
        expect(current).toMatchObject({
          provider: "kimi-code", id: "kimi-code/k3.1-pro", context: 1048576, kind: "chat", maximum: 131072,
          compact: 690000, vision: true, intelligence: 43, speed: 33, cost: { input: 2, output: 10, cacheRead: 0.2 },
        });
        expect(current.providerTitle).toBe("Kimi Code (China)");
        expect(current.accepted).toContain("default");
        expect(current.accepted).toContain("judge");
        expect(current.accepted).not.toContain("image");
        expect(current.accepted).not.toContain("reviewer");
        expect(current.levels).toEqual(["auto", "low", "high", "max"]);
        expect(current.clamped).toEqual({ off: "low", medium: "low", xhigh: "high" });
        const other = await inspect(client, { provider: "openai" });
        expect(other.items.every(i => i.providerTitle === "OpenAI")).toBeTrue();
        expect(other.items.find(i => i.id === "openai/gpt-5.4-mini")).toMatchObject({
          levels: ["auto", "off", "low", "medium", "high", "xhigh"], clamped: { max: "xhigh" },
        });
        expect(other.items.find(i => i.id === "openai/gpt-5.4-mini")?.tier).toBe("flex");
        const frozen = other.items.find(i => i.id === "openai/gpt-4.1-nano")!;
        expect(frozen.levels).toEqual([]);
        expect(frozen.clamped).toBeUndefined();
        expect(frozen.defaultLevel).toBeUndefined();
        expect(directory.items.find(i => i.id === "kimi-code/k3.2-flash")?.speed).toBeUndefined();
        expect(directory.items.find(i => i.id === "openai/gpt-4")?.intelligence).toBeUndefined();
        expect(directory.points).toContainEqual(expect.objectContaining({ price: 4, intelligence: 43,
          selector: "kimi-code/k3.1-pro" }));
        expect(directory.points.every(p => p.selector.startsWith("kimi-code/"))).toBe(true);
        expect(directory.recent).toBeGreaterThan(0);
        expect((await inspect(client, { kind: "image" })).items).toEqual([]);
        expect((await inspect(client, { role: "image" })).items).toEqual([]);
        expect((await inspect(client, { provider: "openai", query: "nano" })).items.map(i => i.id))
          .toEqual(["openai/gpt-4.1-nano"]);
        const ranked = await inspect(client, { kind: "chat", query: "gpt-4" });
        expect(ranked.items[0]?.id).toBe("openai/gpt-4");
        expect(ranked.items.slice(1).map(row => row.id)).toContain("openai/gpt-4.1-nano");
        const match = await inspect(client, { provider: "kimi-code", role: "slow", query: "pro" });
        expect(match.items.map(i => i.id)).toEqual(["kimi-code/k3.1-pro"]);
        expect(match.points).toHaveLength(1);
        expect(JSON.stringify(directory)).not.toMatch(/authorization|\\.omp|\/Users\/|Bearer |placeholder/);
        // The SDK keeps the workspace value until that layer is removed.
        appendFileSync(join(p.agent, "config.yml"), "\ntier:\n  openai: priority\n");
        const scoped = await inspect(client, { provider: "openai" });
        expect(scoped.items.find(i => i.id === "openai/gpt-5.4-mini")?.tier).toBe("flex");
        unlinkSync(join(p.root, workspace));
        const enabled = await inspect(client, { provider: "openai" });
        expect(enabled.items.find(i => i.id === "openai/gpt-4.1-nano")?.tier).toBe("priority");
        const settings = join(p.agent, "config.yml");
        writeFileSync(settings, readFileSync(settings, "utf8").replace(
          /^enabledModels: .*$/m, "enabledModels: [kimi-code/k3.1-pro]"));
        const limited = await inspect(client);
        expect(limited.items.map(i => i.id)).toEqual(["kimi-code/k3.1-pro"]);
        expect(limited.points.map(p => p.selector)).toEqual(["kimi-code/k3.1-pro"]);
        expect(starts()).toEqual(readers);
        expect(posts).toHaveLength(0);
        peer.close();
        expect((await inspect(client)).items).toEqual(limited.items);
        client.close();
        await until(() => !alive(readers[0]!), 4000, "catalog release");
      });
    } finally { client.close(); }
  });
});

const configure = async (client: Peer, revision: string, change: object, confirm = true) => {
  const result = await client.rpc<{ applied: boolean; revision: string }>("models.configure",
    { conversation, revision, change, confirm, scope: "desktop" });
  expect(result.applied).toBe(confirm);
  expect(revision === result.revision).toBe(!confirm);
  return result.revision;
};
const flash = "kimi-code/k3.2-flash", pro = "kimi-code/k3.1-pro";

test("M5.2 apply session scoped role cycles and saved presets through the SDK", async () => {
  const workspace = "workspace/.omp/config.yml";
  const workspaceSettings = "steeringTarget: aside\n";
  await projectHost({ conversation: "", files: { [workspace]: workspaceSettings } },
    async ({ p, options, posts, restart }) => {
    let client = await attach(options, conversation, access);
    const reader = await attach(options, undefined, access);
    try {
      const start = await inspect(client);
      expect(start.writable).toBeTrue();
      expect((await inspect(reader)).writable).toBeFalse();
      const primary = { action: "assign", role: "default", model: flash, effort: "low" };
      const review = { action: "assign", role: "reviewer", model: pro, effort: "high" };
      await expect(configure(reader, start.revision, review)).rejects.toThrow("read_only");
      const same = await configure(client, start.revision, review, false);
      expect((await inspect(client)).roles.some(r => r.id === "reviewer")).toBe(false);
      let rev = await configure(client, same, primary);
      await expect(configure(client, start.revision, review)).rejects.toThrow("stale_version");
      for (const change of [{ ...review, role: "image" }, { ...review, role: "3abc" },
        { ...review, model: "missing" }, { action: "order", roles: ["missing"] },
        { action: "use", preset: "absent" }])
        await expect(configure(client, rev, change)).rejects.toThrow("invalid_query");
      rev = await configure(client, rev, review);
      rev = await configure(client, rev, { action: "order", roles: ["default", "reviewer"] });
      rev = await configure(client, rev, { action: "save", preset: "Team" });
      rev = await configure(client, rev, { ...primary, model: pro });
      expect(await client.rpc("models.list")).toMatchObject({ model: pro });
      rev = await configure(client, rev, { action: "use", preset: "Team" });
      const changed = await inspect(client);
      expect(changed).toMatchObject({ active: "Team", presets: ["Team"], deletable: ["Team"], revision: rev });
      expect(changed.roles.find(r => r.id === "reviewer")).toMatchObject({
        cycle: 2, automatic: false, selector: "kimi-code/k3.1-pro", effort: "high",
      });
      expect(await client.rpc("models.list")).toMatchObject({ model: flash, effort: "low" });
      expect(posts).toHaveLength(0);
      const deliver = async () => client.wait((await client.submit(nonce())).id);
      await deliver();
      const cycle = (direction: string) => client.rpc("models.cycle", { conversation, direction });
      expect(await cycle("forward")).toMatchObject({ model: pro, effort: "high" });
      await deliver();
      client.close(); reader.close();
      await restart();
      client = await attach(options, conversation, access);
      expect(await client.rpc("models.list", { conversation })).toMatchObject({ model: pro, effort: "high" });
      expect(await cycle("backward")).toMatchObject({ model: flash, effort: "low" });
      await deliver();
      expect(posts.map(p => [p.model, p.output_config?.effort])).toEqual([["k3.2-flash", "low"], ["k3.1-pro", "high"], ["k3.2-flash", "low"]]);
      const valid = (await inspect(client)).revision;
      await expect(configure(client, valid, { action: "delete", preset: "unknown" })).rejects.toThrow("invalid_query");
      await configure(client, valid, { action: "delete", preset: "Team" });
      const after = await inspect(client);
      expect(after.presets).toBeEmpty();
      expect(after.deletable).toEqual([]);
      expect(after.active).toBeUndefined();
      expect(await client.rpc("models.list")).toMatchObject({ model: pro });
      const settings = Bun.YAML.parse(readFileSync(join(p.agent, "config.yml"), "utf8"));
      expect(settings).toMatchObject({
        modelRoles: { default: "kimi-code/k3.1-pro:low", reviewer: "kimi-code/k3.1-pro:high" },
        cycleOrder: ["default", "reviewer"],
      });
      expect(readFileSync(join(p.root, workspace), "utf8")).toBe(workspaceSettings);
    } finally { reader.close(); client.close(); }
  });
});

test("M5.2 edit SDK fallback chains with current session revisions", async () => {
  await projectHost({ conversation: "", prepare: p => allowRecovery(p, { [flash]: [pro] }),
    answer: post => post.model === "k3.1-pro" ? streamReply(nonce()) : rateLimitWithReset() },
  async ({ options, posts }) => {
    const client = await attach(options, conversation, access);
    try {
      const owner = { type: "model", id: flash };
      const route = { action: "fallback", owner, targets: [{ model: pro }] };
      const revision = (await inspect(client)).revision;
      await expect(configure(client, revision, { ...route, targets: [{ model: flash }] })).rejects.toThrow("invalid_query");
      const next = await configure(client, revision, { ...route, targets: [] });
      const disabled = (await inspect(client)).items.find(i => i.id === flash);
      expect(disabled?.fallbacks).toBeUndefined();
      const refused = await client.submit(nonce());
      expect(await client.wait(refused.id, "uncertain")).toMatchObject({ reason: "unconfirmed_turn" });
      expect(posts.length).toBeGreaterThan(0);
      expect(posts.every(post => post.model === "k3.2-flash")).toBe(true);
      const review = await client.rpc<{ token: string }>("runs.review", { id: refused.id });
      await client.rpc("runs.resolve", { id: refused.id, request: nonce(), token: review.token, action: "abandon" });
      const n = posts.length;
      // The failed turn created a session binding. Its pre-turn revision
      // cannot authorize editing the fallback chain in the new session.
      await expect(configure(client, next, route)).rejects.toThrow("stale_version");
      const afterTurn = await inspect(client);
      expect(afterTurn.items.find(i => i.id === flash)?.fallbacks).toBeUndefined();
      await configure(client, afterTurn.revision, route);
      expect((await inspect(client)).items.find(i => i.id === flash)?.fallbacks).toEqual([{ model: pro }]);
      await client.wait((await client.submit(nonce())).id);
      expect(posts.slice(n).map(post => post.model)).toEqual(["k3.2-flash", "k3.1-pro"]);
      expect(posts).toHaveLength(n + 2);
    } finally { client.close(); }
  });
});
