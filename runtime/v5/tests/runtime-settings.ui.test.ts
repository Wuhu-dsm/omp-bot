import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until } from "./fixture.ts";
import { withoutRunner } from "./parity.ts";
import { all, finish, stage, writer } from "./preference-scenario.ts";
import { projectHost } from "./project-host.ts";
import { compileShell, windowCase } from "./shell.ts";

test("M5.3 distinguish SDK numeric defaults from resetting global values", async () => {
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
        expect(stored.rows.map(row => row.configured)).toEqual([25000, 70]);
        expect(stored.rows.map(row => row.source)).toEqual(["project", "project"]);
        const global = readFileSync(join(p.agent, "config.yml"), "utf8");
        for (const row of rows) expect(global).toContain(row.id.split(".")[1] + ": " + row.initial);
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
      const sdkConfig = join(p.agent, "config.yml"), before = readFileSync(sdkConfig);
      expect(await panel(p.root, "options")).toEqual({ closed: 3, size: 17 });
      expect(existsSync(join(p.root, "desktop.plist"))).toBe(true);
      expect(readFileSync(sdkConfig)).toEqual(before);
      expect(posts).toEqual([]);
    });
  });
}, 360000);

test("M5.3 navigate search and confirm SDK edits in the settings window", async () => {
  await compileShell();
  const project = "includeWorkspaceTree: true\n";
  await projectHost({ conversation: "", config: "advisor:\n  enabled: true\ndefaultThinkingLevel: high\n",
    files: { "workspace/.omp/config.yml": project } },
    async ({ p, options, posts, restart }) => {
      const disk = join(p.agent, "config.yml"), original = readFileSync(disk);
      const automatic = async () => {
        const observer = await writer(options);
        try { return (await observer.rpc<{automatic: boolean}>("asides.list")).automatic; }
        finally { observer.close(); }
      };
      await withoutRunner(p, async () => {
        expect(await panel(p.root, "browse")).toEqual({ cancelled: 1, changes: 0 });
        expect(readFileSync(disk)).toEqual(original);
        expect(await automatic()).toBe(false);
        expect(await panel(p.root, "publish")).toEqual({ applied: 1, size: 18 });
        expect(await automatic()).toBe(true);
      });
      await restart();
      await withoutRunner(p, async () => {
        expect(await automatic()).toBe(true);
        expect(await panel(p.root, "reopen")).toEqual({ reset: 1, source: "default" });
        expect(await automatic()).toBe(false);
        const before = readFileSync(disk);
        const revoked = await revokeDuring(p.root, "stale", () => writeFileSync(disk, Buffer.concat([before, Buffer.from("\n# concurrent edit\n")])));
        expect(revoked).toEqual({ applied: 0, closed: 0 });
        expect(readFileSync(disk, "utf8").trimEnd().endsWith("# concurrent edit")).toBeTrue();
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

test("M5.4 inspect SDK settings sources in the native panel", async () => {
  await compileShell();
  await projectHost({ conversation: "", config: "tools:\n  approvalMode: yolo\n" }, async ({ p, posts }) => {
    const file = join(p.agent, "config.yml"), original = readFileSync(file);
    await withoutRunner(p, async () => {
      expect(await panel(p.root, "sources")).toEqual({ internal: 218, approvalMode: "global" });
      expect(readFileSync(file)).toEqual(original);
      expect(posts).toEqual([]);
    });
  });
}, 360000);
