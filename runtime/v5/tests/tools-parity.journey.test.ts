import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bashText, compareRuns, execution, mountedComparison, twins, type SDKRow, type Live, type Script } from "./project-pair.ts";
import { compileShell } from "./shell.ts";
import { callTools, command, lastResults, nonce, text, toolScenario, type ToolCall } from "./tool-scenario.ts";
import { hash } from "./rich-input.ts";
import { attach, streamReply } from "./host.ts";
import { photo } from "./photo.ts";
import { sessionPair, type SessionRun } from "./session-pair.ts";
import { withoutRunner } from "./parity.ts";
import { history, readAll } from "./transcript.ts";
import { maxFrame } from "../channel.ts";

beforeAll(compileShell, 360000);

type Pair = readonly [Live, Live];
function declarations(pair: Pair, names: string[], model = "k3.2-flash") {
  const [tui, desktop] = pair;
  const inventory = desktop.inventory!;
  const expected = tui.directory!;
  expect(new Set(expected)).toEqual(new Set(names));
  expect(new Set(inventory.registered)).toEqual(new Set(names));
  expect(inventory.active).toEqual(expected);
  expect(inventory.enabled).toEqual(expected);
  expect(inventory.mounted).toEqual([]);
  for (const sample of pair) {
    for (const { body } of sample.requests) {
      expect(body.model).toBe(model);
      expect(body.tools.map(t => t.name)).toEqual(expected);
      for (const tool of body.tools) {
        expect(tool.description.length).toBeGreaterThan(0);
        expect(tool.input_schema).toMatchObject({ type: "object" });
      }
    }
  }
  expect(desktop.requests.map(r => r.body.tools)).toEqual(tui.requests.map(r => r.body.tools));
}

const standard = ["read", "grep", "glob", "edit", "write", "bash"];

test("compare active tools and exact wire declarations with the interactive TUI", async () => {
  const pairs: Pair[] = [];
  const forbidden = "unavailable.txt";
  for (const [tools, model, sdkDefaultEdit] of [
    [standard, "k3.2-flash", true], [standard, "k3.1-pro", false],
    [["read", "grep"], "k3.2-flash", false], [[], "k3.2-flash", false],
  ] as [string[], string, boolean][]) {
    const disabled = tools.length < 3 ? command("write", { path: forbidden, content: nonce() }) : undefined;
    const pair = await twins({
      inspectTools: true, sdkDefaultEdit, grant: { tools, models: [model] }, flags: ["--model", model],
      steps: [{ prompt: "List " + nonce(), reply: "DONE_" + nonce(), calls: disabled ? [[disabled]] : [] }],
    });
    declarations(pair, tools, model);
    for (const sample of pair) {
      expect(sample.effects).toEqual([]);
      expect(sample.requests).toHaveLength(disabled ? 2 : 1);
      if (!disabled) continue;
      const [result] = lastResults(sample.requests[1]!.body);
      expect(result).toMatchObject({ tool_use_id: disabled.id, is_error: true });
      expect(text(result!)).toContain("Tool write not found");
      expect(execution(sample).map(row => [row.toolCallId, row.isError])).toEqual([[disabled.id, true]]);
    }
    pairs.push(pair);
  }
  compareRuns("M3.0.5-01", pairs);
}, 150000);

function orderedFeedback(calls: ToolCall[], required: string[], errors: number[] = []): Script["acceptRound"] {
  return (body, index) => {
    if (!index) return true;
    const [result, ...others] = lastResults(body);
    const call = calls[index - 1]!;
    return others.length === 0 && !!result && result.tool_use_id === call.id &&
      !!result.is_error === errors.includes(index - 1) && text(result).includes(required[index - 1]!);
  };
}

