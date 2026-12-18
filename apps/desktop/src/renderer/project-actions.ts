/** 左侧项目列表的增删改查、置顶排序与别名同步，绝不删除磁盘文件。 */
import type { StoreApi } from 'zustand';
import type { Desktop, Preferences } from '../shared/desktop';
import { message } from './components/ui';
import { noProject, type Draft, type Project, type Workbench } from './model';
import { owningProjectCwd } from './worktree-actions';

/** 从路径推导项目默认目录名。 */
export function defaultProjectName(cwd: string): string {
  return cwd ? cwd.split(/[\\/]/).at(-1) || cwd : noProject.name;
}

/** 结合自定义别名生成项目展示名称。 */
export function displayProjectName(cwd: string, projectNames?: Readonly<Record<string, string>>): string {
  if (!cwd) return noProject.name;
  const custom = projectNames?.[cwd]?.trim();
  return custom || defaultProjectName(cwd);
}

/** 将置顶项目排在列表前列，未置顶项目保持既有相对顺序。 */
export function orderProjects(projects: readonly Project[], pinnedProjects?: readonly string[]): Project[] {
  if (!pinnedProjects?.length) return [...projects];
  const rank = new Map(pinnedProjects.map((cwd, index) => [cwd, index]));
  const pinned: Project[] = [];
  const rest: Project[] = [];
  for (const item of projects) {
    if (rank.has(item.cwd)) pinned.push(item);
    else rest.push(item);
  }
  pinned.sort((a, b) => (rank.get(a.cwd) ?? 0) - (rank.get(b.cwd) ?? 0));
  return [...pinned, ...rest];
}

/** 绑定项目 CRUD 动作所需的 Store 上下文。 */
interface ProjectActionBindings {
  /** 受限桌面客户端。 */ client: Desktop;
  /** 获取最新窗口状态。 */ get: StoreApi<Workbench>['getState'];
  /** 更新窗口状态。 */ set: StoreApi<Workbench>['setState'];
  /** 持久化偏好补丁。 */ save(patch: Partial<Omit<Preferences, 'workspaces' | 'hiddenProjects'>>): Promise<void>;
  /** 切换当前欢迎页目标项目并刷新仓库信息。 */ select(target: Project, welcome: Draft): Promise<void>;
  /** 各项目未发送的欢迎页草稿缓存。 */ drafts: Map<string, Draft>;
  /** 生成空白草稿。 */ blank(): Draft;
}

