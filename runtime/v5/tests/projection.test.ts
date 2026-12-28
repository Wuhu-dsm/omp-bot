import { Pages, project } from "@omp-bot/omp-adapter/history";
import { expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transcripts } from "@omp-bot/omp-adapter/transcript";
import type { Page } from "./transcript.ts";

const header = { type: "session", version: 3, id: "s" };
const source = { conversation: "c", sdk: header.id, file: "s.jsonl" };
const answer = (id: string, parentId: string | null, text = id) => ({
  id,
  parentId,
  type: "message",
  message: { role: "assistant", content: text, stopReason: "stop" },
});
const marker = (id: string, parentId: string) => ({ type: "custom", id, parentId, customType: "metadata" });

async function trial(fn: (t: Transcripts, write: (rows: object[]) => void, dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "v5-projection-"));
  try {
    await fn(
      new Transcripts(dir, dir),
      (rows) => {
        const body = [header, ...rows].map((r) => JSON.stringify(r)).join("\n");
        writeFileSync(join(dir, source.file), body + "\n");
      },
      dir,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("collapse metadata tips and invalidate cursors after same length rewrites", () =>
  trial(async (t, write) => {
    const graph = (text: string) => [
      answer("root", null),
      answer("A", "root"),
      marker("A-receipt", "A"),
      marker("fork", "root"),
      answer("B", "fork"),
      marker("B-receipt", "B"),
      marker("return", "A"),
      answer("A2", "return", text),
      marker("A2-receipt", "A2"),
    ];
    write(graph("Newest"));
    const tips = (await t.list(() => [source], "branches", {})) as Page;
    expect(tips.items.map((i) => i.id).sort()).toEqual(["A2", "B"]);
    expect(tips.items.filter((i) => i.active).map((i) => i.id)).toEqual(["A2"]);
    const first = (await t.list(() => [source], "history", { limit: 1 })) as Page;
    expect(first.items[0]!.text).toBe("Newest");
    expect(first.next).toBeTruthy();
    write(graph("Change"));
    await expect(t.list(() => [source], "history", { cursor: first.next! })).rejects.toThrow(
      "stale_cursor",
    );
    expect((await t.list(() => [source], "search", { query: "Newest" })).items).toHaveLength(0);
    expect((await t.list(() => [source], "search", { query: "Change" })).items).toHaveLength(1);
  }));

test("page by byte budget and reject malformed content without leaking internals", () =>
  trial(async (t, write) => {
    const rows: object[] = Array.from({ length: 70 }, (_, i) =>
      answer("id" + i, i ? "id" + (i - 1) : null, "Match" + "汉".repeat(4096)),
    );
    rows.push({
      type: "message",
      parentId: "id69",
      id: "last",
      message: {
        role: "user",
        content: [
          { type: "thinking", thinking: "PRIVATE" },
          { type: "image", data: "blob:sha256:../unauthorized", mimeType: "image/png" },
          { type: "unknown", data: "PRIVATE" },
        ],
      },
    });
    write(rows);
    let cursor: string | undefined,
      count = 0;
    const ids = [];
    do {
      const p = (await t.list(() => [source], "search", { cursor, query: "match", limit: 100 })) as Page;
      expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThan(256 * 1024);
      expect(p.items.length).toBeGreaterThan(0);
      ids.push(...p.items.map((i) => i.id));
      cursor = p.next ?? undefined;
      if (++count > 70) throw Error("stalled");
    } while (cursor);
    expect(count).toBeGreaterThan(1);
    expect(ids).toEqual(Array.from({ length: 70 }, (_, i) => "id" + (69 - i)));
    const page = await t.list(() => [source], "history", { limit: 1 });
    expect(JSON.stringify(page)).not.toMatch(/PRIVATE|unauthorized/);
    const q = { id: "last", version: page.version };
    await expect(t.part(source, { ...q, index: 0 })).rejects.toThrow("attachment_unavailable");
    await expect(t.part(source, { ...q, offset: -1 })).rejects.toThrow("bad_offset");
    await expect(t.part(source, { ...q, leaf: "missing" })).rejects.toThrow("invalid_branch");
  }));

test("match preview and search boundaries for split text and unicode", () =>
  trial(async (t, write, dir) => {
    const content = (text: string) => ({ type: "text", text });
    const long = "字".repeat(16383) + "🌿suffix";
    write([
      { ...marker("padding", "root"), parentId: null, data: "x".repeat(1024 * 1024) },
      {
        type: "message",
        id: "one",
        parentId: "padding",
        message: { role: "user", content: [content("part1"), content("part2")] },
      },
      answer("two", "one", long),
    ]);
    const full = (await t.list(() => [source], "history", {})) as Page;
    const { project, indexed } = await import("@omp-bot/omp-adapter/history");
    const preview = await project(dir, source);
    expect(full.items[0]!.text).toBe("part1\npart2");
    expect(preview.items[0]!.text).toBe(full.items[0]!.text);
    expect((await indexed(dir, source, preview.hint!)).items).toEqual(preview.items);
    expect((await t.list(() => [source], "search", { query: "part1part2" })).items).toHaveLength(0);
    expect((await t.list(() => [source], "search", { query: "part1\npart2" })).items).toHaveLength(1);
    expect(preview.items[1]!.text).toBe("字".repeat(16383));
    expect(preview.items[1]!.truncated).toBe(true);
    expect((await t.list(() => [source], "search", { query: "🌿suffix" })).items).toHaveLength(1);
  }));

test("share only concurrent scans of the same journal version", () =>
  trial(async (_t, write, dir) => {
    const { scan } = await import("../../omp-adapter/src/journal.ts");
    write([answer("first", null)]);
    const [left, right] = await Promise.all([scan(dir, source), scan(dir, source)]);
    expect(left.graph === right.graph).toBe(true);
    expect(left.bytes === right.bytes).toBe(true);
    const next = await scan(dir, source);
    expect(next.bytes === left.bytes).toBe(false);
    const other = { ...source, file: "copy.jsonl" };
    writeFileSync(join(dir, other.file), left.bytes);
    const [ok, copy, bad] = await Promise.allSettled([
      scan(dir, source),
      scan(dir, other),
      scan(dir, { ...source, sdk: "unrelated" }),
    ]);
    expect(ok.status).toBe("fulfilled");
    expect(copy.status).toBe("fulfilled");
    if (ok.status === "fulfilled" && copy.status === "fulfilled")
      expect(ok.value.graph === copy.value.graph).toBe(false);
    expect(bad.status).toBe("rejected");
    const stale = scan(dir, source).catch(() => null);
    write([answer("revision", null)]);
    const live = await scan(dir, source);
    const previous = await stale;
    expect(previous === null || previous.version !== live.version).toBe(true);
    expect(live.leaf).toBe("revision");
    writeFileSync(join(dir, source.file), "{");
    const rejected = await Promise.allSettled([scan(dir, source), scan(dir, source)]);
    expect(rejected.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    write([answer("recovered", null)]);
    expect((await scan(dir, source)).leaf).toBe("recovered");
  }));

test("preserve unicode paths and reject malformed bytes across parser batches", () =>
  trial(async (t, write, dir) => {
    const { project } = await import("@omp-bot/omp-adapter/history");
    const { readFileSync } = await import("node:fs");
    const text = '路径🌿 e\u0301 " line\n\\第二行';
    const entries = [answer("原点🌿", null), answer("叶A", "原点🌿", text)];
    let parent = "叶A";
    const chain = Array.from({ length: 1600 }, (_, i) => {
      const next = answer("节点" + i, parent, "中文🌿".repeat(40) + i);
      parent = next.id;
      return next;
    });
    write([...entries, ...chain, { ...answer("叶B", "原点🌿", "旁支"), activeLeafId: parent }]);
    const active = await project(dir, source);
    expect(active.items.at(-1)?.id).toBe(parent);
    const found = (await t.list(() => [source], "search", { query: 'É "' })) as Page;
    expect(found.items.map((i) => [i.id, i.text])).toEqual([["叶A", text]]);
    const tips = (await t.list(() => [source], "branches", {})) as Page;
    expect(tips.items.map((i) => [i.id, i.active])).toEqual([
      [parent, true],
      ["叶B", false],
    ]);
    const path = join(dir, source.file);
    const raw = readFileSync(path);
    expect(raw.byteLength).toBeGreaterThan(512 * 1024);
    raw[raw.lastIndexOf("旁支")] = 0xff;
    writeFileSync(path, raw);
    await expect(project(dir, source)).rejects.toThrow();
    for (const invalid of [
      [...entries, answer("原点🌿", "叶A")],
      [answer("自指", "自指")],
      [answer("叶", "根"), answer("根", null)],
    ]) {
      write(invalid);
      await expect(project(dir, source)).rejects.toThrow("broken_graph");
    }
    write(entries);
    writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from("\n")]));
    await expect(t.list(() => [source], "history", {})).rejects.toThrow("history_unavailable");
  }));

