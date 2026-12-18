import type { InputAttachment, InputImagePosition } from "./input.ts";
import type { AdvisorCard, AdvisorSummary } from "./advisors.ts";
import type { LocalShellFact, LocalShellMode } from "./local-shell.ts";
import type { ModelOptions, ModelSummary } from "./models.ts";
import type { DelegationPreview, SubagentEvent, SubagentOrigin } from "./subagents.ts";
import type { SessionJobsSummary, SessionServicesSummary } from "./jobs.ts";
import type { ComputerPreferences } from "./computer.ts";
import type { AnswerRow, TurnSettlement } from "./recording.ts";
import type { TurnDiffSummary } from "./turn-diff.ts";
import type { PlanModeSnapshot, PlanReviewResolvedPayload, PlanReviewState } from "./plan-types.ts";
import type { TerminalClosedPayload, TerminalDataPayload, TerminalOpenedPayload } from "./terminal.ts";
import type { GoalModeSnapshot, PauseModeSnapshot, PreciseModeSnapshot, ScheduledPromptItem, ScheduleFiredPayload, ScheduleSnapshot } from "./workflow-types.ts";

export { DESKTOP_TURN, type AnswerRow, type RecordedTurn, type TurnSettlement } from "./recording.ts";
export type { MessageEndPayload, ToolEventPayload, ToolImageRef, ToolSnapshot } from "./turn-payloads.ts";

/** 协议版本号，用于宿主与 Worker 握手协商。 */
export const PROTOCOL_VERSION = 1;
/** 单条逻辑二进制帧的最大字节数（16 MiB）。 */
export const MAX_FRAME_PAYLOAD_BYTES = 16 * 1024 * 1024;
/** 线缆帧类型枚举。 */
export type FrameKind = "hello" | "hello_ack" | "request" | "accepted" | "result" | "event" | "ui_request" | "ui_response";

/** 二进制帧头结构（位于 8 字节长度前缀之后）。 */
export interface FrameHeader {
  /** 帧类型标识。 */ kind: FrameKind;
  /** 关联请求 ID（适用于 request/accepted/result/ui_request/ui_response）。 */ requestId?: string;
  /** 单调递增的运行时纪元编号。 */ runtimeEpoch?: number;
  /** 单调递增的事件序号（仅 event 帧携带）。 */ seq?: number;
  /** 发送时间戳（毫秒 Unix 时间戳）。 */ timestamp: number;
}
/** 解码后的完整协议帧对象。 */
export interface DecodedFrame<TBody = unknown> {
  /** 帧头元数据。 */ header: FrameHeader;
  /** JSON 解码后的帧体负载。 */ body: TBody;
}
/** 宿主发送给 Worker 的鉴权握手请求体。 */
export interface HelloRequestBody {
  /** 一次性认证令牌（来自宿主临时令牌文件）。 */ token: string;
  /** 客户端名称标识。 */ clientName: string;
  /** 客户端声明的协议版本号。 */ protocolVersion: number;
}
/** 原生插件装载状态诊断摘要。 */
export interface NativeRuntimeInfo {
  /** 原生插件是否已成功加载。 */ loaded: boolean;
  /** 宿主显式传入的原生插件缓存目录（PI_NATIVES_DIR）。 */ nativesDir: string | null;
  /** 原生插件加载版本或状态说明。 */ detail: string;
}
/** Worker 返回给宿主的握手确认响应体。 */
export interface HelloAckBody {
  /** 协商通过的协议版本号。 */ protocolVersion: number;
  /** 当前 Worker 运行时纪元号。 */ runtimeEpoch: number;
  /** 内嵌的 @oh-my-pi/pi-coding-agent 版本号。 */ ompVersion: string;
  /** Worker 当前进程 PID。 */ pid: number;
  /** Worker 当前工作目录。 */
  cwd: string;
  /** 原生插件加载摘要。 */
  nativeInfo: NativeRuntimeInfo;
  /** Worker 当前暴露的能力标识清单。 */
  capabilities: string[];
}

