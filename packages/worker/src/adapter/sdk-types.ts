import type {
  ComputerPreferences,
  ContextPreviewPage,
  EventBody,
  ModelSummary,
  PlanModeSnapshot,
  RuntimeSleepIfIdleParams,
  RuntimeSleepIfIdleResult,
  ServiceDirectory, ServiceItem, ServiceStopResult,
  SessionCancelJobParams,
  SessionCancelJobResult,
  SessionCapabilitiesSnapshot,
  SessionCloneBranchParams,
  SessionCloneBranchResult,
  SessionInitParams,
  SessionInspectJobParams,
  SessionJobInspectionResult,
  SessionJobsListResult,
  SessionListJobsParams,
  SessionPlanEnterParams,
  SessionPlanReviewResolveParams,
  SessionPlanReviewResolveResult,
  SessionPlanSaveParams,
  SessionPlanSaveResult,
  SessionPlanUpdateDraftParams,
  SessionPlanUpdateDraftResult,
  SessionPromptParams,
  SessionReadServiceLogsParams,
  SessionReadServiceLogsResult,
  SessionStateSnapshot,
  SubagentCommand,
  TerminalKillParams,
  TerminalResizeParams,
  TerminalWriteParams,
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
  /** 成对启用桌面委派策略、树事件和定向控制。 */
  requireS2?: boolean;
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
  /** 只操作当前主轮中仍可控的本地实例。 */
  controlSubagent(command: SubagentCommand): Promise<boolean>;
  /** 在不中断当前流式运行的前提下，从指定已完成历史节点克隆独立分支。 */
  cloneBranch(params: SessionCloneBranchParams): Promise<SessionCloneBranchResult>;
  /** 进入只读计划模式并按需临时切换 @plan 模型。 */
  planEnter(params?: SessionPlanEnterParams): Promise<PlanModeSnapshot>;
  /** 退出计划模式并还原进入前的工具集与模型。 */
  planExit(): Promise<PlanModeSnapshot>;
  /** 将用户在源码区修改的计划文本写回当前 local:// 草案。 */
  planUpdateDraft(params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult>;
  /** 结算当前计划审阅决策（压缩/清空/保留执行或批注打回）。 */
  planReviewResolve(params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult>;
  /** 另存当前计划正文至本地文件，不关闭审阅。 */
  planSave(params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult>;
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
  inspectJob(params: SessionInspectJobParams): Promise<SessionJobInspectionResult>;
  /** 在当前所有者范围内取消单条后台作业（受理不等于进程已退出）。 */
  cancelJob(params: SessionCancelJobParams): SessionCancelJobResult;
  /** 同步桌面用户设定的电脑能力与前台接管策略。 */
  setComputer(value: ComputerPreferences): Promise<void>;
  /** 只读查询当前项目的服务与租约。 */
  listProjectServices(): Promise<ServiceDirectory>;
  /** 再次核对当前租约、代次和预期影响。 */
  stopProjectService(item: ServiceItem): Promise<ServiceStopResult>;
  /** 只读查询后台项目服务实时日志与脱敏命令。 */
  readProjectServiceLogs(params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult>;
  /** 向活跃 Agent 交互式 PTY 写入输入。 */
  terminalWrite(params: TerminalWriteParams): boolean;
  /** 调整活跃 Agent 交互式 PTY 尺寸。 */
  terminalResize(params: TerminalResizeParams): boolean;
  /** 仅终止指定 Agent 交互式 PTY 命令（不中断整轮）。 */
  terminalKill(params: TerminalKillParams): boolean;
  /** 在 Worker 内完成最终空闲判定并决定是否进入条件停机。 */
  trySleepIfIdle(params?: RuntimeSleepIfIdleParams): Promise<RuntimeSleepIfIdleResult>;
  /** 释放底层会话与相关后台资源。 */
  dispose(): Promise<void>;
}
