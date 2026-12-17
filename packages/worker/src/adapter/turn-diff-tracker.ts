/** 按根会话与递归子代理身份追踪每轮 ChangeJournal 区间，输出单轮全树改动摘要。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { ChangeJournal, type ChangeRecord } from "@oh-my-pi/pi-coding-agent/commit/selective/journal";
import type { EventBody, TurnDiffSummary } from "@omp-bot/protocol";
import { redactSdkText } from "./session-events.ts";
import { buildTurnDiffFromJournal } from "./turn-journal-diff.ts";

/** 同名子代理复用时的时间容差，覆盖事件总线投递与日志时间戳的轻微抖动。 */
const START_SLACK_MS = 500;
const END_SLACK_MS = 2000;

interface TurnScope {
  /** 本轮桌面标识。 */
  turnId: string;
  /** 结算后的用户消息锚点；绑定后触发迟到追记落盘。 */
  anchorId?: string;
  /** 等待 journal 初始游标就绪的期约。 */
  ready: Promise<void>;
  /** 本轮根代理记录起始下标（含）。 */
  startIndex: number;
  /** 下一轮开启时封闭的根代理记录结束下标（不含）。 */
  endIndex?: number;
  /** 上次向桌面发布的摘要指纹，用于无变化去重。 */
  lastHash?: string;
  /** 串行序号，防止并发异步采样乱序覆盖。 */
  seq: number;
}

interface AgentInterval {
  /** 归属主轮标识。 */
  turnId: string;
  /** 子代理进入原生观察的开始时间。 */
  startedAt: number;
  /** 子代理完成合并/结算的结束时间。 */
  endedAt?: number;
}

/** 构造跟踪器时允许注入自定义依赖，便于单测验证并发与递归场景。 */
export interface TurnDiffTrackerDeps {
  /** 解析当前会话的 artifacts 目录；无持久目录时返回 null。 */
  getArtifactsDir: () => string | null;
  /** 获取根会话的原生 Agent ID。 */
  getRootAgentId: () => string;
  /** 对路径与快照正文执行与协议层一致的脱敏。 */
  sanitize: (text: string) => string;
}

function defaultDeps(session: AgentSession): TurnDiffTrackerDeps {
  return {
    getArtifactsDir: () => session.sessionManager?.getArtifactsDir?.() ?? null,
    getRootAgentId: () => session.getAgentId?.() ?? "main",
    sanitize: text => redactSdkText(text, session),
  };
}

function digestSummary(summary: TurnDiffSummary | undefined): string {
  if (!summary) return "";
  return JSON.stringify({
    source: summary.source,
    totals: summary.totals,
    partial: summary.partial,
    files: summary.files.map(f => ({
      path: f.path,
      state: f.state,
      added: f.added,
      removed: f.removed,
      redacted: f.redacted,
      reason: f.reason,
      tools: f.tools,
      beforeLen: f.snapshot?.before?.length,
      textLen: f.snapshot?.text.length,
      textHash: f.snapshot ? Bun.hash(f.snapshot.text).toString(36) : undefined,
    })),
  });
}

/** 管理单个根会话内各轮次的 ChangeJournal 切片、子代理归属及结算后迟到刷新。 */
export class TurnDiffTracker {
  private readonly deps: TurnDiffTrackerDeps;
  private readonly turns = new Map<string, TurnScope>();
  private readonly agents = new Map<string, AgentInterval[]>();
  private current?: TurnScope;
  private disposed = false;

  constructor(source: AgentSession | TurnDiffTrackerDeps) {
    this.deps = "getArtifactsDir" in source ? source : defaultDeps(source);
  }

  /** 开启新轮，封闭上一轮根游标并异步捕获新轮起始下标。 */
  public beginTurn(turnId: string): void {
    const previous = this.current;
    const scope: TurnScope = { turnId, ready: Promise.resolve(), startIndex: 0, seq: 0 };
    this.turns.set(turnId, scope);
    this.current = scope;
    scope.ready = this.captureStartIndex(scope, previous);
  }

  /** 等待当前轮的 ChangeJournal 起始游标就绪，应在触发模型执行前调用。 */
  public async ready(): Promise<void> {
    await this.current?.ready;
  }

  /** 记录一个递归子代理（1..N 级）与其所属主轮的生存区间。 */
  public registerAgent(nativeId: string, turnId: string, startedAt: number): void {
    if (!nativeId || !turnId) return;
    let list = this.agents.get(nativeId);
    if (!list) this.agents.set(nativeId, list = []);
    list.push({ turnId, startedAt });
  }

