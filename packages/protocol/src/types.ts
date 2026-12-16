import type { ContextSnapshot } from "./context.ts";
import type { ReadFacts } from "./read.ts";

/** 协议版本号，用于宿主与 Worker 握手协商。 */
export const PROTOCOL_VERSION = 1;

/** 单条逻辑二进制帧的最大字节数（16 MiB）。 */
export const MAX_FRAME_PAYLOAD_BYTES = 16 * 1024 * 1024;

/** 线缆帧类型枚举。 */
export type FrameKind =
  | "hello"
  | "hello_ack"
  | "request"
  | "accepted"
  | "result"
  | "event"
  | "ui_request"
  | "ui_response";

/** 二进制帧头结构（位于 8 字节长度前缀之后）。 */
export interface FrameHeader {
  /** 帧类型标识。 */
  kind: FrameKind;
  /** 关联请求 ID（适用于 request/accepted/result/ui_request/ui_response）。 */
  requestId?: string;
  /** 单调递增的运行时纪元编号。 */
  runtimeEpoch?: number;
  /** 单调递增的事件序号（仅 event 帧携带）。 */
  seq?: number;
  /** 发送时间戳（毫秒 Unix 时间戳）。 */
  timestamp: number;
}

/** 解码后的完整协议帧对象。 */
export interface DecodedFrame<TBody = unknown> {
  /** 帧头元数据。 */
  header: FrameHeader;
  /** JSON 解码后的帧体负载。 */
  body: TBody;
}

/** 宿主发送给 Worker 的鉴权握手请求体。 */
export interface HelloRequestBody {
  /** 一次性认证令牌（来自宿主临时令牌文件）。 */
  token: string;
  /** 客户端名称标识。 */
  clientName: string;
  /** 客户端声明的协议版本号。 */
  protocolVersion: number;
}

/** 原生插件装载状态诊断摘要。 */
export interface NativeRuntimeInfo {
  /** 原生插件是否已成功加载。 */
  loaded: boolean;
  /** 宿主显式传入的原生插件缓存目录（PI_NATIVES_DIR）。 */
  nativesDir: string | null;
  /** 原生插件加载版本或状态说明。 */
  detail: string;
}

/** Worker 返回给宿主的握手确认响应体。 */
export interface HelloAckBody {
  /** 协商通过的协议版本号。 */
  protocolVersion: number;
  /** 当前 Worker 运行时纪元号。 */
  runtimeEpoch: number;
  /** 内嵌的 @oh-my-pi/pi-coding-agent 版本号。 */
  ompVersion: string;
  /** Worker 当前进程 PID。 */
  pid: number;
  /** Worker 当前工作目录。 */
  cwd: string;
  /** 原生插件加载摘要。 */
  nativeInfo: NativeRuntimeInfo;
  /** Worker 当前暴露的能力标识清单。 */
  capabilities: string[];
}

/** M1 支持的命令名称联合类型。 */
export type WorkerCommandName =
  | "ping"
  | "session.init"
  | "session.prompt"
  | "session.abort"
  | "session.get_state"
  | "session.list_models"
  | "session.context_preview"
  | "runtime.shutdown";

/** 初始化会话命令参数。 */
export interface SessionInitParams {
  /** 目标模型供应商 ID（如 workbuddy）。 */
  provider?: string;
  /** 目标模型 ID（如 cn:deepseek-v4-flash）。 */
  modelId?: string;
  /** 可选系统提示词附加说明。 */
  appendSystemPrompt?: string;
  /** 是否以内存临时会话运行（true 表示不落盘 JSONL；未传且未指定 sessionPath 时默认为 true）。 */
  ephemeral?: boolean;
  /** 恢复已有持久化会话的绝对 JSONL 路径（传入时优先打开已有会话）。 */
  sessionPath?: string;
  /** 首次续写分支时，由宿主核准来源并创建新文件。 */
  fork?: {
    /** 已索引的来源会话文件。 */ sourcePath: string;
    /** 桌面轮首条用户消息标识，旧记录使用末条助手消息标识。 */ anchorId: string;
    /** 仅继承到本轮第几个问答（从零开始，不含审批）。 */ answerIndex?: number;
    /** 独立会话的初始标题。 */ title: string;
  };
  /** 是否优先使用离线模型目录加速启动，默认 true（仅当目标模型未命中时联网回补）。 */
  deferProviderRefresh?: boolean;
}

