/** 子代理详情复用主会话流组件与规约，保持实时与冷重开展示完全对齐。 */
import { CircleAlert, LocateFixed, ShieldCheck } from 'lucide-react';
import { Fragment, useMemo, type ReactNode } from 'react';
import type { EventBody, SubagentEvent } from '@omp-bot/protocol';
import { cn } from '../lib/cn';
import { MarkdownBody } from '../components/markdown';
import type { Chat, Turn } from '../model';
import { reduceEvents } from '../runtime/reduce';
import { applySubagent } from '../runtime/subagents';
import { GeneratedImage } from '../stream/generated-image';
import { segments, shortNames } from '../stream/groups';
import { ToolGroup, type TurnViewState } from '../stream/tool-group';
import { UserMessage } from '../stream/user-message';
import { agentKey, isActiveAgent, requestFor, turnCollaboration, type AgentView } from './model';
import { SA_DETAIL_STREAM, SA_LINK, SA_LOCATE } from './styles';
import { AgentEvent, AgentMessage, AgentReceipt, BatchCard } from './timeline';

interface ProjectedDetail {
  /** 与主会话完全同构的投影轮次。 */ turn: Turn;
  /** 按出现位置挂载的重试、停止与移交提示。 */ notices: { /** 插入在哪个块序号之前。 */ index: number; /** 原始事件。 */ event: SubagentEvent }[];
  /** 标记来自用户定向补充的插话块下标。 */ steers: Set<number>;
}

/** 将子代理事实流规约为标准 Turn；旧冷历史仅有 tool 事实时自动平滑补齐工具起止。 */
export function buildSubagentTurn(agent: AgentView, parentTurn: Turn): ProjectedDetail {
  const hasStreamTools = agent.events.some(event => event.kind === 'stream' && event.stream?.type === 'tool_start');
  const firstStart = agent.events.find(event => event.kind === 'start');
  let subTurn: Turn = {
    id: `subagent:${agent.key}`,
    workerTurnId: agent.turnId,
    user: firstStart?.text ?? '',
    blocks: [],
    started: agent.started ?? firstStart?.at ?? parentTurn.started,
    replayed: agent.replayed,
  };
  const notices: ProjectedDetail['notices'] = [];
  const steers = new Set<number>();
  let legacyTool: { id: string; name: string } | undefined;

  function closeLegacyTool(at: number) {
    if (!legacyTool) return;
    const { id, name } = legacyTool;
    legacyTool = undefined;
    subTurn = reduceEvents(subTurn, [{ type: 'tool_end', toolCallId: id, toolName: name, payload: {} }], at);
  }

  function appendUniqueText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const lastText = subTurn.blocks.findLast(block => block.kind === 'text');
    if (lastText?.kind === 'text' && lastText.text.trim() === trimmed) return;
    subTurn = { ...subTurn, blocks: [...subTurn.blocks, { kind: 'text', text }] };
  }

  for (const block of parentTurn.blocks) {
    if (block.kind === 'answers' && block.origin?.agentId === agent.id && block.origin.turnId === agent.turnId) {
      subTurn = { ...subTurn, blocks: [...subTurn.blocks, { kind: 'answers', rows: block.rows, origin: block.origin }] };
      continue;
    }
    if (block.kind !== 'subagent-event') continue;
    const event = block.event;
    if (event.kind === 'update' || event.turnId !== agent.turnId) continue;

    if (event.agentId === agent.id) {
      if (event.kind === 'start') continue;
      if (event.kind === 'stream' && event.stream) {
        subTurn = reduceEvents(subTurn, [event.stream as EventBody], event.at);
        continue;
      }
      if (event.kind === 'tool') {
        if (hasStreamTools) continue;
        closeLegacyTool(event.at);
        const toolName = event.toolName ?? 'tool';
        const isRead = toolName.toLowerCase() === 'read';
        const payload = isRead && event.text ? { path: event.text, read: { source: 'file', target: event.text } } : {};
        subTurn = reduceEvents(subTurn, [{
          type: 'tool_start', toolCallId: event.id, toolName,
          intent: isRead ? undefined : event.text, payload,
        }], event.at);
        legacyTool = { id: event.id, name: toolName };
        continue;
      }
      if (event.kind === 'message' && event.text) {
        closeLegacyTool(event.at);
        if (event.from === 'user' || event.from === 'parent') {
          if (event.from === 'user') steers.add(subTurn.blocks.length);
          subTurn = { ...subTurn, blocks: [...subTurn.blocks, { kind: 'user', text: event.text }] };
        } else if (event.from === 'child') {
          appendUniqueText(event.text);
        }
        continue;
      }
      if (event.kind === 'finish') {
        closeLegacyTool(event.at);
        subTurn = { ...subTurn, ended: event.at, progress: undefined, messageBlock: undefined, messageOffset: undefined };
        if (event.status === 'done' && event.text) appendUniqueText(event.text);
        else if (event.status === 'failed') subTurn.error = event.text || (event.beforeStart ? '未启动 · 派发失败' : '任务未完成');
        else if (event.status === 'stopped') subTurn.error = event.text || '已停止';
        continue;
      }
      notices.push({ index: subTurn.blocks.length, event });
      continue;
    }

    if (event.parentId !== agent.id) continue;
    closeLegacyTool(event.at);
    const projected: SubagentEvent = { ...event, parentId: undefined };
    const copy: Turn = { ...subTurn, blocks: subTurn.blocks.slice() };
    applySubagent(copy, projected);
    subTurn = copy;
  }

  if (legacyTool && !isActiveAgent(agent)) closeLegacyTool(agent.ended ?? subTurn.started);
  if (subTurn.ended === undefined && !isActiveAgent(agent)) {
    subTurn = { ...subTurn, ended: agent.ended ?? subTurn.started, progress: undefined };
  }
  return { turn: subTurn, notices, steers };
}

