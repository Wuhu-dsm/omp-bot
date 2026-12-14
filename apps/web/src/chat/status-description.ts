/** 会话状态以白名单事实呈现；开始、结束、让出与确认成功不是同一状态。 */
import type { ArtifactRef } from "@omp-bot/contracts";
import type { StatusEvent } from "./transcript-types.js";

export interface StatusDescription {
  /** 面向用户的阶段标题。 */
  readonly label: string;
  /** 事实或来源说明。 */
  readonly text?: string;
  /** 长内容以可查的详情代码块显示。 */
  readonly detail?: string;
  /** 若有完整外置内容则允许单独校验读取。 */
  readonly artifact?: ArtifactRef;
  /** 状态的视觉强调类型。 */
  readonly tone?: "quiet" | "info" | "warning" | "error" | "success";
}

const compactionReasons = {
  threshold: "达到阈值",
  overflow: "上下文溢出",
  idle: "会话空闲",
  incomplete: "上下文未完整",
};
const compactionActions = {
  "context-full": "上下文已满",
  remote: "远程压缩",
  handoff: "交接",
  shake: "精简历史",
  spotlight: "聚焦重点",
  smolscan: "扫描压缩",
  snapcompact: "快照压缩",
};
const cacheOutcome = { hit: "命中", miss: "未命中", error: "失败", aborted: "已中止" };

function lines(...parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join("\n");
}

function asDetail(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value, null, 2);
}

function extra(ref?: ArtifactRef, detail?: string): Pick<StatusDescription, "artifact" | "detail"> {
  return { ...(ref && { artifact: ref }), ...(detail !== undefined && { detail }) };
}

function pause(event: Extract<StatusEvent, { type: "agent_pause" }>): StatusDescription {
  const sources = event.wakeSources;
  return {
    label: "代理已暂停，运行未结束",
    tone: "warning",
    text: lines(
      event.yielded ? "已让出模型轮次" : "未让出模型轮次",
      event.awaiting ? "仅等待外部唤醒" : "不只等待外部唤醒",
      sources ? `可唤醒的后台任务：${sources.jobs.join("、") || "无"}` : "唤醒来源未上报",
      sources ? `可唤醒的子代理：${sources.agents.join("、") || "无"}` : undefined,
      sources ? (sources.queued ? "已有待投递的唤醒消息" : "没有待投递的唤醒消息") : undefined,
    ),
    ...extra(event.messagesRef),
  };
}

function compactionEnd(
  event: Extract<StatusEvent, { type: "auto_compaction_end" | "manual_compaction_end" }>,
): StatusDescription {
  const auto = event.type === "auto_compaction_end";
  const status = event.aborted
    ? "已中止"
    : event.skipped
      ? "已跳过"
      : event.result
        ? "已完成"
        : event.errorMessage
          ? "失败"
          : "已结束";
  return {
    label: `${auto ? "自动" : "手动"}压缩${status}`,
    tone: event.errorMessage && !event.skipped ? "warning" : "info",
    text: lines(
      auto ? compactionActions[event.action] : undefined,
      auto ? (event.willRetry ? "将进入下一次重试" : "不会触发下一次重试") : undefined,
      event.errorMessage,
      event.result?.summary,
      event.result?.tokensBefore !== undefined
        ? `压缩前 ${event.result.tokensBefore} 令牌`
        : undefined,
    ),
  };
}

function cache(
  event: Extract<StatusEvent, { type: "cache_warming_start" | "cache_warming_end" }>,
): StatusDescription {
  const finished = event.type === "cache_warming_end";
  const phase = event.phase === "streaming" ? "生成中" : "空闲时";
  const method = event.method === "prewarm" ? "主动预热" : "重放请求";
  return {
    label: `缓存预热${finished ? ` · ${cacheOutcome[event.outcome]}` : "已开始"}`,
    tone: finished && event.outcome === "error" ? "warning" : "info",
    text: lines(
      `${phase} · ${method} · ${event.provider}/${event.model}`,
      finished ? event.warmingStopReason : undefined,
    ),
    ...extra(undefined, finished ? asDetail(event.usage) : undefined),
  };
}

