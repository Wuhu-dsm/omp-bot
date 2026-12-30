import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until } from "./fixture.ts";
import { attach, streamReply } from "./host.ts";
import { capabilities, projectHost } from "./project-host.ts";
import { compareRuns } from "./project-pair.ts";
import { readSessions, sessionPair, thresholdConfig as limit } from "./session-pair.ts";
import { callTools, command, lastResults, nonce } from "./tool-scenario.ts";
import { contextReply, responseText } from "./project-reply.ts";
import { photo } from "./photo.ts";
import { history, readAll, search } from "./transcript.ts";
import { compileShell } from "./shell.ts";

beforeAll(compileShell, 360000);

test("resume only the requested live branch after releasing the writer", async () => {
  const steps = [
    { prompt: "A" + nonce(), reply: "A" + nonce() },
    { prompt: "B" + nonce(), reply: "B" + nonce(), conversation: "b" },
    { prompt: "C" + nonce(), reply: "C" + nonce() },
  ];
  const pair = await sessionPair({ steps }, async run => {
    await run.ask(0);
    await run.newSession();
    const other = (await run.ask(1))[0]!.body;
    expect(JSON.stringify(other.messages)).not.toContain(steps[0]!.prompt);
    await run.release();
    const original = run.history(), untouched = run.history("b");
    await run.open({ name: "a", reply: steps[0]!.reply });
    const question = (await run.ask(2))[0]!.body;
    expect(run.requests).toHaveLength(3);
    expect(JSON.parse(question.metadata.user_id).session_id).toBe(run.sessions.get("a"));
    const received = JSON.stringify(question.messages);
    for (const text of [steps[0]!.prompt, steps[0]!.reply, steps[2]!.prompt])
      expect(received.split(text).length).toBe(2);
    for (const text of [steps[1]!.prompt, steps[1]!.reply, steps[2]!.reply])
      expect(received.includes(text)).toBeFalse();
    await run.release();
    const resumed = run.history();
    const prior = original.filter(r => r.type !== "title");
    expect(resumed.filter(r => r.type !== "title").slice(0, prior.length)).toEqual(prior);
    expect(resumed.slice(original.length).filter(r => r.message).map(r => r.message!.role))
      .toEqual(["user", "assistant"]);
    expect(run.history("b")).toEqual(untouched);
  });
  compareRuns("M3.0.6-01", [pair]);
}, 100000);

