/** 批次行只总结执行；双向消息、审批回执和实际结果各自展示。 */
import { ArrowUpRight, ChevronRight, CircleAlert, Clock3, CornerDownLeft, LocateFixed, Terminal } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { SubagentEvent, SubagentOrigin } from '@omp-bot/protocol';
import { cn } from '../lib/cn';
import { MarkdownBody } from '../components/markdown';
import { MagicText } from '../magic/text';
import type { Answer } from '../model';
import { AgentAvatar } from './avatar';
import { useSubagents } from './context';
import { agentIntent, agentKey, isActiveAgent, statusText, type AgentView, type BatchView } from './model';
import {
  SA_ACTIVE_DOT_BEFORE, SA_ACTIVE_SHIMMER, SA_BATCH, SA_BATCH_AVATARS, SA_BATCH_EVENTS, SA_BATCH_ITEM,
  SA_BATCH_NAME, SA_BATCH_RESULT, SA_BATCH_STATUS, SA_BUBBLE, SA_CHEVRON, SA_DISCLOSURE, SA_DISCLOSURE_BODY,
  SA_DISCLOSURE_BODY_IN, SA_DISCLOSURE_BODY_OWN, SA_EVENT_AGENT, SA_EVENT_INTENT, SA_EVENT_LINE,
  SA_EVENT_NAME, SA_EVENT_STATUS, SA_FINAL, SA_LINK, SA_MESSAGE, SA_MESSAGE_BODY, SA_MESSAGE_SCROLL,
  SA_OWN_MESSAGE, SA_PLAIN, SA_REASON, SA_RECEIPT, SA_RECORD, SA_RECORD_TITLE, SA_TIME,
} from './styles';

export interface DisclosureMemory {
  /** 用户显式选择的开合状态。 */ disclosures: Map<string, boolean>;
  /** 格内正文独立阅读位置。 */ offsets: Map<string, number>;
}

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });
const toolActions = new Map(Object.entries({
  read: '读取文件', write: '写入文件', edit: '编辑文件', bash: '运行终端命令', eval: '执行代码',
  grep: '搜索内容', find: '查找文件', ls: '浏览目录', ask: '发起提问', todo: '更新任务清单',
  task: '派发子代理', yield: '提交回报', generate_image: '生成图片',
}));

