/** 计划模式编排层与模式互斥守卫纯单测（零 @oh-my-pi/* 依赖）。 */
import { describe, expect, test } from "bun:test";
import type { EventBody, PlanModelRef, PlanReviewTierOption } from "@omp-bot/protocol";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { PlanModeOrchestrator } from "../orchestrator/plan-mode.ts";
import type {
  PlanCompactionOutcome,
  PlanHistoryMode,
  PlanPreModelSnapshot,
  PlanRoleTransition,
  PlanSessionPort,
  PlanToolPresentation,
} from "../orchestrator/ports.ts";

const DEFAULT_MODEL: PlanPreModelSnapshot = {
  ref: { provider: "openai", modelId: "gpt-4.1", modelName: "GPT-4.1", thinkingLevel: "medium" },
  identity: "openai/gpt-4.1",
};
const PLAN_MODEL: PlanModelRef = {
  provider: "anthropic",
  modelId: "claude-opus-4",
  modelName: "Claude Opus 4",
  thinkingLevel: "high",
};

interface MockHarness {
  /** 被测编排器。 */ orchestrator: PlanModeOrchestrator;
  /** 模式互斥守卫。 */ guard: WorkflowModeGuard;
  /** 记录的协议事件流。 */ events: EventBody[];
  /** 模拟可变状态。 */ state: {
    streaming: boolean;
    currentModel: PlanPreModelSnapshot | undefined;
    roleTransition: PlanRoleTransition;
    tiers: PlanReviewTierOption[];
    defaultTierIndex: number;
    keepMeasure: { usage?: string; disabledReason?: string };
    compactionOutcome: PlanCompactionOutcome;
    historyMode: PlanHistoryMode | undefined;
    files: Map<string, string>;
    saved: Array<{ title: string; content: string; targetPath?: string }>;
    activatedTools: string[][];
    restoredCalls: Array<{ previous: PlanToolPresentation; ensureRead?: boolean }>;
    appliedModels: PlanModelRef[];
    restoredModels: PlanPreModelSnapshot[];
    steeredCount: number;
    abortedCount: number;
    resetAllowed: boolean;
    dispatchedApproved: Array<{ planFilePath: string; planContent: string; contextPreserved: boolean }>;
    dispatchedRefine: string[];
    orderLog: string[];
  };
}

function createHarness(): MockHarness {
  const events: EventBody[] = [];
  const guard = new WorkflowModeGuard();
  const state: MockHarness["state"] = {
    streaming: false,
    currentModel: DEFAULT_MODEL,
    roleTransition: { kind: "none" },
    tiers: [],
    defaultTierIndex: 0,
    keepMeasure: { usage: "~12k / 200k" },
    compactionOutcome: "completed",
    historyMode: undefined,
    files: new Map([["local://PLAN.md", "# 初始方案\n\n## 1. 目标\n完成重构\n"]]),
    saved: [],
    activatedTools: [],
    restoredCalls: [],
    appliedModels: [],
    restoredModels: [],
    steeredCount: 0,
    abortedCount: 0,
    resetAllowed: true,
    dispatchedApproved: [],
    dispatchedRefine: [],
    orderLog: [],
  };

  const port: PlanSessionPort = {
    isStreaming: () => state.streaming,
    currentModel: () => state.currentModel,
    defaultPlanFilePath: async () => "local://PLAN.md",
    captureToolPresentation: () => ({ enabled: ["read", "edit", "bash"], mounted: [], registered: ["read", "edit", "write", "bash", "propose"] }),
    hasBuiltinWrite: () => true,
    setKernelPlanState: (next) => { state.orderLog.push(`kernel:${next?.enabled ? "on" : "off"}`); },
    activatePlanTools: async (tools) => { state.activatedTools.push(tools); state.orderLog.push("tools:plan"); },
    restoreTools: async (previous, ensureRead) => { state.restoredCalls.push({ previous, ensureRead }); state.orderLog.push(`tools:restore:${Boolean(ensureRead)}`); },
    steerPlanContext: async () => { state.steeredCount++; state.orderLog.push("steer"); },
    abortForExit: async (onAborted) => { state.abortedCount++; await onAborted(); },
    resolvePlanRoleTransition: async () => state.roleTransition,
    applyTemporaryModel: async (target) => { state.appliedModels.push(target); state.orderLog.push(`model:${target.modelId}`); },
    setTemporaryThinking: (level) => { state.orderLog.push(`thinking:${level}`); },
    restorePreviousModel: async (prev) => { state.restoredModels.push(prev); state.orderLog.push(`restoreModel:${prev.ref.modelId}`); },
    listExecutionTiers: () => ({ tiers: state.tiers, defaultIndex: state.defaultTierIndex }),
    measureKeepContext: () => state.keepMeasure,
    readPlanFile: async (p) => state.files.get(p) ?? null,
    writePlanFile: async (p, content) => { state.files.set(p, content); return Buffer.byteLength(content, "utf-8"); },
    savePlanFile: async (title, content, targetPath) => {
      state.saved.push({ title, content, targetPath });
      return { savedPath: targetPath ?? `/workspace/${title}.md`, bytes: Buffer.byteLength(content, "utf-8") };
    },
    autosaveApprovedPlan: async () => null,
    compactForPlan: async (_p, _m, onBeforeFlush) => {
      state.orderLog.push("compact:start");
      await onBeforeFlush(state.compactionOutcome);
      if (state.compactionOutcome === "completed") state.orderLog.push("compact:done");
      return state.compactionOutcome;
    },
    resetContextForPlan: async () => {
      if (!state.resetAllowed) return false;
      state.orderLog.push("resetContext");
      return true;
    },
    markPlanApprovedAndSent: async () => { state.orderLog.push("markApproved"); },
    appendPlan: () => { state.orderLog.push("plan"); },
    appendPlanExit: () => { state.orderLog.push("exit"); },
    readHistoryMode: () => state.historyMode,
    dispatchApprovedPlan: async (input) => { state.dispatchedApproved.push(input); state.orderLog.push("dispatchApproved"); },
    dispatchRefine: async (feedback) => { state.dispatchedRefine.push(feedback); state.orderLog.push("dispatchRefine"); },
  };

  return { orchestrator: new PlanModeOrchestrator(port, guard, (ev) => events.push(ev)), guard, events, state };
}

