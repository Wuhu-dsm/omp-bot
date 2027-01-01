import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, streamReply } from "./host.ts";
import { capabilities, projectHost } from "./project-host.ts";
import { compileShell, windowCase } from "./shell.ts";
import { nonce } from "./tool-scenario.ts";
import { readSessions } from "./session-pair.ts";
import type { Center } from "../model-center.ts";
import type { Peer } from "./fixture.ts";

const access = [...capabilities, "modelCenter"];
const flash = "k3.2-flash", pro = "k3.1-pro";
const config = [
  "modelRoles:", "  default: kimi-code/k3.2-flash:low", "  slow: kimi-code/k3.1-pro:high",
  "modelPresets:", "  Team:", "    defaultThinkingLevel: high", "    modelRoles:",
  "      default: kimi-code/k3.1-pro", "      slow: kimi-code/k3.2-flash:max",
  "  Missing:", "    modelRoles:", "      default: unavailable/not-authorized", "",
].join("\n");

function menu(client: Peer, conversation = "a") {
  const page = (preset?: string) => client.rpc<Center>("models.browse", { conversation, preset });
  async function configure(revision: string, change: object, confirm = true, scope?: string) {
    const result = await client.rpc<{ applied: boolean; revision: string }>("models.configure",
      { conversation, revision, change, confirm, scope });
    expect(result.applied).toBe(confirm);
    return result.revision;
  }
  return {
    page, configure, list: () => client.rpc("models.list", { conversation }),
    async deliver(overrides?: object) {
      const { id } = await client.rpc<{ id: string }>("runs.submit",
        { conversation, text: nonce(), request: nonce(), ...overrides });
      return client.wait(id);
    },
  };
}

const role = (role: string, model?: string, effort?: string) => ({ action: "assign", role, model, effort });
const use = (preset?: string) => ({ action: "use", preset });
const save = (preset: string, overwrite?: true) => ({ action: "save", preset, overwrite });

test("M5.2 inherit the current SDK effort across quick role picks and temporary turns", async () => {
  await compileShell();
  const config = [
    "defaultThinkingLevel: low", "modelPreset: Team", "modelPresets:", "  Team:", "    modelRoles:",
    "      default: kimi-code/k3.2-flash:low", "      reviewer: kimi-code/k3.1-pro", "      slow: kimi-code/k3.1-pro:high",
    "cycleOrder: [default, reviewer, slow]", "",
  ].join("\n");
  await projectHost({ conversation: "", config,
    answer: () => streamReply("首次发送时保留角色") }, async ({ p, options, posts, restart }) => {
    const path = join(p.agent, "config.yml"), original = readFileSync(path);
    let writer = await attach(options, "a", access);
    try {
      let a = menu(writer);
      const pick = (effort: string) => writer.rpc("models.choose", { conversation: "a", role: "reviewer", model: pro, effort });
      const initial = await a.page(), reviewer = initial.roles.find(r => r.id === "reviewer");
      expect(reviewer).toMatchObject({ effort: "inherit", selector: "kimi-code/k3.1-pro", cycle: 2 });
      expect(initial.items.find(item => item.id === pro)?.defaultLevel).toBe("high");
      expect(await a.list()).toMatchObject({ model: flash, effort: "low" });
      await expect(pick("inherit")).rejects.toThrow("not_configured");
      expect(await pick("low")).toMatchObject({ model: pro, effort: "low" });
      await a.deliver();
      expect(readSessions(p)[0]!.rows.findLast(row => row.type === "model_change")).toMatchObject({ role: "reviewer" });
      writer.close();
      await restart();
      writer = await attach(options, "a", access);
      a = menu(writer);
      expect(await a.list()).toMatchObject({ model: pro, effort: "low" });
      expect((await a.page()).currentRole).toBe("reviewer");
      const cycle = () => writer.rpc("models.cycle", { conversation: "a", direction: "forward" });
      expect(await cycle()).toMatchObject({ model: pro, effort: "high" });
      const shared = await a.page();
      expect(shared.currentRole).toBe("slow");
      expect(shared.roles.find(r => r.id === "reviewer")?.quick).toEqual({ model: pro, effort: "high" });
      await expect(pick("low")).rejects.toThrow("not_configured");
      expect(await cycle()).toMatchObject({ model: flash, effort: "low" });
      const page = await a.page();
      const temporary = page.roles.find(r => r.id === "reviewer")?.quick;
      expect(temporary).toEqual({ model: pro, effort: "low" });
      await a.deliver(temporary);
      expect(await a.list()).toMatchObject({ model: flash, effort: "low" });
      expect(await cycle()).toMatchObject({ model: pro, effort: "low" });
      await a.deliver();
      expect(posts.map(post => [post.model, post.output_config?.effort])).toEqual([[pro, "low"], [pro, "low"], [pro, "low"]]);
      expect((await a.page()).roles.find(r => r.id === "reviewer")?.effort).toBe("inherit");
      writer.close();
      const [name] = await windowCase<[string]>("journey-project-welcome-effort", p.root);
      expect(name).toBeTruthy();
      expect(name).not.toBe("a");
      expect(posts).toHaveLength(4);
      expect(posts[3]).toMatchObject({ model: pro, output_config: { effort: "max" } });
      writer = await attach(options, name, access);
      const first = menu(writer, name), after = await first.page();
      expect(after.currentRole).toBe("reviewer");
      expect(after.active).toBe("Team");
      expect(after.roles.find(r => r.id === "reviewer")?.effort).toBe("inherit");
      expect(await first.list()).toMatchObject({ model: pro, effort: "max" });
      expect(readFileSync(path)).toEqual(original);
    } finally { writer.close(); }
  });
}, 60000);

