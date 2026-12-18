/** Plan Mode 纯状态机与五动作闭环编排器（零上游 SDK 导入）。 */
import * as crypto from "node:crypto";
import type {
  EventBody, PlanModeSnapshot, PlanModelRef, PlanReviewOption, PlanReviewState,
  PlanReviewTierOption, SessionPlanEnterParams, SessionPlanReviewResolveParams,
  SessionPlanReviewResolveResult, SessionPlanSaveParams, SessionPlanSaveResult,
  SessionPlanUpdateDraftParams, SessionPlanUpdateDraftResult,
} from "@omp-bot/protocol";
import type { WorkflowModeGuard } from "./mode-guard.ts";
import type {
  PlanCompactionOutcome, PlanPreModelSnapshot, PlanProposalReceipt,
  PlanSessionPort, PlanToolPresentation,
} from "./ports.ts";

/** 构建当前审阅态五项原生动作的中文选项表。 */
function buildReviewOptions(keepDisabledReason?: string, contextUsage?: string): PlanReviewOption[] {
  return [
    { id: "compact", label: "压缩上下文并执行", disabled: false },
    { id: "execute", label: "清空上下文并执行", disabled: false },
    {
      id: "keep",
      label: contextUsage ? `保留上下文直接执行（${contextUsage}）` : "保留上下文直接执行",
      disabled: Boolean(keepDisabledReason),
      ...(keepDisabledReason ? { disabledReason: keepDisabledReason } : {}),
    },
    { id: "refine", label: "批注打回", disabled: false },
    { id: "save", label: "另存", disabled: false },
  ];
}

/** 负责计划模式进入/退出、@plan 临时切模延迟生效与 propose 审阅五动作闭环。 */
export class PlanModeOrchestrator {
  private readonly port: PlanSessionPort;
  private readonly guard: WorkflowModeGuard;
  private readonly emit: (event: EventBody) => void;
  private enabled = false;
  private hasEntered = false;
  private planFilePath?: string;
  private title?: string;
  private approvedPlanFilePath?: string;
  private previousTools?: PlanToolPresentation;
  private previousModel?: PlanPreModelSnapshot;
  private planModel?: PlanModelRef;
  private planModelActive = false;
  private pendingPlanSwitch?: PlanModelRef;
  private activeReview?: PlanReviewState;
  private activeTiers?: PlanReviewTierOption[];
  private editedContent?: string;
  private resolving = false;

  public constructor(port: PlanSessionPort, guard: WorkflowModeGuard, emit: (event: EventBody) => void) {
    this.port = port;
    this.guard = guard;
    this.emit = emit;
  }

  /** 是否处于计划模式或审阅未决态（用于阻止空闲自动休眠）。 */
  public get isActive(): boolean { return this.enabled || this.activeReview !== undefined || this.resolving; }

  /** 导出当前计划模式状态快照。 */
  public getSnapshot(): PlanModeSnapshot {
    return {
      status: this.activeReview ? "reviewing" : this.enabled ? "planning" : "inactive",
      ...(this.planFilePath ? { planFilePath: this.planFilePath } : {}),
      ...(this.title ? { title: this.title } : {}),
      ...(this.planModelActive ? { planModelActive: true } : {}),
      ...(this.planModel ? { planModel: this.planModel } : {}),
      ...(this.previousModel ? { previousModel: this.previousModel.ref } : {}),
      ...(this.approvedPlanFilePath ? { approvedPlanFilePath: this.approvedPlanFilePath } : {}),
      ...(this.activeReview ? { review: this.activeReview } : {}),
    };
  }

  /** 恢复已有持久化会话时，根据末尾 mode_change 重建计划模式或已批准计划引用。 */
  public async reconcileFromHistory(): Promise<void> {
    const history = this.port.readHistoryMode();
    if (!history) return;
    if (history.mode === "plan" || history.mode === "plan_paused") {
      await this.enterInternal({
        planFilePath: history.planFilePath, preserveRestoredModel: true,
        previousModelOverride: history.previousModel, recordJournal: false,
      });
    } else if (history.approvedPlanFilePath) {
      this.approvedPlanFilePath = history.approvedPlanFilePath;
    }
  }

  /** 进入只读计划模式，保存原工具与原模型状态，并按空闲/流式策略切换 @plan 临时模型。 */
  public async enter(params?: SessionPlanEnterParams): Promise<PlanModeSnapshot> {
    if (this.resolving) throw new Error("正在处理计划审阅，请等待本次操作结束");
    return this.enabled ? this.getSnapshot() : this.enterInternal({ planFilePath: params?.planFilePath, recordJournal: true });
  }

