import { beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { admittedSelection } from "@omp-bot/omp-adapter/history";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, heldReply, streamReply } from "./host.ts";
import { capabilities, projectHost } from "./project-host.ts";
import { responseText } from "./project-reply.ts";
import { withoutRunner } from "./parity.ts";
import { until, type Peer } from "./fixture.ts";
import type { Center } from "../model-center.ts";
import type { Catalog, ToolSnapshot } from "../protocol.ts";
import { compareRuns, laneRun, twins, type Body, type Live, type Step } from "./project-pair.ts";
import { compileShell } from "./shell.ts";
import { nonce } from "./tool-scenario.ts";
import { readSessions } from "./session-pair.ts";

beforeAll(compileShell, 360000);

const flash = "kimi-code/k3.2-flash";
const pro = "kimi-code/k3.1-pro";
const wire = (selector: string) => selector.slice(selector.indexOf("/") + 1);
const conversation = "a";
const catalog = (peer: Peer) => peer.rpc<Catalog>("models.list", { conversation });
const select = (peer: Peer, model: string, effort?: string) =>
  peer.rpc<Catalog>("models.choose", { conversation, model, effort });
type Inventory = {
  automatic: boolean; roleSource: string; preset?: string;
  settings: { id: string; source: string; consumer: string; reload: string }[];
};
const inventory = (peer: Peer) => peer.rpc<Inventory>("settings.list");
const turn = (effort?: string, model?: string): Step => ({ prompt: "q" + nonce(), reply: "a" + nonce(), model, effort });

function kimi(run: Live, model: string, efforts: string[]) {
  expect(run.requests.map(({ body }) => body.output_config?.effort)).toEqual(efforts);
  expect(run.rows.filter(row => row.message?.role === "assistant").map(row => [row.message?.provider, row.message?.model]))
    .toEqual(efforts.map(() => ["kimi-code", wire(model)]));
  for (const { source, body } of run.requests) {
    expect(source).toBe("https://api.kimi.com/coding/v1/messages");
    expect(body.model).toBe(wire(model));
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.stream).toBe(true);
  }
}