test("M5.2 preserve the implicit SDK default slot across restart until reset", async () => {
  const config = "modelRoles:\n  reviewer: kimi-code/k3.1-pro:low\ncycleOrder: [default, reviewer]\n";
  const conversation = "a";
  await projectHost({ conversation: "", config }, async ({ p, options, posts, restart }) => {
    const connect = () => attach(options, conversation, access);
    let writer = await connect();
    let a = menu(writer);
    const chosen = { model: "kimi-code/k3.1-pro", effort: "low" };
    const pick = (role: string) => writer.rpc("models.choose", { conversation, role, ...chosen });
    const reopen = async () => {
      writer.close();
      await restart();
      writer = await connect();
      a = menu(writer);
    };
    try {
      const original = await writer.rpc<{ model: string; effort: string }>("models.list", { conversation });
      expect(original.model).toBe("kimi-code/kimi-for-coding");
      expect(await pick("reviewer")).toMatchObject(chosen);
      await a.deliver();
      expect(await writer.rpc("models.cycle", { conversation, direction: "forward" })).toMatchObject(chosen);
      await a.deliver();
      const switches = () => readSessions(p)[0]!.rows.filter(row => row.type === "model_change");
      const active = { role: "default", model: "kimi-code/k3.1-pro" };
      const before = switches();
      expect(before.at(-1)).toMatchObject(active);
      await reopen();
      expect(await a.list()).toMatchObject(chosen);
      expect((await a.page()).roles.find(r => r.id === "default")).toMatchObject({ automatic: true, quick: chosen });
      await a.deliver();
      expect(switches()).toEqual(before);
      const temporary = { model: "kimi-code/k3.2-flash", effort: "max" };
      await a.deliver(temporary);
      expect(switches().at(-1)).toMatchObject(active);
      expect(await a.list()).toMatchObject(chosen);
      expect(await pick("reviewer")).toMatchObject(chosen);
      expect(await pick("default")).toMatchObject(chosen);
      await reopen();
      expect(await a.list()).toMatchObject(chosen);
      await a.deliver();
      const base = { model: original.model, effort: original.effort };
      expect(await writer.rpc("models.reset", { conversation })).toMatchObject(base);
      await a.deliver();
      await reopen();
      expect(await a.list()).toMatchObject(base);
      await a.deliver();
      expect(posts.map(post => post.model)).toEqual([pro, pro, pro, flash, pro, "kimi-for-coding", "kimi-for-coding"]);
      expect(posts.map(post => post.output_config?.effort)).toEqual([
        chosen.effort, chosen.effort, chosen.effort, temporary.effort, chosen.effort, base.effort, base.effort,
      ]);
    } finally { writer.close(); }
  });
}, 90000);

