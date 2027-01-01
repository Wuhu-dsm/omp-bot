import { beforeAll, expect, test } from "bun:test";
import { readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bashComparison, bashText, compareRuns, execution, twins, type SDKRow, type Live, type Script } from "./project-pair.ts";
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
function declarations(pair: Pair, model = "k3.2-flash") {
  const [tui, desktop] = pair;
  const inventory = desktop.inventory!;
  const expected = tui.requests[0]!.body.tools.map(tool => tool.name);
  expect(tui.directory).toEqual(expected.slice(0, tui.directory!.length));
  expect(inventory.registered).toEqual(expect.arrayContaining(expected));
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

test("compare active tools and exact wire declarations with the interactive TUI", async () => {
  const pairs: Pair[] = [];
  for (const [model, config] of [
    ["k3.2-flash", undefined], ["k3.1-pro", "edit:\n  mode: replace\n"], ["k3.2-flash", "edit:\n  mode: none\n"],
  ] as const) {
    const path = "unchanged.txt", original = nonce();
    const disabled = config?.includes("none") ? command("edit", { path, old_string: original, new_string: nonce() }) : undefined;
    const pair = await twins({
      inspectTools: true, sdkDefaultEdit: true,
      config: "modelRoles:\n  default: kimi-code/" + model + "\n" + (config ?? ""),
      flags: ["--model", model], files: { ["workspace/" + path]: original + "\n" },
      steps: [{ prompt: "List " + nonce(), reply: "DONE_" + nonce(), calls: disabled ? [[disabled]] : [] }],
    });
    declarations(pair, model);
    for (const sample of pair) {
      expect(sample.effects).toEqual([]);
      expect(sample.requests).toHaveLength(disabled ? 2 : 1);
      const offered = sample.requests[0]!.body.tools.map(tool => tool.name);
      expect(offered).toContain("write");
      expect(offered.includes("edit")).toBe(!disabled);
      if (!disabled) continue;
      const [result] = lastResults(sample.requests[1]!.body);
      expect(result).toMatchObject({ tool_use_id: disabled.id, is_error: true });
      expect(text(result!)).toContain("Tool edit not found");
      expect(execution(sample).map(row => [row.toolCallId, row.isError])).toEqual([[disabled.id, true]]);
    }
    pairs.push(pair);
  }
  compareRuns("M3.0.5-01", pairs);
}, 120000);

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
  const viewTodos = command("todo", { op: "view" });
  const missing = command("missing_" + nonce(), {});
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
    viewTodos, missing,
  ];
  const required = ["expected.txt", expected, expected, "Successfully wrote", "exit code 1", wrong, expected,
    "exit code 0", "Todo list is empty.", "Tool " + missing.name + " not found"];
  const prompt = "Repair " + nonce(), reply = "DONE_" + nonce();
  const pairs: Pair[] = [];
  for (const [mode, ask, policies] of [
    ["yolo", [], ""],
    ["always-ask", [3, 4, 6, 7], ""],
    ["write", [4, 7], ""],
    ["always-ask", [2, 4, 5, 6, 7], "  approval:\n    write: allow\n    read: prompt\n    grep: deny\n"],
  ] as const) {
    const policy = !!policies;
    const pair = await twins({
      toolSettings: (mode === "yolo" ? "" : "  approvalMode: " + mode + "\n") + policies,
      files: { "workspace/expected.txt": expected + "\n", "neighbor/current.txt": marker },
      steps: [{ prompt, reply, calls: calls.map(call => [call]), approvals: ask.map(() => true) }],
      inspectTools: true,
      acceptRound: orderedFeedback(calls, policy ? [required[0]!, "blocked by user policy", ...required.slice(2)] : required,
        policy ? [1, 4, 9] : [4, 9]),
      inspect(sample, p) {
        expect(readFileSync(join(p.workspace, path), "utf8")).toBe(expected + "\n");
        expect(readFileSync(join(p.root, "neighbor/current.txt"), "utf8")).toBe(marker);
        expect(JSON.stringify(sample.requests)).not.toContain(marker);
      },
    });
    declarations(pair);
    for (const sample of pair) {
      expect(sample.requests).toHaveLength(calls.length + 1);
      expect(sample.effects).toEqual([[path, undefined, hash(Buffer.from(expected + "\n"))]]);
      const results = execution(sample);
      expect(results.map(row => row.toolCallId)).toEqual(calls.map(call => call.id));
      expect(results.filter(row => row.isError).map(row => row.toolCallId))
        .toEqual((policy ? [1, 4, 9] : [4, 9]).map(index => calls[index]!.id));
      expect(results[4]?.details?.exitCode).toBe(1);
      expect(results[6]?.details?.firstChangedLine).toBe(1);
      expect(results[6]?.details?.diff).toContain(expected);
      expect(results[7]!.isError).not.toBe(true);
      expect(results[7]?.details?.exitCode).toBeUndefined();
      expect(text(lastResults(sample.requests[8]!.body)[0]!)).toContain("exit code 0");
      const rows = sample.rows as SDKRow[];
      const approvals = rows.filter(row => row.customType === "tool_approval_requested");
      expect(approvals.map(row => [row.data?.toolCallId, row.data?.approvalMode]))
        .toEqual(ask.map(index => [calls[index]!.id, mode]));
      const decisions = rows.filter(row => row.customType === "tool_approval_resolved");
      expect(decisions.map(row => [row.data?.toolCallId, row.data?.approved]))
        .toEqual(ask.map(index => [calls[index]!.id, true]));
      if (sample.view) expect(sample.view.decisions).toEqual(ask.map(index => ({ call: calls[index]!.id, allow: true })));
    }
    const progress = pair[1].progress!;
    const last = (call: ToolCall) => progress.findLast(row => row.toolCallId === call.id);
    expect(last(viewTodos)).toMatchObject({ tool: viewTodos.name, state: "completed" });
    expect(last(missing)).toMatchObject({ state: "failed" });
    expect(JSON.stringify(progress)).not.toContain(missing.name);
    const compared = await bashComparison(pair, calls[4]!.id, { exitCode: 1 });
    pairs.push(await bashComparison(compared, calls[7]!.id));
  }
  compareRuns("M3.0.5-02", [...pairs, await searchVisibleProjectFiles()]);
}, 150000);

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

  return pair;
}