  /** 主动退出计划模式，关闭未决审阅并还原工具与原模型。 */
  public async exit(): Promise<PlanModeSnapshot> {
    if (this.resolving) throw new Error("正在处理计划审阅，请等待本次操作结束");
    if (!this.enabled && !this.activeReview) return this.getSnapshot();
    this.cancelActiveReview();
    if (this.port.isStreaming()) await this.port.abortForExit(() => this.tearDown());
    else await this.tearDown();
    const snapshot = this.getSnapshot();
    this.emit({ type: "plan_state", plan: snapshot });
    return snapshot;
  }

  /** 若进入计划模式时因流式输出延迟了 @plan 切模，在轮次边界补齐切换。 */
  public async flushDeferredModelSwitch(): Promise<void> {
    if (!this.enabled || !this.pendingPlanSwitch || this.port.isStreaming()) return;
    const target = this.pendingPlanSwitch;
    this.pendingPlanSwitch = undefined;
    await this.activatePlanModel(target);
    if (this.planModelActive) this.emit({ type: "plan_state", plan: this.getSnapshot() });
  }

  /** 用户在计划模式内手动临时切换模型后，同步清除待延迟切换并刷新 planModelActive 快照。 */
  public onManualModelOverride(target: Pick<PlanModelRef, "provider" | "modelId">): void {
    if (!this.enabled) return;
    this.pendingPlanSwitch = undefined;
    const matchesPlanRole = Boolean(
      this.planModel && this.planModel.provider === target.provider && this.planModel.modelId === target.modelId,
    );
    if (this.planModelActive === matchesPlanRole) return;
    this.planModelActive = matchesPlanRole;
    this.emit({ type: "plan_state", plan: this.getSnapshot() });
  }

  /** 收到模型 propose 提案回执后组装审阅快照并推往桌面端。 */
  public async onProposalReady(receipt: PlanProposalReceipt): Promise<PlanReviewState | null> {
    if (!this.enabled) return null;
    const content = await this.port.readPlanFile(receipt.planFilePath);
    if (!content?.trim()) return null;

    if (this.planFilePath !== receipt.planFilePath) {
      this.planFilePath = receipt.planFilePath;
      this.port.setKernelPlanState({ enabled: true, planFilePath: receipt.planFilePath, reentry: this.hasEntered });
      this.port.appendPlan(receipt.planFilePath, this.previousModel);
    }
    this.title = receipt.title;
    this.editedContent = undefined;

    const { tiers, defaultIndex } = this.port.listExecutionTiers(this.previousModel?.ref);
    const multiTier = tiers.length > 1;
    const selectedIndex = multiTier ? Math.max(0, Math.min(defaultIndex, tiers.length - 1)) : 0;
    const initialKeep = multiTier
      ? { usage: tiers[selectedIndex]?.contextUsage, disabledReason: tiers[selectedIndex]?.keepDisabledReason }
      : this.port.measureKeepContext(this.previousModel?.ref);

    const review: PlanReviewState = {
      reviewId: `plan-rev-${crypto.randomUUID()}`,
      title: receipt.title,
      planFilePath: receipt.planFilePath,
      planContent: content,
      options: buildReviewOptions(initialKeep.disabledReason, initialKeep.usage),
      ...(multiTier ? { tiers, selectedTierIndex: selectedIndex } : {}),
    };
    this.activeReview = review;
    this.activeTiers = multiTier ? tiers : undefined;
    this.emit({ type: "plan_review_requested", planReview: review });
    this.emit({ type: "plan_state", plan: this.getSnapshot() });
    return review;
  }

