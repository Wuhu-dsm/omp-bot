/** 活动标题、计时与工具列表各自更新，历史只保存手动开合。 */
import { memo, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Tool, Turn } from '../model';
import { useWorkbench } from '../store';
import { isBlockingRequest } from '../runtime/attention';
import { Tooltip } from '../components/ui';
import { durationLabel, toolInfo } from './tool-data';
import { activeTools, actionTitle, groupSummary, splitSummary, toolEntries } from './groups';
import { ReadBundle } from './read-bundle';
import { ToolRow } from './tool-row';

/** 仅本窗口使用。轮次对象在会话切换和虚拟行卸载后仍保留交互状态。 */
export interface TurnViewState {
  /** 用户是否手动打开或关闭已结束轮次的执行记录。 */ historyOpen?: boolean;
  /** 由用户明确设置过的组开合状态。 */ groups: Map<string, boolean>;
  /** 连续读取段手动设置的开合，跨轮次虚拟卸载保留。 */ readBundles?: Map<string, boolean>;
  /** 上翻检查时保留组内阅读位置；贴底时不用记。 */ offsets: Map<string, number>;
  /** 仅记住手动展开的思考段标识，不保留文字。 */ openThoughtKey?: string;
  /** 显式修改的工具详情展开状态。 */ disclosures: Map<string, boolean>;
  /** 本轮底部改动卡手动设置的展开状态，跨虚拟行卸载和会话切换保留。 */ diffOpen?: boolean;
  /** 本窗口内曾经实时渲染，保留 Markdown 的增量节点结构。 */ live: boolean;
}

/** 收起工具组时清空该组下属工具详情、电脑操作明细、读取段与思考展开状态。 */
export function resetGroupExpansions(memory: TurnViewState, tools: Tool[], thoughtKey?: string) {
  for (const tool of tools) {
    memory.disclosures.delete(tool.id);
    memory.disclosures.delete(`${tool.id}:computer`);
    memory.readBundles?.delete(tool.id);
  }
  if (thoughtKey && memory.openThoughtKey === thoughtKey) memory.openThoughtKey = undefined;
}

const Clock = memo(function Clock({ start, end }: {
  /** 当前动作的事件起点。 */ start: number;
  /** 思考段已收到末帧时停止计时。 */ end?: number;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end !== undefined) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  const ms = (end ?? now) - start;
  return ms < 3000 ? null : <time>{durationLabel(ms)}</time>;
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
  const [open, setOpen] = useState(memory.openThoughtKey === key);
  const active = thought.ended === undefined;
  return <div className={thought.summary ? 'mixed-thought mixed-summary' : 'mixed-thought'}>
    <button type="button" className={body ? 'stream-thinking stream-toggle' : 'stream-toggle'}
      data-active={body && active ? 'true' : undefined} title={title}
      aria-expanded={open} aria-controls={id} onClick={() => {
        memory.openThoughtKey = open ? undefined : key;
        setOpen(!open);
      }}>
      {body ? <><span>{title}</span>{active && prismDots}</> : open ? '收起标题' : '展开完整标题'}
      <ChevronRight size={14} />
    </button>
    <ThoughtContent id={id} summary={thought.summary} text={open ? body : undefined} heading={open && clipped ? title : undefined} />
  </div>;
}

interface Props {
  /** 当前会话。 */ chatId: string;
  /** 本组按开始顺序排列的调用。 */ tools: Tool[];
  /** 仅当前活动段展示进度。 */ active: boolean;
  /** 前段关闭后仍可能有工具正在执行。 */ live: boolean;
  /** 当前模型的暂态信息。 */ progress?: Turn['progress'];
  /** 等待用户决策优先于模型进展。 */ pending?: boolean;
  /** 仅当前活动段展示缓存保活轻量提示，结束后自动消失。 */ warming?: boolean;
  /** 同名目标在本轮内的最短区分名。 */ names: Map<string, string>;
  /** 属于本窗口当前轮次的视图记忆。 */ memory: TurnViewState;
  /** 读取段展开后重测已挂载轮次，保持对话滚动位置。 */ preserveReadPosition?(group: HTMLDivElement): void;
}

interface ReadFocus {
  /** 正在操作的读取段。 */ run: string;
  /** 正在操作的原始调用。 */ call?: string;
}

function preparing(name?: string) {
  if (name === 'generate_image') return '正在准备生成图片';
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'bash') {
    return `正在准备调用 ${name[0].toUpperCase()}${name.slice(1)}`;
  }
  return '正在准备工具调用';
}

/** 检查工具或其任意嵌套子工具是否命中指定调用 ID。 */
function matchesCall(tool: Tool, callId?: string, parentId?: string): boolean {
  if (!callId) return false;
  if (tool.id === callId || (parentId && tool.id === parentId)) return true;
  return Boolean(tool.nested?.some(child => child.id === callId));
}

