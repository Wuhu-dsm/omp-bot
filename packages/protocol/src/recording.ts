/** 桌面轮结算与历史回看自定义条目协议定义。 */
import type { EventBody, SessionPromptParams } from "./types.ts";
import type { InputReceipt } from "./input.ts";
import type { RecordedJobOutcome } from "./jobs.ts";
import type { SubagentOrigin } from "./subagents.ts";
import type { ContextSnapshot } from "./context.ts";
import type { ModelOptions, ModelSummary } from "./models.ts";
import type { TurnDiffSummary } from "./turn-diff.ts";

/** SDK 自定义条目类型，不进入模型上下文。 */
export const DESKTOP_TURN = "omp-bot.turn.v1";

/** 已提交的单行问答或审批回执。 */
export interface AnswerRow {
  /** 题目或审批标题。 */
  title: string;
  /** 答案、拒绝或跳过说明。 */
  text: string;
  /** 被审批的操作，独立于实际执行结果。 */
  operation?: string;
}

/** 桌面与冷历史共享的单轮结算事实。 */
export interface TurnSettlement {
  /** 该轮在 SDK 日志中的首条用户消息。 */
  anchorId: string;
  /** 已写入的桌面结算条目，仅回传给调用方，不等同于轮首。 */
  settlementId?: string;
  /** 这一轮在活动路径上的主请求及各次插话，按实际交付顺序。 */
  userEntryIds?: string[];
  /** 实际写入的用户条目及其各附件的发送形式。 */
  inputs?: {
    /** 活动路径中的原生条目标识。 */ entryId: string;
    /** 不含草稿路径凭据和媒体内容的发送摘要。 */ items: InputReceipt[];
    /** 仅当原生正文仍需额外脱敏时保存；坐标与这段安全正文对应。 */ displayText?: string;
  }[];
  /** 桌面提交时间。 */
  started: number;
  /** SDK 完成本轮的时间。 */
  ended: number;
  /** SDK 当前窗口占用，缺失时不从计费用量推测。 */
  context?: ContextSnapshot;
  /** 本轮助手正文中由 SDK 确认的可链接协议地址及对应本机文件；不含文件内容。 */
  linkedFiles?: {
    /** 正文中的协议地址，不含行定位。 */ uri: string;
    /** 解析时普通文件的真实路径，打开前仍需核验。 */ path: string;
  }[];
  /** 本轮由主 Agent、后台任务与递归子代理产生的净文件改动摘要。 */
  turnDiff?: TurnDiffSummary;
}

/** 只存桌面增量信息，普通正文仍由 SDK 原始消息提供。 */
export interface RecordedTurn extends TurnSettlement {
  /** 将结算后才启动的委派关联到原始主轮。 */
  turnId?: string;
  /** 从插话前截下的回看片段，不继承整轮用量和终态。 */
  partial?: true;
  /** 恢复本轮模型选择，而非自动模式本轮推断出的具体档位。 */
  selection?: Pick<ModelSummary, "provider" | "id"> & ModelOptions;
  /** 本轮实际策略，仅用于恢复选择，不能作为操作已批准的凭据。 */
  permission?: SessionPromptParams["permission"];
  /** 按到达顺序保存工具边界和回执；不记录增量、推理和未决授权。 */
  activities: {
    /** 此前已有的可见正文和插话数量。 */
    after: number;
    /** 工具边界或答复的时间戳。 */
    at: number;
    /** 已脱敏工具开始与结束事件。 */
    event?: EventBody;
    /** 子级回执的来源；只用于展示，不能路由答复。 */
    subagent?: SubagentOrigin;
    /** 本条审批所对应的实际工具调用。 */
    toolCallId?: string;
    /** 已回显的问答或审批。 */
    rows?: AnswerRow[];
  }[];
  /** 本轮启动过的后台作业；未知状态只由同一分支的后续终态补全。 */
  jobs?: RecordedJobOutcome[];
  /** 仅记录真实停止，不根据残缺输出推断成功。 */
  stopped?: boolean;
}
