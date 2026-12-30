import { attach } from "./host.ts";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, alive, until, type Lab } from "./fixture.ts";
import { sample } from "./loopback.ts";
import { seed } from "./archive.ts";
import { collect, corpus, history, search, readAll, type Page, type Item } from "./transcript.ts";

const hash = (s: Buffer | string) => createHash("sha256").update(s).digest("hex");
const original = (lab: Lab, file: string) => readFileSync(join(lab.p.sessions, file));
const identity = (item: Item) => item.conversation + "/" + item.id;

test(
  "page the entire SDK archive with versioned cursors",
  () =>
    run(async (lab) => {
      const rows = await seed(lab);
      const bytes = original(lab, rows[2]!.file);
      const truth = bytes
        .toString("utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((e) => e.type === "message")
        .map((e) => [
          e.id,
          e.message.role,
          typeof e.message.content === "string" ? e.message.content : e.message.content[0].text,
        ]);
      expect(truth).toHaveLength(10000);
      await lab.start();
      const peer = await lab.connect(),
        conversation = "archive10000",
        before = await peer.status();
      const tail = await peer.rpc<Page>("sessions.history", { conversation, limit: 37 });
      expect(tail.items).toHaveLength(37);
      expect(tail.next).toBeTruthy();
      for (const [method, params] of [
        ["sessions.history", { conversation: "archive100" }],
        ["sessions.search", { conversation, query: "中文" }],
        ["sessions.history", { conversation, leaf: tail.items[0]!.id }],
      ] as const) {
        await expect(peer.rpc(method, { ...params, cursor: tail.next })).rejects.toThrow("stale_cursor");
      }
      expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      await lab.stopServer();
      await lab.start();
      const other = await lab.connect(),
        st = await other.status();
      let cursor = tail.next,
        pages = 1;
      const all = [...tail.items];
      while (cursor) {
        const reply: Page = await other.rpc<Page>("sessions.history", { conversation, cursor, limit: 73 });
        if (
          !reply.items.length ||
          reply.items.length > 73 ||
          reply.version !== tail.version ||
          reply.next === cursor ||
          pages++ > 200
        )
          throw Error("invalid cursor progress");
        all.unshift(...reply.items);
        cursor = reply.next;
      }
      expect(new Set(all.map((m) => m.id)).size).toBe(10000);
      expect(all.map((m) => [m.id, m.role, m.text])).toEqual(truth);
      expect(await other.status()).toMatchObject({ changes: st.changes, runnerPid: null });
      expect(hash(original(lab, rows[2]!.file))).toBe(hash(bytes));
      expect(lab.model.posts).toHaveLength(0);
      const small = await other.rpc<Page>("sessions.history", { conversation: "archive100", limit: 5 });
      const job = await other.submit("V5_APPENDED", "archive100");
      await other.wait(job.id);
      await expect(
        other.rpc("sessions.history", { conversation: "archive100", cursor: small.next }),
      ).rejects.toThrow("stale_cursor");
      expect(await search(other, "FINISH_V5_APPENDED", "archive100")).toHaveLength(1);
    }),
  30000,
);

test(
  "compare complete search results with SDK and visible history",
  () =>
    run(async (lab) => {
      const data = await corpus(lab);
      expect(data.sync.outcome).toBe("synced");
      expect(data.hits).toEqual(["compact/user", "compact/user", "reset/assistant"]);
      expect(data.omitted).toHaveLength(0);
      expect(data.inactive).toEqual(["rich/assistant"]);
      const stamps = () => data.rows.map((r) => hash(original(lab, r.file)));
      const before = stamps();
      await lab.start();
      const peer = await lab.connect(),
        st = await peer.status();
      const flat: Item[] = [];
      for (const r of data.rows) flat.push(...(await history(peer, r.conversation)));
      // Build the expected full text independently of previews, including the SDK spill.
      const spill = readFileSync(join(lab.p.sessions, data.spillFile), "utf8");
      const result = original(lab, data.rows[2]!.file)
        .toString()
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .find((row) => row.id === data.result);
      const fullTool = result.message.content
        .filter((p: { type: string }) => p.type === "text")
        .map((p: { text: string }) => p.text)
        .join("\n");
      const complete = (m: Item): string =>
        m.id === data.spillEntry ? m.text + "\n" + spill : m.id === data.result ? fullTool : m.text;
      const needle = await search(peer, "NeedleProbe");
      expect(needle.map((i) => i.conversation + "/" + i.role).sort()).toEqual(data.hits);
      for (const query of [
        "中文",
        "重复",
        "[a.*]",
        "CAFE\u0301",
        "repeated",
        "归档概要",
        "absent",
        "PUBLIC_CUSTOM",
        "FINAL_SPILL_CONTENT",
        "_END_4",
      ]) {
        const expected = flat
          .filter((m) =>
            complete(m).normalize("NFC").toLowerCase().includes(query.normalize("NFC").toLowerCase()),
          )
          .map(identity)
          .sort();
        if (query !== "absent") expect(expected.length).toBeGreaterThan(0);
        expect((await search(peer, query)).map(identity).sort()).toEqual(expected);
      }
      expect(await search(peer, "SIDE_ONLY")).toEqual([]);
      expect((await search(peer, "SIDE_ONLY", "rich", data.side)).map((i) => i.id)).toEqual([data.side]);
      expect(await search(peer, "HIDDEN_NOTE")).toEqual([]);
      expect(JSON.stringify(flat)).not.toContain("HIDDEN_NOTE");
      expect((await search(peer, "ARG_MARK", "rich")).map((i) => i.id)).toEqual([data.call]);
      await expect(search(peer, "   ")).rejects.toThrow("invalid_query");
      const page = await peer.rpc<Page>("sessions.search", { query: "中文", limit: 1 });
      await expect(
        peer.rpc("sessions.search", { query: "needleprobe", cursor: page.next }),
      ).rejects.toThrow("stale_cursor");
      expect(await peer.status()).toMatchObject({ changes: st.changes, runnerPid: null });
      await lab.stopServer();
      unlinkSync(join(lab.p.agent, data.indexFile));
      await lab.start();
      const again = await lab.connect(),
        status = await again.status();
      expect(await search(again, "needleprobe")).toEqual(needle);
      expect(await again.status()).toMatchObject({ changes: status.changes, runnerPid: null });
      expect(stamps()).toEqual(before);
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);

test(
  "keep the full archive separate from compacted and reset model context",
  () =>
    run(async (lab) => {
      const d = await corpus(lab);
      expect(d.transcript).toContain("BEFORE_ARCHIVE");
      expect(d.context).not.toContain("BEFORE_ARCHIVE");
      expect(d.context).toContain("SUMMARY_MARK");
      expect(d.resetContext).not.toContain("EARLY_MARK");
      await lab.start();
      const peer = await lab.connect();
      const items = await history(peer, "compact");
      expect(items.map((i) => i.id)).toEqual(d.rows[0]!.ids);
      expect(items.find((i) => i.role === "compaction")).toMatchObject({
        firstKeptEntryId: d.kept,
        text: "SUMMARY_MARK 归档概要",
      });
      expect((await history(peer, "reset")).map((i) => i.role)).toEqual([
        "user",
        "assistant",
        "reset",
        "user",
        "assistant",
      ]);
      expect((await peer.page("reset")).items.map((i) => i.text)).toEqual(["RESET_KEPT", "RESET_NEW"]);
      for (const [conversation, old, keep] of [
        ["compact", "BEFORE_ARCHIVE", ["SUMMARY_MARK", "KEPT_USER", "KEPT_REPLY", "AFTER_REPLY"]],
        ["reset", "EARLY_MARK", ["RESET_KEPT", "RESET_NEW"]],
      ] as const) {
        const task = await peer.submit("V5_CONTEXT", conversation, "ask-" + conversation);
        await peer.wait(task.id);
        const sent = JSON.stringify(lab.model.posts.at(-1)!.messages);
        expect(sent).not.toContain(old);
        for (const tag of keep) expect(sent).toContain(tag);
        expect(await search(peer, old, conversation)).toHaveLength(1);
        expect((await history(peer, conversation)).at(-1)!.text).toContain("FINISH_V5_CONTEXT");
      }
      expect(lab.model.posts).toHaveLength(2);
    }),
  30000,
);

test(
  "round trip tool output and inline and external SDK attachments",
  () =>
    run(async (lab) => {
      const data = await corpus(lab);
      const disk = original(lab, data.rows[2]!.file).toString();
      expect(disk).toContain("blob:sha256:" + data.blobs[1]!.hash);
      expect(disk).toContain("blob:sha256:" + data.blobs[2]!.hash);
      expect(disk).not.toContain("blob:sha256:" + data.blobs[0]!.hash);
      await lab.start();
      const peer = await lab.connect(),
        before = await peer.status();
      const items = await history(peer, "rich");
      const result = items.find((i) => i.id === data.result)!;
      const ref = items.find((i) => i.id === data.media)!;
      expect(result.truncated).toBe(true);
      expect(items.find((i) => i.id === data.call)?.parts).toEqual([
        { type: "toolCall", id: "call_fixture", name: "read", arguments: { path: "ARG_MARK" } },
      ]);
      const detail = await readAll(peer, result);
      expect(detail.parts).toBeGreaterThan(4);
      expect(detail.sha256).toBe(result.sha256!);
      const record = JSON.parse(detail.bytes.toString());
      expect(record.tool).toEqual({ call: "call_fixture", name: "read", isError: false });
      expect(hash(record.text)).toBe(data.textHash);
      expect((await search(peer, "_END_4", "rich")).map((i) => i.id)).toEqual([data.result]);
      for (const [index, expected] of data.blobs.entries()) {
        const file = await readAll(peer, ref, index);
        expect(file.sha256).toBe(expected.hash);
        expect(file.bytes.length).toBe(expected.size);
        expect(file.mime).toBe(index === 2 ? "audio/pcm" : "image/png");
      }
      expect((await readAll(peer, result, 0)).sha256).toBe(data.blobs[1]!.hash);
      expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      await lab.stopServer();
      unlinkSync(join(lab.p.agent, data.indexFile));
      await lab.start();
      const again = await lab.connect();
      expect((await readAll(again, ref, 1)).sha256).toBe(data.blobs[1]!.hash);
      expect((await readAll(again, result)).sha256).toBe(detail.sha256);
      for (const table of ["conversations", "display_offsets", "runs", "decisions"]) {
        const rows = JSON.stringify(lab.sql("SELECT * FROM " + table));
        expect(rows).not.toMatch(/ATTACHED_MARK|ARG_MARK|_END_4|blob:sha256|HIDDEN_NOTE/);
        expect(rows).not.toContain(data.blobs[1]!.hash);
      }
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);

test(
  "fail closed on invalid attachment references and corrupted bytes",
  () =>
    run(async (lab) => {
      const d = await corpus(lab);
      await lab.start();
      const peer = await lab.connect(),
        before = await peer.status();
      const ref = (await history(peer, "rich")).find((i) => i.id === d.media)!;
      const part = (args: object = {}) =>
        peer.rpc("attachments.read", {
          conversation: "rich",
          id: ref.id,
          version: ref.version,
          index: 1,
          ...args,
        });
      await expect(part({ version: "old" })).rejects.toThrow("stale_version");
      await expect(part({ conversation: "reset" })).rejects.toThrow("stale_version");
      await expect(part({ leaf: d.side })).rejects.toThrow("not_found");
      await expect(part({ index: 5 })).rejects.toThrow("not_found");
      await expect(part({ offset: d.blobs[1]!.size })).rejects.toThrow("bad_offset");
      const invalid = await lab.connect();
      await expect(
        invalid.rpc("attachments.read", {
          conversation: "rich",
          id: ref.id,
          version: ref.version,
          index: 0,
          path: "../other",
        }),
      ).rejects.toThrow("disconnected");
      const file = join(lab.p.agent, "blobs", d.blobs[1]!.hash);
      renameSync(file, file + ".original");
      await expect(part()).rejects.toThrow("attachment_unavailable");
      if (process.platform !== "win32") {
        symlinkSync(file + ".original", file);
        await expect(part()).rejects.toThrow("attachment_unavailable");
        unlinkSync(file);
      }
      writeFileSync(file, Buffer.alloc(d.blobs[1]!.size));
      await expect(part()).rejects.toThrow("attachment_unavailable");
      unlinkSync(file);
      renameSync(file + ".original", file);
      expect((await readAll(peer, ref, 1)).sha256).toBe(d.blobs[1]!.hash);
      expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
    }),
  30000,
);

test(
  "match approved tool results after cold reopen",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      for (const [i, decision] of (["once", "deny"] as const).entries()) {
        const task = await peer.submit("V5_READ" + i, "read" + i);
        const req = await peer.event("approval.request", (f) => f.params?.id === task.id);
        await Bun.sleep(520);
        peer.answer(req.id, decision);
        await peer.wait(task.id);
        expect(
          JSON.stringify(lab.model.posts.at(-1)!.messages.filter((m) => m.role === "tool")).includes(
            sample,
          ),
        ).toBe(i === 0);
      }
      const runner = await lab.runnerPid(peer);
      await peer.rpc("runner.release");
      await until(() => !alive(runner));
      await lab.stopServer();
      await lab.start();
      const cold = await lab.connect(),
        st = await cold.status();
      const items = await history(cold, "read0");
      const call = items.flatMap((i) => i.parts ?? []).find((p) => p.type === "toolCall")!;
      const result = items.find((i) => i.role === "toolResult")!;
      expect(result.tool).toMatchObject({ call: call.id, name: "read", isError: false });
      expect(result.text).toContain(sample);
      expect((await search(cold, sample)).map(identity)).toEqual([identity(result)]);
      expect(await search(cold, sample, "read1")).toHaveLength(0);
      expect(
        (await collect(cold, "sessions.history", { conversation: "read1" })).some(
          (i) => i.role === "toolResult",
        ),
      ).toBe(true);
      expect(await cold.status()).toMatchObject({ changes: st.changes, runnerPid: null });
    }),
  30000,
);

test(
  "run SDK soft compaction before a cold follow up",
  () =>
    run(async (lab) => {
      const fixture = await corpus(lab, "soft");
      const ids = fixture.rows[0]!.ids,
        at = ids.indexOf(fixture.kept);
      expect(at).toBeGreaterThan(0);
      expect(lab.model.posts.length).toBeGreaterThan(0);
      const calls = lab.model.posts.length;
      expect(fixture.summary).toContain("FINISH_");
      await lab.start();
      const peer = await lab.connect();
      const rows = await collect(peer, "sessions.history", { conversation: "soft", limit: 23 });
      expect(rows.filter((r) => r.role === "user" || r.role === "assistant").map((r) => r.id)).toEqual(ids);
      expect(rows.find((r) => r.role === "compaction")).toMatchObject({
        text: fixture.summary,
        firstKeptEntryId: fixture.kept,
      });
      expect((await search(peer, "PROMPT_0_START", "soft")).map((r) => r.id)).toEqual([ids[0]!]);
      expect((await peer.status()).runnerPid).toBeNull();
      await peer.wait((await peer.submit("V5_SOFTFOLLOW", "soft")).id);
      expect(lab.model.posts).toHaveLength(calls + 1);
      const sent = JSON.stringify(lab.model.posts.at(-1)!.messages);
      expect(sent).toContain("FINISH_");
      expect(sent).not.toContain("PROMPT_0_START");
      expect(sent).toContain("RESPONSE_47_STOP");
      expect(sent).toContain("V5_SOFTFOLLOW");
    }),
  30000,
);

test(
  "recover SDK spills and recorded media without reopening source paths",
  () =>
    run(async (lab) => {
      const fixture = await corpus(lab);
      await lab.start();
      const peer = await lab.connect(),
        st = await peer.status();
      const rows = await history(peer, "artifact");
      const result = rows.find((r) => r.id === fixture.spillEntry)!;
      expect(result.text).toBe("Short output");
      expect(JSON.stringify(rows)).not.toMatch(/NOT_A_REAL_SOURCE|HIDDEN_NOTE/);
      const full = await readAll(peer, result, 0);
      expect(full.parts).toBeGreaterThan(1);
      expect(full.sha256).toBe(fixture.spillHash);
      expect((await search(peer, "FINAL_SPILL_CONTENT")).map(identity)).toEqual([identity(result)]);
      const mention = rows.find((r) => r.role === "fileMention")!;
      expect(mention.text).toContain("MENTION_BODY");
      expect(mention.text).toContain("document.txt");
      expect(mention.parts).toContainEqual({ type: "video", hasPreview: true, originalStored: false });
      for (const index of [0, 1])
        expect((await readAll(peer, mention, index)).sha256).toBe(fixture.blobs[0]!.hash);
      const shell = rows.find((r) => r.role === "bashExecution")!;
      expect((await readAll(peer, shell, 0)).sha256).toBe(fixture.blobs[1]!.hash);
      expect(rows.find((r) => r.role === "pythonExecution")).toMatchObject({
        execution: { exitCode: 1, cancelled: false, truncated: true },
      });
      for (const text of ["MENTION_BODY", "COMMAND_CAPTURE", "PY_CAPTURE", "PUBLIC_LEGACY"]) {
        expect(await search(peer, text, "artifact")).toHaveLength(1);
      }
      unlinkSync(join(lab.p.sessions, fixture.spillFile));
      await expect(readAll(peer, result, 0)).rejects.toThrow("attachment_unavailable");
      await expect(search(peer, "FINAL_SPILL_CONTENT", "artifact")).rejects.toThrow(
        "attachment_unavailable",
      );
      expect(await peer.status()).toMatchObject({ changes: st.changes, runnerPid: null });
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);

test(
  "keep successful transcript and search terms out of product rows",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      const submitted = await peer.submit("V5_ARCHIVE81 正文示例873 🔵", "product", "independent-intent");
      await peer.wait(submitted.id);
      const runner = await lab.runnerPid(peer);
      await peer.rpc("runner.release");
      await until(() => !alive(runner));
      const before = await peer.status();
      expect((await history(peer, "product")).map((m) => m.text)).toEqual([
        "V5_ARCHIVE81 正文示例873 🔵",
        "REPLY_V5_ARCHIVE81 FINISH_V5_ARCHIVE81",
      ]);
      expect(await search(peer, "正文示例873")).toHaveLength(1);
      expect(await search(peer, "FINISH_V5_ARCHIVE81")).toHaveLength(1);
      expect(await search(peer, "PRIVATE_QUERY_098")).toHaveLength(0);
      const tables = lab
        .sql<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' " +
            "AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .map((t) => t.name);
      expect(tables).toEqual([
        "allowance_usage",
        "aside_topics",
        "controller",
        "conversations",
        "decisions",
        "display_offsets",
        "model_choices",
        "resolutions",
        "runs",
      ]);
      for (const table of tables) {
        expect(JSON.stringify(lab.sql("SELECT * FROM " + table))).not.toMatch(
          /正文示例873|V5_ARCHIVE81|PRIVATE_QUERY_098|FINISH_|REPLY_/,
        );
      }
      expect(lab.sql("SELECT * FROM aside_topics")).toEqual([]);
      expect(lab.sql("SELECT * FROM model_choices")).toEqual([]);
      expect(lab.sql("SELECT request,state,input,checkpoint FROM runs")).toEqual([
        { request: "independent-intent", state: "completed", input: null, checkpoint: null },
      ]);
      expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      const editor = await attach(lab.options, "product");
      const topic = { conversation: "product", id: "side-" + crypto.randomUUID(), title: "本地便笺", note: crypto.randomUUID(), branch: false };
      try {
        await expect(peer.rpc("asides.save", topic)).rejects.toThrow("capability_required");
        expect(await editor.rpc("asides.save", topic)).toEqual({ saved: true });
        const saved = await peer.status();
        expect(await editor.rpc("asides.list")).toMatchObject({ items: [topic] });
        expect(lab.sql("SELECT * FROM aside_topics")).toEqual([{ ...topic, branch: 0 }]);
        for (const table of tables.filter(name => name !== "aside_topics"))
          expect(JSON.stringify(lab.sql("SELECT * FROM " + table))).not.toContain(topic.note);
        expect(await search(peer, topic.note)).toHaveLength(0);
        expect(JSON.stringify(await history(peer, "product"))).not.toContain(topic.note);
        expect(await peer.status()).toMatchObject({ changes: saved.changes, runnerPid: null });
      } finally { editor.close() }
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "bind search cursors to the SDK spill versions",
  () =>
    run(async (lab) => {
      const data = await corpus(lab);
      const spill = join(lab.p.sessions, data.spillFile);
      const before = readFileSync(spill, "utf8");
      const updated = before.replace("FINAL_SPILL_CONTENT", "FINAL_OTHER_CONTENT");
      expect(updated.length).toBe(before.length);
      expect(updated).not.toContain("SPILL");
      const conversation = "artifact";
      const q = { conversation, query: "spill", limit: 1 };
      await lab.start();
      const peer = await lab.connect();
      const page = await peer.rpc<Page>("sessions.search", q);
      expect(page.items[0]?.text).toBe("SPILL_DONE");
      expect(page.next).toBeTruthy();
      const global = await peer.rpc<Page>("sessions.search", { query: q.query, limit: 1 });
      expect(global.next).toBeTruthy();
      const original = await peer.rpc<Page>("sessions.history", { conversation, limit: 1 });
      await lab.stopServer();
      await lab.start();
      const fresh = await lab.connect();
      const resume = { ...q, cursor: page.next };
      const second = await fresh.rpc<Page>("sessions.search", resume);
      expect(second.items.map((i) => i.id)).toEqual([data.spillEntry]);
      const idle = await fresh.status();
      writeFileSync(spill, updated);
      await expect(fresh.rpc("sessions.search", resume)).rejects.toThrow("stale_cursor");
      await expect(
        fresh.rpc("sessions.search", { query: q.query, limit: 1, cursor: global.next }),
      ).rejects.toThrow("stale_cursor");
      expect((await search(fresh, "FINAL_OTHER_CONTENT", conversation)).map((i) => i.id)).toEqual([
        data.spillEntry,
      ]);
      expect((await search(fresh, "SPILL", conversation)).map((i) => i.id)).toEqual([page.items[0]!.id]);
      const continued = await fresh.rpc<Page>("sessions.history", { conversation, cursor: original.next });
      expect(continued.version).toBe(original.version);
      expect(continued.items.length).toBeGreaterThan(0);
      expect((await fresh.status()).changes).toBe(idle.changes);
      expect((await fresh.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);

test("retain measured usage and streamed text across cold reads", () =>
  run(async (lab) => {
    await lab.start();
    const client = await lab.connect();
    const conversation = "report";
    // Let both messages carry a measurable share after the SDK apportions the 35-token context.
    const prompt = "V5_METER" + "C123".repeat(40);
    const run = await client.submit(prompt, conversation);
    await client.wait(run.id);
    const deltas = client.frames.filter(f => f.method === "message.delta" && f.params?.id === run.id);
    expect(deltas.map(f => f.params?.text).join("")).toBe("REPLY_" + prompt + " FINISH_" + prompt);
    const runner = await lab.runnerPid(client);
    await client.rpc("runner.release");
    await until(() => !alive(runner));
    await lab.stopServer();
    await lab.start();
    const cold = await lab.connect();
    const before = await cold.status();
    const page = await cold.rpc<{
      items: { text: string }[];
      usage?: {
        threshold?: number; categories: number[]; used: number; capacity: number;
        context?: { tokens: number[]; free: number; reserve: number };
      };
    }>("sessions.snapshot", { conversation });
    expect(page.items.at(-1)?.text).toBe(deltas.map(f => f.params?.text).join(""));
    expect(page.usage).toMatchObject({ model: "loopback", input: 35, output: 10, total: 45, capacity: 128000 });
    expect(page.usage!.threshold).toBeGreaterThan(0);
    expect(page.usage!.threshold).toBeLessThan(128000);
    expect(page.usage!.categories).toHaveLength(6);
    expect(page.usage!.categories.some(n => n > 0)).toBe(true);
    const { context, used, capacity } = page.usage!;
    expect(context?.tokens).toHaveLength(10);
    expect(context!.tokens.every(n => Number.isSafeInteger(n) && n >= 0)).toBe(true);
    expect(context!.tokens.reduce((n, count) => n + count, 0)).toBe(used);
    expect(context!.tokens[5]).toBeGreaterThan(0);
    expect(context!.tokens[6]).toBeGreaterThan(0);
    expect(context!.tokens[8]).toBe(0);
    expect(context!.tokens[9]).toBe(0);
    expect(context!.free + context!.reserve + used).toBe(capacity);
    expect(Object.keys(context!).sort()).toEqual(["free", "reserve", "tokens"]);
    expect(await cold.rpc("sessions.snapshot", { conversation: "other" })).not.toHaveProperty("usage");
    expect(await cold.status()).toMatchObject({ changes: before.changes, runnerPid: null });
    expect(lab.model.posts).toHaveLength(1);
  }), 40000);


test("aggregate bound activity across cold sessions without starting a turn", () =>
  run(async lab => {
    const rows = await seed(lab, "dashboard");
    const hashes = rows.map(row => hash(original(lab, row.file)));
    await lab.start();
    const control = await lab.connect();
    const before = await control.status();
    const reader = await attach(lab.options, undefined, ["desktop", "usageDashboard"]);
    try {
      type View = { days: { day: string; level: number; requests: number; cost: number }[]; models: unknown[] };
      const view = await reader.rpc<View>("usage.dashboard", { refresh: false });
      expect(view).toMatchObject({
        quotaStatus: "unsupported", providers: [], totalRequests: 5, totalCost: 1.25, monthRequests: 4,
        monthCost: 1, activeDays: 4, longestStreak: 3, priced: true, partial: false,
      });
      expect(view.days.length).toBeGreaterThanOrEqual(365);
      expect(view.days.length).toBeLessThanOrEqual(371);
      expect(view.days.at(-2)).toMatchObject({ requests: 2, level: 4, cost: 0.5 });
      expect(view.days.at(-32)?.requests).toBe(1);
      expect(view).toMatchObject({ busiest: view.days.at(-2) });
      expect(view.models).toMatchObject([
        { provider: "validation", model: "loopback", requests: 4, total: 8, cost: 1, missing: 0 },
        { provider: "validation", model: "second", requests: 1, total: 2, cost: 0.25, missing: 0 },
      ]);
      for (const word of [lab.p.root, "本机历史记录", rows[0]!.sdk]) expect(JSON.stringify(view)).not.toContain(word);
      await expect(control.rpc("usage.dashboard", { refresh: true })).rejects.toThrow("capability_required");
      expect(rows.map(row => hash(original(lab, row.file)))).toEqual(hashes);
      const file = join(lab.p.sessions, rows[1]!.file);
      renameSync(file, file + ".offline");
      expect(await reader.rpc("usage.dashboard", { refresh: true })).toMatchObject({ totalRequests: 4, partial: true });
      expect(await control.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      expect(lab.model.posts).toHaveLength(0);
    } finally { reader.close(); }
  }), 30000);
