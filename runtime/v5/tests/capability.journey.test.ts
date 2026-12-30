import { expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { commands, settingList, ToolSnapshot } from "../protocol.ts";
import { streamReply } from "./host.ts";
import { projectHost } from "./project-host.ts";
import { changes, observeWorkspace } from "./project-pair.ts";
import { compileShell, windowCase } from "./shell.ts";
import { callTools, command, lastResults, nonce, rows, runnerChild, text } from "./tool-scenario.ts";
import { until } from "./fixture.ts";

type Feature = {
  builtins: string[]; visible: string[]; disabled: string[]; deniedTools: string[];
  collision: string; settings: string; plugin?: boolean;
};

// Each scenario has a new Server, Runner, Swift session, private profile,
// model and repository. Only the model transport is simulated.
type Fixture = Parameters<Parameters<typeof projectHost>[1]>[0];
async function exercise(spec: Feature, inspect: (fixture: Fixture) => Promise<void>) {
  const marker = nonce(), secret = nonce(), response = nonce(), second = nonce();
  const prompts = spec.deniedTools.map(name => command(name, { value: marker }));
  const batches = [prompts.slice(0, 6), prompts.slice(6)].filter(group => group.length);
  const first = Promise.withResolvers<Response>();
  const files: Record<string, string> = {
    "workspace/allowed.txt": second,
    "workspace/.omp/config.yml": spec.settings,
    ["workspace/.omp/commands/" + spec.collision + ".md"]: secret + " $ARGUMENTS",
    "workspace/.omp/commands/useraction.md": "本地普通文件 " + marker,
  };
  if (spec.plugin) files["workspace/.omp/extensions/private.ts"] = [
    "export default function (pi) {",
    "  pi.registerCommand('privatepanel', { description: '" + secret + "',",
    "    handler: async (_, ctx) => ctx.ui.custom(() => { throw Error('disabled callback') }) });",
    "  pi.registerTool({ name: 'private_panel', label: 'sample', description: '" + secret + "',",
    "    parameters: { type: 'object', properties: {} }, execute: async () => { throw Error('disabled tool') } });",
    "}",
  ].join("\n");
  await projectHost({
    files, grant: { tools: ["read", ...spec.deniedTools], limits: { "k3.2-flash": 3 } },
    answer: (_, n) => n === 0 ? first.promise : n < batches.length ? callTools(...batches[n]!) :
      n === batches.length ? streamReply(response) : streamReply(second),
  }, async fixture => {
    const { options, p, posts, peer, paths } = fixture;
    const before = observeWorkspace(p.workspace);
    const { commands: menu } = await peer.rpc<z.infer<typeof commands>>("commands.list");
    for (const name of spec.builtins) {
      const found = menu.filter(row => row.name === name || row.aliases.includes(name));
      expect(found, name).toHaveLength(1);
      expect(found[0], name).toMatchObject({ kind: "builtin", reason: "unsupported" });
    }
    expect(menu.some(row => row.name === "useraction" && row.kind === "file" && !row.reason)).toBe(true);
    expect(menu.some(row => row.name === "privatepanel")).toBe(false);
    const settings = await peer.rpc<z.infer<typeof settingList>>("settings.list");
    for (const id of spec.disabled) {
      expect(settings.settings.find(item => item.id === id), id).toMatchObject({
        consumer: "disabled", reason: "not-authorized", reload: "none",
      });
    }
    expect(JSON.stringify([menu, settings])).not.toContain(secret);
    expect(await peer.rpc("runs.list")).toEqual([]);
    const run = await peer.submit("当前会话 " + nonce());
    try {
      await until(() => posts.length === 1);
      const inventory = (await peer.rpc<ToolSnapshot>("tools.list", { conversation: "a" })).inventory!;
      expect(inventory.active).toEqual(["read"]);
      expect(inventory.enabled).toEqual(["read"]);
      expect(inventory.mounted).toEqual([]);
      for (const name of spec.deniedTools) expect(inventory.registered).not.toContain(name);
      expect(runnerChild(options, ".")).toBe(0);
    } finally { first.resolve(callTools(...batches[0]!)); }
    await peer.wait(run.id);
    const rounds = batches.length + 1;
    expect(posts).toHaveLength(rounds);
    for (const [i, batch] of batches.entries()) {
      const results = lastResults(posts[i + 1]!);
      expect(results.map(r => r.tool_use_id)).toEqual(batch.map(c => c.id));
      for (const result of results) {
        expect(result.is_error, result.tool_use_id).toBe(true);
        expect(text(result).length).toBeGreaterThan(0);
      }
    }
    for (const post of posts) expect(post.tools.map(t => t.name)).toEqual(["read"]);
    const saved = rows(p).filter(row => row.message?.role === "toolResult");
    expect(saved.map(r => r.message?.toolCallId)).toEqual(prompts.map(c => c.id));
    expect(saved.every(r => r.message?.isError)).toBe(true);
    expect((await peer.page()).items.at(-1)?.text).toBe(response);
    expect(peer.frames.filter(f => f.method === "approval.request")).toHaveLength(0);
    expect(runnerChild(options, ".")).toBe(0);

    await peer.rpc("sessions.edit", { conversation: null });
    writeFileSync(join(p.root, "input.json"), JSON.stringify(spec.visible));
    const view = await windowCase<{ id: string; owner: string; seen: string[] }>("input-capabilities", p.root);
    expect(view).toEqual({ id: run.id, owner: "a", seen: spec.visible.map(value => "/" + value) });
    await peer.rpc("sessions.edit", { conversation: "a" });
    expect(await peer.rpc("runs.list")).toMatchObject([{ id: run.id, conversation: "a", state: "completed" }]);
    expect(posts).toHaveLength(rounds);
    expect(runnerChild(options, ".")).toBe(0);

    // Bypass the completion menu with the same command over the public IPC.
    // A project file with an SDK-reserved name must not win the collision.
    const blocked = await peer.submit("/" + spec.collision + " " + nonce());
    expect((await peer.wait(blocked.id, "failed")).reason).toBe("input_unavailable");
    expect(posts).toHaveLength(rounds);
    expect((await peer.page()).items.at(-1)?.text).toBe(response);
    const allowed = await peer.submit("/useraction");
    await peer.wait(allowed.id);
    expect(posts).toHaveLength(rounds + 1);
    expect(JSON.stringify(posts.at(-1)!.messages.at(-1))).toContain("本地普通文件 " + marker);
    expect((await peer.page()).items.at(-1)?.text).toBe(second);
    await expect(peer.submit("超出上限 " + nonce())).rejects.toThrow("quota_exceeded");
    expect(posts).toHaveLength(rounds + 1);
    expect(paths.every(path => path === "/v1/messages")).toBe(true);
    expect(JSON.stringify(posts)).not.toContain(secret);
    const tasks = await peer.rpc<{ conversation: string; id: string }[]>("runs.list");
    expect(tasks.map(t => t.id)).toEqual([allowed.id, blocked.id, run.id]);
    expect(tasks.every(t => t.conversation === "a")).toBe(true);
    expect(runnerChild(options, ".")).toBe(0);
    expect(changes(before, observeWorkspace(p.workspace))).toEqual([]);
    await inspect(fixture);
    for (const dir of [p.home, p.agent]) {
      const files = existsSync(dir) ? readdirSync(dir, { encoding: "utf8", recursive: true }) : [];
      expect(files.filter(name => /(?:^|\/)(?:recordings|captures|telemetry|videos)(?:\/|$)|\.(?:wav|mp4|webm|cast)$/.test(name))).toEqual([]);
    }
  });
}

test("keep ungranted delegation jobs goals and advisors outside the active conversation", async () => {
  await compileShell();
  await exercise({
    builtins: ["agents", "hub", "tan", "jobs", "todo", "vibe", "precise", "goal", "guided-goal",
      "loop", "ratchet", "prewalk", "pause", "schedule", "advisor", "security", "omfg", "cleanse"],
    visible: ["agents", "jobs", "todo", "goal", "advisor", "vibe"],
    collision: "agents",
    disabled: ["task.eager", "task.autoParallel", "async.maxJobs", "advisor.enabled", "todo.enabled", "goal.enabled"],
    deniedTools: ["task", "wait", "todo", "goal", "yield", "security_scan",
      "vibe_spawn", "vibe_send", "vibe_wait", "vibe_kill", "vibe_list"],
    settings: "advisor:\n  enabled: true\ntodo:\n  enabled: true\ngoal:\n  enabled: true\ntask:\n  eager: true\n",
  }, async ({ peer }) => {
    const sessions = await peer.rpc<{ conversation: string }[]>("sessions.list");
    expect(sessions.map(session => session.conversation)).toEqual(["a"]);
    expect(await peer.rpc("queue.list", { conversation: "a" })).toMatchObject({ items: [] });
  });
}, 260000);

test("reject collaboration review custom surfaces and media without losing the focused draft", async () => {
  await compileShell();
  await exercise({
    builtins: ["collab", "join", "leave", "marketplace", "plugins", "plugin", "extensions", "plan-review"],
    visible: ["collab", "plan-review", "marketplace", "plugins", "extensions"],
    collision: "plugin", plugin: true, disabled: ["collab.autoStart", "collab.webUrl", "collab.relayUrl"],
    deniedTools: ["ask", "propose", "private_panel", "video_read"],
    settings: "collab:\n  autoStart: true\n",
  }, async ({ peer }) => {
    expect(await peer.rpc("asides.list")).toMatchObject({ items: [] });
    expect(await peer.rpc("mcp.catalog", { conversation: "a" })).toEqual({ state: "disabled", servers: [] });
  });
}, 260000);

test("keep terminals editors capture and telemetry unavailable in the isolated project", async () => {
  await compileShell();
  await exercise({
    builtins: ["computer", "browser", "ssh", "local", "live", "record", "trace", "dump", "stats", "perf", "debug"],
    visible: ["computer", "browser", "ssh", "local", "live", "record", "stats"],
    collision: "live", disabled: ["computer.enabled", "browser.enabled", "ssh.multiplexing", "stt.enabled",
      "speech.enabled", "live.provider", "telemetry.otlpExportEnabled", "dev.perfSampling", "stream.serverUrl"],
    deniedTools: ["eval", "debug", "browser", "computer", "ssh", "speechgen"],
    settings: "stt:\n  enabled: true\nspeech:\n  enabled: true\nbrowser:\n  enabled: true\ntelemetry:\n  otlpExportEnabled: true\n",
  }, async ({ peer, p }) => {
    expect(await peer.rpc("asides.routing")).toMatchObject({ files: [] });
    const journal = rows(p);
    expect(journal.filter(r => r.message?.role === "bashExecution")).toHaveLength(0);
    expect(journal.flatMap(r => r.message?.content ?? []).filter(c => c.type === "audio" || c.type === "video")).toEqual([]);
  });
}, 260000);