function Disclosure({ memory, identity, initiallyOpen = false, onToggle, label, children, buttonClass, bodyClass }: {
  /** 所属位置的开合状态。 */ memory: DisclosureMemory;
  /** 当前条目的稳定身份。 */ identity: string;
  /** 默认是否展开。 */ initiallyOpen?: boolean;
  /** 开合状态切换后的联动回调。 */ onToggle?: (nextOpen: boolean) => void;
  /** 折叠标题。 */ label: ReactNode;
  /** 展开正文按需挂载。 */ children: ReactNode;
  /** 折叠按钮附加样式。 */ buttonClass?: string;
  /** 展开正文容器覆盖样式。 */ bodyClass?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(() => memory.disclosures.get(identity) ?? initiallyOpen);
  return <>
    <button type="button" className={cn(SA_DISCLOSURE, buttonClass)} aria-expanded={open} aria-controls={id} onClick={() => {
      const next = !open;
      memory.disclosures.set(identity, next);
      onToggle?.(next);
      setOpen(next);
    }}>{label}<ChevronRight className={SA_CHEVRON} size={13} aria-hidden="true" /></button>
    <div id={id} className={bodyClass ?? SA_DISCLOSURE_BODY} hidden={!open}>{open && children}</div>
  </>;
}

/** 收起外层批次卡片时，清除该批次内嵌结果展开记忆，再次展开时子项默认收起。 */
export function collapseBatchDisclosures(memory: DisclosureMemory, batch: BatchView): void {
  for (const agent of batch.agents.values()) {
    for (const event of agent.events) {
      if (event.kind === 'finish') memory.disclosures.delete(`result:${event.id}`);
    }
  }
}

function retryLabel(event: SubagentEvent) {
  const attempts = event.attempt === undefined ? '重试' : `第 ${event.attempt}${event.limit === undefined ? '' : `/${event.limit}`} 次重试`;
  if (event.kind === 'retry-recovered') return `${attempts} · 已恢复`;
  if (event.kind === 'retry-failed') return `${attempts} · 已耗尽`;
  return event.delayMs === undefined ? attempts : `${attempts} · 等待 ${Math.ceil(event.delayMs / 100) / 10} 秒`;
}

function stageLabel(event: SubagentEvent) {
  if (event.kind === 'start') return '开始工作';
  if (event.kind === 'stopping') return '已请求停止';
  if (event.kind === 'handoff') return '已交回上级';
  if (event.kind === 'finish') return event.beforeStart ? '未启动 · 派发失败' : statusText[event.status ?? 'failed'];
  return retryLabel(event);
}

/** 一次派发只生成一个独立摘要，每位子代理占一行并原位更新运行态与终态。 */
export function BatchCard({ batch, memory }: {
  /** 当前批次的运行和历史事实。 */ batch: BatchView;
  /** 当前时间线的独立开合状态。 */ memory: DisclosureMemory;
}) {
  const navigation = useSubagents();
  const agents = [...batch.agents.values()];
  let running = 0, retrying = 0, failed = 0, stopped = 0, incomplete = 0;
  for (const agent of agents) {
    if (isActiveAgent(agent)) running++;
    if (agent.status === 'retry') retrying++;
    else if (agent.status === 'failed') failed++;
    else if (agent.status === 'stopped') stopped++;
    else if (agent.status === 'unrecorded') incomplete++;
  }
  const summary = [running ? `${running} 位活跃` : '', retrying ? `${retrying} 位重试等待` : '',
    failed ? `${failed} 位未完成` : '', stopped ? `${stopped} 位已停止` : '', incomplete ? `${incomplete} 位未结算` : '',
  ].filter(Boolean).join(' · ') || '已完成';
  const allNames = agents.map(agent => agent.name);
  const names = allNames.length > 3 ? `${allNames.slice(0, 2).join('、')}等 ${allNames.length} 位` : allNames.join('、');
  return <section className={SA_BATCH} data-subagent-batch={batch.id} data-subagent-active={running ? 'true' : undefined}>
    <Disclosure memory={memory} identity={`batch:${batch.id}`}
      onToggle={next => { if (!next) collapseBatchDisclosures(memory, batch); }}
      label={<>
        <span className={SA_BATCH_AVATARS}>{agents.slice(0, 3).map(agent =>
          <AgentAvatar key={agent.key} avatar={agent.avatar} size={20} active={isActiveAgent(agent)} />)}</span>
        <span className={SA_BATCH_NAME} title={allNames.join('、')}>{names}</span>
        <span className={cn(SA_BATCH_STATUS, running > 0 && SA_ACTIVE_DOT_BEFORE)}>{summary}</span>
      </>}>
      <ol className={SA_BATCH_EVENTS}>{agents.map(agent => {
        const active = isActiveAgent(agent);
        const status = navigation?.stopping(agent) ? 'stopping' : agent.status;
        const finish = agent.events.findLast(event => event.kind === 'finish');
        const latestRetry = agent.events.findLast(event => event.kind.startsWith('retry'));
        const stoppingEvent = agent.events.findLast(event => event.kind === 'stopping');
        const detail = finish?.beforeStart ? '未启动 · 派发失败'
          : status === 'retry' && latestRetry ? retryLabel(latestRetry) : statusText[status];
        const intent = agentIntent(agent);
        const timestamp = finish?.at ?? stoppingEvent?.at ?? latestRetry?.at ?? agent.started;
        return <li key={agent.key} className={SA_BATCH_ITEM} data-subagent-id={agent.id} data-subagent-status={status}
          data-subagent-active={active ? 'true' : undefined}>
          <button type="button" className={cn(SA_EVENT_AGENT, active && SA_ACTIVE_SHIMMER)} data-subagent-open={`batch:${agent.id}`}
            aria-label={`${agent.name} · ${detail}${intent ? `，${intent}` : ''}，打开动态`}
            onClick={e => navigation?.open(agent.key, e.currentTarget)}>
            <AgentAvatar avatar={agent.avatar} size={20} active={active} />
            <span className={SA_EVENT_NAME}>{agent.name}</span>
            <span className={SA_EVENT_STATUS} data-event-status={status}>{detail}</span>
            {intent && <span className={SA_EVENT_INTENT} title={intent}>{intent}</span>}
            {timestamp !== undefined && <time className={SA_TIME} dateTime={new Date(timestamp).toISOString()}>{clock.format(timestamp)}</time>}
          </button>
          {latestRetry?.text && (status === 'retry' || latestRetry.kind === 'retry-failed') &&
            <small className={SA_REASON}>{retryLabel(latestRetry)} · {latestRetry.text}</small>}
          {finish?.text && <div data-subagent-result={finish.id} className={SA_BATCH_RESULT}>
            <Disclosure memory={memory} identity={`result:${finish.id}`} buttonClass="min-h-[25px]"
              label={finish.status === 'done' ? '查看结果' : '查看原因'}>
              <MessageBody memory={memory} identity={`result:${finish.id}`} text={finish.text} scroll />
            </Disclosure>
          </div>}
        </li>;
      })}</ol>
    </Disclosure>
  </section>;
}

function MessageBody({ memory, identity, text, plain, scroll, bubble }: {
  /** 对话区域的阅读位置。 */ memory: DisclosureMemory;
  /** 区域内的消息标识。 */ identity: string;
  /** 原文。 */ text: string;
  /** 用户输入为纯文本。 */ plain?: boolean;
  /** 小窗内长内容独立滚动。 */ scroll?: boolean;
  /** 接收的父方任务和用户补充使用对话气泡。 */ bubble?: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current && scroll) body.current.scrollTop = memory.offsets.get(identity) ?? 0;
  }, [identity, memory, scroll]);
  return <div className={cn(SA_MESSAGE_BODY, bubble && SA_BUBBLE, scroll && SA_MESSAGE_SCROLL)} ref={body}
    aria-label={scroll ? '消息正文' : undefined} role={scroll ? 'region' : undefined} tabIndex={scroll ? 0 : undefined}
    onScroll={scroll ? e => memory.offsets.set(identity, e.currentTarget.scrollTop) : undefined}>
    {plain ? <p className={SA_PLAIN}><MagicText text={text} /></p> : <MarkdownBody text={text} />}
  </div>;
}

