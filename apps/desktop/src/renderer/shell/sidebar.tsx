/** 侧栏按真实项目分组，置顶会话不重复出现；项目支持置顶、重命名、访达定位与安全移除。 */
import { ChevronDown, ChevronRight, Folder, FolderPlus, Pin, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { noProject, type Chat, type Project } from '../model';
import { cn } from '../lib/cn';
import { displayProjectName, orderProjects } from '../project-actions';
import { useWorkbench } from '../store';
import { owningProjectCwd } from '../worktree-actions';
import { ProjectMenu } from './project-menu';
import { ProjectSettingsDialog } from './project-settings-dialog';
import { RemoveProjectDialog } from './remove-project-dialog';
import { awaiting, SessionRow } from './session-row';
import { STATUS_LAMP_BASE_CLASS, STATUS_LAMP_KIND_CLASS } from './shell.styles';
import {
  PROJ_HEAD_CLASS,
  SESSION_UNREAD_DOT_CLASS,
  SIDEBAR_BASE_CLASS,
  SIDEBAR_CIRCLE_ICON_BTN_CLASS,
  SIDEBAR_COLLAPSED_CLASS,
  SIDEBAR_CONVERSATIONS_CLASS,
  SIDEBAR_CONVERSATIONS_LABEL_CLASS,
  SIDEBAR_FOOTER_BTN_CLASS,
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_GROUP_HEAD_CLASS,
  SIDEBAR_GROUP_HEAD_IDLE_HIDE_CLASS,
  SIDEBAR_NEW_BTN_CLASS,
  SIDEBAR_SCROLL_CLASS,
  SIDEBAR_SEC_ACTION_CLASS,
  SIDEBAR_SEC_HEAD_CLASS,
  SIDEBAR_SEC_LABEL_CLASS,
  SIDEBAR_TOOLS_CLASS,
} from './sidebar.styles';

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
  /** 组内未置顶会话 ID 顺序。 */ ids: string[];
  /** 归属该项目的全部会话数（含置顶会话）。 */ totalCount: number;
  /** 是否存在待处理请求。 */ pending: boolean;
  /** 是否存在未读消息。 */ unread: boolean;
}

