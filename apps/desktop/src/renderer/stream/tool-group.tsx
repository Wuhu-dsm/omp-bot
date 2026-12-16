/** 活动标题、计时与工具列表各自更新，历史只保存手动开合。 */
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Tool, Turn } from '../model';
import { Tooltip } from '../components/ui';
import { toolInfo } from './tool-data';
import { activeTools, actionTitle, groupSummary, splitSummary } from './groups';
import { ToolRow } from './tool-row';

/** 仅本窗口使用。轮次对象在会话切换和虚拟行卸载后仍保留交互状态。 */
export interface TurnViewState {
  /** 已结束轮次的执行记录是否可见。 */ historyOpen: boolean;
  /** 由用户明确设置过的组开合状态。 */ groups: Map<string, boolean>;
  /** 上翻检查时保留组内阅读位置；贴底时不用记。 */ offsets: Map<string, number>;
  /** 仅记住当前思考段的手动选择，不保留文字。 */
  thought?: {
    /** 本段标识。 */ key: string;
    /** 是否展开。 */ open: boolean;
  };
  /** 显式修改的工具详情展开状态。 */ disclosures: Map<string, boolean>;
  /** 本窗口内曾经实时渲染，保留 Markdown 的增量节点结构。 */ live: boolean;
}

const Clock = memo(function Clock({ start, end }: {
  /** 整轮或当前思考的起点。 */ start: number;
  /** 思考段已收到末帧时停止计时。 */ end?: number;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end !== undefined) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  return <time>{Math.max(0, Math.floor(((end ?? now) - start) / 1000))} 秒</time>;
});

/** 纯装饰，不改变标题文本、读屏名称或计时节点。 */
const prismDots = <em className="omp-think-dots" aria-hidden="true"><i /><i /><i /></em>;

/** 只跟随本段的新增内容；上翻阅读或主动展开完整标题时不抢回底部。 */
function ThoughtContent({ id, text, heading, summary }: {
  /** 思考行的收展目标。 */ id: string;
  /** 服务商标记的公开摘要。 */ summary?: boolean;
  /** 收起时不挂载正文。 */ text?: string;
  /** 用户主动展开的摘要标题。 */ heading?: string;
}) {
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const expanded = Boolean(heading);
  // 首句没写完时标题也会逐帧增长，只有从收起变为展开才回到开头。
  useLayoutEffect(() => {
    if (!expanded) return;
    const area = content.current!;
    area.scrollTop = 0;
    following.current = area.scrollHeight <= area.clientHeight + 4;
  }, [expanded]);
  useLayoutEffect(() => {
    const area = content.current!;
    if (area.hidden) following.current = true;
    else if (following.current) area.scrollTop = area.scrollHeight;
  }, [text, heading]);

  return <div ref={content} id={id} className="stream-thought" hidden={!text && !heading}
    role="region" aria-label={summary ? '思考摘要' : '思考内容'} tabIndex={0} onScroll={event => {
      const area = event.currentTarget;
      following.current = area.scrollTop + area.clientHeight >= area.scrollHeight - 4;
    }}>
    {heading && <div>{heading}</div>}{text}
  </div>;
}

type Thought = Extract<Turn['progress'], { kind: 'thinking' }>;
function ThoughtRow({ thought, title, body, clipped, memory }: {
  /** 本次可见思考。 */ thought: Thought;
  /** 与活动组共用的标题。 */ title: string;
  /** 去除摘要标题后的内容。 */ body: string;
  /** 组头无法显示完整标题。 */ clipped: boolean;
  /** 只保留当前段是否打开，不保存文字。 */ memory: TurnViewState;
}) {
  const id = useId();
  const key = `${thought.id}:${thought.started}`;
  const [choice, setChoice] = useState(memory.thought?.key === key ? memory.thought.open : undefined);
  // 摘要标记可能在末帧才到达，不能覆盖用户已经做出的选择。
  const open = choice ?? Boolean(thought.summary && body);
  const active = thought.ended === undefined;
  return <div className={thought.summary ? 'mixed-thought mixed-summary' : 'mixed-thought'}>
    <button type="button" className={body ? 'stream-thinking stream-toggle' : 'stream-toggle'}
      data-active={body && active ? 'true' : undefined} title={title}
      aria-expanded={open} aria-controls={id} onClick={() => {
        memory.thought = { key, open: !open };
        setChoice(!open);
      }}>
      {body ? <><span>{title}</span>{active && prismDots}
        <Clock start={thought.started} end={thought.ended} /></> : open ? '收起标题' : '展开完整标题'}
      <ChevronRight size={14} />
    </button>
    <ThoughtContent id={id} summary={thought.summary} text={open ? body : undefined} heading={open && clipped ? title : undefined} />
  </div>;
}

