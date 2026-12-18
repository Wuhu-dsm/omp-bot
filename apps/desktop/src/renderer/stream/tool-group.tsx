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
import { useDemandScrollbar } from './scrollbar';
import { ToolRow } from './tool-row';
import { WriteCounter } from './write-counter';
import { cn } from '../lib/cn';
import {
  MIXED_GROUP_CLASS,
  MIXED_LIST_CLASS,
  MIXED_LIST_FULL_CLASS,
  MIXED_THOUGHT_CLASS,
  MIXED_TITLE_BTN_CLASS,
  MIXED_TITLE_CLASS,
  OMP_THINK_DOTS_CLASS,
  STREAM_THINKING_TOGGLE_CLASS,
  STREAM_THOUGHT_CLASS,
  STREAM_TITLE_TOGGLE_CLASS,
  STREAM_WARMING_NOTE_CLASS,
} from './tool-group.styles';

/** 仅本窗口使用。轮次对象在会话切换和虚拟行卸载后仍保留交互状态。 */
export interface TurnViewState {
  /** 用户是否手动打开或关闭已结束轮次的执行记录。 */ historyOpen?: boolean;
  /** 由用户明确设置过的组开合状态。 */ groups: Map<string, boolean>;
  /** 历史遗留读取段状态槽位，仅保留兼容清空。 */ readBundles?: Map<string, boolean>;
  /** 上翻检查时保留组内阅读位置；贴底时不用记。 */ offsets: Map<string, number>;
  /** 仅记住手动展开的思考段标识，不保留文字。 */ openThoughtKey?: string;
  /** 显式修改的工具详情展开状态。 */ disclosures: Map<string, boolean>;
  /** 本轮底部改动卡手动设置的展开状态，跨虚拟行卸载和会话切换保留。 */ diffOpen?: boolean;
  /** 本窗口内曾经实时渲染，保留 Markdown 的增量节点结构。 */ live: boolean;
}

/** 组内可滚动容器同步所需的最小滚动几何接口。 */
export interface GroupScrollTarget {
  /** 当前顶部滚动偏移。 */ scrollTop: number;
  /** 内容总高度。 */ readonly scrollHeight: number;
  /** 可视区域高度。 */ readonly clientHeight: number;
  /** 查找首个失败工具行。 */ querySelector?: (selector: string) => HTMLElement | null;
  /** 获取容器相对视口的边界框。 */ getBoundingClientRect?: () => { /** 顶部像素坐标。 */ top: number };
}

/** 同步工具组内部滚动位置：恢复用户上翻位置、定位首次失败行，或在展开/活跃且未上翻时滚到底部。 */
export function syncGroupScroll(params: {
  /** 组内列表滚动容器。 */ area: GroupScrollTarget;
  /** 工具组标识。 */ id: string;
  /** 当前是否处于实时活动组。 */ active: boolean;
  /** 本次布局是否刚从收起切换为展开。 */ opening: boolean;
  /** 本组包含的失败调用数。 */ failures: number;
  /** 用户对本组的显式开合选择。 */ choice?: boolean;
  /** 本轮视图记忆。 */ memory: TurnViewState;
  /** 当前是否处于贴底跟随态。 */ following: boolean;
  /** 是否已自动定位过首次失败行。 */ revealed: boolean;
}): {
  /** 更新后的贴底跟随状态。 */ following: boolean;
  /** 更新后的失败定位状态。 */ revealed: boolean;
} {
  const restore = params.opening ? params.memory.offsets.get(params.id) : undefined;
  if (typeof restore === 'number') {
    params.area.scrollTop = restore;
    return { following: false, revealed: params.revealed };
  }
  if (params.failures > 0 && !params.revealed && params.choice === undefined) {
    const row = params.area.querySelector?.('[data-state=error]');
    if (row && params.area.getBoundingClientRect) {
      // 窗口足够高才保留上一项，避免挤掉失败行或从展开的详情中间起滚。
      const previous = row.previousElementSibling;
      const first = previous && previous.clientHeight + row.clientHeight <= params.area.clientHeight ? previous : row;
      params.area.scrollTop += first.getBoundingClientRect().top - params.area.getBoundingClientRect().top;
      return { following: false, revealed: true };
    }
  }
  if (params.following && (params.active || params.opening)) {
    params.area.scrollTop = params.area.scrollHeight;
    return { following: true, revealed: params.revealed };
  }
  return { following: params.following, revealed: params.revealed };
}

