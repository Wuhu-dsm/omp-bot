/** 在真实临时仓库验证桌面工作树的归属和删除契约。 */
import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repository } from '../../shared/desktop';
import { Worktrees } from '../worktrees';
import { linkedWorktreeParent } from './git';

function git(cwd: string, ...args: string[]): string {
  const { exitCode, stdout, stderr } = Bun.spawnSync(['git', ...args], { cwd, stderr: 'pipe' });
  if (exitCode !== 0) throw new Error(stderr.toString());
  return stdout.toString().trim();
}

async function fixture(run: (root: string, source: string, data: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omp-worktree-safety-')));
  try {
    const source = join(root, 'source');
    const data = join(root, 'desktop');
    await mkdir(source);
    git(source, 'init', '--template=', '--initial-branch=main');
    git(source, 'config', 'core.autocrlf', 'false');
    await writeFile(join(source, 'tracked.txt'), 'baseline\n');
    await writeFile(join(source, '.gitignore'), '*.local\n');
    git(source, 'add', '.');
    git(source, '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-m', 'baseline');
    await run(root, source, data);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function add(source: string, cwd: string, branch: string) {
  git(source, 'worktree', 'add', '-b', branch, '--', cwd);
  return { cwd, branch };
}

function repository(...trees: { cwd: string; branch: string }[]): Repository {
  return { head: 'main', branches: ['main'], trees: trees.map(({ cwd, branch }) => ({ cwd, name: branch })) };
}

test('重开桌面后允许从同仓库的另一棵树移除本应用创建的工作树，保留分支', () => fixture(async (root, source, data) => {
  const created = add(source, join(root, 'created'), 'wt/created');
  const external = add(source, join(root, 'external'), 'wt/external');
  await new Worktrees(data, async () => false).remember(source, created);

  const reopened = new Worktrees(data, async () => false);
  const listed = await reopened.describe(source, repository(created, external));
  expect(listed.trees.filter(tree => tree.managed).map(tree => tree.cwd)).toEqual([created.cwd]);
  git(created.cwd, '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'worktree commit');
  const commit = git(created.cwd, 'rev-parse', 'HEAD');
  await reopened.remove(external.cwd, created.cwd, created.branch);
  await expect(realpath(created.cwd)).rejects.toHaveProperty('code', 'ENOENT');
  expect(git(source, 'show-ref', '--verify', '--hash', `refs/heads/${created.branch}`)).toBe(commit);
  expect(git(external.cwd, 'branch', '--show-current')).toBe(external.branch);
  expect(git(source, 'branch', '--show-current')).toBe('main');
}));

test('移除时拒绝忽略文件、未跟踪文件、已暂存和未暂存改动', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'safe'), 'wt/safe');
  const manager = new Worktrees(data, async () => false);
  await manager.remember(source, tree);
  const cases = [
    { filename: 'private.local', text: 'ignored', error: '忽略文件' },
    { filename: 'untracked.txt', text: 'untracked', error: '未跟踪文件' },
    { filename: 'tracked.txt', text: 'changed', error: '未提交的改动' },
    { filename: 'tracked.txt', text: 'staged', error: '未提交的改动', stage: true },
  ];
  for (const { filename, text, error, stage } of cases) {
    const path = join(tree.cwd, filename);
    await writeFile(path, text);
    if (stage) git(tree.cwd, 'add', '--', filename);
    await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow(error);
    expect(await readFile(path, 'utf8')).toBe(text);
    if (filename === 'tracked.txt') {
      git(tree.cwd, 'restore', '--source=HEAD', '--staged', '--worktree', '--', filename);
    } else {
      await rm(path);
    }
  }
  await manager.remove(source, tree.cwd, tree.branch);
  await expect(realpath(tree.cwd)).rejects.toHaveProperty('code', 'ENOENT');
}));

test('每次移除复核目标目录的会话占用，即使之前可以管理', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'busy'), 'wt/busy');
  let busyDirectory: string | undefined;
  const manager = new Worktrees(data, async cwd => cwd === busyDirectory);
  await manager.remember(source, tree);
  expect((await manager.describe(source, repository(tree))).trees[0]?.managed).toBe(true);
  busyDirectory = tree.cwd;
  await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow('仍有会话占用');
  expect(await readFile(join(tree.cwd, 'tracked.txt'), 'utf8')).toBe('baseline\n');
  busyDirectory = undefined;
  await manager.remove(source, tree.cwd, tree.branch);
  await expect(realpath(tree.cwd)).rejects.toHaveProperty('code', 'ENOENT');
}));

test('占用复核期间原树被同路径、同分支的新树替换时，不移除替换树', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'reused'), 'wt/reused');
  const manager = new Worktrees(data, async () => {
    git(source, 'worktree', 'remove', '--', tree.cwd);
    git(source, 'worktree', 'add', '--', tree.cwd, tree.branch);
    return false;
  });
  await manager.remember(source, tree);
  await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow('身份已变化');
  expect((await manager.describe(source, repository(tree))).trees[0]?.managed).not.toBe(true);
  expect(await readFile(join(tree.cwd, 'tracked.txt'), 'utf8')).toBe('baseline\n');
}));