function astPreview(mounted: boolean, params: ToolCall["input"]) {
  return mounted ? command("bash", { command: "ast_edit -j '" + JSON.stringify(params) + "'" }) : command("ast_edit", params);
}

async function asyncPreviewText(raw: string, durationMs: number) {
  // The report keeps the enclosing job duration. Its Bash footer measures only
  // command execution within that job, rounded to a hundredth of a second.
  const closing = "\n</system-notice>";
  if (!raw.endsWith(closing)) throw Error("invalid SDK async result envelope");
  const body = raw.slice(0, -closing.length);
  const timing = body.match(/\n\n\[took ([0-9]+\.[0-9]+)s\]$/u);
  let report = body;
  if (timing) {
    const wallTimeMs = Math.round(Number(timing[1]) * 1000);
    if (wallTimeMs > durationMs + 5) throw Error("SDK command duration exceeds its background job duration");
    report = await bashText(body, { wallTimeMs, wallTimeNoticeEmitted: true });
  }
  // The SDK report surrounds the command output with its own line break.
  // Compare the whole report after removing extra separators at that boundary.
  return report.replace(/\n+$/u, "") + closing;
}

async function exercisePreview(mounted: boolean, seed: string, replacement: string, reason: string) {
  const sdk = join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src");
  const { PREVIEW_PENDING_NOTICE } = await import(join(sdk, "tools/resolve.ts"));
  const { ASYNC_RESULT_MESSAGE_TYPE } = await import(join(sdk, "session/async-job-delivery.ts"));
  const source = "const " + seed + " = 42;\n";
  const preview = astPreview(mounted, { paths: ["source.ts"], ops: [{ pat: seed, out: replacement }] });
  const discard = mounted ? command("bash", { command: "reject " + reason }) : command("reject", { reason });
  const receivePreview = (content: string) => content.includes(PREVIEW_PENDING_NOTICE) && content.includes(replacement);
  const calls = mounted ? [[preview], [], [discard]] : [[preview], [discard]];
  const pair = await twins({
    inspectTools: true, toolSettings: "  approvalMode: always-ask\n", commands: mounted,
    config: "dev:\n  autoqa: false\nastEdit:\n  enabled: true\n",
    files: { "workspace/source.ts": source },
    steps: [{ prompt: "Preview " + nonce(), reply: "DONE_" + nonce(), calls, approvals: [true],
      waitingForJob: mounted ? "Waiting " + nonce() : undefined }],
    acceptRound(body, index) {
      if (!index) return true;
      const blocks = body.messages.flatMap(m => m.content);
      if (mounted && index === 2) return blocks.some(block => block.type === "text" && receivePreview(block.text ?? ""));
      const result = blocks.findLast(block => block.type === "tool_result");
      if (!result || result.is_error || result.tool_use_id !== (index === 1 ? preview : discard).id) return false;
      if (index === 1) return mounted ? text(result).includes("(awaiting approval)") : receivePreview(text(result));
      return text(result).includes("Discarded") && text(result).includes(reason);
    },
    inspect(_, p) { expect(readFileSync(join(p.workspace, "source.ts"), "utf8")).toBe(source); },
  });
  const [tui, desktop] = pair;
  const { active, mounted: commands, registered } = desktop.inventory!;
  expect(tui.directory).toEqual([...active, ...commands].slice(0, tui.directory!.length));
  expect(registered).toEqual(expect.arrayContaining(["ast_edit", "reject"]));
  expect(active.includes("ast_edit")).toBe(!mounted);
  expect(active.includes("reject")).toBe(!mounted);
  expect(commands.includes("ast_edit")).toBe(mounted);
  async function checked(sample: Live) {
    expect(sample.effects).toEqual([]);
    expect(sample.requests).toHaveLength(calls.length + 1);
    for (const { body } of sample.requests) expect(body.tools.map(t => t.name)).toEqual(active);
    const results = execution(sample);
    expect(results.map(row => [row.toolCallId, row.isError])).toEqual([[preview.id, false], [discard.id, false]]);
    const resolution = { action: "discard", sourceToolName: "ast_edit", reason };
    const changes = { applied: false, totalReplacements: 1, filesTouched: 1, files: ["source.ts"] };
    const approvals = (sample.rows as SDKRow[]).filter(r => r.customType === "tool_approval_requested");
    const decisions = (sample.rows as SDKRow[]).filter(r => r.customType === "tool_approval_resolved");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]?.data).toMatchObject({ toolName: "ast_edit", approvalMode: "always-ask" });
    const approval = approvals[0]?.data;
    if (!approval?.toolCallId) throw Error("missing SDK approval call");
    const approvalId = approval.toolCallId;
    expect(mounted ? approval.parentToolCallId : approvalId).toBe(preview.id);
    expect(decisions.map(r => [r.data?.toolCallId, r.data?.approved])).toEqual([[approvalId, true]]);
    if (sample.view) expect(sample.view.decisions).toEqual([{ call: approvalId, allow: true }]);
    if (mounted) {
      const background = results[0]!.details as { async?: { jobId?: string; state?: string } };
      expect(background.async?.state).toBe("running");
      const completions = sample.rows.filter(row => row.customType === ASYNC_RESULT_MESSAGE_TYPE) as
        { content?: string; details?: { jobs?: { durationMs?: number }[] } }[];
      expect(completions).toHaveLength(1);
      const [completion] = completions;
      expect(completion?.details?.jobs).toEqual([expect.objectContaining({
        jobId: background.async?.jobId, type: "bash", status: "completed",
      })]);
      const raw = completion?.content, durationMs = completion?.details?.jobs?.[0]?.durationMs;
      if (raw === undefined || typeof durationMs !== "number" || !Number.isFinite(durationMs))
        throw Error("missing SDK background result or timing");
      expect(receivePreview(raw)).toBe(true);
      const normalized = await asyncPreviewText(raw, durationMs);
      const requests = structuredClone(sample.requests);
      for (const { body } of requests.slice(2)) {
        const received = body.messages.flatMap(m => m.content).filter(block => block.type === "text" && block.text === raw);
        expect(received).toHaveLength(1);
        received[0]!.text = normalized;
      }
      const commands = results[1]!.details!.toolCommands!;
      expect(commands).toEqual([expect.objectContaining({
        tool: "reject", mode: "execute", exitCode: 0, tier: "read", args: { reason }, inner: expect.objectContaining(resolution),
      })]);
      sample.events.push(commands);
      return { ...sample, requests };
    }
    expect(results[0]!.details).toMatchObject(changes);
    expect(results[1]!.details).toMatchObject(resolution);
    sample.events.push(results[1]!.details);
    return sample;
  }
  const verified = [await checked(tui), await checked(desktop)] as const;
  const compared = mounted ? await bashComparison(verified, discard.id) : verified;
  const resolutionText = (sample: Live) => lastResults(sample.requests.at(-1)!.body).map(text);
  expect(resolutionText(compared[1])).toEqual(resolutionText(compared[0]));
  return compared;
}

