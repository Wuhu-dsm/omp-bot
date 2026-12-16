/** 详情是子代理的对话；树按实例划分活跃、已结束两组。 */
import { ChevronRight, LocateFixed, ShieldCheck } from 'lucide-react';
import { memo, useId, useState, type ReactNode } from 'react';
import type { Chat, Turn } from '../model';
import { elapsed } from '../stream/tool-data';
import { AgentAvatar } from './avatar';
import { agentKey, isActiveAgent, requestFor, statusText, turnCollaboration, type AgentView, type Collaboration } from './model';
import { AgentEvent, AgentMessage, AgentReceipt, BatchCard, type DisclosureMemory } from './timeline';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });

interface TreeProps {
  /** 当前会话。 */ chat: Chat;
  /** 已确认的实例与上级。 */ view: Collaboration;
  /** 树枝的手动开合。 */ branches: Map<string, boolean>;
  /** 用户看过的最新事实。 */ read: ReadonlyMap<string, string>;
  /** 由用户主动进入详情。 */ open(key: string, source: HTMLElement): void;
  /** 受理中的停止状态。 */ stopping(agent: AgentView): boolean;
  /** 可见时驱动活跃用时。 */ now: number;
}

function TreeItem({ props, agent, present, group }: {
  /** 树区域共用的显示参数。 */ props: TreeProps;
  /** 当前行。 */ agent: AgentView;
  /** 本分组中的实例身份。 */ present: Set<string>;
  /** 同组子树的邻接关系。 */ group: Map<string | undefined, AgentView[]>;
}) {
  const { chat, view, branches, read, open, stopping, now } = props;
  const id = useId();
  const [expanded, setExpanded] = useState(() => branches.get(agent.key));
  const children = group.get(agent.key);
  const isOpen = expanded ?? isActiveAgent(agent);
  const parent = agent.parent && !present.has(agent.parent) ? view.agents.get(agent.parent) : undefined;
  const hasUnread = Boolean(agent.attention && read.get(agent.key) !== agent.attention && !agent.replayed);
  const request = requestFor(chat.requests, agent);
  const status = stopping(agent) ? 'stopping' : agent.status;
  const time = agent.ended !== undefined ? clock.format(agent.ended)
    : agent.started !== undefined && isActiveAgent(agent) ? elapsed(agent.started, Math.max(now, agent.started)) : undefined;
  const label = request && status !== 'stopping' ? '等待确认' : statusText[status];
  return <li data-subagent-id={agent.id} data-subagent-parent={agent.parentId ?? ''} data-subagent-turn={agent.turnId}
    data-subagent-status={status} data-subagent-unread={hasUnread ? 'true' : undefined}>
    <div className="sa-tree-row">
      {children?.length ? <button type="button" className="sa-icon sa-branch" aria-label={`${agent.name}的下级（${children.length} 位）`}
        aria-expanded={isOpen} aria-controls={id} onClick={() => {
          setExpanded(!isOpen);
          branches.set(agent.key, !isOpen);
        }}><ChevronRight size={14} aria-hidden="true" /></button> : null}
      <button type="button" className="sa-tree-agent" aria-label={`${agent.name}，${label}，打开动态${hasUnread ? '，有未读消息' : ''}`}
        onClick={event => open(agent.key, event.currentTarget)}>
        <AgentAvatar avatar={agent.avatar} size={32} />
        <span className="sa-tree-name"><strong>{agent.name}</strong>{agent.task && <small title={agent.task}>{agent.task}</small>}
          {parent && <small className="sa-parent-clue">上级：{parent.name}</small>}
        </span>
        {hasUnread && <span className="sa-unread" aria-hidden="true" />}
        <span className="sa-tree-status" data-event-status={request && status !== 'stopping' ? 'approval' : status}>
          {label}{time && <small>{time}</small>}
        </span>
        <ChevronRight size={13} aria-hidden="true" />
      </button>
    </div>
    {children?.length ? <ul id={id} className="sa-tree-branch" hidden={!isOpen}>
      {isOpen && children.map(child => <TreeItem key={child.key} props={props} agent={child} present={present} group={group} />)}
    </ul> : null}
  </li>;
}

