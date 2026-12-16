import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP_TURN, type RecordedTurn, type ToolEventPayload } from "@omp-bot/protocol";
import { ColdReadService } from "../cold-read.ts";
import { RecordedImages } from "../recorded-images.ts";

const image = (hex: string) => ({ ref: `blob:sha256:${hex.repeat(64)}`, mimeType: "image/png" });
const first = image("a");
const second = image("b");
const imageBlock = ({ ref, mimeType }: typeof first) => ({ type: "image", data: ref, mimeType });

function replay(payload: ToolEventPayload, result: object) {
  const images = new RecordedImages();
  const record: RecordedTurn = {
    anchorId: "turn", started: 0, ended: 1,
    activities: [{ after: 0, at: 1, event: { type: "tool_end", toolName: "read", toolCallId: "read", payload } }],
  };
  images.observe({ toolName: "read", toolCallId: "read", content: [imageBlock(first)], ...result }, 1);
  images.restore(record, 0);
  return (record.activities[0].event?.payload as ToolEventPayload).image;
}

test("旧记录只补回明确的单图；混合批量即使仅有一张图也不补", () => {
  const content = [{ type: "text", text: "说明" }, imageBlock(first)];
  expect(replay({ text: "原记录" }, { content })).toEqual(first);
  expect(replay({ text: "批量输出" }, { content, details: { displayReadTargets: ["a.png", "b.txt"] } })).toBeUndefined();
  expect(replay({}, { content: [imageBlock(first), imageBlock(second)] })).toBeUndefined();
  expect(replay({}, { content: [{ ...imageBlock(first), data: "inline" }, imageBlock(second)] })).toBeUndefined();
  expect(replay({}, { isError: true })).toBeUndefined();
  expect(replay({ denied: true }, {})).toBeUndefined();
  expect(replay({ snapshot: { path: "原文.txt", text: "原文" } }, {})).toBeUndefined();
});

test("新记录以当次投影为准，不补回批量、问图回答或已记录图片", () => {
  expect(replay({ read: { source: "batch", result: "batch" } }, {})).toBeUndefined();
  expect(replay({ read: { source: "file", result: "answer" }, text: "回答" }, {})).toBeUndefined();
  expect(replay({ read: { source: "file", result: "image" }, image: second }, {})).toEqual(second);
});

test("冷读保留 Eval 终态的有序引用，不从 SDK 消息取回图片字节或补造旧引用", async () => {
  const dir = await mkdtemp(join(tmpdir(), "s15-eval-media-"));
  try {
    const file = join(dir, "session.jsonl");
    const evalImages = [first, { ...second, mimeType: "image/jpeg" }];
    const inlineData = "aW5saW5lLWltYWdlLWRhdGE=";
    const user = { type: "message", id: "u", parentId: null, message: { role: "user", content: "请求" } };
    const native = { type: "message", id: "sdk", parentId: "u", message: {
      role: "toolResult", toolName: "eval", toolCallId: "current",
      content: [{ type: "image", data: inlineData, mimeType: "image/png" }, imageBlock(first)],
    } };
    const activities: RecordedTurn["activities"] = [
      { after: 0, at: 1, event: { type: "tool_end", toolName: "eval", toolCallId: "old", payload: { text: "旧输出" } } },
      { after: 0, at: 2, event: { type: "tool_end", toolName: "eval", toolCallId: "current", payload: { evalImages } } },
    ];
    const oldNative = { ...native, id: "old-sdk", message: { ...native.message, toolCallId: "old" } };
    const turn = { type: "custom", id: "turn", parentId: "sdk", customType: DESKTOP_TURN,
      data: { anchorId: "u", started: 0, ended: 3, activities } satisfies RecordedTurn };
    await writeFile(file, [user, oldNative, { ...native, parentId: "old-sdk" }, turn].map(row => JSON.stringify(row)).join("\n"));
    const transcript = await new ColdReadService(dir).readTranscript(file);
    const cold = transcript[0]?.recording?.activities;
    expect(cold?.[0]?.event?.payload).toEqual({ text: "旧输出" });
    expect(cold?.[1]?.event?.payload).toEqual({ evalImages });
    expect(JSON.stringify(transcript)).not.toContain(inlineData);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("工具 ID 重用时，不能从离支图片或前一个未结算轮补图", async () => {
  const dir = await mkdtemp(join(tmpdir(), "s15-branch-image-"));
  try {
    const file = join(dir, "session.jsonl");
    const user = (id: string, parentId: string | null) => ({
      type: "message", id, parentId, message: { role: "user", content: "请求" },
    });
    const tool = (id: string, parentId: string, value: typeof first) => ({
      type: "message", id, parentId, message: {
        role: "toolResult", toolName: "read", toolCallId: "same-read", content: [imageBlock(value)],
      },
    });
    const marker = (id: string, parentId: string) => ({
      type: "custom", id, parentId, customType: DESKTOP_TURN,
      data: { anchorId: "u", started: 0, ended: 2, activities: [
        { after: 0, at: 1, event: { type: "tool_end", toolName: "read", toolCallId: "same-read", payload: { text: "读取结果" } } },
      ] } satisfies RecordedTurn,
    });
    const rows = [user("earlier", null), tool("earlier-read", "earlier", first), user("u", "earlier-read"),
      tool("abandoned-read", "u", second), marker("abandoned-turn", "abandoned-read"), marker("active-turn", "u")];
    const read = async () => {
      await writeFile(file, rows.map(row => JSON.stringify(row)).join("\n"));
      return (await new ColdReadService(dir).readTranscript(file))[1]?.recording?.activities[0]?.event?.payload;
    };
    expect(await read()).toEqual({ text: "读取结果" });
    rows.push(tool("active-read", "u", first), marker("active-with-picture", "active-read"));
    expect(await read()).toEqual({ text: "读取结果", image: first });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