async function checkResolution(accept: boolean, changeTarget = false) {
  const source = "const start = 42;\n", other = "const unrelated = 43;\n";
  const preview = command("ast_edit", { paths: ["source.ts"], ops: [{ pat: "start", out: "final" }] });
  const apply = command("resolve", { reason: "apply" });
  const discard = command("reject", { reason: "The user denied application." });
  const approvals = [preview, apply];
  // A denied apply leaves the preview pending; let the model discard it explicitly.
  const calls = accept ? approvals : [...approvals, discard];
  await toolScenario((_, i) => !calls[i] ? streamReply(nonce()) : callTools(calls[i]!),
    async ({ p, peer, posts }) => {
      const file = join(p.workspace, "source.ts");
      writeFileSync(file, source);
      const run = await peer.submit("应用预览 " + nonce());
      for (const call of approvals) {
        const card = await peer.event("approval.request", frame => frame.params?.toolCallId === call.id);
        expect(readFileSync(file, "utf8")).toBe(source);
        if (call === apply && changeTarget) writeFileSync(file, other);
        await Bun.sleep(540);
        peer.answer(card.id, call === preview || accept ? "once" : "deny");
        await peer.event("approval.closed", frame => frame.params?.token === card.id);
      }
      await peer.wait(run.id);
      expect(posts).toHaveLength(calls.length + 1);
      const [result] = lastResults(posts[2]!);
      expect(result?.tool_use_id).toBe(apply.id);
      expect(!!result?.is_error).toBe(!accept || changeTarget);
      if (changeTarget) expect(text(result!)).toContain("Preview is stale / no longer matches");
      if (!accept) {
        expect(text(result!)).toContain("Tool call denied by user: resolve");
        const [discarded] = lastResults(posts[3]!);
        expect(discarded).toMatchObject({ tool_use_id: discard.id, is_error: false });
        expect(text(discarded!)).toContain("Discarded:");
      }
      expect(readFileSync(file, "utf8")).toBe(changeTarget ? other : accept ? source.replace("start", "final") : source);
    }, { commands: true, prepare(p) {
      writeFileSync(join(p.agent, "config.yml"), "astEdit:\n  enabled: true\ntools:\n  commands: false\n" +
        "  approvalMode: always-ask\n  approval:\n    resolve: prompt\n", { mode: 0o600 });
    } });
}