test("classify eight public blocks and expose only marked summaries", () =>
  trial(async (t, write, dir) => {
    const rows = [answer("a", null, "正文")];
    const summary = { ...answer("b", "a"), message: { role: "assistant", content: [
      { type: "thinking", summary: true, thinking: "公开摘要", thinkingSignature: "PRIVATE_SIG" },
      { type: "thinking", thinking: "PRIVATE_RAW" },
      { type: "thinking", summary: false, thinking: "PRIVATE_TRACE" },
      { type: "redactedThinking", summary: true, thinking: "PRIVATE_CIPHER" },
    ] } };
    const tools = ["read", "edit", "bash", "web_search", "task", "mcp__custom", "lsp", "lsp"].map((name, i) => ({
      id: "call" + i, type: "message", parentId: i ? "call" + (i - 1) : "b",
      message: { role: "assistant", content: [{ type: "toolCall", id: "tool" + i, name,
        arguments: { action: i === 6 ? "code_action" : "references" } }] },
    }));
    write([...rows, summary, ...tools]);
    const result = await t.list(() => [source], "history", {});
    const records = result.items as { category: string; thinking?: string }[];
    expect(records.map(x => x.category)).toEqual([
      "MarkdownText", "Thinking", "FileRead", "FileEdit", "ShellExec", "WebAndSearch",
      "AgentAndPlan", "MemoryAndMeta", "FileEdit", "FileRead",
    ]);
    expect(records[1]?.thinking).toBe("公开摘要");
    expect(JSON.stringify(records)).not.toContain("PRIVATE");
    const page = await new Pages(dir).read(source);
    expect(page.items[1]).toMatchObject({ id: "b", thinking: "公开摘要" });
    expect(JSON.stringify(page.items)).not.toContain("PRIVATE");
  }));