test("distinguish fresh reload clear and new in actual requests", async () => {
  const key = "description" + nonce();
  const steps = Array.from({ length: 6 }, (_, i) => ({
    prompt: "Q" + nonce(), reply: "A" + nonce(),
    ...(i === 4 && { command: "/new" as const, conversation: "b" }),
  }));
  const pair = await sessionPair({ steps, grant: { limits: { "k3.2-flash": 6 } } }, async run => {
    async function send(index: number, previous: number[]) {
      const posts = await run.ask(index);
      expect(posts).toHaveLength(1);
      const { system, messages, metadata } = posts[0]!.body;
      expect(JSON.stringify(system).includes(key)).toBe(index > 0);
      const text = JSON.stringify(messages);
      for (const [j, step] of steps.entries()) {
        expect(text.split(step.prompt).length).toBe(j === index || previous.includes(j) ? 2 : 1);
        expect(text.split(step.reply).length).toBe(previous.includes(j) ? 2 : 1);
      }
      expect(text).not.toMatch(/\/(fresh|new|clear|reload)\b/);
      return JSON.parse(metadata.user_id).session_id;
    }
    const id = await send(0, []);
    const initial = run.history().filter(r => r.type !== "title");
    const folder = join(run.p.workspace, ".omp", "skills", "lifecycle");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "---\nname: lifecycle\ndescription: " + key + "\n---\nbody");
    await run.manage("/reload", "Applied the held context changes", ["context_reloaded", "context_checked"]);
    expect(await send(1, [0])).toBe(id);
    await run.manage("/fresh", "Fresh provider session started", ["connection_reset"]);
    const fresh = await send(2, [0, 1]);
    expect(fresh).not.toBe(id);
    await run.manage("/clear", "Context reset", ["context_reset"]);
    const cleared = await send(3, []);
    const created = await send(4, []);
    expect(new Set([id, fresh, cleared, created]).size).toBe(4);
    await run.release();
    const clearedRows = run.history().filter(r => r.type !== "title");
    expect(clearedRows.slice(0, initial.length)).toEqual(initial);
    expect(clearedRows.filter(r => r.type === "reset_boundary")).toHaveLength(1);
    const cut = clearedRows.findIndex(r => r.type === "reset_boundary");
    expect(clearedRows.slice(0, cut).filter(r => r.message)).toHaveLength(6);
    expect(clearedRows.slice(cut).filter(r => r.message)).toHaveLength(2);
    const separate = run.history("b");
    expect(separate.filter(r => r.message)).toHaveLength(2);
    await run.open({ name: "a", reply: steps[3]!.reply });
    expect(await send(5, [3])).toBe(id);
    await run.manage("/fresh", "Fresh provider session started", ["connection_reset"]);
    expect(run.requests).toHaveLength(6);
    if (run.lane === "desktop") {
      const client = await attach(run.options, "a");
      try { await expect(client.submit("Over" + nonce())).rejects.toThrow("quota_exceeded"); }
      finally { client.close(); }
    }
    await run.release();
    expect(run.history("b")).toEqual(separate);
    expect(run.history().filter(r => r.type !== "title").slice(0, clearedRows.length)).toEqual(clearedRows);
    expect(run.requests).toHaveLength(6);
  });
  for (const side of pair) expect(side.rows.some(row => row.type === "compaction")).toBeFalse();
  compareRuns("M3.0.6-08", [pair]);
}, 115000);

