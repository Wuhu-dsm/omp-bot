/** 真实 OMP 19.7.1 createAgentSession 集成验证：propose 准入、Plan Mode 写保护与退出恢复。 */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createAgentSession, SessionManager } from "@oh-my-pi/pi-coding-agent";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import type { EventBody } from "@omp-bot/protocol";
import { attachAdapterPlanHost } from "./plan-port.ts";
import { admittedBuiltinTools, validateToolCatalog } from "./tool-policy.ts";

describe("OMP 19.7.1 Plan Mode 适配器集成测试", () => {
  test("allowedSpecialTools 精确准入 propose、只读期允许 local:// 写盘并拦阻工作区写入、退出后隐藏 propose", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-plan-adapter-"));
    const cwd = path.join(root, "ws");
    const agentDir = path.join(root, "agent");
    await fs.mkdir(cwd, { recursive: true });
    await fs.mkdir(agentDir, { recursive: true });

    let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
    let authStorage: AuthStorage | undefined;
    try {
      const settings = await Settings.init({ cwd, agentDir, inMemory: true });
      authStorage = await AuthStorage.create(path.join(agentDir, "auth.db"));
      const modelRegistry = new ModelRegistry(authStorage, path.join(agentDir, "models.json"));
      const toolNames = admittedBuiltinTools(true, true);
      const created = await createAgentSession({
        cwd,
        agentDir,
        settings,
        authStorage,
        modelRegistry,
        sessionManager: SessionManager.inMemory(cwd),
        toolNames,
        restrictToolNames: true,
        allowedSpecialTools: ["propose"],
        enableMCP: false,
        enableLsp: false,
        disableExtensionDiscovery: true,
        skills: [],
        contextFiles: [],
        promptTemplates: [],
        slashCommands: [],
      });
      session = created.session;

      // 1) 未进入计划模式前：propose 已注册在底层目录，但默认未激活，且 validateToolCatalog 仅在 allowPropose=true 时放行
      expect(session.getAllToolNames()).toContain("propose");
      expect(session.getActiveToolNames()).not.toContain("propose");
      expect(() => validateToolCatalog(session!, toolNames, undefined, false, true, false, true)).not.toThrow();
      expect(() => validateToolCatalog(session!, toolNames, undefined, false, true, false, false)).toThrow(/会话工具准入失败：propose/);

      // 2) 进入计划模式：propose 激活，write 只能写 local:// 而不能写工作区普通文件
      const events: EventBody[] = [];
      const bridge = attachAdapterPlanHost({
        session,
        modelRegistry,
        emit: (ev) => events.push(ev),
        rebindTools: async () => {},
        dispatchTurn: async () => {},
      });

      const entered = await bridge.orchestrator.enter();
      expect(entered.status).toBe("planning");
      expect(entered.planFilePath?.startsWith("local://")).toBe(true);
      expect(session.getActiveToolNames()).toContain("propose");
      expect(session.getActiveToolNames()).toContain("write");

      const writeTool = session.getToolByName("write")!;
      expect(writeTool).toBeDefined();

      // 写入工作区普通文件应被 OMP 原生 Plan Mode 写保护拒绝
      await expect(
        writeTool.execute("call-ws", { path: "blocked.txt", content: "should fail" }),
      ).rejects.toThrow(/plan mode|local:\/\//i);

      // 写入当前计划 local:// 文件必须成功
      await writeTool.execute("call-plan", {
        path: entered.planFilePath!,
        content: "# 重构方案\n\n## 1. 目标\n通过适配器真实写盘验证。\n",
      });

      // 3) 调用原生 propose 工具并触发轮次边界，验证发出 plan_review_requested
      const proposeTool = session.getToolByName("propose")!;
      expect(proposeTool).toBeDefined();
      await proposeTool.execute("call-propose", { title: "重构方案" });
      await bridge.onTurnSettled();

      const reviewEvent = events.find((e) => e.type === "plan_review_requested");
      expect(reviewEvent?.planReview?.title).toBe("重构方案");
      expect(reviewEvent?.planReview?.planContent).toContain("通过适配器真实写盘验证");

      // 4) 退出计划模式：propose 重新从活跃工具隐藏，恢复普通写盘权限
      const exited = await bridge.orchestrator.exit();
      expect(exited.status).toBe("inactive");
      expect(session.getActiveToolNames()).not.toContain("propose");
      await writeTool.execute("call-ws-ok", { path: "allowed.txt", content: "ok" });
      expect(await fs.readFile(path.join(cwd, "allowed.txt"), "utf-8")).toBe("ok");

      bridge.dispose();
    } finally {
      await session?.dispose();
      authStorage?.close();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 30_000);
});