/** Worker 协议支持的命令名称联合类型（含 M1 既有与 M2-S1.5 冻结契约）。 */
export type WorkerCommandName =
  | "ping"
  | "providers.catalog" | "providers.detail" | "providers.refresh" | "providers.usage"
  | "providers.login" | "providers.next" | "providers.answer" | "providers.cancel" | "providers.logout" | "providers.prefer"
  | "session.invalidate_models" | "session.reload_advisors"
  | "session.init" | "session.set_computer"
  | "session.prompt" | "session.abort" | "session.get_state"
  | "session.list_models"
  | "session.context_preview"
  | "session.get_capabilities"
  | "session.list_jobs"
  | "session.inspect_job" | "session.cancel_job"
  | "session.list_services" | "session.stop_service" | "session.read_service_logs"
  | "session.control_subagent"
  | "session.clone_branch"
  | "session.plan_enter" | "session.plan_exit" | "session.plan_update_draft" | "session.plan_review_resolve" | "session.plan_save"
  | "session.precise_toggle" | "session.goal_action" | "session.pause_set"
  | "session.schedule_list" | "session.schedule_add" | "session.schedule_cancel" | "session.schedule_run_now"
  | "terminal.write" | "terminal.resize" | "terminal.kill"
  | "runtime.sleep_if_idle"
  | "runtime.shutdown";

/** 初始化会话命令参数。 */
export interface SessionInitParams {
  /** 由宿主统一注入；不信任页面中的单次会话参数。 */ computer?: ComputerPreferences;
  /** 主进程逐文件核准的供应商插件，禁止从渲染器透传。 */ trustedProviders?: string[];
  /** 目标模型供应商 ID（如 workbuddy）。 */ provider?: string;
  /** 目标模型 ID（如 cn:deepseek-v4-flash）。 */ modelId?: string;
  /** 可选系统提示词附加说明。 */ appendSystemPrompt?: string;
  /** 是否临时运行，不落盘；未传且未指定 sessionPath 时默认为 true。 */ ephemeral?: boolean;
  /** 优先打开已有持久化会话的绝对 JSONL 路径。 */ sessionPath?: string;
  /** 首次续写分支时，由宿主核准来源并创建新文件。 */
  fork?: {
    /** 已索引的来源会话文件。 */ sourcePath: string;
    /** 桌面轮首条用户消息标识，旧记录使用末条助手消息标识。 */ anchorId: string;
    /** 指定继承的桌面结算条目，同轮首可能有多条路径。 */ settlementId?: string;
    /** 仅继承到本轮第几个问答（从零开始，不含审批）。 */ answerIndex?: number;
    /** 独立会话的初始标题。 */ title: string;
  };
  /** 是否优先使用离线模型目录加速启动，默认 true。 */ deferProviderRefresh?: boolean;
  /** 手动本地命令启动内核，不允许后台联网发现供应商。 */ localOnly?: boolean;
}

/** 已索引的用户条目标识；无索引旧日志只能凭完整快照与原消息序号迁移。 */
export type UserEntryTarget = string | {
  /** 迁移前原始日志的 SHA-256 十六进制摘要。 */ snapshot: string;
  /** 全部 message 条目中的序号（从零开始，包含工具消息）。 */ messageIndex: number;
};
/** 改发是独占主请求，不能作为插话或后续排队消息交付。 */
export type SessionPromptParams = ModelOptions & {
  /** 用户输入的文本消息。 */ message: string;
  /** 由桌面端明确选择的真实附件。 */ attachments?: InputAttachment[];
  /** 图片在正文的有序位置，附件下标只引用同一请求内的授权文件。 */ imagePositions?: InputImagePosition[];
  /** 仅显式手动提交可运行本机命令。 */ localBash?: LocalShellMode;
  /** 本轮选择的模型供应商；与 modelId 一同指定。 */ provider?: string;
  /** 本轮选择的模型 ID；与 provider 一同指定。 */ modelId?: string;
  /** 本轮本地工具审批策略；新会话默认免审批，显式拒绝仍优先。 */ permission?: "yolo" | "always-ask-cached";
  /** 桌面提交时间（毫秒），含首次启动耗时；插话不另开结算。 */ startedAt?: number;
} & (
  | {
    /** 当模型正在流式输出时的投递策略。 */ streamingBehavior?: "steer" | "followUp";
    /** 窗口发出插话时从 agent_start 获得的目标轮次，附件准备迟到时不得改投。 */ steerTurnId?: string;
    /** 普通投递不切换历史。 */ editTarget?: never;
    /** 只有改发能提交历史原图的新坐标。 */ editImageOffsets?: never;
  }
  | {
    /** 改发必须独占主请求。 */ streamingBehavior?: never;
    /** 改发不指定正在运行的插话轮次。 */ steerTurnId?: never;
    /** 当前活动路径中要替换的用户条目。 */ editTarget: UserEntryTarget;
    /** 改发只移动该条目原图的坐标；不能变更原件数量、顺序或身份。 */ editImageOffsets?: number[];
  }
);

