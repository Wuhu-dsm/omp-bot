import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import authorization from "../authorizations.json";
import { until } from "./fixture.ts";
import { start, withPrivateProfile } from "./host.ts";
import { privateScan } from "./input-protection.ts";
import { store } from "./named-secret-store.ts";
import { withoutRunner } from "./parity.ts";
import { all, finish, stage, writer } from "./preference-scenario.ts";
import { projectHost } from "./project-host.ts";
import { compileShell, windowCase } from "./shell.ts";
import { nonce } from "./tool-scenario.ts";

test("M5.3 distinguish SDK numeric defaults from removing local overrides", async () => {
  const project = "compaction:\n  thresholdTokens: 25000\n  thresholdPercent: 70\n";
  const path = "workspace/.omp/config.yml";
  await projectHost({ conversation: "", files: { [path]: project } }, async ({ p, options, posts }) => {
    const client = await writer(options);
    const view = async () => {
      const { revision, items } = await all(client, { tab: "context" });
      const rows = ["compaction.thresholdTokens", "compaction.thresholdPercent"].map(id => items.find(row => row.id === id)!);
      expect(rows.map(row => row.access)).toEqual(["setting", "setting"]);
      return { revision, rows };
    };
    try {
      await withoutRunner(p, async () => {
        const { revision, rows } = await view();
        expect(rows.map(row => row.configured)).toEqual([25000, 70]);
        for (const row of rows) {
          expect(row.choices).toContain("default");
          expect(row.initial).toBeNumber();
          await expect(stage(client, revision, { key: row.id, value: 777777 })).rejects.toThrow("invalid_query");
        }
        const ticket = await stage(client, revision, ...rows.map(row => ({ key: row.id, value: row.initial! })));
        expect((await finish(client, ticket.token, true)).applied).toBeTrue();
        const stored = await view();
        expect(stored.rows.map(row => row.configured)).toEqual(rows.map(row => row.initial));
        expect(stored.rows.map(row => row.stored)).toEqual([true, true]);
        const reset = await stage(client, stored.revision, ...rows.map(row => ({ key: row.id, reset: true as const })));
        expect((await finish(client, reset.token, true)).applied).toBeTrue();
        expect((await view()).rows).toEqual(rows);
        expect(readFileSync(join(p.root, path), "utf8")).toBe(project);
      });
      expect(posts).toEqual([]);
    } finally { client.close(); }
  });
}, 60000);

function panel(root: string, action: string) {
  return windowCase<Record<string, unknown>>("runtime-settings-" + action, root);
}

async function revokeDuring(root: string, action: string, revoke: () => void) {
  const marker = join(root, "settings-ready");
  expect(existsSync(marker)).toBe(false);
  const [result] = await Promise.all([panel(root, action), (async () => {
    await until(() => existsSync(marker), 18000, "native preference confirmation");
    revoke();
    writeFileSync(join(root, "settings-changed"), "", { mode: 0o600, flag: "wx" });
  })()]);
  return result;
}

test("M5.3 preview native options without publishing stale window drafts", async () => {
  await compileShell();
  await projectHost({ conversation: "" }, async ({ p, posts }) => {
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "options")).toEqual({ closed: 3, size: 17, scenes: 3 });
      expect(existsSync(join(p.root, "desktop.plist"))).toBe(true);
      expect(existsSync(join(p.agent, "desktop/config.yml"))).toBe(false);
      expect(posts).toEqual([]);
    });
  });
}, 360000);

test("M5.3 navigate search and confirm SDK edits in the settings window", async () => {
  await compileShell();
  const project = "steeringTarget: steer\ndefaultThinkingLevel: high\n";
  const delegated = authorization.providers.find(provider => provider.auxiliary)!;
  const advisor = { provider: delegated.id, model: delegated.models[0]! };
  await projectHost({ conversation: "", grant: { advisor }, config: "advisor:\n  enabled: true\n",
    files: { "workspace/.omp/config.yml": project } },
    async ({ p, options, posts, restart, grant }) => {
      const disk = join(p.agent, "desktop/config.yml");
      const automatic = async () => {
        const observer = await writer(options);
        try { return (await observer.rpc<{automatic: boolean}>("asides.list")).automatic; }
        finally { observer.close(); }
      };
      await withoutRunner(p, async () => {
        expect(await panel(p.root, "browse")).toEqual({ cancelled: 1, changes: 0 });
        expect(existsSync(disk)).toBe(false);
        expect(await automatic()).toBe(false);
        expect(await panel(p.root, "publish")).toEqual({ applied: 1, size: 18 });
        expect(await automatic()).toBe(true);
      });
      await restart();
      await withoutRunner(p, async () => {
        expect(await automatic()).toBe(true);
        expect(await panel(p.root, "reopen")).toEqual({ reset: 1, source: "project" });
        expect(await automatic()).toBe(false);
        const before = readFileSync(disk);
        const revoked = await revokeDuring(p.root, "stale", () => grant({ preferences: { readOnly: true } }));
        expect(revoked).toEqual({ applied: 0, closed: 0 });
        expect(readFileSync(disk)).toEqual(before);
        expect(readFileSync(join(p.workspace, ".omp/config.yml"), "utf8")).toBe(project);
      });
      expect(posts).toEqual([]);
    });
}, 360000);

