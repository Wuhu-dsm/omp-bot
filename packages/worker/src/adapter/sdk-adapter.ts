import * as path from "node:path";
import type { Model } from "@oh-my-pi/pi-ai";
import { applyOptions, capabilityNotice, modelSummary, resolveOptions } from "./model-options.ts";
import { setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { DesktopRecording, branchSession } from "./desktop-history.ts";
import type { ReadContextPreview } from "./context-preview.ts";
import {
  ModelRegistry,
  SessionManager,
  Settings,
  VERSION as OMP_VERSION,
  createAgentSession,
  discoverAuthStorage,
  type AgentSession,
} from "@oh-my-pi/pi-coding-agent";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import { cfgTitleRefreshAfterPrompts, cfgTitleRefreshOnReplan } from "@oh-my-pi/pi-coding-agent/utils/title-settings";
import type {
  ContextPreviewPage,
  ModelSummary,
  ModelOptions,
  SessionInitParams,
  SessionPromptParams,
  SessionStateSnapshot,
} from "@omp-bot/protocol";
import { probeNativeRuntime } from "./native-check.ts";
import type { AdapterConfig, SdkSessionController } from "./sdk-types.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";
import { assistantError, redactSdkText, SessionEvents } from "./session-events.ts";
import { bindRunnerUi, DESKTOP_TOOLS, SessionToolPolicy } from "./session-tools.ts";
import { desktopImageTool, IMAGE_TOOL_NAME } from "./image-generation.ts";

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
  /** 当前模型注册表引用（供 listModels 直接复用）。 */
  private modelRegistry: ModelRegistry | null = null;
  /** 与上一次 listModels 同一批原生对象；后台发现会替换注册表中的能力。 */
  private offered: readonly Model[] = [];
  /** 取消会话事件监听函数。 */
  private unsubscribe: (() => void) | null = null;
  /** 已转发协议事件计数。 */
  private eventCount = 0;
  /** 当前套用的 SDK 工具能力和审批约束。 */
  private toolPolicy: SessionToolPolicy | undefined;
  /** 当前 SDK 运行的事件投影。 */
  private events: SessionEvents | undefined;
  /** 仅桌面主请求拥有记录，插话与答复归入同一轮。 */
  private recording?: DesktopRecording;
  /** 最近已结算的上下文预览；重新初始化或销毁时丢弃。 */
  private readContext?: ReadContextPreview;
  /** 正在交付的首条消息或运行等候；排队消息不拥有此标志。 */
  private primary: Promise<void> | undefined;
  /** 阻止跨过模型切换、会话切换和停止边界投递新消息。 */
  private generation = 0;
  /** 等待进行中的中止流程，不与下一轮重叠。 */
  private stopping: Promise<void> | undefined;
  /** 插话比较用户选择，而非自动思考本轮分配的实际档位。 */
  private requested: ModelOptions = {};

  public constructor(config: AdapterConfig) {
    this.config = config;
    // 一个 Worker 只服务一个配置根；SDK 分叉重算目录、缓存与制品也必须使用这一路径。
    if (config.agentDir) setAgentDir(config.agentDir);
  }

  public async initSession(params: SessionInitParams): Promise<SessionStateSnapshot> {
    if (this.primary || this.events?.active || this.stopping) {
      throw new Error("请先停止运行中的会话");
    }
    if (this.session) await this.dispose();

    // 非 TUI 宿主关闭 PTY；SDK 自行读取调用者设置的 PI_NO_TITLE。
    process.env.PI_NO_PTY = "1";
    process.env.PI_NOTIFICATIONS = "off";

    const defaults = await Settings.init({ cwd: this.config.cwd, agentDir: this.config.agentDir });
    const settings = await defaults.cloneForCwd(this.config.cwd);
    const authStorage = await discoverAuthStorage(this.config.agentDir, { settings });
    const modelsPath = this.config.agentDir ? path.join(this.config.agentDir, "models.yml") : undefined;
    const modelRegistry = new ModelRegistry(authStorage, modelsPath, { settings });
    const deferRefresh = params.deferProviderRefresh !== false;
    await modelRegistry.refresh(deferRefresh ? "offline" : "online-if-uncached");

    let selectedModel =
      params.provider && params.modelId
        ? modelRegistry.find(params.provider, params.modelId)
        : undefined;

    // 离线目录未命中指定动态模型时，仅对目标供应商执行单次在线回补
    if (params.provider && params.modelId && !selectedModel && deferRefresh) {
      await modelRegistry.refreshProvider(params.provider, "online-if-uncached");
      selectedModel = modelRegistry.find(params.provider, params.modelId);
    }

    if (params.provider && params.modelId && !selectedModel) {
      throw new Error(
        `未在模型注册表中找到目标模型：${params.provider}/${params.modelId}`,
      );
    }

    let sessionManager: SessionManager;
    if (params.sessionPath) {
      sessionManager = await SessionManager.open(params.sessionPath);
    } else if (params.ephemeral !== false) {
      sessionManager = SessionManager.inMemory(this.config.cwd);
    } else {
      const sessionDir = await SessionManager.getDefaultSessionDirAsync(
        this.config.cwd,
        this.config.agentDir,
      );
      sessionManager = params.fork
        ? await branchSession(params.fork, this.config.cwd, sessionDir)
        : SessionManager.create(this.config.cwd, sessionDir);
    }

    // 只为未命名的新会话拟题，不因重新规划或后续提示词改写标题。
    cfgTitleRefreshOnReplan.override(settings, false);
    cfgTitleRefreshAfterPrompts.override(settings, 0);
    const toolPolicy = new SessionToolPolicy(settings);
    const imageTool = desktopImageTool(settings);
    const created = await createAgentSession({
      cwd: this.config.cwd,
      agentDir: this.config.agentDir,
      settings,
      autoTitle: !params.sessionPath && !params.fork,
      authStorage,
      modelRegistry,
      model: selectedModel,
      sessionManager,
      appendSystemPrompt: params.appendSystemPrompt,
      hasUI: true,
      enableMCP: false,
      enableLsp: false,
      toolNames: imageTool ? DESKTOP_TOOLS : DESKTOP_TOOLS.filter(name => name !== IMAGE_TOOL_NAME),
      restrictToolNames: true,
      // SDK 的设置驱动注册在受限会话不运行，只通过显式入口加入原生生图工具。
      allowRestrictedCustomTools: imageTool !== undefined,
      customTools: imageTool && [imageTool],
      autoApprove: false,
      disableModelFallback: true,
      disableServerSideFallback: true,
      cacheWarming: "off",
    });

    if (deferRefresh) modelRegistry.refreshInBackground("online-if-uncached");

    const session = created.session;
    const ui = createProtocolUiContext(async (request, signal) => {
      const recording = this.recording;
      const response = await this.config.onUiRequest(request, signal);
      recording?.answered(request, response);
      return response;
    }, text => redactSdkText(text, session));
    created.setToolUIContext(ui, true);
    bindRunnerUi(session, ui);

    if (selectedModel && (selectedModel.provider !== session.model?.provider || selectedModel.id !== session.model.id)) {
      await session.dispose();
      throw new Error(`无法启用指定模型：${selectedModel.provider}/${selectedModel.id}`);
    }

    await toolPolicy.apply("yolo", true);
    this.modelRegistry = modelRegistry;
    this.session = session;
    this.toolPolicy = toolPolicy;
    this.requested = {};
    this.eventCount = 0;
    const events = new SessionEvents(session.sessionManager.getCwd(), session);
    this.events = events;
    const unsubscribeEvents = session.subscribe(rawEvent => {
      const mapped = events.map(rawEvent);
      if (!mapped) return;
      this.recording?.observe(mapped);
      if (this.recording && mapped.type === "agent_end") return;
      this.eventCount++;
      this.config.onEvent(mapped);
    });
    // 标题在 SDK 落盘后通知，不加入某一轮的消息与执行记录。
    const unsubscribeTitle = sessionManager.onSessionNameChanged(() => {
      const title = sessionManager.getSessionName();
      if (!title) return;
      this.eventCount++;
      this.config.onEvent({ type: "session_title", message: redactSdkText(title, session) });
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
    const { provider, modelId, thinkingLevel, modelSpeed, streamingBehavior } = params;
    if (Boolean(provider) !== Boolean(modelId)) throw new Error("必须同时指定模型和提供商");
    if (params.permission !== undefined && !["yolo", "always-ask-cached"].includes(params.permission)) {
      throw new Error("无效的工具权限");
    }
    const wantsModel = Boolean(provider && modelId);
    const busy = this.events?.active || session.isStreaming;
    const queued = busy && streamingBehavior !== undefined;
    const switchModel = wantsModel && (session.model?.provider !== provider || session.model?.id !== modelId);
    const permission = params.permission ?? (queued ? toolPolicy.mode : "yolo");
    if (busy) {
      if (!queued) throw new Error("会话正在运行，请选择插话或排队");
      if (switchModel || permission !== toolPolicy.mode ||
          ((wantsModel || thinkingLevel !== undefined) && thinkingLevel !== this.requested.thinkingLevel) ||
          ((wantsModel || modelSpeed !== undefined) && modelSpeed !== this.requested.modelSpeed)) {
        throw new Error("请在当前轮结束后切换模型、思考等级、响应速度或工具权限");
      }
    }

    const previous = queued ? undefined : session.getLastAssistantMessage();
    const primary = queued ? undefined : Promise.withResolvers<void>();
    if (primary) this.primary = primary.promise;
    try {
      if (!queued) {
        let model = session.model;
        if (switchModel && provider && modelId) {
          model = this.offered.find(item => item.provider === provider && item.id === modelId)
            ?? modelRegistry.find(provider, modelId);
          if (!model) {
            await modelRegistry.refreshProvider(provider, "online-if-uncached");
            model = modelRegistry.find(provider, modelId);
          }
          if (generation !== this.generation) return false;
          if (!model) throw new Error(`未在模型注册表中找到目标模型：${provider}/${modelId}`);
        }
        if (!model) throw new Error("没有可用的当前模型");
        const selection = {
          provider: model.provider, id: model.id,
          thinkingLevel: wantsModel ? thinkingLevel : thinkingLevel ?? this.requested.thinkingLevel,
          modelSpeed: wantsModel ? modelSpeed : modelSpeed ?? this.requested.modelSpeed,
        };
        const next = resolveOptions(model, selection, modelRegistry.modelsDbPath);
        selection.thinkingLevel = next.level;
        if (switchModel) await session.setModel(model);
        if (generation !== this.generation) return false;
        applyOptions(session, next, this.requested, switchModel);
        this.requested = selection;
        await toolPolicy.apply(permission);
        if (generation !== this.generation) return false;
        if (params.startedAt !== undefined) this.recording = new DesktopRecording(session, params.startedAt, permission, selection);
      }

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
      const notice = capabilityNotice(session, modelRegistry, thinkingLevel);
      if (notice) {
        this.eventCount++;
        this.config.onEvent(notice);
      }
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
            const end = await recording.finish(generation !== this.generation);
            if (end) {
              if (this.session === session && end.event.settlement) this.readContext = end.preview;
              this.eventCount++;
              this.config.onEvent(end.event);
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
      await session.abort({ reason: USER_INTERRUPT_LABEL });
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

  /** 仅查询当前会话已经结算的快照，不调用 SDK 的提示词或文件接口。 */
  public previewContext(query: Record<string, unknown> | undefined): ContextPreviewPage | null {
    return this.readContext?.(query) ?? null;
  }

  public getState(): SessionStateSnapshot {
    if (!this.session) {
      return {
        initialized: false,
        sessionId: null,
        sessionFile: null,
        provider: null,
        modelId: null,
        isStreaming: false,
        eventCount: this.eventCount,
      };
    }

    const model = this.session.model;
    return {
      initialized: true,
      sessionId: this.session.sessionId,
      sessionFile: this.session.sessionFile ?? null,
      provider: model?.provider ?? null,
      modelId: model?.id ?? null,
      isStreaming: this.session.isStreaming || this.events?.active === true,
      eventCount: this.eventCount,
    };
  }

  public async listModels(): Promise<ModelSummary[]> {
    const settings = this.session?.settings ?? await Settings.loadReadOnly(this.config);
    let registry = this.modelRegistry;
    if (!registry) {
      const authStorage = await discoverAuthStorage(this.config.agentDir, { settings });
      const modelsPath = this.config.agentDir ? path.join(this.config.agentDir, "models.yml") : undefined;
      registry = new ModelRegistry(authStorage, modelsPath, { settings });
      await registry.refresh("offline");
      this.modelRegistry = registry;
    }
    this.offered = registry.getAvailable();
    return this.offered.map(model => modelSummary(model, settings, registry.modelsDbPath));
  }

  public async dispose(): Promise<void> {
    this.generation++;
    this.readContext = undefined;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.modelRegistry = null;
    this.offered = [];
    this.events?.stopWaiting();
    this.events = undefined;
    this.toolPolicy = undefined;
    if (this.session) {
      const target = this.session;
      this.session = null;
      await target.dispose();
    }
  }
}