/** 可用模型摘要信息（session.list_models 返回元素）。 */
export interface ModelSummary {
  /** 模型所属供应商 ID。 */
  provider: string;
  /** 模型唯一标识符。 */
  id: string;
  /** 面向展示的模型名称。 */
  name: string;
  /** 是否支持思考推理能力。 */
  reasoning: boolean;
  /** 模型上下文窗口大小（Token 数）。 */
  contextWindow: number;
}

/** 发起对话提示词命令参数。 */
export interface SessionPromptParams {
  /** 用户输入的文本消息。 */
  message: string;
  /** 当模型正在流式输出时的投递策略。 */
  streamingBehavior?: "steer" | "followUp";
  /** 本轮选择的模型供应商；与 modelId 一同指定。 */
  provider?: string;
  /** 本轮选择的模型 ID；与 provider 一同指定。 */
  modelId?: string;
  /** 本轮请求的推理档位，实际支持范围由模型决定。 */
  thinkingLevel?: "low" | "medium" | "high" | "xhigh";
  /** 本轮本地工具审批策略；新会话默认免审批，显式拒绝仍优先。 */
  permission?: "yolo" | "always-ask-cached";
  /** 桌面提交时间（毫秒），含首次启动耗时；插话不另开结算。 */
  startedAt?: number;
}

