/** 详情是子代理的对话；树按实例划分活跃、已结束两组。 */
import { ChevronRight } from 'lucide-react';
import { memo, useId, useState } from 'react';
import type { Chat, Turn } from '../model';
import { elapsed } from '../stream/tool-data';
import type { TurnViewState } from '../stream/tool-group';
import { AgentAvatar } from './avatar';
import { SubagentDetailStream } from './detail-stream';
import { agentIntent, isActiveAgent, requestFor, statusText, type AgentView, type Collaboration } from './model';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 收起代理树父节点时，递归清除所有后代在 branches 中的展开记录，再次展开时子树默认收起。 */
export function collapseTreeBranch(
  branches: Map<string, boolean>,
  key: string,
  group: Map<string | undefined, AgentView[]>,
): void {
  branches.set(key, false);
  const stack = [...(group.get(key) ?? [])];
  while (stack.length) {
    const child = stack.pop()!;
    branches.delete(child.key);
    const grandchildren = group.get(child.key);
    if (grandchildren?.length) stack.push(...grandchildren);
  }
}

interface TreeProps {
  /** 当前会话。 */ chat: Chat;
  /** 已确认的实例与上级。 */ view: Collaboration;
  /** 树枝的手动开合。 */ branches: Map<string, boolean>;
  /** 用户看过的最新事实。 */ read: ReadonlyMap<string, string>;
  /** 由用户主动进入详情。 */ open(key: string, source: HTMLElement): void;
  /** 受理中的停止状态。 */ stopping(agent: AgentView): boolean;
  /** 可见时驱动活跃用时。 */ now: number;
}

function TreeItem({ props, agent, present, group, defaultOpen = true }: {
  /** 树区域共用的显示参数。 */ props: TreeProps;
  /** 当前行。 */ agent: AgentView;
  /** 本分组中的实例身份。 */ present: Set<string>;
  /** 同组子树的邻接关系。 */ group: Map<string | undefined, AgentView[]>;
  /** 未被祖先显式收起时，活跃节点是否默认展开。 */ defaultOpen?: boolean;
}) {
  const { chat, view, branches, read, open, stopping, now } = props;
  const id = useId();
  const [expanded, setExpanded] = useState(() => branches.get(agent.key));
  const [resetChildren, setResetChildren] = useState(false);
  const children = group.get(agent.key);
  const active = isActiveAgent(agent);
  const isOpen = expanded ?? (defaultOpen && active);
  const parent = agent.parent && !present.has(agent.parent) ? view.agents.get(agent.parent) : undefined;
  const hasUnread = Boolean(agent.attention && read.get(agent.key) !== agent.attention && !agent.replayed);
  const request = requestFor(chat.requests, agent);
  const status = stopping(agent) ? 'stopping' : agent.status;
  const intent = agentIntent(agent);
  const time = agent.ended !== undefined ? clock.format(agent.ended)
    : agent.started !== undefined && active ? elapsed(agent.started, Math.max(now, agent.started)) : undefined;
  const label = request && status !== 'stopping' ? '等待确认' : statusText[status];
  return <li data-subagent-id={agent.id} data-subagent-parent={agent.parentId ?? ''} data-subagent-turn={agent.turnId}
    data-subagent-status={status} data-subagent-active={active ? 'true' : undefined} data-subagent-unread={hasUnread ? 'true' : undefined}>
    <div className="sa-tree-row">
      {children?.length ? <button type="button" className="sa-icon sa-branch" aria-label={`${agent.name}的下级（${children.length} 位）`}
        aria-expanded={isOpen} aria-controls={id} onClick={() => {
          const next = !isOpen;
          setExpanded(next);
          if (next) branches.set(agent.key, true);
          else {
            collapseTreeBranch(branches, agent.key, group);
            setResetChildren(true);
          }
        }}><ChevronRight size={14} aria-hidden="true" /></button> : null}
      <button type="button" className="sa-tree-agent" aria-label={`${agent.name}，${label}${intent ? `，${intent}` : ''}，打开动态${hasUnread ? '，有未读消息' : ''}`}
        onClick={event => open(agent.key, event.currentTarget)}>
        <AgentAvatar avatar={agent.avatar} size={32} active={active} />
        <span className="sa-tree-name"><strong>{agent.name}</strong>
          {intent && <small className="sa-tree-intent" title={intent}>{intent}</small>}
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
      {isOpen && children.map(child => <TreeItem key={child.key} props={props} agent={child} present={present} group={group}
        defaultOpen={!resetChildren} />)}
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

/** 第一条消息就是父代理给的任务；详情与主会话对话流完全对齐。 */
export const AgentDetail = memo(function AgentDetail({ agent, turn, memory, expanded, chat, locate }: {
  /** 选中的实例。 */ agent: AgentView;
  /** 保存本轮实际活动的主轮。 */ turn: Turn;
  /** 此详情独立的滚动及折叠状态。 */ memory: TurnViewState;
  /** 是否进入宽幅阅读。 */ expanded: boolean;
  /** 当前会话与审批队列。 */ chat: Chat;
  /** 仅定位主输入器，不在详情中接收审批。 */ locate(): void;
}) {
  return <SubagentDetailStream agent={agent} turn={turn} memory={memory} expanded={expanded} chat={chat} locate={locate} />;
});