test("refresh a snapshot crossed by a new turn without accepting damaged records", () =>
  trial(async (t, write, dir) => {
    const pages = new Pages(dir);
    const path = join(dir, source.file);
    write([answer("original", null)]);
    const old = await new Pages(dir).read(source);
    // Let an independent recovery read observe each collision before the next append.
    async function append(id: string, parent: string) {
      const proof = project(dir, source);
      appendFileSync(path, JSON.stringify(answer(id, parent)) + "\n");
      await expect(proof).rejects.toThrow("changed_or_oversized");
    }
    const pending = pages.read(source);
    await append("new", "original");
    await append("reply", "new");
    const latest = await pending;
    expect(latest.items.map(row => row.id)).toEqual(["original", "new", "reply"]);
    expect(latest.version).not.toEqual(old.version);
    await expect(t.part(source, { version: old.version, id: "original", index: 0 })).rejects.toThrow("stale_version");
    const busy = new Pages(dir).read(source);
    await append("a", "reply");
    await append("b", "a");
    appendFileSync(path, JSON.stringify(answer("c", "b")) + "\n");
    await expect(busy).rejects.toThrow("changed_or_oversized");
    const replaced = new Pages(dir).read(source);
    renameSync(path, path + ".old");
    write([answer("other", null, "x".repeat(2048))]);
    await expect(replaced).rejects.toThrow("changed_or_oversized");
    const damaged = new Pages(dir).read(source);
    appendFileSync(path, '{"incomplete"');
    await expect(damaged).rejects.toThrow("incomplete");
    write([answer("broken", "missing")]);
    await expect(pages.read(source)).rejects.toThrow("broken_graph");
  }));

