import * as path from "node:path";
import {
  ModelRegistry,
  SessionManager,
  VERSION as OMP_VERSION,
  createAgentSession,
  discoverAuthStorage,
  type AgentSession,
  type AgentSessionEvent,
} from "@oh-my-pi/pi-coding-agent";
import type {
  EventBody,
  ModelSummary,
  SessionInitParams,
  SessionPromptParams,
  SessionStateSnapshot,
} from "@omp-bot/protocol";
import { probeNativeRuntime } from "./native-check.ts";
import type { AdapterConfig, SdkSessionController } from "./sdk-types.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";

/** 返回当前绑定的 @oh-my-pi/pi-coding-agent 版本号。 */
export function getOmpVersion(): string {
  return OMP_VERSION;
}

export { probeNativeRuntime };

/**
 * 将上游 AgentSessionEvent 投影为稳定、简洁的协议事件。
 * 返回 null 表示该内部事件在 M0 无需透传。
 */
function mapSessionEvent(raw: AgentSessionEvent): EventBody | null {
  switch (raw.type) {
    case "agent_start":
      return { type: "agent_start" };
    case "turn_start":
      return { type: "turn_start" };
    case "message_start":
      return {
        type: "message_start",
        role: (raw.message as { role?: string } | undefined)?.role,
      };
    case "message_update": {
      const sub = raw.assistantMessageEvent;
      if (sub.type === "text_delta") {
        return {
          type: "message_delta",
          role: "assistant",
          deltaKind: "text",
          delta: sub.delta,
        };
      }
      if (sub.type === "thinking_delta") {
        return {
          type: "message_delta",
          role: "assistant",
          deltaKind: "thinking",
          delta: sub.delta,
        };
      }
      return null;
    }
    case "message_end":
      return {
        type: "message_end",
        role: (raw.message as { role?: string } | undefined)?.role,
        payload: extractMessageSummary(raw.message),
      };
    case "tool_execution_start":
      return {
        type: "tool_start",
        toolCallId: raw.toolCallId,
        toolName: raw.toolName,
        payload: raw.args,
      };
    case "tool_execution_update":
      return {
        type: "tool_update",
        toolCallId: raw.toolCallId,
        toolName: raw.toolName,
      };
    case "tool_execution_end":
      return {
        type: "tool_end",
        toolCallId: raw.toolCallId,
        toolName: raw.toolName,
        isError: raw.isError,
        payload: raw.result,
      };
    case "turn_end":
      return { type: "turn_end" };
    case "agent_end":
      return { type: "agent_end" };
    case "auto_retry_start":
      return {
        type: "notice",
        message: `auto_retry_start attempt=${raw.attempt}/${raw.maxAttempts} delayMs=${raw.delayMs} error=${raw.errorMessage}`,
      };
    default:
      return null;
  }
}

/** 提取消息结束时的纯文本摘要，避免大对象冗余序列化。 */
function extractMessageSummary(message: unknown): { text: string } | undefined {
  if (!message || typeof message !== "object") {
    return undefined;
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") {
    return { text: content };
  }
  if (!Array.isArray(content)) {
    return undefined;
  }
  const parts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      parts.push((item as { text: string }).text);
    }
  }
  return { text: parts.join("") };
}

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
  /** 取消会话事件监听函数。 */
  private unsubscribe: (() => void) | null = null;
  /** 已转发协议事件计数。 */
  private eventCount = 0;

  public constructor(config: AdapterConfig) {
    this.config = config;
  }

  public async initSession(
    params: SessionInitParams,
  ): Promise<SessionStateSnapshot> {
    if (this.session) {
      await this.dispose();
    }

    // 非 TUI 宿主显式关闭 PTY 与自动标题，避免干扰通道或触发额外模型请求
    process.env.PI_NO_PTY = "1";
    process.env.PI_NO_TITLE = "1";
    process.env.PI_NOTIFICATIONS = "off";

    const authStorage = await discoverAuthStorage(this.config.agentDir);
    const modelsPath = this.config.agentDir
      ? path.join(this.config.agentDir, "models.yml")
      : undefined;
    const modelRegistry = new ModelRegistry(authStorage, modelsPath);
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
      sessionManager = SessionManager.create(this.config.cwd, sessionDir);
    }

    const created = await createAgentSession({
      cwd: this.config.cwd,
      agentDir: this.config.agentDir,
      authStorage,
      modelRegistry,
      model: selectedModel,
      sessionManager,
      appendSystemPrompt: params.appendSystemPrompt,
      hasUI: true,
      enableMCP: false,
      enableLsp: false,
      cacheWarming: "off",
    });

    if (deferRefresh) {
      modelRegistry.refreshInBackground("online-if-uncached");
    }

    const uiContext = createProtocolUiContext(this.config.onUiRequest);
    created.setToolUIContext(uiContext, true);

    this.modelRegistry = modelRegistry;
    this.session = created.session;
    this.eventCount = 0;
    this.unsubscribe = created.session.subscribe((rawEvent) => {
      const mapped = mapSessionEvent(rawEvent);
      if (mapped) {
        this.eventCount += 1;
        this.config.onEvent(mapped);
      }
    });

    return this.getState();
  }

  public async prompt(params: SessionPromptParams): Promise<void> {
    if (!this.session) {
      throw new Error("会话尚未初始化，请先调用 session.init");
    }
    await this.session.prompt(params.message, {
      streamingBehavior: params.streamingBehavior,
    });
  }

  public async abort(): Promise<void> {
    if (!this.session) {
      return;
    }
    await this.session.abort();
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
      isStreaming: this.session.isStreaming,
      eventCount: this.eventCount,
    };
  }

  public async listModels(): Promise<ModelSummary[]> {
    let registry = this.modelRegistry;
    if (!registry) {
      const authStorage = await discoverAuthStorage(this.config.agentDir);
      const modelsPath = this.config.agentDir
        ? path.join(this.config.agentDir, "models.yml")
        : undefined;
      registry = new ModelRegistry(authStorage, modelsPath);
      await registry.refresh("offline");
      this.modelRegistry = registry;
    }
    return registry.getAvailable().map((m) => ({
      provider: m.provider,
      id: m.id,
      name: m.name ?? m.id,
      reasoning: Boolean(m.reasoning),
      contextWindow: m.contextWindow ?? 0,
    }));
  }

  public async dispose(): Promise<void> {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.modelRegistry = null;
    if (this.session) {
      const target = this.session;
      this.session = null;
      await target.dispose();
    }
  }
}
