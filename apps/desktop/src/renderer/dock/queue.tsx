/** 本地待发消息的编辑和时机切换独立于聊天草稿。 */
import { ArrowDown, ArrowRight, Check, ChevronDown, FileText, Image, Pencil, Trash2, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { Chat, Pending } from '../model';
import { useWorkbench } from '../store';
import { FixedImageTextarea, PositionedText } from '../stream/positioned-input';
import { IconButton } from './controls';
import { assetName, cropImageAnchors } from '../runtime/input';
import { pendingInputsFromDraft, positionedImageOffsets } from '../runtime/pending-inputs';
import {
  DK_BADGE, DK_COUNT, DK_FILES, DK_ITEMS_BASE, DK_ITEMS_SINGLE_INLINE,
  DK_MODE_FOLLOWUP, DK_MODE_STEER, DK_OPENING, DK_PREVIEW, DK_QUEUE_BASE,
  DK_QUEUE_COLLAPSED, DK_QUEUE_EXPANDED, DK_QUEUE_SINGLE_INLINE, DK_RESUME,
  DK_ROW, DK_ROW_TEXTAREA, DK_SUMMARY, DK_TOGGLE,
} from './styles';

interface QueueDraft {
  /** 仅用户明确展开或收起时覆盖默认。 */ expanded?: boolean;
  /** 正在编辑的消息标识。 */ edit?: string;
  /** 暂存编辑正文，不覆盖聊天草稿。 */ text: string;
  /** 原有附件在暂存正文中的位置；按待发项持有，不与别项共用。 */ imageOffsets?: number[];
  /** 待发列表离开前的滚动位置。 */ scroll: number;
}
const views = new Map<string, QueueDraft>();

/** 修剪待发正文时同步裁剪位置，不重新绑定任何图片。 */
export function queueTextPatch(item: Pending, text: string, offsets?: readonly number[]): Partial<Pending> {
  const left = text.trimStart();
  const trimmed = left.trimEnd();
  const anchors = offsets ? item.imageAnchors?.map((anchor, index) => ({ ...anchor, offset: offsets[index] })) : item.imageAnchors;
  return { text: trimmed, imageAnchors: cropImageAnchors(anchors, text.length - left.length, trimmed.length), selection: undefined };
}

/** 展示并操作尚未投递的消息；已暂停项需明确点击继续。 */
export function Queue({ chat }: { /** 当前会话的队列状态。 */ chat: Chat }) {
  const { id, queue, paused, blocked, editing } = chat;
  const [draft, setDraft] = useState<QueueDraft>(() => views.get(id) ?? { text: '', scroll: 0 });
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const refocus = useRef<number>(undefined);
  const editingId = queue.some((item) => item.id === draft.edit) ? draft.edit : undefined;
  const count = queue.length;
  const steer = queue.reduce((total, item) => total + Number(item.mode === 'steer'), 0);
  const mixed = steer > 0 && steer < count;
  const timing = mixed ? `插话 ${steer} 条 · 排队 ${count - steer} 条` : steer ? '在本轮插话' : '本轮结束后发送';
  const expanded = draft.expanded ?? count === 1;
  const update = (next: QueueDraft) => {
    views.set(id, next);
    setDraft(next);
  };
  useLayoutEffect(() => {
    if (expanded && list.current) list.current.scrollTop = views.get(id)?.scroll ?? 0;
  }, [id, expanded]);
  useLayoutEffect(() => {
    if (refocus.current === undefined) return;
    const index = refocus.current;
    refocus.current = undefined;
    const next = root.current?.querySelector<HTMLElement>(`[data-index="${Math.min(index, queue.length - 1)}"] [data-queue="edit"]`);
    (next ?? (count ? root.current?.querySelector<HTMLElement>('.dk-toggle') : document.querySelector<HTMLElement>('#chatInput')))
      ?.focus({ preventScroll: true });
  }, [editingId, count]);

  function apply(item: Pending, index: number, commit: boolean) {
    if (commit && !draft.text.trim() && !item.files.length) return;
    refocus.current = index;
    if (commit) useWorkbench.getState().pending(item.id, queueTextPatch(item, draft.text, draft.imageOffsets));
    update({ ...draft, edit: undefined, text: '', imageOffsets: undefined });
  }

  const singleInline = expanded && count === 1 && !(paused && !blocked);

  return <section id="dockQueue" ref={root} aria-label="待发消息" hidden={count === 0}
    className={cn(DK_QUEUE_BASE, !expanded ? DK_QUEUE_COLLAPSED : singleInline ? DK_QUEUE_SINGLE_INLINE : DK_QUEUE_EXPANDED)}>
    {count > 0 && <>
      <div className={DK_SUMMARY}>
        <button type="button" className={DK_TOGGLE} data-queue="toggle" aria-expanded={expanded} aria-controls="dockItems"
          onClick={() => update({ ...draft, scroll: list.current?.scrollTop ?? draft.scroll, expanded: !expanded })}>
          <strong>待发消息</strong><span className={DK_BADGE}>{count}</span><span className={DK_COUNT}>{paused ? '已暂停' : timing}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {paused && !blocked && <button type="button" className={DK_RESUME} data-queue="resume" disabled={Boolean(editing)} onClick={(event) => {
          if (event.detail < 2) useWorkbench.getState().resume();
        }}>继续发送</button>}
      </div>
      <div id="dockItems" ref={list} hidden={!expanded}
        className={cn(DK_ITEMS_BASE, expanded && count === 1 && DK_ITEMS_SINGLE_INLINE, expanded && draft.expanded && DK_OPENING)}
        onScroll={(event) => {
          const view = views.get(id) ?? draft;
          view.scroll = event.currentTarget.scrollTop;
          views.set(id, view);
        }}>
        {expanded && queue.map((item, index) => {
          const editing = editingId === item.id;
          const assets = item.imageAnchors?.length ? pendingInputsFromDraft(item.files, item.imageAnchors) : undefined;
          const imageOffsets = positionedImageOffsets(assets);
          const files = (assets ? assets.map(asset => asset.name) : item.files.map(assetName)).join('、');
          let imageNumber = 0;
          const steerMode = item.mode === 'steer';
          return <div className={DK_ROW} key={item.id} data-index={index}>
            {mixed && <span className={steerMode ? DK_MODE_STEER : DK_MODE_FOLLOWUP} data-mode={item.mode}>{steerMode ? '插话' : '排队'}</span>}
            {editing ? <FixedImageTextarea rows={1} ref={input} className={DK_ROW_TEXTAREA} aria-label="编辑待发消息" value={draft.text}
              offsets={draft.imageOffsets} onText={(text, imageOffsets) => update({ ...draft, text, imageOffsets })} onKeyDown={event => {
              if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey)) return;
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) apply(item, index, event.key === 'Enter');
            }} /> : <span className={DK_PREVIEW} title={item.text}><PositionedText text={item.text} offsets={imageOffsets} queue /></span>}
            {files && <span className={DK_FILES} title={files}>{assets?.length ? assets.map((asset, i) => {
              if (asset.offset === undefined) return <span key={i}>{asset.name}</span>;
              const number = ++imageNumber;
              return <span key={i} className="inline-flex shrink-0 items-center gap-0.5" aria-label={`图片 #${number} ${asset.name}`}>
                {asset.thumbnail ? <img src={asset.thumbnail} alt="" className="size-4 rounded-[4px] object-cover" /> : <Image size={14} aria-hidden="true" />}
                #{number}
              </span>;
            }) : <><FileText size={14} aria-hidden="true" /><span>{files}</span></>}</span>}
            {editing ? <>
              <IconButton label="取消编辑" icon={X} variant="queueRow" className="ml-auto" data-queue="discard" onClick={() => apply(item, index, false)} />
              <IconButton label="保存修改" icon={Check} variant="queueRow" data-queue="save" disabled={!draft.text.trim() && !files}
                onClick={() => apply(item, index, true)} />
            </> : <>
              <IconButton label={steerMode ? '改为排队' : '改为插话'} icon={steerMode ? ArrowDown : ArrowRight} variant="queueRow" className="ml-auto" data-queue="mode"
                onClick={() => useWorkbench.getState().pending(item.id, { mode: steerMode ? 'followUp' : 'steer' })} />
              <IconButton label="编辑待发消息" icon={Pencil} size={15} variant="queueRow" data-queue="edit" onClick={() => {
                update({ ...draft, edit: item.id, text: item.text, imageOffsets });
                requestAnimationFrame(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); });
              }} />
              <IconButton label="撤回待发消息" icon={Trash2} variant="queueRowDanger" data-queue="withdraw" data-cancel-queue={item.id} onClick={(event) => {
                if (event.detail > 1) return;
                refocus.current = index;
                useWorkbench.getState().pending(item.id);
              }} />
            </>}
          </div>;
        })}
      </div>
    </>}
  </section>;
}
