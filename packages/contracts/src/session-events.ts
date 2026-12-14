import type { ArtifactRef } from "./artifacts.js";
import type { ProjectedMessage } from "./events.js";
import type { JsonRecord } from "./validators.js";

/** 暂停后可能唤醒会话的外部来源。 */
export interface WakeSources {
  /** 尚能向会话投递结果的后台任务标识。 */
  readonly jobs: readonly string[];
  /** 尚能发消息唤醒会话的子代理标识。 */
  readonly agents: readonly string[];
  /** 是否已有等待投递的唤醒消息。 */
  readonly queued: boolean;
}

/** 压缩完成后可直接显示的精简结果。 */
export interface CompactionResultSummary {
  /** 压缩内容摘要。 */
  readonly summary: string;
  /** 压缩前的令牌数。 */
  readonly tokensBefore?: number;
  /** 压缩后保留的首条记录。 */
  readonly firstKeptEntryId?: string;
}

export type CompactionAction =
  "context-full" | "remote" | "handoff" | "shake" | "spotlight" | "smolscan" | "snapcompact";

interface CompactionEndDetails {
  /** 压缩是否被中止。 */
  readonly aborted: boolean;
  /** 是否因良性原因跳过压缩。 */
  readonly skipped?: boolean;
  /** 失败或跳过的简短说明。 */
  readonly errorMessage?: string;
}

interface CacheWarmingDetails {
  /** 刷新的会话阶段。 */
  readonly phase: "streaming" | "idle";
  /** 提供方支持的刷新方式。 */
  readonly method: "prewarm" | "replay";
  /** 提供方标识。 */
  readonly provider: string;
  /** 刷新目标模型标识。 */
  readonly model: string;
}

interface AttemptDetails {
  /** 当前尝试序号。 */
  readonly attempt: number;
  /** 允许的最大尝试次数。 */
  readonly maxAttempts: number;
}

type PauseMessages =
  | {
      /** 本轮已经投影的消息，可以为空。 */
      readonly messages: readonly ProjectedMessage[];
      /** 超预算的整组消息引用。 */
      readonly messagesRef?: ArtifactRef;
    }
  | {
      /** 若消息已全部外置，可不提供内联消息。 */
      readonly messages?: readonly ProjectedMessage[];
      /** 超预算的整组消息引用。 */
      readonly messagesRef: ArtifactRef;
    };