test("restore duplicate turns and summarize only the abandoned branch", async () => {
  const duplicate = "D" + nonce(), left = "left" + nonce(), right = "right" + nonce(), summary = "S" + nonce();
  const steps = [
    { prompt: duplicate, reply: left }, { prompt: duplicate, reply: right },
    { prompt: "N" + nonce(), reply: "X" + nonce() },
    { prompt: "U" + nonce(), reply: "Z" + nonce() },
  ];
  const replies = [left, right, summary, steps[2]!.reply, steps[3]!.reply];
  const pair = await sessionPair({ steps, answer: async (_, n, lane, p) => {
    if (lane === "tui" && n === 2)
      await until(() => existsSync(join(p.root, "seen-summary")), 8000, "summary progress before response");
    return streamReply(replies[n]!);
  } }, async run => {
    await run.ask(0);
    await run.ask(1);
    const current = run.history().filter(row => row.message);
    expect(current.map(row => row.message!.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(current[0]!.id).not.toEqual(current[2]!.id);
    const branch = await run.checkout(current[1]!, true);
    expect(branch!.summary).toContain(summary);
    const actual = run.requests[2]!.body, side = JSON.stringify(actual.messages);
    expect(actual.tools).toBeUndefined();
    expect(side).toContain(duplicate);
    expect(side).toContain(right);
    expect(side).not.toContain(left);
    const fork = JSON.stringify((await run.ask(2))[0]!.body.messages);
    expect(fork).toContain(left);
    expect(fork).toContain(summary);
    expect(fork).not.toContain(right);
    expect(fork.split(duplicate)).toHaveLength(2);
    await run.release();
    await run.open({ name: "a", reply: steps[2]!.reply });
    await run.checkout(current[3]!, false);
    const restored = JSON.stringify((await run.ask(3))[0]!.body.messages);
    expect(restored.split(duplicate)).toHaveLength(3);
    expect(restored).toContain(left);
    expect(restored).toContain(right);
    for (const text of [summary, steps[2]!.prompt, steps[2]!.reply]) expect(restored).not.toContain(text);
    await run.release();
    const rows = run.history(), visible = rows.filter(row => row.message);
    expect(visible).toHaveLength(8);
    const parent = (at: number) => {
      let id = visible[at]!.parentId;
      while (id) {
        const row = rows.find(entry => entry.id === id)!;
        // The tree graph selects the tip, including the summary's billing
        // record. The native picker selects the visible answer by its ID.
        if (row.type === "model_usage") {
          expect(row.purpose).toBe("branch-summary");
          expect(row.parentId).toBe(current[3]!.id);
        } else if (row.type !== "custom") return row.id;
        id = row.parentId;
      }
    };
    expect(parent(4)).toBe(branch!.id);
    expect(parent(6)).toBe(current[3]!.id);
    expect(run.requests).toHaveLength(5);
  });
  compareRuns("M3.0.6-02", [pair]);
}, 110000);


test("cross the same automatic compaction boundary and continue once", async () => {
  const mark = "read-" + nonce();
  const read = command("read", { i: "Read context", path: "context.txt" });
  const steps = [
    { prompt: "First" + nonce(), reply: "A" + nonce(), calls: [[read]] },
    { prompt: "Second" + nonce(), reply: "B" + nonce() },
    { prompt: "After" + nonce(), reply: "C" + nonce() },
  ];
  const document = "## Goal\nPreserve " + mark + "\n## Next Steps\nFinish.";
  const pair = await sessionPair({ steps, config: limit, files: { "workspace/context.txt": mark },
    answer: (_, n) => {
      if (n === 0) return callTools(read);
      if (n === 1) return streamReply(steps[0]!.reply);
      if (n === 2) return contextReply("above limit", steps[1]!.reply, 8352);
      if (n === 3) return streamReply(document);
      return streamReply(steps[2]!.reply);
    },
  }, async run => {
    const first = await run.ask(0);
    expect(first).toHaveLength(2);
    expect(lastResults(first[1]!.body)).toHaveLength(1);
    expect(lastResults(first[1]!.body)[0]).toMatchObject({ tool_use_id: read.id, is_error: false });
    expect(JSON.stringify(lastResults(first[1]!.body)[0])).toContain(mark);
    const file = readSessions(run.p)[0]!;
    expect(file.rows.some(row => row.type === "compaction")).toBeFalse();
    await run.ask(1);
    await until(() => readFileSync(file.path, "utf8").split("\n").slice(0, -1)
      .some(line => JSON.parse(line).type === "compaction"), 9000, run.lane + " automatic compaction");
    expect(run.requests).toHaveLength(4);
    for (const index of [2, 3]) {
      const content = JSON.stringify(run.requests[index]!.body.messages);
      for (const value of [mark, steps[0]!.prompt, steps[0]!.reply, steps[1]!.prompt])
        expect(content.split(value)).toHaveLength(2);
      expect(content.split(read.id)).toHaveLength(3);
      expect(content.includes("Threshold-triggered maintenance")).toBe(index === 3);
    }
    const history = run.history(), compressed = history.filter(row => row.type === "compaction");
    expect(compressed).toHaveLength(1);
    const kept = history.filter(row => row.message?.role === "assistant").at(-1)!;
    expect(compressed[0]).toMatchObject({ firstKeptEntryId: kept.id, tokensBefore: 8362, method: "handoff" });
    expect(compressed[0]!.tokensAfter!).toBeLessThan(8192);
    expect(compressed[0]!.summary).toContain(document);
    expect(compressed[0]!.details?.readFiles).toContain("context.txt");
    const after = await run.ask(2);
    expect(after).toHaveLength(1);
    const sent = JSON.stringify(after[0]!.body.messages);
    for (const text of [mark, steps[1]!.reply, steps[2]!.prompt]) expect(sent.split(text)).toHaveLength(2);
    for (const text of [read.id, steps[0]!.prompt, steps[0]!.reply, steps[1]!.prompt]) expect(sent).not.toContain(text);
    expect(sent).toContain("<handoff>");
    await run.release();
    expect(run.history().filter(row => row.type === "compaction")).toEqual(compressed);
    expect(run.history().filter(row => row.message?.role === "toolResult")).toHaveLength(1);
    expect(run.requests).toHaveLength(5);
  });
  compareRuns("M3.0.6-03", [pair]);
}, 100000);

test("keep local handoff flags off the network across whitespace", async () => {
  const document = "## Goal\nPreserve " + nonce() + "\n## Next Steps\nFinish.";
  await projectHost({ config: limit, answer: (_, i) => streamReply(i < 3 ? nonce() : document) },
    async ({ options, p, posts }) => {
      const conversation = "handoff";
      const peer = await attach(options, conversation, [...capabilities, "sessionActions"]);
      try {
        for (let i = 0; i < 3; i++) await peer.wait((await peer.submit(nonce() + " h".repeat(50), conversation)).id);
        expect(posts).toHaveLength(3);
        const { version } = await peer.rpc<{ version: string }>("sessions.snapshot", { conversation });
        const before = readSessions(p);
        const handoff = (argument: string) => peer.rpc<{ id: string }>("sessions.manage",
          { conversation, request: nonce(), operation: "handoff", version, argument });
        for (const argument of ["--local", "  --local  ", "\t--local\n"]) {
          const task = await handoff(argument);
          expect(await peer.wait(task.id, "failed")).toMatchObject({ reason: "local_command" });
          expect(posts).toHaveLength(3);
          expect(readSessions(p)).toEqual(before);
        }
        const task = await handoff("finish");
        expect(await peer.wait(task.id)).toMatchObject({ reason: "handoff_complete" });
        expect(posts).toHaveLength(4);
        const entries = readSessions(p)[0]!.rows.filter(r => r.type === "compaction");
        expect(entries).toHaveLength(1);
        expect(entries[0]!.method).toBe("handoff");
      } finally { peer.close(); }
    });
}, 40000);

test("recover an overflow and interrupt compact and handoff independently", async () => {
  const reads = ["context.txt", "later.txt"].map(path => command("read", { i: "Read context", path }));
  const text = ["first" + nonce(), "other" + nonce()];
  const files = Object.fromEntries(reads.map((read, index) => ["workspace/" + read.input.path,
    text[index] + ("\nABCDEFGHI1234567" + nonce() + nonce()).repeat(200)]));
  const steps = Array.from({ length: 6 }, (_, i) => ({
    prompt: "P" + nonce(), reply: "A" + nonce(),
    ...(i === 0 || i === 2 ? { calls: [[reads[i / 2]!]] } : {}),
    ...(i === 1 && { overflow: true }),
  }));
  const summary = "Summary" + nonce(), short = "Short" + nonce();
  const aborted = { tui: [] as number[], desktop: [] as number[] };
  const config = limit.replace("  thresholdTokens: 8192", "  thresholdTokens: 65536\n  methodOrder: [soft]");
  const pair = await sessionPair({ steps, config, files,
    async answer(request, n, lane, p, signal) {
      if (n === 0 || n === 6) {
        request.calls = [reads[n === 0 ? 0 : 1]!];
        return callTools(...request.calls);
      }
      if (n === 2) return Response.json({ type: "error", error: {
        type: "invalid_request_error", message: "prompt is too long: 1300000 tokens > 1048576 maximum",
      } }, { status: 400 });
      if (n === 3 || n === 4) return streamReply(n === 3 ? summary : short);
      if (n === 9 || n === 10 || n === 12) {
        const waiting = new Promise<void>(resolve => {
          const stop = () => { aborted[lane].push(n); resolve(); };
          if (signal.aborted) stop();
          else signal.addEventListener("abort", stop, { once: true });
        });
        if (n !== 9) writeFileSync(join(p.root, "in-progress"), "");
        await Promise.race([waiting, Bun.sleep(16000)]);
        return new Response(null, { status: 499 });
      }
      const i = [1, 5, 7, 8, 11, 13].indexOf(n);
      return i < 0 ? new Response(null, { status: 403 }) : streamReply(steps[i]!.reply);
    },
  }, async run => {
    await run.ask(0);
    await run.ask(1);
    expect(run.requests).toHaveLength(6);
    const messages = (index: number) => JSON.stringify(run.requests[index]!.body.messages);
    const retry = messages(5);
    expect(messages(2)).toContain(text[0]!);
    expect(messages(3)).toContain(text[0]!);
    expect(messages(4)).toContain(summary);
    expect(retry).toContain(summary);
    expect(retry).not.toContain(text[0]!);
    expect(retry.split(steps[1]!.prompt)).toHaveLength(2);
    const cut = run.history().filter(r => r.type === "compaction");
    expect(cut).toHaveLength(1);
    expect(cut[0]!.method).toBe("soft");
    expect(cut[0]!.summary).toContain(summary);
    await run.ask(2);
    await run.ask(3);
    expect(run.requests).toHaveLength(9);
    await run.interrupt("/compact soft look", 4);
    expect(run.requests).toHaveLength(12);
    expect([messages(9), messages(10)].some(m => m.includes(text[1]!))).toBeTrue();
    expect(messages(11).split(steps[4]!.prompt)).toHaveLength(2);
    await run.interrupt("/handoff finish");
    expect(run.requests).toHaveLength(13);
    expect(messages(12)).toContain("finish");
    await run.ask(5);
    await run.release();
    expect(aborted[run.lane].sort((a, b) => a - b)).toEqual([9, 10, 12]);
    const rows = run.history();
    expect(rows.filter(r => r.type === "compaction")).toEqual(cut);
    expect(rows.filter(r => r.type === "model_usage" && r.stopReason === "aborted").map(r => r.purpose))
      .toEqual(["compaction:soft", "compaction:soft", "compaction:handoff"]);
    expect(rows.filter(r => r.message?.role === "toolResult").map(r => r.message!.toolCallId))
      .toEqual(reads.map(r => r.id));
    for (const value of [summary, text[1]!, ...steps.slice(1).map(s => s.prompt)])
      expect(messages(13).split(value)).toHaveLength(2);
    expect(messages(13)).not.toContain(steps[0]!.prompt);
    expect(run.requests).toHaveLength(14);
  });
  compareRuns("M3.0.6-04", [pair]);
}, 110000);

test("shake heavy context without damaging the original journal", async () => {
  const image = photo(128), secret = "Private" + nonce(), signature = "Signature" + nonce();
  const read = command("read", { i: "Inspect image", path: "image.png" });
  const steps = Array.from({ length: 5 }, (_, i) => ({
    prompt: "Inspect" + nonce(), reply: "Result" + nonce(), ...(i === 0 && { calls: [[read]] }),
  }));
  const pair = await sessionPair({ steps, config: "images:\n  describeForTextModels: false\n",
    prepare(p) { writeFileSync(join(p.workspace, "image.png"), image); },
    async answer(_, n) {
      if (n > 2) return responseText(steps[n - 1]!.reply, "result_" + steps[n - 1]!.reply);
      if (n > 0) return streamReply(steps[n - 1]!.reply);
      const raw = callTools(read), chunks = (await raw.text()).split("\n\n");
      const reasoning = [
        { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: secret } },
        { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature } },
        { type: "content_block_stop", index: 0 },
      ].map(x => "event: " + x.type + "\ndata: " + JSON.stringify(x));
      return new Response([chunks[0], ...reasoning,
        ...chunks.slice(1).map(x => x.replace('"index":0', '"index":1'))].join("\n\n"), { headers: raw.headers });
    },
  }, async run => {
    const initial = await run.ask(0);
    expect(initial).toHaveLength(2);
    const [result] = lastResults(initial[1]!.body);
    expect(result).toMatchObject({ tool_use_id: read.id, is_error: false });
    const blocks = result!.content as { type: string; source?: { data: string } }[];
    const picture = blocks.find(b => b.type === "image")!.source!.data;
    expect(picture.length).toBeGreaterThan(200);
    const large = JSON.stringify((await run.ask(1))[0]!.body.messages);
    expect(large).toContain(secret);
    expect(large.includes(picture)).toBeTrue();
    await run.release();
    const originals = run.history().filter(r => r.message);
    const first = originals.find(r => r.message?.role === "assistant" && r.message.content.some(b => b.type === "thinking"))!;
    const tool = originals.find(r => r.message?.role === "toolResult")!;
    expect(JSON.stringify(first)).toContain(signature);

    const small = async (index: number) => {
      const [request] = await run.ask(index);
      expect(request!.source).toBe("https://api.openai.com/v1/responses");
      expect(request!.body.model).toBe("gpt-4");
      expect(request!.body).toHaveProperty("store", true);
      const data = request!.body.input! as { type: string; call_id?: string; output?: string }[];
      const call = data.findIndex(x => x.type === "function_call");
      expect(call).toBeGreaterThan(0);
      expect(data[call]!.call_id).toBe(read.id);
      expect(data[call + 1]).toMatchObject({ type: "function_call_output", call_id: read.id });
      expect(data[call + 1]!.output).toContain("Read image file");
      expect(data[call + 1]!.output!.includes("[image omitted: the active model does not support image input]")).toBe(index === 2);
      const received = JSON.stringify(data);
      expect(received.includes(picture)).toBeFalse();
      expect(received.includes(secret)).toBe(index === 2);
      expect(received).not.toContain(signature);
      for (const text of steps.slice(0, index).flatMap(s => [s.prompt, s.reply])) expect(received).toContain(text);
    };
    await run.open({ name: "a", reply: steps[1]!.reply }, true);
    await small(2);
    await run.manage("/shake images", "Shaken", ["context_shaken"]);
    await run.manage("/shake thinking", "Shaken", ["context_shaken"]);
    await small(3);
    await run.release();
    const frozen = run.history(), reductions = frozen.filter(r => r.customType === "shake-delta-v1");
    expect(reductions.map(r => r.data?.ops)).toEqual([
      [{ entryId: tool.id, kind: "images" }], [{ entryId: first.id, kind: "thinking" }],
    ]);
    expect(frozen.filter(r => r.message).slice(0, originals.length)).toEqual(originals);
    await run.open({ name: "a", reply: steps[3]!.reply }, true);
    if (run.lane === "desktop") {
      const client = await attach(run.options);
      try {
        const items = await history(client, "a");
        expect(items.filter(row => row.role === "contextReduction")).toHaveLength(2);
        const kept = items.find(row => row.id === tool.id)!;
        const originalPicture = await readAll(client, kept, 0);
        expect(originalPicture.bytes.equals(Buffer.from(picture, "base64"))).toBeTrue();
        const json = JSON.stringify(items) + JSON.stringify(await client.rpc("sessions.snapshot", { conversation: "a" })) +
          (await readAll(client, items.find(row => row.id === first.id)!)).bytes.toString();
        for (const hidden of [secret, signature]) {
          expect(json.includes(hidden)).toBeFalse();
          expect(await search(client, hidden, "a")).toEqual([]);
        }
      } finally { client.close(); }
    }
    await small(4);
    await run.release();
    expect(run.history().filter(r => r.message).slice(0, originals.length)).toEqual(originals);
    expect(run.requests).toHaveLength(6);
  });
  compareRuns("M3.0.6-05", [pair]);
}, 110000);
