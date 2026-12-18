/** 工作树意图只属于欢迎页。所有写入都等到明确提交，并以主进程返回的真实目录接续。 */
import type { StoreApi } from 'zustand';
import { message } from './components/ui';
import type { Chat, Draft, Project, Workbench } from './model';
import { canEdit } from './runtime/edit';

interface Bindings {
  /** 创建 Store 期间状态尚未发布，单独接收窗口客户端。 */ client: Workbench['client'];
  /** 获取最新窗口快照。 */ get: StoreApi<Workbench>['getState'];
  /** 由工作台独占更新页面。 */ set: StoreApi<Workbench>['setState'];
  /** 编辑会话时保留通知与标题索引。 */ change(id: string, patch: Partial<Chat>): void;
  /** 待恢复的各项目草稿。 */ drafts: Map<string, Draft>;
  /** 将真实路径解析为侧栏项目。 */ project(cwd: string): Project;
}

/** 解析会话或目录所属的顶层项目路径：已链接工作树统一归入所属主仓库项目。 */
export function owningProjectCwd(
  cwd: string,
  worktreeParents: Readonly<Record<string, string>>,
  projectCwd?: string,
): string {
  return projectCwd || (cwd && worktreeParents[cwd]) || cwd;
}

/** 启动时按主进程解析的工作树归属聚合顶层项目，避免为已链接工作树另建独立项目。 */
export function partitionBootWorkspaces<T extends { cwd: string; projectCwd?: string }>(
  current: string,
  workspaces: readonly string[],
  history: readonly T[],
  toProject: (cwd: string) => Project,
  hiddenProjects?: readonly string[],
) {
  const hidden = new Set(hiddenProjects ?? []);
  const worktreeParents: Record<string, string> = {};
  const directories = new Set([current, ...workspaces]);
  for (const session of history) {
    if (!session.cwd) continue;
    if (session.projectCwd && session.projectCwd !== session.cwd) {
      worktreeParents[session.cwd] = session.projectCwd;
      directories.add(session.projectCwd);
      if (session.cwd !== current) directories.delete(session.cwd);
    } else directories.add(session.cwd);
  }
  for (const cwd of hidden) directories.delete(cwd);
  return { projects: Array.from(directories, toProject), worktreeParents };
}

/** 选中已有工作树或项目时，更新工作树父项目映射并确保顶层项目列表只保留老项目。 */
export function resolveTargetProject(
  target: Project,
  state: Pick<Workbench, 'projects' | 'worktreeParents' | 'project' | 'repo'>,
  toProject: (cwd: string) => Project,
) {
  const linkedParent = target.cwd && state.repo?.trees.some(tree => tree.cwd === target.cwd)
    ? owningProjectCwd(state.project.cwd, state.worktreeParents)
    : state.worktreeParents[target.cwd];
  const worktreeParents = linkedParent && linkedParent !== target.cwd
    ? { ...state.worktreeParents, [target.cwd]: linkedParent }
    : state.worktreeParents;
  const ownerCwd = owningProjectCwd(target.cwd, worktreeParents);
  const owner = state.projects.find(p => p.cwd === ownerCwd) ?? toProject(ownerCwd);
  const projects = !ownerCwd || state.projects.some(p => p.cwd === ownerCwd)
    ? state.projects
    : [owner, ...state.projects];
  return { ownerCwd, projects, worktreeParents };
}

