/** 本地待发消息的编辑和时机切换独立于聊天草稿。 */
import { ArrowDown, ArrowRight, Check, ChevronDown, FileText, Pencil, Trash2, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Chat, Pending } from '../model';
import { useWorkbench } from '../store';
import { MagicText, MagicTextarea } from '../magic/text';
import { IconButton } from './controls';
import { assetName } from '../runtime/input';

interface QueueDraft {
  /** 仅用户明确展开或收起时覆盖默认。 */ expanded?: boolean;
  /** 正在编辑的消息标识。 */ edit?: string;
  /** 暂存编辑正文，不覆盖聊天草稿。 */ text: string;
  /** 待发列表离开前的滚动位置。 */ scroll: number;
}
const views = new Map<string, QueueDraft>();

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
    const text = draft.text.trim();
    if (commit && !text && !item.files.length) return;
    refocus.current = index;
    if (commit) useWorkbench.getState().pending(item.id, { text });
    update({ ...draft, edit: undefined, text: '' });
  }

  return <section id="dockQueue" ref={root} aria-label="待发消息" hidden={count === 0}>
    {count > 0 && <>
      <div className="dk-summary">
        <button type="button" className="dk-toggle" data-queue="toggle" aria-expanded={expanded} aria-controls="dockItems"
          onClick={() => update({ ...draft, scroll: list.current?.scrollTop ?? draft.scroll, expanded: !expanded })}>
          <strong>待发消息</strong><span className="dk-badge">{count}</span><span className="dk-count">{paused ? '已暂停' : timing}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {paused && !blocked && <button type="button" className="dk-resume" data-queue="resume" disabled={Boolean(editing)} onClick={(event) => {
          if (event.detail < 2) useWorkbench.getState().resume();
        }}>继续发送</button>}
      </div>
      <div id="dockItems" ref={list} hidden={!expanded} className={expanded && draft.expanded ? 'dk-opening' : undefined}
        onScroll={(event) => {
          const view = views.get(id) ?? draft;
          view.scroll = event.currentTarget.scrollTop;
          views.set(id, view);
        }}>
        {expanded && queue.map((item, index) => {
          const editing = editingId === item.id;
          const files = item.files.map(assetName).join('、');
          const steerMode = item.mode === 'steer';
          return <div className="dk-row" key={item.id} data-index={index}>
            {mixed && <span className="dk-mode" data-mode={item.mode}>{steerMode ? '插话' : '排队'}</span>}
            {editing ? <MagicTextarea rows={1} ref={input} aria-label="编辑待发消息" value={draft.text} onChange={(event) =>
              update({ ...draft, text: event.currentTarget.value })} onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey)) return;
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) apply(item, index, event.key === 'Enter');
            }} /> : <span className="dk-preview" title={item.text}><MagicText text={item.text} /></span>}
            {files && <span className="dk-files" title={files}><FileText size={14} aria-hidden="true" /><span>{files}</span></span>}
            {editing ? <>
              <IconButton label="取消编辑" icon={X} data-queue="discard" onClick={() => apply(item, index, false)} />
              <IconButton label="保存修改" icon={Check} data-queue="save" disabled={!draft.text.trim() && !files}
                onClick={() => apply(item, index, true)} />
            </> : <>
              <IconButton label={steerMode ? '改为排队' : '改为插话'} icon={steerMode ? ArrowDown : ArrowRight} data-queue="mode"
                onClick={() => useWorkbench.getState().pending(item.id, { mode: steerMode ? 'followUp' : 'steer' })} />
              <IconButton label="编辑待发消息" icon={Pencil} size={15} data-queue="edit" onClick={() => {
                update({ ...draft, edit: item.id, text: item.text });
                requestAnimationFrame(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); });
              }} />
              <IconButton label="撤回待发消息" icon={Trash2} data-queue="withdraw" data-cancel-queue={item.id} onClick={(event) => {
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
