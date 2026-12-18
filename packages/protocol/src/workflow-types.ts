/** M3-S4 自主模式与全局控制协议契约（Precise / Goal & Guided Goal / Pause / Schedule）。 */
import type { InputAttachment, InputImagePosition } from "./input.ts";

/** 精准模式运行态快照。 */
export interface PreciseModeSnapshot {
  /** 是否已启用精准模式（裁判自动复核，单轮最多自动纠偏 3 次）。 */
  enabled: boolean;
}

/** 目标自治模式状态枚举。 */
export type GoalModeStatus =
  | "inactive"
  | "guided"
  | "active"
  | "paused"
  | "budget-limited"
  | "complete"
  | "dropped";

/** 会话内单条目标历史记录（供右侧概览目标列表与目标全貌弹窗展示）。 */
export interface GoalHistoryItem {
  /** 目标唯一标识（引导访谈尚未落盘正式 ID 时为 "guided"）。 */
  id: string;
  /** 完整目标描述与验收条件文本。 */
  objective: string;
  /** 当前或最终状态；history 只供查看，不代表内核已接纳或可恢复。 */
  status: Exclude<GoalModeStatus, "inactive"> | "history";
  /** 该目标累计推进轮次数。 */
  turns: number;
  /** 该目标累计消耗词元数。 */
  tokensUsed: number;
  /** 可选词元预算上限。 */
  tokenBudget?: number;
  /** 累计耗时（秒）。 */
  timeUsedSeconds?: number;
  /** 创建时间戳（毫秒）。 */
  createdAt?: number;
  /** 最近更新时间戳（毫秒）。 */
  updatedAt?: number;
}

/** 目标自治模式状态快照（用于底栏胶囊、点击详情浮层与右侧概览目标列表）。 */
export interface GoalModeSnapshot {
  /** 当前目标运行状态。 */
  status: GoalModeStatus;
  /** 目标唯一标识（guided 访谈阶段或未激活时为空）。 */
  id?: string;
  /** 目标描述文本。 */
  objective?: string;
  /** 本次目标已推进轮次数（从 0 开始计数）。 */
  turns: number;
  /** 本次目标累计消耗词元数。 */
  tokensUsed: number;
  /** 可选词元预算上限（未设置时表示无硬上限）。 */
  tokenBudget?: number;
  /** 目标累计耗时（秒）。 */
  timeUsedSeconds?: number;
  /** 最近一次更新时间戳（毫秒）。 */
  updatedAt?: number;
  /** 当前会话内设置的全部目标列表（按最新优先排列，含运行中、暂停、已完成与已放弃）。 */
  history?: GoalHistoryItem[];
}

/** 全局暂停闸门状态快照。 */
export interface PauseModeSnapshot {
  /** 当前会话是否处于全局暂停态。 */
  paused: boolean;
  /** 进入全局暂停的毫秒时间戳（未暂停时为空）。 */
  pausedAt?: number;
}

/** 单条跨休眠定时提示项。 */
export interface ScheduledPromptItem {
  /** 会话内唯一递增编号（用于取消或立即执行）。 */
  id: number;
  /** 到点自动派发的提示词文本。 */
  text: string;
  /** 计划触发毫秒时间戳。 */
  dueAt: number;
  /** 创建毫秒时间戳。 */
  createdAt: number;
}

/** 当前会话待触发定时提示集合快照。 */
export interface ScheduleSnapshot {
  /** 按触发时间升序排列的待触发定时项列表。 */
  items: ScheduledPromptItem[];
}

/** session.precise_toggle 命令参数。 */
export interface SessionPreciseToggleParams {
  /** 显式指定启用或关闭；省略时按当前状态取反切换。 */
  enabled?: boolean;
}

/** 目标自治操作枚举。 */
export type GoalActionOp = "get" | "create" | "guided" | "resume" | "pause" | "drop" | "budget";

