/** 正式会话概览只组合当前会话确有内容的导航和事实。 */
import { ChevronDown, ChevronRight, PanelsTopLeft, UsersRound } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type { Chat } from '../model';
import { AgentAvatar } from '../subagents/avatar';
import { isActiveAgent, requestFor, statusText, type AgentView, type Collaboration } from '../subagents/model';
import './overview.css';

/** 仅投影本实例的最新工具说明，避免把聊天或最终输出当作操作意图。 */
function agentIntent(agent: AgentView) {
  const tool = isActiveAgent(agent) ? agent.events.findLast(event => event.kind === 'tool') : undefined;
  const text = (tool?.text?.trim() || agent.task?.trim() || '').replace(/\s+/g, ' ');
  return text.length > 160 ? Array.from(text).slice(0, 160).join('') + '…' : text;
}

/** 概览和触发器使用同一节点，收展后键盘焦点不丢。 */
export function SessionOverview({ shown, trigger, show, children }: {
  /** 概览内容是否实际展开。 */ shown: boolean;
  /** 抽屉关闭时可以回到概览的按钮。 */ trigger: RefObject<HTMLButtonElement | null>;
  /** 用户手动开关概览。 */ show(open: boolean): void;
  /** 差异、子代理、后台命令和项目服务的真实内容。 */ children: ReactNode;
}) {
  return <aside className="sa-top overview" data-session-overview data-open={shown} aria-label="会话概览"
    onKeyDown={event => {
      if (!shown || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      trigger.current?.focus({ preventScroll: true });
      show(false);
    }}>
    <button ref={trigger} className="overview-toggle" type="button" data-overview-toggle
      aria-label={shown ? '收起会话概览' : '会话概览'} aria-expanded={shown} aria-controls="sessionOverview"
      onClick={() => show(!shown)}>
      <PanelsTopLeft size={15} aria-hidden="true" /> <span>会话概览</span>
      <ChevronDown size={13} aria-hidden="true" className="overview-chevron" />
    </button>
    <div className="overview-body" id="sessionOverview" hidden={!shown}>{children}</div>
  </aside>;
}

/** 当前实例不是角色模板：头像、未读和状态均取同一子代理读模型。 */
export function AgentSummary({ view, requests, read, stopping, pane, openList, open }: {
  /** 当前会话的代理及层次。 */ view: Collaboration;
  /** 主输入器持有的真实待处理请求；此处只显示状态。 */ requests: Chat['requests'];
  /** 各代理最后标记为已阅的事件。 */ read: ReadonlyMap<string, string>;
  /** 真实停止状态和已发出的控制请求。 */ stopping(agent: AgentView): boolean;
  /** 列表或详情是否已打开。 */ pane: boolean;
  /** 打开原有子代理列表。 */ openList(source: HTMLButtonElement): void;
  /** 直接打开所选实例。 */ open(key: string, source: HTMLElement): void;
}) {
  const active: AgentView[] = [], settled: AgentView[] = [];
  let unread = false, failed = 0;
  const hasUnread = (agent: AgentView) => Boolean(agent.attention && !agent.replayed && read.get(agent.key) !== agent.attention);
  for (const agent of view.agents.values()) {
    (isActiveAgent(agent) ? active : settled).push(agent);
    if (hasUnread(agent)) unread = true;
    if (agent.status === 'failed') failed++;
  }
  function rows(agents: readonly AgentView[]) {
    return <ul className="overview-agent-list">{agents.map(agent => {
      const status = stopping(agent) ? 'stopping' : requestFor(requests, agent) ? 'approval' : agent.status;
      const label = status === 'approval' ? '等待确认' : statusText[status];
      const unseen = hasUnread(agent);
      const intent = agentIntent(agent);
      const parent = agent.parent && view.agents.get(agent.parent);
      return <li key={agent.key}><button type="button" className="overview-agent" data-overview-agent={agent.id}
        data-overview-agent-turn={agent.turnId} data-subagent-open={`overview:${agent.key}`} title={agent.name}
        aria-label={`${agent.name} · ${label}${unseen ? '，有未读动态' : ''}${intent && `，${intent}`}`} onClick={event => open(agent.key, event.currentTarget)}>
        <AgentAvatar avatar={agent.avatar} size={22} />
        <span className="overview-agent-name">{agent.name}
          {parent && <small title={`上级：${parent.name}`}>上级：{parent.name}</small>}
          {intent && <small className="overview-agent-intent" title={intent}>{intent}</small>}</span>
        {unseen && <span className="sa-unread" title="未读动态" />}
        <span className="overview-status" data-event-status={status}>{label}</span>
      </button></li>;
    })}</ul>;
  }
  return <section className="overview-agents" data-overview-agents>
    <button className="overview-roster" type="button" aria-label="子代理" aria-controls="subagentRail" aria-expanded={pane}
      onClick={event => openList(event.currentTarget)}>
      <UsersRound size={15} aria-hidden="true" /> <span>子代理</span>
      <span className="overview-count" aria-label={`${view.agents.size} 位子代理`}>{view.agents.size}</span>
      {unread && <span className="sa-unread" title="未读动态" />}
      <ChevronRight size={13} className="overview-roster-arrow" aria-hidden="true" />
    </button>
    {active.length > 0 && <details open data-overview-agent-group="active">
      <summary><ChevronRight size={12} aria-hidden="true" />活跃 <span className="overview-count">{active.length}</span></summary>
      {rows(active)}
    </details>}
    {settled.length > 0 && <details data-overview-agent-group="settled">
      <summary><ChevronRight size={12} aria-hidden="true" />已结束 <span className="overview-count">{settled.length}</span>
        {failed > 0 && <span data-event-status="failed">{failed} 位未完成</span>}
      </summary>
      {rows(settled)}
    </details>}
  </section>;
}