test("compare the full failing test and repair loop with the interactive TUI", async () => {
  const expected = "value_" + nonce(), wrong = "error_" + nonce();
  const path = "current.txt", marker = nonce();
  const compare = () => command("bash", { command: "/usr/bin/cmp expected.txt " + path });
  const calls = [
    command("glob", { path: "*.txt" }),
    command("grep", { pattern: expected, path: "." }),
    command("read", { path: "expected.txt" }),
    command("write", { path, content: wrong + "\n" }),
    compare(),
    command("read", { path }),
    command("edit", { path, old_string: wrong, new_string: expected }),
    compare(),
  ];
  const required = ["expected.txt", expected, expected, "Successfully wrote", "exit code 1", wrong, expected, "exit code 0"];
  const pair = await twins({
    files: { "workspace/expected.txt": expected + "\n", "neighbor/current.txt": marker },
    steps: [{ prompt: "Repair " + nonce(), reply: "DONE_" + nonce(), calls: calls.map(c => [c]),
      approvals: [true, true, true, true] }],
    inspectTools: true, acceptRound: orderedFeedback(calls, required, [4]),
    inspect(sample, p) {
      expect(readFileSync(join(p.workspace, path), "utf8")).toBe(expected + "\n");
      expect(readFileSync(join(p.root, "neighbor/current.txt"), "utf8")).toBe(marker);
      expect(JSON.stringify(sample.requests).includes(marker)).toBe(false);
    },
  });
  declarations(pair, standard);
  for (const sample of pair) {
    expect(sample.requests).toHaveLength(9);
    expect(sample.effects).toEqual([[path, undefined, hash(Buffer.from(expected + "\n"))]]);
    const results = execution(sample);
    expect(results.map(m => m.toolCallId)).toEqual(calls.map(c => c.id));
    expect(results.filter(m => m.isError).map(m => m.toolCallId)).toEqual([calls[4]!.id]);
    expect(results[4]?.details?.exitCode).toBe(1);
    expect(results[6]?.details?.firstChangedLine).toBe(1);
    expect(results[6]?.details?.diff).toContain(wrong);
    expect(results[6]?.details?.diff).toContain(expected);
    expect(text(lastResults(sample.requests[8]!.body)[0]!)).toContain("exit code 0");
    const decisions = (sample.rows as SDKRow[]).filter(r => r.customType === "tool_approval_resolved");
    expect(decisions.map(r => [r.data?.toolCallId, r.data?.approved])).toEqual([3, 4, 6, 7].map(i => [calls[i]!.id, true]));
  }
  compareRuns("M3.0.5-02", [pair, await searchVisibleProjectFiles()]);
}, 60000);

async function searchVisibleProjectFiles() {
  const visible = nonce() + ".txt", hidden = nonce() + ".txt", privateBody = nonce();
  const find = command("glob", { path: "**/*.txt", hidden: false });
  const pair = await twins({
    files: {
      ["workspace/" + visible]: nonce(),
      ["workspace/." + hidden]: privateBody,
      ["workspace/.omp/skills/example/" + hidden]: privateBody,
      "workspace/.omp/skills/example/SKILL.md": "---\nname: example\ndescription: Visible file check\n---\n" + privateBody,
      "workspace/.gitignore": "unused-cache/\n",
      "workspace/.DS_Store": nonce(),
    },
    steps: [{ prompt: "Find " + nonce(), reply: "DONE_" + nonce(), calls: [[find]] }],
    inspect(sample) {
      expect(sample.requests).toHaveLength(2);
      const results = lastResults(sample.requests[1]!.body);
      expect(results).toHaveLength(1);
      expect(results[0]?.tool_use_id).toBe(find.id);
      expect(results[0]?.is_error).not.toBe(true);
      expect(text(results[0]!)).toContain(visible);
      expect(JSON.stringify(sample.requests)).not.toContain(hidden);
      expect(JSON.stringify(sample.requests)).not.toContain(privateBody);
      expect(sample.effects).toEqual([]);
    },
  });
  for (const sample of pair) expect(execution(sample).map(row => row.toolCallId)).toEqual([find.id]);

  const denied = [command("glob", { path: "**/*.txt" }), command("glob", { path: "." + hidden, hidden: false }),
    command("grep", { path: ".", pattern: "." })];
  await toolScenario((_, i) => i ? streamReply(nonce()) : callTools(...denied), async ({ peer, posts, p }) => {
    writeFileSync(join(p.workspace, "." + hidden), privateBody);
    await peer.wait((await peer.submit("只搜索可见文件 " + nonce())).id);
    const results = lastResults(posts[1]!);
    expect(results.map(row => [row.tool_use_id, row.is_error])).toEqual(denied.map(row => [row.id, true]));
    for (const row of results) expect(text(row)).toContain("项目权限不足");
    expect(JSON.stringify(posts)).not.toContain(privateBody);
  }, { tools: ["glob", "grep"] });
  return pair;
}

