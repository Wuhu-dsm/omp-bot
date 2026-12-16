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
  /** 展开中的公开思考块标识，不含正文。 */ thought?: string;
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

type Thought = Extract<Turn['progress'], { kind: 'thinking' }>;
function ThoughtRow({ thought, memory }: {
  /** 本次可见思考。 */ thought: Thought;
  /** 只保留当前段是否打开，不保存文字。 */ memory: TurnViewState;
}) {
  const id = useId();
  const key = `${thought.id}:${thought.started}`;
  const [open, setOpen] = useState(memory.thought === key);
  return <div className="mixed-thought">
    <button className="stream-thinking stream-toggle" aria-expanded={open} aria-controls={id} onClick={() => {
      memory.thought = open ? undefined : key;
      setOpen(!open);
    }}>思考中 <Clock start={thought.started} end={thought.ended} /><ChevronRight size={14} /></button>
    <div className="stream-thought" id={id} hidden={!open}>{open && thought.text}</div>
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
  const [showHeading, setShowHeading] = useState(false);
  const active = started !== undefined;
  const single = !active && tools.length === 1;
  const { latest, recent } = activeTools(tools);
  const { text, failures } = groupSummary(tools, live);
  const open = choice ?? failures > 0;
  const rows = single || open ? tools : active ? recent : tools.filter(t => live && t.status === 'running');
  const thought = !pending && progress?.kind === 'thinking' ? progress : undefined;
  const summary = thought?.summary && thought.text.trim() ? splitSummary(thought.text) : undefined;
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
        area.scrollTop += row.getBoundingClientRect().top - area.getBoundingClientRect().top - 34;
        revealed.current = true;
        following.current = false;
      }
    } else if (active && following.current) area.scrollTop = area.scrollHeight;
  }, [active, choice, failures, id, memory, open, single, tools.length]);

  useLayoutEffect(() => {
    const span = label.current;
    if (!summary || !span) return;
    const measure = () => setClipped(span.scrollWidth > span.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(span);
    return () => observer.disconnect();
  }, [summary?.heading]);
  useEffect(() => setShowHeading(false), [thought?.started, thought?.id]);

  const heading = <><span ref={label}>{title}</span>{failures > 0 && <strong>{failures} 次失败</strong>}
    {active && <Clock start={started} />}</>;
  return <div className={id ? 'mixed-group' : 'mixed-prompt'} data-group={id}>
    {!single && (id ? <Tooltip text={path || title}>
      <button type="button" className="mixed-title stream-toggle" aria-controls={listId}
        aria-expanded={open} onClick={() => {
          memory.groups.set(id, !open);
          setChoice(!open);
        }}>{heading}<ChevronRight size={15} /></button>
      </Tooltip>
      : <div className={'mixed-title' + hint} role="status" title={title}>{heading}</div>)}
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
    {summary ? (summary.body || clipped) && <div className="mixed-thought mixed-summary">
      {clipped && <button className="stream-toggle" aria-expanded={showHeading} onClick={() => setShowHeading(!showHeading)}>
        {showHeading ? '收起标题' : '展开完整标题'}<ChevronRight size={14} /></button>}
      {clipped && showHeading && <div>{summary.heading}</div>}
      {summary.body && <div>{summary.body}</div>}
    </div> : thought?.text.trim() && <ThoughtRow key={`${thought.id}:${thought.started}`} thought={thought} memory={memory} />}
  </div>;
}