test("enforce the same permissions on native and mounted commands", async () => {
  const { WALL_TIME_NOTICE_MIN_MS: ms, formatWallTimeNotice, formatExitCodeNotice } = await import(
    join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/tools/details/bash.ts"));
  const { formatOutputNotice } = await import(
    join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/tools/output-meta-format.ts"));
  const clock = { wallTimeMs: ms, wallTimeNoticeEmitted: true };
  const line = formatWallTimeNotice(ms), stdout = nonce() + "\n\n" + line + "\n";
  expect(await bashText(stdout, { wallTimeMs: ms - 1, wallTimeNoticeEmitted: false })).toBe(stdout);
  expect(await bashText(stdout + "\n\n" + line, clock)).toBe(stdout);
  const meta = { truncation: { direction: "tail", truncatedBy: "lines",
    totalLines: 10, totalBytes: 100, outputLines: 5, outputBytes: 50, artifactId: "0" } };
  const notice = formatOutputNotice(meta);
  expect(notice).toContain("local://0.log");
  expect(await bashText(stdout + "\n\n" + line + notice, { ...clock, meta })).toBe(stdout + notice);
  await expect(bashText(stdout + notice, { ...clock, meta })).rejects.toThrow("missing SDK duration");
  const exitNotice = "\n\n" + formatExitCodeNotice(1);
  expect(await bashText(stdout + "\n\n" + line + exitNotice, { ...clock, exitCode: 1 })).toBe(stdout + exitNotice);
  await expect(bashText(stdout + "\n\n" + line + exitNotice, { ...clock, exitCode: 2 })).rejects.toThrow("missing SDK duration");
  await expect(bashText(stdout + "\n\n" + formatWallTimeNotice(2 * ms), clock)).rejects.toThrow("missing SDK duration");
  await expect(bashText(stdout, { ...clock, wallTimeMs: ms - 1 })).rejects.toThrow("inconsistent SDK timing");
  const report = "<system-notice>\n" + stdout + "\npreview diff";
  const end = "\n</system-notice>";
  expect(await asyncPreviewText(report + end, ms)).toBe(report + end);
  const measured = report + "\n\n" + line + end;
  expect(await asyncPreviewText(measured, ms)).toBe(report + end);
  expect(await asyncPreviewText(report + "\n" + end, ms)).toBe(report + end);
  expect(await asyncPreviewText(report + "\n\n\n" + line + end, ms)).toBe(report + end);
  await expect(asyncPreviewText(measured, ms - 10)).rejects.toThrow("exceeds its background job duration");
  const seed = "source_" + nonce(), replacement = "replace_" + nonce(), reason = "discard_" + nonce();
  const pairs: Pair[] = [];
  for (const mounted of [false, true]) pairs.push(await exercisePreview(mounted, seed, replacement, reason));
  await checkResolution(true);
  await checkResolution(false);
  await checkResolution(true, true);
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
  const { WALL_TIME_NOTICE_MIN_MS } = await import(
    join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/tools/details/bash.ts"));
  const seconds = (WALL_TIME_NOTICE_MIN_MS + 240) / 1000;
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
    command("bash", { command: "/bin/sleep " + seconds + " && /bin/cat full.txt" }),
    command("edit", { path: "patch.txt", old_string: old, new_string: content }),
    command("read", { path: "sample.png" }),
  ];
  const ask = command("read", { path: "local://0.log:7000,13999-14000" });
  const script = {
    toolSettings: "  approvalMode: always-ask\n",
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
    expect(results[0]!.details!.wallTimeNoticeEmitted).toBe(true);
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
      expect(text(result)).toBe("Local file not found: local://0.log");
      expect(JSON.stringify(posts.slice(2))).not.toContain(middle);
      const other = (await history(peer, "b")).find(item => item.tool?.call === hidden.id)!;
      await expect(readAll(peer, { ...output, conversation: "b", version: other.version }, 0)).rejects.toThrow("not_found");
    });
  // Compare an independent copy after checking each raw SDK and wire result.
  type Message = NonNullable<Live["rows"][number]["message"]>;
  const compared = await bashComparison(pair, initial[0]!.id, {
    storedResults: history => (history as { history: Message[] }[]).flatMap(group => group.history),
  });
  compareRuns("M3.0.5-07", [compared]);
}, 85000);
