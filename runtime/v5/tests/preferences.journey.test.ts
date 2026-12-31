import { expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { all, change, finish, page, stage, writer } from "./preference-scenario.ts";
import { childEnv, personalKeyPath } from "../profile.ts";
import authorization from "../authorizations.json";
import { configurationKey, isolatedCommand } from "../project.ts";
import { projected } from "../server/models.ts";
import { settingsProjection, shortcutMap } from "../preference-values.ts";
import { compileDesktop, desktop } from "./desktop.ts";
import { attach, instance, launch, start, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { withoutRunner } from "./parity.ts";
import { projectHost } from "./project-host.ts";
import { settingSource } from "./setting-source.ts";
import { callTools, command, lastResults, nonce, serviceChild, startProject, text } from "./tool-scenario.ts";
import { alive, until, type Peer } from "./fixture.ts";
import { photo, upload } from "./photo.ts";
import { responseText } from "./project-reply.ts";
import type { Catalog } from "../protocol.ts";

test("M5.3 compare all ten SDK tabs conditions options and ranked search", async () => {
  const files = { "workspace/.omp/config.yml": "defaultThinkingLevel: high\ntier:\n  openai: flex\n" };
  await projectHost({ conversation: "", files, config: "tier:\n  openai: priority\n  anthropic: priority\n" },
    async ({ options, p, posts }) => {
      const client = await writer(options);
      const hidden = "providers.autoThinkingMaxEffort";
      try {
        await withoutRunner(p, async () => {
          for (const automatic of [false, true]) {
            if (automatic) await change(client, { key: "defaultThinkingLevel", value: "auto" });
            const actual = await all(client), reference = await settingSource(options);
            expect(reference.tiers).toContainEqual(["tier.anthropic", "priority"]);
            expect(reference.sampling.length).toBeGreaterThan(1);
            for (const [id, effective] of reference.tiers)
              expect(actual.items.find(row => row.id === id)).toMatchObject({ effective, access: "policy" });
            for (const [id, effective] of reference.sampling)
              expect(actual.items.find(row => row.id === id)).toMatchObject({ effective, access: "setting" });
            expect(actual.items.find(row => row.id === "tier.openai")).toMatchObject({
              configured: "flex", effective: "priority", source: "project",
            });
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
      const disk = join(p.agent, "desktop/config.yml");
      const system = join(p.agent, "config.yml"), original = readFileSync(system);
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
        expect(items.find(row => row.id === "includeWorkspaceTree")?.effective).toBe(automatic);
        const prompt = nonce(), index = posts.length;
        await client.wait((await client.submit(prompt)).id);
        expect(posts).toHaveLength(index + 1);
        expect(posts[index]?.output_config?.effort).toBe(sdk.selected!.resolved);
        expect(JSON.stringify(posts[index]!.system).includes(filename)).toBe(automatic);
        expect(JSON.stringify(posts[index]?.messages.at(-1))).toContain(prompt);
        expect(sources[index]).toBe("https://api.kimi.com/coding/v1/messages");
        expect(readFileSync(system)).toEqual(original);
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
          expect(existsSync(disk)).toBe(false);
        });
        await observe(false, "high", "project");
        await change(client, { key: "steeringTarget", value: "aside" });
        await change(client, { key: "includeWorkspaceTree", value: true });
        await change(client, { key: "defaultThinkingLevel", value: "low" });
        expect(statSync(disk).mode & 0o777).toBe(0o600);
        expect(statSync(join(p.agent, "desktop")).mode & 0o777).toBe(0o700);
        const saved = readFileSync(disk);
        await observe(true, "low", "runtime");
        client.close();
        await restart();
        client = await writer(options);
        await change(client, { key: "defaultThinkingLevel", reset: true }, false);
        expect(readFileSync(disk)).toEqual(saved);
        await observe(true, "low", "runtime");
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
          access: "policy", configured: "yolo", effective: "always-ask", reason: "host-limit",
        });
        const dispatcher = async (key: string) => stage(client, result.revision, { key, value: "aside" });
        for (const key of ["missingKey", "live.apiKey", "tui.titlePrefix", "contextFiles.extra",
          "tools.approvalMode", "tools.approval", "modelRoles", "cycleOrder", "setupVersion", "workspace.additionalDirectories"]) {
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
        await expect(page(client)).rejects.toThrow("unavailable");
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
    async ({ p, options, posts, restart, grant }) => {
      let client = await writer(options);
      const second = await attach(options, "b", ["desktop", "preferences"]);
      const edit = { key: "steeringTarget", value: "aside" };
      const pending = async () => stage(client, (await page(client)).revision, edit);
      const root = join(p.agent, "desktop"), target = join(root, "config.yml");
      const project = join(p.workspace, ".omp/config.yml");
      const original = readFileSync(project);
      try {
        const first = await pending();
        await expect(finish(second, first.token, true)).rejects.toThrow("stale_version");
        expect(await finish(client, first.token, false)).toMatchObject({ applied: false });
        await expect(finish(client, first.token, true)).rejects.toThrow("stale_version");
        const old = await pending();
        grant({ preferences: { readOnly: true } });
        expect((await page(client)).writable).toBe(false);
        await expect(finish(client, old.token, true)).rejects.toThrow("stale_version");
        await expect(pending()).rejects.toThrow("read_only");
        await expect(page(client, { offset: 64, revision: old.revision })).rejects.toThrow("stale_version");
        grant({});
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
        expect(existsSync(root)).toBe(false);
        const rival = await attach(options, "b", ["desktop", "preferences"]);
        try {
          const one = await pending();
          const two = await stage(rival, one.revision, { key: "temperature", value: 0.7 });
          const results = await Promise.allSettled([finish(client, one.token, true), finish(rival, two.token, true)]);
          expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
          expect(results.filter(result => result.status === "rejected").map(result => result.reason.message))
            .toEqual(["stale_version"]);
          const stored = (await all(client)).items.filter(row => row.stored);
          expect(stored.map(row => row.id)).toEqual([results[0]!.status === "fulfilled" ? edit.key : "temperature"]);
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

test("M5.4 enforce confirmed trust restrictions on the actual SDK tool", async () => {
  const calls = Array.from({ length: 5 }, () => command("read", { path: "seed.txt" }));
  const edit = { key: "tools.approval", tool: "read" };
  const local = "tools:\n  approval:\n    read: allow\n";
  const access = { tools: ["read", "bash"] };
  await projectHost({ conversation: "", grant: access, files: { "workspace/.omp/config.yml": local },
    answer: (_, index) => index % 2 ? streamReply(nonce()) : callTools(calls[index / 2]!) },
    async ({ p, options, grant, restart, posts }) => {
      let client = await writer(options);
      const execute = async (index: number, allowed: boolean) => {
        const contents = nonce();
        writeFileSync(join(p.workspace, "seed.txt"), contents);
        const run = await client.submit(nonce());
        await client.wait(run.id);
        expect(posts).toHaveLength((index + 1) * 2);
        const declaration = posts[index * 2]!.tools.map(item => item.name);
        expect(declaration.includes("read")).toBe(allowed);
        const result = lastResults(posts[index * 2 + 1]!)!;
        expect(result).toHaveLength(1);
        expect(result[0]?.tool_use_id).toBe(calls[index]!.id);
        expect(!!result[0]?.is_error).toBe(!allowed);
        expect(text(result[0]!).includes(contents)).toBe(allowed);
        if (!allowed) expect(JSON.stringify(posts)).not.toContain(contents);
      };
      try {
        const { revision } = await page(client);
        await expect(stage(client, revision, { ...edit, value: "allow" })).rejects.toThrow("read_only");
        await expect(stage(client, revision, { ...edit, tool: "write", value: "deny" })).rejects.toThrow("read_only");
        await change(client, { ...edit, value: "deny" }, false);
        await execute(0, true);
        await change(client, { ...edit, value: "deny" });
        expect((await page(client)).restrictions.find(r => r.tool === "read")).toMatchObject({
          restriction: "deny", effective: "deny",
        });
        await execute(1, false);
        client.close();
        await restart();
        client = await writer(options);
        await execute(2, false);
        await change(client, { ...edit, reset: true });
        await execute(3, true);
        grant({ ...access, policies: { read: "deny" } });
        await change(client, { ...edit, value: "prompt" });
        expect((await page(client)).restrictions.find(r => r.tool === "read")).toMatchObject({
          restriction: "prompt", effective: "deny",
        });
        await execute(4, false);
        expect(readFileSync(join(p.workspace, ".omp/config.yml"), "utf8")).toBe(local);
      } finally { client.close(); }
    });
}, 70000);

test("M5.4 keep personal settings and project trust isolated on the same profile", async () => {
  const project = "steeringTarget: steer\n";
  await projectHost({ config: project, files: { "workspace/.omp/config.yml": project },
    conversation: "", grant: { tools: ["read"], protectedInput: true } },
    async ({ options, p, posts, peer }) => {
      const inspect = (client: Peer) => all(client, { tab: "interaction" });
      const key = "steeringTarget";
      let client = await writer(options);
      try {
        await change(client, { key, value: "aside" });
        await change(client, { key: "tools.approval", tool: "read", value: "deny" });
        const projectFile = join(p.agent, "desktop/config.yml"), saved = readFileSync(projectFile);
        const policy = readFileSync(join(p.root, "project.json"));
        client.close();
        peer.close();
        await stopPrivateService(options);
        await expect(start(options)).rejects.toThrow("service_start_failed");
        expect(readFileSync(join(p.bot, "domain"), "utf8")).toBe("project");
        await withPrivateProfile(async personalRoot => {
          const other = personalRoot.p;
          writeFileSync(join(other.agent, "config.yml"), project, { mode: 0o600 });
          writeFileSync(join(other.root, "project.json"), policy, { mode: 0o600 });
          await start(personalRoot);
          client = await writer(personalRoot);
          try {
            await withoutRunner(other, async () => {
              const personal = await inspect(client);
              expect(personal.items.find(row => row.id === key)).toMatchObject({
                source: "global", effective: "steer", stored: false,
              });
              expect(personal.restrictions).toEqual([]);
              await expect(stage(client, personal.revision, { key: "tools.approval", tool: "read", value: "prompt" }))
                .rejects.toThrow("read_only");
              await change(client, { key, value: "aside" });
              await change(client, { key, reset: true });
              expect((await inspect(client)).items.find(row => row.id === key)?.effective).toBe("steer");
              expect(readFileSync(projectFile)).toEqual(saved);
              expect(readFileSync(join(p.root, "project.json"))).toEqual(policy);
              expect(readFileSync(join(other.bot, "domain"), "utf8")).toBe("local");
            });
          } finally { client.close(); }
        });
        await startProject(options);
        client = await writer(options);
        const back = await inspect(client);
        expect(back.items.find(row => row.id === key)).toMatchObject({ effective: "aside", stored: true });
        expect(back.restrictions).toEqual([{ tool: "read", restriction: "deny", effective: "deny" }]);
        expect(posts).toHaveLength(0);
      } finally { client.close(); }
    });
}, 50000);

test("M5.4 exclude project grants and ambient files from personal preferences", async () => {
  await withPrivateProfile(async ({ p, approvalMs, sdkRoot, idleMs }) => {
    const options = { p, approvalMs, sdkRoot, idleMs, personal: authorization.personal.targets[0]! };
    const policy = join(p.root, "project.json"), privateFile = join(p.bot, "unrelated");
    const marker = crypto.randomUUID();
    writeFileSync(privateFile, marker, { mode: 0o600 });
    symlinkSync(privateFile, policy);
    expect(existsSync(personalKeyPath(p))).toBe(false);
    const process = launch(options, ["--personal"]);
    expect(await process.exited).toBe(0);
    const client = await attach(options, "a", ["desktop", "preferences", "editor", "namedSecrets", "models"]);
    try {
      await withoutRunner(p, async () => {
        // The personal host fixture already runs under a network sandbox.
        // Darwin prohibits nesting another sandbox. Exercise the production
        // settings subprocess directly and keep authorization on real IPC.
        const view = settingsProjection.parse(await projected(options, {}));
        expect(view.tabs).toHaveLength(10);
        expect(view.items.find(row => row.id === "tools.approval")?.access).toBe("policy");
        expect(view.items.find(row => row.id === "images.noAutoResize")).toMatchObject({
          access: "policy", initial: false, configured: false, effective: true,
        });
        expect(view.items.find(row => row.id === "retry.enabled")).toMatchObject({ access: "policy", effective: false });
        expect(view.restrictions).toEqual([]);
        expect(JSON.stringify(view)).not.toContain(marker);
        const list = await client.rpc<{ settings: { id: string }[] }>("settings.list");
        expect(list.settings.map(row => row.id).sort()).toEqual(view.items.map(row => row.id).sort());
        expect(JSON.stringify(list)).not.toContain(marker);
        expect(await client.rpc("models.list")).toEqual({ items: [], model: "" });
        await expect(client.rpc("secrets.list", { conversation: "a" })).rejects.toThrow("not_configured");
        await expect(client.rpc("secrets.stage", {
          conversation: "a", title: "demo", action: "add", revision: configurationKey(p),
        })).rejects.toThrow("not_configured");
        expect(existsSync(join(p.agent, "desktop"))).toBe(false);
        expect(existsSync(personalKeyPath(p))).toBe(false);
        unlinkSync(policy);
        writeFileSync(policy, "{}", { mode: 0o600 });
        const probe = Bun.spawn([
          ...isolatedCommand(options, "preferences"), "--no-env-file", "--no-install", "--eval",
          `const {readFileSync} = await import("node:fs");
           for (const file of JSON.parse(await Bun.stdin.text())) {
             try { readFileSync(file); process.exit(1) }
             catch (e) { if (e.code !== "EPERM" && e.code !== "EACCES") process.exit(2) }
           }`,
        ], { cwd: p.home, env: childEnv(options), stdin: Buffer.from(JSON.stringify([policy, privateFile])),
          stderr: "inherit", stdout: "ignore" });
        expect(await probe.exited).toBe(0);
        expect(readFileSync(privateFile, "utf8")).toBe(marker);
      });
    } finally { client.close(); }
  });
}, 30000);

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

test("M5.4 limit tool restrictions to authorized builtins", async () => {
  const unknown = ["not-available", "unregistered", "mcp__alpha_untrusted"];
  await projectHost({ conversation: "", grant: { tools: ["read", "read", "grep", ...unknown] } },
    async ({ options, p, grant, posts }) => {
      const client = await writer(options);
      try {
        await withoutRunner(p, async () => {
          const first = await page(client);
          expect(first.restrictions).toEqual([{ tool: "read", effective: "inherit" },
            { tool: "grep", effective: "inherit" }]);
          // A hyphen belongs to the operator manifest syntax, not the IPC
          // tool identifier grammar. The channel closes on malformed input.
          const malformed = await attach(options, "b", ["desktop", "preferences"]);
          try {
            await expect(stage(malformed, first.revision, {
              key: "tools.approval", tool: "not-available", value: "deny",
            })).rejects.toThrow("disconnected");
          } finally { malformed.close(); }
          expect((await page(client)).revision).toBe(first.revision);
          for (const tool of ["unregistered", "mcp__alpha_untrusted", "bash"]) {
            await expect(stage(client, first.revision,
              { key: "tools.approval", tool, value: "deny" })).rejects.toThrow("read_only");
          }
          await change(client, { key: "tools.approval", tool: "read", value: "deny" });
          const denied = await page(client);
          expect(denied.restrictions).toEqual([{ tool: "read", effective: "deny", restriction: "deny" },
            { tool: "grep", effective: "deny" }]);
          await change(client, { key: "tools.approval", tool: "read", reset: true });
          const reset = await page(client);
          expect(reset.restrictions).toEqual(first.restrictions);
          const ticket = await stage(client, reset.revision, { key: "tools.approval", tool: "grep", value: "prompt" });
          grant({ tools: ["read"] });
          await expect(finish(client, ticket.token, true)).rejects.toThrow("stale_version");
          expect((await page(client)).restrictions).toEqual([{ tool: "read", effective: "inherit" }]);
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
      const file = join(p.agent, "desktop/config.yml"), original = readFileSync(join(p.agent, "config.yml"));
      const active = async (expected: boolean) => {
        const center = await browse();
        expect(center.roles.filter(row => row.cycle).sort((a, b) => a.cycle! - b.cycle!).map(row => row.id))
          .toEqual(order);
        const state = await all(client);
        expect(state.revision).toBe(center.revision);
        expect(state.items.find(item => item.id === "cycleOrder")).toMatchObject({
          access: "dedicated", stored: true, source: "runtime", consumer: "session",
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
        expect(readFileSync(join(p.agent, "config.yml"))).toEqual(original);
        expect(posts).toHaveLength(0);
      });
    } finally { client.close(); }
  });
}, 60000);

test("M5.3 enforce sampling and image preferences on new and historical inputs", async () => {
  const config = "images:\n  noAutoResize: true\n  blockImages: false\ntemperature: 0.2\n";
  await projectHost({ conversation: "", config, answer: () => responseText(nonce()) },
    async ({ options, p, posts, sources, restart }) => {
      const original = readFileSync(join(p.agent, "config.yml"));
      let client = await writer(options, "queue");
      try {
        const conversation = "a";
        const list = () => client.rpc<Catalog>("models.list", { conversation });
        const provider = authorization.providers.find(item => item.endpoint.endsWith("/v1/responses"))!;
        const target = (await list()).items.find(row => row.provider === provider.id &&
          row.vision && !row.levels.length)!;
        expect(target).toBeDefined();
        const model = target.id;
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
        const send = async (blocked: boolean, temperature: number, attachment?: typeof previous) => {
          const index = posts.length;
          const intent = attachment?.intent ?? { conversation, request: nonce(), text: nonce() };
          const run = await client.rpc<{ id: string }>("runs.submit", intent);
          await client.wait(run.id);
          expect(posts).toHaveLength(index + 1);
          expect(sources[index]).toBe(provider.endpoint);
          const body = posts[index]!, content = JSON.stringify(body.input);
          expect(body.model).toBe(model);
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
        await inspect(true, 0.7, "runtime");
        const refused = await picture(), index = posts.length;
        await expect(client.rpc("runs.submit", refused.intent)).rejects.toThrow("attachment_unavailable");
        const queued = await picture();
        await expect(client.rpc("queue.add", { ...queued.intent, mode: "followUp" })).rejects.toThrow("attachment_unavailable");
        expect(posts).toHaveLength(index);
        await send(true, 0.7);
        client.close();
        await restart();
        client = await writer(options, "queue");
        await inspect(true, 0.7, "runtime");
        await send(true, 0.7);
        for (const { key } of edits) await change(client, { key, reset: true });
        await inspect(false, 0.2, "global");
        await send(false, 0.2, await picture());
        expect(JSON.stringify(posts)).not.toContain(refused.data);
        expect(JSON.stringify(posts)).not.toContain(queued.data);
        expect(readFileSync(join(p.agent, "config.yml"))).toEqual(original);
      } finally { client.close(); }
    });
}, 70000);