/** 活会话非破坏性克隆分支参数（不中断当前运行，不修改原会话叶节点）。 */
export interface SessionCloneBranchParams {
  /** 来源轮首用户条目标识，或旧记录的助手条目标识。 */ anchorId: string;
  /** 指定继承的桌面结算条目，同轮首可能有多条路径。 */ settlementId?: string;
  /** 仅继承到本轮第几个问答（从零开始，不含审批）。 */ answerIndex?: number;
  /** 新分支会话的初始标题。 */ title: string;
}

/** 活会话非破坏性克隆分支结果。 */
export interface SessionCloneBranchResult {
  /** 新分支会话唯一标识。 */ sessionId: string;
  /** 新分支持久化 JSONL 绝对路径。 */ sessionPath: string;
  /** 写入新分支的会话标题。 */ title: string;
}

/** 命令请求帧体。 */
export interface RequestBody {
  /** 目标命令名称。 */ command: WorkerCommandName;
  /** 命令负载参数。 */ params?: Record<string, unknown>;
}

/** 命令受理回执帧体（两阶段回执第一阶段）。 */
export interface AcceptedBody {
  /** 被受理的命令名称。 */
  command: WorkerCommandName;
}

/** 命令终态回执帧体（两阶段回执第二阶段）。 */
export interface ResultBody<TData = unknown> {
  /** 是否执行成功。 */
  ok: boolean;
  /** 对应的命令名称。 */
  command: WorkerCommandName;
  /** 成功时的结构化返回数据。 */
  data?: TData;
  /** 失败时的机器可读错误码。 */
  errorCode?: string;
  /** 失败时的中文或可读错误详情。 */
  message?: string;
}

/** 会话运行状态快照（session.init / session.get_state 返回结构）。 */
export interface SessionStateSnapshot {
  /** 会话是否已初始化。 */ initialized: boolean;
  /** 会话唯一标识（未初始化时为 null）。 */ sessionId: string | null;
  /** 本次会话实例唯一标识（重建同一 sessionId 时随之变更）。 */ sessionInstanceId?: string | null;
  /** 会话持久化文件路径（内存会话或未初始化时为 null）。 */ sessionFile: string | null;
  /** 当前模型供应商 ID。 */ provider: string | null;
  /** 当前模型 ID。 */ modelId: string | null;
  /** 是否正在流式生成回复。 */ isStreaming: boolean;
  /** 已累计事件总数。 */ eventCount: number;
  /** 仅打开无索引日志时返回；让仍在窗口内的旧气泡获得迁移后的真实定位。 */
  migratedUsers?: {
    /** 打开前与冷读相同的完整日志摘要。 */ snapshot: string;
    /** 只返回迁移时确认为用户请求的条目。 */
    entries: {
      /** 原始 message 序号，包含工具消息。 */ messageIndex: number;
      /** 新分配的 SDK 条目标识。 */ entryId: string;
    }[];
  };
  /** 当前会话全树后台作业摘要快照（M2-S1.5 新增）。 */
  jobs?: SessionJobsSummary;
  /** 当前 Worker 独立保活命名服务摘要快照（M2-S1.5 新增）。 */
  services?: SessionServicesSummary;
  /** 当前会话计划模式状态与待审阅快照（M3-S2 新增）。 */
  plan?: PlanModeSnapshot;
  /** 当前会话精准模式状态快照（M3-S4 新增）。 */
  precise?: PreciseModeSnapshot;
  /** 当前会话目标自治模式快照（M3-S4 新增）。 */
  goal?: GoalModeSnapshot;
  /** 当前会话全局暂停闸门状态快照（M3-S4 新增）。 */
  pause?: PauseModeSnapshot;
  /** 当前会话待触发定时任务快照（M3-S4 新增）。 */
  schedule?: ScheduleSnapshot;
  /** 当前热会话实际顾问状态。 */ advisors?: AdvisorSummary;
}

/** Worker 推送的实时会话事件类型。 */
export type WorkerEventType =
  | "edit_committed" | "local_shell"
  | "agent_start" | "turn_start" | "turn_end" | "agent_end"
  | "message_start" | "message_delta" | "message_end"
  | "tool_start" | "tool_update" | "tool_end"
  | "turn_diff" | "ui_cancelled" | "subagent" | "session_title"
  | "jobs_changed" | "services_changed" | "cache_warming" | "compaction" | "advisor_state" | "advisor_message"
  | "plan_state" | "plan_review_requested" | "plan_review_resolved"
  | "precise_state" | "goal_state" | "pause_state" | "schedule_state" | "schedule_fired"
  | "terminal_opened" | "terminal_data" | "terminal_closed"
  | "notice";

