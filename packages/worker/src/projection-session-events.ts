/** 显式投影原生会话事件；配置、能力源、提供方元数据与原始错误记录不跨进程。 */
import type { AgentEvent } from "@oh-my-pi/pi-agent-core";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type {
  CompactionResultSummary,
  JsonRecord,
  ProjectedSessionEvent,
} from "@omp-bot/contracts";
import { boundedList, clipText } from "./projection-fields.js";

type MetadataEvent = Exclude<
  AgentSessionEvent,
  AgentEvent | { type: "agent_pause" | "queue_update" | "irc_message" }
>;
type CompactionEnd = Extract<
  MetadataEvent,
  { type: "auto_compaction_end" | "manual_compaction_end" }
>;
type Goal = NonNullable<Extract<MetadataEvent, { type: "goal_updated" }>["goal"]>;

function compaction(raw: CompactionEnd) {
  const { aborted, skipped, errorMessage, result } = raw;
  const summary: CompactionResultSummary | undefined = result
    ? {
        summary: clipText(result.shortSummary ?? result.summary, 4_096),
        tokensBefore: result.tokensBefore,
        firstKeptEntryId: clipText(result.firstKeptEntryId, 256),
      }
    : undefined;
  return {
    aborted,
    ...(skipped !== undefined && { skipped }),
    ...(errorMessage !== undefined && { errorMessage: clipText(errorMessage) }),
    ...(summary !== undefined && { result: summary }),
  };
}

function selectGoal(goal: Goal): JsonRecord {
  const { id, objective, status, tokenBudget, tokensUsed, timeUsedSeconds, createdAt, updatedAt } =
    goal;
  return {
    id: clipText(id, 256),
    objective: clipText(objective),
    status,
    ...(tokenBudget !== undefined && { tokenBudget }),
    tokensUsed,
    timeUsedSeconds,
    createdAt,
    updatedAt,
  };
}

/** 摘取不含消息正文的原生会话分支；未知未来类型不占用线序号。 */
export function projectSessionMetadata(raw: MetadataEvent): ProjectedSessionEvent | undefined {
  const { type } = raw;
  switch (type) {
    case "auto_compaction_start":
      return { type, reason: raw.reason, action: raw.action };
    case "auto_compaction_end":
      return {
        type,
        ...compaction(raw),
        action: raw.action,
        willRetry: raw.willRetry,
        ...(raw.result === null && { result: null }),
      };
    case "manual_compaction_start":
      return { type, ...(raw.mode !== undefined && { mode: clipText(raw.mode, 256) }) };
    case "manual_compaction_end":
      return { type, ...compaction(raw) };
    case "auto_retry_start":
      return {
        type,
        attempt: raw.attempt,
        maxAttempts: raw.maxAttempts,
        delayMs: raw.delayMs,
        errorMessage: clipText(raw.errorMessage),
        ...(raw.errorId !== undefined && { errorId: raw.errorId }),
      };
    case "auto_retry_end":
      return {
        type,
        success: raw.success,
        attempt: raw.attempt,
        ...(raw.finalError !== undefined && { finalError: clipText(raw.finalError) }),
        ...(raw.retryErrors !== undefined && {
          retryErrors: boundedList(raw.retryErrors, ({ entryId, note, retryRecovery }) => ({
            entryId: clipText(entryId, 256),
            note: clipText(note, 512),
            retryRecovery: {
              kind: retryRecovery.kind,
              status: retryRecovery.status,
              attempt: retryRecovery.attempt,
              recovery: retryRecovery.recovery,
            },
          })),
        }),
      };
    case "cache_warming_start":
    case "cache_warming_end": {
      const { phase, method, provider, model } = raw;
      const fields = {
        phase,
        method,
        provider: clipText(provider, 256),
        model: clipText(model, 256),
      };
      if (type === "cache_warming_start") return { type, ...fields };
      const { outcome, usage, warmingStopReason } = raw;
      return {
        type,
        ...fields,
        outcome,
        ...(usage !== undefined && {
          usage: {
            input: usage.input,
            output: usage.output,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
            totalTokens: usage.totalTokens,
            ...(usage.cost !== undefined && { cost: { total: usage.cost.total } }),
          },
        }),
        ...(warmingStopReason !== undefined && { warmingStopReason: clipText(warmingStopReason) }),
      };
    }
    case "retry_fallback_applied":
      return {
        type,
        from: clipText(raw.from, 256),
        to: clipText(raw.to, 256),
        role: clipText(raw.role, 256),
        ...(raw.reason !== undefined && { reason: clipText(raw.reason) }),
      };
    case "retry_fallback_succeeded":
      return { type, model: clipText(raw.model, 256), role: clipText(raw.role, 256) };
    case "model_changed":
    case "config_warnings_changed":
    case "advisor_cost_changed":
    case "advisor_yielded":
    case "advisor_catchup_end":
    case "todo_auto_clear":
      return { type };
    case "advisor_catchup_start":
      return { type, advisors: boundedList(raw.advisors, (name) => clipText(name, 256)) };
    case "ttsr_triggered":
      return {
        type,
        rules: boundedList(raw.rules, ({ name, description, interruptMode, repeatMode }) => ({
          name: clipText(name, 256),
          ...(description !== undefined && { description: clipText(description, 512) }),
          ...(interruptMode !== undefined && { interruptMode }),
          ...(repeatMode !== undefined && { repeatMode }),
        })),
      };
    case "todo_reminder":
      return {
        type,
        attempt: raw.attempt,
        maxAttempts: raw.maxAttempts,
        todos: boundedList(raw.todos, ({ content, status, details, notes }) => ({
          content: clipText(content, 768),
          status,
          ...(details !== undefined && { details: clipText(details, 512) }),
          ...(notes !== undefined && {
            notes: boundedList(notes, (note) => clipText(note, 256), 2_048),
          }),
        })),
      };
    case "notice":
      return {
        type,
        level: raw.level,
        message: clipText(raw.message, 8_192),
        ...(raw.source !== undefined && { source: clipText(raw.source, 256) }),
      };
    case "thinking_level_changed":
      return {
        type,
        ...(raw.thinkingLevel !== undefined && { thinkingLevel: raw.thinkingLevel }),
        ...(raw.configured !== undefined && { configured: clipText(raw.configured, 256) }),
        ...(raw.resolved !== undefined && { resolved: clipText(raw.resolved, 256) }),
      };
    case "goal_updated": {
      const { goal, state } = raw;
      const summary = goal === null ? goal : selectGoal(goal);
      return {
        type,
        goal: summary,
        ...(state !== undefined && {
          state: {
            enabled: state.enabled,
            mode: state.mode,
            ...(state.reason !== undefined && { reason: state.reason }),
            goal: state.goal === goal && summary !== null ? summary : selectGoal(state.goal),
          },
        }),
      };
    }
    default: {
      // 上游新增已知类型必须显式分类；入口允许忽略不认识的外部类型。
      const unknownEvent: never = raw;
      void unknownEvent;
      return undefined;
    }
  }
}
