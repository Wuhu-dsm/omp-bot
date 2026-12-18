import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, Pencil } from 'lucide-react';
import { CopyButton } from '../components/markdown/copy';
import { Tooltip } from '../components/ui';
import { isSendKey } from '../composer/send-key';
import { cn } from '../lib/cn';
import type { MessageEdit, PendingInput } from '../model';
import { positionedImageOffsets } from '../runtime/pending-inputs';
import { FixedImageTextarea, PositionedText } from './positioned-input';
import { useWorkbench } from '../store';
import {
  USER_BUBBLE,
  USER_EDIT_ACTIONS,
  USER_MESSAGE_ACTIONS,
  USER_MESSAGE_EDITOR,
  USER_MESSAGE_WRAP,
  USER_STEER_RECEIPT,
} from './stream.styles';
import { bindOutsideCollapse, hasSelectedText, measureBubbleOverflow } from './user-bubble-collapse';

interface Props {
  /** 所在轮次的本地标识。 */ turnId: string;
  /** 插话的原始块序号；轮首没有块序号。 */ blockIndex?: number;
  /** 父级代理发送的任务只复用气泡，不解释用户输入标记。 */ fromParent?: boolean;
  /** 已送达的原文；复制时不混入编辑稿。 */ text: string;
  /** 当前会话允许发起编辑且历史条目可以定位。 */ editable: boolean;
  /** 以实际消息的附件出现顺序绘制图片标记。 */ inputs?: readonly PendingInput[];
  /** 仅被选中的气泡持有编辑稿。 */ draft?: MessageEdit;
  /** 当前会话允许提交这份编辑稿。 */ ready: boolean;
  /** 改发正在等待写入回执，不允许取消或更改编辑稿。 */ submitting: boolean;
}

interface EditorProps {
  /** 当前编辑稿，独立于底部输入器。 */ draft: MessageEdit;
  /** 能否发送非空编辑稿。 */ ready: boolean;
  /** 正在等待改发回执。 */ submitting: boolean;
  /** 显式打开和提交失败时保留焦点所用的输入节点。 */ field: RefObject<HTMLTextAreaElement | null>;
  /** 编辑期间仍可复制已送达的原文。 */ copy: ReactNode;
  /** 退出编辑，保留旧消息。 */ cancel: () => void;
}

function MessageEditor({ draft, ready, submitting, field, copy, cancel }: EditorProps) {
  const sendKey = useWorkbench(s => s.prefs.sendKey);
  const composing = useRef(false);
  const allowed = ready && Boolean(draft.text.trim() || draft.imageOffsets?.length);
  function send() {
    if (!allowed || composing.current) return;
    // 等回执时按钮会禁用；失败保留编辑稿和输入焦点。
    field.current?.focus({ preventScroll: true });
    useWorkbench.getState().sendEdit();
  }

  return <form className={USER_MESSAGE_EDITOR} aria-busy={submitting || undefined}
    onSubmit={event => { event.preventDefault(); send(); }}
    onKeyDown={event => {
      if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node) ||
          composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat && !submitting) cancel();
      } else if (event.repeat && event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
      }
    }}>
    <FixedImageTextarea ref={field} rows={3} aria-label="编辑已发送的消息" value={draft.text} offsets={draft.imageOffsets} readOnly={submitting}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
      onText={(text, offsets) => useWorkbench.getState().changeEdit(text, offsets)} onKeyDown={event => {
        if (event.defaultPrevented || composing.current || !isSendKey(event, sendKey)) return;
        event.preventDefault();
        if (!event.repeat) send();
      }} />
    <div className={USER_EDIT_ACTIONS}>
      <div className="user-message-actions">{copy}</div>
      <button type="button" disabled={submitting} onClick={cancel}>取消</button>
      <button type="submit" disabled={!allowed} onClick={event => { if (event.detail > 1) event.preventDefault(); }}>发送</button>
    </div>
  </form>;
}