/** 将被聚合行之外的所有会话分支转换为中文说明。 */
export function describeStatus(event: StatusEvent): StatusDescription {
  switch (event.type) {
    case "agent_start":
      return {
        label: "代理开始运行",
        tone: "quiet",
        ...(event.resumedToolCallIds?.length && {
          text: `重新关联工具：${event.resumedToolCallIds.join("、")}`,
        }),
      };
    case "agent_end":
      return {
        label: "代理运行结束",
        tone: "quiet",
        ...extra(event.messagesRef, asDetail(event.coverage)),
      };
    case "agent_pause":
      return pause(event);
    case "turn_start":
      return { label: "开始模型轮次", tone: "quiet" };
    case "turn_end":
      return { label: "模型轮次结束", tone: "quiet", ...extra(event.payloadRef) };
    case "message_start":
      return { label: "消息开始", tone: "quiet", ...extra(event.payloadRef) };
    case "message_end":
      return { label: "消息结束", tone: "quiet", ...extra(event.payloadRef) };
    case "auto_compaction_start":
      return {
        label: "开始自动压缩",
        text: `${compactionReasons[event.reason]} · ${compactionActions[event.action]}`,
      };
    case "manual_compaction_start":
      return { label: "开始手动压缩", ...(event.mode && { text: event.mode }) };
    case "auto_compaction_end":
    case "manual_compaction_end":
      return compactionEnd(event);
    case "auto_retry_start":
      return {
        label: "准备自动重试",
        tone: "warning",
        text: lines(
          `第 ${event.attempt} / ${event.maxAttempts} 次 · ${event.delayMs} 毫秒后重试`,
          event.errorMessage,
        ),
      };
    case "auto_retry_end":
      return {
        label: event.success ? "自动重试成功" : "自动重试未成功",
        tone: event.success ? "success" : "error",
        text: lines(`最后一次尝试：${event.attempt}`, event.finalError),
        ...extra(undefined, asDetail(event.retryErrors)),
      };
    case "retry_fallback_applied":
      return {
        label: "已切换到后备模型",
        tone: "warning",
        text: lines(
          `${event.from} → ${event.to} · ${event.role}`,
          event.reason,
          "尚未收到后备模型成功回执",
        ),
      };
    case "retry_fallback_succeeded":
      return { label: "后备模型运行成功", tone: "success", text: `${event.model} · ${event.role}` };
    case "cache_warming_start":
    case "cache_warming_end":
      return cache(event);
    case "model_changed":
      return { label: "当前模型已切换" };
    case "config_warnings_changed":
      return { label: "配置警告已变更", tone: "warning" };
    case "advisor_cost_changed":
      return { label: "顾问费用已更新" };
    case "advisor_yielded":
      return { label: "顾问已让出执行" };
    case "advisor_catchup_start":
      return { label: "等待顾问同步审阅", text: event.advisors.join("、") };
    case "advisor_catchup_end":
      return { label: "已结束等待顾问，不代表审阅成功" };
    case "ttsr_triggered":
      return {
        label: "已触发文本流规则",
        tone: "warning",
        ...extra(undefined, asDetail(event.rules)),
      };
    case "todo_reminder":
      return {
        label: "待办提醒",
        text: `第 ${event.attempt} / ${event.maxAttempts} 次`,
        ...extra(undefined, asDetail(event.todos)),
      };
    case "todo_auto_clear":
      return { label: "已自动清除待办" };
    case "irc_message":
      return {
        label: "会话收到内部消息",
        ...(event.message?.text !== undefined && { text: event.message.text }),
        ...extra(event.message?.payloadRef ?? event.payloadRef),
      };
    case "notice":
      return {
        label:
          event.level === "error"
            ? "错误通知"
            : event.level === "warning"
              ? "警告通知"
              : "会话通知",
        text: lines(event.message, event.source ? `来源：${event.source}` : undefined),
        tone: event.level,
      };
    case "thinking_level_changed":
      return {
        label: "思考等级已变更",
        text: lines(
          event.thinkingLevel ? `生效等级：${event.thinkingLevel}` : "未设定思考等级",
          event.configured ? `设置：${event.configured}` : undefined,
          event.resolved ? `本轮确定：${event.resolved}` : undefined,
        ),
      };
    case "goal_updated":
      return {
        label: event.goal ? "目标已更新" : "目标已清除",
        ...extra(
          undefined,
          asDetail(
            event.state ? { 目标: event.goal, 状态: event.state } : (event.goal ?? undefined),
          ),
        ),
      };
  }
  return event satisfies never;
}
