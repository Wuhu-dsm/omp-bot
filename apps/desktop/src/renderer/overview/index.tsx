/** 正式会话概览只组合当前会话确有内容的导航和事实。 */
import { ChevronRight, UsersRound } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { withViewTransition } from '../lib/view-transition';
import type { Chat } from '../model';
import { AgentAvatar } from '../subagents/avatar';
import { agentIntent, isActiveAgent, requestFor, statusText, type AgentView, type Collaboration } from '../subagents/model';
import { SA_UNREAD } from '../subagents/styles';
import { OverviewIcon } from './icon';
import {
  OVERVIEW_AGENT, OVERVIEW_AGENT_INTENT, OVERVIEW_AGENT_LIST, OVERVIEW_AGENT_NAME, OVERVIEW_AGENT_PARENT,
  OVERVIEW_ASIDE, OVERVIEW_BODY, OVERVIEW_COUNT, OVERVIEW_DETAILS, OVERVIEW_ROSTER, OVERVIEW_ROSTER_ARROW,
  OVERVIEW_STATUS, OVERVIEW_SUMMARY,
} from './styles';

export { OverviewWorkspaceBanner } from './workspace-banner';

/** 概览由顶栏按钮控制显隐；隐藏时整块卸载以重置子分组的展开状态。 */
export function SessionOverview({ shown, floating, context, trigger, show, children }: {
  /** 概览内容是否实际展开。 */ shown: boolean;
  /** 右侧抽屉已打开时以浮层叠在主对话右上角，不挤压主对话。 */ floating?: boolean;
  /** 位于概览标题下方的当前分支与工作树信息条。 */ context?: ReactNode;
  /** 抽屉关闭时的焦点回退引用（兼容保留）。 */ trigger: RefObject<HTMLButtonElement | null>;
  /** 用户手动开关概览。 */ show(open: boolean): void;
  /** 差异、子代理、后台命令和项目服务的真实内容。 */ children: ReactNode;
}) {
  if (!shown) return null;
  return <aside className={OVERVIEW_ASIDE} data-session-overview data-open="true" data-floating={floating ? 'true' : undefined} aria-label="概览"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      (trigger.current ?? document.querySelector<HTMLButtonElement>('[data-overview-toggle]'))?.focus({ preventScroll: true });
      withViewTransition(() => show(false));
    }}>
    <header className="overview-head">
      <OverviewIcon size={15} /> <span>概览</span>
    </header>
    {context}
    <div className={OVERVIEW_BODY} id="sessionOverview">{children}</div>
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
    return <ul className={OVERVIEW_AGENT_LIST}>{agents.map(agent => {
      const status = stopping(agent) ? 'stopping' : requestFor(requests, agent) ? 'approval' : agent.status;
      const label = status === 'approval' ? '等待确认' : statusText[status];
      const unseen = hasUnread(agent);
      const intent = agentIntent(agent);
      const parent = agent.parent && view.agents.get(agent.parent);
      return <li key={agent.key}><button type="button" className={OVERVIEW_AGENT} data-overview-agent={agent.id}
        data-overview-agent-turn={agent.turnId} data-subagent-open={`overview:${agent.key}`} title={agent.name}
        aria-label={`${agent.name} · ${label}${unseen ? '，有未读动态' : ''}${intent && `，${intent}`}`} onClick={event => open(agent.key, event.currentTarget)}>
        <AgentAvatar avatar={agent.avatar} size={22} active={isActiveAgent(agent)} />
        <span className={OVERVIEW_AGENT_NAME}>{agent.name}
          {parent && <small className={OVERVIEW_AGENT_PARENT} title={`上级：${parent.name}`}>上级：{parent.name}</small>}
          {intent && <small className={OVERVIEW_AGENT_INTENT} title={intent}>{intent}</small>}</span>
        {unseen && <span className={SA_UNREAD} title="未读动态" />}
        <span className={OVERVIEW_STATUS} data-event-status={status}>{label}</span>
      </button></li>;
    })}</ul>;
  }
  return <section className="overview-agents" data-overview-agents>
    <button className={OVERVIEW_ROSTER} type="button" aria-label="子代理" aria-controls="subagentRail" aria-expanded={pane}
      onClick={event => openList(event.currentTarget)}>
      <UsersRound size={15} aria-hidden="true" /> <span>子代理</span>
      <span className={OVERVIEW_COUNT} aria-label={`${view.agents.size} 位子代理`}>{view.agents.size}</span>
      {unread && <span className={SA_UNREAD} title="未读动态" />}
      <ChevronRight size={13} className={OVERVIEW_ROSTER_ARROW} aria-hidden="true" />
    </button>
    {active.length > 0 && <details className={OVERVIEW_DETAILS} open data-overview-agent-group="active">
      <summary className={OVERVIEW_SUMMARY}><ChevronRight size={12} aria-hidden="true" />活跃 <span className={OVERVIEW_COUNT}>{active.length}</span></summary>
      {rows(active)}
    </details>}
    {settled.length > 0 && <details className={OVERVIEW_DETAILS} data-overview-agent-group="settled">
      <summary className={OVERVIEW_SUMMARY}><ChevronRight size={12} aria-hidden="true" />已结束 <span className={OVERVIEW_COUNT}>{settled.length}</span>
        {failed > 0 && <span className="text-status-error" data-event-status="failed">{failed} 位未完成</span>}
      </summary>
      {rows(settled)}
    </details>}
  </section>;
}
