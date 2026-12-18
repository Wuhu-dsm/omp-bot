import type {
  AdvisorCard, AdvisorReloadRequest, AdvisorReloadResult, AdvisorSettingsSnapshot, AdvisorSummary,
  ComputerPreferences, ContextPreviewPage, ContextPreviewQuery, EventBody, GoalModeSnapshot,
  HostJobRef, LocalShellFact, MessageEndPayload, ModelSummary, PauseModeSnapshot, PlanModeSnapshot,
  PreciseModeSnapshot, RecordedJobOutcome, RecordedTurn, ScheduleSnapshot, ServiceDirectory,
  ServiceItem, ServiceStopResult, SessionCancelJobResult, SessionCapabilitiesSnapshot,
  SessionCloneBranchParams, SessionCloneBranchResult, SessionGoalActionParams, SessionInitParams,
  SessionJobInspectionResult, SessionJobsListResult, SessionListJobsParams, SessionPauseSetParams,
  SessionPlanEnterParams, SessionPlanReviewResolveParams, SessionPlanReviewResolveResult,
  SessionPlanSaveParams, SessionPlanSaveResult, SessionPlanUpdateDraftParams,
  SessionPlanUpdateDraftResult, SessionPreciseToggleParams, SessionPromptParams,
  SessionReadServiceLogsParams, SessionReadServiceLogsResult, SessionScheduleAddParams,
  SessionScheduleAddResult, SessionScheduleCancelParams, SessionScheduleCancelResult,
  SessionScheduleRunNowParams, SessionScheduleRunNowResult, SessionStateSnapshot,
  SubagentCommand, TerminalKillParams, TerminalResizeParams, TerminalWriteParams,
  UiRequestBody, UiResponseBody,
} from "@omp-bot/protocol";

/** 控制面结构化错误码枚举。 */
export type HostErrorCode =
  | "TAB_NOT_FOUND"
  | "SESSION_LOCKED"
  | "TAB_BUSY"
  | "VERSION_MISMATCH"
  | "WORKER_START_FAILED"
  | "WORKER_DISCONNECTED"
  | "WORKER_CRASHED_UNKNOWN_OUTCOME"
  | "EDIT_RESULT_UNKNOWN"
  | "COMMAND_TIMEOUT"
  | "COMMAND_FAILED";

/** 携带机器可读错误码的控制面异常类型。 */
export class HostError extends Error {
  /** 结构化错误码。 */
  public readonly code: HostErrorCode;
  /** 关联的 Tab 标识（如适用）。 */
  public readonly tabId?: string;
  /** 关联的运行时纪元编号（如适用）。 */
  public readonly runtimeEpoch?: number;

  public constructor(
    code: HostErrorCode,
    message: string,
    extra?: {
      /** 关联 Tab ID。 */
      tabId?: string;
      /** 关联运行时纪元。 */
      runtimeEpoch?: number;
    },
  ) {
    super(message);
    this.name = "HostError";
    this.code = code;
    this.tabId = extra?.tabId;
    this.runtimeEpoch = extra?.runtimeEpoch;
  }
}

/** 单个 Tab 槽位的运行时状态。 */
export type TabStatus =
  | "asleep"
  | "starting"
  | "ready"
  | "crashed"
  | "disposed";

/** 注册新 Tab 槽位的输入参数。 */
export interface RegisterTabInput {
  /** 可选自定义 Tab ID（省略时自动生成）。 */
  tabId?: string;
  /** 该 Tab 绑定的目标工作区绝对路径。 */
  cwd: string;
  /** 可选初始关联的持久化会话路径。 */
  sessionPath?: string;
  /** 是否延迟拉起 Worker 进程（默认 true，0 进程注册）。 */
  deferStart?: boolean;
}