function groups(
  projects: Project[],
  chats: Chat[],
  worktreeParents: Readonly<Record<string, string>>,
  pinnedProjects?: readonly string[],
  hiddenProjects?: readonly string[],
  projectNames?: Readonly<Record<string, string>>,
) {
  const hidden = new Set(hiddenProjects ?? []);
  const ordered = orderProjects(
    projects.filter(item => item.cwd && !hidden.has(item.cwd)),
    pinnedProjects,
  );
  const byProject = new Map<string, SidebarGroup>(
    ordered.map(project => [
      project.cwd,
      {
        project: { cwd: project.cwd, name: displayProjectName(project.cwd, projectNames) },
        ids: [],
        totalCount: 0,
        pending: false,
        unread: false,
      },
    ]),
  );
  const pinned: string[] = [];
  const temporary: { ids: string[]; pending: boolean; unread: boolean } = { ids: [], pending: false, unread: false };
  for (const chat of chats) {
    const ownerCwd = owningProjectCwd(chat.cwd, worktreeParents, chat.projectCwd);
    if (ownerCwd && hidden.has(ownerCwd)) continue;
    if (chat.pinned) {
      pinned.push(chat.id);
      if (ownerCwd) {
        const group = byProject.get(ownerCwd);
        if (group) group.totalCount += 1;
      }
      continue;
    }
    let target: { ids: string[]; pending: boolean; unread: boolean };
    if (!ownerCwd) {
      target = temporary;
    } else {
      let group = byProject.get(ownerCwd);
      if (!group) {
        group = {
          project: { cwd: ownerCwd, name: displayProjectName(ownerCwd, projectNames) },
          ids: [],
          totalCount: 0,
          pending: false,
          unread: false,
        };
        byProject.set(ownerCwd, group);
      }
      group.totalCount += 1;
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
  const pinnedProjects = useWorkbench(s => s.prefs.pinnedProjects);
  const hiddenProjects = useWorkbench(s => s.prefs.hiddenProjects);
  const projectNames = useWorkbench(s => s.prefs.projectNames);
  const togglePinProject = useWorkbench(s => s.togglePinProject);
  const renameProject = useWorkbench(s => s.renameProject);
  const revealProject = useWorkbench(s => s.revealProject);
  const removeProject = useWorkbench(s => s.removeProject);
  const worktreeParents = useWorkbench(s => s.worktreeParents);
  const layoutKey = useWorkbench(s => sidebarLayoutKey(s.chats, s.worktreeParents));
  const modal = useWorkbench(s => s.modal);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [projectMenu, setProjectMenu] = useState<string>();
  const [settingsCwd, setSettingsCwd] = useState<string>();
  const [removingProject, setRemovingProject] = useState<Project>();
  const [now, setNow] = useState(Date.now);

  const pinnedSet = useMemo(() => new Set(pinnedProjects ?? []), [pinnedProjects]);
  const { pinned, byProject, temporary } = useMemo(
    () => groups(projects, useWorkbench.getState().chats, worktreeParents, pinnedProjects, hiddenProjects, projectNames),
    [projects, worktreeParents, layoutKey, pinnedProjects, hiddenProjects, projectNames],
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
    setProjectMenu(undefined);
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
    if (!interactive) {
      setMenu(undefined);
      setProjectMenu(undefined);
    }
  }, [interactive, setMenu]);

  useEffect(() => {
    if (menu) setProjectMenu(undefined);
  }, [menu]);

  const menuChange = useCallback(
    (id: string, open: boolean) => {
      if (open) setProjectMenu(undefined);
      setMenu(current => open ? id : current === id ? undefined : current);
    },
    [setMenu],
  );
  const handleGo = useCallback((id: string, keyboard: boolean) => {
    setMenu(undefined);
    setProjectMenu(undefined);
    go(id, keyboard);
  }, [setMenu, go]);

  const hasMenu = Boolean(menu || projectMenu);
  const row = (id: string) => <SessionRow key={id} id={id} now={now} interactive={interactive}
    menuOpen={interactive && menu === id} hasMenu={hasMenu} menuChange={menuChange} go={handleGo}
    hoverLayer={hoverLayer} menuLayer={menuLayer} />;

  const settingsGroup = settingsCwd ? byProject.get(settingsCwd) : undefined;

  return <><aside className={cn(SIDEBAR_BASE_CLASS, collapsed ? SIDEBAR_COLLAPSED_CLASS : 'overflow-auto')} id="sidebar" aria-label="项目与会话导航" inert={collapsed}>
    <div className={SIDEBAR_TOOLS_CLASS}>
      <button type="button" className={SIDEBAR_NEW_BTN_CLASS} id="newChatBtn" onClick={() => newChat()}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        <span>新建会话</span>
      </button>
    </div>
    <div className={SIDEBAR_SCROLL_CLASS} id="sidebarTree">
      {pinned.length > 0 && <><div className={SIDEBAR_SEC_LABEL_CLASS}>置顶</div>{pinned.map(row)}</>}
      <div className={SIDEBAR_SEC_HEAD_CLASS}>
        <div className={SIDEBAR_SEC_LABEL_CLASS}>项目</div>
        <button type="button" className={SIDEBAR_SEC_ACTION_CLASS} id="addProjectBtn" aria-label="添加项目" title="添加项目" onClick={addWorkspace}>
          <FolderPlus size={14} aria-hidden="true" />
        </button>
      </div>
      {[...byProject.values()].map(({ project, ids, pending: hasPending, unread: hasUnread }) => {
        const { cwd, name } = project;
        const isFolded = folded.has(cwd);
        const isPinned = pinnedSet.has(cwd);
        const pending = isFolded && hasPending;
        const unread = isFolded && hasUnread;
        const menuOpen = interactive && projectMenu === cwd;
        return <div className="m2-proj-group mb-[6px]" key={cwd}>
          <div className={cn(SIDEBAR_GROUP_HEAD_CLASS, menuOpen ? 'menu-open bg-hover' : SIDEBAR_GROUP_HEAD_IDLE_HIDE_CLASS)}>
            <button type="button" className={PROJ_HEAD_CLASS} data-toggle-ws={cwd} data-pending={pending ? '' : undefined}
              data-unread={unread ? '' : undefined} data-project-pinned={isPinned ? '' : undefined}
              aria-expanded={!isFolded} title={cwd} onClick={() => toggle(cwd)}
              aria-label={`${name}${isPinned ? '，已置顶' : ''}${pending ? '，有请求待处理' : ''}${unread ? '，有未读消息' : ''}`}>
              <Folder size={14} aria-hidden="true" />
              <span className="m2-proj-name min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
              {isPinned && <Pin size={11} className="m2-proj-pin text-ink-muted opacity-75 shrink-0" aria-hidden="true" />}
              {unread && <span className={cn(SESSION_UNREAD_DOT_CLASS, 'ml-auto')} aria-hidden="true" />}
            </button>
            <ProjectMenu
              project={project}
              pinned={isPinned}
              open={menuOpen}
              onOpenChange={open => {
                if (open) setMenu(undefined);
                setProjectMenu(current => open ? cwd : current === cwd ? undefined : current);
              }}
              menuLayer={menuLayer}
              onTogglePin={() => void togglePinProject(cwd)}
              onOpenSettings={() => setSettingsCwd(cwd)}
              onReveal={() => void revealProject(cwd)}
              onRequestRemove={() => setRemovingProject(project)}
            />
            <button type="button" className={cn('sidebar-create', SIDEBAR_CIRCLE_ICON_BTN_CLASS)} aria-label={`在${name}中新建会话`} title={`在 ${cwd} 中新建会话`}
              onClick={() => newChat(project)}><Plus size={15} aria-hidden="true" /></button>
          </div>
          {!isFolded && ids.map(row)}
        </div>;
      })}
      <section className={SIDEBAR_CONVERSATIONS_CLASS} aria-label="无项目会话">
        <div className={SIDEBAR_GROUP_HEAD_CLASS}>
          <button type="button" className={SIDEBAR_CONVERSATIONS_LABEL_CLASS} aria-expanded={!temporaryFolded} onClick={() => toggle(noProject.cwd)}
            data-unread={temporaryUnread ? '' : undefined}
            aria-label={`会话${temporaryPending ? '，有请求待处理' : ''}${temporaryUnread ? '，有未读消息' : ''}`}>
            会话
            {temporaryFolded ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            {temporaryPending && <span className={cn('status-lamp attention', STATUS_LAMP_BASE_CLASS, STATUS_LAMP_KIND_CLASS.attention)} aria-hidden="true" />}
            {temporaryUnread && <span className={SESSION_UNREAD_DOT_CLASS} aria-hidden="true" />}
          </button>
          <button type="button" className={cn('sidebar-create', SIDEBAR_CIRCLE_ICON_BTN_CLASS)} aria-label="新建临时会话" title="新建临时会话（不选项目）"
            onClick={() => newChat(noProject)}><Plus size={15} aria-hidden="true" /></button>
        </div>
        {!temporaryFolded && temporary.ids.map(row)}
      </section>
    </div>
    <div className={SIDEBAR_FOOTER_CLASS}>
      <button type="button" className={SIDEBAR_FOOTER_BTN_CLASS} id="addWorkspaceBtn" title="添加本地工作区目录" onClick={addWorkspace}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.4h4.7A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7ZM8 7v3.6m-1.8-1.8h3.6" />
        </svg>
        <span>添加工作区</span>
      </button>
      <button type="button" className={SIDEBAR_FOOTER_BTN_CLASS} id="openSettingsBtn" onClick={settings}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="2.2" /><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
        </svg>
        <span>设置</span>
      </button>
    </div>
  </aside>
  {settingsGroup && <ProjectSettingsDialog
    open
    project={settingsGroup.project}
    customAlias={projectNames?.[settingsGroup.project.cwd]}
    sessionCount={settingsGroup.totalCount}
    pinned={pinnedSet.has(settingsGroup.project.cwd)}
    onClose={() => setSettingsCwd(undefined)}
    onSave={alias => renameProject(settingsGroup.project.cwd, alias)}
  />}
  {removingProject && <RemoveProjectDialog
    open
    name={removingProject.name}
    cwd={removingProject.cwd}
    onCancel={() => setRemovingProject(undefined)}
    onConfirm={async () => {
      const ok = await removeProject(removingProject.cwd);
      if (ok) setRemovingProject(undefined);
      return ok;
    }}
  />}</>;
});