/** session.goal_action 命令参数。 */
export interface SessionGoalActionParams {
  /** 要执行的目标控制动作。 */
  op: GoalActionOp;
  /** 创建或替换目标时的目标说明（op 为 create 时必填）。 */
  objective?: string;
  /** 可选词元预算上限（op 为 create 或 budget 时使用；显式传 null/0 清除预算）。 */
  tokenBudget?: number | null;
  /** 引导目标访谈初始描述（op 为 guided 时可选）。 */
  initialPrompt?: string;
  /** 引导目标访谈首轮随附的已核验附件（仅 op 为 guided 时生效）。 */
  attachments?: InputAttachment[];
  /** 相对于初始描述的图片位置，由内核调整到原生模板内部。 */
  imagePositions?: InputImagePosition[];
}

/** session.pause_set 命令参数。 */
export interface SessionPauseSetParams {
  /** 目标暂停态：true 进入全局冻结，false 立即继续运行。 */
  paused: boolean;
}

/** session.schedule_add 命令参数。 */
export interface SessionScheduleAddParams {
  /** 时间表达（如 30m、14:30、9pm、reset / limit）。 */
  when: string;
  /** 到点派发的提示词内容。 */
  text: string;
}

/** session.schedule_add 返回结果。 */
export interface SessionScheduleAddResult {
  /** 新建的定时项。 */
  item: ScheduledPromptItem;
  /** 更新后的完整定时列表快照。 */
  snapshot: ScheduleSnapshot;
}

/** session.schedule_cancel 命令参数：只能选择单个编号或全部。 */
export type SessionScheduleCancelParams =
  | { /** 要取消的正安全整数编号。 */ id: number; /** 单项取消不得指定全部。 */ all?: never }
  | { /** 显式取消当前会话全部待触发定时项。 */ all: true; /** 全部取消不得指定编号。 */ id?: never };

/** session.schedule_cancel 返回结果。 */
export interface SessionScheduleCancelResult {
  /** 实际取消的条目数。 */
  cancelled: number;
  /** 更新后的完整定时列表快照。 */
  snapshot: ScheduleSnapshot;
}

/** session.schedule_run_now 命令参数。 */
export interface SessionScheduleRunNowParams {
  /** 要立即派发的定时项编号。 */
  id: number;
}

/** session.schedule_run_now 返回结果。 */
export interface SessionScheduleRunNowResult {
  /** 本次请求是否触发原生接纳，不代表模型调用或轮次成功。 */
  fired: boolean;
  /** 更新后的完整定时列表快照。 */
  snapshot: ScheduleSnapshot;
}

/** schedule_fired 下行事件负载。 */
export interface ScheduleFiredPayload {
  /** 被触发派发的定时项。 */
  item: ScheduledPromptItem;
  /** 原生已接纳为运行中会话的后续消息，不能据此新建主轮。 */
  queued?: boolean;
  /** 若立即可关联主轮次时的轮次标识。 */
  turnId?: string;
}

/** 校验 session.goal_action 入参结构是否合法。 */
export function isGoalActionParams(value: unknown): value is SessionGoalActionParams {
  if (!value || typeof value !== "object") return false;
  const op = (value as { op?: unknown }).op;
  return op === "get" || op === "create" || op === "guided" || op === "resume"
    || op === "pause" || op === "drop" || op === "budget";
}

/** 校验 session.pause_set 入参结构是否合法。 */
export function isPauseSetParams(value: unknown): value is SessionPauseSetParams {
  return Boolean(value && typeof value === "object" && typeof (value as { paused?: unknown }).paused === "boolean");
}

/** 校验 session.schedule_add 入参结构是否合法。 */
export function isScheduleAddParams(value: unknown): value is SessionScheduleAddParams {
  if (!value || typeof value !== "object") return false;
  const obj = value as { when?: unknown; text?: unknown };
  return typeof obj.when === "string" && obj.when.trim().length > 0
    && typeof obj.text === "string" && obj.text.trim().length > 0;
}

function isScheduleId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

/** 只接受一个有效编号或显式 all，不允许夹带其他字段。 */
export function isScheduleCancelParams(value: unknown): value is SessionScheduleCancelParams {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 1) return false;
  return keys[0] === "all" ? "all" in value && value.all === true
    : keys[0] === "id" && "id" in value && isScheduleId(value.id);
}

/** 校验 session.schedule_run_now 入参结构是否合法。 */
export function isScheduleRunNowParams(value: unknown): value is SessionScheduleRunNowParams {
  return !!value && typeof value === "object" && "id" in value && isScheduleId(value.id);
}
