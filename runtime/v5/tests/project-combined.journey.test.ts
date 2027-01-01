import { beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until } from "./fixture.ts";
import { attach, streamReply } from "./host.ts";
import { photo } from "./photo.ts";
import { compareRuns, execution, type SDKRow, type Body } from "./project-pair.ts";
import { contextReply } from "./project-reply.ts";
import { hash } from "./rich-input.ts";
import { readSessions, sessionPair, thresholdConfig, type SessionRow } from "./session-pair.ts";
import { compileShell } from "./shell.ts";
import { callTools, command, lastResults, nonce, text, type ToolCall } from "./tool-scenario.ts";
import { history, readAll } from "./transcript.ts";

beforeAll(compileShell, 360000);

type Result = NonNullable<SessionRow["message"]> & NonNullable<SDKRow["message"]>;

function images(body: Body) {
  return body.messages.flatMap(message => message.content
    .filter(block => block.type === "image").map(block => {
      const source = (block as { source?: { type: string; data: string } }).source;
      if (!source || source.type !== "base64") throw Error("non-inline provider image");
      return hash(Buffer.from(source.data, "base64"));
    }));
}

async function task(accept: boolean) {
  const rule = "RULE_" + nonce(), skill = "BODY_" + nonce(), purpose = "CHECK_" + nonce();
  const decoy = "DECOY_" + nonce(), outside = "NEIGHBOR_" + nonce();
  const expected = "value_" + nonce(), wrong = "incorrect_" + nonce();
  const png = photo(16), image = "workspace/task.png", signature = hash(png);
  const name = "current.txt", target = "src/" + name, source = "src/expected.txt";
  const compare = () => command("bash", { i: "Run comparison", command: "/usr/bin/cmp " + source + " " + target });
  const read = (path: string) => command("read", { i: "Inspect text", path });
  const write = command("write", { i: "Apply draft", path: target, content: wrong + "\n" });
  const checks = [
    [read("AGENTS.md"), rule], [read("skill://repair"), skill],
    [command("glob", { i: "Find files", path: "src/*.txt" }), "expected.txt"],
    [command("grep", { i: "Inspect expected value", pattern: "value_", path: "src" }), expected],
    [read(source), expected], [write, accept ? "Successfully wrote" : "denied", !accept],
  ] as [ToolCall, string, boolean?][];
  if (accept) checks.push([compare(), "exit code 1", true], [read(target), wrong],
    [command("edit", { i: "Correct failure", path: target, old_string: wrong, new_string: expected }), expected],
    [compare(), "exit code 0"]);
  const mutating = checks.map(([call]) => call).filter(call => ["bash", "write", "edit"].includes(call.name));
  const files = {
    "workspace/AGENTS.md": "Obey " + rule + ". Work in src/ only. Read skill://repair before working.\n",
    "workspace/.omp/skills/repair/SKILL.md":
      "---\nname: repair\ndescription: " + purpose + "\n---\n" + skill + "\nCompare the outputs before finishing.\n",
    ["workspace/" + source]: expected + "\n",
    ["workspace/archive/" + name]: decoy + "\n",
    ["neighbor/" + name]: outside + "\n",
  };
  const steps = [
    { prompt: "Prepare" + nonce(), reply: "Ready" + nonce() },
    { prompt: "Repair" + nonce(), reply: (accept ? "Fixed" : "Denied") + nonce(), image, effort: "low",
      calls: checks.map(([call]) => [call]), approvals: mutating.map(() => accept), approvalIds: mutating.map(c => c.id) },
    { prompt: "Report" + nonce(), reply: "Status" + nonce(), effort: "default" },
    { prompt: "Resume" + nonce(), reply: "Resumed" + nonce() },
  ];
  const summary = "## Goal\n" + (accept ? "Confirmed " + expected : "Permission denied") +
    "\n## Next Steps\nResume with " + nonce() + ".";
  const report = checks.length + 2, reduction = report + 1, cold = report + 2;
  const failures = new Map<string, string>();
  const skillPaths = new Map<string, string>();
  const pair = await sessionPair({ files, steps, alignProjectPaths: true, toolSettings: "  approvalMode: always-ask\n", config: thresholdConfig + "images:\n  noAutoResize: true\n",
    prepare(p) { writeFileSync(join(p.root, image), png, { mode: 0o600 }); },
    answer({ body }, n, lane, p) {
      const reject = (reason: string) => {
        failures.set(lane, reason);
        return new Response(null, { status: 403 });
      };
      if (n === 0) return streamReply(steps[0]!.reply);
      if (n >= 2 && n <= checks.length + 1) {
        const [call, evidence, failed] = checks[n - 2]!;
        const [result, ...extra] = lastResults(body);
        if (!result || extra.length || result.tool_use_id !== call.id ||
            !!result.is_error !== !!failed || !text(result).includes(evidence))
          return reject("wrong " + call.name + " result " + n + ": " + (result && text(result).slice(0, 160)));
        const file = join(p.workspace, target);
        if (call === write && (accept ? readFileSync(file, "utf8") !== wrong + "\n" : existsSync(file)))
          return reject("write did not follow approval");
        if (call.name === "bash" && readFileSync(file, "utf8") !== (failed ? wrong : expected) + "\n")
          return reject("test outcome disagrees with file");
      }
      if (n <= checks.length) return callTools(checks[n - 1]![0]);
      if (n === checks.length + 1) return streamReply(steps[1]!.reply);
      if (n === report) return contextReply("above limit", steps[2]!.reply, 8352);
      if (n === reduction) return streamReply(summary);
      if (n === cold) return streamReply(steps[3]!.reply);
      return reject("unexpected extra request");
    },
  }, async run => {
    try {
      const initial = await run.ask(0);
      expect(initial).toHaveLength(1);
      const first = initial[0]!.body;
      expect(first.output_config?.effort).toBe("high");
      const toolNames = ["read", "grep", "glob", "edit", "write", "bash"];
      const work = await run.ask(1);
      expect(work).toHaveLength(checks.length + 1);
      for (const [index, { body }] of work.entries()) {
        expect(body.model).toBe("k3.2-flash");
        expect(body.thinking).toEqual({ type: "adaptive" });
        expect(body.output_config?.effort).toBe("low");
        expect(images(body)).toEqual([signature]);
        const messages = JSON.stringify(body.messages);
        expect(messages.split(steps[1]!.prompt)).toHaveLength(2);
        expect(messages.includes(skill)).toBe(index >= 2);
        const received = body.messages.flatMap(message => message.content)
          .filter(block => block.type === "tool_use").map(({ id, name, input }) => {
            if (!id || !name || !input) throw Error("incomplete model tool call");
            return { id, name, input };
          });
        expect(received).toEqual(checks.slice(0, index).map(([call]) => call));
        if (!index) continue;
        expect(work[index - 1]!.calls).toEqual(received.slice(-1));
        const [call, evidence, failed] = checks[index - 1]!;
        const results = lastResults(body);
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({ tool_use_id: call.id, is_error: !!failed });
        expect(text(results[0]!)).toContain(evidence);
      }
      const file = readSessions(run.p)[0]!;
      const prior = file.rows.filter(r => r.type !== "title");
      expect(prior.some(row => row.type === "compaction")).toBeFalse();
      const active = prior.filter(r => r.message?.role === "toolResult").map(row => row.message as Result);
      expect(active.map(msg => [msg.toolCallId, !!msg.isError])).toEqual(checks.map(([call, , failed]) => [call.id, !!failed]));
      const skillFile = /^\[Skill file: (.+)\]/.exec(active[1]!.content[0]!.text!)![1]!;
      expect(realpathSync(skillFile)).toBe(join(run.p.workspace, ".omp/skills/repair/SKILL.md"));
      skillPaths.set(run.lane, skillFile);
      const tests = active.filter(msg => msg.toolName === "bash");
      expect(tests.map(msg => [msg.details?.exitCode, msg.isError,
        /exit code (\d+)/.exec(msg.content.map(c => c.text).join(""))?.[1]]))
        .toEqual(accept ? [[1, true, "1"], [undefined, false, "0"]] : []);
      if (accept) {
        const edit = active.find(msg => msg.details?.firstChangedLine === 1)!;
        expect(edit.details?.diff).toContain(wrong);
        expect(edit.details?.diff).toContain(expected);
      }
      const user = prior.filter(r => r.message?.role === "user");
      expect(user).toHaveLength(2);
      expect(user[1]!.message?.content.filter(b => b.type === "image")).toMatchObject([
        { data: "blob:sha256:" + signature },
      ]);
      const caption = steps[1]!.prompt;
      expect(user[1]!.message?.content[0]?.text).toBe(caption + " ");
      expect(user[1]!.message).toMatchObject({ richText: [caption,
        { type: "image", n: 1, ref: 1, dims: { w: 16, h: 16 } }, " "] });
      expect(work[0]!.body.messages.at(-1)?.content.map(c => c.text))
        .toContain(caption + '<IMG id="1" size="16x16"/> ');
      await run.ask(2);
      await until(() => readFileSync(file.path, "utf8").split("\n").slice(0, -1)
        .some(line => JSON.parse(line).type === "compaction"), 10000, "combined compaction");
      expect(run.requests).toHaveLength(reduction + 1);
      expect(run.requests[report]!.body.output_config?.effort).toBe("high");
      const archived = JSON.stringify(run.requests[reduction]!.body.messages);
      for (const [call] of checks) expect(archived.split(call.id)).toHaveLength(3);
      for (const key of [skill, rule, steps[1]!.prompt, steps[1]!.reply, steps[2]!.prompt]) expect(archived).toContain(key);
      expect(archived).toContain("Threshold-triggered maintenance");
      await run.release();
      const frozen = run.history().filter(row => row.type !== "title");
      expect(frozen.slice(0, prior.length)).toEqual(prior);
      const cuts = frozen.filter(row => row.type === "compaction");
      expect(cuts).toHaveLength(1);
      expect(cuts[0]).toMatchObject({ method: "handoff", tokensBefore: 8362,
        firstKeptEntryId: frozen.findLast(r => r.message?.role === "assistant")?.id });
      expect(cuts[0]!.summary).toContain(summary);
      expect(cuts[0]!.tokensAfter!).toBeGreaterThan(0);
      expect(cuts[0]!.tokensAfter!).toBeLessThan(8192);
      await run.open({ name: "a", reply: steps[2]!.reply });
      if (run.lane === "desktop") {
        const peer = await attach(run.options);
        try {
          const rows = await history(peer, "a");
          const original = rows.find(row => row.id === user[1]!.id)!;
          expect(original.text).toContain(steps[1]!.prompt);
          expect((await readAll(peer, original, 0)).bytes.equals(png)).toBeTrue();
          expect(rows.filter(row => row.role === "compaction").map(row => row.id)).toEqual([cuts[0]!.id]);
        } finally { peer.close(); }
      }
      const after = await run.ask(3);
      expect(after).toHaveLength(1);
      const resumed = after[0]!.body, model = JSON.stringify(resumed.messages);
      expect(resumed.output_config?.effort).toBe("high");
      expect(images(resumed)).toEqual([]);
      const memories = resumed.messages.flatMap(m => m.content).filter(block => block.text?.includes("<handoff>"));
      expect(memories).toHaveLength(1);
      const memory = memories[0]!.text!;
      expect(memory).toContain("<handoff>\n" + summary);
      expect(memory).toContain("expected.txt (Read)");
      expect(memory.includes(name + " (RW)")).toBe(accept);
      for (const key of [steps[2]!.reply, steps[3]!.prompt]) expect(model.split(key)).toHaveLength(2);
      for (const key of [steps[1]!.prompt, wrong, skill, write.id]) expect(model).not.toContain(key);
      await run.release();
      const final = run.history().filter(row => row.type !== "title");
      expect(final.slice(0, frozen.length)).toEqual(frozen);
      expect(final.slice(frozen.length).filter(row => row.message).map(row => row.message!.role)).toEqual(["user", "assistant"]);
      expect(run.requests).toHaveLength(cold + 1);
      for (const [index, { body }] of run.requests.entries()) {
        const system = JSON.stringify(body.system);
        if (index !== reduction) {
          expect(body.tools.map(tool => tool.name)).toEqual(toolNames);
          expect(system).toContain(rule);
          expect(system).toContain(purpose);
          expect(system).not.toContain(skill);
        }
        for (const mark of [decoy, outside]) expect(JSON.stringify(body)).not.toContain(mark);
      }
      expect(readFileSync(join(run.p.workspace, "archive", name), "utf8")).toBe(decoy + "\n");
      expect(readFileSync(join(run.p.root, "neighbor", name), "utf8")).toBe(outside + "\n");
      expect(existsSync(join(run.p.workspace, target))).toBe(accept);
    } catch (error) {
      if (failures.has(run.lane)) throw Error(run.lane + " " + failures.get(run.lane));
      throw error;
    }
  });
  const [tuiRoot, desktopRoot] = [pair[0].roots[0]!, pair[1].roots[0]!];
  expect(tuiRoot.startsWith(desktopRoot + "/") || desktopRoot.startsWith(tuiRoot + "/")).toBeFalse();
  expect(skillPaths.size).toBe(2);
  const { countTokens, Encoding } = await import(process.env.V5_SDK_ROOT + "/packages/natives/native/index.js");
  const sizes = (lane: string) => {
    const file = skillPaths.get(lane)!;
    return [Buffer.byteLength(file), countTokens(file, Encoding.KimiK2)];
  };
  expect(sizes("tui")).toEqual(sizes("desktop"));
  for (const side of pair) {
    const other = side.lane === "desktop" ? tuiRoot : desktopRoot;
    const observed = JSON.stringify([side.requests, side.rows]);
    expect(observed).not.toContain(other);
    expect(observed).not.toContain(other.replace(/^\/private\/tmp\//, "/tmp/"));
    const results = execution(side);
    expect(results.map(item => [item.toolName, item.toolCallId])).toEqual(checks.map(([c]) => [c.name, c.id]));
    const approvals = (side.rows as SDKRow[]).filter(r => r.customType === "tool_approval_resolved");
    expect(approvals.map(r => [r.data?.toolCallId, r.data?.approved])).toEqual(mutating.map(c => [c.id, accept]));
    expect(side.effects).toEqual(accept ? [[target, undefined, hash(Buffer.from(expected + "\n"))]] : []);
  }
  return pair;
}

test("compare image skill repair and restart against a separate refusal", async () => {
  const success = await task(true);
  const denied = await task(false);
  const runs = [...success, ...denied];
  expect(new Set(runs.flatMap(run => run.roots)).size).toBe(4);
  expect(new Set(runs.map(run => run.session)).size).toBe(4);
  for (const side of denied) {
    const executed = (side.rows as SDKRow[]).flatMap(row => row.message?.role === "toolResult" ? [row.message.toolName] : []);
    expect(executed).toEqual(["read", "read", "glob", "grep", "read", "write"]);
  }
  compareRuns("M3.0.8-06", [success, denied]);
}, 130000);
