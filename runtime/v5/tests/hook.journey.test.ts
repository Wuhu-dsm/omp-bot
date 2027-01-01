import { beforeAll, expect, test } from "bun:test";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareRuns } from "./project-pair.ts";
import { type Action, sessionPair, type SessionRun } from "./session-pair.ts";
import { compileShell } from "./shell.ts";
import { nonce, rows, toolScenario } from "./tool-scenario.ts";
import { attach, heldReply, streamReply } from "./host.ts";

beforeAll(compileShell, 360000);

const directive = "审阅时只检查用户指定的改动，并说明每项发现的位置、触发条件与后果。";
const reviewFile = "workspace/.omp/extensions/review.ts";
const extensionSource = `
  export default api => {
    api.on("input", ({ text }, context) => {
      if (text !== "/cancel-review" && !text.startsWith("/cancel-review ")) return;
      if (context.hasUI) context.ui.notify("本次审阅已取消", "info");
      return { handled: true };
    });
    api.on("before_agent_start", ({ systemPrompt }) => ({
      systemPrompt: [...systemPrompt, ${JSON.stringify(directive)}],
    }));
  };
`;
const body = (label: string) => label + " $2 : $1";
const summary = (tag: string) => "---\nname: reference\ndescription: " + tag + "\n---\nReview instructions.\n";

function invoke(name: string, label: string): Action {
  const first = "two words " + nonce(), second = nonce();
  return { prompt: "/" + name + ' "' + first + '" ' + second, expanded: label + " " + second + " : " + first,
    reply: "ack" + nonce() };
}

async function consumed(run: SessionRun, command: string) {
  const previous = run.history().filter(row => row.message).map(row => row.id);
  await run.consumeInput(command, "本次审阅已取消");
  expect(run.history().filter(row => row.message).map(row => row.id)).toEqual(previous);
}

test("compare SDK extension input and file commands over two reloads", async () => {
  const [first, second, latest] = ["start" + nonce(), "change" + nonce(), "last" + nonce()] as const;
  const file = "workspace/.omp/commands/branch-note.md", skill = "workspace/.omp/skills/reference/SKILL.md";
  const template = nonce(), fallback = nonce(), command = nonce(), updated = nonce(), unhandled = nonce();
  const hidden = nonce(), projectMarker = nonce();
  const files = {
    "workspace/.omp/prompts/briefnote.md": body(template),
    "workspace/.omp/prompts/branch-note.md": body(fallback),
    [file]: body(command), [skill]: summary(first),
    "workspace/.omp/commands/cancel-review.md": body(unhandled),
    "workspace/neighbour/.omp/commands/branch-note.md": body(hidden),
    [reviewFile]: extensionSource,
  };
  const normal = invoke("cancel-review", unhandled);
  const steps = [invoke("briefnote", template), invoke("branch-note", command),
    invoke("branch-note", updated), invoke("branch-note", fallback), normal];
  const pair = await sessionPair({ steps, files, config: "dev:\n  autoqa: false\n" }, async run => {
    const ask = async (index: number, current: string, enabled = true) => {
      const posts = await run.ask(index);
      expect(posts).toHaveLength(1);
      const message = posts[0]!.body;
      const names = message.tools.map(t => t.name);
      expect(names).toEqual(expect.arrayContaining(["read", "glob"]));
      expect(names).toEqual(run.requests[0]!.body.tools.map(t => t.name));
      const wire = JSON.stringify(message);
      const blocks = message.system!.map(m => m.text);
      const system = blocks.join("\n");
      expect(system.split(directive)).toHaveLength(enabled ? 2 : 1);
      expect(wire.split(directive).length - 1).toBe(enabled ? 1 : 0);
      const discovered = index === 4 ? 1 : 0;
      expect(blocks.filter(text => text === projectMarker).length).toBe(discovered);
      expect(wire.split(projectMarker).length - 1).toBe(discovered);
      for (const version of [first, second, latest]) expect(system.split(version)).toHaveLength(version === current ? 2 : 1);
      const payload = message.messages.at(-1)!.content.filter(b => b.type === "text" && !b.text?.startsWith("<system-reminder>"));
      expect(payload.map(b => b.text)).toEqual([steps[index]!.expanded]);
      expect(wire.includes(hidden)).toBe(false);
      if (enabled) expect(wire.includes(unhandled)).toBe(false);
    };
    const reload = () => run.manage("/reload", "Extension hooks and tools are unchanged", ["context_reloaded", "context_checked"]);
    await ask(0, first);
    await consumed(run, normal.prompt);
    await ask(1, first);
    writeFileSync(join(run.root, skill), summary(second));
    writeFileSync(join(run.root, file), body(updated));
    await reload();
    await consumed(run, normal.prompt);
    await ask(2, second);
    writeFileSync(join(run.root, skill), summary(latest));
    unlinkSync(join(run.root, file));
    await reload();
    await consumed(run, normal.prompt);
    await ask(3, latest);
    await run.release();
    unlinkSync(join(run.root, reviewFile));
    writeFileSync(join(run.p.workspace, ".omp/extensions/project-note.ts"),
      `export default api => api.on("before_agent_start", e => ({
        systemPrompt: [...e.systemPrompt, ${JSON.stringify(projectMarker)}],
      }));`);
    await run.open({ name: "a", reply: steps[3]!.reply });
    await ask(4, latest, false);
    const history = run.history();
    const saved = JSON.stringify(history);
    expect(saved.includes(hidden)).toBe(false);
    expect(saved.includes(projectMarker)).toBe(false);
    const users = history.filter(row => row.message?.role === "user");
    expect(users).toHaveLength(steps.length);
    for (const [i, row] of users.entries()) {
      expect(row.message!.content.filter(b => b.type === "text").map(b => b.text)).toEqual([steps[i]!.expanded]);
    }
  });
  expect(compareRuns("M3.0.7-02", [pair]).requests).toHaveLength(5);
  expect(await consumeDuringStream()).toBe(2);
}, 130000);

