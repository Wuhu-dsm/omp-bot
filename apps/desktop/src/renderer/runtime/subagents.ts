/** 在同一有序块流中投影派发位置和子代理事实，热态与冷读共用。 */
import type { SubagentEvent } from '@omp-bot/protocol';
import type { Block, Turn } from '../model';

/** 结算和迟到投递使用原 Worker 轮，不用当前可见的轮或最新轮猜测。 */
export function originatingTurn(turns: Turn[] | undefined, turnId: string, toolCallId?: string): number {
  if (!turns) return -1;
  const known = turns.findLastIndex(turn => turn.workerTurnId === turnId);
  if (known !== -1 || !toolCallId) return known;
  return turns.findLastIndex(turn => !turn.workerTurnId && turn.blocks.some(block =>
    block.kind === 'tool' && block.tool.id === toolCallId));
}

/** 队列撤销精确按请求标识，不干扰另一张停驻卡。 */
export function dropRequest<T extends { /** 当前纪元的请求身份。 */ requestId: string }>(queue: T[], requestId: string): T[] {
  const index = queue.findIndex(request => request.requestId === requestId);
  return index < 0 ? queue : queue.toSpliced(index, 1);
}

/** 保留 Eval 及没有子代理事实的原始工具活动。 */
export function hasDispatch(blocks: Block[], callId?: string): boolean {
  return Boolean(callId && blocks.some(block => block.kind === 'subagent-event' && !block.event.parentId && block.event.toolCallId === callId));
}

/** 终态不回退，迟到的投递消息仍然可见；实例及事件都不按名称寻址。 */
export function applySubagent(turn: Turn, incoming: SubagentEvent): void {
  const { blocks } = turn;
  const { agentId, batchId, turnId, kind, id } = incoming;
  if (turn.workerTurnId !== undefined && turn.workerTurnId !== turnId) return;
  let birth: SubagentEvent | undefined;
  let finished = false;
  let grouped = false;
  for (const block of blocks) {
    if (block.kind === 'subagent-batch') grouped ||= block.batchId === batchId;
    if (block.kind !== 'subagent-event') continue;
    const event = block.event;
    if (event.id === id) return;
    if (event.agentId !== agentId) continue;
    birth ??= event;
    finished ||= event.kind === 'finish';
  }
  if (birth ? birth.batchId !== batchId || kind === 'start' || (finished && kind !== 'message' && kind !== 'handoff' && kind !== 'update')
    : kind !== 'start' && !(kind === 'finish' && incoming.beforeStart)) return;
  const event = birth?.parentId && !incoming.parentId ? { ...incoming, parentId: birth.parentId } : incoming;
  turn.workerTurnId = turnId;
  if (!birth && !event.parentId && !grouped) {
    const marker = { kind: 'subagent-batch', batchId } as const;
    const index = incoming.toolCallId ? blocks.findIndex(block => block.kind === 'tool' &&
      block.tool.id === incoming.toolCallId && block.tool.name.toLowerCase() === 'task') : -1;
    if (index < 0) blocks.push(marker);
    else blocks[index] = marker;
    if (turn.ended === undefined) turn.progress = undefined;
  }
  blocks.push({ kind: 'subagent-event', event });
}
