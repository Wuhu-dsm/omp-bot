import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { observeElementRect, useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { ArrowDown, ArrowLeft } from 'lucide-react';
import type { Chat, Turn } from '../model';
import { canEdit } from '../runtime/edit';
import { isMac } from '../shortcuts';
import { useWorkbench } from '../store';
import { useSubagents } from '../subagents/context';
import { FileLinkSession } from '../components/markdown/file-links';
import { LoadingState } from '../components/ui';
import { TurnView } from './turn';
import type { TurnViewState } from './tool-group';
import './stream.css';

export { FilePreview } from './file-preview';

interface ReadingState {
  /** 最后阅读的像素位置。 */ offset: number;
  /** 位于底部时重新进入会话继续跟随。 */ follow: boolean;
  /** 仅保留实测虚拟行的尺寸。 */ measurements: VirtualItem<string>[];
  /** 手动展开状态独立于虚拟行挂载。 */ turns: Map<string, TurnViewState>;
  /** 最后一次已显示的轮数。 */ count: number;
  /** 最后一次已显示的尾轮标识。 */ tail?: string;
  /** 上次实测时可能占用编辑框高度的轮次。 */ editor?: string;
}

const positions = new Map<string, ReadingState>();
const noTurns: Turn[] = [];
const endThreshold = 5;
const estimate = 320;
const scrollbarIdleMs = 900;
const scrollbarEdgePx = 18;

/** 删除或隐藏会话时回收对应阅读与展开位置缓存，防止长跑泄漏。 */
export function evictStreamPosition(id: string): void {
  positions.delete(id);
}

/** 外层对话流展开自动滚底所需的最小上下文。 */
export interface ExpandFollowContext {
  /** 读取当前是否仍处于贴底跟随态。 */ isFollowing(): boolean;
  /** 执行虚拟列表与滚动容器的滚到底部操作。 */ scrollToBottom(): void;
  /** 调度下一动画帧回调。 */ requestFrame(callback: () => void): number;
  /** 取消已调度的动画帧回调。 */ cancelFrame(frameId: number): void;
}

/** 当外层对话流处于贴底跟随态时，在展开后的连续动画帧同步滚至底部；用户已上翻时不抢滚动。 */
export function scheduleExpandFollow(context: ExpandFollowContext): () => void {
  if (!context.isFollowing()) return () => {};
  let cancelled = false;
  let frameId: number | undefined;
  context.scrollToBottom();
  frameId = context.requestFrame(() => {
    frameId = undefined;
    if (cancelled || !context.isFollowing()) return;
    context.scrollToBottom();
    frameId = context.requestFrame(() => {
      frameId = undefined;
      if (cancelled || !context.isFollowing()) return;
      context.scrollToBottom();
    });
  });
  return () => {
    cancelled = true;
    if (frameId !== undefined) {
      context.cancelFrame(frameId);
      frameId = undefined;
    }
  };
}

function Stream({ chat }: { /** 当前会话。 */ chat: Chat }) {
  const scroll = useRef<HTMLDivElement>(null);
  const turns = chat.turns ?? noTurns;
  const openChat = useWorkbench(s => s.open);
  const report = useWorkbench(s => s.reportReading);
  const visible = useWorkbench(s => s.foreground && !s.modal && !s.preview);
  const covered = useSubagents()?.covered;
  const unobstructed = visible && !covered;
  const jump = useWorkbench(s => s.jumpToLatest === chat.id);
  const [saved] = useState<ReadingState>(() => positions.get(chat.id) ?? { offset: 0, follow: true, measurements: [], turns: new Map(), count: 0 });
  const [pinned, setPinned] = useState(saved.follow);
  const needsInitialEnd = useRef(saved.follow);
  const scrollTimer = useRef<number | undefined>(undefined);
  const cancelExpand = useRef<(() => void) | undefined>(undefined);
  const draggingScrollbar = useRef(false);
  const releaseDrag = useRef<(() => void) | undefined>(undefined);
  const currentTurn = turns.at(-1);
  const editor = chat.editing?.turnId;
  const idle = canEdit(chat);
  // 状态更新只替换现有轮次对象；轮标识不变，也不必重算所有历史行。
  const currentTurns = useRef(turns);
  currentTurns.current = turns;
  const itemKey = useCallback((index: number) => currentTurns.current[index].id, []);
  const virtual = useVirtualizer<HTMLDivElement, HTMLDivElement, string>({
    count: turns.length,
    getScrollElement: () => scroll.current,
    // 审批卡会先挤小视口，再改变行高。按挤压前的跟随状态对齐，避免把布局变化当成手动上滚。
    observeElementRect: (list, update) => observeElementRect(list, rect => {
      const follow = saved.follow && list.scrollRect && list.scrollRect.height !== rect.height;
      update(rect);
      if (follow) list.scrollToEnd();
    }),
    getItemKey: itemKey,
    estimateSize: () => estimate,
    overscan: 3,
    gap: 54,
    paddingStart: 36,
    paddingEnd: 36,
    anchorTo: 'end',
    followOnAppend: true,
    scrollEndThreshold: endThreshold,
    initialOffset: saved.offset,
    initialMeasurementsCache: saved.measurements,
  });
  const items = virtual.getVirtualItems();
  const hasItems = items.length > 0;
  const latestMounted = items.at(-1)?.index === turns.length - 1;
  const totalSize = virtual.getTotalSize();
  const toBottom = useCallback(() => {
    saved.follow = true;
    virtual.scrollToEnd();
    setPinned(true);
  }, [saved, virtual]);

  useLayoutEffect(() => {
    if (turns === noTurns) return;
    const previousEditor = saved.editor;
    // 改发插话会保留旧轮的前半段；跟随新写入的尾轮而不是这一段。
    if (previousEditor && !editor && currentTurn && currentTurn.id !== saved.tail) needsInitialEnd.current = true;
    const rewritten = saved.tail !== undefined && turns[saved.count - 1]?.id !== saved.tail;
    saved.count = turns.length;
    saved.tail = currentTurn?.id;
    saved.editor = editor;
    if (rewritten) {
      const ids = new Set(turns.map(turn => turn.id));
      for (const id of saved.turns.keys()) if (!ids.has(id)) saved.turns.delete(id);
      for (const id of virtual.itemSizeCache.keys()) if (!ids.has(id)) virtual.itemSizeCache.delete(id);
      saved.measurements = saved.measurements.filter(({ key }) => ids.has(key));
    }
    if (previousEditor && previousEditor !== editor) {
      const index = turns.findIndex(turn => turn.id === previousEditor);
      if (index !== -1) {
        // 保留的半轮不沿用展开编辑框时的高度；离屏时回到估值，挂载后再实测。
        const item = virtual.elementsCache.get(previousEditor);
        virtual.resizeItem(index, item?.isConnected ? item.offsetHeight : estimate);
        if (!item?.isConnected) virtual.itemSizeCache.delete(previousEditor);
      }
    }
    if (!hasItems || !(needsInitialEnd.current || jump)) return;
    needsInitialEnd.current = false;
    toBottom();
    if (jump) useWorkbench.setState({ jumpToLatest: undefined });
  }, [turns, currentTurn?.id, editor, hasItems, saved, virtual, jump, toBottom]);

  // 跟随中的增高无需重复上报。前台或遮挡改变后，即使没有滚动事件也重新确认。
  const reported = useRef(false);
  useLayoutEffect(() => { reported.current = false; }, [unobstructed]);
  const confirmBottom = useCallback(() => {
    const area = scroll.current;
    if (covered || reported.current || !area || !saved.follow || !latestMounted) return;
    if (!area.clientHeight || area.scrollHeight - area.scrollTop - area.clientHeight > endThreshold) return;
    reported.current = true;
    report(chat.id, true);
  }, [chat.id, latestMounted, saved, report, covered]);
  useLayoutEffect(() => {
    if (covered) report(chat.id, false);
  }, [covered, chat.id, report]);

  // 仅在外层对话流处于贴底跟随态时，展开分组/轮次后将新露出的底部内容滚回视野；已上翻时绝不抢滚。
  const handleExpand = useCallback(() => {
    cancelExpand.current?.();
    cancelExpand.current = scheduleExpandFollow({
      isFollowing: () => saved.follow,
      scrollToBottom: () => {
        const area = scroll.current;
        if (!area) return;
        virtual.scrollToEnd();
        area.scrollTop = area.scrollHeight;
      },
      requestFrame: cb => requestAnimationFrame(cb),
      cancelFrame: frame => cancelAnimationFrame(frame),
    });
  }, [saved, virtual]);

  // 滚动意图不代表末行已经显示。虚拟行挂载和尺寸校正可能分两帧提交。
  useLayoutEffect(() => {
    if (!latestMounted || !saved.follow || reported.current) return;
    confirmBottom();
    if (reported.current) return;
    const frame = requestAnimationFrame(confirmBottom);
    return () => cancelAnimationFrame(frame);
  }, [confirmBottom, latestMounted, totalSize, pinned, unobstructed, saved]);
  useLayoutEffect(() => {
    const element = scroll.current;
    return () => {
      window.clearTimeout(scrollTimer.current);
      cancelExpand.current?.();
      cancelExpand.current = undefined;
      releaseDrag.current?.();
      if (!element) return;
      saved.offset = element.scrollTop;
      saved.follow = element.scrollHeight - element.scrollTop - element.clientHeight <= endThreshold;
      saved.measurements = virtual.takeSnapshot();
      positions.set(chat.id, saved);
    };
  }, [chat.id, virtual, saved]);

  const showScrolling = useCallback((area: HTMLDivElement) => {
    if (area.scrollHeight <= area.clientHeight) return;
    area.dataset.scrolling = 'true';
    window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = undefined;
      if (!draggingScrollbar.current) delete area.dataset.scrolling;
    }, scrollbarIdleMs);
  }, []);

  const nearScrollbar = (area: HTMLDivElement, clientX: number) =>
    area.scrollHeight > area.clientHeight && area.getBoundingClientRect().right - clientX <= scrollbarEdgePx;

  function remember(turn: Turn) {
    let view = saved.turns.get(turn.id);
    if (!view) {
      view = { groups: new Map(), offsets: new Map(), disclosures: new Map(), live: turn.ended === undefined };
      saved.turns.set(turn.id, view);
    }
    return view;
  }

  const bottomLabel = chat.unread ? '查看新消息' : '回到底部';
  // 请求停驻时保留轮次计时，但不播放动效。
  const playing = currentTurn && currentTurn.ended === undefined && !chat.blocked && !chat.paused && !chat.requests.length;
  return <div className={`stream-stage stream-reader desktop-stream${playing ? ' is-playing' : ''}`}>
    <div className="stream-scroll" ref={scroll} tabIndex={0} aria-label="对话记录"
      onPointerMove={event => {
        const area = event.currentTarget;
        if (nearScrollbar(area, event.clientX)) area.dataset.scrollbarHover = 'true';
        else if (!draggingScrollbar.current) delete area.dataset.scrollbarHover;
      }}
      onPointerDown={event => {
        const area = event.currentTarget;
        if (!nearScrollbar(area, event.clientX)) return;
        draggingScrollbar.current = true;
        area.dataset.scrollbarHover = 'true';
        releaseDrag.current?.();
        const endDrag = () => {
          draggingScrollbar.current = false;
          releaseDrag.current = undefined;
          delete area.dataset.scrollbarHover;
          showScrolling(area);
          window.removeEventListener('pointerup', endDrag);
          window.removeEventListener('pointercancel', endDrag);
        };
        releaseDrag.current = () => {
          draggingScrollbar.current = false;
          window.removeEventListener('pointerup', endDrag);
          window.removeEventListener('pointercancel', endDrag);
        };
        window.addEventListener('pointerup', endDrag, { once: true });
        window.addEventListener('pointercancel', endDrag, { once: true });
      }}
      onPointerLeave={event => {
        if (!draggingScrollbar.current) delete event.currentTarget.dataset.scrollbarHover;
      }}
      onKeyDown={event => {
        // 原生平滑翻页会被虚拟行重测打断。首尾跳转交给持有高度缓存的虚拟列表。
        if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing ||
          event.keyCode === 229 || event.shiftKey || event.altKey) return;
        const command = isMac && event.metaKey && !event.ctrlKey;
        if (!command && !(event.ctrlKey && !event.metaKey)) return;
        const first = event.key === 'Home' || (command && event.key === 'ArrowUp');
        const last = event.key === 'End' || (command && event.key === 'ArrowDown');
        if (!first && !last) return;
        event.preventDefault();
        if (first) virtual.scrollToOffset(0, { behavior: 'instant' });
        else toBottom();
      }}
      onScroll={event => {
        const area = event.currentTarget;
        showScrolling(area);
        // Chromium 可能先交付旧滚动的回执，再通知视口变高或变矮。此时不能用新高度取消跟随。
        if (saved.follow && virtual.scrollRect?.height !== area.offsetHeight) return;
        const follow = area.scrollHeight - area.scrollTop - area.clientHeight <= endThreshold;
        if (saved.follow !== follow) {
          saved.follow = follow;
          setPinned(follow);
          if (!follow) {
            cancelExpand.current?.();
            cancelExpand.current = undefined;
            reported.current = false;
            report(chat.id, false);
          }
        }
        if (follow) confirmBottom();
      }}>
      {turns.length ? <div className="stream-column desktop-stream-virtual" style={{ height: totalSize }}>
        {items.map(item => {
          const turn = turns[item.index];
          const editing = editor === turn.id ? chat.editing : undefined;
          return <div ref={virtual.measureElement} key={item.key} data-index={item.index} className="desktop-stream-item"
            style={{ top: item.start }}>
            <TurnView chatId={chat.id} cwd={chat.cwd} turn={turn} memory={remember(turn)} editable={idle && !editor} editing={editing}
              editReady={Boolean(editing) && idle} editSubmitting={Boolean(editing) && chat.running} onExpand={handleExpand}
              pending={item.index === turns.length - 1 && chat.requests.length > 0}
              warming={item.index === turns.length - 1 && Boolean(chat.warming)} latest={item.index === turns.length - 1} />
          </div>;
        })}
      </div> : chat.turns ? <p className="desktop-stream-empty">还没有消息</p>
        : <LoadingState variant="panel" label="正在读取对话…" className="desktop-stream-empty" />}
    </div>
    {chat.source && <button type="button" className="stream-parent" onClick={() => openChat(chat.source)}><ArrowLeft size={15} />返回来源</button>}
    {!pinned && !editor && <button type="button" className="stream-bottom" aria-label={bottomLabel} onClick={toBottom}><ArrowDown size={15} /><span>{bottomLabel}</span></button>}
  </div>;
}

/** 会话切换时保存独立阅读位置，主题和面板切换不重挂载。 */
export function ChatStream({ chat }: { /** 正在阅读的会话。 */ chat: Chat }) {
  return <FileLinkSession key={chat.id} chat={chat}><Stream chat={chat} /></FileLinkSession>;
}