// A handled input is never queued for later delivery by the SDK.
async function consumeDuringStream() {
  const held = [0, 1].map(() => ({ ...Promise.withResolvers<void>(), chunk: nonce() }));
  const marker = nonce(), main = nonce(), next = nonce(), cancel = "/cancel-review " + nonce();
  let count = 0;
  await toolScenario((_, index) => index < held.length
    ? heldReply(held[index]!.chunk, " done", () => held[index]!.promise) : streamReply(nonce()),
    async ({ options, p, peer, posts }) => {
      peer.close();
      const client = await attach(options, "a", ["desktop", "tools", "queue"]);
      try {
        const owner = await client.submit(main);
        await client.event("message.delta", f => f.params?.id === owner.id);
        const insert = async (text: string) => {
          const request = nonce();
          const queue = await client.rpc<{ items: unknown[] }>("queue.add",
            { conversation: "a", request, text, mode: "steer" });
          expect(queue.items).toHaveLength(0);
          return (await client.rpc<{ id: string }>("runs.lookup", { request })).id;
        };
        const consumed = await insert(cancel), accepted = await insert(next);
        await client.event("run.changed", f => f.params?.id === accepted && f.params?.reason === "steer_queued");
        expect(posts).toHaveLength(1);
        held[0]!.resolve();
        await client.event("message.delta", f => f.params?.id === owner.id && String(f.params?.text).includes(held[1]!.chunk));
        expect(JSON.stringify(posts[1]!.messages.at(-1))).toContain(next);
        unlinkSync(join(p.root, reviewFile));
        held[1]!.resolve();
        await client.wait(owner.id);
        await client.wait(accepted);
        await client.wait(consumed, "cancelled");
        await client.event("run.changed", f => f.params?.id === consumed && f.params?.state === "cancelled");
        const transitions = client.frames.filter(f => f.method === "run.changed" && f.params?.id === consumed);
        expect(transitions.some(f => f.params?.reason === "steer_queued")).toBe(false);
        expect([...new Set(transitions.map(f => f.params?.state))]).toEqual(["queued", "cancelled"]);
        const users = rows(p).filter(row => row.message?.role === "user");
        expect(users.map(row => row.message!.content[0]?.text)).toEqual([main, next]);
        for (const value of [cancel, marker]) expect(JSON.stringify(posts)).not.toContain(value);
        count = posts.length;
      } finally {
        held.forEach(gate => gate.resolve());
        client.close();
      }
    }, { prepare(p) {
      const dir = join(p.workspace, ".omp/commands");
      mkdirSync(dir, { recursive: true });
      mkdirSync(join(p.workspace, ".omp/extensions"), { recursive: true });
      writeFileSync(join(p.root, reviewFile), extensionSource);
      writeFileSync(join(dir, "cancel-review.md"), marker + " $1");
    } });
  return count;
}
