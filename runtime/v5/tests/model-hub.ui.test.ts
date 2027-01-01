import { beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Center } from "../model-center.ts";
import type { Profile } from "../profile.ts";
import { compileShell, windowCase } from "./shell.ts";
import { allowRecovery, projectHost, capabilities } from "./project-host.ts";
import { withoutRunner } from "./parity.ts";
import { attach } from "./host.ts";

beforeAll(compileShell, 360000);
const caps = [...capabilities, "modelCenter", "providers"];
const flash = "kimi-code/k3.2-flash", pro = "kimi-code/k3.1-pro";
const mini = "openai/gpt-5.4-mini", nano = "openai/gpt-4.1-nano", text = "openai/gpt-4";
const config = `modelRoles:\n  default: ${flash}:low\n  slow: ${pro}:high\n`;
const hub = "hub";
const setup = { conversation: "", config };
const settings = (p: Profile) => join(p.agent, "config.yml");

test("M5.2 navigate the native model catalog without changing the session", async () => {
  await projectHost(setup, async ({ options, p, posts }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      const initial = readFileSync(settings(p));
      const start = await browse();
      const result = await withoutRunner(p, () => windowCase<{ items: number; recent: number; ink: number; narrow: number }>(
        "model-hub-catalog", p.root));
      expect(result.items).toBe(5);
      expect(result.recent).toBe(start.recent);
      expect(result.ink).toBeGreaterThan(66);
      expect(result.narrow).toBeGreaterThan(22);
      expect((await browse()).revision).toBe(start.revision);
      expect(readFileSync(settings(p))).toEqual(initial);
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
});

test("M5.2 stage native role and rotation edits before explicit application", async () => {
  await projectHost(setup, async ({ options, p, posts }) => {
    const result = await windowCase<string[]>("model-hub-roles", p.root);
    const reader = await attach(options, undefined, caps);
    try {
      const current = await reader.rpc<Center>("models.browse", { conversation: hub });
      const elsewhere = await reader.rpc<Center>("models.browse", { conversation: "other" });
      const custom = current.roles.find(r => r.id === "reviewer");
      expect(result[0]).toBe("reviewer");
      expect(custom).toMatchObject({ custom: true, selector: pro, effort: "high", cycle: 1, automatic: false });
      expect(current.roles.find(r => r.id === "default")?.custom).toBeUndefined();
      expect(current.roles.find(r => r.id === "default")).toMatchObject({ selector: flash, effort: "low" });
      // SDK getKnownRoleIds includes the shared cycle, even in a session
      // with no explicit assignment for that role.
      const otherRole = elsewhere.roles.find(r => r.id === "reviewer");
      expect(otherRole).toMatchObject({ cycle: 1, automatic: true, custom: true });
      expect(otherRole?.selector).toBeUndefined();
      expect(otherRole?.effort).toBeUndefined();
      const saved = Bun.YAML.parse(readFileSync(settings(p), "utf8"));
      expect(saved).toMatchObject({
        cycleOrder: expect.arrayContaining(["reviewer"]), modelRoles: { default: flash + ":low", slow: pro + ":high" },
      });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
});

const recovery = { ...setup, prepare: allowRecovery };

test("M5.2 edit SDK fallback chains and policy in the native hub", async () => {
  await projectHost(recovery, async ({ options, p, posts }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      expect(await windowCase("model-hub-chains", p.root)).toEqual([nano, text]);
      const off = await browse();
      expect(off.fallbackEnabled).toBeFalse();
      expect(off.chains).toContainEqual({ owner: { type: "model", id: mini }, targets: [{ model: nano }, { model: text }] });
      const role = { owner: { type: "role" as const, id: "default" }, targets: [{ model: pro, effort: "high" }] };
      expect(off.chains).toContainEqual(role);
      expect(await windowCase("model-hub-restore", p.root)).toEqual([text]);
      const on = await browse();
      expect(on.fallbackEnabled).toBeTrue();
      expect(on.chains.some(c => c.owner.type === "model" && c.targets.length > 0)).toBeFalse();
      expect(on.chains).toContainEqual({ owner: { type: "provider", id: "openai" }, targets: [{ model: text }] });
      expect(on.chains).toContainEqual(role);
      expect(Bun.YAML.parse(readFileSync(settings(p), "utf8"))).toMatchObject({ retry: {
        modelFallback: true, fallbackChains: { "openai/*": [text], default: [pro + ":high"] },
      } });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

const personalName = "Desk" + "w".repeat(60);
const workspaceSettings = [
  "modelPresets:", "  Alpha:", "    modelRoles:", `      default: ${pro}:high`,
  "  Team:", "    modelRoles:", `      default: ${flash}:max`, "",
].join("\n");
const bundles = { ...setup, files: { "workspace/.omp/config.yml": workspaceSettings } };

test("M5.2 switch inspect save and remove presets from native controls", async () => {
  await projectHost(setup, async ({ p, posts }) => {
    expect(await windowCase("model-hub-save", p.root)).toEqual(["Office"]);
    expect(readFileSync(settings(p), "utf8")).toContain("Office");
    expect(posts).toHaveLength(0);
  });
  await projectHost(bundles, async ({ options, p, posts }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      const initial = readFileSync(settings(p));
      expect(await windowCase("model-hub-groups", p.root)).toEqual(["Alpha", "Team"]);
      const center = await browse();
      expect(center.active).toBe("Alpha");
      expect(center.roles.find(r => r.id === "default")).toMatchObject({ selector: pro, effort: "high" });
      expect(await windowCase("model-hub-menu", p.root)).toEqual({ preset: "Team" });
      const quick = await browse();
      expect(quick.active).toBe("Team");
      expect(quick.roles.find(r => r.id === "default")).toMatchObject({ selector: flash, effort: "max" });
      expect(quick.chains).toEqual(center.chains);
      expect(quick.roles.map(r => r.cycle)).toEqual(center.roles.map(r => r.cycle));
      expect(readFileSync(settings(p))).toEqual(initial);
      expect(await windowCase("model-hub-maintain", p.root)).toEqual(["Alpha", personalName, "Team"]);
      const saved = await browse();
      expect(saved.active).toBe(personalName);
      expect(saved.deletable).toEqual([personalName]);
      expect(await windowCase("model-hub-delete", p.root)).toEqual(["Alpha", "Team"]);
      const restored = await browse();
      expect(restored.active).toBeUndefined();
      expect(restored.deletable).toEqual([]);
      expect(restored.roles.find(r => r.id === "default")).toMatchObject({ selector: flash, effort: "low" });
      expect(readFileSync(join(p.workspace, ".omp/config.yml"), "utf8")).toBe(workspaceSettings);
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 120000);

test("M5.2 block stale edits after the SDK model scope changes", async () => {
  await projectHost({ ...bundles, conversation: hub }, async ({ p, posts }) => {
    const initial = readFileSync(settings(p));
    expect(await windowCase("model-hub-observer", p.root)).toEqual(["Alpha", "Team"]);
    expect(readFileSync(settings(p))).toEqual(initial);
    expect(posts).toHaveLength(0);
  });
  await projectHost(recovery, async ({ p, posts, options }) => {
    const file = join(p.agent, "config.yml");
    const initial = readFileSync(file, "utf8");
    const changed = initial + `\nenabledModels:\n  - ${flash}\n`;
    const transition = windowCase("model-hub-stale-scope", p.root);
    let sent = false;
    const timer = setInterval(() => {
      if (!sent && existsSync(join(p.root, "model-scope-request"))) {
        sent = true;
        writeFileSync(file, changed);
        writeFileSync(join(p.root, "model-scope-changed"), "");
      }
    }, 15);
    try {
      expect(await transition).toEqual([flash]);
      expect(sent).toBeTrue();
      const reader = await attach(options, undefined, caps);
      try {
        for (const conversation of [hub, "other"]) {
          const next = await reader.rpc<Center>("models.browse", { conversation });
          expect(next.items.map(m => m.id)).toEqual([flash]);
          expect(next.fallbackEnabled).toBeTrue();
          expect(next.chains).toEqual([]);
        }
      } finally { reader.close(); }
      expect(readFileSync(file, "utf8")).toBe(changed);
      expect(posts).toHaveLength(0);
    } finally { clearInterval(timer); }
  });
}, 60000);

test("M5.2 remove a native custom role and its shared dependencies only after confirmation", async () => {
  await projectHost(recovery, async ({ p, posts, options }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      const start = await browse();
      const initial = start.roles.find(r => r.id === "default");
      expect(await windowCase("model-hub-create", p.root)).toEqual(["reviewer"]);
      const assigned = await browse();
      expect(assigned.roles.find(r => r.id === "reviewer")).toMatchObject({ custom: true, automatic: false });
      expect(assigned.roles.find(r => r.id === "reviewer")?.cycle).toBeGreaterThan(0);
      expect(assigned.chains).toContainEqual({ owner: { type: "role", id: "reviewer" }, targets: [{ model: pro }] });
      expect(await windowCase("model-hub-remove", p.root)).toEqual([]);
      const end = await browse();
      expect(end.roles.find(r => r.id === "default")).toEqual(initial);
      expect(end.roles.some(r => r.id === "reviewer")).toBeFalse();
      expect(end.chains).toEqual(start.chains);
      const saved = readFileSync(settings(p), "utf8");
      expect(saved).not.toContain("reviewer");
      expect(Bun.YAML.parse(saved)).toMatchObject({ modelRoles: { default: flash + ":low", slow: pro + ":high" } });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

test("M5.2 claim a welcome conversation only on confirmed model changes", async () => {
  await projectHost(bundles, async ({ p, posts, options }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const initial = readFileSync(settings(p));
      expect(await windowCase("model-hub-welcome", p.root)).toEqual({ claims: 1, changed: true });
      const current = await reader.rpc<Center>("models.browse", { conversation: hub });
      expect(current.active).toBe("Team");
      expect(current.roles.find(r => r.id === "default")?.effort).toBe("max");
      expect(readFileSync(settings(p))).toEqual(initial);
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

test("M5.2 preview restored SDK defaults before deleting the active preset", async () => {
  await projectHost(setup, async ({ p, posts, options }) => {
    const writer = await attach(options, hub, caps);
    try {
      let { revision } = await writer.rpc<Center>("models.browse", { conversation: hub });
      for (const change of [
        { action: "assign", role: "default", model: pro, effort: "high" },
        { action: "save", preset: "Personal" }, { action: "use", preset: "Personal" },
      ]) {
        const scope = change.action === "save" ? "desktop" : "session";
        revision = (await writer.rpc<{ revision: string }>("models.configure", { revision, conversation: hub, change, scope,
          confirm: true })).revision;
      }
    } finally { writer.close(); }
    expect(await windowCase("model-hub-current", p.root)).toEqual(["Personal"]);
    const reader = await attach(options, undefined, caps);
    try {
      const restored = await reader.rpc<Center>("models.browse", { conversation: hub });
      expect(restored.active).toBeUndefined();
      expect(restored.presets).toEqual([]);
      expect(restored.roles.find(r => r.id === "default")).toMatchObject({ selector: flash, effort: "low" });
      const saved = readFileSync(settings(p), "utf8");
      expect(saved).not.toContain("Personal");
      expect(Bun.YAML.parse(saved)).toMatchObject({ modelRoles: { default: flash + ":low", slow: pro + ":high" } });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

test("M5.2 preserve a staged custom cycle across a confirmed group switch", async () => {
  await projectHost(bundles, async ({ p, options, posts }) => {
    expect(await windowCase("model-hub-pending", p.root)).toEqual(["reviewer"]);
    const reader = await attach(options, undefined, caps);
    try {
      const current = await reader.rpc<Center>("models.browse", { conversation: hub });
      const other = await reader.rpc<Center>("models.browse", { conversation: "other" });
      expect(current.active).toBe("Alpha");
      expect(other.active).toBeUndefined();
      for (const state of [current, other]) {
        const shared = state.roles.find(row => row.id === "reviewer");
        expect(shared).toMatchObject({ custom: true, cycle: 1, automatic: true });
        expect(shared?.selector).toBeUndefined();
      }
      expect(current.roles.find(r => r.id === "default")).toMatchObject({ selector: pro, effort: "high" });
      expect(other.roles.find(r => r.id === "default")).toMatchObject({ selector: flash, effort: "low" });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
});

test("M5.2 read the SDK advisor setting independently of its role assignment", async () => {
  for (const enabled of [false, true]) {
    const roles = config + `  advisor: ${pro}:high\nadvisor:\n  enabled: ${enabled}\n`;
    await projectHost({ conversation: "", config: roles }, async ({ p, posts }) => {
      const initial = readFileSync(settings(p));
      expect(await windowCase("model-hub-advisor", p.root)).toEqual({ configured: enabled, changes: 0 });
      expect(readFileSync(settings(p))).toEqual(initial);
      expect(posts).toHaveLength(0);
    });
  }
}, 60000);
