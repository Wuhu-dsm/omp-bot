/** 从已提交的 SDK 会话状态提取唤醒来源和真实累计用量，不取单条助手消息估算会话消费。 */
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { SessionEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import type { JsonRecord, SessionUsage, WakeSources } from "@omp-bot/contracts";
import { isNonNegativeInt } from "@omp-bot/contracts";
import { boundedList } from "./projection-fields.js";

/** 终态和暂停事件允许补充的本地状态。 */
export interface ProjectionContext {
  /** 原生 SDK 当前能唤醒会话的来源。 */
  readonly wakeSources?: WakeSources;
  /** 当前窗口和累计消费；上下文不可用时不捏造窗口数据。 */
  readonly sessionUsage?: SessionUsage;
  /** 已观测的数值明细。 */
  readonly telemetry?: JsonRecord;
}

function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

interface TaskUsageCursor {
  /** SDK 持有的实时条目列表，仅用于检测会话替换和追加。 */
  readonly entries: readonly SessionEntry[];
  /** 上次遍历完成的位置。 */
  index: number;
  /** 上次末条，检测列表回滚后从同一位置追加的情况。 */
  tail: SessionEntry | undefined;
  /** 已记入原生累计索引的受管子任务消费。 */
  cost: number;
}

type SdkSessionManager = CreateAgentSessionResult["session"]["sessionManager"];
const taskSpendCursors = new WeakMap<SdkSessionManager, TaskUsageCursor>();

function managedTaskCost(manager: SdkSessionManager): number {
  const entries = manager.getEntriesView();
  let cursor = taskSpendCursors.get(manager);
  if (!cursor || cursor.entries !== entries || cursor.tail !== entries[cursor.index - 1]) {
    cursor = { entries, index: 0, tail: undefined, cost: 0 };
    taskSpendCursors.set(manager, cursor);
  }
  for (; cursor.index < entries.length; cursor.index++) {
    const entry = entries[cursor.index];
    if (entry?.type === "model_usage" && entry.purpose === "omp-bot:workspace-task") {
      cursor.cost += amount(entry.usage.cost.total) ?? 0;
    }
  }
  cursor.tail = entries[cursor.index - 1];
  return cursor.cost;
}

const usageDetailKeys = ["input", "output", "cacheRead", "cacheWrite"] as const;

/** 仅允许已知的累计数值明细进入线上事件，不传输提供方数据或本地路径。 */
export function projectUsageDetail(value: JsonRecord): JsonRecord | undefined {
  const detail: Record<string, number> = {};
  for (const key of usageDetailKeys) {
    const count = value[key];
    if (isNonNegativeInt(count)) detail[key] = count;
  }
  for (const key of ["subagentCostUsd", "advisorCostUsd"] as const) {
    const cost = amount(value[key]);
    if (cost !== undefined) detail[key] = cost;
  }
  return Object.keys(detail).length ? detail : undefined;
}

/** 按整帧余量保留真实来源标识，不伪造或截断单个标识。 */
export function projectWakeSources(value: WakeSources): WakeSources {
  return {
    jobs: boundedList(value.jobs, (id) => id, 4_096),
    agents: boundedList(value.agents, (id) => id, 4_096),
    queued: value.queued,
  };
}

/** 从 SDK 累计索引读取用量，保留已压缩历史、重试和独立模型调用的已记账数据。 */
export function projectionContext({ session }: CreateAgentSessionResult): ProjectionContext {
  const wakeSources = session.wakeSources;
  const totals = session.sessionManager.getUsageStatistics();
  const context = session.getContextUsage();
  const billedTasks = amount(totals.subagentCost);
  const treeCost = amount(session.getSubagentTreeSpend().cost);
  const advisorCostUsd = amount(session.getAdvisorCost());
  // 累计索引已含完成的任务费用；原生子代理树和已记账任务可能是同一笔。
  const nativeTaskCost =
    billedTasks === undefined ? treeCost : Math.max(billedTasks, treeCost ?? billedTasks);
  const managedCost = managedTaskCost(session.sessionManager);
  const subagentCostUsd =
    nativeTaskCost === undefined && managedCost === 0
      ? undefined
      : amount((nativeTaskCost ?? 0) + managedCost);
  const cost = amount(totals.cost);
  const totalCostUsd =
    cost === undefined
      ? undefined
      : amount(
          Math.max(0, cost - (billedTasks ?? 0)) + (nativeTaskCost ?? 0) + (advisorCostUsd ?? 0),
        );
  const telemetry: Record<string, number> = {};
  for (const key of usageDetailKeys) {
    if (isNonNegativeInt(totals[key])) telemetry[key] = totals[key];
  }
  if (subagentCostUsd !== undefined) telemetry.subagentCostUsd = subagentCostUsd;
  if (advisorCostUsd !== undefined) telemetry.advisorCostUsd = advisorCostUsd;
  return {
    ...(wakeSources !== undefined && { wakeSources }),
    ...(context &&
      isNonNegativeInt(context.tokens) &&
      isNonNegativeInt(context.contextWindow) &&
      isNonNegativeInt(totals.totalTokens) &&
      totalCostUsd !== undefined && {
        sessionUsage: {
          contextTokens: context.tokens,
          contextLimit: context.contextWindow,
          totalTokens: totals.totalTokens,
          totalCostUsd,
        },
      }),
    ...(Object.keys(telemetry).length > 0 && { telemetry }),
  };
}
