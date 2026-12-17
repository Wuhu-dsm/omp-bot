import * as crypto from "node:crypto";
import { applyOptions, capabilityNotice, modelSummary, resolveOptions } from "./model-options.ts";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { cloneLiveBranch, DesktopRecording } from "./desktop-history.ts";
import { DesktopStream } from "./desktop-stream.ts";
import { LocalShell } from "./local-shell.ts";
import { planDelivery } from "./input-delivery.ts";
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
  ComputerPreferences, ContextPreviewPage, EventBody, ModelOptions, ModelSummary, PlanModeSnapshot,
  RuntimeSleepIfIdleResult, ServiceDirectory, ServiceItem, ServiceStopResult, SessionCancelJobParams,
  SessionCancelJobResult, SessionCapabilitiesSnapshot, SessionCloneBranchParams, SessionCloneBranchResult,
  SessionInitParams, SessionInspectJobParams, SessionJobInspectionResult, SessionJobsListResult,
  SessionListJobsParams, SessionPlanEnterParams, SessionPlanReviewResolveParams, SessionPlanReviewResolveResult,
  SessionPlanSaveParams, SessionPlanSaveResult, SessionPlanUpdateDraftParams, SessionPlanUpdateDraftResult,
  SessionPromptParams, SessionReadServiceLogsParams, SessionReadServiceLogsResult, SessionStateSnapshot,
  SubagentCommand, TerminalKillParams, TerminalResizeParams, TerminalWriteParams,
} from "@omp-bot/protocol";
import { probeNativeRuntime } from "./native-check.ts";
import { attachAdapterPlanHost, type AdapterPlanHost } from "./plan-port.ts";
import { EditResultUnknown, type AdapterConfig, type SdkSessionController } from "./sdk-types.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";
import { assistantError, redactSdkText } from "./session-events.ts";
import { localizeSdkError } from "./sdk-messages.ts";
import type { SessionToolPolicy } from "./session-tools.ts";
import { cancelSessionJob, evaluateSleepIfIdle, inspectSessionJob, listSessionJobs, readCapabilitiesSnapshot, readJobsSummary } from "./session-diagnostics.ts";
import { listProjectServices, readProjectServiceLogs, stopProjectService } from "./project-services.ts";
import { bindUsageFallbackConfirmer } from "./usage-fallback.ts";

/** 返回当前绑定的 @oh-my-pi/pi-coding-agent 版本号。 */
export function getOmpVersion(): string { return OMP_VERSION; }
export { probeNativeRuntime };

/** 仅 adapter/ 直接接触上游 SDK，集中处理版本升级影响。 */
export class OmpSdkAdapter implements SdkSessionController {
  /** 外部注入的适配配置。 */
  private readonly config: AdapterConfig;
  /** 底层活跃的 AgentSession 实例。 */
  private session: AgentSession | null = null;
  /** 本次会话实例唯一标识（重建同一 sessionId 时随之变更）。 */
  private sessionInstanceId: string | null = null;
  /** 活会话的原生模型目录与失效策略。 */
  private readonly models = new SessionModels();
  private readonly shell = new LocalShell();
  /** 已转发协议事件计数。 */
  private eventCount = 0;
  /** 当前套用的 SDK 工具能力和审批约束。 */
  private toolPolicy: SessionToolPolicy | undefined;
  /** 与本会话实例同生共灭的作业与租约观察器。 */
  private runtime?: SessionRuntime;
  /** 保留原 UI 桥，供模型切换和目录重建后核对实例。 */
  private ui?: ExtensionUIContext;
  /** 当前 SDK 运行的事件投影。 */
  private events?: DesktopStream;
  /** 最近已结算的上下文预览；改发提交、重新初始化或销毁时丢弃。 */
  private readContext?: ReadContextPreview;
  /** 改发前隔离新轮，写入不确定时只允许重新初始化当前实例。 */
  private edit?: SessionEdit;
  /** 无法确认改发是否落盘时，阻止继续写入。 */
  private writeProtected = false;
  /** 仅用于当前实例内从旧日志迁移出的稳定用户条目标识。 */
  private migratedUsers?: SessionStateSnapshot["migratedUsers"];
  /** 正在交付的首条消息或运行等候；排队消息不拥有此标志。 */
  private primary: Promise<void> | undefined;
  /** 阻止跨过模型切换、会话切换和停止边界投递新消息。 */
  private generation = 0;
  /** 等待进行中的中止流程，不与下一轮重叠。 */
  private stopping: Promise<void> | undefined;
  /** 插话比较用户选择，而非自动思考本轮分配的实际档位。 */
  private requested: ModelOptions = {};
  /** M3-S2 计划模式编排宿主句柄。 */
  private plan?: AdapterPlanHost;