test('拒绝 Git 状态会隐藏改动的索引标记', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'hidden'), 'wt/hidden');
  const manager = new Worktrees(data, async () => false);
  await manager.remember(source, tree);
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    git(tree.cwd, 'update-index', `--${flag}`, '--', 'tracked.txt');
    await writeFile(join(tree.cwd, 'tracked.txt'), 'Git status 看不到的改动\n');
    await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow('隐藏文件改动');
    expect(await readFile(join(tree.cwd, 'tracked.txt'), 'utf8')).toBe('Git status 看不到的改动\n');
    git(tree.cwd, 'update-index', `--no-${flag}`, '--', 'tracked.txt');
    git(tree.cwd, 'restore', '--worktree', '--', 'tracked.txt');
  }
}));

test('即使子模块未初始化且状态干净，也不移除包含子模块的工作树', () => fixture(async (root, source, data) => {
  const head = git(source, 'rev-parse', 'HEAD');
  git(source, 'update-index', '--add', '--cacheinfo', `160000,${head},embedded`);
  git(source, '-c', 'user.name=Worktree Test', '-c', 'user.email=worktree@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-m', 'gitlink');
  const tree = add(source, join(root, 'module'), 'wt/module');
  const manager = new Worktrees(data, async () => false);
  await manager.remember(source, tree);
  await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow('包含 Git 子模块');
  expect(git(tree.cwd, 'branch', '--show-current')).toBe(tree.branch);
}));

test('拒绝外部工作树、伪造分支、不同仓库和当前检出', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'owned'), 'wt/owned');
  const external = add(source, join(root, 'external'), 'wt/external');
  const other = join(root, 'other');
  await mkdir(other);
  git(other, 'init', '--template=');
  const manager = new Worktrees(data, async () => false);
  await expect(manager.remember(source, { cwd: source, branch: 'main' })).rejects.toThrow('身份已变化');
  await expect(manager.remember(source, { ...tree, branch: external.branch })).rejects.toThrow('身份已变化');
  await manager.remember(source, tree);
  await expect(manager.remove(source, external.cwd, external.branch)).rejects.toThrow('不是本应用创建');
  await expect(manager.remove(source, tree.cwd, external.branch)).rejects.toThrow('身份已变化');
  await expect(manager.remove(other, tree.cwd, tree.branch)).rejects.toThrow('身份已变化');
  await expect(manager.remove(tree.cwd, tree.cwd, tree.branch)).rejects.toThrow('当前项目所在');
  git(tree.cwd, 'branch', '-m', 'wt/renamed');
  expect((await manager.describe(source, repository({ ...tree, branch: 'wt/renamed' }))).trees[0]?.managed).not.toBe(true);
  await expect(manager.remove(source, tree.cwd, 'wt/renamed')).rejects.toThrow('身份已变化');
  expect(await readFile(join(external.cwd, 'tracked.txt'), 'utf8')).toBe('baseline\n');
  expect(await readFile(join(tree.cwd, 'tracked.txt'), 'utf8')).toBe('baseline\n');
}));

test('拒绝公用 Git 管理目录已被改指向另一仓库的检出', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'redirected'), 'wt/redirected');
  const manager = new Worktrees(data, async () => false);
  await manager.remember(source, tree);
  const admin = git(tree.cwd, 'rev-parse', '--absolute-git-dir');
  const other = join(root, 'other');
  git(root, 'clone', '--local', '--', source, other);
  const common = join(admin, 'commondir');
  const original = await readFile(common);
  try {
    await writeFile(common, `${join(other, '.git')}\n`);
    expect((await manager.describe(source, repository(tree))).trees[0]?.managed).not.toBe(true);
    await expect(manager.remove(source, tree.cwd, tree.branch)).rejects.toThrow('身份已变化');
    expect(await readFile(join(tree.cwd, 'tracked.txt'), 'utf8')).toBe('baseline\n');
  } finally {
    await writeFile(common, original);
  }
}));

test('通过 .git 指针文件零子进程解析已链接工作树的主仓库根目录，主仓库与普通目录返回空', () => fixture(async (root, source, data) => {
  const tree = add(source, join(root, 'linked'), 'wt/linked');
  const plain = join(root, 'plain');
  await mkdir(plain);
  expect(linkedWorktreeParent(tree.cwd)).toBe(source);
  expect(linkedWorktreeParent(source)).toBeUndefined();
  expect(linkedWorktreeParent(plain)).toBeUndefined();

  const manager = new Worktrees(data, async () => false);
  await manager.remember(source, tree);
  expect(manager.parentOf(tree.cwd)).toBe(source);
  await rm(join(tree.cwd, '.git'));
  expect(linkedWorktreeParent(tree.cwd)).toBeUndefined();
  expect(manager.parentOf(tree.cwd)).toBe(source);
}));