  /** 封闭子代理的生存区间（允许合并补丁写入落盘）。 */
  public finishAgent(nativeId: string, endedAt: number): void {
    const list = this.agents.get(nativeId);
    if (!list?.length) return;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].endedAt === undefined) {
        list[i].endedAt = endedAt;
        return;
      }
    }
  }

  /** 绑定已结算主轮的用户消息锚点，此后迟到写入将触发持久化追记。 */
  public bindSettlement(turnId: string, anchorId: string, summary?: TurnDiffSummary): void {
    const scope = this.turns.get(turnId);
    if (!scope) return;
    scope.anchorId = anchorId;
    if (summary) scope.lastHash = digestSummary(summary);
  }

  /** 判断指定主轮是否已完成结算。 */
  public isSettled(turnId: string): boolean {
    return this.turns.get(turnId)?.anchorId !== undefined;
  }

  /** 按当前 ChangeJournal 状态重算指定主轮的全树净改动摘要。 */
  public async sampleTurn(turnId: string, anchorOverride?: string): Promise<TurnDiffSummary | undefined> {
    if (this.disposed) return undefined;
    const scope = this.turns.get(turnId);
    if (!scope) return undefined;
    await scope.ready;
    const journal = this.journal();
    if (!journal) return undefined;
    const allRecords = await journal.read();
    if (allRecords.length === 0) return undefined;
    const indices = this.matchTurnRecords(scope, allRecords);
    if (indices.size === 0) return undefined;
    return buildTurnDiffFromJournal(journal, allRecords, indices, this.deps.sanitize, {
      turnId,
      anchorId: anchorOverride ?? scope.anchorId,
    });
  }

  /** 采样并在摘要实际变化时推送事件；若主轮已结算则同步调用迟到持久化回调。 */
  public async publishTurn(
    turnId: string,
    emit: (event: EventBody) => void,
    persistLate?: (diff: TurnDiffSummary) => void,
  ): Promise<void> {
    if (this.disposed) return;
    const scope = this.turns.get(turnId);
    if (!scope) return;
    const seq = ++scope.seq;
    const summary = await this.sampleTurn(turnId);
    if (this.disposed || scope.seq !== seq) return;
    const hash = digestSummary(summary);
    if (hash === (scope.lastHash ?? "")) return;
    scope.lastHash = hash;
    const payload: TurnDiffSummary = summary ?? {
      turnId,
      ...(scope.anchorId && { anchorId: scope.anchorId }),
      source: "journal",
      files: [],
    };
    if (scope.anchorId) persistLate?.(payload);
    emit({ type: "turn_diff", turnId, turnDiff: payload });
  }

  /** 标记释放，阻止在途异步采样再向已销毁会话发出事件。 */
  public dispose(): void {
    this.disposed = true;
  }

  private journal(): ChangeJournal | undefined {
    const dir = this.deps.getArtifactsDir();
    return dir ? ChangeJournal.at(dir) : undefined;
  }

  private async captureStartIndex(scope: TurnScope, previous?: TurnScope): Promise<void> {
    if (previous) await previous.ready;
    const journal = this.journal();
    if (!journal) return;
    try {
      const records = await journal.read();
      scope.startIndex = records.length;
      if (previous && previous.endIndex === undefined) previous.endIndex = records.length;
    } catch {
      // 制品目录不可读时保持空游标，不阻断正常对话。
    }
  }

  private matchTurnRecords(scope: TurnScope, allRecords: readonly ChangeRecord[]): Set<number> {
    const indices = new Set<number>();
    const rootId = this.deps.getRootAgentId();
    for (let i = 0; i < allRecords.length; i++) {
      const record = allRecords[i];
      if (record.agent !== rootId) {
        const owner = this.matchAgentTurn(record.agent, record.at)
          ?? (record.parent && record.parent !== rootId ? this.matchAgentTurn(record.parent, record.at) : undefined);
        if (owner !== undefined) {
          if (owner === scope.turnId) indices.add(i);
          continue;
        }
      }
      // 根代理或未经过 SubagentRuns 注册的后代回落到轮次游标区间。
      if (i >= scope.startIndex && (scope.endIndex === undefined || i < scope.endIndex)) {
        indices.add(i);
      }
    }
    return indices;
  }

  private matchAgentTurn(nativeId: string, at: number): string | undefined {
    const list = this.agents.get(nativeId);
    if (!list?.length) return undefined;
    let best: AgentInterval | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < list.length; i++) {
      const interval = list[i];
      const prevEnd = i > 0 ? (list[i - 1].endedAt ?? list[i - 1].startedAt) : undefined;
      const nextStart = list[i + 1]?.startedAt;
      const end = interval.endedAt;
      const inExact = at >= interval.startedAt && (end !== undefined ? at <= end : nextStart === undefined || at < nextStart);
      if (inExact) {
        best = interval;
        bestDist = 0;
        continue;
      }
      if (bestDist === 0) continue;
      if (at < interval.startedAt) {
        const dist = interval.startedAt - at;
        if (dist <= START_SLACK_MS && (prevEnd === undefined || at > prevEnd) && dist < bestDist) {
          best = interval;
          bestDist = dist;
        }
      } else if (end !== undefined && at > end) {
        const dist = at - end;
        if (dist <= END_SLACK_MS && (nextStart === undefined || at < nextStart) && dist < bestDist) {
          best = interval;
          bestDist = dist;
        }
      }
    }
    return best?.turnId;
  }
}