/** 与主对话完全一致的子代理对话流视图（只读详情模式，无编辑/分支/评价控件）。 */
export function SubagentDetailStream({ agent, turn, memory, expanded, chat, locate }: {
  /** 选中的子代理实例。 */ agent: AgentView;
  /** 承载该实例的所属主轮。 */ turn: Turn;
  /** 该实例独立的流式折叠与滚动状态。 */ memory: TurnViewState;
  /** 是否处于通栏放大模式。 */ expanded: boolean;
  /** 当前所属会话。 */ chat: Chat;
  /** 定位主输入器待处理审批。 */ locate(): void;
}) {
  const { turn: subTurn, notices, steers } = useMemo(() => buildSubagentTurn(agent, turn), [agent, turn]);
  const parts = useMemo(() => segments(subTurn.blocks), [subTurn.blocks]);
  const names = useMemo(() => shortNames(subTurn.blocks), [subTurn.blocks]);
  const nested = useMemo(() => turnCollaboration(subTurn), [subTurn]);
  const finished = subTurn.ended !== undefined;
  const pending = requestFor(chat.requests, agent);
  const position = pending ? chat.requests.indexOf(pending) : -1;
  const last = parts.at(-1);
  const tail = last?.kind === 'reply' && last.block.kind === 'answers' ? parts.at(-2) : last;
  const activeGroup = tail?.kind === 'group' && (tail.image ? tail.image.status === 'running' : tail === last) ? tail : undefined;
  const prompt = !finished && !subTurn.error && !activeGroup &&
    (Boolean(pending) || !last || (subTurn.progress && (last.kind === 'reply' || subTurn.progress.kind !== 'waiting')));

  const noticeGroups = new Map<number, SubagentEvent[]>();
  for (const item of notices) {
    const list = noticeGroups.get(item.index);
    if (list) list.push(item.event);
    else noticeGroups.set(item.index, [item.event]);
  }
  let cursor = 0;
  const flushNotices = (through: number): ReactNode[] => {
    const rendered: ReactNode[] = [];
    for (; cursor <= through; cursor++) {
      const list = noticeGroups.get(cursor);
      if (!list) continue;
      for (const event of list) {
        rendered.push(<AgentEvent key={`notice:${event.id}`} event={event} memory={memory} expanded={expanded} />);
      }
    }
    return rendered;
  };

  return <div className={SA_DETAIL_STREAM}>
    <section className="stream-turn" data-turn={subTurn.id} data-stage={finished ? 'done' : 'work'}>
      {subTurn.user && <UserMessage fromParent turnId={subTurn.id} text={subTurn.user} editable={false} ready={false} submitting={false} />}
      <div className="mixed-flow">
        {parts.map((part, partIndex) => {
          if (part.kind === 'group') {
            const active = !finished && part === activeGroup;
            const before = subTurn.blocks.findIndex(block => block.kind === 'tool' && block.tool.id === part.id);
            return <Fragment key={`group:${part.id}`}>
              {before >= 0 && flushNotices(before)}
              <ToolGroup chatId={chat.id} tools={part.tools} names={names} memory={memory}
                live={!finished} active={active} progress={active ? subTurn.progress : undefined}
                pending={active && Boolean(pending)} />
              {part.image && <GeneratedImage key={part.image.id} chatId={chat.id} tool={part.image}
                finished={finished} stopped={subTurn.error === '已停止'} />}
            </Fragment>;
          }
          const { block, index } = part;
          const prefix = flushNotices(index);
          let body: ReactNode = null;
          switch (block.kind) {
            case 'text':
              body = <MarkdownBody key={`text:${index}`} text={block.text} live={memory.live}
                streaming={!finished && !pending && !subTurn.progress && !subTurn.error && index === subTurn.messageBlock} />;
              break;
            case 'user': {
              const directed = steers.has(index);
              body = <UserMessage key={`user:${index}`} turnId={subTurn.id} fromParent={!directed}
                blockIndex={directed ? index : undefined} text={block.text}
                editable={false} ready={false} submitting={false} />;
              break;
            }
            case 'answers':
              body = block.origin ? <AgentReceipt key={`receipt:${index}`} origin={block.origin} rows={block.rows} /> : null;
              break;
            case 'subagent-batch': {
              const batch = nested.batches.get(block.batchId);
              body = batch ? <BatchCard key={`batch:${batch.id}`} batch={batch} memory={memory} /> : null;
              break;
            }
            case 'subagent-event': {
              const child = nested.agents.get(agentKey(block.event.turnId, block.event.agentId));
              body = child ? <AgentMessage key={`child:${block.event.id}`} event={block.event} agent={child}
                side="detail" memory={memory} expanded={expanded} /> : null;
              break;
            }
          }
          return <Fragment key={`reply:${partIndex}:${index}`}>{prefix}{body}</Fragment>;
        })}
        {flushNotices(subTurn.blocks.length)}
        {prompt && <ToolGroup chatId={chat.id} tools={[]} names={names} memory={memory} live active
          progress={subTurn.progress} pending={Boolean(pending)} />}
      </div>
      {subTurn.error && <p className="stream-error" role="status"><CircleAlert size={16} /><span>{subTurn.error}</span></p>}
      {pending && <button type="button" className={cn(SA_LINK, SA_LOCATE)} onClick={locate}>
        <ShieldCheck size={15} aria-hidden="true" />
        {position > 0 ? `审批队列第 ${position + 1} 项 · 到主输入器查看` : '到主输入器查看待确认请求'}
        <LocateFixed size={14} aria-hidden="true" />
      </button>}
    </section>
  </div>;
}