test("resolve conflicting isolated project and session settings after removal", async () => {
  const config = "steeringTarget: aside\nmodelRoles:\n  default: kimi-code/k3.1-pro:low\n";
  const path = "workspace/.omp/config.yml";
  const project = "steeringTarget: steer\nmodelRoles:\n  default: kimi-code/k3.2-flash:max\ntools:\n  approvalMode: yolo\n";
  const files = { [path]: project };
  const source = async (peer: Peer, origin: string, model: string, effort: string, automatic: boolean) => {
    const current = await inventory(peer);
    expect(current.settings.find(s => s.id === "steeringTarget")).toMatchObject({
      source: origin, consumer: "aside", reload: "next",
    });
    expect(current.roleSource).toBe(origin);
    expect(current.automatic).toBe(automatic);
    expect(await peer.rpc("asides.list")).toMatchObject({ automatic });
    expect(await catalog(peer)).toMatchObject({ model, effort, source: origin });
  };
  await projectHost({ config, files }, async ({ peer, p, posts, restart, options }) => {
    await withoutRunner(p, async () => {
      await source(peer, "project", flash, "max", false);
      expect((await inventory(peer)).settings.find(s => s.id === "tools.approvalMode"))
        .toMatchObject({ source: "project", consumer: "session" });
      expect(await select(peer, flash, "low")).toMatchObject({ model: flash, effort: "low", source: "session" });
    });
    const resumed = await restart();
    expect(await catalog(resumed)).toMatchObject({ model: flash, effort: "low", source: "session" });
    const reader = await attach(options, undefined, capabilities);
    try {
      await expect(reader.rpc("models.reset", { conversation })).rejects.toThrow("read_only");
    } finally { reader.close(); }
    await resumed.wait((await resumed.submit(nonce())).id);
    expect(posts[0]?.output_config?.effort).toBe("low");
    await resumed.rpc("models.reset", { conversation });
    await source(resumed, "project", flash, "max", false);
    unlinkSync(join(p.root, path));
    await source(resumed, "global", pro, "low", true);
    await resumed.wait((await resumed.submit(nonce())).id);
    expect(posts[1]).toMatchObject({ model: wire(pro), output_config: { effort: "low" } });
    unlinkSync(join(p.agent, "config.yml"));
    const sdkDefault = await catalog(resumed);
    expect(sdkDefault.model).toMatch(/^kimi-code\//);
    expect(sdkDefault.source).toBe("default");
    await resumed.wait((await resumed.submit(nonce())).id);
    expect(posts[2]?.model).toBe(wire(sdkDefault.model));
    expect(posts).toHaveLength(3);
  });
  const pairs = [
    await twins({ config, files, roleModel: wire(flash), steps: [turn(), turn("low")] }),
    await twins({ config, roleModel: wire(pro), steps: [turn()] }),
    await twins({ steps: [turn()] }),
  ];
  for (const [index, pair] of pairs.entries()) for (const run of pair) {
    kimi(run, index === 1 ? pro : flash, [["max", "low"], ["low"], ["high"]][index]!);
  }
  expect(compareRuns("M3.0.2-02", pairs).requests).toHaveLength(4);
}, 90000);

async function disabledProviders() {
  const marker = nonce(), alternative = "openai/gpt-4.1-nano";
  const release = Promise.withResolvers<void>();
  await projectHost({
    files: { "workspace/.omp/config.yml": "contextFiles:\n  extra: [TEAM.md]\n", "workspace/TEAM.md": marker },
    config: "enabledModels: [" + [flash, alternative].join(", ") + "]\n",
    answer: (post, index) => post.model === wire(alternative) ? responseText(nonce()) :
      index ? streamReply(nonce()) : heldReply("before", "after", () => release.promise),
  }, async ({ peer, posts, p }) => {
    const file = join(p.agent, "config.yml"), original = readFileSync(file, "utf8");
    const request = nonce();
    try {
      const owner = await peer.submit(nonce());
      await peer.event("message.delta");
      expect(JSON.stringify(posts[0]!.system)).toContain(marker);
      await peer.rpc("queue.add", { conversation, request, text: nonce(), mode: "followUp", model: flash });
      const queued = await peer.rpc<{ id: string }>("runs.lookup", { request });
      writeFileSync(file, original + "\ndisabledProviders: [kimi-code, custom-context]\n");
      const { items } = await catalog(peer);
      expect(items.map(m => m.id)).toEqual([alternative]);
      expect((await inventory(peer)).settings.find(s => s.id === "disabledProviders"))
        .toMatchObject({ source: "global", consumer: "session", reload: "next" });
      const invalid = { conversation, request: nonce(), text: nonce(), model: flash };
      await expect(peer.rpc("runs.submit", invalid)).rejects.toThrow("not_configured");
      expect(await peer.rpc("runs.lookup", { request: invalid.request })).toBeNull();
      release.resolve();
      await peer.wait(owner.id);
      expect(await peer.wait(queued.id, "failed")).toMatchObject({ reason: "not_configured" });
      expect(posts).toHaveLength(1);
      await select(peer, alternative);
      await peer.wait((await peer.submit(nonce())).id);
      expect(posts[1]!.model).toBe(wire(alternative));
      expect(JSON.stringify(posts[1])).toContain(marker);
      writeFileSync(file, original);
      expect((await catalog(peer)).items.map(m => m.id)).toEqual([flash, alternative]);
      await select(peer, flash);
      await peer.wait((await peer.submit(nonce())).id);
      expect(posts.map(p => p.model)).toEqual([flash, alternative, flash].map(wire));
      expect(JSON.stringify(posts[2]!.system)).toContain(marker);
    } finally { release.resolve(); }
  });
}

test("M5.2 require negotiated registry identities before accepting project selections", async () => {
  const response = Promise.withResolvers<Response>();
  await projectHost({ answer: () => response.promise },
    async ({ options, peer, sources, posts }) => {
      const current = await catalog(peer);
      const target = current.items.find(m => m.id === pro)!;
      const unnegotiated = await attach(options, "plain", ["desktop", "queue"]);
      try {
        await expect(unnegotiated.rpc("models.list")).rejects.toThrow("capability_required");
        for (const [method, extra] of [["runs.submit", { model: pro }], ["runs.submit", { effort: "low" }],
          ["queue.add", { mode: "followUp", model: pro }]] as const) {
          const request = nonce();
          await expect(unnegotiated.rpc(method, { request, conversation: "plain", text: nonce(), ...extra }))
            .rejects.toThrow("capability_required");
          expect(await unnegotiated.rpc("runs.lookup", { request })).toBeNull();
        }
      } finally { unnegotiated.close(); }
      expect(target.title).not.toBe(pro);
      await expect(select(peer, target.title)).rejects.toThrow("not_configured");
      const request = nonce();
      await expect(peer.rpc("runs.submit", { request, conversation, text: nonce(), model: target.title }))
        .rejects.toThrow("not_configured");
      expect(await peer.rpc("runs.lookup", { request })).toBeNull();
      expect(posts).toHaveLength(0);
      expect(target).toMatchObject({ provider: "kimi-code", tools: true, vision: true });
      const accepted = await peer.rpc<{ id: string }>("runs.submit",
        { request, conversation, text: nonce(), model: pro, effort: "low" });
      try {
        const post = await until(() => posts[0]);
        const { inventory } = await peer.rpc<ToolSnapshot>("tools.list", { conversation });
        const names = post.tools.map(tool => tool.name);
        expect(inventory?.active).toEqual(names);
        expect(names).toContain("read");
        expect(names).toContain("grep");
        expect(post).toMatchObject({ model: wire(pro), output_config: { effort: "low" } });
      } finally { response.resolve(streamReply(nonce())); }
      await peer.wait(accepted.id);
      expect(sources).toEqual(["https://api.kimi.com/coding/v1/messages"]);
    });
}, 30000);

test("M5.2 retire delivery targets and recover only matching SDK receipts", () =>
  projectHost({}, async ({ peer, restart, p, posts }) => {
    const intent = { conversation, request: nonce(), model: pro, effort: "low", text: nonce() };
    const { id } = await peer.rpc<{ id: string }>("runs.submit", intent);
    await peer.wait(id);
    const other = await peer.submit(nonce());
    await peer.wait(other.id);
    const db = new Database(p.db, { readonly: true });
    try {
      expect(db.query("SELECT * FROM model_choices WHERE scope='run'").all()).toEqual([]);
      expect(db.query("SELECT input FROM runs WHERE input IS NOT NULL").all()).toEqual([]);
      const binding = db.query<{ sdk: string; file: string }, [string]>("SELECT sdk,file FROM conversations WHERE id=?").get(conversation)!;
      const receipt = db.query<{ id: string; attempt: string; receipt: string }, [string]>(
        "SELECT id,attempt,receipt FROM runs WHERE id=?").get(id)!;
      expect(await admittedSelection(p.sessions, binding, receipt)).toEqual({ model: pro, effort: "low" });
      expect(await admittedSelection(p.sessions, binding, { ...receipt, id: other.id })).toBeUndefined();
      expect(await admittedSelection(p.sessions, binding, { ...receipt, attempt: nonce() })).toBeUndefined();
    } finally { db.close(); }
    writeFileSync(join(p.agent, "config.yml"), "modelRoles:\n  default: kimi-code/k3.2-flash:max\n", { mode: 0o600 });
    const cold = await restart();
    const target = { id, state: "completed", model: pro, effort: "low" };
    await withoutRunner(p, async () => {
      expect(await cold.rpc("runs.get", { id })).toMatchObject(target);
      expect(await cold.rpc("runs.lookup", { request: intent.request })).toMatchObject(target);
      expect(await cold.rpc("runs.list", { conversation })).toMatchObject([{ id: other.id, model: flash }, target]);
    });
    expect(await cold.rpc("runs.submit", intent)).toMatchObject({ ...target, duplicate: true });
    expect(posts.map(post => post.model)).toEqual([pro, flash].map(wire));
  }), 30000);

test("M5.2 apply a session role in the SDK and restore after a single turn", async () => {
  const config = "modelPreset: team\nmodelPresets:\n  team:\n    modelRoles:\n      default: kimi-code/k3.1-pro:low\n";
  await projectHost({ config }, async ({ peer, p, posts, restart }) => {
    const settings = join(p.agent, "config.yml"), original = readFileSync(settings);
    const selected = await select(peer, flash, "max");
    expect(selected).toMatchObject({ model: flash, effort: "max", source: "session" });
    expect(posts).toHaveLength(0);
    const one = await peer.rpc<{ id: string }>("runs.submit",
      { conversation, text: nonce(), request: nonce(), model: pro, effort: "high" });
    await peer.wait(one.id);
    const rows = readSessions(p)[0]!.rows as { type: string; provider?: string; model?: string; role?: string }[];
    expect(rows.findLast(r => r.type === "model_preset")).toMatchObject({
      preset: "team", roles: { default: "kimi-code/k3.2-flash:max" },
    });
    expect(rows.filter(r => r.type === "model_change").slice(-2).map(r => r.model))
      .toEqual(["kimi-code/k3.1-pro", "kimi-code/k3.2-flash"]);
    expect(rows.findLast(r => r.type === "thinking_level_change")).toMatchObject({ configured: "max" });
    const db = new Database(p.db, { readonly: true });
    try { expect(db.query("SELECT * FROM model_choices").all()).toEqual([]); }
    finally { db.close(); }
    const current = await restart();
    expect(await catalog(current)).toMatchObject({ model: flash, effort: "max", source: "session" });
    await current.wait((await current.submit(nonce())).id);
    await current.rpc("models.reset", { conversation });
    await current.wait((await current.submit(nonce())).id);
    const cold = await restart();
    expect(await catalog(cold)).toMatchObject({ model: pro, effort: "low" });
    expect(posts.map(post => [post.model, post.output_config?.effort])).toEqual([[wire(pro), "high"], [wire(flash), "max"], [wire(pro), "low"]]);
    expect(readFileSync(settings)).toEqual(original);
    const last = readSessions(p)[0]!.rows.findLast(r => r.type === "model_preset");
    expect(last).toMatchObject({ preset: "team" });
    expect(last).not.toHaveProperty("roles.default");
  });
}, 40000);

test("resolve authorized registry identities roles and routes after startup", async () => {
  const config = "modelPreset: team\nmodelPresets:\n  team:\n    modelRoles:\n      default: kimi-code/k3.1-pro\n    defaultThinkingLevel: low\n";
  await disabledProviders();
  const preset = await twins({ steps: [turn()], config, roleModel: wire(pro) });
  const other = await twins({ steps: [turn("max", flash)], config,
    flags: ["--model", wire(flash)] });
  for (const run of preset) kimi(run, pro, ["low"]);
  for (const run of other) kimi(run, flash, ["max"]);
  await projectHost({ config }, async ({ p, peer, posts, sources, restart }) => {
    expect(await inventory(peer)).toMatchObject({ preset: "team", roleSource: "runtime" });
    expect(await catalog(peer)).toMatchObject({ model: pro, effort: "low" });
    await peer.wait((await peer.submit(nonce())).id);
    await select(peer, flash, "high");
    const reopened = await restart();
    expect(await catalog(reopened)).toMatchObject({ model: flash, effort: "high", source: "session" });
    await reopened.wait((await reopened.submit(nonce())).id);
    expect(posts.map(x => x.model)).toEqual([pro, flash].map(wire));
    expect(sources).toEqual(Array(2).fill("https://api.kimi.com/coding/v1/messages"));
    await expect(select(reopened, "unknown/k3.2-flash")).rejects.toThrow("not_configured");
    const settings = join(p.agent, "config.yml");
    writeFileSync(settings, readFileSync(settings, "utf8") + "enabledModels: [" + pro + "]\n");
    expect((await catalog(reopened)).items.map(item => item.id)).toEqual([pro]);
    await expect(reopened.submit(nonce())).rejects.toThrow("not_configured");
    await expect(select(reopened, flash)).rejects.toThrow("not_configured");
    expect(posts).toHaveLength(2);
  });
  expect(compareRuns("M3.0.2-03", [preset, other]).requests).toHaveLength(2);
}, 90000);

test("dispatch five interactive and desktop turns with the native Kimi effort ladder", async () => {
  const expected = ["high", "low", "high", "max", "high"];
  const steps = [undefined, "low", "high", "max", "default"].map(level => turn(level));
  const pair = await twins({ steps, files: { "workspace/AGENTS.md": "Rule " + nonce() } });
  for (const run of pair) kimi(run, flash, expected);
  expect(pair[1].view?.levels).toEqual(expected);
  expect(compareRuns("M3.0.2-04", [pair]).requests).toHaveLength(5);
}, 90000);

const judge = "modelRoles:\n  default: kimi-code/k3.2-flash\n  judge: kimi-code/k3.2-flash\n";

test("distinguish automatic selection from provider adaptive reasoning", async () => {
  const steps: Step[] = [
    { ...turn("auto"), classify: "low" }, turn("max"), { ...turn("auto"), classify: "high" },
  ];
  const pair = await twins({ steps, config: judge });
  for (const run of pair) {
    expect(run.requests.map(({ body }) => body.output_config?.effort)).toEqual(["low", "low", "max", "low", "high"]);
    expect(run.requests.map(({ body }) => !!body.tools)).toEqual([false, true, true, false, true]);
    expect(run.rows.filter(row => row.type === "model_usage")).toHaveLength(2);
    for (const body of run.requests.map(r => r.body)) {
      expect(body.model).toBe(wire(flash));
      expect(body.thinking).toEqual({ type: "adaptive" });
    }
    for (const [i, prompt] of [[0, steps[0]!.prompt], [3, steps[2]!.prompt]] as const)
      expect(JSON.stringify(run.requests[i]!.body.messages)).toContain(prompt);
  }
  expect(pair[1].view?.levels).toEqual(["auto", "max", "auto"]);
  await projectHost({ answer: () => responseText(nonce()) }, async ({ peer, paths, posts }) => {
    const nano = "openai/gpt-4.1-nano";
    expect((await catalog(peer)).items.find(item => item.id === nano)?.levels).toEqual([]);
    await expect(select(peer, flash, "medium")).rejects.toThrow("unsupported_effort");
    await expect(select(peer, nano, "auto")).rejects.toThrow("unsupported_effort");
    await expect(peer.rpc("runs.submit", {
      conversation, request: nonce(), text: nonce(), model: nano, effort: "max",
    })).rejects.toThrow("unsupported_effort");
    expect(posts).toHaveLength(0);
    await select(peer, nano);
    await peer.wait((await peer.submit(nonce())).id);
    expect(paths).toEqual(["/v1/responses"]);
    expect(posts[0]!.model).toBe(wire(nano));
    for (const key of ["thinking", "reasoning", "output_config"]) expect(Object.hasOwn(posts[0]!, key)).toBe(false);
  });
  await projectHost({}, async ({ peer, posts }) => {
    await select(peer, flash, "auto");
    await peer.wait((await peer.submit(nonce())).id);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.tools.length).toBeGreaterThan(0);
    expect(posts[0]!.output_config?.effort).toBe("high");
  });
  expect(compareRuns("M3.0.2-05", [pair]).requests).toHaveLength(5);
}, 90000);

