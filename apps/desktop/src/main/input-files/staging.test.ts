import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InputStaging, pruneStaleInputStaging } from './staging';

test('启动清理仅移除超龄非符号链接 omp-input-* 临时目录，单文件 remove 只删本暂存区内文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-staging-test-'));
  try {
    const stale = join(root, 'omp-input-old');
    const fresh = join(root, 'omp-input-new');
    const unrelated = join(root, 'other-dir');
    const external = join(root, 'external-target');
    const linked = join(root, 'omp-input-link');
    await Promise.all([mkdir(stale), mkdir(fresh), mkdir(unrelated), mkdir(external)]);
    await writeFile(join(external, 'keep.txt'), 'safe');
    const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await utimes(stale, oldDate, oldDate);
    await utimes(unrelated, oldDate, oldDate);
    await symlink(external, linked, 'junction');

    const removed = await pruneStaleInputStaging(root, 24 * 60 * 60 * 1000);
    expect(removed).toBe(1);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(join(external, 'keep.txt'))).toBe(true);

    const staging = new InputStaging(root);
    const saved = await staging.add('.txt', Buffer.from('hello'));
    expect(existsSync(saved)).toBe(true);
    // 越界文件不会被误删
    await staging.remove(join(external, 'keep.txt'));
    expect(existsSync(join(external, 'keep.txt'))).toBe(true);
    // 暂存目录内文件应被准确释放
    await staging.remove(saved);
    expect(existsSync(saved)).toBe(false);
    await staging.dispose();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
