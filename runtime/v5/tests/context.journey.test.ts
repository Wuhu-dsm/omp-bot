import { beforeAll, expect, test } from "bun:test";
import { readdirSync, renameSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileShell } from "./shell.ts";
import { command, lastResults, nonce, text, type ToolCall } from "./tool-scenario.ts";
import { compareRuns, mountedComparison, twins, type Live, type Step } from "./project-pair.ts";
import { projectHost } from "./project-host.ts";
import { sessionPair } from "./session-pair.ts";
import type { Profile } from "../profile.ts";

beforeAll(compileShell, 360000);
const turn = (calls?: ToolCall[][]): Step => ({ prompt: "q" + nonce(), reply: "a" + nonce(), calls });
const read = (path: string) => [command("read", { path, i: "读取当前任务所需指令" })];
const system = (run: Live, index = 0) => run.requests[index]!.body.system!.map(block => block.text);
const contains = (value: unknown, token: string) => JSON.stringify(value).split(token).length - 1;
const occurrences = (run: Live, token: string) => run.requests.map(r => contains(r.body, token));

// The SDK displays real mtimes and sorts by them. Seed the two worktrees
// identically instead of discarding timestamps or sorting the observed prompt.
function frozenTree(p: Profile) {
  let stamp = 1700000000;
  function visit(root: string) {
    for (const name of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (name.name === ".git") continue;
      const path = join(root, name.name);
      if (name.isDirectory()) visit(path);
      stamp += 70;
      utimesSync(path, stamp, stamp);
    }
  }
  visit(p.workspace);
}

test("compare discovered explicit and appended system prompt blocks", async () => {
  const project = nonce(), user = nonce(), template = nonce(), append = nonce(), hidden = nonce(), literal = nonce();
  const files = { "agent/SYSTEM.md": user, "agent/APPEND_SYSTEM.md": hidden,
    "workspace/.omp/SYSTEM_TEMPLATE.md": template + " {{model}}", "workspace/.omp/APPEND_SYSTEM.md": append };
  const all = { ...files, "workspace/.omp/SYSTEM.md": project + " {{model}}" };
  const normal = await twins({ steps: [turn()] });
  const projectText = await twins({ files: all, steps: [turn()] });
  const templated = await twins({ files, steps: [turn()] });
  const explicit = await twins({ files: all, grant: { system: literal }, steps: [turn()] });
  const appended = await twins({ files: { "agent/APPEND_SYSTEM.md": hidden }, steps: [turn()] });
  for (const run of normal) {
    const [base, context] = system(run);
    expect(base).toContain("omp's trusted coding assistant");
    expect(context).toContain("<project-context>");
    expect(context).toContain("kimi-code/k3.2-flash");
  }
  for (const [pair, prompt] of [[projectText, project + " {{model}}"], [templated, template + " kimi-code/k3.2-flash"],
    [explicit, literal]] as const) {
    for (const run of pair) {
      const blocks = system(run);
      expect(blocks).toHaveLength(2);
      expect(blocks[0]!.startsWith(prompt)).toBe(true);
      expect(blocks[1]!.trimEnd().endsWith(append)).toBe(true);
      expect(contains(blocks, append)).toBe(1);
      for (const name of [project, user, template, hidden, literal]) {
        expect(contains(blocks, name)).toBe(prompt.startsWith(name) ? 1 : 0);
      }
    }
  }
  for (const run of appended) {
    expect(system(run)[0]).toBe(system(normal[0])[0]);
    expect(system(run)[1]!.trimEnd().endsWith(hidden)).toBe(true);
  }
  expect(compareRuns("M3.0.3-01", [normal, projectText, templated, explicit, appended]).requests).toHaveLength(5);
}, 120000);