describe("WorkflowModeGuard 模式互斥守卫", () => {
  test("同模式可重入，异模式冲突被拒绝，释放后可切换", () => {
    const guard = new WorkflowModeGuard();
    expect(guard.active).toBe("none");
    guard.enter("plan");
    expect(() => guard.enter("plan")).not.toThrow();
    expect(() => guard.enter("vibe")).toThrow(/当前正处于计划模式/);
    guard.leave("vibe");
    expect(guard.active).toBe("plan");
    guard.leave("plan");
    expect(guard.active).toBe("none");
    guard.enter("vibe");
    expect(guard.active).toBe("vibe");
  });
});

describe("PlanModeOrchestrator 计划模式闭环", () => {
  test("空闲进入时启用 write 并开启内核计划态、立即切换 @plan 临时模型，退出时还原模型与工具", async () => {
    const h = createHarness();
    h.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: false };

    const entered = await h.orchestrator.enter();
    expect(entered.status).toBe("planning");
    expect(entered.planFilePath).toBe("local://PLAN.md");
    expect(entered.planModel?.modelId).toBe("claude-opus-4");
    expect(entered.planModelActive).toBe(true);
    expect(h.state.activatedTools[0]).toContain("write");
    expect(h.state.orderLog).toContain("kernel:on");
    expect(h.state.appliedModels).toEqual([PLAN_MODEL]);
    expect(h.orchestrator.isActive).toBe(true);

    const exited = await h.orchestrator.exit();
    expect(exited.status).toBe("inactive");
    expect(h.state.restoredModels).toEqual([DEFAULT_MODEL]);
    expect(h.state.restoredCalls.length).toBe(1);
    expect(h.guard.active).toBe("none");
  });

  test("流式输出期间进入计划模式时通过 steer 注入上下文并延迟 @plan 切模至轮次边界", async () => {
    const h = createHarness();
    h.state.streaming = true;
    h.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: true };

    const entered = await h.orchestrator.enter();
    expect(entered.planModel?.modelId).toBe("claude-opus-4");
    expect(entered.planModelActive).toBeUndefined();
    expect(h.state.steeredCount).toBe(1);
    expect(h.state.appliedModels).toEqual([]);

    h.state.streaming = false;
    await h.orchestrator.flushDeferredModelSwitch();
    expect(h.state.appliedModels).toEqual([PLAN_MODEL]);
    expect(h.orchestrator.getSnapshot().planModelActive).toBe(true);
  });

  test("@plan 不可用时发出中文提示但不阻塞进入计划模式", async () => {
    const h = createHarness();
    h.state.roleTransition = { kind: "none", warning: "计划模型 @plan 不可用，继续使用当前模型" };
    const snap = await h.orchestrator.enter();
    expect(snap.status).toBe("planning");
    expect(h.events.some((e) => e.type === "notice" && e.message?.includes("@plan"))).toBe(true);
  });

  test("propose 提案、源码回写、另存不关闭审阅、批注打回与幂等 reviewId 校验", async () => {
    const h = createHarness();
    await h.orchestrator.enter();
    await h.orchestrator.onProposalReady({ title: "重构索引方案", planFilePath: "local://PLAN.md" });

    const review = h.orchestrator.getSnapshot().review!;
    expect(review).toBeDefined();
    expect(review.title).toBe("重构索引方案");
    expect(h.events.some((e) => e.type === "plan_review_requested")).toBe(true);

    // 实时源码回写
    const updated = await h.orchestrator.updateDraft({ content: "# 修改后方案\n\n细节", reviewId: review.reviewId });
    expect(updated.bytes).toBeGreaterThan(0);
    expect(h.state.files.get("local://PLAN.md")).toBe("# 修改后方案\n\n细节");
    expect(h.orchestrator.getSnapshot().review?.planContent).toBe("# 修改后方案\n\n细节");

    // 另存保持审阅打开
    const saved = await h.orchestrator.save({ targetPath: "docs/out-plan.md" });
    expect(saved.savedPath).toBe("docs/out-plan.md");
    expect(h.orchestrator.getSnapshot().status).toBe("reviewing");
    expect(h.orchestrator.getSnapshot().review?.reviewId).toBe(review.reviewId);

    // 过期 reviewId 幂等拒绝
    const stale = await h.orchestrator.resolve({ reviewId: "wrong-id", choice: "execute" });
    expect(stale.accepted).toBe(false);
    expect(stale.dispatched).toBe(false);

    // 批注打回留在计划模式并回传最新编辑稿
    const refined = await h.orchestrator.resolve({
      reviewId: review.reviewId,
      choice: "refine",
      feedback: "请补充回滚方案",
      editedContent: "# 最终批注前版本",
    });
    expect(refined).toMatchObject({ accepted: true, dispatched: true });
    expect(h.orchestrator.getSnapshot().status).toBe("planning");
    expect(h.orchestrator.getSnapshot().review).toBeUndefined();
    expect(h.state.files.get("local://PLAN.md")).toBe("# 最终批注前版本");
    expect(h.state.dispatchedRefine).toEqual(["请补充回滚方案"]);
  });

  test("compact 压缩后切换执行模型；取消保留批准引用但不派发", async () => {
    const h = createHarness();
    h.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: false };
    h.state.tiers = [
      { role: "default", label: "默认", provider: "openai", modelId: "gpt-4.1", modelName: "GPT-4.1", contextUsage: "~20k / 200k" },
      { role: "slow", label: "深度", provider: "anthropic", modelId: "claude-opus-4", modelName: "Claude Opus 4", keepDisabledReason: "上下文超出窗口上限" },
    ];
    await h.orchestrator.enter();
    await h.orchestrator.onProposalReady({ title: "压缩执行方案", planFilePath: "local://PLAN.md" });
    const reviewId = h.orchestrator.getSnapshot().review!.reviewId;

    // 选中超出窗口的档位并尝试 keep 必须抛出中文拦截说明
    await expect(h.orchestrator.resolve({ reviewId, choice: "keep", tierIndex: 1 })).rejects.toThrow("上下文超出窗口上限");

    // 压缩被取消时记录已批准但不自动派发执行，并返回中文提示
    h.state.compactionOutcome = "cancelled";
    const cancelled = await h.orchestrator.resolve({ reviewId, choice: "compact", tierIndex: 0 });
    expect(cancelled.accepted).toBe(true);
    expect(cancelled.dispatched).toBe(false);
    expect(cancelled.notice).toContain("上下文压缩已取消");

    // 重新进入计划模式并验证压缩成功时先压缩再在 onBeforeFlush 切模并派发执行
    await h.orchestrator.enter();
    await h.orchestrator.onProposalReady({ title: "压缩执行方案二", planFilePath: "local://PLAN.md" });
    const reviewId2 = h.orchestrator.getSnapshot().review!.reviewId;
    h.state.compactionOutcome = "completed";
    h.state.orderLog.length = 0;
    const approved = await h.orchestrator.resolve({ reviewId: reviewId2, choice: "compact", tierIndex: 0 });
    expect(approved).toMatchObject({ accepted: true, dispatched: true });
    expect(h.orchestrator.getSnapshot().status).toBe("inactive");
    expect(h.state.orderLog.indexOf("compact:start")).toBeLessThan(h.state.orderLog.indexOf("model:gpt-4.1"));
    expect(h.state.orderLog.indexOf("model:gpt-4.1")).toBeLessThan(h.state.orderLog.indexOf("compact:done"));
    expect(h.state.orderLog.indexOf("tools:restore:true")).toBeLessThan(h.state.orderLog.indexOf("dispatchApproved"));
    expect(h.state.dispatchedApproved[0]?.contextPreserved).toBe(true);
  });

  test("压缩失败保留已批准的最新稿且恢复模型，不执行也不接受重复确认", async () => {
    const h = createHarness();
    h.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: false };
    h.state.compactionOutcome = "failed";
    await h.orchestrator.enter();
    const review = (await h.orchestrator.onProposalReady({ title: "失败回归", planFilePath: "local://PLAN.md" }))!;
    const request = { reviewId: review.reviewId, choice: "compact" as const, editedContent: "# 保留本次编辑" };
    const first = h.orchestrator.resolve(request);
    expect(await h.orchestrator.resolve(request)).toMatchObject({ accepted: false, dispatched: false });
    expect(await first).toMatchObject({
      accepted: true, dispatched: false, notice: expect.stringContaining("压缩失败"),
      plan: { status: "inactive", approvedPlanFilePath: review.planFilePath },
    });
    expect(h.state.files.get(review.planFilePath)).toBe(request.editedContent);
    expect(h.state.restoredModels).toEqual([DEFAULT_MODEL]);
    expect(h.state.dispatchedApproved).toEqual([]);
    expect(h.state.orderLog).not.toContain("markApproved");
    expect(await h.orchestrator.resolve(request)).toMatchObject({ accepted: false, dispatched: false });
  });

  test("execute 清空上下文调用 resetContextForPlan 并保留同会话计划目录", async () => {
    const h = createHarness();
    await h.orchestrator.enter();
    await h.orchestrator.onProposalReady({ title: "清空执行方案", planFilePath: "local://PLAN.md" });
    const reviewId = h.orchestrator.getSnapshot().review!.reviewId;

    h.state.resetAllowed = false;
    expect(await h.orchestrator.resolve({ reviewId, choice: "execute", editedContent: "# 忙态最新稿" })).toMatchObject({
      accepted: false, dispatched: false, plan: { status: "reviewing", review: { reviewId, planContent: "# 忙态最新稿" } },
    });
    expect(h.state.dispatchedApproved).toEqual([]);
    h.state.resetAllowed = true;
    const approved = await h.orchestrator.resolve({ reviewId, choice: "execute" });
    expect(approved).toMatchObject({ accepted: true, dispatched: true });
    expect(h.state.orderLog.indexOf("resetContext")).toBeLessThan(h.state.orderLog.indexOf("tools:restore:true"));
    expect(h.state.dispatchedApproved).toEqual([{ planFilePath: "local://PLAN.md", planContent: "# 忙态最新稿", contextPreserved: false }]);
    expect(h.orchestrator.getSnapshot().approvedPlanFilePath).toBe("local://PLAN.md");
  });

  test("reconcileFromHistory 从 mode_change 还原活跃计划模式与已批准路径", async () => {
    const h = createHarness();
    h.state.historyMode = { mode: "plan", planFilePath: "local://PLAN.md", previousModel: DEFAULT_MODEL };
    await h.orchestrator.reconcileFromHistory();
    const snap = h.orchestrator.getSnapshot();
    expect(snap.status).toBe("planning");
    expect(snap.planFilePath).toBe("local://PLAN.md");
    expect(h.guard.active).toBe("plan");
  });

  test("无原模型的历史不能把重开后的当前模型误认作原模型", async () => {
    const h = createHarness();
    h.state.historyMode = { mode: "plan", planFilePath: "local://PLAN.md" };
    await h.orchestrator.reconcileFromHistory();
    expect(h.orchestrator.getSnapshot().previousModel).toBeUndefined();
    await h.orchestrator.exit();
    expect(h.state.restoredModels).toEqual([]);
  });

  test("计划模式内手动切模会清除延迟 @plan 切换并更新 planModelActive，退出时仍还原进入前原模型", async () => {
    const h = createHarness();
    h.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: false };
    await h.orchestrator.enter();
    expect(h.orchestrator.getSnapshot().planModelActive).toBe(true);

    // 手动切回原模型或第三方模型：planModelActive 置空并推送 plan_state
    h.orchestrator.onManualModelOverride({ provider: "openai", modelId: "gpt-4.1" });
    expect(h.orchestrator.getSnapshot().planModelActive).toBeUndefined();
    expect(h.orchestrator.getSnapshot().previousModel?.modelId).toBe("gpt-4.1");

    // 切回 @plan 模型本身时恢复 planModelActive
    h.orchestrator.onManualModelOverride({ provider: "anthropic", modelId: "claude-opus-4" });
    expect(h.orchestrator.getSnapshot().planModelActive).toBe(true);

    // 退出时依然还原进入前原模型
    await h.orchestrator.exit();
    expect(h.state.restoredModels).toEqual([DEFAULT_MODEL]);

    // 流式进入后手动切模，flushDeferredModelSwitch 不得覆盖用户选择
    const h2 = createHarness();
    h2.state.streaming = true;
    h2.state.roleTransition = { kind: "apply", model: PLAN_MODEL, deferred: true };
    await h2.orchestrator.enter();
    h2.orchestrator.onManualModelOverride({ provider: "openai", modelId: "gpt-4.1" });
    h2.state.streaming = false;
    await h2.orchestrator.flushDeferredModelSwitch();
    expect(h2.state.appliedModels).toEqual([]);
  });
});
