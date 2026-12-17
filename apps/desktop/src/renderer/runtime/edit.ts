/** 编辑只持有会话内位置和独立草稿，历史替换必须等内核确认真实写入。 */
import type { EventBody, SessionStateSnapshot, UserEntryTarget } from '@omp-bot/protocol';
import type { Chat, MessageEdit, Turn } from '../model';

/** 仅未唤醒的冷历史可以没有作业快照；已报告未知时不可假定空闲。 */
export function canEdit(chat: Chat): boolean {
  const jobs = chat.jobs;
  return !chat.running && !chat.blocked && !chat.requests.length && !chat.tab?.isStreaming &&
    chat.tab?.status !== 'starting' && (!jobs || (jobs.known && !jobs.running && !jobs.pendingDelivery));
}

/** 从用户气泡读取原文，不把分支的助手锚点误当作用户目标。 */
export function messageEdit(chat: Chat, turnId: string, blockIndex?: number): MessageEdit | undefined {
  const turn = chat.turns?.find(t => t.id === turnId);
  if (!turn) return;
  if (blockIndex === undefined) {
    if (!turn.userEntry) return;
    const inputs = turn.inputs?.find(i => i.entryId === turn.userEntry)?.items;
    return { turnId, target: turn.userEntry, text: turn.user, ...(inputs?.length && { inputs }) };
  }
  const block = turn.blocks[blockIndex];
  if (block?.kind === 'user' && block.userEntry) {
    const inputs = turn.inputs?.find(i => i.entryId === block.userEntry)?.items;
    return { turnId, blockIndex, target: block.userEntry, text: block.text, ...(inputs?.length && { inputs }) };
  }
}

/** 旧式平铺日志没有桌面结算分组，每条用户消息单独成轮。只接受同一快照的迁移结果。 */
export function bindMigration(chat: Chat, migration: NonNullable<SessionStateSnapshot['migratedUsers']>): Partial<Chat> {
  const ids = new Map(migration.entries.map(e => [e.messageIndex, e.entryId]));
  const resolve = (target?: UserEntryTarget) => typeof target === 'object' && target.snapshot === migration.snapshot
    ? ids.get(target.messageIndex) : undefined;
  const turns = chat.turns!.map(turn => {
    const userEntry = resolve(turn.userEntry);
    return userEntry ? { ...turn, userEntry } : turn;
  });
  const editing = chat.editing;
  const target = resolve(editing?.target);
  return { turns, editing: editing && target ? { ...editing, target } : editing };
}

/** 新轮独立于旧轮。改插话只保留它之前的回看块，不继承原整轮的终态。 */
export function commitEdit(chat: Chat, next: Turn, event: EventBody): Partial<Chat> {
  const { turnId, blockIndex } = chat.editing!;
  const source = chat.turns!;
  const index = source.findIndex(t => t.id === turnId);
  const turns = source.slice(0, index);
  if (blockIndex !== undefined) {
    const { id, userEntry, user, started, anchorId, blocks, inputs } = source[index];
    const keptInputs = inputs?.filter(item => item.entryId === userEntry);
    turns.push({ id, userEntry, user, started, ended: started, anchorId, replayed: true,
      ...(keptInputs?.length && { inputs: keptInputs }),
      settlementId: event.partialSettlementId, blocks: blocks.slice(0, blockIndex) });
  }
  turns.push({ ...next, userEntry: event.userEntryId });
  return { turns, updated: next.started, editing: undefined };
}

/** 断连或交付与结算不一致时，仅以仍在实际路径上的条目恢复编辑位置和窗口状态。 */
export function reconcilePath(chat: Chat, turns: Turn[]): Partial<Chat> {
  const prior = new Map<string, Turn>();
  for (const turn of chat.turns!) if (typeof turn.userEntry === 'string') prior.set(turn.userEntry, turn);
  const draft = chat.editing;
  let editing: MessageEdit | undefined;
  for (const turn of turns) {
    const old = typeof turn.userEntry === 'string' && prior.get(turn.userEntry);
    if (old) {
      turn.id = old.id;
      if (old.settlementId === turn.settlementId) {
        turn.vote = old.vote;
        turn.answerVotes = old.answerVotes;
      }
    }
    if (!draft) continue;
    if (turn.userEntry === draft.target) editing = { ...draft, turnId: turn.id, blockIndex: undefined };
    else {
      const blockIndex = turn.blocks.findIndex(b => b.kind === 'user' && b.userEntry === draft.target);
      if (blockIndex >= 0) editing = { ...draft, turnId: turn.id, blockIndex };
    }
  }
  return { turns, editing };
}
