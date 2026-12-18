/** 模型消息、工具节点、整轮是三个不同边界。只在整轮结束时结算。 */
import type { AdvisorCard, EventBody, MessageEndPayload, ToolEventPayload } from '@omp-bot/protocol';
import type { ColdTranscriptEntry } from '../../shared/desktop';
import type { Block, Chat, Tool, Turn } from '../model';
import { inputReceipts, settleTurnInputs } from './pending-inputs';
import { applySubagent, hasDispatch, originatingTurn } from './subagents';

type Payload = ToolEventPayload & Partial<MessageEndPayload>;

function accumulate(turn: Turn, usage: Turn['usage'], emptyError = false) {
  if (turn.usageCoverage === 'pending') turn.usageCoverage = undefined;
  // 没有产出或计费用量的空拒绝不算生成样本；残缺正文或有计费的重试仍参与统计。
  if (emptyError && (!usage || (usage.input === 0 && usage.output === 0 && (usage.cost ?? 0) === 0))) return;
  if (!usage) {
    turn.usageCoverage = 'incomplete';
    return;
  }
  const prior = turn.usage;
  turn.usage = prior ? {
    input: prior.input + usage.input, output: prior.output + usage.output,
    ...(prior.durationMs !== undefined && usage.durationMs !== undefined && { durationMs: prior.durationMs + usage.durationMs }),
    cost: prior.cost === undefined || usage.cost === undefined ? undefined : prior.cost + usage.cost,
  } : usage;
}

function restoreAssistant(turn: Turn, { usage, outcome, text }: ColdTranscriptEntry) {
  accumulate(turn, usage, outcome === 'error' && !text.trim());
  turn.error = outcome === 'error' ? '模型请求失败' : outcome === 'aborted' ? '已停止' : undefined;
}