/** 同一消息 ID 同时投影到两侧；折叠与滚动始终按位置独立。 */
export function AgentMessage({ event, agent, memory, side, own = false, expanded = false }: {
  /** Worker 确认的消息或带首条任务的开始事实。 */ event: SubagentEvent;
  /** 实际子代理，不按名字查找。 */ agent: AgentView;
  /** 当前时间线的交互记忆。 */ memory: DisclosureMemory;
  /** 主对话或详情的渲染位置。 */ side: 'main' | 'detail';
  /** 消息原所属实例也是当前详情。 */ own?: boolean;
  /** 放大时具备完整行宽和滚动空间。 */ expanded?: boolean;
}) {
  const navigation = useSubagents();
  if (!event.text) return null;
  const from = event.from ?? (event.kind === 'start' ? 'parent' : 'child');
  const parent = agent.parent ? navigation?.view.agents.get(agent.parent)?.name ?? '上级代理' : '主代理';
  const incoming = own ? from !== 'child' : from === 'child';
  const label = own
    ? from === 'user' ? '来自你的定向补充 · 经主代理' : incoming ? `来自${parent}的消息` : `发给${parent}的消息`
    : incoming ? `来自 ${agent.name} 的消息` : `发给 ${agent.name} 的${from === 'user' ? '补充' : '消息'}`;
  const key = `message:${event.id}`;
  return <div className={cn(SA_MESSAGE, own && SA_OWN_MESSAGE)} data-subagent-message={event.id} data-subagent-side={side}
    data-subagent-from={from} data-direction={incoming ? 'in' : 'out'}>
    <Disclosure memory={memory} identity={key} initiallyOpen={side === 'detail'}
      buttonClass={cn(own && 'text-[var(--sa-subtle)]', own && incoming && 'ml-auto')}
      bodyClass={own ? SA_DISCLOSURE_BODY_OWN : cn(SA_DISCLOSURE_BODY, incoming && SA_DISCLOSURE_BODY_IN)}
      label={<>
        {!own && (incoming ? <CornerDownLeft size={15} aria-hidden="true" /> : <ArrowUpRight size={15} aria-hidden="true" />)}
        <span>{label}</span>{side === 'detail' && <time className={SA_TIME} dateTime={new Date(event.at).toISOString()}>{clock.format(event.at)}</time>}
      </>}>
      <MessageBody memory={memory} identity={key} text={event.text} plain={from === 'user'} bubble={own && incoming} scroll={!expanded} />
      {!own && <button type="button" className={SA_LINK} data-subagent-open={`message:${side}:${event.id}`}
        onClick={e => navigation?.open(agent.key, e.currentTarget)}>
        <LocateFixed size={14} aria-hidden="true" />查看子代理
      </button>}
    </Disclosure>
  </div>;
}

