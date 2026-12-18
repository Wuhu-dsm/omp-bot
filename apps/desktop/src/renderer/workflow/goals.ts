/** 从会话快照投影目标列表和抽屉标签，不持有额外状态。 */
import type { GoalHistoryItem } from '@omp-bot/protocol';
import type { Chat } from '../model';
import type { RightDrawerTab } from '../right-drawer/model';

/** 旧快照可能只有当前目标，引导访谈也需要可选的目标条目。 */
export function resolveSessionGoals({ goal }: Pick<Chat, 'goal'>): GoalHistoryItem[] {
  if (goal?.history?.length) return goal.history;
  if (!goal || goal.status === 'inactive' || (!goal.objective && goal.status !== 'guided')) return [];
  return [{
    id: goal.id ?? 'guided',
    objective: goal.objective || '引导目标访谈 · 正在澄清目标与验收标准',
    status: goal.status,
    turns: goal.turns,
    tokensUsed: goal.tokensUsed,
    ...(goal.tokenBudget !== undefined ? { tokenBudget: goal.tokenBudget } : {}),
    ...(goal.timeUsedSeconds !== undefined ? { timeUsedSeconds: goal.timeUsedSeconds } : {}),
    ...(goal.updatedAt !== undefined ? { updatedAt: goal.updatedAt } : {}),
  }];
}

/** 指定标签只展示本分支的同一目标；未指定时展示当前目标或最新历史。 */
export function sessionGoal(chat: Pick<Chat, 'goal'>, id?: string): GoalHistoryItem | undefined {
  const items = resolveSessionGoals(chat);
  if (id !== undefined) return items.find(item => item.id === id);
  return items.find(item => item.id === chat.goal?.id) ?? items[0];
}

/** 三个入口使用同一标签键，交给抽屉激活或新增。 */
export function goalTab({ id, objective }: GoalHistoryItem): RightDrawerTab {
  const shortTitle = objective.replace(/\s+/g, ' ').trim().slice(0, 14) || '目标全貌';
  return { id: `goal:${id}`, kind: 'goal', goalId: id, title: `目标 · ${shortTitle}` };
}