/** 实时事件帧体。 */
export interface EventBody {
  /** 事件类型标识。 */ type: WorkerEventType;
  /** 本机命令的单次完整进度快照。 */ localShell?: LocalShellFact;
  /** 主轮开始时分配，用于关联异步抵达的子代理消息。 */ turnId?: string;
  /** 内核主动撤销的待答请求，只清除此项。 */ requestId?: string;
  /** 一次委派或对应的子级活动。 */ subagent?: SubagentEvent;
  /** OMP 已确认开始的顾问续跑，不含桌面合成消息。 */ advisorContinuation?: boolean;
  /** 实际顾问状态变化。 */ advisors?: AdvisorSummary;
  /** 已交付的原生顾问意见卡。 */ advisorCard?: AdvisorCard;
  /** 消息角色或分类标签（如 assistant / toolResult）。 */ role?: string;
  /** 可见正文或思考增量；思考结束帧携带完整快照，不含签名和密文。 */ delta?: string;
  /** 思考和参数生成仅作实时提示。 */ deltaKind?: "text" | "thinking" | "thinking_end" | "tool_call";
  /** 当前消息内的公开思考块序号。 */ thinkingId?: number;
  /** 仅 SDK 明示为真时才作为服务商摘要。 */ thinkingSummary?: boolean;
  /** SDK 从工具参数 i 分离的脱敏意图，不属于执行参数。 */ intent?: string;
  /** 工具调用唯一 ID，含生成中的 Write 草稿。 */ toolCallId?: string;
  /** 仅 tool_call 实时提示使用的草稿行数，不是落盘差异。 */ writeLines?: number;
  /** 嵌套调用（Eval tool.* / Bash 挂载 / prelude）所属外层父工具调用标识；前端归入父行内部，不计入主工具组计数。 */
  parentToolCallId?: string;
  /** 工具名称（适用于 tool_* 事件）。 */ toolName?: string;
  /** tool_start 的工具入参，或对应事件的 MessageEndPayload / ToolEventPayload。 */ payload?: unknown;
  /** 工具失败，或已接纳的轮次在正常结算前失败。 */
  isError?: boolean;
  /** 改发提交时新写入的用户条目标识。 */ userEntryId?: string;
  /** 改发插话时保留的前半轮桌面记录标识。 */ partialSettlementId?: string;
  /** 整轮结束时的持久化锚点、计时和上下文窗口。 */
  settlement?: TurnSettlement;
  /** 本轮全树全工具产生的最新净文件改动摘要（turn_diff）。 */
  turnDiff?: TurnDiffSummary;
  /** 原生请求探测完成后的单模型能力修订（notice）。 */
  modelUpdate?: ModelSummary;
  /** 后台作业全树摘要全量快照（适用于 jobs_changed，按纪元和 seq 替换）。 */
  jobs?: SessionJobsSummary;
  /** 命名服务独立保活摘要全量快照（适用于 services_changed，按纪元和 seq 替换）。 */
  services?: SessionServicesSummary;
  /** 流式上下文缓存保活状态（适用于 cache_warming，不写入持久化历史）。 */
  cacheWarming?: {
    /** 当前缓存保活阶段。 */
    phase: "start" | "end";
  };
  /** 桥接或自动上下文压缩结果（适用于 compaction）。 */
  compaction?: {
    /** 压缩前词元估计值（仅在 SDK 明确上报时填充）。 */
    tokensBefore?: number;
    /** 压缩后词元估计值（仅在 SDK 明确上报时填充）。 */
    tokensAfter?: number;
    /** 脱敏后的压缩来源说明。 */
    reason?: string;
  };
  /** 计划模式最新状态快照（适用于 plan_state）。 */
  plan?: PlanModeSnapshot;
  /** 待用户审阅决策的计划快照（适用于 plan_review_requested）。 */
  planReview?: PlanReviewState;
  /** 计划审阅关闭/决策回执（适用于 plan_review_resolved）。 */
  planReviewResolved?: PlanReviewResolvedPayload;
  /** 精准模式最新状态快照（适用于 precise_state）。 */
  precise?: PreciseModeSnapshot;
  /** 目标自治最新状态快照（适用于 goal_state）。 */
  goal?: GoalModeSnapshot;
  /** 全局暂停闸门最新状态快照（适用于 pause_state）。 */
  pause?: PauseModeSnapshot;
  /** 待触发定时提示最新列表快照（适用于 schedule_state）。 */
  schedule?: ScheduleSnapshot;
  /** 定时提示到期派发回执（适用于 schedule_fired）。 */
  scheduleFired?: ScheduleFiredPayload;
  /** 交互式终端启动事件（terminal_opened）。 */ terminalOpened?: TerminalOpenedPayload;
  /** 交互式终端输出增量（terminal_data）。 */ terminalData?: TerminalDataPayload;
  /** 交互式终端结束事件（terminal_closed）。 */ terminalClosed?: TerminalClosedPayload;
  /** 会话标题、可见提示，或失败结算的中文原因。 */
  message?: string;
}