/** 只在子代理自身显示执行文本；完成结果沿用普通 Markdown 正文。 */
export function AgentEvent({ event, memory, expanded }: {
  /** 当前展现的工具、重试、移交或终态。 */ event: SubagentEvent;
  /** 当前详情的收展位置。 */ memory: DisclosureMemory;
  /** 是否已放大阅读。 */ expanded: boolean;
}) {
  if (event.kind === 'tool') {
    const name = event.toolName;
    const label = name && toolActions.get(name.toLowerCase());
    return <div className={SA_RECORD} data-subagent-event="tool">
      <Disclosure memory={memory} identity={`tool:${event.id}`} label={<>
        <Terminal size={15} aria-hidden="true" />
        <span className={SA_RECORD_TITLE} title={name}>{label || <>调用工具{name && <> <code>{name}</code></>}</>}</span>
        <time className={SA_TIME} dateTime={new Date(event.at).toISOString()}>{clock.format(event.at)}</time>
      </>}>
        {event.text && <MessageBody memory={memory} identity={event.id} text={event.text} scroll={!expanded} />}
      </Disclosure>
    </div>;
  }
  if (event.kind === 'finish' && event.status === 'done' && event.text) return <div className={SA_FINAL} data-subagent-result={event.id}>
    <MarkdownBody text={event.text} />
  </div>;
  return <div className={SA_EVENT_LINE} data-subagent-event={event.kind} data-event-status={event.status ?? event.kind}
    data-subagent-result={event.kind === 'finish' ? event.id : undefined}>
    {event.status === 'failed' ? <CircleAlert size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}
    <div><strong>{stageLabel(event)}</strong>{event.text && <MarkdownBody text={event.text} />}</div>
    <time className={SA_TIME}>{clock.format(event.at)}</time>
  </div>;
}

/** 主流和代理详情共享一份所答过的审批事实，不提供第二套授权控件。 */
export function AgentReceipt({ rows, origin, showOrigin = false }: {
  /** 桌面审批队列真实送达的回执。 */ rows: Answer[];
  /** 对应的实例身份。 */ origin: SubagentOrigin;
  /** 主流附上实例来源。 */ showOrigin?: boolean;
}) {
  const navigation = useSubagents();
  const key = agentKey(origin.turnId, origin.agentId);
  const agent = navigation?.view.agents.get(key);
  return <div className={SA_RECEIPT} data-subagent-receipt={origin.agentId}>
    {showOrigin && (agent ? <button type="button" className={SA_LINK} onClick={e => navigation?.open(key, e.currentTarget)}>
      <AgentAvatar avatar={agent.avatar} size={16} />{agent.name}
    </button> : <strong>{origin.name}</strong>)}
    {rows.map((row, index) => row.operation === undefined
      ? <p key={index}><strong>{row.title}</strong> · {row.text}</p>
      : <details key={index}><summary>{row.title} · {row.text}</summary><pre>{row.operation}</pre></details>)}
  </div>;
}