test("distinguish a concurrent append from damaged history without mixing versions", () =>
  trial(async (t, write, dir) => {
    const path = join(dir, source.file);
    write([answer("first", null)]);
    const first = await new Pages(dir).read(source);
    const history = () => t.list(() => [source], "history", {});
    const pending = history();
    const detail = t.part(source, { version: first.version, id: "first" });
    appendFileSync(path, JSON.stringify(answer("next", "first")) + "\n");
    await Promise.all([
      expect(pending).rejects.toThrow("stale_version"),
      expect(detail).rejects.toThrow("stale_version"),
    ]);
    const current = await history() as Page;
    expect(current.version).not.toBe(first.version);
    expect(current.items.map(row => row.id)).toEqual(["first", "next"]);
    const replaced = history();
    renameSync(path, path + ".old");
    write([answer("other", null, "x".repeat(2048))]);
    await expect(replaced).rejects.toThrow("history_unavailable");
    const interrupted = history();
    appendFileSync(path, '{"invalid"');
    await expect(interrupted).rejects.toThrow("history_unavailable");
    await expect(history()).rejects.toThrow("history_unavailable");
  }));

test("reject a late history append before returning the first page", () =>
  trial(async (t, write, dir) => {
    const path = join(dir, source.file);
    const pages = new Pages(dir);
    const append = (id: string, parent: string) => appendFileSync(path, JSON.stringify(answer(id, parent)) + "\n");
    const late = (change: () => void, cursor?: string) => {
      let initial = true;
      return t.list(() => {
        if (!initial) change();
        initial = false;
        return [source];
      }, "history", { cursor });
    };

    write([answer("a", null), answer("b", "a")]);
    const before = await pages.read(source);
    const first = await t.list(() => [source], "history", { limit: 1 });
    expect(first.next).toBeTruthy();
    await expect(late(() => append("c", "b"))).rejects.toThrow("stale_version");
    await expect(t.list(() => [source], "history", { cursor: first.next! })).rejects.toThrow("stale_cursor");
    const after = await pages.read(source);
    const page = await t.list(() => [source], "history", {}) as Page;
    expect(after.version).not.toBe(before.version);
    expect(after.items.map(row => row.id)).toEqual(["a", "b", "c"]);
    expect(page.version).toBe(after.version);
    expect(page.items.map(row => [row.id, row.version])).toEqual(["a", "b", "c"].map(id => [id, after.version]));

    const next = await t.list(() => [source], "history", { limit: 1 });
    expect(next.next).toBeTruthy();
    await expect(late(() => append("d", "c"), next.next!)).rejects.toThrow("stale_cursor");
    let binding = source;
    await expect(t.list(() => {
      const original = binding;
      binding = { ...source, conversation: "other" };
      return [original];
    }, "history", {})).rejects.toThrow("stale_cursor");
    await expect(late(() => {
      renameSync(path, path + ".old");
      write([answer("replacement", null, "x".repeat(2048))]);
    })).rejects.toThrow("history_unavailable");
    await expect(late(() => append("bad", "missing"))).rejects.toThrow("history_unavailable");
  }));

test("mark rich tail entries for authenticated expansion", () =>
  trial(async (t, write, dir) => {
    const bytes = Buffer.from("synthetic image bytes");
    write([{
      ...answer("rich", null),
      message: { role: "assistant", stopReason: "stop", content: [
        { type: "text", text: "正文" },
        { type: "thinking", thinking: "private" },
        { type: "image", mimeType: "image/png", data: bytes.toString("base64") },
        { type: "thinking", summary: true, thinking: "摘要" },
      ] },
    }]);
    const result = await new Pages(dir).read(source);
    expect(result.items).toEqual([{ id: "rich", role: "assistant", text: "正文", thinking: "摘要", truncated: true }]);
    const part = await t.part(source, { version: result.version, id: "rich", index: 0 });
    expect(Buffer.from(part.data, "base64")).toEqual(bytes);
    expect(JSON.stringify(await t.list(() => [source], "history", {}))).not.toContain("private");
  }));
