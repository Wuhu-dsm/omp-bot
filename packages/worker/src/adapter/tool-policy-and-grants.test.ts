/** 工具准入白名单、缺失能力诊断、工具目录核验与精确审批授权键单测。 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentTool } from "@oh-my-pi/pi-agent-core";
import { Settings, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { getApprovalGrants } from "@oh-my-pi/pi-coding-agent/tools/approval-cache";
import { cfgArchiveEnabled, cfgGrepEnabled, cfgGenerateImageEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { approvalTreeSearchKey } from "@oh-my-pi/pi-coding-agent/tools/approval-targets";
import { bindExactGrantPolicy, exactApprovalGrant } from "./approval-grant.ts";
import type { ApprovalInvocation } from "./approval-scope.ts";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";
import { SessionToolPolicy } from "./session-tools.ts";
import { admittedBuiltinTools, missingCapabilities, toolAction, validateToolCatalog } from "./tool-policy.ts";

function fakeTool(name: string, extra: Partial<AgentTool> = {}): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: { type: "object", properties: {} },
    execute: async () => ({ content: [] }),
    ...extra,
  } as unknown as AgentTool;
}

describe("tool-policy 准入、动作映射与目录核验", () => {
  it("按 M1 / candidate / s2 分级返回内置工具并正确映射审批动作", () => {
    const m1 = admittedBuiltinTools(false, false);
    const cand = admittedBuiltinTools(true, false);
    const s2 = admittedBuiltinTools(true, true);

    expect(m1).toContain("read");
    expect(m1).toContain("write");
    expect(m1).not.toContain("wait");
    expect(m1).not.toContain("task");

    expect(cand).toContain("wait");
    expect(cand).toContain("ast_edit");
    expect(cand).not.toContain("task");

    expect(s2).toContain("wait");
    expect(s2).toContain("task");

    expect(toolAction(IMAGE_TOOL_NAME)).toBe("生成图片");
    expect(toolAction("propose")).toBe("提交计划审阅");
    expect(toolAction("goal")).toBe("更新目标状态");
    expect(toolAction("read")).toBe("读取文件");
    expect(toolAction("nonexistent_tool")).toBeUndefined();
  });

  it("missingCapabilities 精确区分 policy_denied、environment_unavailable、user_disabled、condition_missing 与 sdk_unregistered", () => {
    const settings = Settings.isolated();
    cfgGrepEnabled.override(settings, false);
    cfgGenerateImageEnabled.override(settings, false);
    cfgArchiveEnabled.override(settings, false);

    const allowed = admittedBuiltinTools(false, false);
    const actual = [
      { name: "read", source: "builtin" as const, surface: "top_level" as const, enabled: true, advertised: "advertised" as const },
      { name: "write", source: "builtin" as const, surface: "top_level" as const, enabled: true, advertised: "advertised" as const },
    ];

    const denials = missingCapabilities(settings, allowed, actual, true, true, false);
    const find = (name: string, surface: string) => denials.find(d => d.name === name && d.surface === surface)?.reason;

    expect(find("wait", "top_level")).toBe("policy_denied");
    expect(find("eval", "top_level")).toBe("environment_unavailable");
    expect(find("grep", "top_level")).toBe("user_disabled");
    expect(find("bash", "top_level")).toBe("sdk_unregistered");
    expect(find(IMAGE_TOOL_NAME, "top_level")).toBe("user_disabled");
    expect(find("agent", "internal_helper")).toBe("policy_denied");
    expect(find("archive", "eval_prelude")).toBe("user_disabled");
    expect(find("browser", "eval_prelude")).toBe("policy_denied");

    // 允许 task 但 eval 未注册时，agent/workpool 与 archive 报 condition_missing
    const settings2 = Settings.isolated();
    const s2Allowed = admittedBuiltinTools(true, true);
    const denials2 = missingCapabilities(settings2, s2Allowed, actual, true, false, false);
    expect(denials2.find(d => d.name === "agent" && d.surface === "internal_helper")?.reason).toBe("condition_missing");
    expect(denials2.find(d => d.name === "archive" && d.surface === "eval_prelude")?.reason).toBe("condition_missing");
  });

  it("validateToolCatalog 拦截未知工具、缺失必需工具、非法来源及越权挂载/扩展", () => {
    const read = fakeTool("read");
    const write = fakeTool("write");
    const imgSchema = { type: "object", title: "img" };
    const img = fakeTool(IMAGE_TOOL_NAME, { parameters: imgSchema as never });

    const makeSession = (overrides: Record<string, unknown> = {}) => {
      const tools = new Map<string, AgentTool>([["read", read], ["write", write], [IMAGE_TOOL_NAME, img]]);
      return {
        getAllToolInfos: () => [
          { name: "read", sourceInfo: { source: "builtin", path: "<builtin:read>" } },
          { name: "write", sourceInfo: { source: "builtin", path: "<builtin:write>" } },
          { name: IMAGE_TOOL_NAME, sourceInfo: { source: "extension", path: `<extension:${IMAGE_TOOL_NAME}>` } },
        ],
        getToolByName: (name: string) => tools.get(name),
        hasBuiltInTool: (name: string) => name === "read" || name === "write",
        getActiveToolNames: () => ["read", "write", IMAGE_TOOL_NAME],
        getEvalBridgeToolNames: () => ["read"],
        getMountedToolCommandNames: () => [],
        getEvalPreludes: () => [],
        ...overrides,
      } as unknown as AgentSession;
    };

    const allowed = ["read", "write"] as const;
    expect(validateToolCatalog(makeSession(), allowed, imgSchema, false)).toHaveLength(3);

    // 缺失必需工具 write
    expect(() => validateToolCatalog(makeSession({
      getAllToolInfos: () => [{ name: "read", sourceInfo: { source: "builtin", path: "<builtin:read>" } }],
      getActiveToolNames: () => ["read"],
    }), allowed, undefined, false)).toThrow("SDK 未注册必需工具");

    // 显式生图未生效
    expect(() => validateToolCatalog(makeSession({
      getAllToolInfos: () => [
        { name: "read", sourceInfo: { source: "builtin", path: "<builtin:read>" } },
        { name: "write", sourceInfo: { source: "builtin", path: "<builtin:write>" } },
      ],
      getActiveToolNames: () => ["read", "write"],
    }), allowed, imgSchema, false)).toThrow("显式注册未生效");

    // 未知顶层工具 / Eval 工具 / Bash 挂载 / Eval 扩展
    expect(() => validateToolCatalog(makeSession({ getActiveToolNames: () => ["read", "write", "evil"] }), allowed, imgSchema, false))
      .toThrow("未经准入的顶层工具");
    expect(() => validateToolCatalog(makeSession({ getEvalBridgeToolNames: () => ["evil"] }), allowed, imgSchema, false))
      .toThrow("未经准入的 Eval 工具");
    expect(() => validateToolCatalog(makeSession({ getMountedToolCommandNames: () => ["bash_helper"] }), allowed, imgSchema, false))
      .toThrow("未经准入的 Bash 挂载");
    expect(() => validateToolCatalog(makeSession({ getEvalPreludes: () => [{ name: "browser" }] }), allowed, imgSchema, true))
      .toThrow("未经准入的 Eval 扩展");

    // 非根子代理禁止 propose/goal/computer
    expect(() => validateToolCatalog(makeSession({
      getEvalPreludes: () => [{ name: "computer" }],
    }), allowed, imgSchema, false, false, true, true)).toThrow("未经准入的 Eval 扩展");
  });

  it("SessionToolPolicy 拒绝非生图显式工具，options 与 apply 按交付组合生效", async () => {
    const settings = Settings.isolated();
    const policy = new SessionToolPolicy(settings, true, false, false, process.cwd());
    expect(policy.mode).toBe("always-ask-cached");

    expect(() => policy.options(fakeTool("rogue_tool") as never)).toThrow("未准入的显式工具");
    const opts = policy.options(fakeTool(IMAGE_TOOL_NAME) as never);
    expect(opts.allowedSpecialTools).toEqual(["propose", "goal"]);
    expect(opts.allowRestrictedCustomTools).toBe(true);
    expect(opts.lspReadOnly).toBe(true);

    await policy.apply("yolo");
    expect(policy.mode).toBe("yolo");
    expect(policy.appendPrompt("原始提示")).toBe("原始提示");
    policy.dispose();
  });
});

describe("approval-grant 精确调用键与共享库宽授权屏蔽", () => {
  it("屏蔽目录、目录树与 proc:// 宽授权，多会话引用计数归零后恢复原实现，且精确键不受 intent 影响", async () => {
    const agentDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-grant-test-"));
    try {
      const grants = getApprovalGrants(agentDir, "sess-1");
      const dirKey = `write\0${path.join(agentDir, "dir")}${path.sep}`;
      const treeKey = `grep\0${approvalTreeSearchKey(path.join(agentDir, "tree"))}`;
      const procKey = "bash\0proc://svc-1";
      const fileKey = `write\0${path.join(agentDir, "exact.txt")}`;
      grants.record(dirKey, "write", "global");
      grants.record(treeKey, "grep", "global");
      grants.record(procKey, "bash", "global");
      grants.record(fileKey, "write", "global");

      const release1 = bindExactGrantPolicy(agentDir);
      const release2 = bindExactGrantPolicy(agentDir);
      try {
        const hit = grants.global.present([dirKey, treeKey, procKey, fileKey]);
        expect(hit.has(fileKey)).toBe(true);
        expect(hit.has(dirKey)).toBe(false);
        expect(hit.has(treeKey)).toBe(false);
        expect(hit.has(procKey)).toBe(false);

        // 第一个会话释放后，第二个会话仍在生效，宽授权依然被屏蔽
        release1();
        expect(grants.global.present([dirKey]).has(dirKey)).toBe(false);
      } finally {
        release2();
      }
      // 全部释放后恢复原查询能力
      expect(grants.global.present([dirKey]).has(dirKey)).toBe(true);

      // exactApprovalGrant：意图 i 变化不影响键，命令或 cwd 变化则不同
      const fakeSession = { sessionId: "sess-1", settings: { getAgentDir: () => agentDir } } as unknown as AgentSession;
      const bashTool = fakeTool("bash");
      const makeCall = (args: Record<string, unknown>): ApprovalInvocation => ({
        session: fakeSession, tool: bashTool, id: "c1", args, live: () => true, deny: () => {},
      });

      const g1 = exactApprovalGrant(makeCall({ command: "echo hi", i: "打印问候" }), "/ws/a");
      expect(g1.approved).toBe(false);
      g1.remember(false);

      // 同命令不同意图命中
      expect(exactApprovalGrant(makeCall({ command: "echo hi", i: "换个意图" }), "/ws/a").approved).toBe(true);
      // 不同命令或不同 cwd 不命中
      expect(exactApprovalGrant(makeCall({ command: "echo bye" }), "/ws/a").approved).toBe(false);
      expect(exactApprovalGrant(makeCall({ command: "echo hi" }), "/ws/b").approved).toBe(false);
    } finally {
      await fs.rm(agentDir, { recursive: true, force: true });
    }
  });
});
