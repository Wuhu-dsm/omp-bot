import { beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attach, streamReply } from "./host.ts";
import { compareRuns } from "./project-pair.ts";
import { projectHost } from "./project-host.ts";
import { sessionPair, type Action, type SessionRun } from "./session-pair.ts";
import { compileShell } from "./shell.ts";
import { configureToolApproval, answer, approval, callTools, command, lastResults, nonce, text } from "./tool-scenario.ts";

beforeAll(compileShell, 360000);

const request = (calls?: Action["calls"]): Action => ({ prompt: "q" + nonce(), reply: nonce(), calls });
const read = (path: string) => command("read", { path, i: "查阅已在当前任务中选定的技能" });
const invoke = (token: string, expanded: string): Action =>
  ({ prompt: "/" + token + " " + nonce(), reply: nonce(), expanded });

function skill(name: string, hidden = false) {
  const summary = "desc" + nonce(), body = "body" + nonce();
  return { summary, body, source: "---\nname: " + name + "\ndescription: " + summary +
    (hidden ? "\nhide: true" : "") + "\n---\n" + body + "\n" };
}

type Menu = { commands: { name: string; kind: string; reason?: string }[] };
async function commands(run: SessionRun) {
  const observer = await attach(run.options, undefined, ["desktop", "models"]);
  try {
    const { commands } = await observer.rpc<Menu>("commands.list");
    expect(JSON.stringify(commands)).not.toContain(run.root);
    return commands.filter(c => c.kind !== "builtin");
  } finally { observer.close(); }
}

