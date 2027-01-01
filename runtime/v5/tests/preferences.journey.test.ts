import { expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { all, change, finish, page, stage, writer } from "./preference-scenario.ts";
import { shortcutMap } from "../preference-values.ts";
import { compileDesktop, desktop } from "./desktop.ts";
import { attach, instance, start, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { withoutRunner } from "./parity.ts";
import { projectHost } from "./project-host.ts";
import { settingControls, settingSource } from "./setting-source.ts";
import { callTools, command, lastResults, nonce, rows, serviceChild, text } from "./tool-scenario.ts";
import { alive, until } from "./fixture.ts";
import { photo, upload } from "./photo.ts";
import { responseText } from "./project-reply.ts";
import type { Catalog } from "../protocol.ts";

test("M5.3 compare all ten SDK tabs conditions options and ranked search", async () => {
  const files = { "workspace/.omp/config.yml": "tier:\n  openai: flex\n" };
  await projectHost({ conversation: "", files, config: "defaultThinkingLevel: high\ntier:\n  openai: priority\n  anthropic: priority\n" },
    async ({ options, p, posts }) => {
      const client = await writer(options);
      const hidden = "providers.autoThinkingMaxEffort";
      try {
        await withoutRunner(p, async () => {
          for (const automatic of [false, true]) {
            if (automatic) await change(client, { key: "defaultThinkingLevel", value: "auto" });
            const actual = await all(client), reference = await settingSource(options);
            expect(reference.tiers).toContainEqual(["tier.anthropic", "priority", "global"]);
            expect(reference.tiers).toContainEqual(["tier.openai", "flex", "project"]);
            expect(reference.sampling.length).toBeGreaterThan(1);
            for (const [id, effective, source] of reference.tiers) {
              const item = actual.items.find(row => row.id === id);
              expect(item).toMatchObject({
                configured: effective, effective, source, consumer: "session", access: "readonly", reload: "next",
              });
              expect(item).not.toHaveProperty("reason");
            }
            for (const [id, effective] of reference.sampling)
              expect(actual.items.find(row => row.id === id)).toMatchObject({ effective, access: "setting" });
            await expect(stage(client, actual.revision, { key: "tier.openai", value: "priority" }))
              .rejects.toThrow("read_only");
            expect(reference.tabs).toHaveLength(10);
            expect(reference.panel).toHaveLength(510);
            expect(actual.tabs).toEqual(reference.tabs);
            const publicRows = actual.items.filter(row => row.tab !== "internal");
            expect(publicRows.map(row => [row.tab, row.id, row.group ?? null, row.visible, row.choices ?? null]))
              .toEqual(reference.panel);
            expect(publicRows.find(row => row.id === hidden)?.visible).toBe(automatic);
            const found = await all(client, { query: hidden });
            expect(found.items.some(item => item.id === hidden)).toBe(automatic);
            expect(found.items.every(item => item.visible)).toBe(true);
            if (!automatic) await expect(stage(client, actual.revision, { key: hidden, value: "max" }))
              .rejects.toThrow("read_only");
          }
          const reference = await settingSource(options);
          for (const [query, keys] of Object.entries(reference.ranked)) {
            expect(keys.length).toBeGreaterThan(0);
            const matches = (await all(client, { query })).items.filter(row => row.tab !== "internal");
            expect(matches.map(row => row.id)).toEqual(keys);
          }
          expect((await all(client, { query: "steering target" })).items[0]?.id).toBe("steeringTarget");
          expect((await all(client, { tab: "files", query: "steering target" })).items).toEqual([]);
          await expect(page(client, { offset: 64 })).rejects.toThrow("version_required");
          expect(posts).toHaveLength(0);
        });
      } finally { client.close(); }
    });
}, 50000);

test("M5.3 apply cancel reset and reopen settings against their real consumers", async () => {
  const config = "steeringTarget: aside\ndefaultThinkingLevel: max\n";
  const path = "workspace/.omp/config.yml", local = "steeringTarget: steer\ndefaultThinkingLevel: high\n";
  const filename = nonce() + ".txt";
  await projectHost({ conversation: "", config, idleMs: 1000, files: { [path]: local, ["workspace/" + filename]: nonce() } },
    async ({ options, p, posts, restart, sources }) => {
      const disk = join(p.agent, "config.yml"), original = readFileSync(disk);
      let client = await writer(options);
      const observe = async (automatic: boolean, effort: string, source: string) => {
        const { items } = await all(client);
        expect(items.find(row => row.id === "steeringTarget")).toMatchObject({
          effective: automatic ? "aside" : "steer", consumer: "aside", source, reload: "next",
        });
        expect(items.find(row => row.id === "defaultThinkingLevel")).toMatchObject({
          effective: effort, consumer: "session", source, reload: "next",
        });
        expect(await client.rpc("asides.list")).toMatchObject({ automatic });
        const choice = await client.rpc<{ items: { id: string; provider: string }[]; model: string; effort: string }>("models.list");
        const sdk = await settingSource(options, choice.items.find(row => row.id === choice.model));
        expect(sdk.steering).toBe(automatic ? "aside" : "steer");
        expect(sdk.selected?.fallback).toBe(effort);
        expect(sdk.selected?.own).toBeDefined();
        expect(choice.effort).toBe(sdk.selected!.resolved);
        const tree = items.find(row => row.id === "includeWorkspaceTree")?.effective;
        const prompt = nonce(), index = posts.length;
        await client.wait((await client.submit(prompt)).id);
        expect(posts).toHaveLength(index + 1);
        expect(posts[index]?.output_config?.effort).toBe(sdk.selected!.resolved);
        expect(JSON.stringify(posts[index]!.system).includes(filename)).toBe(tree === true);
        expect(JSON.stringify(posts[index]?.messages.at(-1))).toContain(prompt);
        expect(sources[index]).toBe("https://api.kimi.com/coding/v1/messages");
        expect(readFileSync(join(p.root, path), "utf8")).toBe(local);
      };
      try {
        await withoutRunner(p, async () => {
          const server = instance(options).pid, query = { query: "defaultThinkingLevel" };
          const effort = async () => (await page(client, query)).items.find(row => row.id === query.query);
          expect(await effort()).toMatchObject({ effective: "high", source: "project" });
          const reader = () => serviceChild(options, "server", "/runner/main\\.ts --preferences-reader( |$)");
          const pid = reader();
          expect(pid).toBeGreaterThan(0);
          const parked = join(p.root, "parked-workspace");
          renameSync(p.workspace, parked);
          try { await expect(page(client, query)).rejects.toThrow("unavailable"); }
          finally { renameSync(parked, p.workspace); }
          expect(reader()).toBe(pid);
          expect(await effort()).toMatchObject({ effective: "high", source: "project" });
          await until(() => !alive(pid), options.idleMs + 5000, "idle preferences reader exit");
          const project = join(p.root, path);
          writeFileSync(project, local.replace("defaultThinkingLevel: high", "defaultThinkingLevel: low"));
          try { expect(await effort()).toMatchObject({ effective: "low", source: "project" }); }
          finally { writeFileSync(project, local); }
          expect(instance(options).pid).toBe(server);
          expect(posts).toHaveLength(0);
          await change(client, { key: "defaultThinkingLevel", value: "low" }, false);
          await change(client, { key: "steeringTarget", value: "aside" }, false);
          expect(readFileSync(disk)).toEqual(original);
        });
        await observe(false, "high", "project");
        const originalRevision = (await page(client)).revision;
        const unchanged = await change(client, { key: "steeringTarget", value: "aside" });
        expect(unchanged.revision).toBe(originalRevision);
        expect(readFileSync(disk)).toEqual(original);
        await change(client, { key: "includeWorkspaceTree", value: true });
        await change(client, { key: "defaultThinkingLevel", value: "low" });
        expect(statSync(disk).mode & 0o777).toBe(0o600);
        const saved = readFileSync(disk);
        await observe(false, "high", "project");
        client.close();
        await restart();
        client = await writer(options);
        await change(client, { key: "defaultThinkingLevel", reset: true }, false);
        expect(readFileSync(disk)).toEqual(saved);
        await observe(false, "high", "project");
        await change(client, { key: "defaultThinkingLevel", reset: true });
        await change(client, { key: "steeringTarget", reset: true });
        await change(client, { key: "includeWorkspaceTree", reset: true });
        await observe(false, "high", "project");
        expect(posts).toHaveLength(4);
      } finally { client.close(); }
    });
}, 60000);

test("M5.4 partition internal paths and reject untrusted values without disclosure", async () => {
  const marker = nonce(), secret = nonce(), path = "/private/" + nonce();
  const config = "tui:\n  titlePrefix: " + path + "\nlive:\n  apiKey: " + secret + "\n";
  const files = { "workspace/.omp/config.yml": "contextFiles:\n  extra: [" + marker + "]\ntools:\n  approvalMode: yolo\n" };
  await projectHost({ config, files, conversation: "" }, async ({ p, options, posts, peer }) => {
    const client = await writer(options);
    const observer = await attach(options, undefined, ["desktop", "preferences"]);
    try {
      await withoutRunner(p, async () => {
        await expect(page(peer)).rejects.toThrow("capability_required");
        const result = await all(client), reference = await settingSource(options);
        const panel = new Set(reference.panel.map(row => row[1]));
        expect(result.items.map(row => row.id).sort()).toEqual([...reference.keys].sort());
        const internal = result.items.filter(item => item.tab === "internal");
        expect(internal).toHaveLength(218);
        expect(internal.map(item => item.id)).toEqual(reference.keys.filter(id => !panel.has(id)));
        const row = (key: string) => result.items.find(item => item.id === key);
        expect(row("live.apiKey")).toMatchObject({ access: "dedicated", source: "global" });
        expect(row("live.apiKey")?.configured).toBeUndefined();
        expect(row("cycleOrder")?.access).toBe("dedicated");
        expect(row("setupVersion")?.access).toBe("readonly");
        expect(row("tui.titlePrefix")?.access).toBe("readonly");
        expect(row("contextFiles.extra")).toMatchObject({ access: "file", source: "project", visible: false });
        expect(row("tools.approvalMode")).toMatchObject({
          access: "setting", consumer: "session", source: "project", configured: "yolo", effective: "yolo",
        });
        const dispatcher = async (key: string) => stage(client, result.revision, { key, value: "aside" });
        for (const key of ["missingKey", "live.apiKey", "tui.titlePrefix", "contextFiles.extra",
          "tools.approval", "modelRoles", "cycleOrder", "setupVersion", "workspace.additionalDirectories"]) {
          await expect(dispatcher(key)).rejects.toThrow("read_only");
        }
        for (const value of [0.37, "0.7", true]) await expect(stage(client, result.revision,
          { key: "temperature", value })).rejects.toThrow("invalid_query");
        for (const value of [marker, path, secret, p.agent, p.workspace]) {
          expect(JSON.stringify(result)).not.toContain(value);
          expect((await page(client, { query: value })).items).toHaveLength(0);
        }
        expect(await observer.rpc("sessions.edit", { conversation: "a" })).toMatchObject({ access: "observe" });
        expect((await page(observer)).writable).toBe(false);
        await expect(stage(observer, result.revision, { key: "steeringTarget", value: "aside" }))
          .rejects.toThrow("read_only");
        writeFileSync(join(p.workspace, ".omp/config.yml"), "contextFiles:\n  extra: [" + path + "]\n");
        expect(JSON.stringify(await all(client))).not.toContain(path);
        expect(existsSync(join(p.agent, "desktop"))).toBe(false);
        expect(posts).toHaveLength(0);
        for (const log of ["server.log", "runner.log"]) if (existsSync(join(p.bot, log))) {
          const data = readFileSync(join(p.bot, log), "utf8");
          expect(data).not.toContain(secret);
          expect(data).not.toContain(path);
        }
      });
    } finally { observer.close(); client.close(); }
  });
}, 45000);

test("M5.4 fence confirmations by client revision authorization and private root", async () => {
  await projectHost({ conversation: "", files: { "workspace/.omp/config.yml": "steeringTarget: steer\n" } },
    async ({ p, options, posts, restart }) => {
      let client = await writer(options);
      const second = await attach(options, "b", ["desktop", "preferences"]);
      const edit = { key: "steeringTarget", value: "aside" };
      const pending = async () => stage(client, (await page(client)).revision, edit);
      const root = p.agent, target = join(root, "config.yml");
      const baseline = readFileSync(target);
      const project = join(p.workspace, ".omp/config.yml");
      const original = readFileSync(project);
      try {
        const first = await pending();
        await expect(finish(second, first.token, true)).rejects.toThrow("stale_version");
        expect(await finish(client, first.token, false)).toMatchObject({ applied: false });
        await expect(finish(client, first.token, true)).rejects.toThrow("stale_version");
        const old = await pending();
        writeFileSync(project, "steeringTarget: aside\n");
        await expect(finish(client, old.token, true)).rejects.toThrow("stale_version");
        await expect(page(client, { offset: 64, revision: old.revision })).rejects.toThrow("stale_version");
        writeFileSync(project, original);
        const switched = await pending();
        await client.rpc("sessions.edit", { conversation: "c" });
        await client.rpc("sessions.edit", { conversation: "a" });
        await expect(finish(client, switched.token, true)).rejects.toThrow("stale_version");
        const abandoned = await pending();
        client.close();
        second.close();
        await restart();
        client = await writer(options);
        await expect(finish(client, abandoned.token, true)).rejects.toThrow("stale_version");
        expect(readFileSync(target)).toEqual(baseline);
        const rival = await attach(options, "b", ["desktop", "preferences"]);
        try {
          const one = await pending();
          const two = await stage(rival, one.revision, { key: "temperature", value: 0.7 });
          const results = await Promise.allSettled([finish(client, one.token, true), finish(rival, two.token, true)]);
          expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
          expect(results.filter(result => result.status === "rejected").map(result => result.reason.message))
            .toEqual(["stale_version"]);
          const key = results[0]!.status === "fulfilled" ? edit.key : "temperature";
          expect((await all(client)).items.find(row => row.id === key)?.stored).toBe(true);
        } finally { rival.close(); }
        const bytes = readFileSync(target);
        await withPrivateProfile(async other => {
          const file = join(other.p.agent, "config.yml");
          const sentinel = "steeringTarget: steer\ntui:\n  titlePrefix: " + nonce() + "\n";
          writeFileSync(file, sentinel, { mode: 0o600 });
          const prior = await pending();
          renameSync(root, root + ".bak");
          symlinkSync(other.p.agent, root);
          try {
            await expect(finish(client, prior.token, true)).rejects.toThrow("read_only");
            await expect(page(client)).rejects.toThrow("read_only");
            expect(readFileSync(file, "utf8")).toBe(sentinel);
          } finally { unlinkSync(root); renameSync(root + ".bak", root); }
          linkSync(target, join(other.p.agent, "link"));
          await expect(page(client)).rejects.toThrow("unavailable");
        });
        chmodSync(root, 0o755);
        await expect(page(client)).rejects.toThrow("read_only");
        chmodSync(root, 0o700);
        expect(readFileSync(target)).toEqual(bytes);
        expect(readFileSync(project)).toEqual(original);
        expect(posts).toHaveLength(0);
      } finally { second.close(); client.close(); }
    });
}, 50000);

test("M5.4 use SDK approval configuration on the actual tools", async () => {
  const calls = Array.from({ length: 2 }, () => [
    command("read", { path: "seed.txt" }),
    command("grep", { path: "search.txt", pattern: "probe" }),
  ] as const);
  await projectHost({ conversation: "", config: "tools:\n  approvalMode: yolo\n",
    answer: (_, index) => index % 2 ? streamReply(nonce()) : callTools(...calls[index / 2]!),
  }, async ({ p, options, posts, restart }) => {
    const local = join(p.workspace, ".omp", "config.yml");
    const contents = nonce(), searchable = nonce();
    writeFileSync(join(p.workspace, "seed.txt"), contents);
    writeFileSync(join(p.workspace, "search.txt"), "probe " + searchable);
    let client = await writer(options);
    try {
      for (const denied of [false, true]) {
        mkdirSync(join(p.workspace, ".omp"), { recursive: true, mode: 0o700 });
        writeFileSync(local, "tools:\n  approval:\n    read: " + (denied ? "deny" : "allow") + "\n");
        const index = posts.length;
        await client.wait((await client.submit(nonce())).id);
        const request = posts[index]!, results = lastResults(posts[index + 1]!);
        expect(request.tools.map(item => item.name)).toEqual(expect.arrayContaining(["read", "grep"]));
        expect(results).toHaveLength(2);
        const [read, grep] = calls[index / 2]!;
        for (const [call, marker] of [[read, contents], [grep, searchable]] as const) {
          const result = results.find(row => row.tool_use_id === call.id);
          expect(result, "SDK results include the submitted call ID " + call.id).toBeDefined();
          const blocked = denied && call === read;
          expect(!!result!.is_error).toBe(blocked);
          expect(text(result!).includes(marker)).toBe(!blocked);
          const saved = rows(p).filter(row => row.message?.role === "toolResult" && row.message.toolCallId === call.id);
          expect(saved.at(-1)?.message).toMatchObject({ toolName: call.name, isError: blocked });
          expect(saved.at(-1)?.message?.content[0]?.text).toBe(text(result!));
        }
        expect(client.frames.some(frame => frame.method === "approval.request")).toBe(false);
        if (!denied) {
          client.close();
          await restart();
          client = await writer(options);
        }
      }
    } finally { client.close(); }
  });
}, 50000);

test("M5.4 use the same SDK settings entry point for both workspaces", async () => {
  await withPrivateProfile(async options => {
    const { p } = options;
    const workingCopy = join(p.workspace, ".omp", "config.yml");
    mkdirSync(join(p.workspace, ".omp"), { recursive: true, mode: 0o700 });
    writeFileSync(workingCopy, "steeringTarget: steer\n", { mode: 0o600 });
    const nativeFile = join(p.agent, "config.yaml"), defaultName = join(p.agent, "config.yml");
    writeFileSync(nativeFile, "steeringTarget: steer\nincludeWorkspaceTree: true\n", { mode: 0o600 });
    const contents = readFileSync(nativeFile);
    await start(options);
    const first = await writer(options);
    try {
      await withoutRunner(p, async () => {
        const { revision } = await page(first);
        const edit = { key: "steeringTarget", value: "aside" };
        const cancelled = await stage(first, revision, edit);
        const preview = await all(first, { revision, preview: cancelled.token });
        expect(preview.items.find(item => item.id === edit.key)).toMatchObject({
          configured: "steer", effective: "steer", source: "project", stored: true,
        });
        await finish(first, cancelled.token, false);
        expect(readFileSync(nativeFile)).toEqual(contents);
        await change(first, edit);
        expect((await settingSource(options)).steering).toBe("steer");
        expect(readFileSync(nativeFile, "utf8")).toContain("steeringTarget: aside");
        expect(readFileSync(nativeFile, "utf8")).toContain("includeWorkspaceTree: true");
        expect(existsSync(defaultName)).toBe(false);
        expect(readFileSync(workingCopy, "utf8")).toBe("steeringTarget: steer\n");
      });
    } finally { first.close(); }
    await stopPrivateService(options);
    await withPrivateProfile(async second => {
      writeFileSync(join(second.p.agent, "config.yaml"), readFileSync(nativeFile), { mode: 0o600 });
      await start(second);
      const client = await writer(second);
      try {
        await withoutRunner(second.p, async () => {
          expect((await all(client)).items.find(row => row.id === "steeringTarget")).toMatchObject({
            configured: "aside", effective: "aside", source: "global", stored: true,
          });
          expect((await settingSource(second)).steering).toBe("aside");
        });
      } finally { client.close(); }
    });
  });
}, 45000);

test("M5.4 read native workspace settings through the standard entry point", async () => {
  await withPrivateProfile(async options => {
    const { p } = options;
    const privateFile = join(p.bot, "unrelated"), marker = nonce();
    const config = join(p.agent, "config.yml"), dot = join(p.workspace, ".omp"), workspace = join(dot, "config.yml");
    writeFileSync(privateFile, marker, { mode: 0o600 });
    await start(options);
    const reader = await writer(options);
    try {
      await withoutRunner(p, async () => {
        const check = async (source: string) => {
          const current = await all(reader), { switches, tiers } = await settingControls(options);
          for (const entry of switches) {
            expect(entry.source).toBe(source);
            expect(current.items.find(row => row.id === entry.id)).toMatchObject({
              ...entry, effective: entry.configured, consumer: "session", reload: "next",
            });
          }
          for (const [id, effective, source] of tiers) expect(current.items.find(row => row.id === id))
            .toMatchObject({ source, configured: effective, effective, access: "readonly" });
          expect(JSON.stringify(current)).not.toContain(marker);
          expect(await reader.rpc("models.list")).toMatchObject({ items: [], model: "" });
          return current.revision;
        };
        const baseline = await check("default");
        writeFileSync(config, "images:\n  noAutoResize: true\nretry:\n  enabled: false\ntier:\n  openai: flex\n", { mode: 0o600 });
        const configured = await check("global");
        expect(configured).not.toBe(baseline);
        mkdirSync(dot, { recursive: true, mode: 0o700 });
        const override = JSON.stringify({ images: { noAutoResize: false }, retry: { enabled: true }, tier: { openai: "priority" } });
        for (const file of [workspace, join(dot, "settings.json")]) {
          writeFileSync(file, override, { mode: 0o600 });
          expect(await check("project")).not.toBe(configured);
          unlinkSync(file);
          expect(await check("global")).toBe(configured);
        }
        const alternate = join(dot, "config.yaml");
        writeFileSync(alternate, override, { mode: 0o600 });
        await check("global");
        unlinkSync(alternate);
        symlinkSync(privateFile, workspace);
        try { await expect(page(reader)).rejects.toThrow(); }
        finally { unlinkSync(workspace); }
        expect(readFileSync(privateFile, "utf8")).toBe(marker);
      });
    } finally { reader.close(); }
  });
}, 45000);

test("M5.3 record and resolve native shortcuts through the SDK and Swift", async () => {
  await compileDesktop();
  await projectHost({ conversation: "", config: "steeringTarget: steer\n" },
    async ({ p, options, posts }) => {
      const client = await attach(options, undefined, ["desktop", "preferences"]);
      const guest = await attach(options, undefined, ["desktop"]);
      const config = join(p.agent, "config.yml"), keys = join(p.agent, "keybindings.json");
      const before = readFileSync(config);
      try {
        await withoutRunner(p, async () => {
          await expect(guest.rpc("settings.shortcuts", { bindings: {} })).rejects.toThrow("capability_required");
          const reference = await settingSource(options);
          const normalized = shortcutMap.parse(await client.rpc("settings.shortcuts", {
            bindings: { temporary: "super+shift+m", usage: "SUPER+M" },
          }));
          expect(normalized.bindings.models).toEqual(normalized.bindings.temporary);
          expect(normalized.bindings.usage).toEqual(normalized.bindings.models);
          expect(normalized.quick.id).toBe(reference.quick);
          expect(normalized.backward.id).toBe(reference.backward);
          expect(normalized.bindings.cycle.id).toBe(reference.shortcuts[2]!);
          expect(normalized.bindings.models.id).toBe(reference.shortcuts[0]!);
          const result = await desktop<Record<string, unknown>>(p.root, "shortcuts-native");
          expect(result.defaults).toEqual(reference.shortcuts);
          expect(result.protected).toEqual([false, false, false]);
          expect(result.conflicts).toEqual(["usage"]);
          expect(result.rejected).toBe(2);
          expect(result.cancelled).toBe(true);
          expect(result.before).toEqual(["", "models"]);
          expect(result.after).toEqual(["models", "", "usage", "", "", ""]);
          expect(result.modified).toEqual(["models", "usage"]);
          const reopened = await desktop<Record<string, unknown>>(p.root, "shortcuts-reopen");
          expect(reopened).toEqual({ saved: "models", modified: ["models", "usage"], single: "models",
            remaining: ["usage"], reset: [], usage: "usage" });
          expect(await desktop(p.root, "shortcuts-read")).toEqual({ modified: [], models: "models", usage: "usage" });
          expect(readFileSync(config)).toEqual(before);
          expect(existsSync(keys)).toBe(false);
          expect(posts).toHaveLength(0);
        });
      } finally { client.close(); guest.close(); }
    });
}, 90000);

test("M5.4 reject old per-tool restriction actions", async () => {
  const toolSettings = "  approval:\n    read: deny\n";
  await projectHost({ conversation: "", toolSettings }, async ({ options, p, posts }) => {
    const client = await writer(options);
    try {
      await withoutRunner(p, async () => {
        const file = join(p.agent, "config.yml"), original = readFileSync(file);
        const data = await all(client);
        expect(data.items.find(row => row.id === "tools.approval")?.access).toBe("file");
        for (const tool of ["read", "grep", "unregistered", "mcp__alpha_untrusted"]) {
          const old = await attach(options, undefined, ["desktop", "preferences"]);
          try {
            await expect(old.rpc("settings.stage", {
              revision: data.revision, edits: [{ key: "tools.approval", tool, value: "deny" }],
            })).rejects.toThrow("disconnected");
          } finally { old.close(); }
        }
        expect(readFileSync(file)).toEqual(original);
        expect(posts).toHaveLength(0);
      });
    } finally { client.close(); }
  });
}, 30000);

test("M5.3 keep the SDK role cycle and the settings layer consistent", async () => {
  await projectHost({ conversation: "", config: "steeringTarget: steer\n" }, async ({ p, options, posts, restart }) => {
    const connect = () => attach(options, "a", ["desktop", "preferences", "models", "modelCenter"]);
    let client = await connect();
    try {
      const browse = () => client.rpc<{ revision: string; roles: { id: string; cycle?: number }[] }>(
        "models.browse", { conversation: "a" });
      const switchRoles = (revision: string, roles: string[], confirm: boolean) =>
        client.rpc<{ applied: boolean; revision: string }>("models.configure",
          { conversation: "a", revision, confirm, change: { action: "order", roles } });
      const order = ["default", "slow"], setting = { key: "steeringTarget", value: "aside" };
      const file = join(p.agent, "config.yml");
      const active = async (expected: boolean) => {
        const center = await browse();
        expect(center.roles.filter(row => row.cycle).sort((a, b) => a.cycle! - b.cycle!).map(row => row.id))
          .toEqual(order);
        const state = await all(client);
        expect(state.revision).toBe(center.revision);
        expect(state.items.find(item => item.id === "cycleOrder")).toMatchObject({
          access: "dedicated", stored: true, source: "global", consumer: "session",
        });
        expect(state.items.find(item => item.id === setting.key)?.effective).toBe(expected ? "aside" : "steer");
        expect(await client.rpc("asides.list")).toMatchObject({ automatic: expected });
        return center.revision;
      };
      await withoutRunner(p, async () => {
        const initial = await browse();
        expect((await page(client)).revision).toBe(initial.revision);
        const ticket = await stage(client, initial.revision, setting);
        await expect(stage(client, initial.revision, { key: "cycleOrder", value: "default" })).rejects.toThrow("read_only");
        await expect(finish(client, ticket.token, true)).rejects.toThrow("stale_version");
        const old = await stage(client, initial.revision, setting);
        const saved = await switchRoles(initial.revision, order, true);
        expect(saved.applied).toBeTrue();
        await expect(finish(client, old.token, true)).rejects.toThrow("stale_version");
        expect(await active(false)).toBe(saved.revision);
        const before = readFileSync(file);
        await change(client, setting, false);
        expect(readFileSync(file)).toEqual(before);
        await change(client, setting);
        await expect(switchRoles(saved.revision, [...order].reverse(), true)).rejects.toThrow("stale_version");
        const revision = await active(true);
        const snapshot = readFileSync(file);
        expect(await switchRoles(revision, [...order].reverse(), false)).toEqual({ applied: false, revision });
        expect(readFileSync(file)).toEqual(snapshot);
      });
      client.close();
      await restart();
      client = await connect();
      await withoutRunner(p, async () => {
        await active(true);
        await change(client, { key: setting.key, reset: true });
        await active(false);
        expect(readFileSync(file, "utf8")).toContain("cycleOrder:");
        expect(posts).toHaveLength(0);
      });
    } finally { client.close(); }
  });
}, 60000);

test("M5.3 enforce sampling and image preferences on new and historical inputs", async () => {
  const config = "images:\n  noAutoResize: true\n  blockImages: false\ntemperature: 0.2\n";
  await projectHost({ conversation: "", config, answer: () => responseText(nonce()) },
    async ({ options, p, posts, sources, restart }) => {
      let client = await writer(options, "queue");
      try {
        const conversation = "a";
        const list = () => client.rpc<Catalog>("models.list", { conversation });
        const target = (await list()).items.find(row => row.provider === "openai" &&
          row.vision && !row.levels.length)!;
        expect(target).toBeDefined();
        const model = target.id, sdkModel = (await settingSource(options, target)).selected;
        expect(sdkModel).toBeDefined();
        await client.rpc("models.choose", { model, conversation });
        const picture = async () => {
          const part = upload(photo(24), conversation, nonce());
          await client.rpc("attachments.put", part);
          return { data: part.data, intent: { conversation, request: part.request, text: nonce(), images: [part.sha256] } };
        };
        const previous = await picture();
        const inspect = async (blocked: boolean, temperature: number, source: string) => {
          const settings = await all(client);
          for (const [id, effective] of [["images.blockImages", blocked], ["temperature", temperature]]) {
            expect(settings.items.find(row => row.id === id)).toMatchObject({ effective, source });
          }
          const current = await list();
          expect(current.model).toBe(model);
          expect(current.items.find(item => item.id === model)?.vision).toBe(!blocked);
        };
        const send = async (blocked: boolean, temperature: number | undefined, attachment?: typeof previous) => {
          const index = posts.length;
          const intent = attachment?.intent ?? { conversation, request: nonce(), text: nonce() };
          const run = await client.rpc<{ id: string }>("runs.submit", intent);
          await client.wait(run.id);
          expect(posts).toHaveLength(index + 1);
          expect(sources[index]).toBe("https://api.openai.com/v1/responses");
          const body = posts[index]!, content = JSON.stringify(body.input);
          expect(body.model).toBe(sdkModel!.id);
          expect(body.temperature).toBe(temperature);
          expect(content).toContain(intent.text);
          expect(content.includes(previous.data)).toBe(!blocked);
          if (blocked) {
            expect(content).toContain("Image reading is disabled.");
            expect(content).not.toContain("input_image");
          }
          if (attachment) expect(content).toContain(attachment.data);
        };
        await inspect(false, 0.2, "global");
        await send(false, 0.2, previous);
        const edits = [{ key: "images.blockImages", value: true }, { key: "temperature", value: 0.7 }];
        for (const edit of edits) await change(client, edit, false);
        await inspect(false, 0.2, "global");
        await send(false, 0.2);
        for (const edit of edits) await change(client, edit);
        await inspect(true, 0.7, "global");
        const refused = await picture(), index = posts.length;
        await expect(client.rpc("runs.submit", refused.intent)).rejects.toThrow("attachment_unavailable");
        const queued = await picture();
        await expect(client.rpc("queue.add", { ...queued.intent, mode: "followUp" })).rejects.toThrow("attachment_unavailable");
        expect(posts).toHaveLength(index);
        await send(true, 0.7);
        client.close();
        await restart();
        client = await writer(options, "queue");
        await inspect(true, 0.7, "global");
        await send(true, 0.7);
        for (const { key } of edits) await change(client, { key, reset: true });
        const reference = await settingSource(options);
        const temperature = reference.sampling.find(([id]) => id === "temperature")?.[1];
        await send(false, typeof temperature === "number" && temperature >= 0 ? temperature : undefined, await picture());
        expect(JSON.stringify(posts)).not.toContain(refused.data);
        expect(JSON.stringify(posts)).not.toContain(queued.data);
        expect(readFileSync(join(p.agent, "config.yml"), "utf8")).toContain("noAutoResize: true");
      } finally { client.close(); }
    });
}, 70000);
