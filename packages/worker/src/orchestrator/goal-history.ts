/** 会话目标历史账本（零 SDK 依赖）：维护单会话内全部目标的状态与统计，按最新优先输出给概览。 */
import type { GoalHistoryItem, GoalModeStatus } from "@omp-bot/protocol";
import type { KernelGoalRecord } from "./workflow-ports.ts";

const GUIDED_ID = "guided";

/** 追踪当前会话中所有设定过的目标（含运行中、引导中、暂停、达预算、已完成与已放弃）。 */
export class GoalHistoryLedger {
  private readonly items = new Map<string, GoalHistoryItem>();

  /** 从会话历史分支回填目标账本（按时间先后写入，最新优先输出）。 */
  public seed(history: readonly GoalHistoryItem[]): void {
    this.items.clear();
    for (const item of history) {
      this.items.set(item.id, { ...item });
    }
  }

  /** 记录或更新正式目标实体；若为替换旧活跃目标则将旧目标标为已放弃。 */
  public upsert(
    record: KernelGoalRecord,
    turns: number,
    options?: { /** 覆盖状态（例如完成/放弃收口）。 */ status?: Exclude<GoalModeStatus, "inactive">; /** 替换前先终结其他未结束目标。 */ markOthersDropped?: boolean },
  ): void {
    this.items.delete(GUIDED_ID);
    if (options?.markOthersDropped) {
      for (const [id, existing] of this.items) {
        if (id !== record.id && (existing.status === "active" || existing.status === "paused" || existing.status === "budget-limited")) {
          this.items.set(id, { ...existing, status: "dropped", updatedAt: record.updatedAt || Date.now() });
        }
      }
    }
    const prev = this.items.get(record.id);
    const status = options?.status ?? record.status;
    this.items.set(record.id, {
      id: record.id,
      objective: record.objective,
      status,
      turns: Math.max(prev?.turns ?? 0, turns),
      tokensUsed: Math.max(prev?.tokensUsed ?? 0, record.tokensUsed),
      ...(record.tokenBudget !== undefined ? { tokenBudget: record.tokenBudget } : {}),
      ...(record.timeUsedSeconds !== undefined ? { timeUsedSeconds: record.timeUsedSeconds } : {}),
      createdAt: prev?.createdAt ?? record.updatedAt ?? Date.now(),
      updatedAt: record.updatedAt ?? Date.now(),
    });
  }

  /** 进入引导目标访谈时登记临时访谈项，待正式 goal create 后自动替换为真实目标。 */
  public startGuided(initialPrompt?: string): void {
    const now = Date.now();
    this.items.set(GUIDED_ID, {
      id: GUIDED_ID,
      objective: initialPrompt?.trim() || "引导目标访谈 · 正在澄清目标与验收标准",
      status: "guided",
      turns: 0,
      tokensUsed: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  /** 退出引导访谈（未创建正式目标时清除临时访谈项）。 */
  public clearGuided(): void {
    this.items.delete(GUIDED_ID);
  }

  /** 仅更新当前目标轮次计数。 */
  public updateTurns(goalId: string, turns: number): void {
    const prev = this.items.get(goalId);
    if (!prev) return;
    this.items.set(goalId, { ...prev, turns: Math.max(prev.turns, turns) });
  }

  /** 按最新优先返回会话目标列表；无历史时返回 undefined 避免冗余字段。 */
  public list(): GoalHistoryItem[] | undefined {
    if (this.items.size === 0) return undefined;
    return [...this.items.values()].reverse().map(item => ({ ...item }));
  }
}
