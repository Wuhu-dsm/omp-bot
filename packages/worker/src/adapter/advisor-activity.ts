/** 只读原生活动态和活动父链上的顾问意见，不扫描顾问代理的内部对话。 */
import type { AgentSession, AgentSessionEvent } from '@oh-my-pi/pi-coding-agent';
import type { SessionEntry } from '@oh-my-pi/pi-coding-agent/session/session-entries';
import { projectAdvisorNotes, type AdvisorCard, type AdvisorStatus, type AdvisorSummary, type EventBody } from '@omp-bot/protocol';

/** 投影已经写入原生父链的记录；助手与用户消息统计不处理此类型。 */
export function projectAdvisorCard(entry: SessionEntry | undefined, sanitize: (text: string) => string): AdvisorCard | undefined {
  if (entry?.type !== 'custom_message' || entry.customType !== 'advisor' || entry.display !== true) return;
  const at = Date.parse(entry.timestamp);
  if (!Number.isFinite(at)) return;
  const notes = projectAdvisorNotes(entry.details, sanitize);
  return notes.length ? { id: entry.id, at, notes } : undefined;
}

/** 额度耗尽与永久失败停放的积压不等于仍在执行。 */
export function hasAdvisorWork(session: AgentSession | null): boolean {
  if (!session?.isAdvisorEnabled()) return false;
  return session.getAdvisorStatusOverview().advisors.some(row => row.reviewing || row.backlog > 0);
}

const reasons: Partial<Record<AdvisorStatus['status'], string>> = {
  no_model: '未找到可用的顾问模型。',
  quota_exhausted: '顾问模型额度已用尽。',
  error: '顾问审阅失败，请检查模型和连接。',
};

/** 当前父链的意见计数与热状态；不另存意见，也不维护调度状态。 */
export class AdvisorActivity {
  private readonly notes = new Map<string, number>();
  private readonly seen = new Set<string>();
  private current: AdvisorSummary;

  constructor(private readonly session: AgentSession, private readonly sanitize: (text: string) => string,
    private readonly forward: (event: EventBody) => void) {
    this.recount();
    this.current = this.read();
  }

  /** 初始化或状态查询的当前摘要；增量只在原生边界更新。 */
  get snapshot(): AdvisorSummary { return this.current; }

  /** 改发已换活动父链；仅在分支变化时重新计算已有意见。 */
  branchChanged(): void {
    this.recount();
    this.refresh();
  }

  /** 用原生身份去重，先发布卡片再刷新各顾问意见数。 */
  deliver(card: AdvisorCard, turnId?: string): void {
    if (this.seen.has(card.id)) return;
    this.seen.add(card.id);
    this.count(card);
    this.forward({ type: 'advisor_message', advisorCard: card, ...(turnId && { turnId }) });
    this.refresh();
  }

  /** 仅采样有意义的生命周期、模型或配置通知，不随逐词事件刷新。 */
  observe(raw: AgentSessionEvent): void {
    switch (raw.type) {
      case 'agent_start': case 'agent_end': case 'turn_start': case 'turn_end':
      case 'model_changed': case 'advisor_review_changed': case 'advisor_yielded': case 'advisor_cost_changed':
      case 'advisor_catchup_start': case 'advisor_catchup_end': case 'retry_fallback_applied': case 'retry_fallback_succeeded':
        this.refresh();
        break;
      case 'notice':
        if (raw.source === 'advisor') this.refresh();
        break;
    }
  }

  /** 名册或全局开关热应用完成后采样，不重复发送相同状态。 */
  refresh(): void {
    const next = this.read(this.current);
    if (next === this.current) return;
    this.current = next;
    this.forward({ type: 'advisor_state', advisors: next });
  }

  private read(previous?: AdvisorSummary): AdvisorSummary {
    const { configured: enabled, advisors } = this.session.getAdvisorStatusOverview();
    const catchingUp = this.session.advisorCatchup !== undefined;
    if (!enabled) return previous?.enabled === false ? previous : { enabled, catchingUp: false, advisors: [] };
    const oldRows = previous?.advisors;
    let rows: AdvisorStatus[] | undefined;
    for (const [index, source] of advisors.entries()) {
      const { status, reviewing, backlog } = source;
      const name = this.sanitize(source.name);
      const model = source.model ? this.sanitize(source.model) : undefined;
      const noteCount = this.notes.get(name) ?? 0;
      const old = oldRows?.[index];
      if (old && old.name === name && old.status === status && old.model === model && old.reviewing === reviewing &&
          old.backlog === backlog && old.noteCount === noteCount) {
        rows?.push(old);
      } else {
        const reason = reasons[status];
        (rows ??= oldRows?.slice(0, index) ?? []).push({ name, status, reviewing, backlog, noteCount,
          ...(model && { model }), ...(reason && { reason }) });
      }
    }
    if (previous?.enabled && previous.catchingUp === catchingUp && !rows && oldRows?.length === advisors.length) return previous;
    return { enabled, catchingUp, advisors: rows ?? oldRows?.slice(0, advisors.length) ?? [] };
  }

  private recount(): void {
    this.notes.clear();
    for (const entry of this.session.sessionManager.getBranchView()) {
      if (entry.type !== 'custom_message' || entry.customType !== 'advisor' || entry.display !== true) continue;
      const card = projectAdvisorCard(entry, this.sanitize);
      if (card) this.count(card);
    }
  }

  private count(card: AdvisorCard): void {
    for (const { advisor = 'default' } of card.notes) this.notes.set(advisor, (this.notes.get(advisor) ?? 0) + 1);
  }
}
