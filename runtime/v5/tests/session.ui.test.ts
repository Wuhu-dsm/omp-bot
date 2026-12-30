import { beforeAll, expect, test } from "bun:test";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

test("search and copy displayed ranges across a large cold transcript", async () => {
  expect(await windowCase("session-reading")).toEqual({
    first: "会话记录 4939", last: "会话记录 5051", count: 113, scopes: [4, 3, 0, 1, 1, 4, 1],
  });
}, 45000);

test("invalidate pending takeover when the selected owner changes", async () => {
  expect(await windowCase("session-owner")).toEqual(["A"]);
}, 30000);
