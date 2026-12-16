/** 在原生 SDK 创建分支之前，确认工作树放置目录不会嵌入现有检出。 */
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { resolveAvailableWorktreePath } from '@oh-my-pi/pi-coding-agent/worktree/paths';
import type { VcsGitRepo } from '@oh-my-pi/pi-natives';
import { git } from '@oh-my-pi/pi-natives/vcs';
import { getWorktreeDir, getWorktreesDir, hashPath } from '@oh-my-pi/pi-utils';
import { readWorktreeGit } from './worktree-create-git.ts';

/** 防止 core.worktree 等配置使 Git 实际操作另一个未授权的目录。 */
export async function matchesWorktreeRoot(cwd: string): Promise<boolean> {
  try {
    const root = (await readWorktreeGit(cwd, 'rev-parse', '--show-toplevel'))?.replace(/\r?\n$/, '');
    return !!root && isAbsolute(root) && !relative(cwd, await realpath(root));
  } catch {
    return false;
  }
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function absoluteDirectory(path: string): Promise<string> {
  if (!await statIfPresent(path)) {
    const parent = dirname(path);
    if (parent === path) throw new Error('存放目录所在的磁盘不可用');
    return join(await absoluteDirectory(parent), basename(path));
  }
  const resolved = await realpath(path);
  if (!(await stat(resolved)).isDirectory()) throw new Error('不是目录');
  if (git(resolved)) throw new Error('位于 Git 检出中');
  return resolved;
}

function within(directory: string, target: string): boolean {
  const diff = relative(directory, target);
  return diff !== '..' && !diff.startsWith(`..${sep}`) && !isAbsolute(diff);
}

/** 检查 SDK 实际使用的根目录及候选位置，并返回规范化的受检根目录。 */
export async function checkWorktreeDestination(repository: VcsGitRepo, branch: string): Promise<string> {
  let root: string;
  try {
    root = await absoluteDirectory(getWorktreesDir());
  } catch {
    throw new Error('工作树存放目录不可用，且不能位于现有 Git 工作区内');
  }
  const registered = await repository.worktrees();
  if (registered.some(worktree => within(worktree.path, root))) throw new Error('工作树存放目录不能位于现有工作树内');
  // 与锁定 SDK 的 Git 后端使用同一选址规则；lstat 额外拦截 stat 看不到的失效链接。
  const slug = branch.replaceAll(/[^A-Za-z0-9._-]+/g, '-');
  const expected = getWorktreeDir(`${slug}-${hashPath(repository.primaryRoot())}`);
  try {
    const available = await resolveAvailableWorktreePath(expected, registered);
    if (await statIfPresent(available)) throw new Error('目标目录已被占用');
  } catch {
    throw new Error('工作树目标目录已被占用或不可访问，未创建分支');
  }
  return root;
}

/** 只接收 SDK 在受检根目录下登记的、同仓库的真实 Git 链接工作树。 */
export function checkCreatedWorktree(repository: VcsGitRepo, root: string, target: string): VcsGitRepo {
  const checkout = git(target);
  if (relative(root, dirname(target)) || !checkout?.linkedWorktree()
    || relative(repository.info().commonDir, checkout.info().commonDir)) {
    throw new Error('Git 返回了意外的工作树位置，未迁移会话或清理源目录');
  }
  return checkout;
}