test("M5.2 isolate conversation role edits and preset switches until SDK delivery", async () => {
  await projectHost({ conversation: "", config }, async ({ p, options, posts, restart }) => {
    const source = join(p.agent, "config.yml"), before = readFileSync(source);
    const desktop = join(p.agent, "desktop/config.yml");
    let writer = await attach(options, "a", access), other = await attach(options, "b", access);
    const pending = () => {
      const reader = new Database(p.db, { readonly: true });
      try { return reader.query("SELECT subject,session FROM model_choices WHERE scope='edit'").all(); }
      finally { reader.close(); }
    };
    try {
      let a = menu(writer), b = menu(other, "b");
      const start = await a.page();
      let rev = await a.configure(start.revision, use("Team"));
      expect(rev).not.toBe(start.revision);
      expect(await a.list()).toMatchObject({ model: pro, effort: "high", source: "session" });
      expect(await b.list()).toMatchObject({ model: flash, effort: "low" });
      await expect(a.configure(start.revision, role("slow"))).rejects.toThrow("stale_version");
      await expect(a.configure(rev, role("slow", flash, "invalid"))).rejects.toThrow("invalid_query");
      await expect(a.configure(rev, role("image", flash))).rejects.toThrow("invalid_query");
      await expect(a.configure(rev, role("reviewer", "not-authorized"))).rejects.toThrow("invalid_query");
      await expect(a.configure(rev, role("reviewer", "a".repeat(72)))).rejects.toThrow("invalid_query");
      rev = await a.configure(rev, role("reviewer", flash, "high"), true, "session");
      rev = await a.configure(rev, role("slow"));
      const edited = await a.page();
      expect(edited).toMatchObject({ revision: rev, modified: "Team" });
      expect(edited.active).toBeUndefined();
      const leaving = await a.page("");
      expect(leaving.detail).toMatchObject({ id: "", available: true });
      expect(leaving.detail?.roles.find(r => r.id === "default")).toMatchObject({
        selector: "kimi-code/k3.2-flash", effort: "low", automatic: false,
      });
      expect(leaving.detail?.roles.find(r => r.id === "slow")).toMatchObject({
        selector: "kimi-code/k3.1-pro", effort: "high", automatic: false,
      });
      expect(leaving.detail?.roles.some(r => r.id === "reviewer")).toBeFalse();
      expect(leaving.revision).toBe(rev);
      expect(await a.list()).toMatchObject({ model: pro, effort: "high" });
      expect(edited.roles.find(r => r.id === "slow")?.automatic).toBe(true);
      expect(edited.roles.find(r => r.id === "reviewer")).toMatchObject({
        selector: "kimi-code/k3.2-flash", effort: "high", automatic: false,
      });
      expect((await b.page()).roles.find(r => r.id === "reviewer")).toBeUndefined();
      expect(existsSync(desktop)).toBe(false);
      const session = { preset: "Team", roles: { reviewer: "kimi-code/k3.2-flash:high", slow: null } };
      expect(pending()).toEqual([{ subject: "a", session: JSON.stringify({ session }) }]);
      expect(posts).toHaveLength(0);
      writer.close(); other.close();
      await restart();
      writer = await attach(options, "a", access);
      other = await attach(options, "b", access);
      a = menu(writer); b = menu(other, "b");
      expect((await a.page()).modified).toBe("Team");
      await a.deliver({ model: flash, effort: "max" });
      expect(pending()).toBeEmpty();
      const first = readSessions(p)[0]!.rows;
      expect(first.findLast(row => row.type === "model_preset")).toMatchObject(session);
      expect(first.findLast(row => row.type === "custom")?.data).not.toHaveProperty("edit.session");
      await a.deliver();
      await b.deliver();
      expect(posts.map(post => [post.model, post.output_config?.effort]))
        .toEqual([[flash, "max"], [pro, "high"], [flash, "low"]]);
      writer.close(); other.close();
      await restart();
      writer = await attach(options, "a", access);
      other = await attach(options, "b", access);
      a = menu(writer); b = menu(other, "b");
      const cold = await a.page();
      expect(cold).toMatchObject({ modified: "Team" });
      expect(cold.roles.find(r => r.id === "slow")?.automatic).toBe(true);
      expect(cold.roles.find(r => r.id === "reviewer")?.effort).toBe("high");
      expect(await a.list()).toMatchObject({ model: pro, effort: "high" });
      expect((await b.page()).roles.find(r => r.id === "slow")?.effort).toBe("high");
      await writer.rpc("models.choose", { conversation: "a", model: pro, fromEffort: "high", effort: "low" });
      await a.deliver();
      expect(posts.at(-1)).toMatchObject({ model: pro, output_config: { effort: "low" } });
      const adjusted = await a.page();
      expect(adjusted.modified).toBe("Team");
      expect(adjusted.roles.find(r => r.id === "default")?.effort).toEqual(cold.roles.find(r => r.id === "default")?.effort);
      expect(adjusted.roles.find(r => r.id === "reviewer")?.effort).toBe("high");
      expect(await b.list()).toMatchObject({ model: flash, effort: "low" });
      await a.configure(adjusted.revision, use());
      const cleared = await a.page();
      expect(cleared.modified).toBeUndefined();
      expect(cleared.active).toBeUndefined();
      expect(cleared.roles.find(r => r.id === "reviewer")).toBeUndefined();
      await a.configure(cleared.revision, role("scribe", pro, "max"));
      await writer.rpc("models.choose", { conversation: "a", model: pro, effort: "high" });
      const picked = await a.page();
      expect(picked.roles.find(r => r.id === "scribe")?.effort).toBe("max");
      expect(picked.roles.find(r => r.id === "default")?.effort).toBe("high");
      await writer.rpc("models.reset", { conversation: "a" });
      const restored = await a.page();
      expect(restored.roles.find(r => r.id === "scribe")?.effort).toBe("max");
      expect(restored.roles.find(r => r.id === "default")?.effort).toBe("low");
      await a.deliver();
      expect(posts.at(-1)).toMatchObject({ model: flash, output_config: { effort: "low" } });
      expect(pending()).toBeEmpty();
      expect(readSessions(p).map(file => file.rows.findLast(r => r.type === "model_preset")))
        .toContainEqual(expect.objectContaining({ preset: null, roles: { scribe: "kimi-code/k3.1-pro:max" } }));
      expect(readFileSync(source)).toEqual(before);
      expect(existsSync(desktop)).toBe(false);
    } finally { writer.close(); other.close(); }
  });
}, 90000);