/** 双向 UI 交互请求方法枚举。 */
export type UiRequestMethod =
  | "schedule_return"
  | "select"
  | "confirm"
  | "input"
  | "editor"
  | "form"
  | "notify"
  | "setStatus";

/** SDK 表单中的可答题目，按原控件顺序呈现。 */
export interface UiQuestion {
  /** 题目标题。 */
  title: string;
  /** 可见选项，不包含自填入口。 */
  options: string[];
  /** 是否允许选择多个答案。 */
  multi?: boolean;
  /** 推荐项下标，从 0 开始；不表示用户已作答。 */
  recommended?: number;
  /** 是否允许填写其他答案。 */
  custom?: boolean;
}

/** 结构化问卷的提交值。 */
export interface UiFormAnswer {
  /** 每题对应的选项文案或自填答案；未答的题为 []。 */
  answers: string[][];
}

/** Worker 发往宿主的 UI 交互请求帧体。 */
export interface UiRequestBody {
  /** UI 交互方法名。 */
  method: UiRequestMethod;
  /** 确认未送达的定时项；原窗口将原文放入暂停队列后才可回执接收。 */
  scheduleReturn?: ScheduledPromptItem;
  /** 弹窗标题或状态键名。 */
  title?: string;
  /** 正文提示或 HTML 表单源码。 */
  message?: string;
  /** 候选项列表（适用于 select）。 */
  options?: string[];
  /** 是否为只发不收的单向通知。 */
  fireAndForget?: boolean;
  /** 扩展元数据。 */
  meta?: Record<string, unknown> & {
    /** 子代理交互的展示来源，答复仍按请求 ID 回源。 */ subagent?: SubagentOrigin;
    /** 原生审阅顾问的名称，答复仅回到发出请求的原实例。 */ advisor?: string;
    /** 审批中每项实际委派的脱敏预览。 */ delegation?: DelegationPreview;
    /** 阻塞交互类别：工具审批、结构化提问或额度预留回退确认。 */
    kind?: "approval" | "ask" | "usage_fallback";
    /** 脱敏来源简述，供停驻卡顶部展示与定位。 */
    sourceLabel?: string;
    /** 额度预留回退确认详情（仅 kind === "usage_fallback" 时携带）。 */
    usageFallback?: {
      /** 触发原因说明。 */
      reason: string;
      /** 当前正在使用的模型。 */
      currentModel: string;
      /** 建议切换的备用模型。 */
      fallbackModel: string;
    };
    /** 是否请求本次操作批准。 */
    approval?: boolean;
    /** 审批所对应的工具。 */
    toolName?: string;
    /** 所属调用标识，并行执行时只停驻对应的活动。 */
    toolCallId?: string;
    /** 嵌套调用（Eval 或 Bash 工具命令）发起审批时的外层调用标识。 */
    parentToolCallId?: string;
    /** 与选项一一对应的有效授权范围。 */
    scopes?: readonly ("once" | "session" | "always" | "deny")[];
    /** 会话与长期选项旁展示的脱敏目标，不是授权凭据。 */
    target?: string;
    /** 是否接受拒绝时填写的替代做法。 */
    alternative?: boolean;
    /** 是否应遮蔽文本输入。 */
    secret?: boolean;
    /** 结构化问卷，存在时不渲染 HTML。 */
    questions?: UiQuestion[];
  };
}

/** 宿主回传给 Worker 的 UI 交互响应帧体。 */
export interface UiResponseBody {
  /** 用户是否取消或拒绝交互。 */
  cancelled: boolean;
  /** 用户选择或输入的结果值。 */
  value?: unknown;
  /** 仅在明确拒绝时随工具结果交给助手的替代做法。 */
  alternative?: string;
  /** 仅用于回看，不能替代 value 授权，也不包含秘密输入。 */
  receipt?: AnswerRow[];
}
