import { expect, test } from "bun:test";
import type { RecordedTurn, ToolEventPayload } from "@omp-bot/protocol";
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
  images.observe({ toolName: "read", toolCallId: "read", content: [imageBlock(first)], ...result });
  images.restore(record);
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