test("compare SDK service tiers sampler settings and measured usage", async () => {
  const cases = [
    { model: "openai/gpt-4.1-nano", tier: "priority", temperature: 0.2, capacity: 1047576 },
    { model: "openai/gpt-5.4-mini", tier: "flex", temperature: undefined, capacity: 400000 },
  ];
  const pairs = [], costs: number[] = [];
  for (const { model, tier, temperature, capacity } of cases) {
    const config = "temperature: 0.2\ntopP: 0.9\ntier:\n  openai: " + tier + "\n";
    const pair = await twins({ config, responses: true,
      flags: ["--provider", "openai", "--model", wire(model)], steps: [turn(undefined, model)] });
    pairs.push(pair);
    for (const run of pair) {
      expect(run.requests).toHaveLength(1);
      const { body, source } = run.requests[0]!;
      expect(source).toBe("https://api.openai.com/v1/responses");
      expect(body.model).toBe(wire(model));
      expect(body.input!.length).toBeGreaterThan(0);
      expect(body.service_tier).toBe(tier);
      expect(body.temperature).toBe(temperature);
      expect(body.top_p).toBe(temperature === undefined ? undefined : 0.9);
      expect(body.reasoning?.effort).toBe(temperature === undefined ? "high" : undefined);
    }
    const configured = config + "modelRoles:\n  default: " + model + "\n";
    await projectHost({ config: configured, answer: () => responseText(nonce()) }, async ({ peer, posts, restart, p }) => {
      expect((await select(peer, model)).items.find(m => m.id === model)?.context).toBe(capacity);
      const intent = { request: nonce(), text: nonce(), conversation,
        ...(temperature === undefined && { model }) };
      const { id } = await peer.rpc<{ id: string }>("runs.submit", intent);
      await peer.wait(id);
      const opened = await restart();
      expect(await opened.rpc("runs.submit", intent)).toMatchObject({ id, duplicate: true });
      expect(posts.map(post => post.model)).toEqual([wire(model)]);
      const { usage } = await opened.rpc<{ usage: { cost: number } }>("sessions.snapshot", { conversation });
      expect(usage).toMatchObject({ model: wire(model), capacity, input: 300, output: 20, total: 320, missing: 0 });
      expect(usage.cost).toBeGreaterThan(0);
      costs.push(usage.cost);
      const settings = join(p.agent, "config.yml");
      writeFileSync(settings, readFileSync(settings, "utf8") + "enabledModels: [" + flash + "]\n");
      expect(await opened.rpc("runs.submit", intent)).toMatchObject({ id, duplicate: true });
      await expect(opened.rpc("runs.submit", { ...intent, text: nonce() })).rejects.toThrow("request_conflict");
      await expect(opened.rpc("runs.submit", { ...intent, model: flash })).rejects.toThrow("request_conflict");
      await expect(opened.rpc("runs.submit", { ...intent, request: nonce() })).rejects.toThrow("not_configured");
      expect(posts.map(post => post.model)).toEqual([wire(model)]);
    });
  }
  expect(costs[1]!).toBeGreaterThan(costs[0]!);
  const config = "tier:\n  openai: priority\n";
  const none = "tier:\n  openai: none\n";
  const workspace = "workspace/.omp/config.yml";
  const files = { [workspace]: config };
  await projectHost({ conversation: "", config, files, answer: () => responseText(nonce()) }, async ({ posts, restart, options, p }) => {
    const model = "openai/gpt-4.1-nano";
    const connect = () => attach(options, conversation, [...capabilities, "modelCenter", "sessionActions"]);
    let client = await connect();
    const reopen = async () => { client.close(); await restart(); client = await connect(); };
    try {
      await select(client, model);
      await client.wait((await client.submit(nonce())).id);
      expect(posts[0]!.service_tier).toBe("priority");
      const file = join(p.agent, "config.yml");
      const original = readFileSync(file, "utf8");
      const project = join(p.root, workspace);
      const tiers = () => readSessions(p)[0]!.rows.filter(row => row.type === "service_tier_change");
      const initial = tiers();
      expect(initial.length).toBeGreaterThan(0);
      const reopenAndSend = async () => {
        const tui = await laneRun("tui", {
          config: none, files: { [workspace]: readFileSync(project, "utf8") }, responses: true,
          flags: ["--provider", "openai", "--model", wire(model)], steps: [turn(undefined, model)],
        });
        expect(tui.requests).toHaveLength(1);
        const { body } = tui.requests[0]!;
        expect(body.model).toBe(wire(model));
        await reopen();
        const directory = await client.rpc<Center>("models.browse", { conversation });
        const row = directory.items.find(item => item.id === model);
        await client.wait((await client.submit(nonce())).id);
        expect(row).toBeDefined();
        expect(row?.tier).toBe(body.service_tier);
        expect(posts.at(-1)?.service_tier).toBe("priority");
        return row;
      };
      expect(original).toContain(config);
      writeFileSync(file, original.replace(config, none));
      expect(await reopenAndSend()).toMatchObject({ tier: "priority" });
      expect(posts[1]).toMatchObject({ model: wire(model), service_tier: "priority" });
      expect(tiers()).toEqual(initial);
      writeFileSync(project, none);
      expect(await reopenAndSend()).not.toHaveProperty("tier");
      expect(posts.map(post => post.model)).toEqual([model, model, model].map(wire));
      expect(posts[2]).toMatchObject({ model: wire(model), service_tier: "priority" });
      expect(tiers()).toEqual(initial);

      const flags = ["--provider", "openai", "--model", wire(model)];
      const resumedTui = await laneRun("tui", {
        config: none, files: { [workspace]: none }, responses: true, flags, steps: [turn(undefined, model)],
        async before({ p: fixture, sdkRoot }) {
          const { SessionManager } = await import(join(sdkRoot, "packages/coding-agent/src/session/session-manager.ts"));
          const store = SessionManager.create(fixture.workspace, fixture.sessions);
          try {
            store.appendServiceTierChange({ openai: "priority" });
            await store.ensureOnDisk();
            const sessionFile = store.getSessionFile();
            if (!sessionFile) throw Error("missing SDK session file");
            flags.push("--session", sessionFile);
          } finally {
            await store.close();
          }
        },
      });
      expect(resumedTui.requests[0]!.body.service_tier).toBe(posts[2]!.service_tier);
      expect(resumedTui.rows.filter(row => row.type === "service_tier_change")).toHaveLength(1);
      for (const restore of [false, true]) {
        if (restore) {
          writeFileSync(file, original);
          unlinkSync(project);
        }
        await reopen();
        const { version } = await client.rpc<{ version: string }>("sessions.snapshot", { conversation });
        const fresh = () => client.rpc<{ id: string }>("sessions.manage",
          { conversation, request: nonce(), operation: "fresh", argument: "", version });
        expect(await client.wait((await fresh()).id)).toMatchObject({ reason: "connection_reset" });
        expect(tiers()).toEqual(initial);
        await expect(fresh()).rejects.toThrow("stale_version");
        expect(posts).toHaveLength(3);
      }
      await expect(client.submit(nonce())).rejects.toThrow("version_required");
      const { version } = await client.rpc<{ version: string }>("sessions.snapshot", { conversation });
      const next = await client.rpc<{ id: string }>("runs.submit", { conversation, request: nonce(), text: nonce(), version });
      await client.wait(next.id);
      expect(posts).toHaveLength(4);
      expect(posts[3]).toMatchObject({ model: wire(model), service_tier: "priority" });
    } finally { client.close(); }
  });
  expect(compareRuns("M3.0.2-07", pairs).requests).toHaveLength(2);
}, 90000);