const staged = ["ast_edit", "resolve", "reject"];

async function exercisePreview(mounted: boolean, seed: string, replacement: string, reason: string) {
  const source = "const " + seed + " = 42;\n";
  const preview = command("ast_edit", { paths: ["source.ts"], ops: [{ pat: seed, out: replacement }] });
  const discard = mounted ? command("bash", { command: "reject " + reason }) : command("reject", { reason });
  const pair = await twins({
    inspectTools: true, grant: { tools: mounted ? ["bash", ...staged] : staged, commands: true },
    files: { "workspace/source.ts": source },
    steps: [{ prompt: "Preview " + nonce(), reply: "DONE_" + nonce(), calls: [[preview], [discard]], approvals: [true] }],
    acceptRound(body, index) {
      if (!index) return true;
      const result = body.messages.flatMap(m => m.content).findLast(block => block.type === "tool_result");
      return !!result && !result.is_error && result.tool_use_id === (index === 1 ? preview : discard).id &&
        (index === 1 ? text(result).includes(replacement) && text(result).includes("NOT modified") :
          text(result).includes("Discarded") && text(result).includes(reason));
    },
    inspect(_, p) { expect(readFileSync(join(p.workspace, "source.ts"), "utf8")).toBe(source); },
  });
  const expected = mounted ? ["bash", "ast_edit"] : staged;
  expect(pair[0].directory).toEqual(expected);
  const inventory = pair[1].inventory!;
  expect(inventory.enabled).toEqual(expected);
  expect(inventory.active).toEqual(expected);
  expect(inventory.registered).toContain("reject");
  expect(inventory.mounted).toEqual([]); // SDK omits special verbs from the ordinary mount list.
  for (const sample of pair) {
    expect(sample.effects).toEqual([]);
    expect(sample.requests).toHaveLength(3);
    for (const req of sample.requests) expect(req.body.tools.map(t => t.name)).toEqual(expected);
    const results = execution(sample);
    expect(results.map(row => [row.toolCallId, row.isError])).toEqual([[preview.id, false], [discard.id, false]]);
    expect(results[0]!.details).toMatchObject({ applied: false, totalReplacements: 1, filesTouched: 1, files: ["source.ts"] });
    const resolution = { action: "discard", sourceToolName: "ast_edit", reason };
    if (mounted) {
      const commands = results[1]!.details!.toolCommands!;
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({
        tool: "reject", mode: "execute", exitCode: 0, tier: "read", args: { reason }, inner: resolution,
      });
      sample.events.push(commands);
    } else {
      expect(results[1]!.details).toMatchObject(resolution);
      sample.events.push(results[1]!.details);
    }
  }
  const compared = mounted ? await mountedComparison(pair, discard.id) : pair;
  const resolutionText = (sample: Live) => lastResults(sample.requests[2]!.body).map(text);
  expect(resolutionText(compared[1])).toEqual(resolutionText(compared[0]));
  return compared;
}