/** 轮首和已送达插话共用原文复制与原位编辑。 */
export function UserMessage({ turnId, blockIndex, fromParent, text, inputs, editable, draft, ready, submitting }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const collapsedHeight = useRef<number | null>(null);
  const requested = useRef(false);
  const returning = useRef(false);
  const editing = draft !== undefined;
  const imageOffsets = useMemo(() => positionedImageOffsets(inputs), [inputs]);
  const copyText = text.replace(/(?:\r?\n[ \t]*)+$/u, '');
  // 图片之前的空行属于图文排版，不能当作附件后的尾随空行裁掉。
  const lastImage = imageOffsets?.at(-1) ?? 0;
  const displayText = lastImage > copyText.length ? text.slice(0, lastImage) : copyText;
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    // 用户滚动或切换会话导致重挂载时不抢阅读焦点。
    if (editing && requested.current && field.current) {
      requested.current = false;
      const input = field.current;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollTop = input.scrollHeight;
      // 连同底部操作一起滚入视口，窄窗的停驻区不能挡住发送。
      root.current?.scrollIntoView({ block: 'nearest' });
    } else if (!editing && returning.current) {
      returning.current = false;
      const button = trigger.current ?? root.current?.querySelector<HTMLButtonElement>('[data-copy="user"]');
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    }
  }, [editing]);

  useLayoutEffect(() => {
    if (editing) {
      setExpanded(false);
      setOverflowing(false);
      collapsedHeight.current = null;
      return;
    }
    const el = bubble.current;
    if (!el) return;
    const sync = () => {
      const next = measureBubbleOverflow(el, expanded, collapsedHeight.current);
      collapsedHeight.current = next.collapsedHeight;
      setOverflowing(next.overflowing);
      if (!next.overflowing && expanded) setExpanded(false);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [displayText, imageOffsets, editing, expanded]);

  useEffect(() => {
    if (!expanded || editing || typeof document === 'undefined') return;
    return bindOutsideCollapse({
      doc: document,
      bubble: () => bubble.current,
      actions: () => actions.current,
      onCollapse: () => setExpanded(false),
    });
  }, [expanded, editing]);

  function cancel() {
    returning.current = true;
    useWorkbench.getState().cancelEdit();
  }

  const collapsed = overflowing && !expanded;
  const copy = <CopyButton label="复制消息" text={() => copyText} kind="user" />;
  return <div ref={root} className={USER_MESSAGE_WRAP} data-inserted={blockIndex !== undefined ? '' : undefined}
    data-editing={editing ? '' : undefined}>
    {editing ? <MessageEditor draft={draft} ready={ready} submitting={submitting} field={field} copy={copy} cancel={cancel} /> : <>
      {blockIndex !== undefined && <div className={USER_STEER_RECEIPT} role="status">
        <Check size={12} strokeWidth={2.25} aria-hidden="true" />插话已送达
      </div>}
      <div ref={bubble} className={cn(USER_BUBBLE, blockIndex !== undefined && 'stream-steer')}
        data-collapsed={collapsed ? 'true' : undefined}
        data-expanded={overflowing && expanded ? 'true' : undefined}
        aria-expanded={overflowing ? expanded : undefined}
        tabIndex={collapsed ? 0 : undefined}
        title={collapsed ? '点击展开完整消息' : undefined}
        onClick={collapsed ? () => { if (!hasSelectedText()) setExpanded(true); } : undefined}
        onKeyDown={collapsed ? event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setExpanded(true);
          }
        } : undefined}>{fromParent ? displayText : <PositionedText text={displayText} offsets={imageOffsets} />}</div>
      <div ref={actions} className={USER_MESSAGE_ACTIONS}>
        {copy}
        {editable && <Tooltip text="编辑消息">
          <button ref={trigger} type="button" aria-label="编辑消息" onClick={() => {
            requested.current = true;
            useWorkbench.getState().beginEdit(turnId, blockIndex);
          }}><Pencil size={15} aria-hidden="true" /></button>
        </Tooltip>}
      </div>
    </>}
  </div>;
}
