/** 会话行、悬停详情及原地编辑只展示工作台的真实会话。 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { writeClipboardText } from '../components/markdown/copy';
import { DropdownMenu, HoverCard, message } from '../components/ui';
import type { Chat } from '../model';
import { isMac } from '../shortcuts';
import { useWorkbench } from '../store';
import { DeleteSessionDialog } from './delete-session-dialog';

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
export function awaiting(chat: Chat) {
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

function lamp(chat: Chat) {
  if (awaiting(chat)) return ['attention', '等待处理'] as const;
  if (chat.tab?.status === 'ready') return ['active', '运行中（独立进程）'] as const;
  if (chat.tab?.status === 'starting') return ['active', '正在启动'] as const;
  if (chat.blocked || chat.tab?.status === 'crashed') return ['idle', '内核已断连'] as const;
  return ['idle', '冷态休眠（0 进程）'] as const;
}

interface SessionRowProps {
  /** 所代表的会话。 */
  chat: Chat;
  /** 当前显示时间的基准。 */
  now: number;
  /** 侧栏和舞台当前允许展示浮层。 */
  interactive: boolean;
  /** 已打开菜单的会话。 */
  menu?: string;
  /** 切换指定会话菜单。 */
  menuChange(id: string, open: boolean): void;
  /** 跳往会话，键盘激活时转移焦点。 */
  go(id: string, keyboard: boolean): void;
  /** 悬浮卡容器。 */
  hoverLayer: HTMLDivElement | null;
  /** 菜单容器。 */
  menuLayer: HTMLDivElement | null;
}