test("M5.2 inspect and protect named model presets before applying", async () => {
  await compileShell();
  await projectHost({ conversation: "", config }, async ({ p, options, posts, restart }) => {
    const original = readFileSync(join(p.agent, "config.yml"));
    let writer = await attach(options, "a", access);
    try {
      let a = menu(writer);
      const unavailable = await a.page("Missing");
      expect(unavailable.detail).toMatchObject({ id: "Missing", available: false });
      expect(JSON.stringify(unavailable)).not.toContain("not-authorized");
      const team = await a.page("Team");
      expect(team.detail).toMatchObject({ id: "Team", available: true, effort: "high" });
      expect(team.detail?.roles.find(r => r.id === "image")?.automatic).toBeTrue();
      expect(team.detail?.roles.find(r => r.id === "slow")).toMatchObject({
        automatic: false, selector: "kimi-code/k3.2-flash", effort: "max",
      });
      expect(team.deletable).toEqual([]);
      await expect(a.configure(team.revision, save("Team", true))).rejects.toThrow("invalid_query");
      await expect(a.configure(team.revision, use("Missing"))).rejects.toThrow("invalid_query");
      await expect(a.configure(team.revision, use("Unknown"))).rejects.toThrow("invalid_query");
      await expect(a.configure(team.revision, save("0Invalid"))).rejects.toThrow("invalid_query");
      await expect(a.configure(team.revision, save("First"), true, "session")).rejects.toThrow("invalid_query");
      let rev = await a.configure(team.revision, use("Team"));
      rev = await a.configure(rev, role("reviewer", flash, "low"));
      rev = await a.configure(rev, role("slow"));
      rev = await a.configure(rev, save("First"));
      const first = await a.page("First");
      expect(first.deletable).toEqual(["First"]);
      expect(first.detail).toMatchObject({ id: "First", available: true, effort: "high" });
      expect(first.detail?.roles.find(r => r.id === "reviewer")).toMatchObject({
        selector: "kimi-code/k3.2-flash", effort: "low", automatic: false,
      });
      expect(first.detail?.roles.find(r => r.id === "slow")?.automatic).toBe(true);
      const desktop = join(p.agent, "desktop/config.yml"), draft = readFileSync(desktop);
      rev = await a.configure(rev, role("reviewer", flash, "max"));
      await expect(a.configure(rev, save("First"))).rejects.toThrow("invalid_query");
      await expect(a.configure(first.revision, save("First", true))).rejects.toThrow("stale_version");
      expect(await a.configure(rev, save("First", true), false)).toBe(rev);
      expect(readFileSync(desktop)).toEqual(draft);
      rev = await a.configure(rev, save("First", true));
      const stored = await a.page("First");
      expect(stored.detail?.roles.find(r => r.id === "reviewer")?.effort).toBe("max");
      expect(stored.detail?.roles.find(r => r.id === "slow")?.automatic).toBeTrue();
      expect(readFileSync(desktop)).not.toEqual(draft);
      expect(posts).toHaveLength(0);
      rev = await a.configure(rev, { action: "order", roles: ["default", "reviewer"] });
      rev = await a.configure(rev, use("First"));
      expect((await a.page()).active).toBe("First");
      expect(await a.list()).toMatchObject({ model: pro, effort: "high" });
      await a.deliver();
      writer.close();
      await restart();
      writer = await attach(options, "a", access);
      a = menu(writer);
      expect((await a.page()).active).toBe("First");
      expect(await writer.rpc("models.cycle", { conversation: "a", direction: "forward" })).toMatchObject({
        model: flash, effort: "max",
      });
      await a.deliver();
      expect(posts.map(post => [post.model, post.output_config?.effort])).toEqual([[pro, "high"], [flash, "max"]]);
      expect((await a.page()).active).toBe("First");
      const cycle = readSessions(p)[0]!.rows.findLast(row => row.type === "model_change");
      expect(cycle).toMatchObject({ role: "reviewer", model: "kimi-code/k3.2-flash" });
      rev = await a.configure((await a.page()).revision, use("First"));
      rev = await a.configure(rev, role("default", pro, "high"));
      rev = await a.configure(rev, role("reviewer", pro, "low"));
      expect(await writer.rpc("models.cycle", { conversation: "a", direction: "forward" })).toMatchObject({
        model: pro, effort: "low",
      });
      await a.deliver();
      writer.close();
      await restart();
      writer = await attach(options, "a", access);
      a = menu(writer);
      expect(await a.list()).toMatchObject({ model: pro, effort: "low" });
      expect(await writer.rpc("models.cycle", { conversation: "a", direction: "backward" })).toMatchObject({
        model: pro, effort: "high",
      });
      await a.deliver();
      expect(posts.slice(2).map(post => [post.model, post.output_config?.effort])).toEqual([[pro, "low"], [pro, "high"]]);
      const beforePick = await a.page();
      expect(beforePick.modified).toBe("First");
      const pick = (role: string, model: string, effort: string) =>
        writer.rpc("models.choose", { conversation: "a", role, model, effort });
      await expect(pick("reviewer", flash, "low")).rejects.toThrow("not_configured");
      await expect(pick("reviewer", pro, "max")).rejects.toThrow("not_configured");
      await expect(pick("vision", pro, "low")).rejects.toThrow("not_configured");
      expect(await a.list()).toMatchObject({ model: pro, effort: "high" });
      expect(await pick("reviewer", pro, "low")).toMatchObject({ model: pro, effort: "low" });
      await a.deliver();
      expect(posts[4]!.output_config?.effort).toBe("low");
      expect(readSessions(p)[0]!.rows.findLast(row => row.type === "model_change"))
        .toMatchObject({ role: "reviewer" });
      const previous = await a.page();
      expect(previous.modified).toBe("First");
      expect(previous.active).toBeUndefined();
      expect(previous.roles).toEqual(beforePick.roles);
      const adjust = (model: string, fromEffort: string, effort: string, role?: string) =>
        writer.rpc("models.choose", { conversation: "a", model, fromEffort, effort, role });
      await expect(adjust(flash, "low", "high")).rejects.toThrow("not_configured");
      await expect(adjust(pro, "high", "max")).rejects.toThrow("not_configured");
      await expect(adjust(pro, "high", "max", "reviewer")).rejects.toThrow("not_configured");
      await expect(adjust(pro, "low", "unsupported")).rejects.toThrow("unsupported_effort");
      await expect(adjust(pro, "low", "unsupported", "reviewer")).rejects.toThrow("unsupported_effort");
      expect((await a.page()).revision).toBe(previous.revision);
      writer.close();
      expect(await windowCase("journey-project-keep-effort", p.root)).toEqual(["reviewer", "high"]);
      await restart();
      writer = await attach(options, "a", access);
      a = menu(writer);
      const adjusted = await a.page();
      expect(adjusted.currentRole).toBe("reviewer");
      expect(adjusted.roles).toEqual(previous.roles);
      expect(await a.list()).toMatchObject({ model: pro, effort: "high" });
      await a.deliver();
      expect(posts[5]!.output_config?.effort).toBe("high");
      expect(readSessions(p)[0]!.rows.findLast(row => row.type === "model_change"))
        .toMatchObject({ role: "reviewer" });
      const delivered = await a.page();
      expect(delivered.currentRole).toBe("reviewer");
      expect(delivered.roles).toEqual(previous.roles);
      await a.configure(delivered.revision, use());
      expect(readFileSync(join(p.agent, "config.yml"))).toEqual(original);
      expect(posts).toHaveLength(6);
    } finally { writer.close(); }
  });
}, 90000);