/** 会话扩展事件的线上载荷定义。 */
export interface SessionExtraEventFields {
  /** 代理暂时停止而未结束会话。 */
  readonly agent_pause: PauseMessages & {
    /** 是否已让出模型轮次，由外部工作恢复。 */
    readonly yielded: boolean;
    /** 是否仅等待外部工作，不包含由会话内部已安排的继续操作。 */
    readonly awaiting: boolean;
    /** 可以引发恢复的后台任务或子代理。 */
    readonly wakeSources?: WakeSources;
  };
  /** 自动压缩开始。 */
  readonly auto_compaction_start: {
    /** 触发压缩的原因。 */
    readonly reason: "threshold" | "overflow" | "idle" | "incomplete";
    /** 使用的压缩方式。 */
    readonly action: CompactionAction;
  };
  /** 自动压缩结束。 */
  readonly auto_compaction_end: CompactionEndDetails & {
    /** 使用的压缩方式。 */
    readonly action: CompactionAction;
    /** 是否将进入下一次重试。 */
    readonly willRetry: boolean;
    /** 实际产生的结果，未产生时允许缺省或为空。 */
    readonly result?: CompactionResultSummary | null | undefined;
  };
  /** 手动压缩开始。 */
  readonly manual_compaction_start: {
    /** 用户指定的压缩模式。 */
    readonly mode?: string;
  };
  /** 手动压缩结束。 */
  readonly manual_compaction_end: CompactionEndDetails & {
    /** 实际产生的压缩结果。 */
    readonly result?: CompactionResultSummary;
  };
  /** 自动重试开始。 */
  readonly auto_retry_start: AttemptDetails & {
    /** 重试前等待的毫秒数。 */
    readonly delayMs: number;
    /** 触发重试的错误。 */
    readonly errorMessage: string;
    /** 对应错误记录的序号。 */
    readonly errorId?: number;
  };
  /** 自动重试结束。 */
  readonly auto_retry_end: {
    /** 重试是否成功。 */
    readonly success: boolean;
    /** 最后一次重试序号。 */
    readonly attempt: number;
    /** 最终失败说明。 */
    readonly finalError?: string;
    /** 历次重试的结构化错误摘要。 */
    readonly retryErrors?: readonly JsonRecord[];
  };
  /** 已向提供方发起缓存预热。 */
  readonly cache_warming_start: CacheWarmingDetails;
  /** 缓存预热结束。 */
  readonly cache_warming_end: CacheWarmingDetails & {
    /** 缓存预热的最终结果。 */
    readonly outcome: "hit" | "miss" | "error" | "aborted";
    /** 提供方接受刷新的用量统计。 */
    readonly usage?: JsonRecord;
    /** 后续不再自动预热的说明。 */
    readonly warmingStopReason?: string;
  };
  /** 重试时已切换到后备模型。 */
  readonly retry_fallback_applied: {
    /** 切换前的模型。 */
    readonly from: string;
    /** 切换后的模型。 */
    readonly to: string;
    /** 后备策略适用的模型角色。 */
    readonly role: string;
    /** 切换模型的原因。 */
    readonly reason?: string;
  };
  /** 后备模型成功完成操作。 */
  readonly retry_fallback_succeeded: {
    /** 已成功运行的后备模型。 */
    readonly model: string;
    /** 后备策略适用的模型角色。 */
    readonly role: string;
  };
  /** 当前模型已变化。 */
  readonly model_changed: object;
  /** 配置警告已变化。 */
  readonly config_warnings_changed: object;
  /** 顾问相关成本已变化。 */
  readonly advisor_cost_changed: object;
  /** 顾问已暂停执行。 */
  readonly advisor_yielded: object;
  /** 等待指定顾问赶上当前轮次。 */
  readonly advisor_catchup_start: {
    /** 等待的顾问名称。 */
    readonly advisors: readonly string[];
  };
  /** 不再等待顾问。 */
  readonly advisor_catchup_end: object;
  /** 已触发文本流规则。 */
  readonly ttsr_triggered: {
    /** 被触发的规则摘要。 */
    readonly rules: readonly JsonRecord[];
  };
  /** 生成待办提醒。 */
  readonly todo_reminder: AttemptDetails & {
    /** 当前待办摘要。 */
    readonly todos: readonly JsonRecord[];
  };
  /** 已自动清除待办。 */
  readonly todo_auto_clear: object;
  /** 会话收到内部通信消息。 */
  readonly irc_message: {
    /** 投影的通信消息。 */
    readonly message?: ProjectedMessage;
    /** 超预算的通信消息引用。 */
    readonly payloadRef?: ArtifactRef;
  };
  /** 会话通知。 */
  readonly notice: {
    /** 通知等级。 */
    readonly level: "info" | "warning" | "error";
    /** 通知正文。 */
    readonly message: string;
    /** 通知来源。 */
    readonly source?: string;
  };
  /** 思考等级已变化。 */
  readonly thinking_level_changed: {
    /** 当前生效的思考等级，未设定时可缺省或为空。 */
    readonly thinkingLevel?: string | null | undefined;
    /** 用户配置的等级选项。 */
    readonly configured?: string;
    /** 自动模式在本轮确定的实际等级。 */
    readonly resolved?: string;
  };
  /** 目标状态已变化。 */
  readonly goal_updated: {
    /** 已投影的当前目标，清除时为空。 */
    readonly goal: JsonRecord | null;
    /** 目标模式状态摘要。 */
    readonly state?: JsonRecord;
  };
  /** 界面可见的队列快照。 */
  readonly queue_update: {
    /** 插话预览，已被模型采纳的插话排在最前。 */
    readonly steering: readonly string[];
    /** 追问队列预览。 */
    readonly followUp: readonly string[];
    /** 完整队列中已被模型采纳、不可取消的前置插话数。 */
    readonly liveSteered: number;
    /** 插话预览是否省略了完整队列中的条目。 */
    readonly steeringTruncated?: boolean;
    /** 外置队列载荷引用；插话预览截断时必须提供 queue_payload 引用。 */
    readonly payloadRef?: ArtifactRef;
  };
}