/** 对外暴露的 Tab 槽位描述符快照。 */
export interface TabDescriptor {
  /** Tab 唯一标识。 */
  tabId: string;
  /** 绑定的目标工作区路径。 */
  cwd: string;
  /** 当前运行态状态。 */
  status: TabStatus;
  /** 单调递增运行时纪元号（每次启动 Worker 递增）。 */
  runtimeEpoch: number;
  /** 当前活跃 Worker 进程 PID（休眠或未启动时为 null）。 */
  pid: number | null;
  /** 当前绑定的持久化会话路径（内存会话或未初始化时为 null）。 */
  sessionPath: string | null;
  /** 是否正在流式生成回复。 */
  isStreaming: boolean;
  /** 最近一次活跃交互的时间戳（毫秒）。 */
  lastActiveAt: number;
  /** 当前进程里启用和活动的顾问快照；冷态不保留。 */ advisors?: AdvisorSummary;
}

/** 受管 Worker 启动配置（支持编译单文件或开发源码直跑）。 */
export interface WorkerLaunchConfig {
  /** 编译后的 Worker 可执行文件路径（如 dist/worker/omp-bot-worker.exe）。 */
  workerExecutable: string;
  /** 可选附加前置参数（例如开发期传 ["packages/worker/src/main.ts"] 配合 bun 路径）。 */
  workerPrefixArgs?: string[];
  /** 可选独立 Agent 配置目录（省略则共享本机 ~/.omp/agent）。 */
  agentDir?: string;
  /** 可选独立原生插件缓存目录（映射至 PI_NATIVES_DIR）。 */
  nativesDir?: string;
  /** 临时令牌文件存放目录（默认 os.tmpdir()）。 */
  tempDir?: string;
  /** 活跃 Worker 软上限（默认 6；超限时仅休眠完全空闲的 LRU Tab）。 */
  maxActiveWorkers?: number;
  /** 空闲自动休眠阈值（毫秒，默认 10 分钟；设为 0 禁用定时休眠）。 */
  idleSleepMs?: number;
  /** 空闲巡检周期（毫秒，默认 60 秒）。 */
  idleCheckIntervalMs?: number;
  /** Worker 启动握手超时时长（毫秒，默认 30 秒）。 */
  startupTimeoutMs?: number;
  /** 默认要求 M2-S1.5 完整握手能力；仅成对回滚时显式传 false。 */
  requireS15?: boolean;
  /** 启用桌面委派、定向控制及其依赖的 S1.5 能力。 */
  requireS2?: boolean;
}

/** 控制面向外统一推送的事件联合体。 */
export type HostControlEvent =
  | {
      /** Tab 状态变更事件。 */
      kind: "tab_status";
      /** 目标 Tab 标识。 */
      tabId: string;
      /** 变更后的 Tab 描述符快照。 */
      tab: TabDescriptor;
    }
  | {
      /** Worker 异常崩溃或管道意外中断事件。 */
      kind: "tab_crashed";
      /** 目标 Tab 标识。 */
      tabId: string;
      /** 崩溃时的运行时纪元号。 */
      runtimeEpoch: number;
      /** 退出码（若已捕获）。 */
      exitCode: number | null;
      /** 故障说明。 */
      reason: string;
    }
  | {
      /** 来自底层活跃会话的实时流式事件。 */
      kind: "session_event";
      /** 来源 Tab 标识。 */
      tabId: string;
      /** 来源运行时纪元号。 */
      runtimeEpoch: number;
      /** 协议层事件负载。 */
      event: EventBody;
    }
  | {
      /** 来自活跃会话的双向 UI 交互请求（经 F-UI-ORIGIN 登记）。 */
      kind: "ui_request";
      /** 来源 Tab 标识。 */
      tabId: string;
      /** 来源运行时纪元号。 */
      runtimeEpoch: number;
      /** 全局唯一 UI 请求 ID（回复时原样传回 respondUi）。 */
      requestId: string;
      /** UI 交互请求体。 */
      request: UiRequestBody;
    };

/** 冷态历史会话目录查询过滤条件。 */
export interface ColdSessionQuery {
  /** 可选按目标工作目录精确过滤。 */
  cwd?: string;
  /** 最大返回条数（默认 100）。 */
  limit?: number;
}

