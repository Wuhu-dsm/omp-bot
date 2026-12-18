/** 当前父链的只读目标投影。仅在回放期间使用，不调度、不写日志。 */
import type { GoalHistoryItem, GoalModeSnapshot } from "./workflow-types.ts";

type Fields = Record<string, unknown>;
type StoredGoal = Required<Pick<GoalHistoryItem, "id" | "objective" | "tokensUsed" | "timeUsedSeconds" | "createdAt" | "updatedAt">> & {
  /** 原生目标状态，不含访谈和只读历史。 */ status: Exclude<GoalHistoryItem["status"], "guided" | "history">;
  /** 设有上限时的词元预算。 */ tokenBudget?: number;
};

function fields(value: unknown): Fields | undefined {
  return value && typeof value === "object" ? value as Fields : undefined;
}

/** Host 不加载 SDK；仅识别 goalFromModeData 要求的嵌套结构，旧格式仍可展示。 */
function coldGoal(data?: Fields): StoredGoal | undefined {
  const g = fields(data?.goal);
  if (!g || typeof g.id !== "string" || typeof g.objective !== "string" || typeof g.status !== "string" ||
      typeof g.tokensUsed !== "number" || typeof g.timeUsedSeconds !== "number" ||
      typeof g.createdAt !== "number" || typeof g.updatedAt !== "number") return;
  return g as StoredGoal;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 按目标标识归并历史，只有最后一次模式变更能给出仍存续的原生目标。 */
export class GoalBranchHistory {
  private readonly records = new Map<string, GoalHistoryItem>();
  private currentGoal?: StoredGoal;
  private counting?: GoalHistoryItem;
  private lastGoal?: GoalHistoryItem;

  /** Worker 传入原生解码器；Host 只读 JSONL。 */
  public constructor(private readonly decode: (data?: Fields) => StoredGoal | undefined = coldGoal) {}

  /** 可供内核恢复的完整目标，绝不从只读历史补齐缺失字段。 */
  public get current(): StoredGoal | undefined { return this.currentGoal; }

  /** 当前目标的历史轮次，切换模式后旧轮次仅留在对应的历史项。 */
  public get turns(): number { return this.currentGoal ? this.records.get(this.currentGoal.id)!.turns : 0; }

  /** 按首次出现顺序交给会话历史账本。 */
  public items(): GoalHistoryItem[] | undefined {
    return this.records.size ? [...this.records.values()] : undefined;
  }

  /** 完整目标与仅供展示的记录共用统计，不把日志中的其他字段传给窗口。 */
  private record(id: string, objective: string, status: GoalHistoryItem["status"], data: Fields, completed = false): GoalHistoryItem {
    const prev = this.records.get(id);
    const item: GoalHistoryItem = {
      id, objective, status, turns: prev?.turns ?? 0,
      tokensUsed: number(data.tokensUsed) ?? prev?.tokensUsed ?? 0,
      tokenBudget: number(data.tokenBudget) ?? (completed ? prev?.tokenBudget : undefined),
      timeUsedSeconds: number(data.timeUsedSeconds) ?? prev?.timeUsedSeconds,
      createdAt: prev?.createdAt ?? number(data.createdAt),
      updatedAt: number(data.updatedAt) ?? prev?.updatedAt,
    };
    this.records.set(id, item);
    return item;
  }

  /** 所有 mode_change 都是边界；只把存续目标的原生撤销或直接替换归为放弃。 */
  public modeChanged(mode: string | undefined, value: unknown): void {
    const data = fields(value);
    const isGoal = mode === "goal" || mode === "goal_paused";
    const native = isGoal ? this.decode(data) : undefined;
    const previous = this.currentGoal;
    this.currentGoal = undefined;
    this.counting = undefined;
    if (previous && previous.id !== native?.id) {
      const replaced = native?.status === "active" && mode === "goal";
      this.records.get(previous.id)!.status = (mode === "none" && value === undefined) || replaced ? "dropped" : "history";
    }
    if (!isGoal && mode !== "none") { this.lastGoal = undefined; return; }
    const raw = fields(data?.goal) ?? data;
    if (!raw || typeof raw.id !== "string" || !raw.id || typeof raw.objective !== "string" || !raw.objective) return;
    const { id, objective, status } = raw;
    if (status === "complete" || status === "dropped") {
      this.lastGoal = this.record(id, objective, status, raw);
      return;
    }
    if (status !== "active" && status !== "paused" && status !== "budget-limited") return;
    this.currentGoal = native;
    this.lastGoal = this.record(id, objective, native ? status : "history", raw);
    if (mode === "goal" && status === "active") this.counting = this.lastGoal;
  }

  /** 只统计目标所属区间，保留旧日志的可读进度。 */
  public assistant(): void { if (this.counting) this.counting.turns++; }

  /** 原生完成回执可不带 id；仅关联同一目标，不能覆盖无关的末条记录。 */
  public completed(value: unknown): void {
    const data = fields(value);
    if (!data || typeof data.objective !== "string" || !data.objective) return;
    const id = typeof data.id === "string" && data.id ? data.id
      : this.lastGoal?.objective === data.objective ? this.lastGoal.id : `completed-${this.records.size + 1}`;
    this.record(id, data.objective, "complete", data, true);
    if (this.currentGoal?.id === id) this.currentGoal = undefined;
    if (this.counting?.id === id) this.counting = undefined;
  }

  /** 冷态以最新记录在前展示，缺少恢复资格时不提供当前目标标识。 */
  public snapshot(): GoalModeSnapshot | undefined {
    const history = this.items()?.reverse();
    if (!history) return;
    if (!this.currentGoal) return { status: "inactive", turns: 0, tokensUsed: 0, history };
    const { id, objective, turns, tokensUsed, tokenBudget, timeUsedSeconds, updatedAt } = this.records.get(this.currentGoal.id)!;
    return { status: this.currentGoal.status, id, objective, turns, tokensUsed, tokenBudget, timeUsedSeconds, updatedAt, history };
  }
}