/** 不用模型输出驱动本地分支选择、迁移或目录清理。 */
export function worktreeActions({ client, get, set, change, drafts, project }: Bindings) {
  // 退出动画中的通知无法复用；新消息独立计时，只替换本窗口的上一条工作树反馈。
  let feedback: string | number | undefined;
  function notify(kind: 'success' | 'error' | 'warning', text: string) {
    if (feedback !== undefined) message.dismiss(feedback);
    feedback = message[kind](text);
  }
  const refresh = async (target: Project) => {
    const repo = await client.workspace.repository(target.cwd);
    if (get().project === target) set({ repo });
  };
  const add = (target: Project) => {
    const { projects } = get();
    return projects.some(p => p.cwd === target.cwd) ? projects : [target, ...projects];
  };
  const ownerOf = (cwd: string, projectCwd?: string) => {
    const ownerCwd = owningProjectCwd(cwd, get().worktreeParents, projectCwd);
    return get().projects.find(item => item.cwd === ownerCwd) ?? project(ownerCwd);
  };

  async function firstSend(draft: Draft, send: (target: Project) => void) {
    const { project: source, worktree, repo, worktreeBusy } = get();
    if (!worktree || !repo || worktreeBusy) return;
    set({ worktreeBusy: true });
    try {
      const ids = draft.files.filter(asset => asset.kind !== 'paste').map(asset => asset.id);
      const result = await client.workspace.createWorktree(source.cwd, { ...worktree, head: repo.head }, ids);
      if (result.warning) notify('warning', result.warning);
      else notify('success', `已创建工作树 ${result.branch}`);
      const owner = ownerOf(source.cwd);
      const target: Project = { cwd: result.cwd, name: owner.name };
      set(state => ({
        projects: add(owner),
        project: owner,
        worktree: undefined,
        worktreeParents: { ...state.worktreeParents, [result.cwd]: owner.cwd },
      }));
      send(target);
      const createdId = get().active;
      if (createdId) change(createdId, { projectCwd: owner.cwd });
      void refresh(owner).catch(() => message.warning('无法读取新工作树的分支列表'));
    } catch (error) {
      notify('error', (error as Error).message);
      void refresh(source).catch(() => message.warning('未能重新读取仓库，请检查原目录'));
    } finally { set({ worktreeBusy: false }); }
  }

  const actions: Pick<Workbench, 'planWorktree' | 'moveWorktree' | 'removeWorktree'> = {
    planWorktree(base, branch) {
      if (!get().worktreeBusy) set({ worktree: base ? { base, branch } : undefined });
    },
    async moveWorktree(branch) {
      const state = get();
      const chat = state.chats.find(item => item.id === state.active);
      if (state.worktreeBusy) return;
      if (!chat?.path || !chat.cwd) return message.warning('请在已保存的项目会话中使用工作树命令');
      if (!canEdit(chat) || chat.queue.length || chat.editing || state.chats.some(c => c.fork?.sourcePath === chat.path)) {
        return message.warning('请先完成会话任务、待发消息和未保存的分支');
      }
      set({ worktreeBusy: true });
      try {
        const repo = await client.workspace.repository(chat.cwd);
        if (!repo || repo.unborn) throw new Error('当前目录没有可用于创建工作树的提交');
        if (chat.tab) {
          await client.host.closeTab(chat.id);
          change(chat.id, { tab: undefined, jobs: undefined, services: undefined, advisors: undefined });
        }
        const result = await client.workspace.createWorktree(chat.cwd, {
          base: repo.head, head: repo.head, branch, sessionPath: chat.path,
        }, []);
        if (!result.sessionPath) throw new Error('未收到迁移后的会话路径');
        const owner = ownerOf(chat.cwd, chat.projectCwd);
        // 侧栏按老项目归集工作树会话，不新建独立工作树项目，也不产生孤儿会话中间帧。
        set(state => ({
          projects: add(owner),
          worktreeParents: { ...state.worktreeParents, [result.cwd]: owner.cwd },
          chats: state.chats.map(row => row.id === chat.id ? {
            ...row, cwd: result.cwd, name: owner.name, projectCwd: owner.cwd, path: result.sessionPath,
            draft: { ...row.draft, text: '', files: [], imageAnchors: undefined, selection: undefined },
          } : row),
        }));
        set({ prefs: await client.prefs.get() });
        notify('success', `已迁移至工作树 ${result.branch}`);
        if (result.warning) message.warning(result.warning);
        if (get().project.cwd) await refresh(get().project);
      } catch (error) { notify('error', (error as Error).message); }
      finally { set({ worktreeBusy: false }); }
    },
    async removeWorktree(tree) {
      const state = get();
      if (state.worktreeBusy || !tree.managed) return false;
      if (drafts.has(tree.cwd) || state.chats.some(c => c.cwd === tree.cwd)) {
        notify('warning', '该工作树仍有会话或未发送的草稿');
        return false;
      }
      set({ worktreeBusy: true });
      try {
        await client.workspace.removeWorktree(state.project.cwd, tree.cwd, tree.name);
        const nextParents = { ...get().worktreeParents };
        delete nextParents[tree.cwd];
        set({ projects: get().projects.filter(p => p.cwd !== tree.cwd), worktreeParents: nextParents, prefs: await client.prefs.get() });
        await refresh(state.project);
        notify('success', '已移除工作树，分支和历史保留');
        return true;
      } catch (error) {
        notify('error', (error as Error).message);
        return false;
      } finally { set({ worktreeBusy: false }); }
    },
  };
  return { actions, firstSend };
}
