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
  | "notice";

/** 实时事件帧体。 */
export interface EventBody {
  /** 事件类型标识。 */
  type: WorkerEventType;
  /** 消息角色或分类标签（如 assistant / toolResult）。 */
  role?: string;
  /** 增量文本或思考内容（适用于 message_delta）。 */
  delta?: string;
  /** 增量通道类型（正文或思考过程）。 */
  deltaKind?: "text" | "thinking";
  /** 工具调用唯一 ID（适用于 tool_* 事件）。 */
  toolCallId?: string;
  /** 工具名称（适用于 tool_* 事件）。 */
  toolName?: string;
  /** 工具调用入参或摘要载荷。 */
  payload?: unknown;
  /** 工具执行是否报错（适用于 tool_end）。 */
  isError?: boolean;
  /** 附加提示文本（适用于 notice）。 */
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
  /** 扩展元数据（如 secret / approval 标记）。 */
  meta?: Record<string, unknown>;
}

/** 宿主回传给 Worker 的 UI 交互响应帧体。 */
export interface UiResponseBody {
  /** 用户是否取消或拒绝交互。 */
  cancelled: boolean;
  /** 用户选择或输入的结果值。 */
  value?: unknown;
}
