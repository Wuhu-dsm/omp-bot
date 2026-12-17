/** 渲染层冷历史内存回收与模型范围变化判定，避免长跑累积历史轮次与无效同步。 */
import type { Chat, Workbench } from './model';

/** 非活跃已持久化会话在内存中保留 turns 的默认上限。 */
export const MAX_CACHED_COLD_CHATS = 12;

/** 将目标会话移至最近打开队列末尾。 */
export function touchRecentChat(order: string[], id: string): void {
  const index = order.indexOf(id);
  if (index !== -1) order.splice(index, 1);
  order.push(id);
}

/** 从最近打开队列移除已删除或隐藏的会话。 */
export function removeRecentChat(order: string[], id: string): void {
  const index = order.indexOf(id);
  if (index !== -1) order.splice(index, 1);
}

/** 仅可回收非活跃、已落盘且不含运行态/待决交互/编辑/分支/热内核的历史轮次。 */
function canEvictColdTurns(chat: Chat, activeId?: string): boolean {
  return Boolean(
    chat.turns !== undefined &&
    chat.id !== activeId &&
    chat.path &&
    !chat.running &&
    !chat.requests.length &&
    !chat.queue.length &&
    !chat.editing &&
    !chat.tab &&
    !chat.fork,
  );
}

/** 超出上限时按最久未打开顺序回收非活跃冷历史 turns，未触发回收时返回 undefined。 */
export function evictColdTurns(
  chats: readonly Chat[],
  activeId: string | undefined,
  recentOrder: readonly string[],
  maxCached = MAX_CACHED_COLD_CHATS,
): Chat[] | undefined {
  const evictable = chats.filter(chat => canEvictColdTurns(chat, activeId));
  const excess = evictable.length - maxCached;
  if (excess <= 0) return undefined;

  const rank = new Map<string, number>();
  recentOrder.forEach((id, index) => rank.set(id, index));
  evictable.sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
  const drop = new Set(evictable.slice(0, excess).map(chat => chat.id));
  return chats.map(chat => drop.has(chat.id) ? { ...chat, turns: undefined } : chat);
}

/** 仅在活动会话、欢迎项目或活动会话的目录/路径/内核绑定变化时触发模型目录同步。 */
export function catalogScopeChanged(state: Workbench, previous: Workbench): boolean {
  if (state.active !== previous.active || state.project.cwd !== previous.project.cwd) return true;
  if (state.chats === previous.chats) return false;
  if (!state.active) return !state.project.cwd && state.chats.length !== previous.chats.length;
  const next = state.chats.find(item => item.id === state.active);
  const prev = previous.chats.find(item => item.id === previous.active);
  return next?.cwd !== prev?.cwd || next?.path !== prev?.path || next?.tab?.tabId !== prev?.tab?.tabId;
}