  public constructor(config: AdapterConfig) {
    this.config = config;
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
      if (!request.fireAndForget && (!this.primary || this.session !== session || this.stopping ||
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
      this.plan = attachAdapterPlanHost({
        session, modelRegistry, emit: this.emit,
        rebindTools: () => toolPolicy.bind(session, ui, false),
        dispatchTurn: async (message, startedAt) => {
          void this.prompt({ message, startedAt: startedAt ?? Date.now(), permission: toolPolicy.mode })
            .catch((err) => {
              this.emit({ type: "notice", message: localizeSdkError(redactSdkText(err instanceof Error ? err.message : String(err), session)) });
              if (!this.primary) this.emit({ type: "agent_end" });
            });
        },
      });
      await this.plan.orchestrator.reconcileFromHistory();
    }
    return migratedUsers ? { ...this.getState(), migratedUsers } : this.getState();
  }

  private readonly emit = (event: EventBody): void => {
    if (event.type === "edit_committed") this.readContext = undefined;
    this.eventCount++;
    this.config.onEvent(event);
    if (event.type === "tool_end") this.plan?.onToolEnded(event.toolName ?? "", event.isError === true);
  };

  /** 应用真实模型和工具设置，再让 SDK 决定直接运行或队列投递。 */
  public async prompt(params: SessionPromptParams): Promise<boolean> {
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
    while (this.primary && !this.events?.active) await this.primary;
    if (this.writeProtected) throw new EditResultUnknown();
    if (generation !== this.generation) return false;
    const { session, models, toolPolicy, runtime, ui } = this;
    const modelRegistry = models.registry;
    if (!session || !modelRegistry || !toolPolicy || !runtime || !ui) throw new Error("会话尚未初始化");
    if (this.stopping) throw new Error("会话正在停止，请稍后发送");
    const { provider: rawProvider, modelId: rawModelId, thinkingLevel, modelSpeed, streamingBehavior } = params;
    const planSnap = this.plan?.orchestrator.getSnapshot();
    const keepPlanModel = Boolean(planSnap?.planModelActive &&
      (!rawProvider || (rawProvider === planSnap.previousModel?.provider && rawModelId === planSnap.previousModel?.modelId)));
    const provider = keepPlanModel ? undefined : rawProvider;
    const modelId = keepPlanModel ? undefined : rawModelId;
    const { wantsModel, queued, permission } = planDelivery({ ...params, provider, modelId }, session, toolPolicy, this.requested,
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
        const selection: ModelOptions = {
          thinkingLevel: wantsModel ? thinkingLevel : thinkingLevel ?? this.requested.thinkingLevel,
          modelSpeed: wantsModel ? modelSpeed : modelSpeed ?? this.requested.modelSpeed,
        };
        const next = resolveOptions(model, selection, modelRegistry.modelsDbPath);
        selection.thinkingLevel = next.level;
        selection.modelSpeed = next.modelSpeed;
        const switched = await models.apply(session, model);
        if (generation !== this.generation) return false;
        const noticeText = [next.fallbackNotice, applyOptions(session, next, this.requested, switched)].filter(Boolean).join("；");
        if (noticeText) this.emit({ type: "notice", message: noticeText, modelUpdate: modelSummary(model, session.settings, modelRegistry.modelsDbPath) });
        this.requested = selection;
        await toolPolicy.apply(permission);
        if (generation !== this.generation) return false;
      }
      await toolPolicy.bind(session, ui, !queued);
      if (generation !== this.generation) return false;
      const prepared = params.attachments?.length ? await prepareInput(session, params) : undefined;
      if (generation !== this.generation) return false;
      if (queued && prepared && !this.events?.active) throw new Error("本轮已结束，请重新发送附件");
      if (edit) {
        const recheck = () => {
          if (generation !== this.generation) throw new Error("改发已停止");
          assertEditIdle(session, Boolean(this.events?.active || this.stopping), runtime.history.writing);
        };
        recheck();
        await edit.navigate(recheck);
        if (generation !== this.generation) return false;
        runtime.begin(params.startedAt !== undefined);
      }
      if (!queued) {
        const turnId = this.events!.begin(params.startedAt !== undefined);
        await this.events!.ready();
        if (generation !== this.generation) return false;
        if (params.startedAt !== undefined) {
          const model = session.model!;
          this.events!.recording = new DesktopRecording(session, params.startedAt, permission, {
            provider: model.provider, id: model.id, ...this.requested,
          }, turnId);
        }
      }
      const previous = queued ? undefined : session.getLastAssistantMessage();
      const ticket = this.events?.recording?.submit(prepared?.receipts ?? edit?.preservedReceipts);
      const forwarded = await session.prompt(prepared?.message ?? params.message, {
        streamingBehavior,
        throwOnDrop: true,
        // 文本输入不会隐式触发本地扩展命令或改变工作台授权。
        runCommands: false,
        expandPromptTemplates: edit ? false : undefined,
        ...edit?.promptOptions(params.message), ...prepared?.options,
      }).catch(error => { ticket?.(); throw error; });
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
      if (generation !== this.generation) return false;
      throw new Error(localizeSdkError(redactSdkText(error instanceof Error ? error.message : String(error), session)));
    } finally {
      if (primary) {
        const recording = this.events?.recording;
        try {
          await edit?.finish();
          if (recording && (!edit || edit.committed)) {
            // 中止时 prompt 会先返回；要等 SDK 终态，而不能等反向依赖 primary 的宿主回执。
            if (!edit && this.stopping) await session.waitForIdle();
            const end = await recording.finish(generation !== this.generation, runtime.history, this.events?.diffs);
            if (end) {
              if (this.session === session && end.event.settlement) this.readContext = end.preview;
              this.emit(end.event);
            }
          }
          if (this.session === session && !this.stopping) await this.plan?.onTurnSettled();
        } catch (error) {
          if (error instanceof EditResultUnknown) {
            this.writeProtected = true;
            throw error;
          }
          this.emit({ type: "agent_end" });
          throw new Error(`无法保存执行记录：${redactSdkText(String(error), session)}`);
        } finally {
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
    if (this.shell.active) return this.shell.stop();
    const session = this.session;
    if (!session || !(this.primary || this.events?.active || session.isStreaming)) return false;
    this.generation++;
    this.events?.stopWaiting();
    const stop = this.stopping ?? (async () => {
      this.events?.agents?.stopTurn();
      this.runtime?.stopTurn();
      await session.abort({ reason: USER_INTERRUPT_LABEL });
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
  /** 计划模式进入、退出、草案同步、审阅结算与另存统一委派至编排器。 */
  public planEnter(params?: SessionPlanEnterParams): Promise<PlanModeSnapshot> { return this.requirePlan().enter(params); }
  public planExit(): Promise<PlanModeSnapshot> { return this.requirePlan().exit(); }
  public planUpdateDraft(params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult> { return this.requirePlan().updateDraft(params); }
  public planReviewResolve(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult> { return this.requirePlan().resolve(params); }
  public planSave(params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult> { return this.requirePlan().save(params); }
  private requirePlan() { if (!this.plan) throw new Error("当前会话未启用计划模式"); return this.plan.orchestrator; }
  /** 仅查询当前会话已经结算的快照，不调用 SDK 的提示词或文件接口。 */
  public previewContext(query: Record<string, unknown> | undefined): ContextPreviewPage | null { return this.readContext?.(query) ?? null; }
  /** 获取当前会话身份、活动及作业/服务摘要。 */
  public getState(): SessionStateSnapshot {
    if (!this.session) {
      return {
        initialized: false, sessionId: null, sessionInstanceId: null, sessionFile: null, provider: null, modelId: null, isStreaming: false, eventCount: this.eventCount,
        jobs: { known: true, running: 0, pendingDelivery: 0 }, services: { known: true, starting: 0, heldLeases: 0 },
      };
    }
    const model = this.models.current(this.session);
    return {
      initialized: true, sessionId: this.session.sessionId, sessionInstanceId: this.sessionInstanceId, sessionFile: this.session.sessionFile ?? null,
      provider: model?.provider ?? null, modelId: model?.id ?? null, isStreaming: this.shell.active || this.session.isStreaming, eventCount: this.eventCount,
      jobs: readJobsSummary(this.session), services: this.runtime!.services, ...(this.plan ? { plan: this.plan.orchestrator.getSnapshot() } : {}),
    };
  }
  /** 读取原生工具能力及桌面策略拒绝原因。 */
  public getCapabilities(): SessionCapabilitiesSnapshot {
    const snapshot = readCapabilitiesSnapshot(this.session, this.sessionInstanceId, OMP_VERSION);
    if (snapshot.status === "ready" && this.toolPolicy) snapshot.denials = this.toolPolicy.denials(snapshot.capabilities);
    return snapshot;
  }
  /** 按当前实例读取作业摘要、详情或取消单条作业。 */
  public listJobs(params?: SessionListJobsParams): SessionJobsListResult { return listSessionJobs(this.session, this.sessionInstanceId, params); }
  public inspectJob(params: SessionInspectJobParams): Promise<SessionJobInspectionResult> { return inspectSessionJob(this.session, this.sessionInstanceId, params); }
  public cancelJob(params: SessionCancelJobParams): SessionCancelJobResult { return cancelSessionJob(this.session, this.sessionInstanceId, params); }
  /** 禁用与前台限制不等待下一轮消息。 */
  public async setComputer(value: ComputerPreferences): Promise<void> { if (this.config.requireS2) await this.toolPolicy?.setComputer(value); }
  /** 仅对活跃的 S2 会话开放项目服务目录、只读日志与受控停服，以及根会话交互式 PTY 控制。 */
  public async listProjectServices(): Promise<ServiceDirectory> { return !this.session || !this.config.requireS2 ? { status: "inactive", items: [] } : listProjectServices(this.session); }
  public async stopProjectService(item: ServiceItem): Promise<ServiceStopResult> { return !this.session || !this.config.requireS2 ? { outcome: "inactive" } : stopProjectService(this.session, item); }
  public async readProjectServiceLogs(params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult> { return !this.session || !this.config.requireS2 ? { status: "inactive" } : readProjectServiceLogs(this.session, params); }
  public terminalWrite(params: TerminalWriteParams): boolean { return this.runtime?.pty.write(params.terminalId, params.data) ?? false; }
  public terminalResize(params: TerminalResizeParams): boolean { return this.runtime?.pty.resize(params.terminalId, params.cols, params.rows) ?? false; }
  public terminalKill(params: TerminalKillParams): boolean { return this.runtime?.pty.kill(params.terminalId) ?? false; }
  /** 冻结前核对 SDK 运行、作业、待交付、租约、活跃终端与计划审阅状态。 */
  public async trySleepIfIdle(): Promise<RuntimeSleepIfIdleResult> {
    if (this.plan?.orchestrator.isActive) return { outcome: "busy", reasons: ["plan_active"], jobs: readJobsSummary(this.session), services: this.runtime?.services };
    if (this.runtime?.pty.activeCount) return { outcome: "busy", reasons: ["active_terminals"], jobs: readJobsSummary(this.session), services: this.runtime.services };
    const busy = Boolean(this.primary || this.events?.active || this.stopping || this.shell.active);
    return busy || !this.runtime ? evaluateSleepIfIdle(this.session, busy, this.runtime?.services) : this.runtime.sleep();
  }
  /** 仅标记注册表失效，当前轮及其插话继续使用原配置。 */
  public invalidateModels(): void { this.models.invalidate(); }
  /** 用当前会话的设置生成可用模型摘要，未初始化时只读取离线目录。 */
  public listModels(): Promise<ModelSummary[]> {
    return this.models.list(this.config, this.session, Boolean(this.primary || this.events?.active || this.stopping || this.shell.active || this.session?.isStreaming));
  }
  /** 丢弃过期预览和监听，等待作业记录及服务租约收尾。 */
  public async dispose(): Promise<void> {
    this.generation++;
    if (this.shell.active) await this.shell.stop();
    this.plan?.dispose(); this.plan = undefined; this.readContext = undefined;
    this.events?.dispose(); this.events = undefined; this.ui = undefined;
    this.toolPolicy?.dispose(); this.toolPolicy = undefined;
    if (this.session) {
      const target = this.session; const runtime = this.runtime;
      this.session = null; this.runtime = undefined; this.sessionInstanceId = null;
      await this.models.close(async () => { try { await runtime?.close(); } finally { await target.dispose(); } });
    }
  }
}