test("resolve colliding skills and distinguish manual discovery from exclusion", async () => {
  const local = skill("pilot"), account = skill("pilot"), manual = skill("manual"), hidden = skill("hand", true);
  const blocked = skill("blocked"), ignored = skill("omit"), alias = skill("pilot");
  const config = "skills:\n  ignoredSkills: [omit]\n  manualSkills: [manual]\ndisabledExtensions: ['skill:blocked']\n";
  const files = {
    "workspace/.omp/skills/pilot/SKILL.md": local.source, "agent/skills/pilot/SKILL.md": account.source,
    "agent/skills/zpilot/SKILL.md": alias.source,
    "workspace/.omp/skills/hand/SKILL.md": hidden.source, "agent/skills/manual/SKILL.md": manual.source,
    "workspace/.omp/skills/blocked/SKILL.md": blocked.source, "agent/skills/omit/SKILL.md": ignored.source,
  };
  const calls = [read("skill://pilot"), read("skill://agent/pilot"), read("skill://hand"), read("skill://manual"),
    read("skill://agent/pilot~2")];
  const steps = [request([calls]), invoke("skill:pilot", local.body), invoke("skill:agent/pilot", account.body),
    invoke("skill:agent/pilot~2", alias.body), invoke("skill:hand", hidden.body), invoke("skill:manual", manual.body), request()];
  const pair = await sessionPair({ files, config, steps }, async run => {
    if (run.lane === "desktop") {
      const menu = (await commands(run)).filter(c => c.kind === "skill");
      expect(menu.map(entry => entry.name).sort()).toEqual(["skill:agent/pilot", "skill:agent/pilot~2", "skill:hand", "skill:manual", "skill:pilot"]);
      expect(menu.every(c => c.kind === "skill" && !c.reason)).toBe(true);
    }
    for (const [index, step] of steps.entries()) {
      const posts = await run.ask(index);
      expect(posts).toHaveLength(index === 0 ? 2 : 1);
      for (const { body } of posts) {
        expect(body.tools.map(t => t.name)).toEqual(expect.arrayContaining(["read", "glob"]));
        const system = JSON.stringify(body.system);
        for (const hit of [local, account, alias]) expect(system.split(hit.summary)).toHaveLength(2);
        for (const other of [manual, hidden, blocked, ignored]) expect(system).not.toContain(other.summary);
        for (const item of [local, account, alias, manual, hidden, blocked, ignored]) expect(system).not.toContain(item.body);
        for (const item of [blocked, ignored]) expect(JSON.stringify(body)).not.toContain(item.body);
      }
      const message = JSON.stringify(posts[0]!.body.messages.at(-1));
      if (index === 0) {
        expect(message).not.toContain(local.body);
        expect(message).not.toContain(account.body);
        const results = lastResults(posts[1]!.body);
        expect(results.map(r => r.tool_use_id)).toEqual(calls.map(c => c.id));
        expect(results.every(r => r.is_error === false)).toBe(true);
        expect(text(results[0]!)).toContain(local.body);
        expect(text(results[0]!)).not.toContain(account.body);
        expect(text(results[1]!)).toContain(account.body);
        expect(text(results[1]!)).not.toContain(local.body);
        expect(text(results[2]!)).toContain(hidden.body);
        expect(text(results[3]!)).toContain(manual.body);
        expect(text(results[4]!)).toContain(alias.body);
        expect(text(results[4]!)).not.toContain(account.body);
      } else if (step.expanded) {
        expect(message.split(step.expanded)).toHaveLength(2);
        expect(message).toContain(step.prompt.split(" ")[1]!);
      } else {
        for (const item of [local, account, alias, manual, hidden])
          expect(JSON.stringify(posts[0]!.body.messages)).toContain(item.body);
      }
    }
    expect(JSON.stringify(run.history())).not.toContain(blocked.body);
  });
  expect(compareRuns("M3.0.7-01", [pair]).requests).toHaveLength(8);

  const explicit = invoke("skill:pilot", local.body);
  const deniedRead = await sessionPair({
    files, config, toolSettings: "  approval:\n    read: deny\n", steps: [explicit],
  }, async run => {
    if (run.lane === "desktop") expect((await commands(run)).filter(c => c.kind === "skill")).toEqual([]);
    const [post] = await run.ask(0);
    const input = JSON.stringify(post?.body.messages.at(-1));
    expect(input).toContain(local.body);
    expect(input).not.toContain(account.body);
    expect(JSON.stringify(run.history())).toContain(local.body);
  });
  expect(compareRuns("M3.0.7-01", [deniedRead]).requests).toHaveLength(1);

  const excluded = [read("skill://blocked"), read("skill://omit"), read("skill://agent/pilot~3")];
  await projectHost({ files, config, answer: (_, i) => i ? streamReply(nonce()) : callTools(...excluded) },
    async ({ peer, posts }) => {
      await peer.wait((await peer.submit(nonce())).id);
      const feedback = lastResults(posts[1]!);
      expect(feedback.map(f => f.tool_use_id)).toEqual(excluded.map(c => c.id));
      expect(feedback.every(f => f.is_error)).toBe(true);
      expect(posts).toHaveLength(2);
      for (const item of [blocked, ignored]) expect(JSON.stringify(posts)).not.toContain(item.body);
    });

  const names = ["pilot", "agent/pilot", "agent/pilot~2", "hand", "manual", "blocked", "omit"];
  const restricted = [read("skill://pilot"), read("skill://pilot")];
  await projectHost({ files, config,
    answer: (_, index) => index % 2 === 0 ? callTools(restricted[index / 2]!) : streamReply(nonce()) },
    async ({ peer, posts, p }) => {
      const discover = async () => (await peer.rpc<Menu>("commands.list")).commands.filter(c => c.kind === "skill");
      for (const [index, policy] of (["deny", "prompt"] as const).entries()) {
        const prior = index * 2;
        configureToolApproval(p, { read: policy });
        expect(await discover()).toEqual([]);
        expect(posts).toHaveLength(prior);

        const task = await peer.submit(nonce());
        const call = restricted[index]!;
        if (policy === "prompt") await answer(peer, (await approval(peer, call.id)).id, "deny");
        await peer.wait(task.id);
        expect(posts).toHaveLength(prior + 2);
        expect(posts[prior]!.tools.map(tool => tool.name)).toContain("read");
        const results = lastResults(posts[prior + 1]!);
        expect(results).toMatchObject([{ tool_use_id: call.id, is_error: true }]);
        expect(JSON.stringify(results)).not.toContain(local.body);
        expect(peer.frames.filter(frame => frame.method === "approval.request").length).toBe(index);
      }
      configureToolApproval(p, {});
      const restored = await discover();
      expect(restored.map(({ name }) => name)).toContain("skill:pilot");
      expect(restored.every(c => !c.reason)).toBe(true);
    });
  await projectHost({ files, config: "skills:\n  enableSkillCommands: false\n" },
    async ({ peer, posts }) => {
      const menu = (await peer.rpc<Menu>("commands.list")).commands.filter(c => c.kind === "skill");
      expect(menu).toEqual([]);
      for (const name of names) {
        const task = await peer.submit("/skill:" + name + " " + nonce());
        expect((await peer.wait(task.id, "failed")).reason).toBe("input_unavailable");
      }
      expect(posts).toHaveLength(0);
    });
}, 120000);

