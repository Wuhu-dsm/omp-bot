import { beforeAll, expect, test } from "bun:test";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

test("restore marked selection and keep the newest multiline draft on return", async () => {
  expect(await windowCase("inspect-input-editing")).toEqual(["前替换\n新行后"]);
});

test("edit paste boundaries in the main and side composers without late inserts", async () => {
  const expected = ["inline", "capsule", "capsule", "local", "inline", "capsule"];
  expect(await windowCase("inspect-input-paste")).toEqual([expected, expected]);
});

test("remove invalid image neighbors and retain adjacent image order when editing", async () => {
  expect(await windowCase("inspect-input-mixed")).toEqual([1, 3]);
});

test("navigate native project commands submenus aliases and disabled actions without swallowing text", async () => {
  expect(await windowCase("inspect-input-commands")).toEqual(["/reload "]);
});

test("keep newer editor text and equal queue siblings isolated during delayed receipts", async () => {
  expect(await windowCase("inspect-input-queue")).toEqual([["two"], ["更新"], ["〔粘贴 #1〕", "〔粘贴 #2〕", "〔粘贴 #3〕"]]);
});

test("consume local usage preserve drafts and restrict retry shortcuts to one confirmed failure", async () => {
  expect(await windowCase("inspect-input-retry")).toEqual(["f1", "f2", "主草稿"]);
});

test("preview only the selected transfer and retain the draft when dismissed", async () => {
  const message = "确认后仅将下文发送至当前主会话";
  expect(await windowCase("inspect-input-transfer")).toEqual([message, "", message, message]);
});

test("distinguish automatic asides explicit steering and main drafts on return", async () => {
  expect(await windowCase("inspect-input-routing")).toEqual(["单独的草稿", "新的草稿"]);
});

test("protect a synthetic paste only after explicit consent at the same selection", async () => {
  expect(await windowCase("inspect-input-protected")).toEqual(["迟到", "", "数据源"]);
});

test("discard predictions on edits selection changes and focus loss", async () => {
  expect(await windowCase("inspect-input-prediction")).toEqual(["p1+", "p2-"]);
});

test("cycle reference tabs in both directions without stale or disabled inserts", async () => {
  const keys = ["file", "m", "chat", "git", "int", "ssh", "s"];
  expect(await windowCase("inspect-input-references")).toEqual([keys, [...keys.slice(1).reverse(), "file"]]);
});

test("page and close exactly the gallery opened from the selected attachment", async () => {
  expect(await windowCase("inspect-input-documents")).toEqual([1, 0, 1, 0, 1]);
});
