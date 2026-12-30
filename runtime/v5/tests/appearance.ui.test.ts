import { beforeAll, expect, test } from "bun:test";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 185000);

test("load native icons fonts and both plain palettes", async () => {
  expect(await windowCase("appearance-assets")).toEqual([
    "Geist-Regular", "Geist-SemiBold", "Ioskeley-Mono", "TsangerJinKai02-W04", "TsangerJinKai02-W05",
    "#f4f3f0", "#e9e7e2", "#1b1d20", "#17191e",
  ]);
}, 95000);

test("select all gallery entries and restore appearance choices", async () => {
  expect(await windowCase("appearance-gallery")).toEqual([
    "陶森特 #892849", "庞镇夜雨 #ffc28b", "陆家村 · 夕照再会 #ffd08a", "无背景",
  ]);
}, 95000);

test("render both cat coats and stop the clock without focus", async () => {
  expect(await windowCase("appearance-cat")).toEqual(["light 220", "light 318", "dark 220", "dark 318"]);
}, 95000);

test("hit all three landmarks without hiding the workspace", async () => {
  expect(await windowCase("appearance-landmarks")).toEqual([
    "toussaint toussaint 暮色蝠群", "wulin wulin 七星连斩", "lujia lujia 湖面流金",
  ]);
}, 95000);

test("protect reading and editor edges while routing scene commands", async () => {
  expect(await windowCase("appearance-commands")).toEqual(["toussaint", "wulin", "lujia"]);
}, 95000);