/** 从冷读消息重建静态轮次，保留原始 Markdown 与换行。 */
export function historyTurns(entries: ColdTranscriptEntry[]): Turn[] {
  const turns: Turn[] = [];
  let seen: Set<string> | undefined;
  function appendCards(turn: Turn, cards?: AdvisorCard[]) {
    if (!cards?.length) return;
    seen ??= new Set();
    for (const card of cards) {
      if (!card.notes.length || seen.has(card.id)) continue;
      seen.add(card.id);
      turn.blocks.push({ kind: 'advisor', card });
    }
  }
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const time = entry.timestamp ? Date.parse(entry.timestamp) : 0;
    if (entry.role === 'localShell' && entry.localShell) {
      const localShell = entry.localShell;
      turns.push({ id: localShell.id, user: '', started: localShell.started, ended: localShell.ended,
        blocks: [], replayed: true, localShell });
      appendCards(turns.at(-1)!, entry.advisorCards);
      continue;
    }
    if (entry.recording && entry.messageCount) {
      const record = entry.recording;
      const turn: Turn = { id: record.anchorId, ...(record.turnId && { workerTurnId: record.turnId }),
        anchorId: record.anchorId, user: entry.text, blocks: [], inputs: record.inputs,
        userEntry: entry.entryId ?? entry.legacyTarget, settlementId: entry.settlementId,
        started: record.started, ended: record.ended, context: record.context, replayed: true, jobs: record.jobs,
        ...(record.turnDiff && { turnDiff: record.turnDiff }) };
      appendCards(turn, entry.advisorCards);
      let cursor = 0;
      let after = 0;
      const end = i + entry.messageCount;
      // 同一轮的插话不另建用户轮次。工具按开始位置占位，结束事件再原位替换。
      for (i++; i <= end; i++) {
        while (cursor < record.activities.length && (i === end || record.activities[cursor].after <= after)) {
          const { event, at, rows, subagent, toolCallId } = record.activities[cursor++];
          if (rows?.length) turn.blocks.push({ kind: 'answers', rows, ...(subagent && { origin: subagent }), ...(toolCallId && { toolCallId }) });
          else if (event?.type === 'tool_start' || event?.type === 'tool_end' || event?.type === 'subagent' || event?.type === 'compaction') applyEvent(turn, event, at);
        }
        if (i === end) break;
        const message = entries[i], userEntry = message.entryId ?? message.legacyTarget;
        if (message.text.trim() || (message.role === 'user' && inputReceipts(record.inputs, userEntry)?.some(item => item.offset !== undefined))) {
          turn.blocks.push(message.role === 'user'
            ? { kind: 'user', text: message.text, userEntry }
            : { kind: 'text', text: message.text });
          after++;
        }
        if (!record.partial && message.role === 'assistant') restoreAssistant(turn, message);
        appendCards(turn, message.advisorCards);
      }
      i--;
      if (record.stopped) turn.error = '已停止';
      turns.push(turn);
      continue;
    }
    if (entry.role === 'user' || !turns.length) {
      turns.push({ id: entry.entryId ?? String(turns.length), started: time, ended: time,
        user: entry.role === 'user' ? entry.text : '', blocks: [], jobs: entry.jobs,
        userEntry: entry.role === 'user' ? entry.entryId ?? entry.legacyTarget : undefined });
    }
    const turn = turns.at(-1)!;
    if (entry.role === 'assistant') {
      turn.anchorId = entry.entryId;
      if (entry.text.trim()) turn.blocks.push({ kind: 'text', text: entry.text });
      turn.ended = time;
      restoreAssistant(turn, entry);
    }
    appendCards(turn, entry.advisorCards);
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

/** 子代理与改动可按原轮补写；当前活跃尾轮仍由实时批处理提交。 */
export function lateTurnPatch(chat: Chat, event: EventBody, batchActive: boolean): Pick<Chat, 'turns'> | undefined {
  const { turns } = chat;
  if (!turns?.length) return;
  let index: number;
  if (event.type === 'subagent' && event.subagent) {
    index = originatingTurn(turns, event.subagent.turnId, event.subagent.toolCallId);
  } else if (event.type === 'turn_diff' && event.turnDiff) {
    const targetId = event.turnId ?? event.turnDiff.turnId;
    index = targetId ? turns.findLastIndex(turn => turn.workerTurnId === targetId) : -1;
  } else return;
  if (index >= 0 && (!batchActive || index < turns.length - 1 || turns[index].ended !== undefined)) {
    return { turns: turns.with(index, reduceEvents(turns[index], [event], Date.now())) };
  }
}

/** 同一块末帧按快照替换；切到正文、参数或新块后不接受旧块迟到的内容。 */
function updateThought(turn: Turn, event: EventBody, now: number) {
  const id = event.thinkingId;
  const previous = turn.progress?.kind === 'thinking' ? turn.progress : undefined;
  const prior = previous?.id === id && (id === undefined || turn.thinkingThrough === id) ? previous : undefined;
  if (id !== undefined) {
    if (turn.thinkingThrough !== undefined && id <= turn.thinkingThrough && (!prior || prior.ended !== undefined)) return;
    turn.thinkingThrough = id;
  }
  const end = event.deltaKind === 'thinking_end';
  const summary = event.thinkingSummary ?? prior?.summary;
  const text = end ? event.delta ?? prior?.text ?? '' : (prior?.text ?? '') + (event.delta ?? '');
  turn.progress = { kind: 'thinking', started: prior?.started ?? now, text,
    ...(id !== undefined && { id }), ...(summary !== undefined && { summary }), ...(end && { ended: prior?.ended ?? now }) };
}

/** 缺失 thinking_end 时在消息或子轮次边界补齐停表；无文本的空思考直接清理。 */
function finalizeThought(turn: Turn, now: number) {
  if (turn.progress?.kind !== 'thinking' || turn.progress.ended !== undefined) return;
  turn.progress = turn.progress.text.trim() ? { ...turn.progress, ended: now } : undefined;
}

/** 记录当前消息在正文里的偏移，末帧可能补回没有发送增量的叙述。 */
function appendDelta(turn: Turn, text: string) {
  const blocks = turn.blocks;
  // 异步子级消息可插入令牌之间，主助手的这一条消息仍在原位生长。
  const index = turn.messageBlock ?? blocks.length - 1;
  const current = blocks[index];
  if (/\S/.test(text)) turn.progress = undefined;
  if (current?.kind === 'text') {
    if (turn.messageBlock === undefined) turn.messageOffset = current.text.length;
    blocks[index] = { kind: 'text', text: current.text + text };
    turn.messageBlock = index;
  } else {
    turn.messageOffset = 0;
    turn.messageBlock = blocks.length;
    blocks.push({ kind: 'text', text });
  }
}

function finishText(turn: Turn, text?: string) {
  const index = turn.messageBlock;
  if (text?.trim()) {
    const block = index === undefined ? undefined : turn.blocks[index];
    if (index !== undefined && block?.kind === 'text') {
      const offset = turn.messageOffset ?? 0;
      const shown = block.text.slice(offset);
      if (text !== shown && text.length >= shown.length) {
        turn.blocks[index] = { kind: 'text', text: block.text.slice(0, offset) + text };
        turn.progress = undefined;
      }
    } else {
      turn.progress = undefined;
      turn.blocks.push({ kind: 'text', text });
    }
  }
  turn.messageBlock = turn.messageOffset = undefined;
}

/** 统一更新主工具与嵌套子工具的输出、快照和终态，保证二者展示语义完全一致。 */
function applyToolDelta(base: Tool, event: EventBody, data: Payload | undefined, now: number, turn: Turn, nested: boolean): Tool {
  const tool = { ...base };
  if (data?.text !== undefined) tool.output = data.text;
  if (data?.delta) tool.output += data.delta;
  if (data?.snapshot) tool.snapshot = data.snapshot;
  if (data?.computer && tool.name === 'eval') tool.computer = data.computer;
  if (data?.presentation) tool.presentation = data.presentation;
  if (data?.exitCode !== undefined) tool.exitCode = data.exitCode;
  if (event.type === 'tool_end') {
    tool.status = event.isError || (tool.exitCode !== undefined && tool.exitCode !== 0) ? 'error' : 'success';
    tool.ended = now;
    if (!nested) turn.completions = tool.completion = (turn.completions ?? 0) + 1;
    if (!event.isError && data?.generatedImages) tool.generatedImages = data.generatedImages;
    if (!event.isError && tool.name === 'eval' && data?.evalImages) tool.evalImages = data.evalImages;
    if (tool.status === 'success' && data?.snapshots) tool.snapshots = data.snapshots;
    // 新旧记录均按同一入口打开。没有可核验的全文时只展示这次调用实际留下的结果。
    if (tool.name.toLowerCase() === 'read') {
      const read = tool.read = data?.read ?? tool.read;
      const path = read?.target ?? data?.readPath ?? tool.args.path ?? tool.args.file_path ?? tool.args.filePath;
      const failed = tool.status === 'error';
      const file = !failed && (!read || read.source === 'file');
      const media = read?.result === 'image' || read?.result === 'imageInfo' || read?.result === 'audio' || read?.result === 'video';
      const localPath = file ? tool.snapshot?.path ?? (media ? data?.readPath : undefined) : undefined;
      if (tool.snapshot && file) tool.snapshot = { ...tool.snapshot, read, localPath };
      else tool.snapshot = {
        path: read?.targets ? '批量读取' : typeof path === 'string' ? path : '',
        text: tool.output, result: true, read, localPath, failed: failed || undefined,
        image: !failed && !read?.targets ? data?.image : undefined, rangeIssue: failed ? undefined : data?.rangeIssue,
      };
    }
  }
  return tool;
}

/** 定位嵌套子调用所属的父工具块，优先使用显式 parentToolCallId。 */
function findNestedParent(blocks: Block[], parentId?: string, childId?: string): number {
  if (parentId) return blocks.findLastIndex(b => b.kind === 'tool' && b.tool.id === parentId);
  if (childId) return blocks.findLastIndex(b => b.kind === 'tool' && Boolean(b.tool.nested?.some(item => item.id === childId)));
  return -1;
}

/** 仅操作本次新建的块数组，实时更新与历史回放共用工具终态规则。 */
function applyEvent(turn: Turn, event: EventBody, now: number) {
    const blocks = turn.blocks;
    const data = event.payload as Payload | undefined;
    switch (event.type) {
      case 'local_shell':
        if (event.localShell) turn.localShell = event.localShell;
        break;
      case 'compaction':
        blocks.push({
          kind: 'compaction',
          tokensBefore: event.compaction?.tokensBefore,
          tokensAfter: event.compaction?.tokensAfter,
          reason: event.compaction?.reason,
        });
        break;
      case 'agent_start':
        if (event.turnId) turn.workerTurnId ??= event.turnId;
        break;
      case 'subagent':
        if (event.subagent) applySubagent(turn, event.subagent);
        break;
      case 'turn_diff':
        if (event.turnDiff) turn.turnDiff = event.turnDiff;
        break;
      case 'turn_start':
        turn.progress ??= { kind: 'waiting' };
        turn.diffReady = undefined;
        break;
      case 'turn_end':
        finalizeThought(turn, now);
        break;
      case 'message_start':
        // 新消息可以复用块序号；没有新进展时保留上一段的标题。
        if (event.role === 'assistant') {
          finalizeThought(turn, now);
          turn.thinkingThrough = turn.messageBlock = turn.messageOffset = turn.diffReady = undefined;
          if (turn.usageCoverage !== 'incomplete') turn.usageCoverage = 'pending';
        }
        break;
      case 'message_delta':
        if (event.deltaKind === 'thinking' || event.deltaKind === 'thinking_end') updateThought(turn, event, now);
        else if (event.deltaKind === 'tool_call') {
          turn.progress = { kind: 'tool', name: event.toolName, id: event.toolCallId, writeLines: event.writeLines };
          turn.diffReady = undefined;
        } else if (event.delta) appendDelta(turn, event.delta);
        break;
      case 'message_end': {
        if (event.role !== 'assistant') break;
        const emptyError = !!data?.error && !data.text?.trim();
        const draft = turn.messageBlock !== undefined ? blocks[turn.messageBlock] : undefined;
        const streamed = draft?.kind === 'text' && /\S/.test(draft.text.slice(turn.messageOffset ?? 0));
        const hasMessageText = Boolean(data?.text?.trim()) || streamed;
        accumulate(turn, data?.usage, emptyError && !streamed);
        finishText(turn, data?.text);
        if (data?.error || (turn.progress?.kind === 'tool' && turn.progress.writeLines)) turn.progress = undefined;
        else finalizeThought(turn, now);
        if (data?.toolUse === false && !data.error && hasMessageText) turn.diffReady = true;
        else if (data?.toolUse === true || data?.error) turn.diffReady = undefined;
        // 同一轮重试可能成功，终态以最新一次模型消息为准。
        turn.error = data?.error;
        break;
      }
      case 'tool_start': {
        turn.progress = turn.diffReady = undefined;
        const startedTool: Tool = {
          id: event.toolCallId!,
          ...(event.parentToolCallId && { parentToolCallId: event.parentToolCallId }),
          name: event.toolName!,
          intent: event.intent,
          args: (event.payload ?? {}) as Record<string, unknown>,
          read: event.toolName === 'read' ? data?.read : undefined,
          output: '',
          started: now,
          status: 'running',
        };
        if (event.parentToolCallId) {
          const parentIndex = findNestedParent(blocks, event.parentToolCallId);
          const parentBlock = blocks[parentIndex];
          if (parentBlock?.kind === 'tool') {
            const nested = parentBlock.tool.nested ?? [];
            if (!nested.some(item => item.id === startedTool.id)) {
              blocks[parentIndex] = { kind: 'tool', tool: { ...parentBlock.tool, nested: [...nested, startedTool] } };
            }
            break;
          }
        }
        if (event.toolName?.toLowerCase() === 'task' && hasDispatch(blocks, event.toolCallId)) break;
        blocks.push({ kind: 'tool', tool: startedTool });
        break;
      }
      case 'tool_update':
      case 'tool_end': {
        if (event.parentToolCallId) {
          const parentIndex = findNestedParent(blocks, event.parentToolCallId, event.toolCallId);
          const parentBlock = blocks[parentIndex];
          if (parentBlock?.kind === 'tool' && parentBlock.tool.nested?.length) {
            const nestedIndex = parentBlock.tool.nested.findLastIndex(item => item.id === event.toolCallId);
            if (nestedIndex !== -1) {
              const nextNested = data?.denied
                ? parentBlock.tool.nested.filter((_, idx) => idx !== nestedIndex)
                : parentBlock.tool.nested.with(
                    nestedIndex,
                    applyToolDelta(parentBlock.tool.nested[nestedIndex], event, data, now, turn, true),
                  );
              blocks[parentIndex] = {
                kind: 'tool',
                tool: { ...parentBlock.tool, nested: nextNested.length ? nextNested : undefined },
              };
              break;
            }
          }
        }
        const index = blocks.findLastIndex(b => b.kind === 'tool' && b.tool.id === event.toolCallId);
        const block = blocks[index];
        if (block?.kind !== 'tool') {
          const fallbackParent = findNestedParent(blocks, undefined, event.toolCallId);
          const parentBlock = blocks[fallbackParent];
          if (parentBlock?.kind === 'tool' && parentBlock.tool.nested?.length) {
            const nestedIndex = parentBlock.tool.nested.findLastIndex(item => item.id === event.toolCallId);
            if (nestedIndex !== -1) {
              const nextNested = data?.denied
                ? parentBlock.tool.nested.filter((_, idx) => idx !== nestedIndex)
                : parentBlock.tool.nested.with(
                    nestedIndex,
                    applyToolDelta(parentBlock.tool.nested[nestedIndex], event, data, now, turn, true),
                  );
              blocks[fallbackParent] = {
                kind: 'tool',
                tool: { ...parentBlock.tool, nested: nextNested.length ? nextNested : undefined },
              };
            }
          }
          break;
        }
        if (data?.denied) {
          // 未执行的调用只有审批记录，不额外生成一条“执行失败”。
          blocks.splice(index, 1);
          if (turn.messageBlock !== undefined && turn.messageBlock > index) turn.messageBlock--;
          break;
        }
        blocks[index] = { kind: 'tool', tool: applyToolDelta(block.tool, event, data, now, turn, false) };
        break;
      }
      case 'agent_end':
        if (event.isError) turn.error ??= event.message ?? '本轮失败';
        if (event.settlement) {
          const { userEntryIds, ...facts } = event.settlement;
          Object.assign(turn, facts);
          if (userEntryIds?.length) {
            turn.userEntry = userEntryIds[0];
            let index = 1;
            for (const block of blocks) if (block.kind === 'user') index++;
            // 仅按实际送达顺序绑定；条数不符时由请求层从活动路径恢复。
            if (index === userEntryIds.length) {
              for (let i = blocks.length - 1; i >= 0 && index > 1; i--) {
                const block = blocks[i];
                if (block.kind === 'user') blocks[i] = { ...block, userEntry: userEntryIds[--index] };
              }
            }
          }
          settleTurnInputs(turn, facts.inputs);
        } else turn.ended = now;
        turn.progress = turn.thinkingThrough = turn.messageBlock = turn.messageOffset = turn.diffReady = undefined;
        break;
    }
}
