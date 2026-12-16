/** 复用锁定 SDK 的 Git 工作树后端，从精确本地引用创建而不切换源目录。 */
import { realpath } from 'node:fs/promises';
import { relative } from 'node:path';
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings';
import { defaultSessionWorktreeBranch } from '@oh-my-pi/pi-coding-agent/session/session-worktree';
import { cfgWorktreeBase, cfgWorktreeCleanSource } from '@oh-my-pi/pi-coding-agent/task/settings';
import { gitWorktree } from '@oh-my-pi/pi-coding-agent/worktree/git';
import * as vcs from '@oh-my-pi/pi-natives/vcs';
import { setWorktreesDir } from '@oh-my-pi/pi-utils';
import type { WorktreeRequest, WorktreeResult } from '@omp-bot/protocol';
import { cleanConfirmedWorktreeSource, snapshotWorktreeChanges, worktreeChangesCopied } from './worktree-create-clean.ts';
import { readWorktreeGit } from './worktree-create-git.ts';
import { checkCreatedWorktree, checkWorktreeDestination, matchesWorktreeRoot } from './worktree-create-path.ts';
import { checkWorktreeSession, moveWorktreeSession } from './worktree-move.ts';

async function validateBranch(cwd: string, branch: string): Promise<void> {
  if (branch.includes('\0') || branch.startsWith('-') || branch === 'HEAD'
    || await readWorktreeGit(cwd, 'check-ref-format', `refs/heads/${branch}`) === undefined) {
    throw new Error('请输入有效的本地分支名');
  }
}

async function availableBranch(cwd: string, requested: string | undefined): Promise<string> {
  const base = requested ?? defaultSessionWorktreeBranch();
  if (requested !== undefined) await validateBranch(cwd, requested);
  const refs = await readWorktreeGit(cwd, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads');
  if (refs === undefined) throw new Error('无法读取当前仓库的本地分支');
  const comparable = process.platform === 'win32' ? (name: string) => name.toLowerCase() : (name: string) => name;
  const branches = refs.split('\n').filter(Boolean).map(comparable);
  const name = comparable(base);
  if (branches.some(existing => name.startsWith(`${existing}/`) || (requested && existing.startsWith(`${name}/`)))) {
    throw new Error('新工作树分支与已有分支的命名层级冲突，请使用其他分支名');
  }
  for (let suffix = 1; ; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`;
    const key = comparable(candidate);
    if (!branches.some(existing => existing === key || existing.startsWith(`${key}/`))) return candidate;
    if (requested) throw new Error('新工作树分支已存在，请使用其他分支名');
  }
}

/** 在一次性 Worker 中执行 SDK 创建、会话迁移和工作树检出钩子。 */
export async function createWorktree(
  cwd: string, agentDir: string, request: WorktreeRequest, confirmClean: () => Promise<boolean>, closeInput: () => void,
): Promise<WorktreeResult> {
  const source = await realpath(cwd).catch(() => { throw new Error('当前工作目录已不存在或无法访问'); });
  const repository = vcs.git(source);
  if (!repository) throw new Error('当前目录不是 Git 工作区');
  if (relative(repository.info().repoRoot, source)) throw new Error('请先将 Git 工作树根目录作为授权项目打开');
  if (!await matchesWorktreeRoot(source)) throw new Error('Git 配置的工作目录不一致，不能创建工作树');
  const settings = await Settings.loadReadOnly({ cwd: source, agentDir }).catch(() => {
    throw new Error('无法读取工作树设置，请检查全局与项目配置');
  });
  setWorktreesDir(cfgWorktreeBase.get(settings)?.trim() || undefined);
  const initial = await repository.head();
  if (!initial.commit) throw new Error('当前 Git 仓库没有提交，无法创建工作树');
  const head = initial.branch || (await readWorktreeGit(source, 'rev-parse', '--short', 'HEAD'))?.trimEnd();
  if (request.head !== head) throw new Error('当前检出已变化，请重新选择工作树分支');
  if (await repository.operationKind()) throw new Error('当前 Git 操作尚未完成，请先解决冲突或结束操作');

  const keptChanges = request.base === head;
  if (!keptChanges) await validateBranch(source, request.base);
  if (request.sessionPath && !keptChanges) throw new Error('会话只能从当前检出的 Git 分支迁移');
  const session = request.sessionPath ? await checkWorktreeSession(agentDir, request.sessionPath, source) : undefined;
  const branch = await availableBranch(source, request.branch);
  const destinationRoot = await checkWorktreeDestination(repository, branch);
  const warnings: string[] = [];
  const before = keptChanges && cfgWorktreeCleanSource.get(settings)
    ? await snapshotWorktreeChanges(source).catch(() => {
      warnings.push('无法完整核对源目录改动，已保留源目录');
      return undefined;
    })
    : undefined;
  const baseCommit = keptChanges ? initial.commit
    : (await readWorktreeGit(source, 'show-ref', '--verify', '--hash', `refs/heads/${request.base}`))?.trimEnd();
  if (!baseCommit) throw new Error('所选本地分支不存在或已变化，请重新选择');
  const sourceStillCurrent = async () => {
    try {
      const current = await repository.head();
      return current.branch === initial.branch && current.commit === initial.commit
        && !await repository.operationKind() && await matchesWorktreeRoot(source);
    } catch {
      return false;
    }
  };
  if (!await sourceStillCurrent()) throw new Error('当前检出已变化，请重新选择工作树分支');
  const worktree = await gitWorktree.create({ repository, settings: keptChanges ? settings : settings.overlay({ 'worktree.clone': false }),
    branch, sourceCwd: source, baseCommit, keptChanges, session: session?.id }).catch(() => {
    throw new Error('Git 无法创建工作树，请检查分支、目录和文件权限；若分支已创建，它会被保留');
  });
  const target = checkCreatedWorktree(repository, destinationRoot, worktree.path);
  const targetStillCurrent = async () => {
    try {
      const current = await target.head();
      return current.branch === branch && current.commit === baseCommit && await matchesWorktreeRoot(worktree.path);
    } catch {
      return false;
    }
  };
  if (!await targetStillCurrent()) throw new Error('Git 返回了意外的分支或提交，未迁移会话或清理源目录');
  const result: WorktreeResult = { cwd: worktree.path, branch };
  if (session) result.sessionPath = await moveWorktreeSession(agentDir, session.path, source, worktree.path);
  let approved = false;
  if (before) {
    if (await sourceStillCurrent() && await worktreeChangesCopied(source, worktree.path, before)) {
      approved = await confirmClean().catch(() => false);
    } else warnings.push('改动已变化或没有完整副本，已保留源目录');
  }
  // 原生钩子通过 Bun Shell 运行，必须先隔离私有协议管道，避免读取主进程接下来的消息。
  closeInput();
  try {
    const hook = await vcs.runPostCheckoutHook(worktree.path, worktree.baseCommit);
    if (hook.exitCode !== 0) warnings.push(`已创建工作树，但 post-checkout 钩子退出码为 ${hook.exitCode}`);
  } catch {
    warnings.push('已创建工作树，但无法运行 post-checkout 钩子');
  }
  if (before && approved) {
    const warning = await cleanConfirmedWorktreeSource(repository, worktree.path, before,
      async () => await targetStillCurrent() && await sourceStillCurrent());
    if (warning) warnings.push(warning);
  }
  if (warnings.length) result.warning = warnings.join('；');
  return result;
}
