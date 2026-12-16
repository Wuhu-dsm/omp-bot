/** 源目录清理必须有完整的改动副本和对当前快照的明确同意。 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { VcsGitRepo } from '@oh-my-pi/pi-natives';
import { readWorktreeGit } from './worktree-create-git.ts';

/** Git 可核对的待迁移改动；空目录不属于快照，也不属于清理范围。 */
interface WorktreeChanges {
  /** 提交、索引、状态及更改文件内容的摘要。 */
  fingerprint: string;
  /** 从源码目录复制成功、可单独清理的未跟踪文件。 */
  untracked: string[];
}

function hasAncestor(path: string, paths: ReadonlySet<string>): boolean {
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (paths.has(path.slice(0, end))) return true;
  }
  return false;
}

async function hashFile(cwd: string, path: string): Promise<string> {
  const fullPath = join(cwd, path);
  const st = await lstat(fullPath).catch(error => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return undefined;
  });
  if (!st) return 'absent';
  if (st.isSymbolicLink()) return `link:${await readlink(fullPath)}`;
  if (!st.isFile()) throw new Error('改动包含不能安全核对的文件');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(fullPath)) hash.update(chunk);
  return `${st.mode & 0o111}:${hash.digest('hex')}`;
}

/** 创建前及确认前后对比提交、Git 索引、状态与文件内容，而不以大小或时间戳推断。 */
export async function snapshotWorktreeChanges(cwd: string): Promise<WorktreeChanges | undefined> {
  const status = await readWorktreeGit(cwd, 'status', '--porcelain=v1', '-z', '--no-renames',
    '--ignore-submodules=none', '--untracked-files=all', '--ignored=matching');
  if (status === undefined) throw new Error('无法读取工作树状态');
  const files = status.slice(0, -1).split('\0').filter(Boolean);
  const changed = files.filter(entry => !entry.startsWith('!! ')).sort();
  if (!changed.length) return undefined;
  const [index, head] = await Promise.all([
    readWorktreeGit(cwd, 'ls-files', '-v', '--stage', '-z'),
    readWorktreeGit(cwd, 'rev-parse', '--verify', 'HEAD'),
  ]);
  // 文件标记、子模块与嵌套仓库可能隐藏 Git 状态没有报告的改动。
  if (index === undefined || !head || /(?:^|\0)(?:[a-zS] |. 160000 )/.test(index)
    || changed.some(entry => entry.endsWith('/'))) {
    throw new Error('源目录包含不能安全核对的改动');
  }
  const tracked = new Set(changed.filter(entry => !entry.startsWith('?? ')).map(entry => entry.slice(3)));
  const trackedParents = new Set<string>();
  for (const path of tracked) {
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      trackedParents.add(path.slice(0, end));
    }
  }
  // 硬重置会覆盖挡在原受跟踪路径上的文件，即使该文件被 Git 忽略。
  for (const entry of files) {
    if (!entry.startsWith('!! ')) continue;
    const path = entry.slice(3).replace(/\/$/, '');
    if (trackedParents.has(path) || hasAncestor(path, tracked)) throw new Error('略过会覆盖忽略文件的源目录清理');
  }
  const fingerprint = createHash('sha256').update(head).update(index);
  for (const entry of changed) {
    fingerprint.update(entry).update('\0').update(await hashFile(cwd, entry.slice(3))).update('\0');
  }
  return { fingerprint: fingerprint.digest('hex'), untracked: changed.filter(entry => entry.startsWith('?? ')).map(entry => entry.slice(3)) };
}

/** 在显示清源确认前，先证明源和目标拥有相同且完整的改动。 */
export async function worktreeChangesCopied(source: string, target: string, before: WorktreeChanges): Promise<boolean> {
  try {
    // 最后读源目录，缩短从最后一次核对到清源之间的间隔。
    return (await snapshotWorktreeChanges(target))?.fingerprint === before.fingerprint
      && (await snapshotWorktreeChanges(source))?.fingerprint === before.fingerprint;
  } catch {
    return false;
  }
}

/** 收到同意且钩子结束后再核对一次，随后才允许 SDK 框架清源。 */
export async function cleanConfirmedWorktreeSource(
  repository: VcsGitRepo, target: string, before: WorktreeChanges, stillCurrent: () => Promise<boolean>,
): Promise<string | undefined> {
  if (!await worktreeChangesCopied(repository.info().repoRoot, target, before) || !await stillCurrent()) {
    return '改动已变化或没有完整副本，已保留源目录';
  }
  try {
    await repository.reset('hard', 'HEAD');
    // SDK 默认全量清理还会移除不可复制的空目录；只清理已验证过的确切文件。
    if (before.untracked.length) await repository.clean({ paths: before.untracked });
  } catch {
    return '已创建工作树，但清理源目录未完成；改动副本仍在新工作树';
  }
}

