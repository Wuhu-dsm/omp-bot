/** 冷目录只投影允许公开的字段，不把模型配置或认证对象送入页面。 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { OfflineCatalog } from '@omp-bot/protocol';
import type { Repository } from '../shared/desktop';

const execute = promisify(execFile);

/** 桌面显式覆盖优先，否则只让 SDK 解析一次当前配置档。 */
export async function desktopDirectory(executable: string) {
  if (process.env.OMP_BOT_AGENT_DIR) return resolve(process.env.OMP_BOT_AGENT_DIR);
  const { stdout } = await execute(executable, ['--agent-directory'], { windowsHide: true, timeout: 30_000 });
  return resolve(JSON.parse(stdout));
}

/** 一次离线查询同时读取模型与项目词谱，不创建会话、Tab 或常驻内核。 */
export async function coldModels(executable: string, agentDir: string, cwd: string): Promise<OfflineCatalog> {
  const { stdout } = await execute(executable, ['--model-catalog', agentDir], {
    cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  return JSON.parse(stdout);
}

/** 只查询本地引用和已存在的工作树。不接收来自页面的命令或参数。 */
export async function repository(cwd: string): Promise<Repository | null> {
  if (!existsSync(join(cwd, '.git'))) return null;
  const git = async (...args: string[]) => (await execute('git', args, { cwd, windowsHide: true })).stdout.trim();
  const [branch, refs, list] = await Promise.all([
    git('branch', '--show-current'), git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads'),
    git('-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain', '-z'),
  ]);
  const head = branch || await git('rev-parse', '--short', 'HEAD');
  const branches = refs ? refs.split(/\r?\n/) : [];
  const trees = list.split('\0\0').flatMap(block => {
    const folder = /^worktree ([^\0]+)/.exec(block)?.[1];
    if (!folder || resolve(folder) === cwd || block.includes('\0prunable')) return [];
    return [{ name: /\0branch refs\/heads\/([^\0]+)/.exec(block)?.[1] || basename(folder), cwd: resolve(folder) }];
  });
  return { head, branches: [head, ...branches.filter(ref => ref !== head)], trees,
    ...branch && !branches.includes(branch) && { unborn: true } };
}