test("M5.3 apply negotiated settings to native chat controls and actual delivery", async () => {
  await compileShell();
  await projectHost({ conversation: "", config,
    answer: () => streamReply("正文 Example **重点**") },
    async ({ p, posts }) => {
      const expected = ["settings", "login", "accounts", "usage", "models", "temporary", "quick", "send"];
      expect(await windowCase("journey-project-controls", p.root)).toEqual(expected);
      expect(posts).toHaveLength(1);
      expect(posts[0]!.model).toBe(flash);
      expect(JSON.stringify(posts[0]!.messages)).toContain("保留第二行");
      expect(JSON.stringify(posts[0]!.messages)).not.toContain("/login");
      expect(await windowCase("journey-project-controls-restored", p.root)).toEqual(["restored"]);
      expect(posts).toHaveLength(1);
    });
}, 90000);

test("M5.2 resolve typed selectors against the scoped SDK without submitting the command", async () => {
  await compileShell();
  const mini = "gpt-5.4-mini", frozen = "gpt-4.1-nano";
  const config = "modelRoles:\n  default: kimi-code/k3.2-flash:low\n  slow: kimi-code/k3.1-pro:high\n  reviewer: kimi-code/k3.1-pro\n";
  await projectHost({ config, conversation: "",
    answer: (_, index) => streamReply(index ? "保留会话档位" : "按角色指定模型") }, async ({ p, options, posts }) => {
    const writer = await attach(options, undefined, access);
    const match = async (selector: string) =>
      (await writer.rpc<{ match?: object }>("models.browse", { selector })).match;
    try {
      const writable = (conversation?: string) => writer.rpc<Center>("models.browse", { conversation }).then(p => p.writable);
      expect(await writable()).toBeTrue();
      expect(await writable("other")).toBeFalse();
      expect(await match("@slow")).toEqual({ model: pro, effort: "high" });
      expect(await match("@reviewer")).toEqual({ model: pro });
      expect(await match("^kimi-code/k3.2-flash:max")).toEqual({ model: flash, effort: "max" });
      expect(await match("k3.2-flash:low")).toEqual({ model: flash, effort: "low" });
      expect(await match(mini + ":max")).toEqual({ model: mini, effort: "xhigh" });
      expect(await match(mini + ":medium")).toEqual({ model: mini, effort: "medium" });
      for (const selector of ["unavailable/not-authorized", "kimi-code/k3", "k3.2-flash:notalevel", frozen + ":max"])
        expect(await match(selector)).toBeUndefined();
      expect(await writer.rpc("models.list")).toMatchObject({ model: flash, effort: "low" });
      expect(await windowCase("journey-project-selector-effort", p.root)).toEqual([frozen, ""]);
      expect(posts).toHaveLength(0);
      expect(await windowCase("journey-project-selector", p.root)).toEqual([pro, "high", flash, "high"]);
      expect(posts.map(post => [post.model, post.output_config?.effort])).toEqual([[pro, "high"], [flash, "high"]]);
      expect(JSON.stringify(posts.map(post => post.messages))).not.toMatch(/\/(switch|model)\b/);
    } finally { writer.close(); }
  });
}, 90000);

