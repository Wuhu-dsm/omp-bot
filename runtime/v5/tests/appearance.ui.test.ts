import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { desktopEnvironment, swiftCompile } from "./desktop.ts";

const root = mkdtempSync("/private/tmp/omp-ui-");
const executable = join(root, "appearance");
const project = join(import.meta.dir, "../../..");
const views = join(project, "clients/swift/UI/shell/Appearance");

beforeAll(async () => {
  const sources = readdirSync(views).filter((name) => name.endsWith(".swift")).sort();
  await swiftCompile([
    "-parse-as-library", "-whole-module-optimization", ...sources.map((name) => join(views, name)),
    join(project, "clients/swift/Tests/Appearance.swift"), "-o", executable,
  ]);
}, 185000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function appearance(action: string) {
  const proc = Bun.spawn([executable, join(project, "assets/desktop"), action], {
    cwd: root, env: desktopEnvironment(join(root, action)), stdin: "ignore", stdout: "pipe",
    stderr: "inherit", timeout: 90000,
  });
  const result = await new Response(proc.stdout).text();
  if (await proc.exited !== 0) throw Error("Swift appearance failed at " + action);
  return JSON.parse(result);
}

test("load native icons fonts and both plain palettes", async () => {
  expect(await appearance("assets")).toEqual([
    "Geist-Regular", "Geist-SemiBold", "Ioskeley-Mono", "TsangerJinKai02-W04", "TsangerJinKai02-W05",
    "#f4f3f0", "#e9e7e2", "#1b1d20", "#17191e",
  ]);
}, 95000);

test("select all gallery entries and restore appearance choices", async () => {
  expect(await appearance("gallery")).toEqual([
    "陶森特 #892849", "联邦废土 #105645", "庞镇夜雨 #ffc28b", "巴黎暮钟 #ffcf8a", "霓虹港 #49e3ef",
    "月球表面 #a2d6ff", "暮色穹顶 #f6c579", "春日农场 #396818", "风之旷野 #006653", "蘑菇浅滩 #b73241",
    "西部牧场 #983b24", "无背景",
  ]);
}, 95000);

test("render both cat coats and stop the clock without focus", async () => {
  expect(await appearance("cat")).toEqual(["light 220", "light 318", "dark 220", "dark 318"]);
}, 95000);

test("hit eleven landmarks and restore chrome after the Paris leap", async () => {
  expect(await appearance("landmarks")).toEqual([
    "toussaint toussaint 7 暮色蝠群", "commonwealth commonwealth 8 辐射风暴", "wulin wulin 9 七星连斩",
    "unity unity 10 信仰之跃", "neon landscape 0 港湾末班车", "lunar landscape 1 卫星过境",
    "rooftops landscape 2 山城灯火", "farm landscape 3 雨后彩虹", "wild landscape 4 旷野长风",
    "mushroom landscape 5 浮光气泡", "frontier landscape 6 台地落日",
  ]);
}, 95000);

test("protect reading and editor edges while routing scene commands", async () => {
  expect(await appearance("commands")).toEqual(["toussaint", "commonwealth", "wulin", "unity"]);
}, 95000);
