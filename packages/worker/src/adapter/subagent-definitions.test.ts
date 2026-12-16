/** 使用临时 Markdown 和 SDK 解析器验证定义编辑及删除，不加载个人设置。 */
import { parseAgent } from "@oh-my-pi/pi-coding-agent/task/agents";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DefinitionError, createDefinitionStore } from "./subagent-definitions.ts";

let root: string;
let project: string;
let global: string;
const markdown = (name: string, prompt = "旧提示") => `---\nname: ${name}\ndescription: 检查定义\n---\n\n${prompt}\n`;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "omp-definition-")));
  project = join(root, "project");
  global = join(root, "profile");
  await Promise.all([mkdir(join(project, ".omp", "agents"), { recursive: true }),
    mkdir(join(global, "agents"), { recursive: true })]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("修改用途与正文时保留 CRLF、YAML 注释和非编辑字段的原始文本", async () => {
  const filename = join(project, ".omp", "agents", "legacy-path.md");
  const remainder = [
    "# 工具和扩展字段的注释必须保留",
    "tools: [Read, Bash] # 工具清单",
    "spawns:",
    "  - helper-agent",
    "model: '@smol'",
    "new-field: { child: [ 1, 2 ] } # 未声明字段",
    "custom-prompt: |-",
    "  此处的 description: 不编辑",
    "  保留多行",
  ].join("\r\n");
  const original = ["<!-- 定义文件说明 -->", "---", "name: effective-name", "description: >- # 用途说明",
    "  读取项目文件", "  检查变化", "", remainder, "---", "", "旧提示", ""].join("\r\n");
  await writeFile(filename, original);
  const store = createDefinitionStore(project, global);
  const discovered = parseAgent(filename, original, "project");
  const definition = (await store.describe(discovered))!;
  expect(definition.path).toBe(filename);
  await store.change(discovered, { type: "edit", name: discovered.name, scope: "project", revision: definition.revision,
    whenToUse: "新的场景: # 标签\n<!-- 按字面回读 -->", systemPrompt: "核对变更\r\n---\r\nname: 不修改标识" });
  const written = await readFile(filename, "utf8");
  const parsed = parseAgent(filename, written, "project");
  expect(written).toContain(` # 用途说明\r\n\r\n${remainder}\r\n---\r\n`);
  expect(written).toStartWith("<!-- 定义文件说明 -->\r\n---\r\nname: effective-name\r\n");
  expect(parsed).toMatchObject({ name: "effective-name", description: "新的场景: # 标签\n<!-- 按字面回读 -->",
    systemPrompt: "核对变更\n---\nname: 不修改标识", tools: discovered.tools, spawns: ["helper-agent"], model: ["@smol"] });
  expect(await readdir(join(project, ".omp", "agents"))).toEqual(["legacy-path.md"]);
  expect(await store.describe(discovered)).toBeUndefined();
  await expect(store.change(parsed, { type: "delete", name: parsed.name, scope: "project", revision: definition.revision }))
    .rejects.toThrow(DefinitionError);
});

test("只替换顶层流式映射的描述，不能借用其他定义或其他层的版本", async () => {
  const a = join(global, "agents", "a.md");
  const b = join(global, "agents", "b.md");
  const original = "---\n{name: agent-a, 'description': '旧用途', custom: {description: '不改'}}\n---\n\n旧提示\n";
  const second = markdown("agent-b");
  await Promise.all([writeFile(a, original), writeFile(b, second)]);
  const store = createDefinitionStore(project, global);
  const first = parseAgent(a, original, "user");
  const other = parseAgent(b, second, "user");
  const revision = (await store.describe(first))!.revision;
  const otherProject = join(root, "other-project");
  await mkdir(otherProject);
  await expect(createDefinitionStore(otherProject, global).change(first, { type: "delete", name: first.name, scope: "user", revision }))
    .rejects.toThrow(/已变化/);
  await expect(store.change(other, { type: "delete", name: other.name, scope: "user", revision }))
    .rejects.toThrow(/已变化/);
  await expect(store.change(first, { type: "delete", name: other.name, scope: "user", revision }))
    .rejects.toThrow(/已变化/);
  await expect(store.change(first, { type: "delete", name: first.name, scope: "project", revision }))
    .rejects.toThrow(/已变化/);
  await store.change(first, { type: "edit", name: first.name, scope: "user", revision,
    whenToUse: "新用途", systemPrompt: "旧提示" });
  expect(await readFile(a, "utf8")).toBe(original.replace("'旧用途'", '"新用途"'));
  expect(await readFile(b, "utf8")).toBe(second);
});

test("冷查询生成的版本可被下一次独立编辑请求使用", async () => {
  const file = join(project, ".omp", "agents", "cold.md");
  const original = markdown("cold-agent");
  await writeFile(file, original);
  const agent = parseAgent(file, original, "project");
  const { revision } = (await createDefinitionStore(project, global).describe(agent))!;
  await createDefinitionStore(project, global).change(agent, {
    type: "edit", name: agent.name, scope: "project", revision, whenToUse: agent.description, systemPrompt: "独立请求的新提示",
  });
  expect(parseAgent(file, await readFile(file, "utf8"), "project").systemPrompt).toBe("独立请求的新提示");
});

test("外部内容变更和同内容路径替换都会使旧版本失效", async () => {
  const file = join(project, ".omp", "agents", "stale-agent.md");
  const replacement = join(project, ".omp", "agents", "replacement.tmp");
  const original = markdown("stale-agent");
  await writeFile(file, original);
  const store = createDefinitionStore(project, global);
  const agent = parseAgent(file, original, "project");
  const { revision } = (await store.describe(agent))!;
  const remove = { type: "delete", name: agent.name, scope: "project", revision } as const;
  const externallyEdited = original.replace("检查定义", "外部用途");
  await writeFile(file, externallyEdited);
  const changed = parseAgent(file, externallyEdited, "project");
  await expect(store.change(changed, remove)).rejects.toThrow(/已变化/);
  expect(await readFile(file, "utf8")).toBe(externallyEdited);
  const updated = (await store.describe(changed))!.revision;
  await writeFile(replacement, externallyEdited);
  await rename(replacement, file);
  await expect(store.change(changed, { ...remove, revision: updated })).rejects.toThrow(/已变化/);
  expect(await readFile(file, "utf8")).toBe(externallyEdited);
});

test("并行编辑同一版本时只有一个内容能发布", async () => {
  const directory = join(project, ".omp", "agents");
  const file = join(directory, "parallel.md");
  const original = markdown("parallel-agent");
  await writeFile(file, original);
  const store = createDefinitionStore(project, global);
  const agent = parseAgent(file, original, "project");
  const { revision } = (await store.describe(agent))!;
  const prompts = ["第一个编辑的完整内容", "第二个编辑的完整内容"];
  const results = await Promise.allSettled(prompts.map(systemPrompt => store.change(agent, {
    type: "edit", name: agent.name, scope: "project", revision, whenToUse: agent.description, systemPrompt,
  })));
  const winner = results.findIndex(result => result.status === "fulfilled");
  expect(winner).not.toBe(-1);
  expect(results[1 - winner]).toMatchObject({ status: "rejected", reason: expect.any(DefinitionError) });
  expect(parseAgent(file, await readFile(file, "utf8"), "project").systemPrompt).toBe(prompts[winner]!);
  expect(await readdir(directory)).toEqual(["parallel.md"]);
});

test("拒绝通过插件路径、上级原生目录、目录链接或硬链接写入", async () => {
  const child = join(project, "child");
  const parent = join(project, ".omp", "agents", "parent.md");
  const outside = join(root, "extension", "agents");
  const external = join(outside, "outside.md");
  const hardlink = join(project, ".omp", "agents", "hard.md");
  const original = markdown("legacy-agent");
  await Promise.all([mkdir(child), mkdir(outside, { recursive: true }), writeFile(parent, original)]);
  await writeFile(external, original);
  await link(external, hardlink);
  const childStore = createDefinitionStore(child, global);
  const ancestor = parseAgent(parent, original, "project");
  expect(await childStore.describe(ancestor)).toBeUndefined();
  const store = createDefinitionStore(project, global);
  for (const file of [external, hardlink]) {
    const item = parseAgent(file, original, "project");
    expect(await store.describe(item)).toBeUndefined();
    await expect(store.change(item, { type: "delete", name: item.name, scope: "project", revision: "伪造" }))
      .rejects.toThrow(DefinitionError);
  }
  await mkdir(join(child, ".omp"));
  await symlink(outside, join(child, ".omp", "agents"), process.platform === "win32" ? "junction" : "dir");
  const linked = parseAgent(join(child, ".omp", "agents", "outside.md"), original, "project");
  expect(await childStore.describe(linked)).toBeUndefined();
  await expect(childStore.change(linked, { type: "delete", name: linked.name, scope: "project", revision: "伪造" }))
    .rejects.toThrow(DefinitionError);
  expect(await readFile(external, "utf8")).toBe(original);
  expect(await readFile(parent, "utf8")).toBe(original);
});

test("删除项目定义只移除原文件，并提示按原生优先级回退", async () => {
  const projectFile = join(project, ".omp", "agents", "mapped-name.md");
  const globalFile = join(global, "agents", "different-global-name.md");
  const local = markdown("task", "项目职责");
  const inherited = markdown("task", "全局职责");
  await Promise.all([writeFile(projectFile, local), writeFile(globalFile, inherited)]);
  const store = createDefinitionStore(project, global);
  const projectAgent = parseAgent(projectFile, local, "project");
  const userAgent = parseAgent(globalFile, inherited, "user");
  const description = (await store.describe(projectAgent))!;
  expect(description.fallback).toBe("user");
  await store.change(projectAgent, { type: "delete", name: "task", scope: "project", revision: description.revision });
  expect(await readdir(join(project, ".omp", "agents"))).toEqual([]);
  expect(await readFile(globalFile, "utf8")).toBe(inherited);
  expect((await store.describe(userAgent))?.fallback).toBe("bundled");
  const builtin = { name: "task", source: "bundled", filePath: "embedded:task.md" };
  expect(await store.describe(builtin)).toBeUndefined();
  await expect(store.change(builtin, { type: "delete", name: "task", scope: "user", revision: description.revision }))
    .rejects.toThrow(DefinitionError);
});

test("拒绝会改动共享 YAML 锚点对应的未声明字段的编辑", async () => {
  const file = join(global, "agents", "anchored.md");
  const text = "---\nname: anchored-agent\ndescription: &shared 旧用途\ncustom: *shared\n---\n\n旧提示\n";
  await writeFile(file, text);
  const store = createDefinitionStore(project, global);
  const agent = parseAgent(file, text, "user");
  const revision = (await store.describe(agent))!.revision;
  await expect(store.change(agent, { type: "edit", name: agent.name, scope: "user", revision,
    whenToUse: "新用途", systemPrompt: "新提示" })).rejects.toThrow(/保留/);
  expect(await readFile(file, "utf8")).toBe(text);
});
