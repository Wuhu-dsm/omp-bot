/** M2-S1.5 后台作业、命名服务摘要、条件休眠与终态回看协议契约。 */
import type { SessionControlStatus } from "./capabilities.ts";
import type { JobWidgetView } from "./job-widget.ts";

/** SDK 自定义条目类型：结算后追加的脱敏后台作业终态（不进入模型上下文）。 */
export const DESKTOP_JOB = "omp-bot.job.v1";

/** 后台作业类型分类（对齐 SDK AsyncJobSnapshotItem.type）。 */
export type AsyncJobType = "bash" | "task" | "eval" | "extension";

/** 后台作业产生来源（对齐 SDK AsyncJob.origin）。 */
export type AsyncJobOrigin = "command" | "shellChild" | "eval" | "other";

/** 后台作业生命周期状态。 */
export type AsyncJobStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

/** Worker 侧作业全树状态摘要（嵌入 session.init/get_state 与 jobs_changed 事件）。 */
export interface SessionJobsSummary {
  /** 作业观测状态是否已知；未知时不得当作零处理。 */
  known: boolean;
  /** 全树可见后台运行中的作业数量（不限于维持本轮的作业）。 */
  running: number;
  /** 全部排队及在途交付结果数（对应 SDK getDeliveryState().queued，已含在途）。 */
  pendingDelivery: number;
}

/** Worker 侧 Bash 命名服务独立保活摘要（嵌入 session.init/get_state 与 services_changed 事件）。 */
export interface SessionServicesSummary {
  /** 服务观测状态是否已知；仅当已禁用且确认无存量租约时可直接报告已知为空。 */
  known: boolean;
  /** 在途启动中的命名服务数量。 */
  starting: number;
  /** 本 Worker 仍需保活的服务实例数量（不混入普通作业，不含日志或租约凭据）。 */
  heldLeases: number;
}

/** Worker 侧强绑定作业引用键。 */
export interface WorkerJobRef {
  /** 本次会话实例唯一标识；重建同一 sessionId 会使旧引用失效。 */
  sessionInstanceId: string;
  /** 当前拥有该作业的 SDK 所有者 ID。 */
  ownerId: string;
  /** SDK 作业 ID。 */
  jobId: string;
  /** SDK 作业代次，防止同 ID 复用命中新作业。 */
  generation: number;
}

/** 宿主门面侧路由作业引用键（绑定 Tab、运行纪元与 Worker 侧身份）。 */
export interface HostJobRef extends WorkerJobRef {
  /** 目标 Tab 唯一标识。 */
  tabId: string;
  /** 目标运行时纪元号。 */
  runtimeEpoch: number;
}

/** session.list_jobs 命令参数。 */
export interface SessionListJobsParams {
  /** 返回最近已结束作业的最大条数（默认 10）。 */
  recentLimit?: number;
  /** 仅在真实可见的界面设置；概览读取原生组件，完整列表请求原生说明。 */
  display?: "overview" | "full";
}

/** 脱敏后的单个后台作业列表条目。 */
export interface SessionJobItem {
  /** 作业强绑定身份引用。 */
  ref: WorkerJobRef;
  /** 作业类型。 */
  type: AsyncJobType;
  /** 作业来源（前台转后台命令、Shell 派生或 Eval 单元）。 */
  origin: AsyncJobOrigin;
  /** 当前生命周期状态。 */
  status: AsyncJobStatus;
  /** 是否处于排队等待槽位状态（running 且 queued 表示排队，不推算进度）。 */
  queued: boolean;
  /** 已脱敏的作业展示名称。 */
  label: string;
  /** 作业启动时间戳（毫秒）。 */
  startedAt: number;
  /** 作业结束时间戳（毫秒，运行中不填）。 */
  endedAt?: number;
  /** 该作业是否维持当前主轮开放（对应 SDK holdsOwnerRun）。 */
  holdsRun: boolean;
  /** 结果是否仍在等待交付队列中。 */
  pendingDelivery: boolean;
  /** 结果是否已被模型消费（未在投递队列不等于模型已收到）。 */
  resultConsumed: boolean;
  /** 原始发起调用的所有者 ID（用于区分原始归属与当前所有者）。 */
  originOwnerId?: string;
  /** 仅在作业仍运行且当前会话有权取消该实例时提供。 */
  canCancel?: true;
  /** 当前所有者的脱敏显示名。 */
  ownerName?: string;
  /** 发生移交时的原始所有者脱敏显示名。 */
  originOwnerName?: string;
  /** 已核验的归属路径，包含根会话与当前所属节点，仅供展示。 */
  ownerPath?: {
    /** 原生树节点标识。 */
    id: string;
    /** 已脱敏的节点显示名。 */
    name: string;
  }[];
  /** 原生说明的脱敏文本。 */
  caption?: string;
  /** 原生组件的脱敏纯数据视图。 */
  widget?: JobWidgetView;
  /** 可选截止时间戳（毫秒，仅 SDK 有明确期限时填入）。 */
  deadlineAt?: number;
  /** 可选已脱敏调用意图。 */
  intent?: string;
  /** 可选进度百分比（仅 SDK 有据提供时填入）。 */
  completionPercent?: number;
  /** 可选关联的前台工具调用 ID。 */
  toolCallId?: string;
}

