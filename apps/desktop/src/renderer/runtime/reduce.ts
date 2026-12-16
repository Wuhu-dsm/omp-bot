/** 模型消息、工具节点、整轮是三个不同边界。只在整轮结束时结算。 */
import type { EventBody, MessageEndPayload, ToolEventPayload } from '@omp-bot/protocol';
import type { ColdTranscriptEntry } from '../../shared/desktop';
import type { Turn } from '../model';

type Payload = ToolEventPayload & Partial<MessageEndPayload>;

function accumulate(turn: Turn, usage: Turn['usage']) {
  if (!usage) return;
  const prior = turn.usage;
  turn.usage = prior ? {
    input: prior.input + usage.input, output: prior.output + usage.output,
    cost: prior.cost === undefined || usage.cost === undefined ? undefined : prior.cost + usage.cost,
  } : usage;
}

/** 从冷读消息重建静态轮次，保留原始 Markdown 与换行。 */
export function historyTurns(entries: ColdTranscriptEntry[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const time = entry.timestamp ? Date.parse(entry.timestamp) : 0;
    if (entry.recording && entry.messageCount) {
      const record = entry.recording;
      const turn: Turn = { id: record.anchorId, anchorId: record.anchorId, user: entry.text, blocks: [],
        started: record.started, ended: record.ended, context: record.context };
      let cursor = 0;
      let after = 0;
      const end = i + entry.messageCount;
      // 同一轮的插话不另建用户轮次。工具按开始位置占位，结束事件再原位替换。
      for (i++; i <= end; i++) {
        while (cursor < record.activities.length && (i === end || record.activities[cursor].after <= after)) {
          const { event, at, rows } = record.activities[cursor++];
          if (rows?.length) turn.blocks.push({ kind: 'answers', rows });
          else if (event?.type === 'tool_start' || event?.type === 'tool_end') applyEvent(turn, event, at);
        }
        if (i === end) break;
        const message = entries[i];
        if (message.text) {
          turn.blocks.push({ kind: message.role === 'user' ? 'user' : 'text', text: message.text });
          after++;
        }
        if (message.role === 'assistant') {
          accumulate(turn, message.usage);
          turn.error = message.outcome === 'error' ? '模型请求失败' : message.outcome === 'aborted' ? '已停止' : undefined;
        }
      }
      i--;
      if (record.stopped) turn.error = '已停止';
      turns.push(turn);
      continue;
    }
    if (entry.role === 'user' || !turns.length) {
      turns.push({ id: entry.entryId ?? String(turns.length), started: time, ended: time,
        user: entry.role === 'user' ? entry.text : '', blocks: [] });
    }
    const turn = turns.at(-1)!;
    if (entry.role === 'assistant') {
      turn.anchorId = entry.entryId;
      if (entry.text) turn.blocks.push({ kind: 'text', text: entry.text });
      turn.error = entry.outcome === 'error' ? '模型请求失败' : entry.outcome === 'aborted' ? '已停止' : undefined;
      turn.ended = time;
      accumulate(turn, entry.usage);
    }
  }
  for (const turn of turns) {
    if (!turn.blocks.length && !turn.error) turn.error = '未收到回复';
  }
  return turns;
}

/** 每批只替换活跃轮和被触及的块。完整消息只能补缺，不能再追加一次。 */
export function reduceEvents(previous: Turn, events: EventBody[], now: number): Turn {
  const blocks = previous.blocks.slice();
  const turn = { ...previous, blocks };
  for (const event of events) applyEvent(turn, event, now);
  return turn;
}

/** 仅操作本次新建的块数组，实时更新与历史回放共用工具终态规则。 */
function applyEvent(turn: Turn, event: EventBody, now: number) {
    const blocks = turn.blocks;
    const data = event.payload as Payload | undefined;
    const last = blocks.at(-1);
    switch (event.type) {
      case 'message_delta':
        if (event.deltaKind === 'thinking') {
          turn.thinking ??= now;
        } else if (event.delta) {
          turn.thinking = undefined;
          if (last?.kind === 'text') blocks[blocks.length - 1] = { kind: 'text', text: last.text + event.delta };
          else blocks.push({ kind: 'text', text: event.delta });
        }
        break;
      case 'message_end':
        if (event.role !== 'assistant') break;
        turn.thinking = undefined;
        if (data?.text && last?.kind !== 'text') blocks.push({ kind: 'text', text: data.text });
        // 同一轮重试可能成功，终态以最新一次模型消息为准。
        turn.error = data?.error;
        accumulate(turn, data?.usage);
        break;
      case 'tool_start':
        turn.thinking = undefined;
        blocks.push({ kind: 'tool', tool: { id: event.toolCallId!, name: event.toolName!,
          args: (event.payload ?? {}) as Record<string, unknown>, output: '', started: now, status: 'running' } });
        break;
      case 'tool_update':
      case 'tool_end': {
        const index = blocks.findLastIndex(b => b.kind === 'tool' && b.tool.id === event.toolCallId);
        const block = blocks[index];
        if (block?.kind !== 'tool') break;
        if (data?.denied) {
          // 未执行的调用只有审批记录，不额外生成一条“执行失败”。
          blocks.splice(index, 1);
          break;
        }
        const tool = { ...block.tool };
        if (data?.text !== undefined) tool.output = data.text;
        if (data?.delta) tool.output += data.delta;
        if (data?.snapshot) tool.snapshot = data.snapshot;
        if (data?.exitCode !== undefined) tool.exitCode = data.exitCode;
        if (event.type === 'tool_end') {
          tool.status = event.isError ? 'error' : 'success';
          tool.ended = now;
          if (!event.isError && data?.generatedImages) tool.generatedImages = data.generatedImages;
          // 新旧记录均按同一入口打开。没有可核验的全文时只展示这次调用实际留下的结果。
          if (!tool.snapshot && tool.name.toLowerCase() === 'read') {
            const path = data?.readPath ?? tool.args.path ?? tool.args.file_path ?? tool.args.filePath;
            if (typeof path === 'string' && path) {
              tool.snapshot = { path, text: tool.output, result: true };
              if (!event.isError) {
                tool.snapshot.image = data?.image;
                tool.snapshot.rangeIssue = data?.rangeIssue;
              }
            }
          }
        }
        blocks[index] = { kind: 'tool', tool };
        break;
      }
      case 'agent_end':
        if (event.settlement) Object.assign(turn, event.settlement);
        else turn.ended = now;
        turn.thinking = undefined;
        break;
    }
}