/** 绑定左侧项目列表的添加、置顶、改名、访达打开与安全移除动作。 */
export function bindProjectActions(
  { client, get, set, save, select, drafts, blank }: ProjectActionBindings,
): Pick<Workbench, 'pickDirectory' | 'togglePinProject' | 'renameProject' | 'revealProject' | 'removeProject'> {
  const buildProject = (cwd: string): Project => cwd
    ? { cwd, name: displayProjectName(cwd, get().prefs.projectNames) }
    : noProject;

  return {
    async pickDirectory(mode) {
      const cwd = await client.workspace.pickDirectory();
      if (!cwd) return;
      const state = get();
      const hiddenProjects = (state.prefs.hiddenProjects ?? []).filter(item => item !== cwd);
      const workspaces = state.prefs.workspaces.includes(cwd)
        ? state.prefs.workspaces
        : [cwd, ...state.prefs.workspaces];
      const target = buildProject(cwd);
      const nextProjects = orderProjects(
        state.projects.some(item => item.cwd === cwd) ? state.projects : [target, ...state.projects],
        state.prefs.pinnedProjects,
      );
      set({
        prefs: { ...state.prefs, workspaces, hiddenProjects },
        projects: nextProjects,
      });
      if (mode === 'new') get().newChat(target);
      else get().choose(target);
    },

    async togglePinProject(cwd) {
      if (!cwd) return;
      const state = get();
      const current = state.prefs.pinnedProjects ?? [];
      const isPinned = current.includes(cwd);
      const pinnedProjects = isPinned ? current.filter(item => item !== cwd) : [cwd, ...current];
      set({ projects: orderProjects(state.projects, pinnedProjects) });
      await save({ pinnedProjects });
    },

    async renameProject(cwd, alias) {
      if (!cwd) return;
      const state = get();
      const trimmed = alias.trim();
      const defaultName = defaultProjectName(cwd);
      const projectNames = { ...(state.prefs.projectNames ?? {}) };
      if (!trimmed || trimmed === defaultName) delete projectNames[cwd];
      else projectNames[cwd] = trimmed;
      const nextName = projectNames[cwd] || defaultName;
      const syncOwner = (itemCwd: string, projectCwd?: string) =>
        owningProjectCwd(itemCwd, state.worktreeParents, projectCwd) === cwd;
      set(s => ({
        projects: s.projects.map(item => item.cwd === cwd ? { ...item, name: nextName } : item),
        project: syncOwner(s.project.cwd) ? { ...s.project, name: nextName } : s.project,
        chats: s.chats.map(chat => syncOwner(chat.cwd, chat.projectCwd) ? { ...chat, name: nextName } : chat),
      }));
      await save({ projectNames });
    },

    async revealProject(cwd) {
      if (!cwd) return;
      try {
        await client.workspace.revealDirectory(cwd);
      } catch (error) {
        message.error(`无法打开项目目录：${(error as Error).message}`);
      }
    },

    async removeProject(cwd) {
      if (!cwd) return false;
      const state = get();
      if (state.worktreeBusy) {
        message.warning('正在处理工作树，请稍后再试');
        return false;
      }
      const ownedChats = state.chats.filter(chat =>
        owningProjectCwd(chat.cwd, state.worktreeParents, chat.projectCwd) === cwd);
      if (ownedChats.some(chat => chat.running || chat.requests.length > 0 || chat.tab?.isStreaming)) {
        message.warning('该项目下有正在运行的会话，请先停止当前任务');
        return false;
      }
      try {
        await client.workspace.removeDirectory(cwd);
      } catch (error) {
        message.error(`无法移除项目：${(error as Error).message}`);
        return false;
      }
      for (const chat of ownedChats) {
        if (chat.tab) await client.host.closeTab(chat.id).catch(() => undefined);
      }
      const latest = get();
      const hiddenProjects = latest.prefs.hiddenProjects ?? [];
      const nextPrefs: Preferences = {
        ...latest.prefs,
        workspaces: latest.prefs.workspaces.filter(item => item !== cwd),
        pinnedProjects: (latest.prefs.pinnedProjects ?? []).filter(item => item !== cwd),
        hiddenProjects: hiddenProjects.includes(cwd) ? hiddenProjects : [...hiddenProjects, cwd],
        recentProject: latest.prefs.recentProject === cwd ? undefined : latest.prefs.recentProject,
      };
      const remaining = orderProjects(
        latest.projects.filter(item => item.cwd !== cwd),
        nextPrefs.pinnedProjects,
      );
      drafts.delete(cwd);
      const ownedIds = new Set(ownedChats.map(chat => chat.id));
      const activeRemoved = Boolean(latest.active && ownedIds.has(latest.active));
      const previewRemoved = Boolean(latest.preview && ownedIds.has(latest.preview.chatId));
      const currentOwned = owningProjectCwd(latest.project.cwd, latest.worktreeParents) === cwd;
      set(s => ({
        prefs: nextPrefs,
        projects: remaining,
        chats: s.chats.map(chat => ownedIds.has(chat.id) ? { ...chat, tab: undefined, jobs: undefined, services: undefined, advisors: undefined } : chat),
        ...(activeRemoved && { active: undefined, reading: undefined, jumpToLatest: undefined }),
        ...(previewRemoved && { preview: undefined }),
      }));
      if (currentOwned) {
        const fallback = remaining[0] ?? noProject;
        const parked = drafts.get(fallback.cwd) ?? { ...blank(), model: get().welcome.model, choices: get().welcome.choices };
        await select(fallback, parked);
      }
      message.success('已从项目列表移除，本地文件未删除');
      return true;
    },
  };
}