/** 冷态历史会话列表摘要条目。 */
export interface ColdSessionSummary {
  /** 会话唯一标识（来自 session 头）。 */
  sessionId: string;
  /** 会话文件绝对路径。 */
  sessionPath: string;
  /** 会话绑定的工作区目录。 */
  cwd: string;
  /** 会话标题（兼容 v3 标题槽、header.title 与 title_change）。 */
  title: string;
  /** 会话创建时间（ISO 字符串）。 */
  createdAt: string;
  /** 文件最后修改时间戳（毫秒）。 */
  updatedAtMs: number;
  /** 文件物理字节大小。 */
  sizeBytes: number;
}

/** 冷态历史检索命中结果。 */
export interface ColdSearchHit {
  /** 命中的会话摘要。 */
  session: ColdSessionSummary;
  /** 命中来源类型（元数据或正文）。 */
  matchSource: "metadata" | "transcript";
  /** 围绕关键词截取的文本摘录。 */
  snippet: string;
}

/** 冷态历史中一条对话或独立的本机运行事实。 */
export interface ColdTranscriptEntry {
  /** 本地 Bash 的脱敏快照；不当作用户消息或模型工具记录。 */
  localShell?: LocalShellFact;
  /** 仅在本轮首条用户消息上挂载，普通外部历史没有回看元数据。 */
  recording?: RecordedTurn;
  /** 只有作业证据、没有整轮结算时挂在首条用户消息上。已结算轮沿用 recording.jobs。 */
  jobs?: RecordedJobOutcome[];
  /** 同一桌面轮覆盖的连续消息数，含中途插话。 */
  messageCount?: number;
  /** 原生活动父链中紧接此项交付的意见；不作为用户或助手消息计数。 */
  advisorCards?: AdvisorCard[];
  /** 条目唯一 ID（若存在）。 */
  entryId?: string;
  /** 未索引旧日志的用户定位，提交时按原始快照交给 SDK 迁移。 */
  legacyTarget?: {
    /** 原始 UTF-8 日志的 SHA-256 十六进制摘要，包含全部空白。 */
    snapshot: string;
    /** 从零开始的消息序号，工具等不可见消息也占位。 */
    messageIndex: number;
  };
  /** 本轮录制所在活动路径上的 SDK 结算条目 ID。 */
  settlementId?: string;
  /** 对话角色或独立的本机运行。 */
  role: "user" | "assistant" | "localShell";
  /** 提取后的纯文本内容。 */
  text: string;
  /** 只传递已知异常终态，不暴露供应商的原始错误详情。 */
  outcome?: "error" | "aborted";
  /** 历史回复实际使用的提供商。 */
  provider?: string;
  /** 历史回复实际使用的模型。 */
  modelId?: string;
  /** 与实时消息同口径的词元、模型请求耗时及费用，不包含推理内容。 */
  usage?: MessageEndPayload["usage"];
  /** 条目时间戳（ISO 字符串，若存在）。 */
  timestamp?: string;
  /** 历史活动分支末尾记录的计划模式冷态指示（不唤醒 Worker）。 */
  plan?: PlanModeSnapshot;
  /** 历史活动分支末尾记录的精准模式冷态指示（不唤醒 Worker）。 */
  precise?: PreciseModeSnapshot;
  /** 历史活动分支末尾记录的目标自治模式冷态快照（不唤醒 Worker）。 */
  goal?: GoalModeSnapshot;
  /** 历史会话末尾记录的待触发定时任务冷态快照（不唤醒 Worker）。 */
  schedule?: ScheduleSnapshot;
}

/** 顾问热应用汇总；未启动的会话不纳入。 */
export interface AdvisorApplyResult {
  /** 指定会话的实际配置；尚未启动时不存在。 */ current?: AdvisorReloadResult;
  /** 重载成功与失败数量。 */ application: NonNullable<AdvisorSettingsSnapshot["application"]>;
}