  /** 将用户在源码区修改的计划文本实时写回 local:// 草案。 */
  public async updateDraft(params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult> {
    const targetPath = this.activeReview?.planFilePath ?? this.planFilePath;
    if (!targetPath) throw new Error("当前会话没有活动中的计划草案");
    if (params.reviewId && this.activeReview && this.activeReview.reviewId !== params.reviewId) {
      throw new Error("计划审阅已更新，请重新查看最新草案");
    }
    const bytes = await this.port.writePlanFile(targetPath, params.content);
    this.editedContent = params.content;
    if (this.activeReview) {
      this.activeReview = { ...this.activeReview, planContent: params.content };
    }
    return { planFilePath: targetPath, bytes };
  }

  /** 将最新计划另存为本地文件，保存后保持审阅打开。 */
  public async save(params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult> {
    const targetPath = this.activeReview?.planFilePath ?? this.planFilePath ?? this.approvedPlanFilePath;
    if (!targetPath) throw new Error("当前没有可另存的计划文件");
    const content = params?.content ?? this.editedContent ?? this.activeReview?.planContent
      ?? await this.port.readPlanFile(targetPath);
    if (!content?.trim()) throw new Error("计划内容为空，无法另存");
    const title = this.activeReview?.title ?? this.title ?? "plan";
    return this.port.savePlanFile(title, content, params?.targetPath);
  }

  /** 结算用户对当前计划审阅的最终决策（compact / execute / keep / refine）。 */
  public async resolve(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult> {
    const review = this.activeReview;
    if (!review || review.reviewId !== params.reviewId || this.resolving) {
      return { accepted: false, plan: this.getSnapshot(), dispatched: false, notice: "当前计划审阅已关闭或已处理" };
    }
    this.resolving = true;
    try {
      const latestContent = params.editedContent ?? this.editedContent ?? await this.port.readPlanFile(review.planFilePath);
      if (!latestContent?.trim()) throw new Error(`未找到计划文件：${review.planFilePath}`);
      if (params.editedContent !== undefined) {
        await this.port.writePlanFile(review.planFilePath, params.editedContent);
        this.editedContent = params.editedContent;
        this.activeReview = { ...review, planContent: params.editedContent };
      }

      if (params.choice === "refine") {
        const feedback = params.feedback?.trim();
        if (!feedback) throw new Error("请填写需要调整的批注意见");
        this.activeReview = undefined;
        this.activeTiers = undefined;
        this.emit({ type: "plan_review_resolved", planReviewResolved: { reviewId: review.reviewId, choice: "refine" } });
        this.emit({ type: "plan_state", plan: this.getSnapshot() });
        await this.port.dispatchRefine(feedback, params.startedAt);
        return { accepted: true, plan: this.getSnapshot(), dispatched: true };
      }

      const pickedTier = this.activeTiers && params.tierIndex !== undefined ? this.activeTiers[params.tierIndex] : undefined;
      if (params.choice === "keep") {
        const reason = pickedTier
          ? pickedTier.keepDisabledReason
          : this.port.measureKeepContext(this.previousModel?.ref).disabledReason;
        if (reason) throw new Error(reason);
      }

      const targetModel: PlanModelRef | undefined = pickedTier
        ? { provider: pickedTier.provider, modelId: pickedTier.modelId, modelName: pickedTier.modelName, thinkingLevel: pickedTier.thinkingLevel }
        : undefined;
      const previousModel = this.previousModel;
      let modelNotice: string | undefined;
      const transitionExecutionModel = async (outcome?: PlanCompactionOutcome): Promise<void> => {
        try {
          if (targetModel && outcome !== "failed") await this.port.applyTemporaryModel(targetModel);
          else if (previousModel) await this.port.restorePreviousModel(previousModel);
        } catch {
          modelNotice = "未能切换或恢复执行模型，未自动执行；请检查模型设置后继续。";
        }
      };

      if (params.choice === "execute" && !await this.port.resetContextForPlan()) return {
        accepted: false, plan: this.getSnapshot(), dispatched: false, notice: "会话正在运行，未清空上下文；请在本轮结束后再次确认。",
      };
      this.activeReview = undefined;
      this.activeTiers = undefined;
      await this.tearDown(true);

      let compactOutcome: PlanCompactionOutcome | undefined;
      if (params.choice === "compact") {
        compactOutcome = await this.port.compactForPlan(review.planFilePath, targetModel ?? previousModel?.ref, transitionExecutionModel);
      } else await transitionExecutionModel();

      this.approvedPlanFilePath = review.planFilePath;
      this.port.appendPlanExit(review.planFilePath);
      await this.port.autosaveApprovedPlan(review.title, latestContent).catch(() => null);

      this.emit({
        type: "plan_review_resolved",
        planReviewResolved: { reviewId: review.reviewId, choice: params.choice, approvedPlanFilePath: review.planFilePath },
      });
      this.emit({ type: "plan_state", plan: this.getSnapshot() });

      const compactNotice = compactOutcome === "cancelled" ? "上下文压缩已取消"
        : compactOutcome === "failed" ? "上下文压缩失败" : undefined;
      if (compactNotice || modelNotice) return {
        accepted: true, plan: this.getSnapshot(), dispatched: false,
        notice: compactNotice
          ? `计划已批准，但${compactNotice}，未自动执行。${modelNotice ?? "可直接发送消息继续执行。"}`
          : modelNotice,
      };

      await this.port.markPlanApprovedAndSent(review.planFilePath, review.title);
      await this.port.dispatchApprovedPlan({
        planFilePath: review.planFilePath,
        planContent: latestContent,
        contextPreserved: params.choice !== "execute",
        startedAt: params.startedAt,
      });
      return { accepted: true, plan: this.getSnapshot(), dispatched: true };
    } finally {
      this.resolving = false;
      if (!this.enabled) this.guard.leave("plan");
    }
  }

  /** 会话销毁时重置全部内存态并释放互斥锁。 */
  public dispose(): void {
    this.enabled = false; this.activeReview = undefined; this.activeTiers = undefined;
    this.pendingPlanSwitch = undefined; this.previousTools = undefined; this.previousModel = undefined;
    this.planModel = undefined; this.planModelActive = false; this.editedContent = undefined;
    this.resolving = false; this.guard.leave("plan");
  }

  private async enterInternal(options: {
    planFilePath?: string; preserveRestoredModel?: boolean;
    previousModelOverride?: PlanPreModelSnapshot; recordJournal: boolean;
  }): Promise<PlanModeSnapshot> {
    this.guard.enter("plan");
    const planFilePath = options.planFilePath ?? await this.port.defaultPlanFilePath();
    const previousTools = this.port.captureToolPresentation();
    const planTools = [...new Set([
      ...previousTools.enabled.filter((name) => name !== "write"),
      ...(this.port.hasBuiltinWrite() ? ["write"] : []),
    ])];
    this.previousTools = previousTools;
    this.planFilePath = planFilePath;
    this.enabled = true;
    this.port.setKernelPlanState({ enabled: true, planFilePath, reentry: this.hasEntered });
    try {
      await this.port.activatePlanTools(planTools);
    } catch (error) {
      this.port.setKernelPlanState(undefined);
      this.enabled = false;
      this.previousTools = undefined;
      this.guard.leave("plan");
      throw error;
    }
    if (this.port.isStreaming()) await this.port.steerPlanContext();
    this.hasEntered = true;
    this.previousModel = options.preserveRestoredModel ? options.previousModelOverride : this.port.currentModel();
    if (!options.preserveRestoredModel) await this.applyPlanRoleModel();
    if (options.recordJournal) this.port.appendPlan(planFilePath, this.previousModel);
    const snapshot = this.getSnapshot();
    this.emit({ type: "plan_state", plan: snapshot });
    return snapshot;
  }

  private async applyPlanRoleModel(): Promise<void> {
    const decision = await this.port.resolvePlanRoleTransition(this.port.isStreaming());
    if (decision.kind === "none") {
      if (decision.warning) this.emit({ type: "notice", message: decision.warning });
      return;
    }
    this.planModel = decision.model;
    if (decision.kind === "thinking") {
      this.port.setTemporaryThinking(decision.thinkingLevel);
      this.planModelActive = true;
      return;
    }
    if (decision.deferred) {
      this.pendingPlanSwitch = decision.model;
      this.planModelActive = false;
      return;
    }
    await this.activatePlanModel(decision.model);
  }

  private async activatePlanModel(target: PlanModelRef): Promise<void> {
    try {
      await this.port.applyTemporaryModel(target);
      this.planModelActive = true;
    } catch (error) {
      this.planModelActive = false;
      const reason = error instanceof Error ? `：${error.message}` : "";
      this.emit({ type: "notice", message: `切换 @plan 临时模型失败，继续使用当前模型${reason}` });
    }
  }

  private async tearDown(approving = false): Promise<void> {
    if (!this.enabled) return;
    const prevTools = this.previousTools;
    const prevModel = this.previousModel;
    this.port.setKernelPlanState(undefined);
    try {
      if (prevTools) await this.port.restoreTools(prevTools, approving);
      if (prevModel && !approving) await this.port.restorePreviousModel(prevModel);
    } finally {
      this.enabled = false; this.pendingPlanSwitch = undefined; this.planModelActive = false;
      this.planModel = undefined; this.previousTools = undefined; this.previousModel = undefined;
      this.editedContent = undefined; this.planFilePath = undefined;
      if (!approving) {
        this.guard.leave("plan");
        this.port.appendPlanExit();
      }
    }
  }

  private cancelActiveReview(): void {
    if (!this.activeReview) return;
    const reviewId = this.activeReview.reviewId;
    this.activeReview = undefined;
    this.activeTiers = undefined;
    this.emit({ type: "plan_review_resolved", planReviewResolved: { reviewId } });
  }
}