/** 只有实际工具才产生可回看的组；空列表仅用于实时等待或思考。 */
export function ToolGroup({ chatId, tools, active, live, pending, warming, progress, names, memory, preserveReadPosition }: Props) {
  const id = tools[0]?.id;
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const [choice, setChoice] = useState(() => memory.groups.get(id));
  const [clipped, setClipped] = useState(false);
  const [focus, setFocus] = useState<ReadFocus>();
  const [readRevision, bumpView] = useReducer((version: number) => version + 1, 0);
  const expandingRead = useRef(false);
  const { pendingKey, locatedSeq } = useWorkbench(useShallow(state => {
    const chat = state.chats.find(item => item.id === chatId);
    const pendingIds: string[] = [];
    if (chat?.requests.length && tools.length) {
      for (const req of chat.requests) {
        const callId = req.request.meta?.toolCallId;
        const parentId = req.request.meta?.parentToolCallId;
        if (callId && isBlockingRequest(req) && tools.some(tool => matchesCall(tool, callId, parentId))) {
          pendingIds.push(callId);
          if (parentId) pendingIds.push(parentId);
        }
      }
    }
    const located = chat?.locatedCall && tools.some(tool => matchesCall(tool, chat.locatedCall?.id, chat.locatedCall?.parentId))
      ? chat.locatedCall.seq : 0;
    return { pendingKey: pendingIds.join('\0'), locatedSeq: located };
  }));
  useEffect(() => {
    if (!locatedSeq || !id) return;
    memory.groups.set(id, true);
    setChoice(true);
  }, [id, locatedSeq, memory]);
  const loading = active && !pending;
  const single = !active && tools.length === 1;
  const { latest, recent } = useMemo(() => activeTools(tools), [tools]);
  const { text, failures } = useMemo(() => groupSummary(tools, live), [tools, live]);
  const entries = useMemo(() => toolEntries(tools), [tools]);
  // 断组后单次成功操作也收起；结束后回看才默认展开单次操作。
  const open = choice ?? ((!live && single) || failures > 0);
  const readBundles = memory.readBundles;
  const pendingSet = useMemo(() => (pendingKey ? new Set(pendingKey.split('\0')) : undefined), [pendingKey]);
  const hasApproval = (tool: Tool) => Boolean(pendingSet && (pendingSet.has(tool.id) || tool.nested?.some(c => pendingSet.has(c.id))));
  // 仅未操作的组显示自动预览；手动收起优先于运行、失败、待审批和读取段的保留规则。
  const selected = choice === undefined && !open ? new Set(active ? recent : tools.filter(t => (live && t.status === 'running') || hasApproval(t))) : undefined;
  const visibleEntries = choice === false ? [] : selected ? entries.filter(entry => Array.isArray(entry)
    ? readBundles?.get(entry[0].id) || focus?.run === entry[0].id ||
      entry.some(tool => selected.has(tool) || hasApproval(tool) || (failures > 0 && toolInfo(tool).state === 'error'))
    : selected.has(entry) || hasApproval(entry) || focus?.run === entry.id || (live && memory.disclosures.get(entry.id))) : entries;
  const hasBundles = visibleEntries.some(Array.isArray);
  const holdingRead = Boolean(focus?.run || (readBundles?.size && visibleEntries.some(entry =>
    Array.isArray(entry) && readBundles.get(entry[0].id))));
  const scrollable = hasBundles || (open && !single);
  const thought = !pending && progress?.kind === 'thinking' ? progress : undefined;
  const thoughtKey = thought && `${thought.id}:${thought.started}`;
  const summary = thought && splitSummary(thought.text, !!thought.summary);
  const title = !active ? text : pending ? '等待你的答复' : thought ? summary?.heading || '思考中'
    : latest ? actionTitle(latest, names.get(latest.id)) : progress?.kind === 'tool' ? preparing(progress.name) : '工作中';
  const hint = !id && !thought && !pending ? progress?.kind === 'tool' ? ' stream-preparing' : ' stream-waiting' : '';
  const following = useRef(!memory.offsets.has(id));
  const revealed = useRef(memory.offsets.has(id));
  const wasOpen = useRef(false);
  const path = active && latest && !thought && !pending && names.has(latest.id) ? toolInfo(latest).path : '';

  // 只移动组内滚动条；阅读旧输出和手动开合详情时保留用户位置。
  useLayoutEffect(() => {
    const area = list.current;
    if (!area || !scrollable) {
      wasOpen.current = false;
      return;
    }
    if (expandingRead.current) {
      expandingRead.current = false;
      preserveReadPosition?.(area);
    }
    const restore = !wasOpen.current && memory.offsets.get(id);
    wasOpen.current = true;
    if (typeof restore === 'number') area.scrollTop = restore;
    else if (!holdingRead && failures && !revealed.current && choice === undefined) {
      const row = area.querySelector<HTMLElement>('[data-state=error]');
      if (row) {
        // 窗口足够高才保留上一项，避免挤掉失败行或从展开的详情中间起滚。
        const previous = row.previousElementSibling;
        const first = previous && previous.clientHeight + row.clientHeight <= area.clientHeight ? previous : row;
        area.scrollTop += first.getBoundingClientRect().top - area.getBoundingClientRect().top;
        revealed.current = true;
        following.current = false;
      }
    } else if (!holdingRead && active && following.current) area.scrollTop = area.scrollHeight;
  }, [active, choice, failures, holdingRead, id, memory, preserveReadPosition, readRevision, scrollable, tools.length]);

  function renderRow(tool: Tool) {
    return <ToolRow key={tool.id} tool={tool} chatId={chatId} visible live={live}
      shortName={names.get(tool.id)} names={names} disclosures={memory.disclosures} onDisclosureChange={bumpView} />;
  }

  function toggleRead(bundleId: string, next: boolean) {
    (memory.readBundles ??= new Map()).set(bundleId, next);
    if (next && list.current) {
      expandingRead.current = true;
      // 在尺寸变更前记录浏览位置，后续工具或失败不能把手动展开的内容带离视口。
      following.current = false;
      memory.offsets.set(id, list.current.scrollTop);
    }
    bumpView();
  }

  useLayoutEffect(() => {
    const span = label.current;
    if (!summary?.heading || !span) return;
    const measure = () => setClipped(span.scrollWidth > span.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(span);
    return () => observer.disconnect();
  }, [summary?.heading]);

  // 只计标题对应的动作。生图进度已有独立计时，已完成的工具不再走表。
  const action = thought ?? (latest?.status === 'running' && latest.name !== 'generate_image' ? latest : undefined);
  const heading = <><span ref={label}>{title}</span>
    {active && !pending && action && <Clock key={action.started} start={action.started} end={action.ended} />}
    {active && !pending && warming && <span className="stream-warming-note" data-cache-warming="">保活上下文缓存</span>}
  </>;
  return <div className={id ? 'mixed-group' : 'mixed-prompt'} data-group={id}>
    {id ? <Tooltip text={path || title}>
      <button type="button" className="mixed-title stream-toggle" data-active={loading ? 'true' : undefined}
        aria-controls={listId} aria-expanded={open} onClick={() => {
          const next = !open;
          memory.groups.set(id, next);
          if (!next) {
            resetGroupExpansions(memory, tools, thoughtKey);
            setFocus(undefined);
          }
          setChoice(next);
        }}>{heading}<ChevronRight size={15} /></button>
      </Tooltip>
      : <div className={'mixed-title' + hint} data-active={loading ? 'true' : undefined} role="status" title={title}>{heading}</div>}

    {id && <div ref={list} className={`mixed-list${open && !single ? ' is-full' : ''}${hasBundles ? ' has-read-bundles' : ''}`}
      id={listId} role={hasBundles ? 'region' : undefined} aria-label={hasBundles ? '工具调用' : undefined}
      tabIndex={hasBundles ? 0 : undefined}
      onFocus={event => {
        const target = event.target as HTMLElement;
        const run = target.closest<HTMLElement>('[data-read-run]')?.dataset.readRun;
        setFocus(run ? { run, call: target.closest<HTMLElement>('[data-call]')?.dataset.call } : undefined);
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocus(undefined); }}
      onScroll={event => {
        if (!scrollable) return;
        const area = event.currentTarget;
        following.current = !holdingRead && area.scrollTop + area.clientHeight >= area.scrollHeight - 4;
        if (following.current) memory.offsets.delete(id);
        else memory.offsets.set(id, area.scrollTop);
      }}>
      {visibleEntries.map(entry => {
        const first = Array.isArray(entry) ? entry[0] : entry;
        if (!Array.isArray(entry) && first.name.toLowerCase() !== 'read') return renderRow(first);
        return <ReadBundle key={first.id} entry={entry} live={live} renderRow={renderRow}
          open={readBundles?.get(first.id) === true} focusedCall={focus?.run === first.id ? focus.call : undefined}
          toggle={next => toggleRead(first.id, next)} />;
      })}
    </div>}
    {choice !== false && thought && summary && (summary.body || (summary.heading && clipped)) &&
      <ThoughtRow key={thoughtKey} thought={thought} memory={memory} title={title} body={summary.body}
        clipped={!!summary.heading && clipped} />}
  </div>;
}
