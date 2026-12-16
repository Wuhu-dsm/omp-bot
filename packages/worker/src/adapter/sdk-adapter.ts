import * as crypto from "node:crypto";
import * as path from "node:path";
import { ThinkingLevel } from "@oh-my-pi/pi-agent-core/thinking";
import { setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { DesktopRecording } from "./desktop-history.ts";
import { ModelRegistry, VERSION as OMP_VERSION, discoverAuthStorage, type AgentSession, type ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { openDesktopSession } from "./session-bootstrap.ts";
import { SessionRuntime } from "./session-runtime.ts";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import type {
  EventBody, ModelSummary, RuntimeSleepIfIdleResult, SessionCancelJobParams, SessionCancelJobResult,
  SessionCapabilitiesSnapshot, SessionInitParams, SessionInspectJobParams,
  SessionJobInspectionResult, SessionJobsListResult, SessionListJobsParams,
  SessionPromptParams, SessionStateSnapshot,
} from "@omp-bot/protocol";
import { probeNativeRuntime } from "./native-check.ts";
import type { AdapterConfig, SdkSessionController } from "./sdk-types.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";
import { assistantError, redactSdkText, SessionEvents } from "./session-events.ts";
import type { SessionToolPolicy } from "./session-tools.ts";
import {
  cancelSessionJob, evaluateSleepIfIdle, inspectSessionJob, listSessionJobs,
  readCapabilitiesSnapshot, readJobsSummary,
} from "./session-diagnostics.ts";

/** 桌面档位映射到 SDK 使用的 Effort 品牌类型。 */
const THINKING_LEVELS = {
  low: ThinkingLevel.Low,
  medium: ThinkingLevel.Medium,
  high: ThinkingLevel.High,
  xhigh: ThinkingLevel.XHigh,
} as const;

/** 返回当前绑定的 @oh-my-pi/pi-coding-agent 版本号。 */
export function getOmpVersion(): string {
  return OMP_VERSION;
}

export { probeNativeRuntime };

/**
 * 官方 @oh-my-pi/pi-coding-agent SDK 防腐适配层实现。
 * 全仓只有 adapter/ 目录允许直接接触上游 SDK，确保版本升级影响面收敛。
 */
export class OmpSdkAdapter implements SdkSessionController {
  /** 外部注入的适配配置。 */
  private readonly config: AdapterConfig;
  /** 底层活跃的 AgentSession 实例。 */
  private session: AgentSession | null = null;
  /** 本次会话实例唯一标识（重建同一 sessionId 时随之变更）。 */
  private sessionInstanceId: string | null = null;
  /** 当前模型注册表引用（供 listModels 直接复用）。 */
  private modelRegistry: ModelRegistry | null = null;
  /** 取消会话事件监听函数。 */
  private unsubscribe: (() => void) | null = null;
  /** 已转发协议事件计数。 */
  private eventCount = 0;
  /** 当前套用的 SDK 工具能力和审批约束。 */
  private toolPolicy: SessionToolPolicy | undefined;
  /** 与本会话实例同生共灭的作业与租约观察器。 */
  private runtime?: SessionRuntime;
  /** 保留原 UI 桥，供模型切换和目录重建后核对实例。 */
  private ui?: ExtensionUIContext;
  /** 当前 SDK 运行的事件投影。 */
  private events: SessionEvents | undefined;
  /** 仅桌面主请求拥有记录，插话与答复归入同一轮。 */
  private recording?: DesktopRecording;
  /** 正在交付的首条消息或运行等候；排队消息不拥有此标志。 */
  private primary: Promise<void> | undefined;
  /** 阻止跨过模型切换、会话切换和停止边界投递新消息。 */
  private generation = 0;
  /** 等待进行中的中止流程，不与下一轮重叠。 */
  private stopping: Promise<void> | undefined;
  /** 本轮请求使用的档位，允许 SDK 将其钳制到模型的有效范围。 */
  private requestedThinking: SessionPromptParams["thinkingLevel"];

  public constructor(config: AdapterConfig) {
    this.config = config;
    // 一个 Worker 只服务一个配置根；SDK 分叉重算目录、缓存与制品也必须使用这一路径。
    if (config.agentDir) setAgentDir(config.agentDir);
  }

  public async initSession(params: SessionInitParams): Promise<SessionStateSnapshot> {
    if (this.primary || this.events?.active || this.stopping) throw new Error("请先停止运行中的会话");
    if (this.session) await this.dispose();

    const { created, session, toolPolicy, sessionManager, modelRegistry } = await openDesktopSession(this.config, params);
    const ui = createProtocolUiContext(async (request, signal) => {
      if (!request.fireAndForget && (!this.primary || this.session !== session || this.stopping)) return { cancelled: true };
      const recording = this.recording;
      const response = await this.config.onUiRequest(request, signal);
      recording?.answered(request, response);
      return response;
    }, text => redactSdkText(text, session));
    created.setToolUIContext(ui, true);
    const emit = (event: EventBody) => {
      this.eventCount++;
      this.config.onEvent(event);
    };
    const runtime = new SessionRuntime(session, emit);
    try {
      await toolPolicy.apply("yolo", true);
      await toolPolicy.bind(session, ui);
    } catch (error) {
      toolPolicy.dispose();
      await runtime.close();
      await session.dispose();
      throw error;
    }
    this.runtime = runtime;
    this.ui = ui;
    this.modelRegistry = modelRegistry;
    this.session = session;
    this.sessionInstanceId = `si-${crypto.randomUUID()}`;
    this.toolPolicy = toolPolicy;
    this.requestedThinking = undefined;
    this.eventCount = 0;
    const events = new SessionEvents(session.sessionManager.getCwd(), session);
    this.events = events;
    const unsubscribeEvents = session.subscribe(rawEvent => {
      runtime.observe(rawEvent);
      const mapped = events.map(rawEvent);
      if (!mapped) return;
      this.recording?.observe(mapped);
      if (this.recording && mapped.type === "agent_end") return;
      emit(mapped);
    });
    // 标题在 SDK 落盘后通知，不加入某一轮的消息与执行记录。
    const unsubscribeTitle = sessionManager.onSessionNameChanged(() => {
      const title = sessionManager.getSessionName();
      if (!title) return;
      emit({ type: "session_title", message: redactSdkText(title, session) });
    });
    this.unsubscribe = () => { unsubscribeTitle(); unsubscribeEvents(); };

    return this.getState();
  }

  /** 应用真实模型和工具设置，再让 SDK 决定直接运行或队列投递。 */
  public async prompt(params: SessionPromptParams): Promise<boolean> {
    // agent_end 已送达、上一命令仍在落盘时，让下一轮等待 SDK 收尾。
    const generation = this.generation;
    while (this.primary && !this.events?.active) await this.primary;
    if (generation !== this.generation) return false;
    const { session, modelRegistry, toolPolicy } = this;
    if (!session || !modelRegistry || !toolPolicy) throw new Error("会话尚未初始化");
    if (this.stopping) throw new Error("会话正在停止，请稍后发送");
    const { provider, modelId, thinkingLevel, streamingBehavior } = params;
    if (Boolean(provider) !== Boolean(modelId)) throw new Error("必须同时指定模型和提供商");
    if (thinkingLevel !== undefined && !Object.hasOwn(THINKING_LEVELS, thinkingLevel)) {
      throw new Error("无效的思考等级");
    }
    if (params.permission !== undefined && !["yolo", "always-ask-cached"].includes(params.permission)) {
      throw new Error("无效的工具权限");
    }
    const wantsModel = Boolean(provider && modelId);
    const busy = this.events?.active || session.isStreaming;
    const queued = busy && streamingBehavior !== undefined;
    const switchModel = wantsModel && (session.model?.provider !== provider || session.model?.id !== modelId);
    const permission = params.permission ?? (queued ? toolPolicy.mode : "yolo");
    const changeThinking = thinkingLevel !== this.requestedThinking && (wantsModel || thinkingLevel !== undefined);
    if (busy) {
      if (!queued) throw new Error("会话正在运行，请选择插话或排队");
      if (switchModel || changeThinking || permission !== toolPolicy.mode) {
        throw new Error("请在当前轮结束后切换模型、思考等级或工具权限");
      }
    }

    const previous = queued ? undefined : session.getLastAssistantMessage();
    const primary = queued ? undefined : Promise.withResolvers<void>();
    if (primary) {
      this.primary = primary.promise;
      // 模型查找期间也能收到停止；受理即切换归属，不能取消前一轮的仅观察作业。
      this.runtime!.begin(params.startedAt !== undefined);
    }
    try {
      if (!queued) {
        if (switchModel && provider && modelId) {
          let model = modelRegistry.find(provider, modelId);
          if (!model) {
            await modelRegistry.refreshProvider(provider, "online-if-uncached");
            model = modelRegistry.find(provider, modelId);
          }
          if (generation !== this.generation) return false;
          if (!model) throw new Error(`未在模型注册表中找到目标模型：${provider}/${modelId}`);
          await session.setModel(model);
        }
        if (generation !== this.generation) return false;
        if (switchModel || changeThinking || thinkingLevel !== undefined) {
          session.setThinkingLevel(thinkingLevel === undefined
            ? session.model?.thinking?.defaultLevel
            : THINKING_LEVELS[thinkingLevel]);
          this.requestedThinking = thinkingLevel;
        }
        await toolPolicy.apply(permission);
        if (generation !== this.generation) return false;
        if (params.startedAt !== undefined) this.recording = new DesktopRecording(session, params.startedAt, permission);
      }
      await toolPolicy.bind(session, this.ui!);
      if (generation !== this.generation) return false;

      const forwarded = await session.prompt(params.message, {
        streamingBehavior,
        throwOnDrop: true,
        // 文本输入不会隐式触发本地扩展命令或改变工作台授权。
        runCommands: false,
      });
      if (!forwarded) return true;
      if (queued || generation !== this.generation) return false;

      await this.events?.settled;
      await session.waitForIdle();
      const final = session.getLastAssistantMessage();
      if (final && final !== previous) {
        if (final.stopReason === "error") throw new Error(assistantError(final.errorMessage, text => redactSdkText(text, session)));
        if (final.stopReason === "aborted") return false;
      }
      return generation === this.generation;
    } catch (error) {
      if (generation !== this.generation) return false;
      throw new Error(redactSdkText(error instanceof Error ? error.message : String(error), session));
    } finally {
      if (primary) {
        const recording = this.recording;
        try {
          if (recording) {
            // 中止时 prompt 会先返回。等 SDK 发出本轮终态再结算，不能等反向依赖 primary 的宿主回执。
            if (this.stopping) await session.waitForIdle();
            const end = await recording.finish(generation !== this.generation, this.runtime!.history);
            if (end) {
              this.eventCount++;
              this.config.onEvent(end);
            }
          }
        } catch (error) {
          this.config.onEvent({ type: "agent_end" });
          throw new Error(`无法保存执行记录：${redactSdkText(String(error), session)}`);
        } finally {
          this.recording = undefined;
          this.primary = undefined;
          primary.resolve();
        }
      }
    }
  }

  /** 中断 SDK 运行，并取消等待发出或尚待答复的工具。 */
  public async abort(): Promise<boolean> {
    const session = this.session;
    if (!session || !(this.primary || this.events?.active || session.isStreaming)) return false;
    this.generation++;
    this.events?.stopWaiting();
    const stop = this.stopping ?? (async () => {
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

  public getState(): SessionStateSnapshot {
    if (!this.session) {
      return {
        initialized: false, sessionId: null, sessionInstanceId: null, sessionFile: null,
        provider: null, modelId: null, isStreaming: false, eventCount: this.eventCount,
        jobs: { known: true, running: 0, pendingDelivery: 0 },
        services: { known: true, starting: 0, heldLeases: 0 },
      };
    }
    const model = this.session.model;
    return {
      initialized: true, sessionId: this.session.sessionId, sessionInstanceId: this.sessionInstanceId,
      sessionFile: this.session.sessionFile ?? null, provider: model?.provider ?? null,
      modelId: model?.id ?? null, isStreaming: this.session.isStreaming,
      eventCount: this.eventCount, jobs: readJobsSummary(this.session),
      services: this.runtime!.services,
    };
  }

  public getCapabilities(): SessionCapabilitiesSnapshot {
    const snapshot = readCapabilitiesSnapshot(this.session, this.sessionInstanceId, OMP_VERSION);
    if (snapshot.status === "ready" && this.toolPolicy) snapshot.denials = this.toolPolicy.denials(snapshot.capabilities);
    return snapshot;
  }
  public listJobs(params?: SessionListJobsParams): SessionJobsListResult {
    return listSessionJobs(this.session, this.sessionInstanceId, params);
  }
  public inspectJob(params: SessionInspectJobParams): SessionJobInspectionResult {
    return inspectSessionJob(this.session, this.sessionInstanceId, params);
  }
  public cancelJob(params: SessionCancelJobParams): SessionCancelJobResult {
    return cancelSessionJob(this.session, this.sessionInstanceId, params);
  }
  public async trySleepIfIdle(): Promise<RuntimeSleepIfIdleResult> {
    const busy = Boolean(this.primary || this.events?.active || this.stopping);
    if (busy || !this.runtime) return evaluateSleepIfIdle(this.session, busy, this.runtime?.services);
    return this.runtime.sleep();
  }

  public async listModels(): Promise<ModelSummary[]> {
    let registry = this.modelRegistry;
    if (!registry) {
      const authStorage = await discoverAuthStorage(this.config.agentDir);
      const modelsPath = this.config.agentDir ? path.join(this.config.agentDir, "models.yml") : undefined;
      registry = new ModelRegistry(authStorage, modelsPath);
      await registry.refresh("offline");
      this.modelRegistry = registry;
    }
    return registry.getAvailable().map((m) => ({
      provider: m.provider, id: m.id, name: m.name ?? m.id,
      reasoning: Boolean(m.reasoning), contextWindow: m.contextWindow ?? 0,
    }));
  }

  public async dispose(): Promise<void> {
    this.generation++;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.modelRegistry = null;
    this.events?.stopWaiting();
    this.events = undefined;
    this.ui = undefined;
    this.toolPolicy?.dispose();
    this.toolPolicy = undefined;
    if (this.session) {
      const target = this.session;
      const runtime = this.runtime;
      this.session = null;
      this.runtime = undefined;
      this.sessionInstanceId = null;
      try { await runtime?.close(); }
      finally { await target.dispose(); }
    }
  }
}