test("M5.2 carry the SDK task model while preserving the main turn", async () => {
  await compileShell();
  const pending: (string | undefined)[] = [], text = "只验证任务选择";
  await projectHost({ config, conversation: "",
    answer: (_post, _index, p) => {
      const db = new Database(p.db, { readonly: true });
      try {
        const row = db.query<{ input: string | Uint8Array }, []>("SELECT input FROM runs WHERE state='running'").get()!;
        pending.push(typeof row.input === "string" ? undefined : JSON.parse(Buffer.from(row.input).toString()).taskModel);
      } finally { db.close(); }
      return streamReply(text);
    } }, async ({ p, options, posts }) => {
    const file = join(p.agent, "config.yml"), before = readFileSync(file);
    const params = { conversation: "unrelated", request: nonce(), text, taskModel: pro };
    const legacy = await attach(options, params.conversation, capabilities);
    try {
      await expect(legacy.rpc("runs.submit", params)).rejects.toThrow("capability_required");
      expect(await legacy.rpc("runs.lookup", { request: params.request })).toBeNull();
    } finally { legacy.close(); }
    const editor = await attach(options, "test", access);
    try {
      const intent = { ...params, conversation: "test" };
      await expect(editor.rpc("runs.submit", { ...intent, taskModel: "missing" })).rejects.toThrow("not_configured");
      await expect(editor.rpc("queue.add", { ...intent, mode: "steer" })).rejects.toThrow("request_conflict");
      expect(posts).toHaveLength(0);
      expect(await windowCase("journey-project-task-choice", p.root)).toEqual([flash, pro]);
      expect(pending).toEqual([pro]);
      expect(posts.map(post => post.model)).toEqual([flash]);
      expect(JSON.stringify(posts[0]!.messages)).not.toContain(pro);
      expect(readFileSync(file)).toEqual(before);
      expect(existsSync(join(p.agent, "desktop/config.yml"))).toBeFalse();
      const accepted = await editor.rpc<{ id: string }>("runs.submit", intent);
      await editor.wait(accepted.id);
      await expect(editor.rpc("runs.submit", { ...intent, taskModel: flash })).rejects.toThrow("request_conflict");
      expect(await editor.rpc("runs.submit", intent)).toMatchObject({ id: accepted.id, duplicate: true });
      expect(posts.map(post => post.model)).toEqual([flash, flash]);
      expect(pending).toEqual([pro, pro]);
    } finally { editor.close(); }
  });
}, 90000);