/** 跨组保留实际父级提示，不把已结束的实例复制到活跃树。 */
export function AgentTree(props: TreeProps) {
  const agents = [...props.view.agents.values()];
  const live = agents.filter(isActiveAgent);
  const completed = agents.filter(agent => !isActiveAgent(agent)).sort((a, b) => (b.ended ?? 0) - (a.ended ?? 0));
  const groups = [
    { title: '活跃', agents: live, empty: '没有活跃的子代理' },
    { title: '已结束', agents: completed, empty: '还没有已结束的子代理' },
  ];
  return <div data-subagent-tree>{groups.map(section => {
    const present = new Set(section.agents.map(agent => agent.key));
    const group = new Map<string | undefined, AgentView[]>();
    for (const agent of section.agents) {
      const parent = agent.parent && present.has(agent.parent) ? agent.parent : undefined;
      const list = group.get(parent);
      if (list) list.push(agent);
      else group.set(parent, [agent]);
    }
    return <section className="sa-tree-section" key={section.title}>
      <h3>{section.title}<small> · {section.agents.length}</small></h3>
      {section.agents.length ? <ul>{group.get(undefined)?.map(agent =>
        <TreeItem key={agent.key} props={props} agent={agent} present={present} group={group} />)}</ul> : <p>{section.empty}</p>}
    </section>;
  })}</div>;
}

/** 第一条消息就是父代理给的任务；派发下级也在真实时间线原位显示。 */
export const AgentDetail = memo(function AgentDetail({ agent, turn, memory, expanded, chat, locate }: {
  /** 选中的实例。 */ agent: AgentView;
  /** 保存本轮实际活动的主轮。 */ turn: Turn;
  /** 此详情独立的滚动及折叠状态。 */ memory: DisclosureMemory;
  /** 是否进入宽幅阅读。 */ expanded: boolean;
  /** 当前会话与审批队列。 */ chat: Chat;
  /** 仅定位主输入器，不在详情中接收审批。 */ locate(): void;
}) {
  const { batches, agents } = turnCollaboration(turn);
  const first = agent.events.find(event => event.kind === 'start');
  const items: ReactNode[] = [];
  const renderedBatches = new Set<string>();
  for (const [index, block] of turn.blocks.entries()) {
    if (block.kind === 'answers' && block.origin?.agentId === agent.id && block.origin.turnId === agent.turnId) {
      items.push(<AgentReceipt key={`approval:${index}`} origin={block.origin} rows={block.rows} />);
      continue;
    }
    if (block.kind !== 'subagent-event') continue;
    const event = block.event;
    if (event.kind === 'update' || event.turnId !== agent.turnId) continue;
    if (event.agentId === agent.id) {
      if (event.kind === 'start') continue;
      items.push(event.kind === 'message' ? <AgentMessage key={event.id} event={event} agent={agent}
        own side="detail" memory={memory} expanded={expanded} />
        : <AgentEvent key={event.id} event={event} memory={memory} expanded={expanded} />);
      continue;
    }
    if (event.parentId !== agent.id) continue;
    if ((event.kind === 'start' || event.beforeStart) && !renderedBatches.has(event.batchId)) {
      renderedBatches.add(event.batchId);
      const batch = batches.get(event.batchId);
      if (batch) items.push(<BatchCard key={`batch:${event.batchId}`} batch={batch} memory={memory} />);
    }
    if ((event.kind === 'start' || event.kind === 'message') && event.from !== 'user') {
      const child = agents.get(agentKey(event.turnId, event.agentId));
      if (child) items.push(<AgentMessage key={event.id} event={event} agent={child} side="detail" memory={memory} expanded={expanded} />);
    }
  }
  const pending = requestFor(chat.requests, agent);
  const position = pending ? chat.requests.indexOf(pending) : -1;
  return <div className="sa-detail-timeline">
    {first && <AgentMessage event={first} agent={agent} memory={memory} expanded={expanded} own side="detail" />}
    {items}
    {pending && <button type="button" className="sa-link sa-locate" onClick={locate}>
      <ShieldCheck size={15} aria-hidden="true" />
      {position > 0 ? `审批队列第 ${position + 1} 项 · 到主输入器查看` : '到主输入器查看待确认请求'}
      <LocateFixed size={14} aria-hidden="true" />
    </button>}
  </div>;
});
