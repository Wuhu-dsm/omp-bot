import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, appendFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pages, project, indexed, completeType } from "@omp-bot/omp-adapter/history";

test("validate graph and file identity", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-read-"));
  const b = { sdk: "sid", file: "s.jsonl" },
    file = join(root, b.file);
  const row = (id: string, parentId: string | null) => ({
    type: "message",
    id,
    parentId,
    message: { role: "assistant", content: [{ type: "text", text: "中文 " + id }], stopReason: "stop" },
  });
  const head = { type: "session", version: 3, id: b.sdk };
  const dump = (rows: unknown[]) =>
    writeFileSync(file, [head, ...rows].map((x) => JSON.stringify(x)).join("\n") + "\n");
  try {
    dump([
      row("a", null),
      row("b", "a"),
      {
        type: "custom",
        id: "r",
        parentId: "b",
        customType: completeType,
        data: { id: "run", attempt: "x", sdk: "sid", answer: "b" },
      },
      { ...row("c", "a"), activeLeafId: "r" },
    ]);
    const pages = new Pages(root);
    const before = statSync(file, { bigint: true }).mtimeNs;
    expect((await pages.read(b)).items.map((m) => m.text)).toEqual(["中文 a", "中文 b"]);
    expect((await project(root, b)).proof?.receipt).toBe("r");
    expect(statSync(file, { bigint: true }).mtimeNs).toBe(before);
    await expect(pages.read({ ...b, sdk: "other" })).rejects.toThrow("wrong_session");
    await expect(pages.read({ ...b, file: "../s.jsonl" })).rejects.toThrow("bad_session_path");
    appendFileSync(file, '{"type":');
    await expect(pages.read(b)).rejects.toThrow("incomplete");
    dump([row("n", "removed")]);
    await expect(pages.read(b)).rejects.toThrow("broken_graph");
    dump([row("new", null)]);
    expect((await pages.read(b)).items[0]?.text).toBe("中文 new");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("accept the SDK title slot before the session header", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-title-"));
  const b = { sdk: "title-slot", file: "title.jsonl" },
    file = join(root, b.file);
  const slot = (pad: string) =>
    JSON.stringify({ type: "title", v: 1, title: "会话", updatedAt: "2026-10-01", pad }) + "\n";
  const title = slot(" ".repeat(256 - Buffer.byteLength(slot(""))));
  const header = JSON.stringify({ type: "session", id: b.sdk, version: 3 }) + "\n";
  try {
    writeFileSync(file, title + header);
    expect((await project(root, b)).items).toEqual([]);
    for (const data of [
      slot("") + header,
      title,
      title + header + header,
      header + title,
      title + title + header,
    ]) {
      writeFileSync(file, data);
      await expect(project(root, b)).rejects.toThrow();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("keep offsets separate from history and recovery proof", async () => {
  const dir = mkdtempSync(join(tmpdir(), "v5-hint-"));
  const b = { sdk: "sid", file: "h.jsonl" },
    path = join(dir, b.file);
  const lines = [
    { type: "session", version: 3, id: b.sdk },
    { type: "custom", id: "fill", parentId: null, data: { sample: ".".repeat(1024 * 1024) } },
    {
      type: "message",
      id: "question",
      parentId: "fill",
      message: { role: "user", content: "PRIVATE_INPUT" },
    },
    {
      type: "message",
      id: "a",
      parentId: "question",
      message: { role: "assistant", content: "VISIBLE_ANSWER", stopReason: "stop" },
    },
    {
      type: "custom",
      id: "r",
      parentId: "a",
      customType: completeType,
      data: { id: "run", attempt: "attempt", sdk: b.sdk, answer: "a",
        usage: { model: "fixture-model", capacity: 400, used: 50, categories: [0,0,0,0,0,50],
          input: 25, output: 25, cacheRead: 0, cacheWrite: 0, total: 50, cost: 0.7, missing: 0, extra: "private" },
      },
    },
    {
      type: "message",
      id: "aside",
      parentId: "question",
      activeLeafId: "r",
      message: { role: "assistant", content: "OTHER" },
    },
  ];
  const raw = lines.map((x) => JSON.stringify(x)).join("\n") + "\n";
  try {
    writeFileSync(path, raw);
    const complete = await project(dir, b),
      hint = complete.hint!;
    expect(complete.proof?.receipt).toBe("r");
    expect(hint).not.toContain("PRIVATE_INPUT");
    expect(hint).not.toContain("VISIBLE_ANSWER");
    const fast = await indexed(dir, b, hint);
    expect(fast.items.map((i) => i.text)).toEqual(["PRIVATE_INPUT", "VISIBLE_ANSWER"]);
    expect(fast.items).toEqual(complete.items);
    expect(hint).not.toContain("fixture-model");
    expect(complete.usage?.total).toBe(50);
    expect(fast.usage).toEqual(complete.usage);
    expect(fast.usage).not.toHaveProperty("extra");
    expect(fast).not.toHaveProperty("hasEarlier");
    expect(fast.proof).toBeUndefined();
    await expect(indexed(dir, { ...b, sdk: "different" }, hint)).rejects.toThrow("stale_hint");
    const invalid = hint.slice(0, -3) + "bad";
    await expect(indexed(dir, b, invalid)).rejects.toThrow("invalid_hint");
    const slow = new Pages(dir, () => invalid);
    expect((await slow.read(b)).items).toEqual(complete.items);
    expect(slow.hits).toBe(0);
    const cache = new Pages(dir, () => hint);
    await Promise.all([cache.read(b), cache.read(b), cache.read(b)]);
    expect(cache.hits).toBe(1);
    writeFileSync(path, raw.replace("VISIBLE_ANSWER", "REVISED_ANSWER"));
    await expect(indexed(dir, b, hint)).rejects.toThrow("stale_hint");
    expect((await cache.read(b)).items.at(-1)?.text).toBe("REVISED_ANSWER");
    expect(cache.hits).toBe(1);
    const crowded = Array.from({ length: 15 }, (_, i) => ({
      type: "message",
      id: String(i),
      parentId: i === 0 ? "fill" : String(i - 1),
      message: { role: "user", content: "翻".repeat(12000) },
    }));
    writeFileSync(path, [...lines.slice(0, 2), ...crowded].map((line) => JSON.stringify(line)).join("\n") + "\n");
    const truncated = await project(dir, b);
    expect(truncated.items.length).toBeLessThan(crowded.length);
    expect(truncated).toHaveProperty("hasEarlier", true);
    expect(await new Pages(dir, () => truncated.hint).read(b)).toMatchObject({
      items: truncated.items,
      hasEarlier: true,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reject partial batch parsing and invalid bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "v5-chunk-"));
  const b = { sdk: "batch", file: "batch.jsonl" },
    path = join(dir, b.file);
  const header = JSON.stringify({ type: "session", version: 3, id: b.sdk }) + "\n";
  const large =
    JSON.stringify({ type: "custom", id: "a", parentId: null, data: "隔离".repeat(52000) }) + "\n";
  const message = JSON.stringify({
    type: "message",
    id: "b",
    parentId: "a",
    message: { role: "user", content: "中文" },
  });
  const good = header + large;
  try {
    writeFileSync(path, good + message + "\n");
    expect((await project(dir, b)).items[0]?.text).toBe("中文");
    for (const malformed of [
      "\n",
      message + "{}\n",
      message + "\n{broken}\n",
      message + "\n{\n",
      message.replace("{", "{\n") + "\n",
    ]) {
      writeFileSync(path, good + malformed);
      await expect(project(dir, b)).rejects.toThrow();
    }
    const bytes = Buffer.from(good + message + "\n");
    bytes[bytes.indexOf("中文")] = 0xff;
    writeFileSync(path, bytes);
    await expect(project(dir, b)).rejects.toThrow();
    writeFileSync(
      path,
      header +
        JSON.stringify({ type: "custom", id: "a", parentId: null, data: "a".repeat(8 * 1024 * 1024) }) +
        "\n",
    );
    await expect(project(dir, b)).rejects.toThrow("invalid_line");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("require a contiguous receipt path through SDK context reductions", async () => {
  const root = mkdtempSync(join(tmpdir(), "v5-proof-"));
  const binding = { sdk: "sid", file: "test.jsonl" };
  const answer = {
    type: "message",
    id: "answer",
    parentId: "before",
    message: { role: "assistant", stopReason: "stop", content: "reply" },
  };
  const delta = {
    type: "custom",
    id: "delta",
    parentId: "answer",
    customType: "shake-delta-v1",
    data: { at: 1, ops: [{ entryId: "before", kind: "drop" }] },
  };
  const data = { id: "run", attempt: "attempt", sdk: binding.sdk, answer: "answer", tip: "delta" };
  const verify = async (step: unknown, tip?: string, checkpoint = "before") => {
    const rows = [
      { type: "session", version: 3, id: binding.sdk },
      { type: "custom", id: "before", parentId: null, customType: "origin" },
      answer,
      step,
      { type: "custom", id: "receipt", parentId: "delta", customType: completeType, data: { ...data, tip } },
    ];
    writeFileSync(join(root, binding.file), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    return (await project(root, binding, checkpoint)).proof;
  };
  try {
    expect(await verify(delta, "delta")).toMatchObject({ ...data, receipt: "receipt", checkout: false });
    expect(await verify(delta)).toBeUndefined();
    expect(await verify(delta, "other")).toBeUndefined();
    expect(await verify(delta, "delta", "answer")).toBeUndefined();
    expect(await verify({ ...delta, data: { at: 1, ops: [] } }, "delta")).toBeUndefined();
    expect(await verify({ ...delta, customType: "other" }, "delta")).toBeUndefined();
    expect(await verify({ ...answer, id: "delta", parentId: "answer" }, "delta")).toBeUndefined();
    expect(await verify({ ...delta, parentId: "before" }, "delta")).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
