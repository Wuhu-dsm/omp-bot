/** 真实 OMP 19.7.1 createAgentSession 集成验证：propose 准入、Plan Mode 写保护与退出恢复。 */
import { describe, expect } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createAgentSession, SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { formatModelStringWithRouting, resolveRoutedModelSelector } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { readPrePlanJournalData } from "@oh-my-pi/pi-coding-agent/plan-mode/journal";
import { parseConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import type { EventBody } from "@omp-bot/protocol";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { attachAdapterPlanHost, type AdapterPlanHost } from "./plan-port.ts";
import { admittedBuiltinTools, validateToolCatalog } from "./tool-policy.ts";

describe("OMP 19.7.1 Plan Mode 适配器集成测试", () => {
  const scenario = isolatedSession(import.meta.path);
  scenario("计划只读", "无原模型时只写计划路径，精确准入 propose、拦阻工作区写入、退出后隐藏 propose", async root => {
    const cwd = path.join(root, "ws");
    const agentDir = path.join(root, "agent");
    await fs.mkdir(cwd, { recursive: true });
    await fs.mkdir(agentDir, { recursive: true });

    let session: AgentSession | undefined;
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
        modelPattern: "unavailable/no-model", deferInteractiveStartupWork: true,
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
      expect(entered.previousModel).toBeUndefined();
      expect(session.sessionManager.buildSessionContext().modeData).toEqual({ planFilePath: entered.planFilePath });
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
    }
  });

  scenario("计划重开", "同模型仅切思考档，手动改选后重开仍能恢复原固定路由和思考档", async root => {
    const fx = await planFixture(root);
    const identity = "openrouter/reasoner@deepinfra";
    const original = resolveRoutedModelSelector(fx.registry, identity)!.model;
    const file = fx.manager.getSessionFile()!;
    try {
      const { session, bridge } = await fx.open(original);
      const high = parseConfiguredThinkingLevel("high");
      session.setThinkingLevel(high);
      const defaultRole = session.settings.getModelRole("default");
      session.settings.setModelRole("plan", `${identity}:low`);
      const changes = () => fx.manager.getBranch().filter(entry => entry.type === "model_change");
      const baseline = changes();
      const entered = await bridge.orchestrator.enter({ planFilePath: "local://pinned.md" });
      expect(entered).toMatchObject({ planModelActive: true, previousModel: { thinkingLevel: "high" } });
      expect(session.configuredThinkingLevel()).toBe(parseConfiguredThinkingLevel("low"));
      expect(changes()).toEqual(baseline);
      const data = fx.manager.buildSessionContext().modeData;
      expect(data?.planFilePath).toBe("local://pinned.md");
      expect(readPrePlanJournalData(data)).toEqual({ identity, thinkingLevel: high });

      await session.setModelTemporary(fx.registry.find("openrouter", "manual")!);
      bridge.orchestrator.onManualModelOverride({ provider: "openrouter", modelId: "manual" });
      expect(bridge.orchestrator.getSnapshot().planModelActive).toBeUndefined();
      await fx.manager.ensureOnDisk();
      await fx.manager.flush();
      const reopened = await fx.reopen(file);
      await reopened.bridge.orchestrator.reconcileFromHistory();
      expect(reopened.session.model?.id).toBe("manual");
      expect(reopened.bridge.orchestrator.getSnapshot()).toMatchObject({
        status: "planning", planFilePath: "local://pinned.md", previousModel: entered.previousModel,
      });
      await reopened.bridge.orchestrator.exit();
      expect(formatModelStringWithRouting(reopened.session.model!)).toBe(identity);
      expect(reopened.session.configuredThinkingLevel()).toBe(high);
      expect(reopened.session.settings.getModelRole("default")).toBe(defaultRole);
      expect(fx.manager.getBranch().flatMap(entry => entry.type === "mode_change" ? [entry.mode] : [])).toEqual(["plan", "none"]);
    } finally { await fx.close(); }
  });

  scenario("计划延迟切模", "真实流中选定角色，回合结束前撤销其凭据，不切换、不新增模型日志", async root => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const endpoint = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 404 });
      started.resolve();
      await release.promise;
      const chunk = { id: "answer", model: "manual", created: 1, object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { role: "assistant", content: "完成" }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
    } });
    const fx = await planFixture(root, endpoint.url.origin);
    try {
      const { session, bridge } = await fx.open(fx.registry.find("openrouter", "manual")!);
      fx.auth.keys.setRuntime("openai", "local-withdrawn-for-plan");
      session.settings.setModelRole("plan", "openai/gpt-4o");
      const changes = () => fx.manager.getBranch().filter(entry => entry.type === "model_change");
      const before = changes();
      const prompt = session.prompt("请稍后完成");
      await Promise.race([started.promise, prompt.then(() => { throw new Error("没有进入回环请求"); })]);
      const entered = await bridge.orchestrator.enter();
      expect(entered.planModel?.modelId).toBe("gpt-4o");
      expect(entered.planModelActive).toBeUndefined();
      fx.auth.keys.removeRuntime("openai");
      release.resolve();
      await prompt;
      await bridge.onTurnSettled();
      expect(session.model?.id).toBe("manual");
      expect(changes()).toEqual(before);
      expect(bridge.orchestrator.getSnapshot().planModelActive).toBeUndefined();
      const notices = fx.events.filter(event => event.type === "notice").map(event => event.message);
      expect(notices).toContain("切换 @plan 临时模型失败，继续使用当前模型：模型 openai/gpt-4o 未配置鉴权或凭证已失效，请检查供应商设置后重试");
      expect(JSON.stringify(fx.events)).not.toMatch(/No API key|local-withdrawn-for-plan|Error:/);
    } finally {
      release.resolve();
      await endpoint.stop(true);
      await fx.close();
    }
  });
});