test("load only applicable root and descendant instructions when reading a file", async () => {
  const root = nonce(), local = nonce(), deep = nonce(), sibling = nonce(), outside = nonce(), parent = nonce();
  const body = nonce(), extra = nonce();
  const paths = ["src/AGENTS.md", "src/deep/AGENTS.md", "src/deep/body.txt"];
  const steps = [turn(paths.map(read)), turn()];
  const pair = await twins({ steps, prepare: frozenTree,
    config: "includeWorkspaceTree: true\n",
    files: { "workspace/.omp/config.yml": "contextFiles:\n  extra: [TEAM.md]\n", "agent/TEAM.md": outside,
      "workspace/AGENTS.md": root, "workspace/TEAM.md": extra, "workspace/src/AGENTS.md": local,
      "workspace/src/deep/AGENTS.md": deep, "workspace/src/deep/body.txt": body,
      "workspace/sibling/AGENTS.md": sibling, "neighbor/AGENTS.md": outside, "AGENTS.md": parent } });
  for (const run of pair) {
    const first = system(run)[1]!;
    expect(first).toContain("<dir-context>");
    expect(first).toContain("src/deep/AGENTS.md");
    expect(first).toContain("deeper rules override");
    for (const token of [root, extra]) expect(occurrences(run, token)).toEqual([1, 1, 1, 1, 1]);
    for (const token of [sibling, outside, parent]) expect(occurrences(run, token)).toEqual([0, 0, 0, 0, 0]);
    for (const [i, token] of [local, deep, body].entries()) {
      const post = run.requests[i + 1]!.body;
      const results = lastResults(post);
      expect(results).toHaveLength(1);
      expect(results[0]!.tool_use_id).toBe(steps[0]!.calls![i]![0]!.id);
      expect(text(results[0]!)).toContain(token);
      expect(occurrences(run, token)).toEqual([0, +(i < 1), +(i < 2), 1, 1]);
    }
  }
  expect(compareRuns("M3.0.3-02", [pair]).requests).toHaveLength(5);
}, 60000);

test("distinguish neighboring worktrees git state and the optional tree", async () => {
  const rule = nonce(), never = nonce(), filename = nonce() + ".txt";
  const current = await twins({ steps: [turn()], files: { "workspace/first.txt": nonce() } });
  const nested = await twins({ steps: [turn(), turn()],
    files: { ["workspace/child/" + filename]: nonce(), "workspace/support/AGENTS.md": rule, "agent/private.txt": never },
    config: "workspace:\n  additionalDirectories: [support, support]\nincludeWorkspaceTree: true\n",
    prepare(p) {
      // Outer workspace with one direct Git worktree and untracked files.
      renameSync(join(p.workspace, ".git"), join(p.workspace, "child", ".git"));
      frozenTree(p);
    } });
  for (const run of current) {
    const head = system(run).join("\n");
    expect(head).not.toMatch(/<(?:workspace-tree|workspace-roots|active-repo-context)>/);
    expect(head).not.toContain(rule);
    expect(head).not.toContain(filename);
  }
  for (const run of nested) {
    expect(occurrences(run, rule)).toEqual([1, 1]);
    for (const [index, { body }] of run.requests.entries()) {
      const head = system(run, index).join("\n");
      expect(head).toContain("<active-repo-context>");
      expect(head).toContain("`child`");
      expect(head).toContain("<workspace-tree>");
      expect(head).toContain(filename);
      expect(head).toContain("<workspace-roots>");
      expect(contains(head, "/support\\n</workspace-roots>")).toBe(1);
      expect(JSON.stringify(body.messages[0])).toContain("current working directory:");
      expect(JSON.stringify(body)).not.toContain(never);
      expect(head).not.toContain("first.txt");
    }
  }
  // A project cannot add an ancestor, even if it contains readable instructions.
  await projectHost({ files: { "workspace/.omp/config.yml": "workspace:\n  additionalDirectories: [..]\n",
    "AGENTS.md": never } }, async ({ peer, posts }) => {
    await peer.wait((await peer.submit(nonce())).id);
    expect(contains(posts, never)).toBe(0);
    expect(contains(posts, "<workspace-roots>")).toBe(0);
  });
  expect(compareRuns("M3.0.3-03", [current, nested]).requests).toHaveLength(3);
}, 90000);