/** session.list_jobs 返回结果。 */
export interface SessionJobsListResult {
  /** 当前接口所处的会话状态。 */
  status: SessionControlStatus;
  /** 本次会话实例唯一标识（未就绪时为 null）。 */
  sessionInstanceId: string | null;
  /** 当前运行中的作业列表（不含命名服务与日志）。 */
  running: SessionJobItem[];
  /** 最近已结束的作业列表。 */
  recent: SessionJobItem[];
  /** 与本次列表一致的摘要计数。 */
  summary: SessionJobsSummary;
}

/** session.inspect_job 命令参数。 */
export interface SessionInspectJobParams {
  /** 目标作业的 Worker 侧引用。 */
  ref: WorkerJobRef;
}

/** 作业详情中的输出源或制品引用（不授予本地文件访问权）。 */
export interface JobOutputSourceRef {
  /** 引用类别：输出流或制品标识。 */
  kind: "stream" | "artifact";
  /** 引用标识符（如流编号或 artifactId）。 */
  id: string;
  /** 已脱敏的可读标签。 */
  label?: string;
}

/** session.inspect_job 查询状态。 */
export type SessionJobInspectionStatus =
  | "ok"
  | "not_found"
  | "expired"
  | "inactive"
  | "uninitialized";

/** session.inspect_job 返回的按需作业详情（已脱敏、有上限）。 */
export interface SessionJobInspectionResult {
  /** 查询状态（越界与不存在均按 not_found，已淘汰可核实归属记 expired）。 */
  status: SessionJobInspectionStatus;
  /** 命中的作业引用。 */
  ref?: WorkerJobRef;
  /** 对应作业摘要条目。 */
  item?: SessionJobItem;
  /** 已脱敏的命令摘要。 */
  commandSummary?: string;
  /** 作业执行工作目录（脱敏后）。 */
  cwd?: string;
  /** 作业关联的操作系统 PID 列表。 */
  pids?: number[];
  /** SDK 报告的实际退出码。 */
  exitCode?: number;
  /** 有限长度的已脱敏输出尾部。 */
  outputTail?: string;
  /** 尾部首行在原始流中的行号（1 起始）；SDK 未提供确切依据时省略。 */
  outputFirstLine?: number;
  /** 输出尾部是否被截断。 */
  outputTruncated?: boolean;
  /** 可用的输出流或制品引用列表（不授予文件访问权）。 */
  outputSources?: JobOutputSourceRef[];
}

/** session.cancel_job 命令参数。 */
export interface SessionCancelJobParams {
  /** 目标作业的 Worker 侧引用。 */
  ref: WorkerJobRef;
}

/** session.cancel_job 执行回执结果分类。 */
export type SessionCancelJobOutcome =
  | "cancel_requested"
  | "already_settled"
  | "not_found"
  | "expired"
  | "inactive"
  | "uninitialized";

/** session.cancel_job 返回结果（受理不等于进程已退出）。 */
export interface SessionCancelJobResult {
  /** 取消操作结果分类。 */
  outcome: SessionCancelJobOutcome;
  /** 目标作业引用。 */
  ref?: WorkerJobRef;
  /** 当前已知的作业状态。 */
  status?: AsyncJobStatus;
}

/** runtime.sleep_if_idle 命令参数。 */
export interface RuntimeSleepIfIdleParams {
  /** 宿主期望匹配的运行时纪元号（防旧纪元误停机）。 */
  expectedRuntimeEpoch?: number;
}

/** 条件休眠判定繁忙的结构化原因枚举。 */
export type SleepBusyReason =
  | "streaming"
  | "pending_command"
  | "pending_ui"
  | "running_jobs"
  | "pending_delivery"
  | "jobs_unknown"
  | "services_starting"
  | "services_held"
  | "services_unknown"
  | "artifact_cleanup"
  | "plan_active"
  | "goal_active"
  | "agent_paused"
  | "active_terminals"
  | "advisor_review"
  | "shutting_down";

/** runtime.sleep_if_idle 返回结果。 */
export interface RuntimeSleepIfIdleResult {
  /** 条件停机裁决结果：进入休眠或因繁忙拒绝。 */
  outcome: "sleeping" | "busy";
  /** 拒绝休眠时的具体繁忙原因列表。 */
  reasons?: SleepBusyReason[];
  /** 裁决时的作业摘要快照。 */
  jobs?: SessionJobsSummary;
  /** 裁决时的命名服务摘要快照。 */
  services?: SessionServicesSummary;
}

/** 持久化在 omp-bot.job.v1 自定义条目中的脱敏作业终态记录。 */
export interface RecordedJobOutcome {
  /** 关联的原桌面轮首条用户消息锚点 ID。 */
  anchorId: string;
  /** SDK 作业 ID。 */
  jobId: string;
  /** SDK 作业代次。 */
  generation: number;
  /** 作业类型。 */
  type: AsyncJobType;
  /** 作业来源。 */
  origin: AsyncJobOrigin;
  /** 已脱敏的作业名称。 */
  label: string;
  /** 作业终态（异常断连无终态证据时记为 unknown）。 */
  status: "completed" | "failed" | "cancelled" | "unknown";
  /** 作业启动时间戳（毫秒）。 */
  startedAt: number;
  /** 作业结束时间戳（毫秒，未知终态时省略）。 */
  endedAt?: number;
  /** 仅当 SDK 证实退出码时记录。 */
  exitCode?: number;
  /** 关联的工具调用 ID。 */
  toolCallId?: string;
  /** 受限输出流或制品引用列表（不存原始日志与密钥）。 */
  outputSources?: JobOutputSourceRef[];
}