interface Props {
  /** 当前会话。 */ chatId: string;
  /** 本组按开始顺序排列的调用。 */ tools: Tool[];
  /** 仅活动段接收整轮起点。 */ started?: number;
  /** 前段关闭后仍可能有工具正在执行。 */ live: boolean;
  /** 当前模型的暂态信息。 */ progress?: Turn['progress'];
  /** 等待用户决策优先于模型进展。 */ pending?: boolean;
  /** 同名目标在本轮内的最短区分名。 */ names: Map<string, string>;
  /** 属于本窗口当前轮次的视图记忆。 */ memory: TurnViewState;
}

function preparing(name?: string) {
  if (name === 'generate_image') return '正在准备生成图片';
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'bash') {
    return `正在准备调用 ${name[0].toUpperCase()}${name.slice(1)}`;
  }
  return '正在准备工具调用';
}

/** 只有实际工具才产生可回看的组；空列表仅用于实时等待或思考。 */
export function ToolGroup({ chatId, tools, started, live, pending, progress, names, memory }: Props) {
  const id = tools[0]?.id;
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const [choice, setChoice] = useState(() => memory.groups.get(id));
  const [clipped, setClipped] = useState(false);
  const active = started !== undefined;
  const loading = active && !pending;
  const single = !active && tools.length === 1;
  const { latest, recent } = activeTools(tools);
  const { text, failures } = groupSummary(tools, live);
  const open = choice ?? (single || failures > 0);
  const rows = open ? tools : active ? recent : tools.filter(t => live && t.status === 'running');
  const thought = !pending && progress?.kind === 'thinking' ? progress : undefined;
  const thoughtKey = thought && `${thought.id}:${thought.started}`;
  const summary = thought && splitSummary(thought.text, !!thought.summary);
  const title = !active ? text : pending ? '等待你的答复' : thought ? summary?.heading || '思考中'
    : latest ? actionTitle(latest, names.get(latest.id)) : progress?.kind === 'tool' ? preparing(progress.name) : '等待回复';
  const hint = !id && !thought && !pending ? progress?.kind === 'tool' ? ' stream-preparing' : ' stream-waiting' : '';
  const following = useRef(!memory.offsets.has(id));
  const revealed = useRef(memory.offsets.has(id));
  const wasOpen = useRef(false);
  const path = active && latest && !thought && !pending && names.has(latest.id) ? toolInfo(latest).path : '';

  // 只移动组内滚动条；阅读旧输出和手动开合详情时保留用户位置。
  useLayoutEffect(() => {
    const area = list.current;
    if (!area || single || !open) {
      wasOpen.current = false;
      return;
    }
    const restore = !wasOpen.current && memory.offsets.get(id);
    wasOpen.current = true;
    if (typeof restore === 'number') area.scrollTop = restore;
    else if (failures && !revealed.current && choice === undefined) {
      const row = area.querySelector<HTMLElement>('[data-state=error]');
      if (row) {
        // 窗口足够高才保留上一项，避免挤掉失败行或从展开的详情中间起滚。
        const previous = row.previousElementSibling;
        const first = previous && previous.clientHeight + row.clientHeight <= area.clientHeight ? previous : row;
        area.scrollTop += first.getBoundingClientRect().top - area.getBoundingClientRect().top;
        revealed.current = true;
        following.current = false;
      }
    } else if (active && following.current) area.scrollTop = area.scrollHeight;
  }, [active, choice, failures, id, memory, open, single, tools.length]);

  useLayoutEffect(() => {
    const span = label.current;
    if (!summary?.heading || !span) return;
    const measure = () => setClipped(span.scrollWidth > span.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(span);
    return () => observer.disconnect();
  }, [summary?.heading]);

  const heading = <>{active && prismDots}<span ref={label}>{title}</span>{failures > 0 && <strong>{failures} 次失败</strong>}
    {active && <Clock start={started} />}</>;
  return <div className={id ? 'mixed-group' : 'mixed-prompt'} data-group={id}>
    {id ? <Tooltip text={path || title}>
      <button type="button" className="mixed-title stream-toggle" data-active={loading ? 'true' : undefined}
        aria-controls={listId} aria-expanded={open} onClick={() => {
          memory.groups.set(id, !open);
          setChoice(!open);
        }}>{heading}<ChevronRight size={15} /></button>
      </Tooltip>
      : <div className={'mixed-title' + hint} data-active={loading ? 'true' : undefined} role="status" title={title}>{heading}</div>}

    {id && <div ref={list} className={`mixed-list${open && !single ? ' is-full' : ''}`} id={listId}
      onScroll={event => {
        if (!open) return;
        const area = event.currentTarget;
        following.current = area.scrollTop + area.clientHeight >= area.scrollHeight - 4;
        if (following.current) memory.offsets.delete(id);
        else memory.offsets.set(id, area.scrollTop);
      }}>
      {rows.map(tool => <ToolRow key={tool.id} tool={tool} chatId={chatId} visible live={live}
        shortName={names.get(tool.id)} disclosures={memory.disclosures} />)}
    </div>}
    {thought && summary && (summary.body || (summary.heading && clipped)) &&
      <ThoughtRow key={thoughtKey} thought={thought} memory={memory} title={title} body={summary.body}
        clipped={!!summary.heading && clipped} />}
  </div>;
}
