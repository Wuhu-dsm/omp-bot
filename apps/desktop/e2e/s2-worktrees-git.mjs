/** 所有夹具 Git 操作仅在 runCase 临时根内执行；以 Git 和 SDK 原始历史独立验证页面结果。 */
import { spawnSync } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { check } from './s2-profile.mjs';

export const sourceBranch = 'main';
export const otherBranch = 'topic';
export const foreignBranch = 'wt/foreign';
export const shared = '同名文件.txt';
export const staged = '暂存记录.txt';
export const untracked = '未跟踪记录.txt';
export const ignored = '隔离忽略.txt';
export const foreignPath = ctx => join(ctx.root, '外部工作树');
export const attachedName = ctx => `首发附件-${ctx.marks.attachment}.txt`;

/** 比较 Windows 实际绝对路径，不比较用户可重命名的项目标题。 */
export function samePath(actual, expected) {
  return typeof actual === 'string' && isAbsolute(actual) && relative(resolve(actual), resolve(expected)) === '';
}

/** 截断绝对路径、父级路径与相邻同名前缀。 */
export function withinRoot(root, path) {
  const local = relative(root, path);
  return isAbsolute(path) && !isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`);
}

/** 本机 Git 仅用于布置隔离输入与独立观测；不使用宿主的 Git 配置。 */
export function git(ctx, cwd, ...args) {
  check(withinRoot(ctx.root, cwd), 'Git 夹具路径越出隔离根');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const output = spawnSync('git', args, { cwd, windowsHide: true, encoding: 'utf8', timeout: 5000,
    env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(ctx.root, '夹具-gitconfig'), GIT_TERMINAL_PROMPT: '0' } });
  check(output.status === 0, `隔离 Git 操作失败：${args[0]}`);
  return output.stdout;
}

/** 解析 Git 的 NUL 分隔机器输出，保留路径空格、Unicode 和游离 HEAD。 */
export function parseWorktreeList(source) {
  if (!source) return [];
  return source.split('\0\0').filter(Boolean).map(record => {
    const [path, ...fields] = record.split('\0');
    const branch = fields.find(field => field.startsWith('branch refs/heads/'));
    return { cwd: path.slice('worktree '.length), branch: branch?.slice('branch refs/heads/'.length) };
  });
}

/** 每次从 Git 实时取登记，不依赖页面工作树缓存。 */
export function worktrees(ctx) {
  return parseWorktreeList(git(ctx, ctx.workspace, 'worktree', 'list', '--porcelain', '-z'))
    .map(tree => ({ ...tree, cwd: resolve(tree.cwd) }));
}

/** 以分支尖端和登记快照查验未写 Git，而非只比较数量。 */
export function gitSnapshot(ctx) {
  return {
    head: git(ctx, ctx.workspace, 'branch', '--show-current'),
    refs: git(ctx, ctx.workspace, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    trees: worktrees(ctx),
  };
}

/** 夹具默认显式走 linked Git 工作树，不继承机器安装的其他隔离后端。 */
export const settings = {
  isolation: { backend: 'rcopy' },
  worktree: { base: '~/omp-s2-worktrees', clone: false, cleanSource: false, onExit: 'keep' },
  tools: { approval: { read: 'prompt', write: 'prompt' } },
};

function init(ctx, cwd) {
  git(ctx, cwd, 'init', '--template=', '-b', sourceBranch);
  git(ctx, cwd, 'config', 'user.name', 'Worktree Fixture');
  git(ctx, cwd, 'config', 'user.email', 'worktree@example.test');
  git(ctx, cwd, 'config', 'core.autocrlf', 'false');
}

function commit(ctx, label) {
  git(ctx, ctx.workspace, 'add', '--all');
  git(ctx, ctx.workspace, 'commit', '-m', label);
}

/** 启动前构造不同本地分支；外部树故意使用 wt/ 前缀，不能据此前缀认领。 */
export async function prepareRepo(ctx, { foreign = false, changes = false } = {}) {
  const { workspace, marks } = ctx;
  init(ctx, workspace);
  await Promise.all([
    writeFile(join(workspace, '.gitignore'), `/${ignored}\n`),
    writeFile(join(workspace, shared), '主分支已提交内容\n'),
    writeFile(join(workspace, staged), '暂存文件基准\n'),
  ]);
  commit(ctx, '主分支');
  git(ctx, workspace, 'switch', '-c', otherBranch);
  await writeFile(join(workspace, shared), `${marks.topic ?? '对照分支已提交内容'}\n`);
  commit(ctx, '对照分支');
  git(ctx, workspace, 'switch', sourceBranch);
  if (foreign) git(ctx, workspace, 'worktree', 'add', '-b', foreignBranch, foreignPath(ctx), sourceBranch);
  if (changes) {
    await writeFile(join(workspace, staged), '暂存内容\n');
    git(ctx, workspace, 'add', '--', staged);
    await Promise.all([
      writeFile(join(workspace, staged), '未暂存内容\n'),
      writeFile(join(workspace, shared), `${marks.current}\n`),
      writeFile(join(workspace, untracked), '未跟踪内容\n'),
    ]);
  }
}

/** 最近一次 SDK 历史切片，路径和 cwd 均须来自真实落盘。 */
export async function journal(file) {
  const rows = (await readFile(file, 'utf8')).trimEnd().split(/\r?\n/).map(line => JSON.parse(line));
  // 19.6.1 可在会话头之前预留固定字节的标题槽。
  if (rows[0]?.type === 'title') rows.shift();
  check(rows[0]?.type === 'session' && rows[0].id, '未找到原生会话头');
  return rows;
}

/** 不跟随缺失路径，也不把权限拒绝误当作文件已移除。 */
export async function absent(path) {
  try { await stat(path); return false; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return true; }
}