/** 面向桌面壳（Electron IPC）及未来远端传输的统一控制面接口。 */
export interface HostControlFacade {
  /** 注册一个 Tab 槽位（默认 deferStart 懒启动）。 */
  registerTab(input: RegisterTabInput): TabDescriptor;
  /** 显式激活 Tab 并拉起受管 Worker 进程。 */
  activateTab(tabId: string): Promise<TabDescriptor>;
  /** 主动优雅休眠指定 Tab，释放底层 OS 进程与内存。 */
  sleepTab(tabId: string): Promise<void>;
  /** 关闭并销毁指定 Tab（释放进程与写者锁）。 */
  closeTab(tabId: string): Promise<void>;
  /** 获取全部已注册 Tab 的快照列表。 */
  listTabs(): TabDescriptor[];
  /** 获取当前处于运行/启动中的活跃 Worker 数量。 */
  getActiveWorkerCount(): number;

  /** 初始化或恢复指定 Tab 的 AgentSession（自动按需激活 Worker 并校验 F-OWN 锁）。 */
  initSession(
    tabId: string,
    params: SessionInitParams,
  ): Promise<SessionStateSnapshot>;
  /** 向指定 Tab 发起一轮对话。 */
  sendPrompt(
    tabId: string,
    params: SessionPromptParams,
  ): Promise<{
    /** 该轮对话是否完成。 */
    completed: boolean;
  }>;
  /** 中断指定 Tab 当前流式输出。 */
  abortSession(tabId: string): Promise<{
    /** 是否触发中断。 */
    aborted: boolean;
  }>;
  /** 仅向既有实例发送，不唤醒或排入下一轮。 */
  controlSubagent(tabId: string, epoch: number, command: SubagentCommand): Promise<boolean>;
  /** 在不中断当前流式运行的前提下，从已完成历史节点克隆独立分支。 */
  cloneBranch(tabId: string, epoch: number, params: SessionCloneBranchParams): Promise<SessionCloneBranchResult>;
  /** 进入只读计划模式（冷态按需唤醒 Worker）。 */
  planEnter(tabId: string, params?: SessionPlanEnterParams): Promise<PlanModeSnapshot>;
  /** 退出计划模式并恢复原工具与原模型。 */
  planExit(tabId: string): Promise<PlanModeSnapshot>;
  /** 实时写回当前会话的 local:// 计划草案。 */
  planUpdateDraft(tabId: string, params: SessionPlanUpdateDraftParams): Promise<SessionPlanUpdateDraftResult>;
  /** 结算当前计划审阅决策（compact / execute / keep / refine）。 */
  planReviewResolve(tabId: string, params: SessionPlanReviewResolveParams): Promise<SessionPlanReviewResolveResult>;
  /** 另存当前计划文件到本地路径，不关闭审阅。 */
  planSave(tabId: string, params?: SessionPlanSaveParams): Promise<SessionPlanSaveResult>;
  /** 开关或切换精准模式（冷会话按需唤醒）。 */
  preciseToggle(tabId: string, params?: SessionPreciseToggleParams): Promise<PreciseModeSnapshot>;
  /** 控制目标自治模式生命周期。 */
  goalAction(tabId: string, params: SessionGoalActionParams): Promise<GoalModeSnapshot>;
  /** 设置当前会话全局暂停闸门状态。 */
  pauseSet(tabId: string, params: SessionPauseSetParams): Promise<PauseModeSnapshot>;
  /** 查询当前会话待触发定时任务。 */
  scheduleList(tabId: string): Promise<ScheduleSnapshot>;
  /** 添加跨休眠定时提示。 */
  scheduleAdd(tabId: string, params: SessionScheduleAddParams): Promise<SessionScheduleAddResult>;
  /** 取消单条或全部定时提示。 */
  scheduleCancel(tabId: string, params?: SessionScheduleCancelParams): Promise<SessionScheduleCancelResult>;
  /** 立即派发指定定时提示。 */
  scheduleRunNow(tabId: string, params: SessionScheduleRunNowParams): Promise<SessionScheduleRunNowResult>;
  /** 查询指定 Tab 的实时会话状态。 */
  getSessionState(tabId: string): Promise<SessionStateSnapshot>;
  /** 查询指定 Tab 当前可用模型摘要列表。 */
  listModels(tabId: string): Promise<ModelSummary[]>;
  /** 通知活跃会话重读模型；传入插件清单时只替换指定工作区的 Worker，不唤醒冷会话。 */
  invalidateModels(cwd?: string, trustedProviders?: string[]): Promise<void>;
  /** 查询指定热会话；或向当前配置目录内的热会话应用顾问设置。 */
  reloadAdvisors(params: AdvisorReloadRequest, tabId?: string): Promise<AdvisorApplyResult>;
  /** 只读取已就绪 Tab 的最近结算预览，不启动 Worker。 */
  previewContext(tabId: string, query: ContextPreviewQuery): Promise<ContextPreviewPage | null>;
  /** 只读查询指定 Tab 的能力诊断快照（冷态返回 inactive，不拉起 Worker）。 */
  getSessionCapabilities(tabId: string): Promise<SessionCapabilitiesSnapshot>;
  /** 只读列出指定 Tab 的后台作业列表（冷态返回 inactive，不拉起 Worker）。 */
  listSessionJobs(
    tabId: string,
    params?: SessionListJobsParams,
  ): Promise<SessionJobsListResult>;
  /** 按作业引用按需查询单条作业详情（核对 Tab 与纪元，不拉起 Worker）。 */
  inspectSessionJob(ref: HostJobRef): Promise<SessionJobInspectionResult>;
  /** 按作业引用取消当前所有者范围内的单条后台作业（不拉起 Worker）。 */
  cancelSessionJob(ref: HostJobRef): Promise<SessionCancelJobResult>;
  /** 更新全部活动实例及后续新建和恢复的会话，不启动额外 Worker。 */
  setComputer(value: ComputerPreferences): Promise<void>;
  /** 查询当前纪元持有的项目服务；不激活冷会话。 */
  listProjectServices(tabId: string, epoch: number): Promise<ServiceDirectory>;
  /** 按确认时的项目、代次和租约影响复核停止。 */
  stopProjectService(tabId: string, epoch: number, item: ServiceItem): Promise<ServiceStopResult>;
  /** 只读查询后台项目服务日志（不唤醒冷会话）。 */
  readProjectServiceLogs(tabId: string, epoch: number, params: SessionReadServiceLogsParams): Promise<SessionReadServiceLogsResult>;
  /** 向活跃 Agent 交互式 PTY 写入用户输入。 */
  terminalWrite(tabId: string, epoch: number, params: TerminalWriteParams): Promise<boolean>;
  /** 调整活跃 Agent 交互式 PTY 尺寸。 */
  terminalResize(tabId: string, epoch: number, params: TerminalResizeParams): Promise<boolean>;
  /** 仅终止指定 Agent 交互式 PTY 命令（不中断整轮）。 */
  terminalKill(tabId: string, epoch: number, params: TerminalKillParams): Promise<boolean>;

  /** 回复跨 Tab UI 交互请求（校验 F-UI-ORIGIN 归属与 runtimeEpoch）。 */
  respondUi(requestId: string, response: UiResponseBody): boolean;

  /** 冷态列出历史会话摘要（0 Worker 启动）。 */
  listColdSessions(query?: ColdSessionQuery): Promise<ColdSessionSummary[]>;
  /** 冷态搜索历史会话（元数据 + 缓存提取纯对话正文，0 Worker 启动）。 */
  searchColdSessions(query: string, limit?: number): Promise<ColdSearchHit[]>;
  /** 冷态读取指定会话的对话正文条目（0 Worker 启动）。 */
  readColdTranscript(
    sessionPath: string,
    limit?: number,
  ): Promise<ColdTranscriptEntry[]>;

  /** 订阅控制面统一事件流，返回退订函数。 */
  subscribe(listener: (event: HostControlEvent) => void): () => void;
  /** 释放控制面全部活跃 Worker 与定时器。 */
  dispose(): Promise<void>;
}
