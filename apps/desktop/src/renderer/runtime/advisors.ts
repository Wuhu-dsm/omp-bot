import { pendingAdvisorReview, type AdvisorCard, type AdvisorSummary } from '@omp-bot/protocol';
import type { Chat, Turn } from '../model';

/** 不从运行时在线或待处理数推断正在审阅。 */
export function advisorReviewPhase(summary?: AdvisorSummary): 'catchup' | 'review' | undefined {
  if (!summary?.enabled) return;
  if (summary.catchingUp) return 'catchup';
  if (summary.advisors.some(advisor => advisor.status === 'running' && advisor.reviewing)) return 'review';
}

/** 只在同一运行中的真实顾问工作存在时提供停止入口。 */
export function canStopAdvisor(chat: Pick<Chat, 'advisors' | 'requests'>): boolean {
  return pendingAdvisorReview(chat.advisors) || (chat.advisors?.enabled === true && chat.advisors.catchingUp)
    || chat.requests.some(req => req.request.meta?.advisor);
}

/** 成功中止主动终止临时进度；仍保留会话设置、健康状态和已收意见数。 */
export function settledAdvisors(summary?: AdvisorSummary): AdvisorSummary | undefined {
  if (!summary || (!summary.catchingUp && !pendingAdvisorReview(summary))) return summary;
  return { ...summary, catchingUp: false, advisors: summary.advisors.map(advisor => ({ ...advisor, reviewing: false, backlog: 0 })) };
}

/** 原生意见属于到达时的活动路径；不会补发用户消息或改写较早的回复。 */
export function appendAdvisorCard(turns: Turn[] | undefined, card: AdvisorCard, beforeUnsent = false): Turn[] | undefined {
  if (!card.notes.length || turns?.some(turn => turn.blocks.some(block => block.kind === 'advisor' && block.card.id === card.id))) return;
  const block = { kind: 'advisor' as const, card };
  const index = beforeUnsent && turns && turns.length > 1 ? -2 : -1;
  const tail = turns?.at(index);
  return tail ? turns!.with(index, { ...tail, blocks: [...tail.blocks, block] })
    : [{ id: `advisor:${card.id}`, user: '', started: card.at, ended: card.at, blocks: [block] }];
}

/** 同一内核纪元不接受已结算审批或已投影原生意见的迟到副本。 */
export function createAdvisorLedger() {
  const tabs = new Map<string, { /** 原生记录标识。 */ cards: Set<string>; /** 已关闭的审批标识。 */ requests: Set<string> }>();
  function ledger(id: string) {
    let tab = tabs.get(id);
    if (!tab) tabs.set(id, tab = { cards: new Set(), requests: new Set() });
    return tab;
  }
  return {
    reset(id: string) { tabs.delete(id); },
    closed(id: string, requestId: string) { return tabs.get(id)?.requests.has(requestId) ?? false; },
    close(id: string, requestId: string) { ledger(id).requests.add(requestId); },
    firstCard(id: string, cardId: string) {
      const { cards } = ledger(id);
      if (cards.has(cardId)) return false;
      cards.add(cardId);
      return true;
    },
    rememberCards(id: string, turns: Turn[]) {
      for (const turn of turns) for (const block of turn.blocks) {
        if (block.kind === 'advisor') ledger(id).cards.add(block.card.id);
      }
    },
  };
}
