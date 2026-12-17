/** 侧栏按真实项目分组，置顶会话不重复出现。 */
import { ChevronDown, ChevronRight, Folder, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { noProject, type Chat, type Project } from '../model';
import { useWorkbench } from '../store';
import { owningProjectCwd } from '../worktree-actions';
import { awaiting, SessionRow } from './session-row';

interface SidebarProps {
  /** 是否折叠主侧栏。 */
  collapsed: boolean;
  /** 打开会话并在窄窗关闭侧栏。 */
  go(id: string, keyboard: boolean): void;
  /** 新建会话并聚焦输入框。 */
  newChat(target?: Project): void;
  /** 打开原生工作区选择器。 */
  addWorkspace(): void;
  /** 打开设置面板。 */
  settings(): void;
  /** 承载悬浮卡的窗口层。 */
  hoverLayer: HTMLDivElement | null;
  /** 承载会话菜单的窗口层。 */
  menuLayer: HTMLDivElement | null;
  /** 打开菜单的会话标识。 */
  menu?: string;
  /** 接受鼠标和键盘造成的菜单变更。 */
  setMenu: Dispatch<SetStateAction<string | undefined>>;
}

interface SidebarGroup {
  /** 项目描述。 */ project: Project;
  /** 组内会话 ID 顺序。 */ ids: string[];
  /** 是否存在待处理请求。 */ pending: boolean;
  /** 是否存在未读消息。 */ unread: boolean;
}

function groups(projects: Project[], chats: Chat[], worktreeParents: Readonly<Record<string, string>>) {
  const byProject = new Map<string, SidebarGroup>(
    projects.map(project => [project.cwd, { project, ids: [], pending: false, unread: false }]),
  );
  const pinned: string[] = [];
  const temporary: { ids: string[]; pending: boolean; unread: boolean } = { ids: [], pending: false, unread: false };
  for (const chat of chats) {
    if (chat.pinned) {
      pinned.push(chat.id);
      continue;
    }
    const ownerCwd = owningProjectCwd(chat.cwd, worktreeParents, chat.projectCwd);
    let target: { ids: string[]; pending: boolean; unread: boolean };
    if (!ownerCwd) {
      target = temporary;
    } else {
      let group = byProject.get(ownerCwd);
      if (!group) {
        group = { project: { cwd: ownerCwd, name: ownerCwd.split(/[\\/]/).at(-1) || ownerCwd }, ids: [], pending: false, unread: false };
        byProject.set(ownerCwd, group);
      }
      target = group;
    }
    target.ids.push(chat.id);
    if (awaiting(chat)) target.pending = true;
    if (chat.unread) target.unread = true;
  }
  return { pinned, byProject, temporary };
}

/** 仅编码影响分组结构与折叠角标的字段，流式正文增量不触发侧栏重渲染。 */
function sidebarLayoutKey(chats: Chat[], worktreeParents: Readonly<Record<string, string>>): string {
  let out = '';
  for (let i = 0; i < chats.length; i += 1) {
    const c = chats[i]!;
    const ownerCwd = owningProjectCwd(c.cwd, worktreeParents, c.projectCwd);
    out += `${c.id}\0${ownerCwd}\0${c.pinned ? 1 : 0}${c.unread ? 1 : 0}${awaiting(c) ? 1 : 0}\n`;
  }
  return out;
}

/** 分组折叠不改变会话或项目，状态灯可在后台安静更新。 */
export const Sidebar = memo(function Sidebar({ collapsed, go, newChat, addWorkspace, settings, hoverLayer, menuLayer, menu, setMenu }: SidebarProps) {
  const projects = useWorkbench(s => s.projects);
  const worktreeParents = useWorkbench(s => s.worktreeParents);
  const layoutKey = useWorkbench(s => sidebarLayoutKey(s.chats, s.worktreeParents));
  const modal = useWorkbench(s => s.modal);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [now, setNow] = useState(Date.now);
  const { pinned, byProject, temporary } = useMemo(
    () => groups(projects, useWorkbench.getState().chats, worktreeParents),
    [projects, worktreeParents, layoutKey],
  );
  const active = useWorkbench(s => s.active);
  const interactive = !collapsed && !modal;
  const temporaryFolded = folded.has(noProject.cwd);
  const temporaryPending = temporaryFolded && temporary.pending;
  const temporaryUnread = temporaryFolded && temporary.unread;

  // 只在切换或首发时展开归属组，后台增量不能打断用户主动折叠。
  useEffect(() => {
    if (!active) return;
    const state = useWorkbench.getState();
    const chat = state.chats.find(item => item.id === active);
    if (!chat || chat.pinned) return;
    const ownerCwd = owningProjectCwd(chat.cwd, state.worktreeParents, chat.projectCwd);
    setFolded(previous => {
      if (!previous.has(ownerCwd)) return previous;
      const next = new Set(previous);
      next.delete(ownerCwd);
      return next;
    });
  }, [active]);

  function toggle(cwd: string) {
    setMenu(undefined);
    setFolded(previous => {
      const next = new Set(previous);
      if (next.has(cwd)) next.delete(cwd); else next.add(cwd);
      return next;
    });
  }

  useEffect(() => {
    if (collapsed) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [collapsed]);

  useEffect(() => {
    if (!interactive) setMenu(undefined);
  }, [interactive, setMenu]);

  const menuChange = useCallback(
    (id: string, open: boolean) => setMenu(current => open ? id : current === id ? undefined : current),
    [setMenu],
  );
  const handleGo = useCallback((id: string, keyboard: boolean) => {
    setMenu(undefined);
    go(id, keyboard);
  }, [setMenu, go]);
  const hasMenu = Boolean(menu);
  const row = (id: string) => <SessionRow key={id} id={id} now={now} interactive={interactive}
    menuOpen={interactive && menu === id} hasMenu={hasMenu} menuChange={menuChange} go={handleGo}
    hoverLayer={hoverLayer} menuLayer={menuLayer} />;

  return <aside className="sidebar m2-sidebar" id="sidebar" aria-label="项目与会话导航" inert={collapsed}>
    <div className="m2-sidebar-tools">
      <button type="button" className="m2-new-btn" id="newChatBtn" onClick={() => newChat()}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        <span>新建会话</span>
      </button>
    </div>
    <div className="sidebar-scroll m2-sidebar-scroll" id="sidebarTree">
      {pinned.length > 0 && <><div className="m2-sec-label">置顶</div>{pinned.map(row)}</>}
      <div className="m2-sec-label">项目</div>
      {[...byProject.values()].map(({ project, ids, pending: hasPending, unread: hasUnread }) => {
        const { cwd, name } = project;
        const isFolded = folded.has(cwd);
        const pending = isFolded && hasPending;
        const unread = isFolded && hasUnread;
        return <div className="m2-proj-group" key={cwd}>
          <div className="sidebar-group-head">
            <button type="button" className="m2-proj-head" data-toggle-ws={cwd} data-pending={pending ? '' : undefined}
              data-unread={unread ? '' : undefined} aria-expanded={!isFolded} title={cwd} onClick={() => toggle(cwd)}
              aria-label={`${name}${pending ? '，有请求待处理' : ''}${unread ? '，有未读消息' : ''}`}>
              <Folder size={14} aria-hidden="true" /><span>{name}</span>
              {unread && <span className="session-unread" aria-hidden="true" />}
            </button>
            <button type="button" className="sidebar-create" aria-label={`在${name}中新建会话`} title={`在 ${cwd} 中新建会话`}
              onClick={() => newChat(project)}><Plus size={15} aria-hidden="true" /></button>
          </div>
          {!isFolded && ids.map(row)}
        </div>;
      })}
      <section className="sidebar-conversations" aria-label="无项目会话">
        <div className="sidebar-group-head">
          <button type="button" className="m2-sec-label" aria-expanded={!temporaryFolded} onClick={() => toggle(noProject.cwd)}
            data-unread={temporaryUnread ? '' : undefined}
            aria-label={`会话${temporaryPending ? '，有请求待处理' : ''}${temporaryUnread ? '，有未读消息' : ''}`}>
            会话
            {temporaryFolded ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            {temporaryPending && <span className="status-lamp attention" aria-hidden="true" />}
            {temporaryUnread && <span className="session-unread" aria-hidden="true" />}
          </button>
          <button type="button" className="sidebar-create" aria-label="新建临时会话" title="新建临时会话（不选项目）"
            onClick={() => newChat(noProject)}><Plus size={15} aria-hidden="true" /></button>
        </div>
        {!temporaryFolded && temporary.ids.map(row)}
      </section>
    </div>
    <div className="m2-sidebar-footer">
      <button type="button" className="m2-footer-btn" id="addWorkspaceBtn" title="添加本地工作区目录" onClick={addWorkspace}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.4h4.7A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7ZM8 7v3.6m-1.8-1.8h3.6" />
        </svg>
        <span>添加工作区</span>
      </button>
      <button type="button" className="m2-footer-btn" id="openSettingsBtn" onClick={settings}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="2.2" /><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
        </svg>
        <span>设置</span>
      </button>
    </div>
  </aside>;
});