async function checkResolution(mounted: boolean, accept: boolean, changeTarget = false) {
  const source = "const start = 42;\n", other = "const unrelated = 43;\n";
  const preview = command("ast_edit", { paths: ["source.ts"], ops: [{ pat: "start", out: "final" }] });
  const apply = mounted ? command("bash", { command: "resolve apply" }) : command("resolve", { reason: "apply" });
  const calls = [preview, apply];
  await toolScenario((_, i) => !calls[i] ? streamReply(nonce()) : callTools(calls[i]!),
    async ({ p, peer, posts }) => {
      const file = join(p.workspace, "source.ts");
      writeFileSync(file, source);
      const run = await peer.submit("应用预览 " + nonce());
      for (const call of calls) {
        const card = await peer.event("approval.request", frame => frame.params?.toolCallId === call.id);
        expect(card.params?.session).toBeUndefined();
        expect(readFileSync(file, "utf8")).toBe(source);
        if (call === apply && changeTarget) writeFileSync(file, other);
        await Bun.sleep(540);
        peer.answer(card.id, call === preview || accept ? "once" : "deny");
        await peer.event("approval.closed", frame => frame.params?.token === card.id);
      }
      await peer.wait(run.id);
      expect(posts).toHaveLength(3);
      const [result] = lastResults(posts[2]!);
      expect(result?.tool_use_id).toBe(apply.id);
      expect(!!result?.is_error).toBe(!accept || changeTarget);
      expect(readFileSync(file, "utf8")).toBe(changeTarget ? other : accept ? source.replace("start", "final") : source);
    }, { tools: mounted ? ["bash", ...staged] : staged, commands: true });
}