test("activate trusted conditional rules only once at the matching scope", async () => {
  const fixed = nonce(), conditional = nonce(), other = nonce(), match = "probe" + nonce();
  const filename = match + ".txt";
  const rule = (token: string) => "---\ncondition: " + match +
    "\nscope: tool:read\ninterruptMode: never\nrepeatMode: once\n---\n" + token;
  const pair = await twins({ steps: [turn(), turn([read(filename)]), turn([read(filename)])],
    files: { "workspace/.omp/rules/generic.md": "---\nalwaysApply: true\n---\n" + fixed,
      "workspace/.omp/rules/guard.md": rule(conditional), "agent/rules/guard.md": rule(other),
      ["workspace/" + filename]: nonce() } });
  for (const run of pair) {
    expect(occurrences(run, fixed)).toEqual([1, 1, 1, 1, 1]);
    expect(occurrences(run, conditional)).toEqual([0, 0, 1, 1, 1]);
    expect(occurrences(run, other)).toEqual([0, 0, 0, 0, 0]);
    const message = run.requests[2]!.body.messages.at(-1)!;
    expect(message.content[0]!.text).toContain('<system-reminder reason="rule_violation" rule="guard"');
    expect(message.content[0]!.text).toContain('.omp/rules/guard.md');
    expect(message.content[0]!.text).toContain(conditional);
    expect(contains(run.rows.filter(row => row.message?.role === "user"), conditional)).toBe(0);
    expect(contains(system(run, 2), conditional)).toBe(0);
  }
  expect(compareRuns("M3.0.3-05", [pair]).requests).toHaveLength(5);
}, 60000);

