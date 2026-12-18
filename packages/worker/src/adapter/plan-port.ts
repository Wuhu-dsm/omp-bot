/** 将 OMP 19.7.1 原生 Plan Mode 能力适配为编排层零 SDK 依赖的窄端口。 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { CompactionCancelledError, ManualCompactionNoOpError } from "@oh-my-pi/pi-agent-core/compaction";
import type { Model } from "@oh-my-pi/pi-ai";
import type { AgentSession, ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import {
  formatModelStringWithRouting, getModelMatchPreferences, resolveAllowedModels, resolveModelRoleValue,
  resolveRoutedModelSelector, resolveSessionModelSelector,
} from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { cfgCycleOrder } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls";
import { humanizePlanTitle, type PlanApprovalDetails } from "@oh-my-pi/pi-coding-agent/plan-mode/approved-plan";
import { prePlanJournalData, readPrePlanJournalData } from "@oh-my-pi/pi-coding-agent/plan-mode/journal";
import { resolvePlanModelTransition } from "@oh-my-pi/pi-coding-agent/plan-mode/model-transition";
import { autosaveApprovedPlan, planSaveFileName } from "@oh-my-pi/pi-coding-agent/plan-mode/plan-autosave";
import { readPlanFile, resolvePlanFilePath } from "@oh-my-pi/pi-coding-agent/plan-mode/plan-files";
import planModeApprovedPrompt from "@oh-my-pi/pi-coding-agent/prompts/system/plan-mode-approved" with { type: "text" };
import planModeCompactInstructionsPrompt from "@oh-my-pi/pi-coding-agent/prompts/system/plan-mode-compact-instructions" with { type: "text" };
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import { parseConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import { isMCPToolName } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";
import { $env, prompt } from "@oh-my-pi/pi-utils";
import type { EventBody, PlanModelRef, PlanReviewTierOption } from "@omp-bot/protocol";
import { WorkflowModeGuard } from "../orchestrator/mode-guard.ts";
import { PlanModeOrchestrator } from "../orchestrator/plan-mode.ts";
import type {
  PlanCompactionOutcome, PlanHistoryMode, PlanPreModelSnapshot, PlanProposalReceipt,
  PlanRoleTransition, PlanSessionPort, PlanToolPresentation,
} from "../orchestrator/ports.ts";
import { localizeSdkError } from "./sdk-messages.ts";
import { redactSdkText } from "./session-events.ts";

/** 与 OMP InteractiveMode 一致的上下文保留禁用阈值（百分比）。 */
const KEEP_CONTEXT_THRESHOLD = 95;

const ROLE_LABELS: Readonly<Record<string, string>> = {
  default: "默认",
  slow: "深度",
  fast: "快速",
  smol: "轻量",
  plan: "规划",
};

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function toModelRef(model: Model, thinkingLevel?: unknown): PlanModelRef {
  const effort = typeof thinkingLevel === "string" ? parseConfiguredThinkingLevel(thinkingLevel) : undefined;
  return {
    provider: model.provider,
    modelId: model.id,
    modelName: model.name || model.id,
    ...(effort ? { thinkingLevel: effort } : {}),
  };
}

/** 构造桌面 Adapter 持有的计划编排会话句柄，聚合提案捕获与延迟结算钩子。 */
export interface AdapterPlanHost {
  /** 纯状态编排器实例。 */
  readonly orchestrator: PlanModeOrchestrator;
  /** 工具执行完毕钩子：propose 成功后静默终止本轮续写，防止触发计划收敛重推。 */
  onToolEnded(toolName: string, isError: boolean): void;
  /** 轮次结束后处理本轮捕获的 propose 提案或流式延迟切模。 */
  onTurnSettled(): Promise<void>;
  /** 取消当前审批专属压缩，不影响其他自动压缩。 */
  cancelReviewCompaction(): boolean;
  /** 释放句柄、清除提案回调与模式锁。 */
  dispose(): void;
}

