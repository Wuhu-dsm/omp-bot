import type {
  EventBody,
  ModelSummary,
  SessionInitParams,
  SessionPromptParams,
  SessionStateSnapshot,
  UiRequestBody,
  UiResponseBody,
} from "@omp-bot/protocol";

/** 适配器初始化配置（由 Bridge 传入，不包含任何上游 SDK 类型）。 */
export interface AdapterConfig {
  /** 会话工作目录（绝对路径）。 */
  cwd: string;
  /** 可选独立 Agent 配置目录（未传则复用默认 ~/.omp/agent）。 */
  agentDir?: string;
  /** 事件推送回调。 */
  onEvent: (event: EventBody) => void;
  /** 双向 UI 交互请求回调。 */
  onUiRequest: (request: UiRequestBody) => Promise<UiResponseBody>;
}

/** 适配器对外暴露的纯业务会话操控句柄。 */
export interface SdkSessionController {
  /** 初始化底层 AgentSession 并解析模型。 */
  initSession(params: SessionInitParams): Promise<SessionStateSnapshot>;
  /** 发起一轮对话并等待流式执行结束。 */
  prompt(params: SessionPromptParams): Promise<void>;
  /** 中断当前进行中的回复。 */
  abort(): Promise<void>;
  /** 获取当前会话状态快照。 */
  getState(): SessionStateSnapshot;
  /** 返回当前可用的模型摘要列表。 */
  listModels(): Promise<ModelSummary[]>;
  /** 释放底层会话与相关后台资源。 */
  dispose(): Promise<void>;
}
