/** 从 Git 注册表及双向链接校验工作树，不以分支名或目录位置认领。 */
import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
// 桌面可能从 Git hook 启动；Git 必须按指定目录发现仓库，而不是继承 hook 的检出或索引。
const repositoryOverrides = /^(?:GIT_DIR|GIT_COMMON_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_NAMESPACE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_CONFIG|GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CEILING_DIRECTORIES|GIT_PREFIX|GIT_QUARANTINE_PATH|GIT_IMPLICIT_WORK_TREE|GIT_SUPER_PREFIX|GIT_SHALLOW_FILE|GIT_GRAFT_FILE|GIT_NO_REPLACE_OBJECTS|GIT_REPLACE_REF_BASE)$/i;
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !repositoryOverrides.test(name)));

/** 固定参数调用本机 Git，不经过 shell、不运行监控命令。 */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execute('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd, env: gitEnv, windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/** Git 非强制移除会丢掉忽略文件及索引隐藏的改动，先显式拒绝这些状态。 */
export async function verifyClean(cwd: string): Promise<void> {
  const checked = (...args: string[]) => git(cwd, ...args).catch((error: unknown) => {
    throw new Error('无法检查工作树的本地内容，未移除工作树', { cause: error });
  });
  const index = await checked('ls-files', '-v', '--stage', '-z');
  if (/(?:^|\0). 160000 /.test(index)) throw new Error('工作树包含 Git 子模块，无法移除');
  if (/(?:^|\0)[a-zS] /.test(index)) throw new Error('工作树的索引可能隐藏文件改动，无法移除');
  const status = await checked('-c', 'core.untrackedCache=false', 'status', '--porcelain=v1', '-z', '--no-renames',
    '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none');
  if (/(?:^|\0)!! /.test(status)) throw new Error('工作树含有忽略文件，无法移除');
  if (/(?:^|\0)\?\? /.test(status)) throw new Error('工作树含有未跟踪文件，无法移除');
  if (status) throw new Error('工作树含有未提交的改动，无法移除');
}

interface Registration {
  /** Git HEAD 指向的完整引用，游离时为空。 */
  ref?: string;
  /** Git 已锁定或标记为可清理的记录。 */
  blocked: boolean;
}

interface Inventory {
  /** Git 公用管理目录的真实路径。 */
  common: string;
  /** 当前公用目录的文件系统身份。 */
  stamp: string;
  /** 同仓库检出，以 Git 登记的路径为键；重复登记不视为有效。 */
  trees: Map<string, Registration | null>;
}

/** 读取同一主仓库的检出，包括由另一棵已链接工作树发起的查询。 */
export async function inventory(cwd: string): Promise<Inventory> {
  const [commonPath, list] = await Promise.all([
    git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    git(cwd, 'worktree', 'list', '--porcelain', '-z'),
  ]).catch((error: unknown) => {
    throw new Error('无法核验 Git 工作树登记', { cause: error });
  });
  const common = await realpath(commonPath.replace(/\r?\n$/, ''));
  const trees = new Map<string, Registration | null>();
  for (const block of list.split('\0\0')) {
    const [worktree, ...fields] = block.split('\0');
    if (!worktree?.startsWith('worktree ')) continue;
    const folder = resolve(worktree.slice(9));
    trees.set(folder, trees.has(folder) ? null : {
      ref: fields.find(field => field.startsWith('branch '))?.slice(7),
      blocked: fields.some(field => /^(?:locked|prunable)(?: |$)/.test(field)),
    });
  }
  const stats = await lstat(common, { bigint: true });
  return { common, stamp: stamp(stats), trees };
}

function stamp(stats: { dev: bigint; ino: bigint; birthtimeNs: bigint }): string {
  return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`;
}

function linkedPath(directory: string, contents: string): string {
  return resolve(directory, contents.replace(/\r?\n$/, ''));
}

async function adminLink(directory: string, name: 'gitdir' | 'commondir'): Promise<string | undefined> {
  const file = join(directory, name);
  if ((await lstat(file)).isFile()) return linkedPath(directory, await readFile(file, 'utf8'));
}

/** 返回本次链接的持久身份；登记缺失、替换或非关联目录均没有身份。 */
export async function identity(repo: Inventory, cwd: string, branch: string): Promise<string | undefined> {
  if (!isAbsolute(cwd) || resolve(cwd) !== cwd) return;
  const registration = repo.trees.get(cwd);
  if (!registration || registration.ref !== `refs/heads/${branch}`) return;
  try {
    const marker = join(cwd, '.git');
    const [physical, folder, link] = await Promise.all([
      realpath(cwd), lstat(cwd, { bigint: true }), lstat(marker, { bigint: true }),
    ]);
    if (cwd !== physical || !folder.isDirectory() || !link.isFile()) return;
    const contents = await readFile(marker, 'utf8');
    if (!contents.startsWith('gitdir: ')) return;
    const admin = linkedPath(cwd, contents.slice(8));
    if (dirname(admin) !== join(repo.common, 'worktrees')) return;
    const [physicalAdmin, adminStats] = await Promise.all([realpath(admin), lstat(admin, { bigint: true })]);
    if (physicalAdmin !== admin || !adminStats.isDirectory()) return;
    const [backlink, common] = await Promise.all([adminLink(admin, 'gitdir'), adminLink(admin, 'commondir')]);
    if (backlink !== marker || common !== repo.common) return;
    return JSON.stringify([repo.common, repo.stamp, branch, admin, stamp(adminStats), stamp(folder), stamp(link)]);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ELOOP') {
      throw new Error('无法核验工作树的目录身份', { cause: error });
    }
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** 读取 .git 指针文件零子进程解析已链接工作树的主仓库根目录；普通仓库、子模块或非 Git 目录返回空。 */
export function linkedWorktreeParent(cwd: string): string | undefined {
  if (!cwd) return;
  const resolvedCwd = resolve(cwd);
  try {
    const marker = join(resolvedCwd, '.git');
    if (!lstatSync(marker).isFile()) return;
    const firstLine = readFileSync(marker, 'utf8').split(/\r?\n/, 1)[0];
    if (!firstLine?.startsWith('gitdir: ')) return;
    const admin = resolve(resolvedCwd, firstLine.slice(8).trim());
    const commonFile = join(admin, 'commondir');
    if (!lstatSync(commonFile).isFile()) return;
    const commonRaw = readFileSync(commonFile, 'utf8').split(/\r?\n/, 1)[0]?.trim();
    if (!commonRaw) return;
    const common = resolve(admin, commonRaw);
    if (!samePath(dirname(admin), join(common, 'worktrees'))) return;
    if (basename(common).toLowerCase() !== '.git') return;
    const parent = dirname(common);
    if (samePath(parent, resolvedCwd) || !statSync(parent).isDirectory()) return;
    return parent;
  } catch {
    return;
  }
}
