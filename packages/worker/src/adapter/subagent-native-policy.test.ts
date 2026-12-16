import { expect, it } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Settings, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { resolveEffectiveSubagentPolicy, type StructuredSubagentRequest } from "@oh-my-pi/pi-coding-agent/task/structured-subagent";
import { DesktopSubagentPolicy } from "./subagent-dispatch.ts";
import { admittedBuiltinTools } from "./tool-policy.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";

it("原生 task 和 Eval 在每次派发重新读取定义、模型角色与父工具，不修改旧派发结果", async () => {
  const existingRoot = process.env.OMP_BOT_TEST_NATIVE_ROLE_ROOT;
  if (!existingRoot) {
    // SDK 的 SQLite 句柄以进程为单位，不能关闭其他测试共用的句柄。
    const root = await mkdtemp(join(tmpdir(), "omp-native-role-"));
    try {
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", import.meta.path], {
        env: { ...process.env, OMP_BOT_TEST_NATIVE_ROLE_ROOT: root },
        stdout: "ignore", stderr: "pipe", timeout: 8_000, windowsHide: true,
      });
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
      if (code !== 0) throw new Error(stderr);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    return;
  }
  const root = existingRoot;
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  const roleDir = join(agentDir, "agents");
  const pluginDir = join(root, "ambient-extension");
  const config = join(agentDir, "config.yml");
  const define = (tools: string, prompt: string, spawns?: string) => Bun.write(join(roleDir, "desktop-test.md"),
    `---\nname: desktop-test\ndescription: 检查配置\nmodel: "@smol"\ntools: [${tools}]\n` +
    `${spawns === undefined ? "" : `spawns: ${spawns}\n`}---\n\n${prompt}\n`);
  const policy = new DesktopSubagentPolicy(cwd, admittedBuiltinTools(false, true));
  try {
    await Promise.all([mkdir(join(cwd, ".omp"), { recursive: true }), mkdir(roleDir, { recursive: true })]);
    await define("read, write", "第一版职责");
    await Bun.write(join(pluginDir, "agents", "outside.md"), "---\nname: outside-plugin\ndescription: 外部扩展\n---\n外部定义\n");
    await Bun.write(join(cwd, ".omp", "config.yml"), Bun.YAML.stringify({ extensions: [pluginDir] }));
    await Bun.write(config, "modelRoles:\n  smol: fixture/first\n");
    const settings = await Settings.loadIsolated({ cwd, agentDir });
    const overlay = settings.overlay({});
    let active = ["read", "eval", "task"];
    const parent = { getEnabledToolNames: () => active } as unknown as AgentSession;
    const ui = createProtocolUiContext(async () => ({ cancelled: true }), text => text);
    policy.bindRoot(parent, ui);
    const session: StructuredSubagentRequest["session"] = {
      cwd, settings: overlay, subagentEventBus: policy.bus, hasUI: true,
      taskDepth: 0, getSessionSpawns: () => "*", getAgentSession: () => parent, getSessionFile: () => null,
    };
    const resolve = (invocationKind: StructuredSubagentRequest["invocationKind"]) => resolveEffectiveSubagentPolicy({
      session, invocationKind, agent: "desktop-test", assignment: "检查角色",
    });
    const first = await resolve("task");
    expect(first.effectiveAgent).toMatchObject({ tools: ["read"], systemPrompt: expect.stringContaining("第一版职责") });
    expect(first.modelOverride).toContain("fixture/first");
    await expect(resolveEffectiveSubagentPolicy({ session, invocationKind: "task",
      agent: "outside-plugin", assignment: "不加载扩展" })).rejects.toThrow('Unknown agent "outside-plugin"');

    await define("read, grep", "第二版职责发生变化");
    await Bun.write(config, "modelRoles:\n  smol: fixture/second\ntask:\n  maxRecursionDepth: 2\n");
    active = ["grep", "eval", "task"];
    const second = await resolve("eval");
    expect(second.effectiveAgent).toMatchObject({ tools: ["grep"], systemPrompt: expect.stringContaining("第二版职责") });
    expect(second.modelOverride).toContain("fixture/second");
    expect(first.effectiveAgent.tools).toEqual(["read"]);
    expect(first.modelOverride).toContain("fixture/first");

    // 两层已经放行，但父角色的独立空声明必须禁止 task 与 Eval 后代。
    await define("task", "任务工具也不授权委派", '""');
    expect((await resolve("task")).effectiveAgent.tools).toEqual([]);
    for (const spawns of ['""', "[]", '[" ", ""]', "null"]) {
      await define("task, eval", `角色禁派 ${spawns}`, spawns);
      const restricted = await resolve("task");
      expect(restricted.effectiveAgent.tools).toEqual(["eval"]);
      expect(restricted.effectiveAgent.spawns).toBeUndefined();
      const allowedSpawns = restricted.effectiveAgent.spawns;
      const child = { ...session, taskDepth: 1,
        getSessionSpawns: () => allowedSpawns === "*" ? "*" : allowedSpawns?.join(",") ?? "",
      };
      await expect(resolveEffectiveSubagentPolicy({
        session: child, invocationKind: "eval", agent: "desktop-test", assignment: "不得启动后代",
      })).rejects.toThrow("spawns disabled");
    }
    await define("task", "保持原生未声明行为");
    expect((await resolve("task")).effectiveAgent).toMatchObject({ tools: ["task"], spawns: "*" });

    active = ["grep", "eval"];
    await expect(resolve("eval")).rejects.toThrow("父会话没有派发");
    const legacy = { ...session, getSessionSpawns: () => "", subagentEventBus: undefined };
    for (const invocationKind of ["task", "eval"] as const) {
      await expect(resolveEffectiveSubagentPolicy({ session: legacy, invocationKind, assignment: "不可派发" }))
        .rejects.toThrow("spawns disabled");
    }
  } finally {
    policy.dispose();
  }
});
