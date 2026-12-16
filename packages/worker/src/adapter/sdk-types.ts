import type {
  ContextPreviewPage,
  EventBody,
  ModelSummary,
  RuntimeSleepIfIdleParams,
  RuntimeSleepIfIdleResult,
  SessionCancelJobParams,
  SessionCancelJobResult,
  SessionCapabilitiesSnapshot,
  SessionInitParams,
  SessionInspectJobParams,
  SessionJobInspectionResult,
  SessionJobsListResult,
  SessionListJobsParams,
  SessionPromptParams,
  SessionStateSnapshot,
  UiRequestBody,
  UiResponseBody,
} from "@omp-bot/protocol";

/** 改发持久化结果不确定，不能将其作为可直接重试的普通命令失败。 */
export class EditResultUnknown extends Error {
  constructor(cause?: unknown) {
    super("无法确认改发结果，请重新读取会话记录", { cause });
  }
}

/** 适配器初始化配置（由 Bridge 传入，不包含任何上游 SDK 类型）。 */
export interface AdapterConfig {
  /** 会话工作目录（绝对路径）。 */
  cwd: string;
  /** 可选独立 Agent 配置目录（未传则复用默认 ~/.omp/agent）。 */
  agentDir?: string;
  /** 仅在宿主明确要求整组新能力时启用候选策略。 */
  requireS15?: boolean;
  /** 事件推送回调。 */
  onEvent: (event: EventBody) => void;
  /** 双向 UI 交互请求回调。 */
  onUiRequest: (request: UiRequestBody, signal?: AbortSignal) => Promise<UiResponseBody>;
}

/** 适配器对外暴露的纯业务会话操控句柄（M2-S1.5 冻结契约）。 */
export interface SdkSessionController {
  /** 初始化底层 AgentSession 并解析模型。 */
  initSession(params: SessionInitParams): Promise<SessionStateSnapshot>;
  /** 直接发起并等待一轮对话，或投递到正在运行的轮次。返回是否结束而非仅排队。 */
  prompt(params: SessionPromptParams): Promise<boolean>;
  /** 中断当前回复，返回是否有运行被中断。 */
  abort(): Promise<boolean>;
  /** 获取当前会话状态快照（含可选作业与命名服务摘要）。 */
  getState(): SessionStateSnapshot;
  /** 返回当前可用的模型摘要列表。 */
  listModels(): Promise<ModelSummary[]>;
  /** 标记凭据、模型设置及选择缓存失效，不打断当前请求。 */
  invalidateModels(): void;
  /** 从最近已结算的上下文查询脱敏分页，不唤醒会话。 */
  previewContext(query: Record<string, unknown> | undefined): ContextPreviewPage | null;
  /** 只读获取当前会话的能力、入口与拒绝原因快照（不触发初始化或模型请求）。 */
  getCapabilities(): SessionCapabilitiesSnapshot;
  /** 只读获取当前会话运行中及最近结束的后台作业列表（不消费结果、不续期）。 */
  listJobs(params?: SessionListJobsParams): SessionJobsListResult;
  /** 按作业引用按需查询单条作业详情（脱敏、有上限、不授予文件访问权）。 */
  inspectJob(params: SessionInspectJobParams): SessionJobInspectionResult;
  /** 在当前所有者范围内取消单条后台作业（受理不等于进程已退出）。 */
  cancelJob(params: SessionCancelJobParams): SessionCancelJobResult;
  /** 在 Worker 内完成最终空闲判定并决定是否进入条件停机。 */
  trySleepIfIdle(params?: RuntimeSleepIfIdleParams): Promise<RuntimeSleepIfIdleResult>;
  /** 释放底层会话与相关后台资源。 */
  dispose(): Promise<void>;
}
