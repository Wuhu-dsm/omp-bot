import { beforeAll, expect, test } from "bun:test";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 185000);

test("load native icons fonts and both plain palettes", async () => {
  expect(await windowCase("appearance-assets")).toEqual([
    "Geist-Regular", "Geist-SemiBold", "Ioskeley-Mono", "TsangerJinKai02-W04", "TsangerJinKai02-W05",
    "#f6f6f6", "#ecedee", "#161718", "#111213",
  ]);
}, 95000);

test("restore legacy preferences and discard scene keys on save", async () => {
  expect(await windowCase("appearance-preferences")).toEqual(["#161718", "#f6f6f6"]);
}, 95000);

test("render both cat coats and stop the clock without focus", async () => {
  expect(await windowCase("appearance-cat")).toEqual(["light 220", "light 318", "dark 220", "dark 318"]);
}, 95000);
