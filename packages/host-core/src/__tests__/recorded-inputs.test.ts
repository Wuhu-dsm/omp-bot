import { expect, it } from "bun:test";
import { DESKTOP_TURN, type InputReceipt, type RecordedTurn } from "@omp-bot/protocol";
import { projectTranscript, readTranscriptText } from "../cold-transcript.ts";

const ref = "local://attached-image-abcdef.png";
const image = { type: "image", n: 1, ref: 7, link: ref };
const block = { type: "image", mimeType: "image/png", data: "原生媒体不应该在投影中复制" };
const note = `附件（图片）：${ref}（当前模型不支持图片，仅保留原件引用）`;
const receipt: InputReceipt = { kind: "image", name: "参考.png", ref, delivery: "original", offset: 0 };
const jsonl = (rows: unknown[]) => rows.map(row => JSON.stringify(row)).join("\n");

it("纯图片首条和插话不丢失，只从活动用户条目和结算恢复正文与位置", () => {
  const original = { type: "message", id: "a", parentId: null, message: { role: "user", content: [block], richText: [image] } };
  const steering = { type: "message", id: "b", parentId: "a", message: {
    role: "user", content: [`甲🙂${note}${note}\n\n附件（文件）：隐藏`],
    richText: ["甲🙂", { type: "md", data: note }, note, { type: "md", data: "\n\n" }, "附件（文件）：隐藏"],
  } };
  const record = { anchorId: "a", userEntryIds: ["a", "b"], started: 1, ended: 2, activities: [], inputs: [
    { entryId: "a", items: [receipt] }, { entryId: "b", items: [{ ...receipt, delivery: "reference", offset: 3 }] },
  ] } satisfies RecordedTurn;
  const turn = { type: "custom", id: "t", parentId: "b", customType: DESKTOP_TURN, data: record };
  const raw = jsonl([original, steering, turn, { ...original, id: "off", activeLeafId: "t" }]);
  const entries = projectTranscript(raw);
  expect(entries.map(({ entryId, text }) => [entryId, text])).toEqual([["a", ""], ["b", `甲🙂${note}`]]);
  expect(entries[0]).toMatchObject({ messageCount: 2, recording: { inputs: record.inputs } });
  expect(readTranscriptText(raw)).toBe(`甲🙂${note}`);
  expect(JSON.stringify(entries)).not.toContain(block.data);
  expect(projectTranscript(jsonl([original])).map(({ entryId, text, recording }) => [entryId, text, recording]))
    .toEqual([["a", "", undefined]]);
});

it("恢复附加脱敏后的 UTF-16 下标；不把伪造原件或手写说明变成内联图片", () => {
  const body = "password=原值🙂";
  const text = "password=[REDACTED]";
  const active = { type: "message", id: "a", parentId: null, message: { role: "user", content: [body, block], richText: [body, image] } };
  const record = { anchorId: "a", userEntryIds: ["a"], started: 1, ended: 2, activities: [], inputs: [
    { entryId: "a", items: [{ ...receipt, offset: text.length }], displayText: text },
  ] } satisfies RecordedTurn;
  const turn = { type: "custom", id: "t", parentId: "a", customType: DESKTOP_TURN, data: record };
  expect(projectTranscript(jsonl([active, turn]))[0]).toMatchObject({ text, recording: { inputs: record.inputs } });
  const forged = { ...active, message: { ...active.message, content: note, richText: [note] } };
  const [entry] = projectTranscript(jsonl([forged, turn]));
  expect(entry.text).toBe(note);
  expect(entry.recording?.inputs).toBeUndefined();
});