/** 将活 AgentSession 接入 PlanModeOrchestrator 并绑定原生 propose 提案处理器。 */
export function attachAdapterPlanHost(options: {
  /** 底层活跃 SDK 会话。 */ session: AgentSession;
  /** 当前会话模型注册表。 */ modelRegistry: ModelRegistry;
  /** 工具变更后重新核验并绑定审批作用域。 */ rebindTools: () => Promise<void>;
  /** 协议事件推送函数。 */ emit: (event: EventBody) => void;
  /** 触发新的受管轮次（用于批注打回与批准执行）。 */ dispatchTurn: (message: string, startedAt?: number) => Promise<void>;
  /** 可选注入的会话级共享模式守卫（用于与 Precise / Goal 协同互斥）。 */ guard?: WorkflowModeGuard;
}): AdapterPlanHost {
  const { session, modelRegistry, rebindTools, emit, dispatchTurn } = options;
  const guard = options.guard ?? new WorkflowModeGuard();
  let pendingProposal: PlanProposalReceipt | undefined;
  let reviewCompaction: AbortController | undefined;

  const localOpts = () => ({
    localProtocolOptions: {
      getArtifactsDir: () => session.sessionManager.getArtifactsDir(),
      getSessionId: () => session.sessionManager.getSessionId?.() ?? null,
    },
    cwd: session.sessionManager.getCwd(),
  });

  const findModel = (ref: PlanModelRef): Model | undefined => modelRegistry.find(ref.provider, ref.modelId);

  // 角色切换与退出恢复不经过普通发送的错误出口，不向窗口透传 SDK 原始异常。
  const setTemporary = async (model: Model, thinkingLevel?: string) => {
    try {
      await session.setModelTemporary(model, parseConfiguredThinkingLevel(thinkingLevel));
    } catch (error) {
      const message = error instanceof Error ? redactSdkText(error.message, session) : "";
      const localized = localizeSdkError(message);
      throw new Error(localized !== message ? localized : "临时切换模型失败，请检查供应商设置");
    }
  };

  const measureKeep = (model: Model | undefined) => {
    const window = model?.contextWindow;
    const usage = typeof window === "number" ? session.getContextUsage({ contextWindow: window }) : session.getContextUsage();
    const text = usage ? `~${formatTokenCount(usage.tokens)} / ${formatTokenCount(usage.contextWindow)}` : undefined;
    const disabled = usage !== undefined && usage.percent > KEEP_CONTEXT_THRESHOLD;
    return {
      usage: text,
      disabledReason: disabled ? `当前规划上下文已超过 ${KEEP_CONTEXT_THRESHOLD}% 窗口上限，建议压缩或清空上下文` : undefined,
    };
  };

  const port: PlanSessionPort = {
    isStreaming: () => session.isStreaming,
    currentModel(): PlanPreModelSnapshot | undefined {
      const m = session.model;
      if (!m) return undefined;
      return {
        ref: toModelRef(m, session.configuredThinkingLevel()),
        identity: formatModelStringWithRouting(m),
      };
    },
    async defaultPlanFilePath(): Promise<string> {
      const existing = session.getPlanModeState()?.planFilePath;
      if (existing) return existing;
      return "local://PLAN.md";
    },
    captureToolPresentation(): PlanToolPresentation {
      return {
        enabled: session.getEnabledToolNames().filter((n) => !isMCPToolName(n)),
        mounted: session.getMountedToolCommandNames().filter((n) => !isMCPToolName(n)),
        registered: session.getAllToolNames(),
      };
    },
    hasBuiltinWrite: () => session.hasBuiltInTool("write"),
    setKernelPlanState(state) {
      if (state) {
        session.setPlanModeState({ enabled: true, planFilePath: state.planFilePath, workflow: "parallel", reentry: state.reentry });
        session.setPlanProposalHandler(async (title: string) => {
          const result = await session.preparePlanForReview(title);
          const details = result.details as PlanApprovalDetails | undefined;
          if (details?.planExists) {
            const raw = title.trim();
            pendingProposal = { title: raw || details.title, planFilePath: details.planFilePath };
          }
          return result;
        });
      } else {
        session.setPlanProposalHandler(null);
        session.setPlanModeState(undefined);
      }
    },
    async activatePlanTools(tools: string[]): Promise<void> {
      await session.setActiveToolsByName(tools);
      await rebindTools();
    },
    async restoreTools(previous: PlanToolPresentation, ensureRead = false): Promise<void> {
      const target = ensureRead && !previous.enabled.includes("read")
        ? [...previous.enabled, "read"] : previous.enabled;
      await session.restoreNonMCPToolPresentation(target, previous.mounted, previous.registered);
      await rebindTools();
    },
    async steerPlanContext(): Promise<void> {
      await session.sendPlanModeContext({ deliverAs: "steer" });
    },
    async abortForExit(onAborted: () => Promise<void>): Promise<void> {
      await session.withQueueDrainPaused(async () => {
        await session.abort({ reason: USER_INTERRUPT_LABEL });
        await onAborted();
      });
    },
    async resolvePlanRoleTransition(isStreaming: boolean): Promise<PlanRoleTransition> {
      const roleValue = session.settings.getModelRole("plan");
      if (!roleValue || roleValue.trim() === "" || roleValue.trim() === "default") return { kind: "none" };
      const prefs = getModelMatchPreferences(session.settings);
      const allowed = await resolveAllowedModels(modelRegistry, session.settings, prefs);
      const resolved = resolveModelRoleValue(roleValue, allowed, { settings: session.settings, matchPreferences: prefs });
      if (resolved.warning) return { kind: "none", warning: "计划模型 @plan 不可用，继续使用当前模型，请检查模型与供应商设置" };
      const decision = resolvePlanModelTransition(session.model, resolved, isStreaming);
      if (decision.kind === "none") return { kind: "none" };
      if (decision.kind === "thinking") {
        const effort = parseConfiguredThinkingLevel(decision.thinkingLevel);
        if (!effort || !session.model) return { kind: "none" };
        return { kind: "thinking", thinkingLevel: effort, model: toModelRef(session.model, effort) };
      }
      return { kind: "apply", model: toModelRef(decision.model, decision.thinkingLevel), deferred: decision.deferred };
    },
    async applyTemporaryModel(target: PlanModelRef): Promise<void> {
      const model = findModel(target);
      if (!model) throw new Error(`未找到目标模型：${target.provider}/${target.modelId}`);
      await setTemporary(model, target.thinkingLevel);
    },
    setTemporaryThinking(level: string): void {
      const parsed = parseConfiguredThinkingLevel(level);
      if (parsed) session.setThinkingLevel(parsed);
    },
    async restorePreviousModel(previous: PlanPreModelSnapshot): Promise<void> {
      if (session.model && formatModelStringWithRouting(session.model) === previous.identity) {
        const level = parseConfiguredThinkingLevel(previous.ref.thinkingLevel);
        if (level) session.setThinkingLevel(level);
        return;
      }
      // 必须从完整标识解析；裸 provider/id 会丢失聚合供应商的上游固定路由。
      const target = resolveRoutedModelSelector(modelRegistry, previous.identity);
      if (!target) throw new Error("原模型已不可用，请检查供应商设置");
      await setTemporary(target.model, previous.ref.thinkingLevel);
    },
    listExecutionTiers(fallbackModel?: PlanModelRef) {
      const cycle = session.getRoleModelCycle(cfgCycleOrder.get(session.settings));
      if (!cycle || cycle.models.length <= 1) return { tiers: [], defaultIndex: 0 };
      const tiers: PlanReviewTierOption[] = cycle.models.map((entry) => {
        const keep = measureKeep(entry.model);
        const effort = entry.explicitThinkingLevel && entry.thinkingLevel
          ? parseConfiguredThinkingLevel(entry.thinkingLevel) : undefined;
        return {
          role: entry.role,
          label: ROLE_LABELS[entry.role] ?? entry.role,
          provider: entry.model.provider,
          modelId: entry.model.id,
          modelName: entry.model.name || entry.model.id,
          ...(effort ? { thinkingLevel: effort } : {}),
          ...(keep.usage ? { contextUsage: keep.usage } : {}),
          ...(keep.disabledReason ? { keepDisabledReason: keep.disabledReason } : {}),
        };
      });
      const defIdx = cycle.models.findIndex((entry) => entry.role === "default");
      const fallbackIdx = fallbackModel
        ? cycle.models.findIndex((entry) => entry.model.provider === fallbackModel.provider && entry.model.id === fallbackModel.modelId)
        : -1;
      return { tiers, defaultIndex: defIdx >= 0 ? defIdx : fallbackIdx >= 0 ? fallbackIdx : cycle.currentIndex };
    },
    measureKeepContext(target?: PlanModelRef) {
      return measureKeep(target ? findModel(target) : session.model);
    },
    readPlanFile(planFilePath: string): Promise<string | null> {
      return readPlanFile(planFilePath, localOpts());
    },
    async writePlanFile(planFilePath: string, content: string): Promise<number> {
      const resolved = await InternalUrlRouter.instance().requireLocal(
        planFilePath, "write plan to", { localProtocolOptions: localOpts().localProtocolOptions }, { create: true },
      ).catch(() => resolvePlanFilePath(planFilePath, localOpts()));
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, content, "utf-8");
      return Buffer.byteLength(content, "utf-8");
    },
    async savePlanFile(title: string, content: string, targetPath?: string) {
      const dest = targetPath?.trim()
        ? path.resolve(session.sessionManager.getCwd(), targetPath.trim())
        : path.join(session.sessionManager.getCwd(), planSaveFileName(title));
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, content, "utf-8");
      return { savedPath: dest, bytes: Buffer.byteLength(content, "utf-8") };
    },
    autosaveApprovedPlan(title: string, content: string): Promise<string | null> {
      return autosaveApprovedPlan({ settings: session.settings, cwd: session.sessionManager.getCwd(), title, planContent: content });
    },
    async compactForPlan(planFilePath, targetModel, onBeforeFlush): Promise<PlanCompactionOutcome> {
      const cancellation = new AbortController();
      reviewCompaction = cancellation;
      let outcome: PlanCompactionOutcome = "completed";
      try {
        await session.withQueueDrainPaused(async () => {
          session.markPlanInternalAbortPending();
          try {
            session.setPlanReferencePath(planFilePath);
            await session.compact(undefined, {
              internalGuidance: prompt.render(planModeCompactInstructionsPrompt, { planFilePath }),
              readerModel: (targetModel && findModel(targetModel)) ?? session.model,
              suppressContinuation: true, signal: cancellation.signal,
            });
          } catch (error) {
            if (error instanceof CompactionCancelledError) outcome = "cancelled";
            else if (!(error instanceof ManualCompactionNoOpError)) outcome = "failed";
          } finally {
            session.clearPlanInternalAbortPending();
          }
          await onBeforeFlush(cancellation.signal.aborted ? "cancelled" : outcome);
        });
        return cancellation.signal.aborted ? "cancelled" : outcome;
      } finally {
        reviewCompaction = undefined;
      }
    },
    async resetContextForPlan(): Promise<boolean> {
      return (await session.resetSessionContext()) !== undefined;
    },
    async markPlanApprovedAndSent(planFilePath: string, title: string): Promise<void> {
      session.setPlanReferencePath(planFilePath);
      const seeded = humanizePlanTitle(title);
      if (!$env.PI_NO_TITLE && seeded && !session.sessionManager.getSessionName()) {
        await session.sessionManager.setSessionName(seeded, "auto");
      }
      session.markPlanReferenceSent();
    },
    appendPlan(planFilePath, previous) {
      session.sessionManager.appendModeChange("plan", {
        planFilePath,
        ...prePlanJournalData(previous && {
          identity: previous.identity, thinkingLevel: parseConfiguredThinkingLevel(previous.ref.thinkingLevel),
        }),
      });
    },
    appendPlanExit(approvedPlanFilePath) {
      if (approvedPlanFilePath) session.setPlanReferencePath(approvedPlanFilePath);
      session.sessionManager.appendModeChange("none", approvedPlanFilePath ? { approvedPlanFilePath } : undefined);
    },
    readHistoryMode(): PlanHistoryMode | undefined {
      const entries = session.sessionManager.getBranch();
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry?.type !== "mode_change") continue;
        const data = entry.data as Record<string, unknown> | undefined;
        if (entry.mode === "plan" || entry.mode === "plan_paused") {
          const pre = readPrePlanJournalData(data);
          const resolvedPre = pre ? resolveSessionModelSelector(modelRegistry, pre.identity) : undefined;
          return {
            mode: entry.mode,
            planFilePath: typeof data?.planFilePath === "string" ? data.planFilePath : undefined,
            ...(pre && resolvedPre?.model
              ? { previousModel: { ref: toModelRef(resolvedPre.model, pre.thinkingLevel), identity: pre.identity } }
              : {}),
          };
        }
        return {
          mode: "none",
          approvedPlanFilePath: typeof data?.approvedPlanFilePath === "string" ? data.approvedPlanFilePath : undefined,
        };
      }
      return undefined;
    },
    async dispatchApprovedPlan(input): Promise<void> {
      const planPrompt = prompt.render(planModeApprovedPrompt, {
        planFilePath: input.planFilePath,
        planContent: input.planContent,
        contextPreserved: input.contextPreserved,
        tools: session.getEnabledToolNames(),
      });
      await dispatchTurn(planPrompt, input.startedAt);
    },
    async dispatchRefine(feedback: string, startedAt?: number): Promise<void> {
      await dispatchTurn(feedback, startedAt);
    },
  };

  const orchestrator = new PlanModeOrchestrator(port, guard, emit);

  return {
    orchestrator,
    onToolEnded(toolName: string, isError: boolean): void {
      if (isError || toolName !== "propose" || !pendingProposal || !session.isStreaming) return;
      // 对齐 OMP InteractiveMode.#abortPlanApprovalTurnSilently，阻止 propose 后多余续写与收敛重推。
      session.markPlanInternalAbortPending();
      void session.abort().catch(() => {}).finally(() => session.clearPlanInternalAbortPending());
    },
    async onTurnSettled(): Promise<void> {
      await orchestrator.flushDeferredModelSwitch();
      if (pendingProposal) {
        const receipt = pendingProposal;
        pendingProposal = undefined;
        await orchestrator.onProposalReady(receipt);
      }
    },
    cancelReviewCompaction(): boolean {
      if (!reviewCompaction || reviewCompaction.signal.aborted) return false;
      reviewCompaction.abort();
      return true;
    },
    dispose(): void {
      reviewCompaction?.abort();
      pendingProposal = undefined;
      session.setPlanProposalHandler(null);
      orchestrator.dispose();
    },
  };
}
