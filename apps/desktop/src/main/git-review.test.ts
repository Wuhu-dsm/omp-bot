/** 验证主进程只读 Git 分支差异服务：非 Git 目录、未提交全状态、对比分支、二进制/超大降级与路径安全拦截。 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readGitFileDiff, readGitReviewSummary } from './git-review';
import { git } from './worktrees/git';

const tempDirs: string[] = [];

async function makeTemp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(process.env.TEMP || tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function initRepo(dir: string): Promise<void> {
  await git(dir, 'init', '-b', 'main');
  await git(dir, 'config', 'user.email', 'test@omp-bot.local');
  await git(dir, 'config', 'user.name', 'OMP Test');
  await git(dir, 'config', 'core.autocrlf', 'false');
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
  }
});

describe('git-review', () => {
  test('非 Git 目录返回 isRepo: false', async () => {
    const dir = await makeTemp('omp-nongit-');
    await writeFile(join(dir, 'plain.txt'), 'hello\n');
    const summary = await readGitReviewSummary(dir, 'uncommitted');
    expect(summary.isRepo).toBe(false);
    expect(summary.files).toEqual([]);
    expect(summary.totals).toEqual({ added: 0, removed: 0 });
  });

  test('尚无首个提交的仓库（unborn）正确统计暂存与未跟踪文件', async () => {
    const dir = await makeTemp('omp-unborn-');
    await initRepo(dir);
    await writeFile(join(dir, 'staged.ts'), 'export const a = 1;\nexport const b = 2;\n');
    await git(dir, 'add', 'staged.ts');
    await writeFile(join(dir, 'untracked.txt'), 'line1\nline2\nline3\n');

    const summary = await readGitReviewSummary(dir, 'uncommitted');
    expect(summary.isRepo).toBe(true);
    expect(summary.unborn).toBe(true);
    expect(summary.files).toMatchObject([
      { path: 'staged.ts', status: 'added', staging: 'staged', added: 2, removed: 0 },
      { path: 'untracked.txt', status: 'untracked', staging: 'untracked', added: 3, removed: 0 },
    ]);
    expect(summary.totals).toEqual({ added: 5, removed: 0 });

    const detail = await readGitFileDiff(dir, 'staged.ts', 'uncommitted');
    expect(detail).toMatchObject({ path: 'staged.ts', status: 'added', before: '', text: 'export const a = 1;\nexport const b = 2;\n' });
  });

  test('uncommitted 模式完整识别暂存、部分暂存、未暂存、新增、删除、重命名、二进制与超大文件', async () => {
    const dir = await makeTemp('omp-uncommitted-');
    await initRepo(dir);
    await writeFile(join(dir, 'keep.ts'), 'one\ntwo\n');
    await writeFile(join(dir, 'partial.ts'), 'a\nb\n');
    await writeFile(join(dir, 'remove-me.txt'), 'bye1\nbye2\n');
    await writeFile(join(dir, 'old-name.ts'), 'export const moved = 1;\nexport const stable = 2;\n');
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-m', 'init');

    // 已暂存修改
    await writeFile(join(dir, 'keep.ts'), 'one\ntwo\nthree\n');
    await git(dir, 'add', 'keep.ts');
    // 部分暂存（MM）
    // 暂存区的临时行被工作区撤回，不能分别累加两个差异。
    await writeFile(join(dir, 'partial.ts'), 'a\nb-staged\n暂存临时行\n');
    await git(dir, 'add', 'partial.ts');
    await writeFile(join(dir, 'partial.ts'), 'a\nb-staged\nc-work\n');
    // 已删除
    await unlink(join(dir, 'remove-me.txt'));
    // 已暂存重命名
    await git(dir, 'mv', 'old-name.ts', 'new-name.ts');
    // 未跟踪普通文本 + 二进制 + 超大文件（>512 KiB）
    await writeFile(join(dir, 'brand-new.ts'), 'hello\nworld\n');
    await writeFile(join(dir, 'icon.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
    await writeFile(join(dir, 'huge.txt'), 'a'.repeat(530 * 1024));

    const summary = await readGitReviewSummary(dir, 'uncommitted');
    expect(summary.isRepo).toBe(true);
    expect(summary.head).toBe('main');
    const byPath = new Map(summary.files.map(f => [f.path, f]));
    expect(byPath.get('keep.ts')).toMatchObject({ status: 'modified', staging: 'staged', added: 1, removed: 0 });
    expect(byPath.get('partial.ts')).toMatchObject({ status: 'modified', staging: 'partial', added: 2, removed: 1 });
    expect(byPath.get('remove-me.txt')).toMatchObject({ status: 'deleted', staging: 'unstaged', added: 0, removed: 2 });
    expect(byPath.get('new-name.ts')).toMatchObject({ status: 'renamed', oldPath: 'old-name.ts', staging: 'staged', added: 0, removed: 0 });
    expect(byPath.get('brand-new.ts')).toMatchObject({ status: 'untracked', staging: 'untracked', added: 2, removed: 0 });
    expect(byPath.get('icon.bin')).toMatchObject({ status: 'untracked', binary: true });

    expect(await readGitFileDiff(dir, 'icon.bin', 'uncommitted')).toMatchObject({ path: 'icon.bin', reason: 'binary' });
    expect(await readGitFileDiff(dir, 'huge.txt', 'uncommitted')).toMatchObject({ path: 'huge.txt', reason: 'too_large' });
    expect(await readGitFileDiff(dir, 'remove-me.txt', 'uncommitted')).toMatchObject({
      path: 'remove-me.txt', status: 'deleted', before: 'bye1\nbye2\n', text: '',
    });
    expect(await readGitFileDiff(dir, 'new-name.ts', 'uncommitted', undefined, 'old-name.ts')).toMatchObject({
      path: 'new-name.ts', oldPath: 'old-name.ts', status: 'renamed',
    });
  });

  test('branch 模式基于 merge-base 包含分支已提交改动与当前未提交改动', async () => {
    const dir = await makeTemp('omp-branch-');
    await initRepo(dir);
    await writeFile(join(dir, 'app.ts'), 'export const v = 1;\n');
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-m', 'base');

    await git(dir, 'checkout', '-b', 'feat/review');
    await writeFile(join(dir, 'app.ts'), 'export const v = 2;\nexport const feat = true;\n');
    await git(dir, 'add', 'app.ts');
    await git(dir, 'commit', '-m', 'feat commit');
    await writeFile(join(dir, 'wip.ts'), 'export const wip = 1;\n');

    const uncommitted = await readGitReviewSummary(dir, 'uncommitted');
    expect(uncommitted.files.map(f => f.path)).toEqual(['wip.ts']);

    const branch = await readGitReviewSummary(dir, 'branch', 'main');
    expect(branch.baseRef).toBe('main');
    expect(branch.baseCandidates).toContain('main');
    expect(branch.files.map(f => f.path)).toEqual(['app.ts', 'wip.ts']);
    expect(branch.totals).toEqual({ added: 3, removed: 1 });

    const detail = await readGitFileDiff(dir, 'app.ts', 'branch', 'main');
    expect(detail).toMatchObject({
      path: 'app.ts',
      status: 'modified',
      before: 'export const v = 1;\n',
      text: 'export const v = 2;\nexport const feat = true;\n',
    });
  });

  test('严格拒绝路径穿越、选项注入、绝对路径与越界符号链接', async () => {
    const outer = await makeTemp('omp-sec-outer-');
    const repo = join(outer, 'repo');
    await mkdir(repo);
    await writeFile(join(outer, 'secret.txt'), 'TOP_SECRET\n');
    await initRepo(repo);
    await writeFile(join(repo, 'ok.txt'), 'ok\n');
    await git(repo, 'add', 'ok.txt');
    await git(repo, 'commit', '-m', 'init');

    await expect(readGitFileDiff(repo, '../secret.txt', 'uncommitted')).rejects.toThrow();
    await expect(readGitFileDiff(repo, '--option', 'uncommitted')).rejects.toThrow();
    await expect(readGitFileDiff(repo, '/etc/passwd', 'uncommitted')).rejects.toThrow();
    await expect(readGitFileDiff(repo, 'a\u0000b', 'uncommitted')).rejects.toThrow();

    let symlinkCreated = false;
    try {
      await symlink(join(outer, 'secret.txt'), join(repo, 'escape-link.txt'));
      symlinkCreated = true;
    } catch {
      // Windows 未开启开发者模式时跳过符号链接创建。
    }
    if (symlinkCreated) {
      await expect(readGitFileDiff(repo, 'escape-link.txt', 'uncommitted')).rejects.toThrow();
    }
  });

  test('读取明细跟随仓内目录链接，并在读取前拒绝指向仓外的目录链接', async () => {
    const root = await makeTemp('omp-git-directory-link-');
    const repo = join(root, 'repo');
    const inner = join(repo, 'inner');
    const outer = join(root, 'outer');
    await mkdir(inner, { recursive: true });
    await mkdir(outer);
    await initRepo(repo);
    await writeFile(join(inner, 'note.txt'), '仓内内容\n');
    await writeFile(join(outer, 'note.txt'), '独立目录内容\n');
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(inner, join(repo, 'inner-link'), type);
    await symlink(outer, join(repo, 'outer-link'), type);
    expect(await readGitFileDiff(repo, 'inner-link/note.txt')).toMatchObject({ text: '仓内内容\n' });
    await expect(readGitFileDiff(repo, 'outer-link/note.txt')).rejects.toThrow('符号链接越出仓库范围');
  });
});