test("observe keyword effort and notice scope on actual delivered turns", async () => {
  const config = judge + "defaultThinkingLevel: auto\n";
  const notices = (run: Live) => run.rows.flatMap(row => row.customType?.endsWith("-notice") ? [row.customType] : []);
  const question = (word: string, classify?: "low" | "high"): Step =>
    ({ ...turn(), prompt: nonce().slice(0, 7) + " " + word, classify });
  const freshContext = (body: Body) =>
    JSON.stringify(body.messages.slice(body.messages.findLastIndex(message => message.role === "assistant") + 1));
  const dependencies = ["orchestrate", "workflowz", "jevify"].map(word => question(word, "high"));
  const steps = [question("ultrathink"), question("chillax", "high"), ...dependencies,
    question("`ultrathink`", "low"), question("src/ultrathink.md", "high"),
    question("ULTRATHINK", "low"), question("next", "high")];
  const main = await twins({ steps, config });
  const efforts = ["max", "high", "high", "high", "high", "low", "high", "low", "high"];
  for (const run of main) {
    expect(notices(run)).toEqual(["ultrathink-notice", "chillax-notice",
      "orchestrate-notice", "workflow-notice", "jevify-notice"]);
    const actual = run.requests.filter(r => r.body.tools);
    for (const post of actual) {
      const names = post.body.tools.map(tool => tool.name);
      expect(names).toContain("task");
      expect(names).toContain("eval");
    }
    expect(actual.map(r => r.body.output_config?.effort)).toEqual(efforts);
    const fresh = actual.map(r => freshContext(r.body));
    expect(fresh[0]).toContain("Multi-step reasoning:");
    expect(fresh[1]).toContain("Light touch:");
    for (const [i, body] of fresh.entries()) {
      expect(body).toContain(steps[i]!.prompt);
      if (i > 1) expect(body).not.toMatch(/Multi-step reasoning:|Light touch:/);
    }
    expect(run.requests.filter(r => !r.body.tools)).toHaveLength(steps.length - 1);
  }
  const evidence = main[1].rows.filter(r => r.customType === "omp-bot.v5.completed")
    .map(r => (r.data as { usage: { selectedEffort: string; resolvedEffort: string } }).usage);
  expect(evidence.map(u => u.selectedEffort)).toEqual(steps.map(() => "auto"));
  expect(evidence.map(u => u.resolvedEffort)).toEqual(efforts);
  const pairs = [main];
  for (const key of ["enabled", "ultrathink"]) {
    const pair = await twins({ steps: [question("ultrathink", "low")],
      config: config + "magicKeywords:\n  " + key + ": false\n" });
    for (const run of pair) {
      expect(notices(run)).toEqual([]);
      expect(run.requests.at(-1)!.body.output_config?.effort).toBe("low");
    }
    pairs.push(pair);
  }
  // Let the SDK discover tools with spawning disabled. Only eval remains
  // among the two dependencies, so only its independent keyword can apply.
  const control = await laneRun("tui", { config: config + "task:\n  maxRecursionDepth: 0\n", steps: dependencies });
  expect(notices(control)).toEqual(["jevify-notice"]);
  for (const post of control.requests.filter(r => r.body.tools)) {
    const names = post.body.tools.map(tool => tool.name);
    expect(names).toContain("eval");
    expect(names).not.toContain("task");
  }
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const answer = (body: Body, i: number) => i === 0 ? heldReply("ready", "done", () => hold)
    : streamReply(body.tools ? nonce() : "high");
  await projectHost({ config, answer }, async ({ peer, posts }) => {
    const cancelled = question("ultrathink"), pending = question("chillax");
    const add = (text: string) => peer.rpc<{ items: { id: string }[] }>("queue.add", {
      conversation, request: nonce(), mode: "followUp", text,
    });
    try {
      const active = await peer.submit(steps[0]!.prompt);
      await until(() => posts.length === 1, 12000, "first answer");
      const first = (await add(cancelled.prompt)).items[0]!;
      const second = (await add(pending.prompt)).items[1]!;
      await peer.rpc("queue.remove", { conversation, id: first.id });
      expect(posts[0]!.output_config?.effort).toBe("max");
      expect(posts).toHaveLength(1);
      release();
      await peer.wait(active.id);
      await peer.wait(second.id);
      expect(JSON.stringify(posts)).not.toContain(cancelled.prompt);
      expect(freshContext(posts.at(-1)!)).toContain("Light touch:");
      expect(posts.at(-1)!.output_config?.effort).toBe("high");
      await peer.wait((await peer.submit("```\nultrathink\n```")).id);
      expect(posts.at(-1)!.output_config?.effort).toBe("high");
      expect(freshContext(posts.at(-1)!)).not.toContain("Multi-step reasoning:");
    } finally { release(); }
  });
  expect(compareRuns("M3.0.2-12", pairs).requests).toHaveLength(21);
}, 120000);