/** 离线注册表、真实 JSONL 与受限工具，重开时不传入模型覆盖日志。 */
async function planFixture(root: string, endpoint = "http://127.0.0.1:1") {
  const cwd = path.join(root, "ws");
  const agentDir = path.join(root, "agent");
  const modelsPath = path.join(agentDir, "models.json");
  await Promise.all([fs.mkdir(cwd), fs.mkdir(agentDir, { recursive: true })]);
  await Bun.write(modelsPath, JSON.stringify({ providers: { openrouter: {
    api: "openai-completions", baseUrl: `${endpoint}/v1`, apiKey: "local-plan-only",
    models: ["reasoner", "manual"].map(id => ({
      id, name: id, reasoning: true, contextWindow: 64_000, maxTokens: 4096,
      thinking: { mode: "effort", efforts: ["low", "high"], defaultLevel: "high" },
      compat: { supportsReasoningEffort: true, reasoningEffortMap: { low: "low", high: "high" } },
    })),
  } } }));
  const auth = await AuthStorage.create(path.join(agentDir, "auth.db"));
  const registry = new ModelRegistry(auth, modelsPath);
  await registry.refresh("offline");
  const settings = await Settings.init({ cwd, agentDir, inMemory: true });
  let manager = SessionManager.create(cwd, root);
  const events: EventBody[] = [];
  let active: AgentSession | undefined;
  let host: AdapterPlanHost | undefined;
  const open = async (model?: AgentSession["model"]) => {
    const { session } = await createAgentSession({
      cwd, agentDir, settings, authStorage: auth, modelRegistry: registry, sessionManager: manager, model,
      autoTitle: false, toolNames: admittedBuiltinTools(true, true), restrictToolNames: true,
      allowedSpecialTools: ["propose"], enableMCP: false, enableLsp: false, disableExtensionDiscovery: true,
      skills: [], contextFiles: [], promptTemplates: [], slashCommands: [],
    });
    active = session;
    const bridge = attachAdapterPlanHost({
      session, modelRegistry: registry, emit: event => events.push(event), rebindTools: async () => {},
      dispatchTurn: async () => { throw new Error("切模不应派发执行轮"); },
    });
    host = bridge;
    return { session, bridge };
  };
  const dispose = async () => {
    host?.dispose();
    await active?.dispose();
    await manager.close();
  };
  return {
    open, auth, registry, events, get manager() { return manager; },
    async reopen(file: string) {
      await dispose();
      manager = await SessionManager.open(file, root, undefined, { throwIfMissing: true, suppressBreadcrumb: true });
      return open();
    },
    async close() { try { await dispose(); } finally { auth.close(); } },
  };
}