test("match transcript format guidance to actual rendering support", async () => {
  const enabled = await twins({ steps: [turn()], grant: { render: true } });
  const disabled = await twins({ steps: [turn()], grant: { render: false } });
  for (const run of enabled) {
    const text = system(run)[0]!;
    expect(text).toContain("```mermaid");
    expect(text).toContain("```svg");
    expect(text).toContain("renders inline");
  }
  for (const run of disabled) expect(system(run)[0]).not.toMatch(/```(?:mermaid|svg)/);
  expect(compareRuns("M3.0.3-08", [enabled, disabled]).requests).toHaveLength(2);
}, 60000);

test("refresh effective tools skills and mounted commands on the next turn", async () => {
  const initial = nonce(), added = nonce(), secret = nonce(), filename = "source.ts";
  const file = "workspace/.omp/skills/pin/SKILL.md";
  const skill = (description: string) => "---\nname: pin\ndescription: " + description + "\n---\n" + secret;
  const files = { [file]: skill(initial), ["workspace/" + filename]: "const marker = 7;\n" };
  const base = { tools: ["read"] }, minimal = { tools: ["glob"] };
  const steps = [turn([read("skill://pin")]), turn(), turn([read("skill://pin")])];
  const changed = await sessionPair({ steps, grant: base, files }, async run => {
    const ask = async (index: number, grant: typeof base, tag?: string) => {
      const posts = await run.ask(index);
      for (const { body } of posts) {
        expect(body.tools.map(tool => tool.name)).toEqual(grant.tools);
        for (const tool of body.tools) {
          expect(tool.description.length).toBeGreaterThan(0);
          expect(tool.input_schema).toHaveProperty("properties");
        }
        expect(contains(body.system, initial)).toBe(tag === initial ? 1 : 0);
        expect(contains(body.system, added)).toBe(tag === added ? 1 : 0);
        expect(contains(body.system, secret)).toBe(0);
        expect(JSON.stringify(body.system).includes("skill://")).toBe(!!tag);
      }
      if (tag) {
        const result = lastResults(posts[1]!.body)[0]!;
        expect(result.is_error).toBe(false);
        expect(text(result)).toContain(tag);
        expect(text(result)).toContain(secret);
      }
    };
    await ask(0, base, initial);
    await run.release();
    writeFileSync(join(run.p.root, "project.json"), JSON.stringify(minimal));
    unlinkSync(join(run.p.root, file));
    await run.open({ name: "a", reply: steps[0]!.reply }, false, minimal);
    await ask(1, minimal);
    await run.release();
    writeFileSync(join(run.p.root, "project.json"), JSON.stringify(base));
    writeFileSync(join(run.p.root, file), skill(added));
    await run.open({ name: "a", reply: steps[1]!.reply }, false, base);
    await ask(2, base, added);
  });
  const reason = "discard_" + nonce(), next = "next" + nonce();
  const preview = command("ast_edit", { paths: [filename], ops: [{ pat: "marker", out: next }] });
  const discard = command("bash", { command: "reject " + reason });
  const mounted = await twins({ files, inspectTools: true, grant: { tools: ["read", "bash", "ast_edit", "resolve", "reject"], commands: true },
    steps: [{ ...turn([[preview], [discard]]), approvals: [true] }, turn()] });
  const active = ["read", "bash", "ast_edit"];
  expect(mounted[0].directory).toEqual(active);
  expect(mounted[1].inventory!.active).toEqual(active);
  expect(mounted[1].inventory!.registered).toContain("reject");
  for (const run of mounted) {
    expect(run.effects).toEqual([]);
    const posts = run.requests.map(r => r.body);
    for (const body of posts) expect(body.tools.map(t => t.name)).toEqual(active);
    for (const [index, call, token] of [[1, preview, next], [2, discard, reason]] as const) {
      const matching = posts[index]!.messages.flatMap(m => m.content)
        .filter(b => b.type === "tool_result" && b.tool_use_id === call.id);
      expect(matching).toHaveLength(1);
      expect(text(matching[0]!)).toContain(token);
      expect(matching[0]!.is_error).toBe(false);
    }
    expect(contains(posts.at(-1)!.system, initial)).toBe(1);
  }
  expect(compareRuns("M3.0.3-04", [changed, await mountedComparison(mounted, discard.id)]).requests).toHaveLength(9);
}, 120000);

test("recover prompt files without retaining superseded branch instructions", async () => {
  const file = "instructions.md", addition = "closing.md";
  const first = nonce(), second = nonce(), last = nonce(), original = nonce(), restored = nonce();
  const steps = [turn(), turn(), turn(), turn()];
  const pair = await sessionPair({ steps, flags: ["--system-prompt", file, "--append-system-prompt", addition],
    files: { ["workspace/" + file]: first, ["workspace/" + addition]: original },
    prepare(p) {
      const promptFiles = { systemPromptFile: join(p.workspace, file), appendSystemPromptFile: join(p.workspace, addition) };
      writeFileSync(join(p.root, "project.json"), JSON.stringify({ promptFiles }), { mode: 0o600 });
    } }, async run => {
    const reload = () => run.manage("/reload", "Applied the held context changes", ["context_reloaded", "context_checked"]);
    const send = async (index: number, before: string, append: string) => {
      const posts = await run.ask(index);
      expect(posts).toHaveLength(1);
      const { body } = posts[0]!;
      expect(body.system![0]!.text.startsWith(before)).toBe(true);
      expect(body.system!.at(-1)!.text.trimEnd().endsWith(append)).toBe(true);
      for (const tag of [first, second, last, original, restored])
        expect(contains(body.system, tag)).toBe([before, append].includes(tag) ? 1 : 0);
      return body;
    };
    await send(0, first, original);
    const path = join(run.p.workspace, file), supplement = join(run.p.workspace, addition);
    writeFileSync(path, second);
    unlinkSync(supplement);
    await reload();
    await send(1, second, original);
    writeFileSync(supplement, restored);
    writeFileSync(path, last);
    await reload();
    await send(2, last, restored);
    const firstAnswer = run.history().find(r => r.message?.role === "assistant")!;
    await run.release();
    await run.open({ name: "a", reply: steps[2]!.reply });
    await run.checkout(firstAnswer, false);
    const branch = await send(3, last, restored);
    expect(contains(branch.messages, steps[0]!.reply)).toBe(1);
    for (const step of steps.slice(1, 3)) expect(contains(branch.messages, step.reply)).toBe(0);
  });
  expect(compareRuns("M3.0.3-06", [pair]).requests).toHaveLength(4);
}, 115000);