test("M5.3 record restore and route keys from the settings surface", async () => {
  await compileShell();
  await projectHost({ conversation: "" }, async ({ p, posts }) => {
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "record")).toEqual({ closed: 4, restored: true });
      expect(existsSync(join(p.agent, "keybindings.json"))).toBe(false);
      expect(posts).toEqual([]);
    });
  });
}, 360000);

test("M5.3 lay out signed settings panels in narrow and wide windows", async () => {
  await compileShell();
  await projectHost({ conversation: "" }, async ({ p, posts }) => {
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "layout")).toEqual({ tabs: 10, widths: [608, 616, 1120], peek: [true, false] });
      expect(existsSync(join(p.root, "desktop.plist"))).toBe(false);
      expect(posts).toEqual([]);
    });
  });
}, 360000);

test("M5.4 inspect sources and constrain authorized tools in the native panel", async () => {
  await compileShell();
  const auth = { tools: ["bash", "read", "grep", "glob"], policies: { bash: "deny" as const } };
  const readonly = { ...auth, preferences: { readOnly: true } };
  await projectHost({ conversation: "", grant: auth }, async ({ p, posts, grant, restart }) => {
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "policy")).toEqual({ denied: ["bash", "glob", "grep", "read"], writes: 1 });
    });
    await restart();
    await withoutRunner(p, async () => {
      const file = join(p.agent, "desktop/config.yml"), saved = readFileSync(file);
      expect(await revokeDuring(p.root, "policy-reopen", () => grant(readonly))).toEqual({ written: 0 });
      expect(await panel(p.root, "readonly")).toEqual({ writable: false });
      expect(readFileSync(file)).toEqual(saved);
      expect(posts).toEqual([]);
    });
  });
  await withPrivateProfile(async options => {
    writeFileSync(join(options.p.root, "project.json"), JSON.stringify(auth), { mode: 0o600 });
    await start(options);
    await withoutRunner(options.p, async () => {
      expect(await panel(options.p.root, "personal")).toEqual({ tools: 0 });
    });
  });
}, 360000);

test("M5.4 confirm named secret management and restrict session delegation", async () => {
  await compileShell();
  const title = "approved-" + nonce(), value = "synthetic-" + nonce() + nonce();
  const auth = (manage: boolean, delegate: boolean) => ({ protectedInput: true,
    preferences: { namedSecrets: [{ title, manage, delegate }] } });
  await projectHost({ conversation: "", grant: auth(true, false) }, async ({ options, p, posts, grant }) => {
    await store(options, title, value, "seed");
    const source = join(p.agent, "secret-source/agent.db"), original = readFileSync(source);
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "secret-add")).toEqual({ writes: 1, inserts: 0 });
      await store(options, title, value, "check");
      grant(auth(false, true));
      expect(await panel(p.root, "secret-insert")).toEqual({ writes: 0, inserts: 1 });
      const revoked = await revokeDuring(p.root, "secret-revoke", () => grant({}));
      expect(revoked).toEqual({ writes: 0, inserts: 0 });
      expect(await panel(p.root, "secret-denied")).toEqual({ inserts: 0 });
      const writable = auth(true, false);
      grant({ ...writable, preferences: { ...writable.preferences, readOnly: true } });
      expect(await panel(p.root, "secret-readonly")).toEqual({ inserts: 0 });
      grant(writable);
      expect(await panel(p.root, "secret-remove")).toEqual({ writes: 1, inserts: 0 });
      await store(options, title, value, "removed");
      expect(readFileSync(source)).toEqual(original);
      expect(posts).toEqual([]);
      privateScan(p.root, value);
    });
  });
}, 360000);