/** 将全局宿主状态投影为单行，并保持原型的动作分组。 */
export function SessionRow({ chat, now, interactive, menu, menuChange, go, hoverLayer, menuLayer }: SessionRowProps) {
  const active = useWorkbench(s => s.active === chat.id);
  const manage = useWorkbench(s => s.manage);
  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const selected = useRef<'rename' | 'pin' | 'hide' | 'delete'>(undefined);
  const row = useRef<HTMLDivElement>(null);
  const [kind, status] = lamp(chat);
  const menuOpen = interactive && menu === chat.id;
  const hoverOpen = interactive && hovered && !menu && !editing;
  const path = chat.path ?? chat.tab?.sessionPath;
  const canSleep = chat.tab?.status === 'ready' && !chat.tab.isStreaming && !chat.running && !chat.requests.length && !chat.blocked;

  useEffect(() => {
    if (hovered && (!interactive || menu)) setHovered(false);
  }, [hovered, interactive, menu]);

  return <><HoverCard.Root open={hoverOpen} openDelay={0} closeDelay={0} onOpenChange={open => setHovered(open && interactive && !menu && !editing)}>
    <HoverCard.Trigger asChild>
      <div ref={row} className={`m2-session-row${chat.pinned ? ' is-pinned' : ''}${active ? ' active' : ''}${hoverOpen ? ' is-hovered' : ''}${menuOpen ? ' menu-open' : ''}`}
        data-session-row={chat.id} data-session-editing={editing ? '' : undefined} role={editing ? undefined : 'button'} tabIndex={editing ? -1 : 0} aria-current={active || undefined}
        data-unread={chat.unread ? '' : undefined} aria-label={chat.unread && !editing ? `${chat.title}，有未读消息，${status}` : undefined}
        onClick={() => { if (!editing) go(chat.id, false); }}
        onKeyDown={event => {
          if (!editing && event.target === event.currentTarget && !event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            go(chat.id, true);
          }
        }}>
        <span className={`status-lamp ${kind}`} title={status} aria-label={status} />
        {editing ? <input className="m2-session-edit" aria-label="重命名会话" defaultValue={chat.title} autoFocus onFocus={event => event.currentTarget.select()}
          onBlur={event => {
            const title = event.currentTarget.value.trim();
            setEditing(false);
            if (title && title !== chat.title) manage(chat.id, 'rename', title);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.key !== 'Escape' && event.key !== 'Enter')) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') event.currentTarget.value = chat.title;
            event.currentTarget.blur();
            requestAnimationFrame(() => row.current?.focus());
          }} /> : <>
          <span className="m2-session-title">{chat.title}</span>
          {chat.unread && <span className="session-unread" aria-hidden="true" />}
          <span className="m2-session-time">{recent(chat.updated, now)}</span>
        </>}
        <DropdownMenu.Root modal={false} open={menuOpen} onOpenChange={open => {
          setHovered(false);
          menuChange(chat.id, open);
        }}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="m2-session-more" data-session-more={chat.id} aria-label="会话操作" onClick={event => event.stopPropagation()}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="8" cy="3.5" r="1.15" /><circle cx="8" cy="8" r="1.15" /><circle cx="8" cy="12.5" r="1.15" /></svg>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={menuLayer}>
            <DropdownMenu.Content className="m2-action-menu" data-session-menu={chat.id} align="start" alignOffset={10} sideOffset={9} collisionPadding={8}
              onClick={event => event.stopPropagation()} onCloseAutoFocus={event => {
                const action = selected.current;
                if (!action) return;
                selected.current = undefined;
                event.preventDefault();
                if (action !== 'rename' && action !== 'delete') restoreRowFocus(action === 'pin' ? chat.id : undefined);
              }}>
              <DropdownMenu.Item className="m2-menu-item" data-act="rename" onSelect={() => {
                selected.current = 'rename';
                setEditing(true);
              }}><SessionIcon><path d="M11.2 2.4a1.4 1.4 0 0 1 2 2L5.6 12l-2.8.8.8-2.8 7.6-7.6Z" /></SessionIcon><span>重命名</span></DropdownMenu.Item>
              <DropdownMenu.Item className="m2-menu-item" data-act="pin" aria-keyshortcuts="Alt+Shift+P" onSelect={() => {
                selected.current = 'pin';
                manage(chat.id, 'pin');
              }}>
                <SessionIcon><path d="M5.5 2.5h5l-.8 3.6 2.1 2.2H4.2l2.1-2.2-.8-3.6ZM8 8.3v5.2" /></SessionIcon><span>{chat.pinned ? '取消置顶' : '置顶此会话'}</span><span className="m2-menu-kbd">{isMac ? '⌥⇧P' : 'Alt+Shift+P'}</span>
              </DropdownMenu.Item>
              {(path || canSleep) && <DropdownMenu.Separator className="m2-menu-sep" />}
              {path && <DropdownMenu.Item className="m2-menu-item" data-act="copy" onSelect={() => {
                void writeClipboardText(path).then(() => message.success('已复制会话路径'), () => message.error('无法复制会话路径'));
              }}><SessionIcon><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" /><path d="M3.5 10.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v.5" /></SessionIcon><span>复制会话路径</span></DropdownMenu.Item>}
              {canSleep && <DropdownMenu.Item className="m2-menu-item" data-act="sleep" onSelect={() => manage(chat.id, 'sleep')}>
                <SessionIcon><path d="M12.4 9.7A5 5 0 0 1 6.3 3.6a5.1 5.1 0 1 0 6.1 6.1Z" /></SessionIcon><span>休眠内核释放内存</span>
              </DropdownMenu.Item>}
              <DropdownMenu.Separator className="m2-menu-sep" />
              <DropdownMenu.Item className="m2-menu-item" data-act="hide" onSelect={() => {
                selected.current = 'hide';
                void manage(chat.id, 'hide');
              }}>
                <SessionIcon><path d="M2.2 2.2l11.6 11.6M6.5 6.5a2.1 2.1 0 0 0 3 3M4.4 4.5C2.9 5.5 1.9 7 1.6 8c.7 2.2 3.1 4.2 6.4 4.2 1.2 0 2.3-.3 3.2-.8M6.5 3.9c.5-.1 1-.2 1.5-.2 3.3 0 5.7 2 6.4 4.3-.3.9-.9 1.8-1.7 2.5" /></SessionIcon><span>从列表隐藏</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className="m2-menu-item danger" data-act="delete" onSelect={() => {
                if (chat.running || chat.requests.length) {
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
      <HoverCard.Content className="m2-hover-bubble" side={hoverOpen && innerWidth <= 580 ? 'bottom' : 'right'} sideOffset={12} align="start" alignOffset={-10} collisionPadding={8}>
        <div className="m2-hover-title">{chat.title}</div>
        <div className="m2-hover-meta"><SessionIcon><path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.4h4.7A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" /></SessionIcon><span>{chat.name || '无项目'}</span></div>
        <div className="m2-hover-meta"><SessionIcon size={13}><circle cx="8" cy="8" r="5.6" /><path d="M8 4.8V8l2.2 1.4" /></SessionIcon><span>更新于 {dateTime.format(chat.updated)}</span>
          <span className="m2-hover-lamp"><span className={`status-lamp ${kind}`} /><span>{status.split('（', 1)[0]}</span></span>
        </div>
      </HoverCard.Content>
    </HoverCard.Portal>
  </HoverCard.Root>
  {confirmDelete && <DeleteSessionDialog open title={chat.title} persisted={Boolean(path)}
    onCancel={() => {
      setConfirmDelete(false);
      requestAnimationFrame(() => row.current?.focus());
    }}
    onConfirm={async () => {
      const ok = await manage(chat.id, 'delete');
      if (ok) {
        setConfirmDelete(false);
        restoreRowFocus();
      }
      return ok;
    }} />}
  </>;
}

