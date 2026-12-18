import * as crypto from "node:crypto";
import { AgentBusyError } from "@oh-my-pi/pi-agent-core";
import { applyOptions, capabilityNotice, modelSummary, resolveOptions } from "./model-options.ts";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { cloneLiveBranch, DesktopRecording } from "./desktop-history.ts";
import { DesktopStream } from "./desktop-stream.ts";
import { LocalShell } from "./local-shell.ts";
import { planDelivery, steerDelivery } from "./input-delivery.ts";
import { prepareInput } from "./input-media.ts";
import type { ReadContextPreview } from "./context-preview.ts";
import { VERSION as OMP_VERSION, type AgentSession, type ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { openDesktopSession } from "./session-bootstrap.ts";
import { SessionRuntime } from "./session-runtime.ts";
import { SessionModels } from "./session-models.ts";
import { targetEntryId } from "./session-entry-target.ts";
import { assertEditIdle, SessionEdit } from "./session-edit.ts";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import type {
  ComputerPreferences, ContextPreviewPage, EventBody, GoalModeSnapshot, ModelOptions, ModelSummary,
  PauseModeSnapshot, PlanModeSnapshot, PreciseModeSnapshot, RuntimeSleepIfIdleResult, ScheduleSnapshot,
  ServiceDirectory, ServiceItem, ServiceStopResult, SessionCancelJobParams, SessionCancelJobResult,
  SessionCapabilitiesSnapshot, SessionCloneBranchParams, SessionCloneBranchResult, SessionGoalActionParams,
  SessionInitParams, SessionInspectJobParams, SessionJobInspectionResult, SessionJobsListResult,
  SessionListJobsParams, SessionPauseSetParams, SessionPlanEnterParams, SessionPlanReviewResolveParams,
  SessionPlanReviewResolveResult, SessionPlanSaveParams, SessionPlanSaveResult, SessionPlanUpdateDraftParams,
  SessionPlanUpdateDraftResult, SessionPreciseToggleParams, SessionPromptParams, SessionReadServiceLogsParams,
  SessionReadServiceLogsResult, SessionScheduleAddParams, SessionScheduleAddResult, SessionScheduleCancelParams,
  SessionScheduleCancelResult, SessionScheduleRunNowParams, SessionScheduleRunNowResult, SessionStateSnapshot,
  SubagentCommand, TerminalKillParams, TerminalResizeParams, TerminalWriteParams,
} from "@omp-bot/protocol";
import { probeNativeRuntime } from "./native-check.ts";
import { attachSessionWorkflowHosts, type SessionWorkflowHosts } from "./session-hosts.ts";
import { EditResultUnknown, type AdapterConfig, type SdkSessionController } from "./sdk-types.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";
import { assistantError, redactSdkText } from "./session-events.ts";
import { localizeSdkError } from "./sdk-messages.ts";
import type { SessionToolPolicy } from "./session-tools.ts";
import { cancelSessionJob, evaluateSleepIfIdle, inspectSessionJob, listSessionJobs, readCapabilitiesSnapshot, readJobsSummary } from "./session-diagnostics.ts";
import { listProjectServices, readProjectServiceLogs, stopProjectService } from "./project-services.ts";
import { bindUsageFallbackConfirmer } from "./usage-fallback.ts";
import { reloadSessionAdvisors } from "./session-advisor-settings.ts";
import { hasAdvisorWork } from "./advisor-activity.ts";
import { promptWithoutScheduleScope, type SchedulePrompt, workflowPromptDispatch } from "./schedule-prompt.ts";
/** 返回当前绑定的 @oh-my-pi/pi-coding-agent 版本号。 */
export function getOmpVersion(): string { return OMP_VERSION; }
export { probeNativeRuntime };

/** 仅 adapter/ 直接接触上游 SDK，集中处理版本升级影响。 */
export class OmpSdkAdapter implements SdkSessionController {
  private session: AgentSession | null = null;
  private sessionInstanceId: string | null = null;
  private readonly models = new SessionModels();
  private readonly shell = new LocalShell();
  private eventCount = 0;
  private toolPolicy: SessionToolPolicy | undefined;
  private runtime?: SessionRuntime;
  private ui?: ExtensionUIContext;
  private events?: DesktopStream;
  private readContext?: ReadContextPreview;
  private edit?: SessionEdit;
  private writeProtected = false;
  private migratedUsers?: SessionStateSnapshot["migratedUsers"];
  private primary: Promise<void> | undefined;
  private generation = 0;
  private stopping: Promise<void> | undefined;
  private requested: ModelOptions = {};
  private hosts?: SessionWorkflowHosts;

  public constructor(private readonly config: AdapterConfig) {
    // 一个 Worker 只服务一个配置根；SDK 分叉重算目录、缓存与制品也必须使用这一路径。
    if (config.agentDir && getAgentDir() !== config.agentDir) setAgentDir(config.agentDir);
  }

  /** 建立独立的 SDK 实例，绑定审批、作业、服务及协议事件。 */
  public async initSession(params: SessionInitParams): Promise<SessionStateSnapshot> {
    if (this.primary || this.events?.active || this.stopping || this.shell.active) throw new Error("请先停止运行中的会话");
    if (this.session) await this.dispose();
    const { created, session, toolPolicy, modelRegistry, migratedUsers, unavailableModel } =
      await openDesktopSession(this.config, params);
    const sendUi = async (request: Parameters<AdapterConfig["onUiRequest"]>[0], signal?: AbortSignal) => {
      if (!request.fireAndForget && ((!this.primary && !this.events?.advisorContinuation) || this.session !== session || this.stopping ||
          this.edit && !await this.edit.canInteract())) return { cancelled: true };
      const recording = this.events?.recording;
      const response = await this.config.onUiRequest(request, signal);
      recording?.answered(request, response);
      return response;
    };
    const sanitize = (text: string) => redactSdkText(text, session);
    const ui = createProtocolUiContext(sendUi, sanitize);
    created.setToolUIContext(ui, true);
    bindUsageFallbackConfirmer(session, sendUi, sanitize, () => { void this.abort(); });
    const runtime = new SessionRuntime(session, this.emit);
    try {
      if (this.config.requireS2 && !created.subagentEventBus) throw new Error("内核未提供委派事件通道");
      await toolPolicy.apply(this.config.requireS2 ? "always-ask-cached" : "yolo", true);
      this.events = new DesktopStream(session, runtime, this.config.requireS2 ? created.subagentEventBus : undefined,
        this.emit, event => this.edit ? this.edit.forward(event) : this.emit(event), toolPolicy.computerTrace);
      await toolPolicy.bind(session, ui, true, event => this.events?.observeNested(event));
    } catch (error) {
      this.events?.dispose();
      this.events = undefined;
      toolPolicy.dispose();
      try { await runtime.close(); }
      finally { await session.dispose(); }
      throw error;
    }
    this.runtime = runtime;
    this.ui = ui;
    this.models.open(session, modelRegistry, unavailableModel);
    this.session = session;
    this.writeProtected = false;
    this.migratedUsers = migratedUsers;
    this.sessionInstanceId = `si-${crypto.randomUUID()}`;
    this.toolPolicy = toolPolicy;
    this.requested = {};
    this.eventCount = 0;
    if (this.config.requireS2) {
      this.hosts = await attachSessionWorkflowHosts({
        session, modelRegistry, events: this.events!, emit: this.emit,
        rebindTools: () => toolPolicy.bind(session, ui, false),
        ...workflowPromptDispatch(session, () => toolPolicy.mode, this.runPrompt.bind(this),
          this.emit, this.config.onUiRequest.bind(this.config), () => !this.primary),
      });
    }
    return migratedUsers ? { ...this.getState(), migratedUsers } : this.getState();
  }

  private readonly emit = (event: EventBody): void => {
    if (event.type === "edit_committed") this.readContext = undefined;
    this.eventCount++;
    this.config.onEvent(event);
    if (event.type === "tool_end") this.hosts?.plan.onToolEnded(event.toolName ?? "", event.isError === true);
  };
  /** 应用真实模型和工具设置，再让 SDK 决定直接运行或队列投递。 */
  public prompt(params: SessionPromptParams): Promise<boolean> { return this.runPrompt(params, false); }
  private async runPrompt(params: SessionPromptParams, synthetic: boolean, attachmentsPrepared?: () => void, schedule?: SchedulePrompt): Promise<boolean> {
    schedule?.check();
    if (schedule && (this.stopping || this.shell.active || this.primary && (!this.events?.active || this.edit))) throw new AgentBusyError();
    if (!synthetic && !schedule) this.hosts?.workflow.orchestrator.onUserPromptSubmitted();
    const { editTarget } = params;
    if (this.writeProtected) throw new EditResultUnknown();
    if (this.edit && !this.edit.committed) throw new Error("正在改发，请稍后发送");
    if (editTarget !== undefined && this.primary) throw new Error("会话正在运行，不能编辑并重发");
    if (this.shell.active) throw new Error("本地命令正在运行");
    if (params.localBash !== undefined) {
      if (!this.config.requireS2 || !this.session) throw new Error("当前会话未开启本地命令");
      if (this.primary || this.events?.active || this.stopping) throw new Error("请先停止当前任务");
      return this.shell.run(this.session, params, this.emit);
    }
    // 普通新轮可以等待上一轮落盘；改发只能立即独占空闲会话。
    const generation = this.generation;
    const steer = this.config.requireS2 && !synthetic && !schedule && editTarget === undefined && params.streamingBehavior === "steer"
      ? steerDelivery(() => this.events?.steerTarget(params.steerTurnId), () => generation === this.generation && !this.stopping) : undefined;
    while (this.primary && !this.events?.active) await this.primary;
    if (this.writeProtected) throw new EditResultUnknown();
    if (generation !== this.generation) return false;
    const { session, models, toolPolicy, runtime, ui } = this;
    const modelRegistry = models.registry;
    if (!session || !modelRegistry || !toolPolicy || !runtime || !ui) throw new Error("会话尚未初始化");
    if (this.stopping) throw new Error("会话正在停止，请稍后发送");
    const { provider, modelId, thinkingLevel, modelSpeed, streamingBehavior } = params;
    const planSnap = this.hosts?.plan.orchestrator.getSnapshot();
    const planActive = Boolean(planSnap && planSnap.status !== "inactive");
    const { wantsModel, queued, permission } = planDelivery(params, session, toolPolicy, this.requested,
      !!this.config.requireS2, !!this.events?.active, runtime.history.writing);
    const edit = editTarget === undefined ? undefined : new SessionEdit(session, targetEntryId(editTarget, this.migratedUsers), this.emit);
    const primary = queued ? undefined : Promise.withResolvers<void>();
    if (primary) {
      this.primary = primary.promise;
      this.edit = edit;
      if (!edit) runtime.begin(params.startedAt !== undefined);
    }
    try {
      if (!queued) {
        const model = await models.resolve(session, modelRegistry, provider, modelId);
        if (generation !== this.generation) return false;
        const selection: ModelOptions = { thinkingLevel: wantsModel ? thinkingLevel : thinkingLevel ?? this.requested.thinkingLevel,
          modelSpeed: wantsModel ? modelSpeed : modelSpeed ?? this.requested.modelSpeed };
        const next = resolveOptions(model, selection, modelRegistry.modelsDbPath);
        selection.thinkingLevel = next.level;
        selection.modelSpeed = next.modelSpeed;
        const switched = await models.apply(session, model, planActive);
        if (generation !== this.generation) return false;
        const noticeText = [next.fallbackNotice, applyOptions(session, next, this.requested, switched)].filter(Boolean).join("；");
        if (noticeText) this.emit({ type: "notice", message: noticeText, modelUpdate: modelSummary(model, session.settings, modelRegistry.modelsDbPath) });
        this.requested = selection;
        if (planActive && switched) this.hosts?.plan.orchestrator.onManualModelOverride({ provider: model.provider, modelId: model.id });
        await toolPolicy.apply(permission);
        if (generation !== this.generation) return false;
      }
      await toolPolicy.bind(session, ui, !queued);
      steer?.check();
      if (generation !== this.generation) return false;
      const prepared = params.attachments?.length || params.imagePositions !== undefined ? await prepareInput(session, params) : undefined;
      attachmentsPrepared?.(); // 至此内核不再读取窗口的媒体快照，模型答复可继续异步执行。
      if (!steer && generation !== this.generation) return false;
      if (!steer && queued && prepared && !this.events?.active) throw new Error("本轮已结束，请重新发送附件");
      if (edit) {
        const recheck = () => {
          if (generation !== this.generation) throw new Error("改发已停止");
          assertEditIdle(session, Boolean(this.events?.active || this.stopping), runtime.history.writing);
        };
        recheck();
        await edit.navigate(recheck, params.message, params.editImageOffsets);
        if (generation !== this.generation) return false;
        this.events!.advisors.branchChanged();
        runtime.begin(params.startedAt !== undefined);
      }
      if (!queued) {
        const turnId = this.events!.begin(params.startedAt !== undefined);
        await this.events!.ready();
        if (generation !== this.generation) return false;
        if (params.startedAt !== undefined) {
          const { provider, id } = session.model!;
          this.events!.recording = new DesktopRecording(session, params.startedAt, permission, { provider, id, ...this.requested }, turnId);
        }
      }
      const previous = queued ? undefined : session.getLastAssistantMessage();
      const input = edit?.promptInput() ?? prepared;
      const ticket = this.events?.recording?.submit(input?.receipts, queued);
      const text = input?.message ?? params.message;
      const options = {
        onPromptQueued: ticket?.queued,
        onPromptAdmitted: schedule ? () => this.hosts?.workflow.orchestrator.onUserPromptSubmitted() : undefined,
        streamingBehavior,
        throwOnDrop: true,
        // 文本输入不会隐式触发本地扩展命令或改变工作台授权。
        runCommands: false,
        expandPromptTemplates: edit ? false : undefined,
        ...(synthetic ? { synthetic: true } : {}),
        ...input?.options,
      };
      const forwarded = await (schedule ? schedule.prompt(text, options, queued, this.events!)
        : steer ? steer.prompt(options, native => promptWithoutScheduleScope(session, text, native),
          error => this.emit({ type: "notice", message: `插话已入队，后续处理出错：${redactSdkText(String(error), session)}` }))
        : promptWithoutScheduleScope(session, text, options)).catch(error => { ticket?.cancel(); throw error; });
      if (!forwarded && !edit) return true;
      if (queued || generation !== this.generation) return false;
      await this.events?.settled;
      await session.waitForIdle();
      if (edit && !await edit.canInteract()) throw new Error("改发消息未写入");
      const notice = capabilityNotice(session, modelRegistry, thinkingLevel);
      if (notice) this.emit(notice);
      const final = session.getLastAssistantMessage();
      if (final && final !== previous) {
        if (final.stopReason === "error") throw new Error(assistantError(final.errorMessage, text => redactSdkText(text, session)));
        if (final.stopReason === "aborted") return false;
      }
      return generation === this.generation;
    } catch (error) {
      if (schedule) { schedule.fail(error); throw error; }
      if (!steer && generation !== this.generation) return false;
      throw new Error(localizeSdkError(redactSdkText(error instanceof Error ? error.message : String(error), session)));
    } finally {
      if (primary) {
        let recordedEnd: EventBody | undefined, saveError: string | undefined;
        const recording = this.events?.recording;
        try {
          await edit?.finish();
          if (edit && !edit.committed) this.events?.advisors.branchChanged();
          if (recording && (!edit || edit.committed)) {
            // 中止时 prompt 会先返回；要等 SDK 终态，而不能等反向依赖 primary 的宿主回执。
            if (!edit && this.stopping) await session.waitForIdle();
            const end = await recording.finish(generation !== this.generation, runtime.history, this.events?.diffs);
            if (end) {
              if (this.session === session && end.event.settlement) this.readContext = end.preview;
              if (schedule) recordedEnd = end.event;
              else this.emit(end.event);
            }
          }
          if (this.session === session && !this.stopping && (!schedule || schedule.deliveredTurn)) await this.hosts?.onTurnSettled();
        } catch (error) {
          if (error instanceof EditResultUnknown) {
            this.writeProtected = true;
            throw error;
          }
          saveError = `无法保存执行记录：${redactSdkText(String(error), session)}`;
          if (!schedule) this.emit({ type: "agent_end" });
          throw new Error(saveError);
        } finally {
          const end = schedule?.end(recordedEnd, saveError);
          if (end && this.session === session) this.emit(end);
          if (this.events) this.events.recording = undefined;
          this.edit = undefined;
          this.primary = undefined;
          primary.resolve();
        }
      }
    }
  }
  /** 中断 SDK 运行，并取消等待发出或尚待答复的工具。 */
  public async abort(): Promise<boolean> {
    this.hosts?.workflow.orchestrator.onHostAbort();
    if (this.hosts?.plan.cancelReviewCompaction()) return true;
    if (this.shell.active) return this.shell.stop();
    const session = this.session;
    if (!session || !(this.primary || this.events?.active || session.isStreaming || hasAdvisorWork(session))) return false;
    this.generation++;
    this.events?.stopWaiting();
    const stop = this.stopping ?? (async () => {
      this.events?.agents?.stopTurn();
      this.runtime?.stopTurn();
      await session.abort({ reason: USER_INTERRUPT_LABEL, cancelAdvisorReviews: true });
      this.runtime?.stopTurn();
      await this.primary;
    })();
    this.stopping = stop;
    try {
      await stop;
      return true;
    } finally {
      if (this.stopping === stop) this.stopping = undefined;
    }
  }

  /** 不唤起沉睡的子会话，也不将已失效的投递降级为主会话消息。 */
  public async controlSubagent(command: SubagentCommand): Promise<boolean> {
    if (!this.primary || this.stopping || this.writeProtected || (this.edit && !this.edit.committed)) return false;
    return this.events?.agents?.control(command) ?? false;
  }

  /** 不中断当前运行或修改原会话叶节点，从指定已完成轮次克隆独立分支。 */
  public async cloneBranch(params: SessionCloneBranchParams): Promise<SessionCloneBranchResult> {
    if (!this.session) throw new Error("会话尚未初始化");
    return cloneLiveBranch(this.session, params);
  }
  /** 计划模式与 M3-S4 自主模式控制统一委派至会话工作流宿主集合。 */
  public async planEnter(params?: SessionPlanEnterParams): Promise<PlanModeSnapshot> { const h = this.requireHosts(); await h.preparePlanEnter(); return h.plan.orchestrator.enter(params); }
  public planExit(): Promise<PlanModeSnapshot> { return this.requireHosts().plan.orchestrator.exit(); }
  public planUpdateDraft(params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult> { return this.requireHosts().plan.orchestrator.updateDraft(params); }
  public planReviewResolve(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult> { return this.requireHosts().plan.orchestrator.resolve(params); }
  public planSave(params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult> { return this.requireHosts().plan.orchestrator.save(params); }
  public preciseToggle(params?: SessionPreciseToggleParams): Promise<PreciseModeSnapshot> { return this.requireHosts().workflow.orchestrator.togglePrecise(params); }
  public goalAction(params: SessionGoalActionParams): Promise<GoalModeSnapshot> { return this.requireHosts().workflow.orchestrator.goalAction(params); }
  public pauseSet(params: SessionPauseSetParams): PauseModeSnapshot { return this.requireHosts().workflow.orchestrator.setPause(params); }
  public scheduleList(): ScheduleSnapshot { return this.requireHosts().workflow.orchestrator.listSchedules(); }
  public scheduleAdd(params: SessionScheduleAddParams): Promise<SessionScheduleAddResult> { return this.requireHosts().workflow.orchestrator.addSchedule(params); }
  public scheduleCancel(params: SessionScheduleCancelParams): SessionScheduleCancelResult { return this.requireHosts().workflow.orchestrator.cancelSchedule(params); }
  public scheduleRunNow(params: SessionScheduleRunNowParams): Promise<SessionScheduleRunNowResult> { return this.requireHosts().workflow.orchestrator.runScheduleNow(params); }
  private requireHosts() { if (!this.hosts) throw new Error("当前会话未启用工作流编排"); return this.hosts; }
  public previewContext(query: Record<string, unknown> | undefined): ContextPreviewPage | null { return this.readContext?.(query) ?? null; }
  public getState(): SessionStateSnapshot {
    if (!this.session) {
      return {
        initialized: false, sessionId: null, sessionInstanceId: null, sessionFile: null, provider: null, modelId: null, isStreaming: false, eventCount: this.eventCount,
        jobs: { known: true, running: 0, pendingDelivery: 0 }, services: { known: true, starting: 0, heldLeases: 0 },
      };
    }
    const model = this.models.current(this.session);
    return {
      initialized: true, sessionId: this.session.sessionManager.getSessionId(), sessionInstanceId: this.sessionInstanceId, sessionFile: this.session.sessionFile ?? null,
      provider: model?.provider ?? null, modelId: model?.id ?? null, isStreaming: this.shell.active || this.session.isStreaming, eventCount: this.eventCount,
      jobs: readJobsSummary(this.session), services: this.runtime!.services, advisors: this.events?.advisors.snapshot,
      ...(this.hosts ? this.hosts.stateSnapshot() : {}),
    };
  }
  public getCapabilities(): SessionCapabilitiesSnapshot {
    const snapshot = readCapabilitiesSnapshot(this.session, this.sessionInstanceId, OMP_VERSION);
    if (snapshot.status === "ready" && this.toolPolicy) snapshot.denials = this.toolPolicy.denials(snapshot.capabilities);
    return snapshot;
  }
  public listJobs(params?: SessionListJobsParams): SessionJobsListResult { return listSessionJobs(this.session, this.sessionInstanceId, params); }
  public inspectJob(params: SessionInspectJobParams): Promise<SessionJobInspectionResult> { return inspectSessionJob(this.session, this.sessionInstanceId, params); }
  public cancelJob(params: SessionCancelJobParams): SessionCancelJobResult { return cancelSessionJob(this.session, this.sessionInstanceId, params); }
  public async setComputer(value: ComputerPreferences): Promise<void> { if (this.config.requireS2) await this.toolPolicy?.setComputer(value); }
  public async listProjectServices(): Promise<ServiceDirectory> { return !this.session || !this.config.requireS2 ? { status: "inactive", items: [] } : listProjectServices(this.session); }
  public async stopProjectService(item: ServiceItem): Promise<ServiceStopResult> { return !this.session || !this.config.requireS2 ? { outcome: "inactive" } : stopProjectService(this.session, item); }
  public async readProjectServiceLogs(params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult> { return !this.session || !this.config.requireS2 ? { status: "inactive" } : readProjectServiceLogs(this.session, params); }
  public terminalWrite(params: TerminalWriteParams): boolean { return this.runtime?.pty.write(params.terminalId, params.data) ?? false; }
  public terminalResize(params: TerminalResizeParams): boolean { return this.runtime?.pty.resize(params.terminalId, params.cols, params.rows) ?? false; }
  public terminalKill(params: TerminalKillParams): boolean { return this.runtime?.pty.kill(params.terminalId) ?? false; }
  public async trySleepIfIdle(): Promise<RuntimeSleepIfIdleResult> {
    const blocker = this.hosts?.sleepBlocker();
    if (blocker) return { outcome: "busy", reasons: [blocker], jobs: readJobsSummary(this.session), services: this.runtime?.services };
    if (this.runtime?.pty.activeCount) return { outcome: "busy", reasons: ["active_terminals"], jobs: readJobsSummary(this.session), services: this.runtime.services };
    const busy = Boolean(this.primary || this.events?.active || this.stopping || this.shell.active);
    return busy || !this.runtime ? evaluateSleepIfIdle(this.session, busy, this.runtime?.services) : this.runtime.sleep();
  }
  public invalidateModels(): void { this.models.invalidate(); }
  /** SDK 持有顾问开关和名册，热应用不重建主会话。 */
  public async reloadAdvisors(params: Parameters<typeof reloadSessionAdvisors>[1]) {
    const result = await reloadSessionAdvisors(this.session, params); this.events?.advisors.refresh(); return result;
  }
  public listModels(): Promise<ModelSummary[]> {
    return this.models.list(this.config, this.session, Boolean(this.primary || this.events?.active || this.stopping || this.shell.active || this.session?.isStreaming));
  }
  public async dispose(): Promise<void> {
    this.generation++;
    if (this.shell.active) await this.shell.stop();
    this.hosts?.dispose(); this.hosts = undefined; this.readContext = undefined;
    this.events?.dispose(); this.events = undefined; this.ui = undefined;
    this.toolPolicy?.dispose(); this.toolPolicy = undefined;
    if (this.session) {
      const target = this.session; const runtime = this.runtime;
      this.session = null; this.runtime = undefined; this.sessionInstanceId = null;
      await this.models.close(async () => { try { await runtime?.close(); } finally { await target.dispose(); } });
    }
  }
}