test("reload two isolated project inventories without reviving removed resources", async () => {
  const marker = nonce();
  await projectHost({ files: { "workspace/.omp/commands/pulse.md": marker + " $1\n" } },
    async ({ peer, posts, p }) => {
      const file = join(p.agent, "config.yml"), original = readFileSync(file, "utf8");
      const command = async () => (await peer.rpc<Menu>("commands.list")).commands.find(c => c.name === "pulse");
      expect(await command()).toMatchObject({ kind: "file" });
      appendFileSync(file, "\ndisabledExtensions: ['slash-command:pulse']\n");
      expect(await command()).toBeUndefined();
      const arg = nonce(), prompt = "/pulse " + arg;
      expect(await peer.wait((await peer.submit(prompt)).id, "failed")).toMatchObject({ reason: "input_unavailable" });
      expect(posts).toHaveLength(0);
      writeFileSync(file, original);
      expect(await command()).toMatchObject({ kind: "file" });
      await peer.wait((await peer.submit(prompt)).id);
      expect(posts).toHaveLength(1);
      expect(JSON.stringify(posts[0]!.messages.at(-1))).toContain(marker + " " + arg);
    });
  const east = nonce(), west = nonce();
  const samples = [];
  for (const [own, foreign] of [[east, west], [west, east]] as const) {
    const fallback = "common" + nonce(), primary = "project" + own, changed = "revision" + nonce();
    const extra = "badge" + own, live = skill("pilot"), early = skill("reserved");
    const commandSource = (id: string) => "---\ndescription: 合成命令\n---\n" + id + " $1\n";
    const local = "workspace/.omp/commands/pulse.md";
    const extraFile = "workspace/.omp/commands/badge.md", extraSkill = "workspace/.omp/skills/pilot/SKILL.md";
    const files = {
      [local]: commandSource(primary), "agent/commands/pulse.md": commandSource(fallback),
      "workspace/.omp/skills/reserved/SKILL.md": early.source,
      "neighbor/.omp/skills/pilot/SKILL.md": live.source.replace(live.body, foreign),
      "neighbor/.omp/commands/badge.md": commandSource(foreign),
      "workspace/marker.txt": "file-" + own,
    };
    const steps: Action[] = [invoke("pulse", primary), invoke("pulse", changed),
      { ...invoke("badge", extra), calls: [[read("skill://pilot")]] },
      invoke("pulse", fallback), request([[read("marker.txt")]])];
    const pair = await sessionPair({ files, steps }, async run => {
      const configFile = join(run.p.agent, "config.yml");
      const original = readFileSync(configFile, "utf8");
      const install = (name: string, source: string) => {
        const path = join(run.root, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source);
      };
      async function inventory(phase: number) {
        if (run.lane !== "desktop") return;
        const menu = (await commands(run)).filter(item => item.name !== "init");
        const names = ["file:pulse"];
        if (phase !== 2) names.push("skill:skill:reserved");
        if (phase === 1) names.push("file:badge", "skill:skill:pilot");
        expect(menu.map(c => c.kind + ":" + c.name).sort()).toEqual(names.sort());
        expect(menu.every(c => !c.reason)).toBe(true);
        for (const token of [primary, changed, extra, live.body, foreign])
          expect(JSON.stringify(menu)).not.toContain(token);
      }
      async function ask(i: number, phase: number) {
        const posts = await run.ask(i);
        expect(posts).toHaveLength(steps[i]!.calls ? 2 : 1);
        for (const { body } of posts) {
          const names = body.tools.map(t => t.name);
          expect(names).toEqual(expect.arrayContaining(["read", "glob"]));
          expect(names.includes("task")).toBe(phase !== 2);
          if (phase !== 2) expect(names).toEqual(run.requests[0]!.body.tools.map(t => t.name));
          expect(JSON.stringify(body)).not.toContain(foreign);
          const system = JSON.stringify(body.system);
          expect(system.includes(live.summary)).toBe(phase === 1);
          expect(system.includes(early.summary)).toBe(phase !== 2);
          expect(system).not.toContain(live.body);
        }
        const last = JSON.stringify(posts[0]!.body.messages.at(-1));
        const step = steps[i]!;
        if (step.expanded) {
          expect(last).toContain(step.prompt.split(" ")[1]!);
          for (const value of [primary, changed, extra, fallback])
            expect(last.includes(value), run.lane + " phase " + phase).toBe(value === step.expanded);
        }
        if (step.calls) {
          const results = lastResults(posts[1]!.body);
          expect(results).toHaveLength(1);
          expect(results[0]!.is_error).toBe(false);
          expect(text(results[0]!)).toContain(i === 2 ? live.body : "file-" + own);
        }
      }
      await inventory(0);
      await ask(0, 0);
      install(local, commandSource(changed));
      install(extraFile, commandSource(extra));
      install(extraSkill, live.source);
      await run.manage("/reload", "Applied the held context changes", ["context_reloaded", "context_checked"]);
      await inventory(1);
      await ask(1, 1);
      await ask(2, 1);
      await run.release();
      for (const file of [local, extraFile, extraSkill]) unlinkSync(join(run.root, file));
      appendFileSync(configFile, "skills:\n  ignoredSkills: [reserved]\ntask:\n  maxRecursionDepth: 0\n");
      await run.open({ name: "a", reply: steps[2]!.reply });
      await inventory(2);
      await ask(3, 2);
      await run.release();
      writeFileSync(configFile, original);
      await run.open({ name: "a", reply: steps[3]!.reply });
      await inventory(3);
      await ask(4, 3);
      expect(JSON.stringify(run.history())).not.toContain(foreign);
    });
    samples.push(pair);
  }
  expect(new Set(samples.flatMap(pair => pair.flatMap(s => s.roots))).size).toBe(4);
  expect(compareRuns("M3.0.7-08", samples).requests).toHaveLength(14);
}, 145000);
