/** 会话行、悬停详情及原地编辑只展示工作台的真实会话。 */
import { memo, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { writeClipboardText } from '../components/markdown/copy';
import { DropdownMenu, HoverCard, message } from '../components/ui';
import { cn } from '../lib/cn';
import type { Chat } from '../model';
import { isMac } from '../shortcuts';
import { useWorkbench } from '../store';
import { DeleteSessionDialog } from './delete-session-dialog';
import {
  ACTION_MENU_CLASS,
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MENU_KBD_CLASS,
  MENU_SEP_CLASS,
  STATUS_LAMP_BASE_CLASS,
  STATUS_LAMP_KIND_CLASS,
} from './shell.styles';
import {
  HOVER_BUBBLE_CLASS,
  HOVER_META_CLASS,
  HOVER_TITLE_CLASS,
  SESSION_EDIT_INPUT_CLASS,
  SESSION_LAMP_RUNNING_CLASS,
  SESSION_MORE_BTN_CLASS,
  SESSION_ROW_ACTIVE_CLASS,
  SESSION_ROW_BASE_CLASS,
  SESSION_TIME_CLASS,
  SESSION_TITLE_BASE_CLASS,
  SESSION_TITLE_RUNNING_CLASS,
  SESSION_UNREAD_DOT_CLASS,
} from './sidebar.styles';

const date = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const dateTime = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 操作会移动或移除行，按标识恢复焦点而不是引用旧节点。 */
export function restoreRowFocus(id?: string) {
  requestAnimationFrame(() => {
    const row = id && document.querySelector<HTMLElement>(`[data-session-row="${CSS.escape(id)}"]`);
    (row || document.getElementById('sidebarToggleBtn'))?.focus({ preventScroll: true });
  });
}

/** 等待确认优先于内核运行灯。 */
export function awaiting(chat: Pick<Chat, 'requests' | 'blocked'>) {
  return chat.requests.length > 0 || chat.blocked === 'unknown';
}

function recent(updated: number, now: number) {
  const minutes = Math.floor((now - updated) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  return date.format(updated);
}

function SessionIcon({ children, size = 14 }: {
  /** 原型的矢量路径。 */ children: ReactNode;
  /** 图标在行内占用的像素。 */ size?: number;
}) {
  return <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

function lamp(hasRequests: boolean, blocked: Chat['blocked'], tabStatus?: string, running?: boolean, tabStreaming?: boolean) {
  if (hasRequests || blocked === 'unknown') return ['attention', '等待处理'] as const;
  if (tabStatus === 'ready' || tabStreaming) return ['active', '运行中（独立进程）'] as const;
  if (tabStatus === 'starting' || running) return ['active', '正在启动'] as const;
  if (blocked || tabStatus === 'crashed') return ['idle', '内核已断连'] as const;
  return ['idle', '冷态休眠（0 进程）'] as const;
}

interface SessionRowProps {
  /** 所代表的会话标识。 */
  id: string;
  /** 当前显示时间的基准。 */
  now: number;
  /** 侧栏和舞台当前允许展示浮层。 */
  interactive: boolean;
  /** 当前行操作菜单是否打开。 */
  menuOpen: boolean;
  /** 侧栏当前是否有任意操作菜单打开。 */
  hasMenu: boolean;
  /** 切换指定会话菜单。 */
  menuChange(id: string, open: boolean): void;
  /** 跳往会话，键盘激活时转移焦点。 */
  go(id: string, keyboard: boolean): void;
  /** 悬浮卡容器。 */
  hoverLayer: HTMLDivElement | null;
  /** 菜单容器。 */
  menuLayer: HTMLDivElement | null;
}

/** 将全局宿主状态投影为单行，按最小元数据订阅，流式输出期间不触发无关重渲染。 */
export const SessionRow = memo(function SessionRow({ id, now, interactive, menuOpen, hasMenu, menuChange, go, hoverLayer, menuLayer }: SessionRowProps) {
  const rowData = useWorkbench(useShallow(s => {
    const chat = s.chats.find(item => item.id === id);
    if (!chat) return null;
    return {
      title: chat.title,
      name: chat.name,
      pinned: chat.pinned,
      unread: Boolean(chat.unread),
      updated: chat.updated,
      path: chat.path ?? chat.tab?.sessionPath,
      tabStatus: chat.tab?.status,
      tabStreaming: Boolean(chat.tab?.isStreaming),
      running: chat.running,
      hasRequests: chat.requests.length > 0,
      blocked: chat.blocked,
      active: s.active === id,
    };
  }));
  const manage = useWorkbench(s => s.manage);
  const forkSession = useWorkbench(s => s.forkSession);
  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selected = useRef<'rename' | 'pin' | 'fork' | 'hide' | 'delete'>(undefined);
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hovered && (!interactive || hasMenu)) setHovered(false);
  }, [hovered, interactive, hasMenu]);

  if (!rowData) return null;
  const { title, name, pinned, unread, updated, path, tabStatus, tabStreaming, running, hasRequests, blocked, active } = rowData;
  const awaitingConfirmation = hasRequests || blocked === 'unknown';
  const sessionRunning = (running || tabStreaming) && !awaitingConfirmation;
  const [kind, status] = lamp(hasRequests, blocked, tabStatus, running, tabStreaming);
  const hoverOpen = interactive && hovered && !hasMenu && !editing;
  const canSleep = tabStatus === 'ready' && !tabStreaming && !running && !hasRequests && !blocked;

  const rowClass = cn(
    SESSION_ROW_BASE_CLASS,
    pinned && 'is-pinned pl-[10px]',
    hoverOpen && 'is-hovered bg-hover text-ink',
    active && SESSION_ROW_ACTIVE_CLASS,
    menuOpen && 'menu-open',
  );
  const lampClass = cn(
    'status-lamp',
    kind,
    STATUS_LAMP_BASE_CLASS,
    STATUS_LAMP_KIND_CLASS[kind],
    sessionRunning && kind === 'active' && SESSION_LAMP_RUNNING_CLASS,
  );
  const titleClass = cn(
    SESSION_TITLE_BASE_CLASS,
    unread && 'text-ink font-semibold',
    sessionRunning && SESSION_TITLE_RUNNING_CLASS,
  );
  const moreBtnClass = cn(
    SESSION_MORE_BTN_CLASS,
    editing ? 'hidden' : (hoverOpen || menuOpen) ? 'inline-flex' : 'hidden group-hover/row:inline-flex group-focus-within/row:inline-flex',
    menuOpen && 'bg-selected text-ink',
  );

  return <><HoverCard.Root open={hoverOpen} openDelay={0} closeDelay={0} onOpenChange={open => setHovered(open && interactive && !hasMenu && !editing)}>
    <HoverCard.Trigger asChild>
      <div ref={row} className={rowClass}
        data-session-row={id} data-session-editing={editing ? '' : undefined}
        data-session-running={sessionRunning ? 'true' : undefined}
        role={editing ? undefined : 'button'} tabIndex={editing ? -1 : 0} aria-current={active || undefined}
        data-unread={unread ? '' : undefined} aria-label={unread && !editing ? `${title}，有未读消息，${status}` : undefined}
        onClick={() => { if (!editing) go(id, false); }}
        onKeyDown={event => {
          if (!editing && event.target === event.currentTarget && !event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            go(id, true);
          }
        }}>
        <span className={lampClass} title={status} aria-label={status} />
        {editing ? <input className={SESSION_EDIT_INPUT_CLASS} aria-label="重命名会话" defaultValue={title} autoFocus onFocus={event => event.currentTarget.select()}
          onBlur={event => {
            const nextTitle = event.currentTarget.value.trim();
            setEditing(false);
            if (nextTitle && nextTitle !== title) manage(id, 'rename', nextTitle);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.key !== 'Escape' && event.key !== 'Enter')) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') event.currentTarget.value = title;
            event.currentTarget.blur();
            requestAnimationFrame(() => row.current?.focus());
          }} /> : <>
          <span className={titleClass}>{title}</span>
          {unread && <span className={cn(SESSION_UNREAD_DOT_CLASS, 'w-[7px] h-[7px] ml-[6px]')} aria-hidden="true" />}
          <span className={cn(SESSION_TIME_CLASS, (hoverOpen || menuOpen) && 'hidden')}>{recent(updated, now)}</span>
        </>}
        <DropdownMenu.Root modal={false} open={menuOpen} onOpenChange={open => {
          setHovered(false);
          menuChange(id, open);
        }}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className={moreBtnClass} data-session-more={id} aria-label="会话操作" onClick={event => event.stopPropagation()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="8" cy="3.5" r="1.15" /><circle cx="8" cy="8" r="1.15" /><circle cx="8" cy="12.5" r="1.15" /></svg>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={menuLayer}>
            <DropdownMenu.Content className={ACTION_MENU_CLASS} data-session-menu={id} align="start" alignOffset={10} sideOffset={9} collisionPadding={8}
              onClick={event => event.stopPropagation()} onCloseAutoFocus={event => {
                const action = selected.current;
                if (!action) return;
                selected.current = undefined;
                event.preventDefault();
                if (action !== 'rename' && action !== 'delete' && action !== 'fork') restoreRowFocus(action === 'pin' ? id : undefined);
              }}>
              <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="rename" onSelect={() => {
                selected.current = 'rename';
                setEditing(true);
              }}><SessionIcon><path d="M11.2 2.4a1.4 1.4 0 0 1 2 2L5.6 12l-2.8.8.8-2.8 7.6-7.6Z" /></SessionIcon><span>重命名</span></DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="pin" aria-keyshortcuts="Alt+Shift+P" onSelect={() => {
                selected.current = 'pin';
                manage(id, 'pin');
              }}>
                <SessionIcon><path d="M5.5 2.5h5l-.8 3.6 2.1 2.2H4.2l2.1-2.2-.8-3.6ZM8 8.3v5.2" /></SessionIcon><span>{pinned ? '取消置顶' : '置顶此会话'}</span><span className={MENU_KBD_CLASS}>{isMac ? '⌥⇧P' : 'Alt+Shift+P'}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="fork" onSelect={() => {
                selected.current = 'fork';
                void forkSession(id);
              }}>
                <SessionIcon><circle cx="5" cy="3.5" r="1.5" /><circle cx="11" cy="3.5" r="1.5" /><circle cx="5" cy="12.5" r="1.5" /><path d="M5 5v6M11 5c0 2.6-2 3.5-6 3.5" /></SessionIcon><span>创建分支</span>
              </DropdownMenu.Item>
              {(path || canSleep) && <DropdownMenu.Separator className={MENU_SEP_CLASS} />}
              {path && <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="copy" onSelect={() => {
                void writeClipboardText(path).then(() => message.success('已复制会话路径'), () => message.error('无法复制会话路径'));
              }}><SessionIcon><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" /><path d="M3.5 10.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v.5" /></SessionIcon><span>复制会话路径</span></DropdownMenu.Item>}
              {canSleep && <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="sleep" onSelect={() => manage(id, 'sleep')}>
                <SessionIcon><path d="M12.4 9.7A5 5 0 0 1 6.3 3.6a5.1 5.1 0 1 0 6.1 6.1Z" /></SessionIcon><span>休眠内核释放内存</span>
              </DropdownMenu.Item>}
              <DropdownMenu.Separator className={MENU_SEP_CLASS} />
              <DropdownMenu.Item className={MENU_ITEM_CLASS} data-act="hide" onSelect={() => {
                selected.current = 'hide';
                void manage(id, 'hide');
              }}>
                <SessionIcon><path d="M2.2 2.2l11.6 11.6M6.5 6.5a2.1 2.1 0 0 0 3 3M4.4 4.5C2.9 5.5 1.9 7 1.6 8c.7 2.2 3.1 4.2 6.4 4.2 1.2 0 2.3-.3 3.2-.8M6.5 3.9c.5-.1 1-.2 1.5-.2 3.3 0 5.7 2 6.4 4.3-.3.9-.9 1.8-1.7 2.5" /></SessionIcon><span>从列表隐藏</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM_DANGER_CLASS} data-act="delete" onSelect={() => {
                if (running || hasRequests) {
                  message.warning('请先停止当前任务');
                  return;
                }
                selected.current = 'delete';
                setConfirmDelete(true);
              }}>
                <SessionIcon><path d="M3 4.2h10M6 4.2V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.2M4.3 4.2l.6 8.3a1.2 1.2 0 0 0 1.2 1.1h3.8a1.2 1.2 0 0 0 1.2-1.1l.6-8.3" /></SessionIcon><span>删除</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </HoverCard.Trigger>
    <HoverCard.Portal container={hoverLayer}>
      <HoverCard.Content className={HOVER_BUBBLE_CLASS} side={hoverOpen && innerWidth <= 580 ? 'bottom' : 'right'} sideOffset={12} align="start" alignOffset={-10} collisionPadding={8}>
        <div className={HOVER_TITLE_CLASS}>{title}</div>
        <div className={HOVER_META_CLASS}><SessionIcon><path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.4h4.7A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" /></SessionIcon><span>{name || '无项目'}</span></div>
        <div className={HOVER_META_CLASS}><SessionIcon size={13}><circle cx="8" cy="8" r="5.6" /><path d="M8 4.8V8l2.2 1.4" /></SessionIcon><span>更新于 {dateTime.format(updated)}</span>
          <span className="m2-hover-lamp ml-auto inline-flex items-center gap-[5px]"><span className={cn('status-lamp', kind, STATUS_LAMP_BASE_CLASS, STATUS_LAMP_KIND_CLASS[kind])} /><span>{status.split('（', 1)[0]}</span></span>
        </div>
      </HoverCard.Content>
    </HoverCard.Portal>
  </HoverCard.Root>
  {confirmDelete && <DeleteSessionDialog open title={title} persisted={Boolean(path)}
    onCancel={() => {
      setConfirmDelete(false);
      requestAnimationFrame(() => row.current?.focus());
    }}
    onConfirm={async () => {
      const ok = await manage(id, 'delete');
      if (ok) {
        setConfirmDelete(false);
        restoreRowFocus();
      }
      return ok;
    }} />}
  </>;
});