test("M5.2 restrict discovery selection and dispatch to the SDK model scope", async () => {
  const path = "workspace/.omp/config.yml";
  const selected = "kimi-code/k3.1-pro", initial = "kimi-code/k3.2-flash";
  await projectHost({ conversation: "",
    config: "modelRoles:\n  default: kimi-code/k3.2-flash\n  slow: kimi-code/k3.1-pro:high\n",
    files: { [path]: 'enabledModels: ["kimi-code/k3.1-*:high"]\n' } },
    async ({ p, options, posts }) => {
      const writer = await attach(options, "a", access);
      const { list, page, deliver } = menu(writer);
      const file = join(p.root, path);
      const denied = async (model: string) => {
        const request = nonce(), conversation = "a";
        await expect(writer.rpc("models.choose", { conversation, model })).rejects.toThrow("not_configured");
        await expect(writer.rpc("runs.submit", { conversation, request, text: nonce(), model }))
          .rejects.toThrow("not_configured");
        expect(await writer.rpc("runs.lookup", { request })).toBeNull();
      };
      try {
        const matched = [selected, "kimi-code/k3.1-pro-highspeed"];
        expect(await list()).toMatchObject({ model: "", items: matched.map(id => ({ id })) });
        expect((await page()).items.map(row => row.id)).toEqual(matched);
        await denied(initial);
        expect(await writer.rpc("models.choose", { conversation: "a", model: selected })).toMatchObject({ model: selected });
        await deliver();
        expect(posts.map(post => post.model)).toEqual([pro]);
        writeFileSync(file, 'enabledModels: ["no-match/*"]\n');
        expect(await list()).toMatchObject({ model: "", items: [] });
        await denied(selected);
        expect(posts).toHaveLength(1);
        writeFileSync(file, 'enabledModels: ["@slow"]\n');
        expect(await list()).toMatchObject({ model: selected, items: [{ id: selected }] });
        unlinkSync(file);
        expect(await list()).toMatchObject({ items: expect.arrayContaining([
          expect.objectContaining({ id: initial }), expect.objectContaining({ id: selected }),
        ]) });
        expect(await writer.rpc("models.reset", { conversation: "a" })).toMatchObject({ model: initial });
        await deliver();
        expect(posts.map(post => post.model)).toEqual([pro, flash]);
      } finally { writer.close(); }
    });
}, 90000);
