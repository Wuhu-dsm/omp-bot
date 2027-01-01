import { expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { commands, settingList, ToolSnapshot } from "../protocol.ts";
import { streamReply } from "./host.ts";
import { projectHost } from "./project-host.ts";
import { changes, observeWorkspace } from "./project-pair.ts";
import { compileShell, windowCase } from "./shell.ts";
import { callTools, command, lastResults, nonce, rows, runnerChild, text, type ToolCall } from "./tool-scenario.ts";
import { until } from "./fixture.ts";

type Feature = {
  builtins: string[]; visible: string[]; deniedTools: string[];
  collision: string; settings: string; policyProbe: ToolCall; plugin?: boolean;
};

// Each scenario has a new Server, Runner, Swift session, private profile,
// model and repository. Only the model transport is simulated.
type Fixture = Parameters<Parameters<typeof projectHost>[1]>[0];
async function exercise(spec: Feature, inspect: (fixture: Fixture) => Promise<void>) {
  const marker = nonce(), secret = nonce(), response = nonce(), second = nonce();
  const prompts = [spec.policyProbe, ...spec.deniedTools.map(name => command(name, { value: marker }))];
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
    files, toolSettings: "  approval: " + JSON.stringify(Object.fromEntries(prompts.map(({ name }) => [name, "deny"]))) + "\n",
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
    expect(JSON.stringify([menu, settings])).not.toContain(secret);
    expect(await peer.rpc("runs.list")).toEqual([]);
    const run = await peer.submit("当前会话 " + nonce());
    try {
      await until(() => posts.length === 1, 12000, "capability model request");
      const names = posts[0]!.tools.map(tool => tool.name);
      const inventory = (await peer.rpc<ToolSnapshot>("tools.list", { conversation: "a" })).inventory!;
      expect(names).toEqual(expect.arrayContaining(["read", "glob", spec.policyProbe.name]));
      expect(inventory.active).toEqual(names);
      expect(inventory.enabled).toEqual(expect.arrayContaining(names));
      expect(inventory.registered).toEqual(expect.arrayContaining(names));
      expect(inventory.mounted).toEqual([]);
      if (spec.plugin) expect(inventory.registered).not.toContain("private_panel");
      expect(runnerChild(options, ".")).toBe(0);
      first.resolve(callTools(...batches[0]!));
    } finally { first.resolve(streamReply(response)); }
    await peer.wait(run.id);
    const rounds = batches.length + 1;
    expect(posts).toHaveLength(rounds);
    const names = posts[0]!.tools.map(tool => tool.name);
    for (const [i, batch] of batches.entries()) {
      const results = lastResults(posts[i + 1]!);
      expect(results.map(r => r.tool_use_id)).toEqual(batch.map(c => c.id));
      for (const [index, result] of results.entries()) {
        const call = batch[index]!;
        expect(result.is_error, call.name).toBe(true);
        if (call.id === spec.policyProbe.id)
          expect(text(result)).toContain("blocked by user policy");
        else if (!names.includes(call.name))
          expect(text(result)).toContain("Tool " + call.name + " not found");
        else expect(text(result).length).toBeGreaterThan(0);
      }
    }
    for (const post of posts) expect(post.tools.map(tool => tool.name)).toEqual(names);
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
    policyProbe: command("todo", { op: "view" }),
    deniedTools: ["task", "wait", "goal", "yield", "security_scan",
      "vibe_spawn", "vibe_send", "vibe_wait", "vibe_kill", "vibe_list"],
    settings: "advisor:\n  enabled: false\ntodo:\n  enabled: true\ngoal:\n  enabled: false\ntask:\n  eager: false\n",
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
    collision: "plugin", plugin: true,
    policyProbe: command("ask", { html: '<form><label>示例<input name="answer"></label></form>' }),
    deniedTools: ["propose", "private_panel", "video_read"],
    settings: "collab:\n  autoStart: false\ndisabledExtensions: [extension-module:private]\n",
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
    collision: "live",
    policyProbe: command("debug", { action: "sessions" }),
    deniedTools: ["eval", "browser", "computer", "ssh", "speechgen"],
    settings: "stt:\n  enabled: false\nspeech:\n  enabled: false\nbrowser:\n  enabled: false\ntelemetry:\n  otlpExportEnabled: false\n",
  }, async ({ peer, p }) => {
    expect(await peer.rpc("asides.routing")).toMatchObject({ files: [] });
    const journal = rows(p);
    expect(journal.filter(r => r.message?.role === "bashExecution")).toHaveLength(0);
    expect(journal.flatMap(r => r.message?.content ?? []).filter(c => c.type === "audio" || c.type === "video")).toEqual([]);
  });
}, 260000);
