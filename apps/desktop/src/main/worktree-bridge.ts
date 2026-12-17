/** 将新建、原生会话迁移和删除收口到同一个窗口的目录授权与会话索引。 */
import { resolve } from 'node:path';
import type { HostControlFacade } from '@omp-bot/host-core';
import type { WorktreeRequest } from '@omp-bot/protocol';
import type { Desktop } from '../shared/desktop';
import type { openPreferences } from './preferences';
import type { runWorktree } from './worktree-worker';
import { repository } from './catalog';
import { Worktrees } from './worktrees';
import { containsWorkspace, movedPreferences, WorktreeOperations } from './worktree-access';

interface Context {
  /** 独立的桌面数据根目录。 */ dataDir: string;
  /** 通过宿主读取热、冷全部会话。 */ host: HostControlFacade;
  /** 原窗口的项目列表。 */ directories: Set<string>;
  /** 主进程已知的会话及实际归属。 */ sessions: Map<string, { /** 目录。 */ cwd: string; /** 原生会话标识。 */ sessionId?: string }>;
  /** 仅允许已授权路径。 */ checkedDirectory(cwd: string): string;
  /** 仅转交首发选取的文件票据。 */ moveDraft(source: string, target: string, ids: readonly string[]): void;
  /** 原生设置。 */ prefs: ReturnType<typeof openPreferences>;
  /** 只执行随应用分发的工作树内核。 */ run(cwd: string, request: WorktreeRequest): ReturnType<typeof runWorktree>;
}

/** 在 Git 复核与删除之间禁止登记新会话；名称、路径均不能作为创建归属的唯一依据。 */
export function worktreeBridge(ctx: Context) {
  const { host, directories, sessions, checkedDirectory, prefs } = ctx;
  const operations = new WorktreeOperations();
  const managed = new Worktrees(ctx.dataDir, async target => {
    const uses = (row: { cwd: string }) => containsWorkspace(target, row.cwd);
    return containsWorkspace(target, process.cwd()) || host.listTabs().some(uses) ||
      (await host.listColdSessions({ limit: 0 })).some(uses);
  });
  const actions: Pick<Desktop['workspace'], 'repository' | 'createWorktree' | 'removeWorktree'> = {
    async repository(cwd) {
      const source = checkedDirectory(cwd);
      const repo = await repository(source);
      if (!repo) return null;
      for (const tree of repo.trees) directories.add(tree.cwd);
      return managed.describe(source, repo);
    },
    async createWorktree(cwd, { base, head, branch, sessionPath }, ids) {
      const source = checkedDirectory(cwd);
      return operations.run(source, async () => {
        const entry = sessionPath && sessions.get(sessionPath);
        if (sessionPath && (!entry || entry.cwd !== source || ids.length ||
          host.listTabs().some(tab => tab.sessionPath === sessionPath))) throw new Error('原会话正在使用或归属已变化');
        const result = await ctx.run(source, { base, head, branch, sessionPath });
        const target = resolve(result.cwd);
        directories.add(target);
        if (sessionPath && entry && result.sessionPath) {
          sessions.delete(sessionPath);
          sessions.set(result.sessionPath, { ...entry, cwd: target });
          prefs.save(movedPreferences(prefs.current, sessionPath, result.sessionPath));
        } else if (ids.length) ctx.moveDraft(source, target, ids);
        try { await managed.remember(source, result); }
        catch {
          // SDK 的提交已经成立，登记失败不能使用户重新发送或把迁移后的会话写回旧目录。
          result.warning = [result.warning, '未能登记工作树归属，不能在应用内清理该目录。'].filter(Boolean).join(' ');
        }
        return { ...result, cwd: target };
      });
    },
    async removeWorktree(cwd, target, branch) {
      const source = checkedDirectory(cwd);
      const path = checkedDirectory(target);
      await operations.run(path, async () => {
        await managed.remove(source, path, branch);
        const retained = (folder: string) => !containsWorkspace(path, folder);
        for (const directory of directories) if (!retained(directory)) directories.delete(directory);
        const recent = prefs.current.recentProject;
        prefs.save({ workspaces: prefs.current.workspaces.filter(retained),
          ...recent && !retained(recent) && { recentProject: source } });
      });
    },
  };
  return { actions, operations, parentOf: (cwd: string) => managed.parentOf(cwd) };
}