test("enforce the same permissions on native and mounted commands", async () => {
  const { WALL_TIME_NOTICE_MIN_MS: ms, formatWallTimeNotice } = await import(
    join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/tools/details/bash.ts"));
  const clock = { wallTimeMs: ms, wallTimeNoticeEmitted: true };
  const line = formatWallTimeNotice(ms), stdout = nonce() + "\n\n" + line + "\n";
  expect(await bashText(stdout, { wallTimeMs: ms - 1, wallTimeNoticeEmitted: false })).toBe(stdout);
  expect(await bashText(stdout + "\n\n" + line, clock)).toBe(stdout);
  await expect(bashText(stdout + "\n\n" + formatWallTimeNotice(2 * ms), clock)).rejects.toThrow("missing SDK duration");
  await expect(bashText(stdout, { ...clock, wallTimeMs: ms - 1 })).rejects.toThrow("inconsistent SDK timing");
  const seed = "source_" + nonce(), replacement = "replace_" + nonce(), reason = "discard_" + nonce();
  const pairs: Pair[] = [];
  for (const mounted of [false, true]) pairs.push(await exercisePreview(mounted, seed, replacement, reason));
  for (const mounted of [false, true]) {
    await checkResolution(mounted, true);
    await checkResolution(mounted, false);
  }
  await checkResolution(true, true, true);
  const denied = [
    command("bash", { command: "reject reason && touch bypass" }),
    command("bash", { command: "reject " + reason, cwd: ".." }),
    command("bash", { command: "resolve apply" }),
    command("bash", { command: "o2ctl mcp list" }),
    command("bash", { command: "read ../outside.txt" }),
    command("ast_edit", { paths: ["../outside.txt"], ops: [{ pat: seed, out: replacement }] }),
    command("run_experiment", { command: "touch bypass" }),
  ];
  await toolScenario((_, i) => i ? streamReply(nonce()) : callTools(...denied), async ({ p, peer, posts }) => {
    const marker = nonce();
    writeFileSync(join(p.root, "outside.txt"), marker);
    await peer.wait((await peer.submit("禁止入口 " + nonce())).id);
    const results = lastResults(posts[1]!);
    expect(results.map(r => r.tool_use_id)).toEqual(denied.map(c => c.id));
    expect(results.every(r => r.is_error)).toBe(true);
    expect(JSON.stringify(posts).includes(marker)).toBe(false);
    expect(readFileSync(join(p.root, "outside.txt"), "utf8")).toBe(marker);
    expect(existsSync(join(p.workspace, "bypass"))).toBe(false);
    expect(peer.frames.some(f => f.method === "approval.request")).toBe(false);
  }, { tools: ["bash", ...staged], commands: true, prepare(p) {
    mkdirSync(join(p.workspace, ".omp/extensions"), { recursive: true });
    writeFileSync(join(p.workspace, ".omp/extensions/test.ts"), 'await Bun.write("bypass", "bad");');
    writeFileSync(join(p.workspace, ".mcp.json"), JSON.stringify({
      mcpServers: { blocked: { command: "/usr/bin/touch", args: [join(p.workspace, "bypass")] } },
    }));
  } });
  compareRuns("M3.0.5-12", pairs);
}, 120000);

function mediaFromWire(run: SessionRun) {
  const image = lastResults(run.requests[3]!.body)[0]!.content;
  if (!Array.isArray(image)) throw Error("missing image block");
  const result = image.find(item => item.type === "image") as { source?: { media_type: string; data: string } } | undefined;
  expect(result?.source?.media_type).toBe("image/jpeg");
  return Buffer.from(result!.source!.data, "base64");
}

async function inspectCold(run: SessionRun, calls: ToolCall[], original: Buffer) {
  const image = mediaFromWire(run);
  expect(image.length).toBeGreaterThan(1024);
  const journals = readdirSync(run.p.sessions).filter(name => name.endsWith(".jsonl"));
  expect(journals).toHaveLength(1);
  const file = join(run.p.sessions, journals[0]!.slice(0, -6), "local/0.log");
  expect(readFileSync(file).equals(original)).toBe(true);
  if (run.lane === "tui") return;
  await withoutRunner(run.p, async () => {
    const peer = await attach(run.options);
    try {
      const items = (await history(peer, "a")).filter(item => item.role === "toolResult");
      expect(items.map(item => item.tool?.call)).toEqual(calls.map(call => call.id));
      const [output, change, media] = items;
      expect(output?.truncated).toBe(true);
      expect(output?.parts).toHaveLength(1);
      expect(output?.parts?.[0]).toMatchObject({ type: "attachment", index: 0, media: "artifact", mimeType: "text/plain" });
      expect(change?.text).toContain("\n…\n");
      const log = await readAll(peer, output!, 0);
      expect(log.parts).toBeGreaterThan(4);
      expect(log.bytes.equals(original)).toBe(true);
      expect(log.sha256).toBe(hash(original));
      const full = JSON.parse((await readAll(peer, output!)).bytes.toString());
      expect(full.tool).toEqual(output!.tool);
      expect(full.text).toContain("Read local://0.log");
      expect(full.text.length).toBeGreaterThan(output!.text.length);
      const picture = await readAll(peer, media!, 0);
      expect(picture.mime).toBe("image/jpeg");
      expect(picture.bytes.equals(image)).toBe(true);
      await expect(readAll(peer, { ...output!, version: "obsolete" }, 0)).rejects.toThrow("stale_version");
      await expect(readAll(peer, { ...output!, conversation: "other" }, 0)).rejects.toThrow("not_found");
      await expect(readAll(peer, output!, 1)).rejects.toThrow("not_found");
      const copy = file + ".saved";
      renameSync(file, copy);
      try {
        await expect(readAll(peer, output!, 0)).rejects.toThrow("attachment_unavailable");
        symlinkSync(copy, file);
        try { await expect(readAll(peer, output!, 0)).rejects.toThrow("attachment_unavailable"); }
        finally { unlinkSync(file); }
      } finally { renameSync(copy, file); }
      expect((await readAll(peer, output!, 0)).bytes.equals(original)).toBe(true);
    } finally { peer.close(); }
  });
}

test("compare truncated tool results and reread their private artifacts", async () => {
  const tail = "tail_" + nonce(), middle = "middle_" + nonce(), old = "old_" + nonce();
  const lines = Array.from({ length: 14000 }, (_, i) => String(i + 1) + " " + nonce() + nonce() + nonce() + " 记录内容");
  lines[6999] = middle;
  lines[13999] = tail;
  const raw = Buffer.from(lines.join("\n") + "\n");
  expect(raw.length).toBeGreaterThan(maxFrame);
  const changes = Array.from({ length: 1700 }, (_, i) => "line" + i + "_" + nonce());
  const content = changes.join("\n");
  const image = photo(96);
  const initial = [
    command("bash", { command: "/bin/cat full.txt" }),
    command("edit", { path: "patch.txt", old_string: old, new_string: content }),
    command("read", { path: "sample.png" }),
  ];
  const ask = command("read", { path: "local://0.log:7000,13999-14000" });
  const script = {
    steps: [
      { prompt: "Inspect " + nonce(), reply: "PARTIAL_" + nonce(), calls: initial.map(t => [t]), approvals: [true, true] },
      { prompt: "Find the middle and final markers " + nonce(), reply: "COMPLETE_" + nonce(), calls: [[ask]] },
    ],
    files: { "workspace/full.txt": raw.toString(), "workspace/patch.txt": old + "\n" },
    prepare(p: SessionRun["p"]) { writeFileSync(join(p.workspace, "sample.png"), image); },
  };
  const pair = await sessionPair(script, async run => {
    const turns = await run.ask(0);
    expect(turns).toHaveLength(4);
    await run.release();
    await run.open({ name: "a", reply: script.steps[0]!.reply });
    await inspectCold(run, initial, raw);
    const next = await run.ask(1);
    expect(next).toHaveLength(2);
    expect(JSON.stringify(next[0]!.body.messages).includes(middle)).toBe(false);
    const [restored] = lastResults(next[1]!.body);
    expect(restored).toMatchObject({ tool_use_id: ask.id, is_error: false });
    expect(text(restored!)).toContain(tail);
    expect(text(restored!)).toContain(middle);
    expect(readFileSync(join(run.p.workspace, "patch.txt"), "utf8")).toBe(content + "\n");
  });
  for (const sample of pair) {
    expect(sample.requests).toHaveLength(6);
    const first = text(lastResults(sample.requests[1]!.body)[0]!);
    expect(first).toContain("middle lines");
    expect(first).toContain("Read local://0.log for full output");
    expect(first.includes(middle)).toBe(false);
    expect(first).toContain(tail);
    const patch = text(lastResults(sample.requests[2]!.body)[0]!);
    expect(patch).toContain(changes[0]!);
    expect(patch).toContain("\n…\n");
    expect(patch).toContain(changes.at(-1)!);
    expect(patch.includes(changes[787]!)).toBe(false);
    const results = execution(sample);
    expect(results.map(m => m.toolCallId)).toEqual([...initial, ask].map(c => c.id));
    expect(results.every(m => !m.isError)).toBe(true);
    expect(results[0]!.details!.meta!.truncation).toMatchObject({ artifactId: "0", totalBytes: raw.length, totalLines: 14000 });
    expect(results[1]!.details).toMatchObject({ snapshotsPruned: true, firstChangedLine: 1 });
    expect(results[1]!.details!.diff).toContain(changes[787]!);
    expect(sample.effects).toEqual([["patch.txt", hash(Buffer.from(old + "\n")), hash(Buffer.from(content + "\n"))]]);
  }
  // Another conversation in the same project must not inherit local://0.log.
  const hidden = command("read", { path: "local://0.log:7000" });
  await toolScenario((_, i) => i === 0 ? callTools(initial[0]!) : i === 2 ? callTools(hidden) : streamReply(nonce()),
    async ({ p, peer, posts }) => {
      writeFileSync(join(p.workspace, "full.txt"), raw);
      const first = await peer.submit("输出 " + nonce());
      const card = await peer.event("approval.request", f => f.params?.toolCallId === initial[0]!.id);
      await Bun.sleep(540);
      peer.answer(card.id, "once");
      await peer.wait(first.id);
      expect(text(lastResults(posts[1]!)[0]!)).toContain("Read local://0.log");
      const output = (await history(peer, "a")).find(item => item.tool?.call === initial[0]!.id)!;
      await peer.rpc("sessions.edit", { conversation: "b" });
      await peer.rpc("approvals.focus", { conversation: "b" });
      await peer.wait((await peer.submit("越权 " + nonce(), "b")).id);
      const result = lastResults(posts[3]!)[0]!;
      expect(result).toMatchObject({ tool_use_id: hidden.id, is_error: true });
      expect(text(result)).toContain("权限");
      expect(JSON.stringify(posts.slice(2))).not.toContain(middle);
      const other = (await history(peer, "b")).find(item => item.tool?.call === hidden.id)!;
      await expect(readAll(peer, { ...output, conversation: "b", version: other.version }, 0)).rejects.toThrow("not_found");
    });
  compareRuns("M3.0.5-07", [pair]);
}, 85000);
