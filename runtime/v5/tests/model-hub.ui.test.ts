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
const config = "modelRoles:\n  default: kimi-code/k3.2-flash:low\n  slow: kimi-code/k3.1-pro:high\n";
const hub = "hub";
const flash = "k3.2-flash", pro = "k3.1-pro";
const mini = "gpt-5.4-mini", nano = "gpt-4.1-nano", text = "gpt-4";
const setup = { conversation: "", config };
const settings = (p: Profile) => join(p.agent, "desktop/config.yml");

test("M5.2 navigate the native model catalog without changing the session", async () => {
  await projectHost(setup, async ({ options, p, posts }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      const start = await browse();
      const result = await withoutRunner(p, () => windowCase<{ items: number; recent: number; ink: number; narrow: number }>(
        "model-hub-catalog", p.root));
      expect(result.items).toBe(5);
      expect(result.recent).toBe(start.recent);
      expect(result.ink).toBeGreaterThan(66);
      expect(result.narrow).toBeGreaterThan(22);
      expect((await browse()).revision).toBe(start.revision);
      expect(existsSync(settings(p))).toBeFalse();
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
      expect(custom).toMatchObject({ custom: true, selector: "kimi-code/" + pro, effort: "high", cycle: 1, automatic: false });
      expect(current.roles.find(r => r.id === "default")?.custom).toBeUndefined();
      expect(current.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + flash, effort: "low" });
      // SDK getKnownRoleIds includes the shared cycle, even in a session
      // with no explicit assignment for that role.
      const otherRole = elsewhere.roles.find(r => r.id === "reviewer");
      expect(otherRole).toMatchObject({ cycle: 1, automatic: true, custom: true });
      expect(otherRole?.selector).toBeUndefined();
      expect(otherRole?.effort).toBeUndefined();
      expect(readFileSync(settings(p), "utf8")).not.toContain(pro);
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
});

const fallback = { [flash]: [pro], [mini]: [nano, text] };
const recovery = { ...setup, grant: { fallback }, prepare: allowRecovery };

test("M5.2 edit permitted fallback chains and policy in the native hub", async () => {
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
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

const personalName = "Desk" + "w".repeat(60);
const bundles = {
  ...setup,
  config: config + [
    "modelPresets:", "  Alpha:", "    modelRoles:", "      default: kimi-code/k3.1-pro:high",
    "  Team:", "    modelRoles:", "      default: kimi-code/k3.2-flash:max", "",
  ].join("\n"),
};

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
      expect(await windowCase("model-hub-groups", p.root)).toEqual(["Alpha", "Team"]);
      const center = await browse();
      expect(center.active).toBe("Alpha");
      expect(center.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + pro, effort: "high" });
      expect(await windowCase("model-hub-menu", p.root)).toEqual({ preset: "Team" });
      const quick = await browse();
      expect(quick.active).toBe("Team");
      expect(quick.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + flash, effort: "max" });
      expect(quick.chains).toEqual(center.chains);
      expect(quick.roles.map(r => r.cycle)).toEqual(center.roles.map(r => r.cycle));
      expect(existsSync(settings(p))).toBeFalse();
      expect(await windowCase("model-hub-maintain", p.root)).toEqual(["Alpha", personalName, "Team"]);
      const saved = await browse();
      expect(saved.active).toBe(personalName);
      expect(saved.deletable).toEqual([personalName]);
      expect(await windowCase("model-hub-delete", p.root)).toEqual(["Alpha", "Team"]);
      const restored = await browse();
      expect(restored.active).toBeUndefined();
      expect(restored.deletable).toEqual([]);
      expect(restored.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + flash, effort: "low" });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 120000);

test("M5.2 block obsolete edits and revoked destinations in the native hub", async () => {
  await projectHost({ ...bundles, conversation: hub }, async ({ p, posts }) => {
    expect(await windowCase("model-hub-observer", p.root)).toEqual(["Alpha", "Team"]);
    expect(existsSync(settings(p))).toBeFalse();
    expect(posts).toHaveLength(0);
  });
  await projectHost(recovery, async ({ p, posts, grant, options }) => {
    const transition = windowCase("model-hub-revoke", p.root);
    let sent = false;
    const timer = setInterval(() => {
      if (!sent && existsSync(join(p.root, "model-grant-request"))) {
        sent = true;
        grant({ models: [flash] });
        writeFileSync(join(p.root, "model-grant-revoked"), "");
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
          expect(next.fallbackEnabled).toBeUndefined();
          expect(next.chains).toEqual([]);
        }
      } finally { reader.close(); }
      expect(existsSync(settings(p))).toBeFalse();
      expect(posts).toHaveLength(0);
    } finally { clearInterval(timer); }
  });
}, 60000);

test("M5.2 remove a native custom role and its shared dependencies only after confirmation", async () => {
  await projectHost(recovery, async ({ p, posts, options }) => {
    const reader = await attach(options, undefined, caps);
    try {
      const browse = () => reader.rpc<Center>("models.browse", { conversation: hub });
      const original = readFileSync(join(p.agent, "config.yml"));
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
      expect(readFileSync(join(p.agent, "config.yml"))).toEqual(original);
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
}, 60000);

test("M5.2 require explicit model write permission before claiming a welcome conversation", async () => {
  for (const readOnly of [true, false]) {
    await projectHost({ ...bundles, grant: { preferences: { readOnly } } }, async ({ p, posts, options }) => {
      const reader = await attach(options, undefined, caps);
      try {
        const result = await windowCase<{ claims: number; changed: boolean }>(
          readOnly ? "model-hub-welcome-locked" : "model-hub-welcome", p.root);
        expect(result).toEqual({ claims: readOnly ? 0 : 1, changed: !readOnly });
        const current = await reader.rpc<Center>("models.browse", { conversation: hub });
        expect(current.active).toBe(readOnly ? undefined : "Team");
        expect(current.roles.find(r => r.id === "default")?.effort).toBe(readOnly ? "low" : "max");
        expect(existsSync(settings(p))).toBeFalse();
        expect(posts).toHaveLength(0);
      } finally { reader.close(); }
    });
  }
}, 60000);

test("M5.2 preview restored SDK defaults before deleting the active preset", async () => {
  await projectHost(setup, async ({ p, posts, options }) => {
    const writer = await attach(options, hub, caps);
    const initial = readFileSync(join(p.agent, "config.yml"));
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
      expect(restored.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + flash, effort: "low" });
      expect(readFileSync(join(p.agent, "config.yml"))).toEqual(initial);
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
      expect(current.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + pro, effort: "high" });
      expect(other.roles.find(r => r.id === "default")).toMatchObject({ selector: "kimi-code/" + flash, effort: "low" });
      expect(posts).toHaveLength(0);
    } finally { reader.close(); }
  });
});

test("M5.2 disclose the independent advisor policy without inferring access from role assignment", async () => {
  const roles = config + "  advisor: kimi-code/k3.1-pro:high\nadvisor:\n  enabled: true\n";
  await projectHost({ conversation: "", config: roles }, async ({ p, grant, posts }) => {
    expect(await windowCase("model-hub-advisor", p.root)).toEqual({ status: "未授权", changes: 0 });
    grant({ advisor: { provider: "kimi-code", model: pro } });
    expect(await windowCase("model-hub-advisor", p.root)).toEqual({ status: "按请求核对", changes: 0 });
    expect(existsSync(settings(p))).toBeFalse();
    expect(posts).toHaveLength(0);
  });
}, 60000);