/** 收起工具组时清空该组下属工具详情、电脑操作明细、滚动记忆与思考展开状态。 */
export function resetGroupExpansions(memory: TurnViewState, tools: Tool[], thoughtKey?: string, groupId?: string) {
  for (const tool of tools) {
    memory.disclosures.delete(tool.id);
    memory.disclosures.delete(`${tool.id}:computer`);
    memory.readBundles?.delete(tool.id);
  }
  const targetId = groupId ?? tools[0]?.id;
  if (targetId) memory.offsets.delete(targetId);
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
const prismDots = <em className={OMP_THINK_DOTS_CLASS} aria-hidden="true"><i /><i /><i /></em>;

/** 只跟随本段的新增内容；上翻阅读或主动展开完整标题时不抢回底部。 */
function ThoughtContent({ id, text, heading, summary }: {
  /** 思考行的收展目标。 */ id: string;
  /** 服务商标记的公开摘要。 */ summary?: boolean;
  /** 收起时不挂载正文。 */ text?: string;
  /** 用户主动展开的摘要标题。 */ heading?: string;
}) {
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const scrollbar = useDemandScrollbar<HTMLDivElement>(14);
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

  return <div ref={content} id={id} className={cn(STREAM_THOUGHT_CLASS, !summary && 'text-[length:var(--text-sm)]')} hidden={!text && !heading}
    role="region" aria-label={summary ? '思考摘要' : '思考内容'} tabIndex={0}
    onWheel={scrollbar.onWheel} onTouchMove={scrollbar.onTouchMove} onKeyDown={scrollbar.onKeyDown}
    onPointerMove={scrollbar.onPointerMove} onPointerDown={scrollbar.onPointerDown} onPointerLeave={scrollbar.onPointerLeave}
    onScroll={event => {
      scrollbar.onScroll(event);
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
  return <div className={cn(MIXED_THOUGHT_CLASS, thought.summary && 'mixed-summary')}>
    <button type="button" className={body ? STREAM_THINKING_TOGGLE_CLASS : STREAM_TITLE_TOGGLE_CLASS}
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
  /** 展开分组时通知外层对话流在贴底态同步滚至底部。 */ onExpand?(): void;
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
export function ToolGroup({ chatId, tools, active, live, pending, warming, progress, names, memory, onExpand }: Props) {
  const id = tools[0]?.id;
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const listScrollbar = useDemandScrollbar<HTMLDivElement>(14);
  const [choiceState, setChoiceState] = useState<{ /** 关联的工具组标识。 */ id?: string; /** 显式开合状态。 */ value?: boolean }>(() => ({
    id,
    value: id ? memory.groups.get(id) : undefined,
  }));
  const choice = choiceState.id === id ? choiceState.value : (id ? memory.groups.get(id) : undefined);
  const [clipped, setClipped] = useState(false);
  const [viewRevision, bumpView] = useReducer((version: number) => version + 1, 0);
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
    setChoiceState({ id, value: true });
  }, [id, locatedSeq, memory]);
  const loading = active && !pending;
  const single = !active && tools.length === 1;
  const { latest, recent } = useMemo(() => activeTools(tools), [tools]);
  const { text, failures } = useMemo(() => groupSummary(tools, live), [tools, live]);
  const entries = useMemo(() => toolEntries(tools), [tools]);
  // 断组后单次成功操作也收起；结束后回看才默认展开单次操作。
  const open = choice ?? ((!live && single) || failures > 0);
  const pendingSet = useMemo(() => (pendingKey ? new Set(pendingKey.split('\0')) : undefined), [pendingKey]);
  const hasApproval = (tool: Tool) => Boolean(pendingSet && (pendingSet.has(tool.id) || tool.nested?.some(c => pendingSet.has(c.id))));
  // 仅未操作的组显示自动预览；手动收起优先于运行、失败、待审批和展开详情的保留规则。
  const selected = choice === undefined && !open ? new Set(active ? recent : tools.filter(t => (live && t.status === 'running') || hasApproval(t))) : undefined;
  const visibleEntries = choice === false ? [] : selected ? entries.filter(tool =>
    selected.has(tool) || hasApproval(tool) || (live && memory.disclosures.get(tool.id))) : entries;
  const scrollable = open && !single;
  const thought = !pending && progress?.kind === 'thinking' ? progress : undefined;
  const thoughtKey = thought && `${thought.id}:${thought.started}`;
  const summary = thought && splitSummary(thought.text, !!thought.summary);
  const draft = loading && progress?.kind === 'tool' && progress.writeLines ? progress : undefined;
  const title = !active ? text : pending ? '等待你的答复' : draft ? '正在生成写入内容' : thought ? summary?.heading || '思考中'
    : latest ? actionTitle(latest, names.get(latest.id)) : progress?.kind === 'tool' ? preparing(progress.name) : '工作中';
  const hint = !id && !thought && !pending ? progress?.kind === 'tool' ? 'stream-preparing' : 'stream-waiting' : undefined;
  const following = useRef(id ? !memory.offsets.has(id) : true);
  const revealed = useRef(id ? memory.offsets.has(id) : false);
  const prevId = useRef(id);
  const wasOpen = useRef(false);
  if (prevId.current !== id) {
    prevId.current = id;
    following.current = id ? !memory.offsets.has(id) : true;
    revealed.current = id ? memory.offsets.has(id) : false;
  }
  const path = loading && latest && !thought && !draft && names.has(latest.id) ? toolInfo(latest).path : '';

  // 只移动组内滚动条；阅读旧输出和手动上翻时保留用户位置，展开且未上翻时滚至底部。
  useLayoutEffect(() => {
    const area = list.current;
    if (!area || !scrollable || !id) {
      wasOpen.current = false;
      return;
    }
    const opening = !wasOpen.current;
    wasOpen.current = true;
    const next = syncGroupScroll({
      area, id, active, opening, failures, choice, memory,
      following: following.current, revealed: revealed.current,
    });
    following.current = next.following;
    revealed.current = next.revealed;
  }, [active, choice, failures, id, memory, scrollable, tools.length, viewRevision]);

  function renderRow(tool: Tool) {
    return <ToolRow key={tool.id} tool={tool} chatId={chatId} visible live={live}
      shortName={names.get(tool.id)} names={names} disclosures={memory.disclosures} onDisclosureChange={bumpView} />;
  }

  useLayoutEffect(() => {
    const span = label.current;
    if (!summary?.heading || !span) {
      setClipped(false);
      return;
    }
    const measure = () => setClipped(span.scrollWidth > span.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(span);
    return () => observer.disconnect();
  }, [summary?.heading]);

  // 只计标题对应的动作。生图进度已有独立计时，已完成的工具不再走表。
  const action = thought ?? (latest?.status === 'running' && latest.name !== 'generate_image' ? latest : undefined);
  const heading = <><span ref={label}>{title}</span>
    {draft?.writeLines ? <WriteCounter key={draft.id} lines={draft.writeLines} />
      : loading && action && <Clock key={action.started} start={action.started} end={action.ended} />}
    {active && !pending && warming && <span className={STREAM_WARMING_NOTE_CLASS} data-cache-warming="">保活上下文缓存</span>}
  </>;
  return <div className={MIXED_GROUP_CLASS} data-group={id}>
    {id ? <Tooltip text={path || title}>
      <button type="button" className={MIXED_TITLE_BTN_CLASS} data-active={loading ? 'true' : undefined}
        aria-controls={listId} aria-expanded={open} onClick={() => {
          const next = !open;
          memory.groups.set(id, next);
          if (!next) {
            resetGroupExpansions(memory, tools, thoughtKey, id);
            following.current = true;
          } else {
            following.current = !memory.offsets.has(id);
            onExpand?.();
          }
          setChoiceState({ id, value: next });
        }}>{heading}<ChevronRight size={15} /></button>
      </Tooltip>
      : <div className={cn(MIXED_TITLE_CLASS, hint)} data-active={loading ? 'true' : undefined} role="status" title={title}>{heading}</div>}

    <div ref={list} className={cn(MIXED_LIST_CLASS, open && !single && MIXED_LIST_FULL_CLASS)} id={listId}
      onWheel={listScrollbar.onWheel} onTouchMove={listScrollbar.onTouchMove} onKeyDown={listScrollbar.onKeyDown}
      onPointerMove={listScrollbar.onPointerMove} onPointerDown={listScrollbar.onPointerDown} onPointerLeave={listScrollbar.onPointerLeave}
      onScroll={event => {
        if (!scrollable || !id) return;
        listScrollbar.onScroll(event);
        const area = event.currentTarget;
        following.current = area.scrollTop + area.clientHeight >= area.scrollHeight - 4;
        if (following.current) memory.offsets.delete(id);
        else memory.offsets.set(id, area.scrollTop);
      }}>
      {visibleEntries.map(renderRow)}
    </div>
    {choice !== false && thought && summary && (summary.body || (summary.heading && clipped)) &&
      <ThoughtRow key={thoughtKey} thought={thought} memory={memory} title={title} body={summary.body}
        clipped={!!summary.heading && clipped} />}
  </div>;
}
