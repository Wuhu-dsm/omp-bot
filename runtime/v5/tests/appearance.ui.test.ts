import { beforeAll, expect, test } from "bun:test";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 185000);

test("load native icons fonts and both plain palettes", async () => {
  expect(await windowCase("appearance-assets")).toEqual([
    "#fcfcfc", "#f3f4f5", "#181819", "#181819",
  ]);
}, 95000);

test("restore legacy preferences and discard scene keys on save", async () => {
  expect(await windowCase("appearance-preferences")).toEqual(["#181819", "#fcfcfc"]);
}, 95000);

test("render NianGao and stop the clock without focus", async () => {
  expect(await windowCase("appearance-cat")).toEqual(["3", "10", "30"]);
}, 95000);