/** 命令请求帧体。 */
export interface RequestBody {
  /** 目标命令名称。 */
  command: WorkerCommandName;
  /** 命令负载参数。 */
  params?: Record<string, unknown>;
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

/** 会话运行状态快照（session.get_state 返回结构）。 */
export interface SessionStateSnapshot {
  /** 会话是否已初始化。 */
  initialized: boolean;
  /** 会话唯一标识（未初始化时为 null）。 */
  sessionId: string | null;
  /** 会话持久化文件路径（内存会话或未初始化时为 null）。 */
  sessionFile: string | null;
  /** 当前模型供应商 ID。 */
  provider: string | null;
  /** 当前模型 ID。 */
  modelId: string | null;
  /** 是否正在流式生成回复。 */
  isStreaming: boolean;
  /** 已累计事件总数。 */
  eventCount: number;
}

/** Worker 推送的实时会话事件类型。 */
export type WorkerEventType =
  | "agent_start"
  | "turn_start"
  | "message_start"
  | "message_delta"
  | "message_end"
  | "tool_start"
  | "tool_update"
  | "tool_end"
  | "turn_end"
  | "agent_end"
  | "session_title"
  | "notice";

/** 消息结束时的桌面展示内容。 */
export interface MessageEndPayload {
  /** 正文，不包含推理内容。 */
  text: string;
  /** SDK 报告的用量；没有计量时不填。 */
  usage?: {
    /** 输入词元数。 */
    input: number;
    /** 输出词元数。 */
    output: number;
    /** SDK 记录的本次模型请求耗时（毫秒），不含工具执行和等待审批。 */
    durationMs?: number;
    /** SDK 报告的美元费用。 */
    cost?: number;
  };
  /** 已脱敏的失败原因。 */
  error?: string;
}

/** 用于工具预览的只读文本快照。 */
export interface ToolSnapshot {
  /** 操作实际指向的文件路径。 */ path: string;
  /** 读取时或改动后的内容。 */ text: string;
  /** 改动前内容，新建文件为空字符串。 */ before?: string;
  /** 单段读取的首行（从 1 开始）。 */ start?: number;
  /** 单段读取的末行。 */ end?: number;
}

/** 工具进度或结束事件的桌面展示内容。 */
export interface ToolEventPayload {
  /** 与磁盘授权分离的当次读取事实。 */
  read?: ReadFacts;
  /** 用户未批准本次调用，工具没有执行。 */
  denied?: true;
  /** 当前可见的累计输出。 */
  text?: string;
  /** 相对于上一事件追加的输出。 */
  delta?: string;
  /** SDK 报告的实际退出码。 */
  exitCode?: number;
  /** 可获得的文件操作快照。 */
  snapshot?: ToolSnapshot;
  /** 无完整文本快照时，SDK 确认的实际读取路径。 */
  readPath?: string;
  /** 无法定位文本行的原因；按实际读取时的限制解释历史记录。 */
  rangeIssue?: "summary" | "unverified" | {
    /** 当时允许保存的最大全文字节数。 */ limitBytes: number;
  };
  /** 生成工具按结果顺序返回的图片，管道和历史不传二进制或临时文件路径。 */
  generatedImages?: NonNullable<ToolEventPayload["image"]>[];
  /** 读取时的图片，管道和桌面历史只传 SDK 内容引用。 */
  image?: {
    /** SDK 按内容寻址的图片引用，不是工作区路径。 */ ref: string;
    /** 图片的实际媒体类型。 */ mimeType: string;
  };
}

/** 已提交的单行问答或审批回执。 */
export interface AnswerRow {
  /** 题目或审批标题。 */ title: string;
  /** 答案、拒绝或跳过说明。 */ text: string;
  /** 被审批的操作，独立于实际执行结果。 */ operation?: string;
}

/** 桌面与冷历史共享的单轮结算事实。 */
export interface TurnSettlement {
  /** 该轮在 SDK 日志中的首条用户消息。 */ anchorId: string;
  /** 桌面提交时间。 */ started: number;
  /** SDK 完成本轮的时间。 */ ended: number;
  /** SDK 当前窗口占用，缺失时不从计费用量推测。 */
  context?: ContextSnapshot;
}

/** 只存桌面增量信息，普通正文仍由 SDK 原始消息提供。 */
export interface RecordedTurn extends TurnSettlement {
  /** 本轮实际策略，仅用于恢复选择，不能作为操作已批准的凭据。 */
  permission?: SessionPromptParams["permission"];
  /** 按到达顺序保存工具边界和回执；不记录增量、推理和未决授权。 */
  activities: {
    /** 此前已有的可见正文和插话数量。 */ after: number;
    /** 工具边界或答复的时间戳。 */ at: number;
    /** 已脱敏工具开始与结束事件。 */ event?: EventBody;
    /** 已回显的问答或审批。 */ rows?: AnswerRow[];
  }[];
  /** 仅记录真实停止，不根据残缺输出推断成功。 */ stopped?: boolean;
}

/** SDK 自定义条目类型，不进入模型上下文。 */
export const DESKTOP_TURN = "omp-bot.turn.v1";

/** 实时事件帧体。 */
export interface EventBody {
  /** 事件类型标识。 */ type: WorkerEventType;
  /** 消息角色或分类标签（如 assistant / toolResult）。 */ role?: string;
  /** 可见正文或思考增量；思考结束帧携带完整快照，不含签名和密文。 */ delta?: string;
  /** 思考和参数生成仅作实时提示。 */ deltaKind?: "text" | "thinking" | "thinking_end" | "tool_call";
  /** 当前消息内的公开思考块序号。 */ thinkingId?: number;
  /** 仅 SDK 明示为真时才作为服务商摘要。 */ thinkingSummary?: boolean;
  /** SDK 从工具参数 i 分离的脱敏意图，不属于执行参数。 */
  intent?: string;
  /** 工具调用唯一 ID（适用于 tool_* 事件）。 */
  toolCallId?: string;
  /** 工具名称（适用于 tool_* 事件）。 */
  toolName?: string;
  /** tool_start 的工具入参，或对应事件的 MessageEndPayload / ToolEventPayload。 */
  payload?: unknown;
  /** 工具执行是否报错（适用于 tool_end）。 */
  isError?: boolean;
  /** 整轮结束时的持久化锚点、计时和上下文窗口。 */
  settlement?: TurnSettlement;
  /** 会话标题（session_title）或附加提示文本（notice）。 */
  message?: string;
}

/** 双向 UI 交互请求方法枚举。 */
export type UiRequestMethod =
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
    /** 是否请求本次操作批准。 */
    approval?: boolean;
    /** 审批所对应的工具。 */
    toolName?: string;
    /** 所属调用标识，并行执行时只停驻对应的活动。 */
    toolCallId?: string;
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
