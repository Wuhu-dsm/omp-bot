import { mkdir, mkdtemp, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'bun:test';
import { listWorkspace, readWorkspaceText } from './workspace-browse';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

test('只列出工作区内部，拒绝越界并跳过符号链接', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-browse-'));
  roots.push(root);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', '说明.txt'), '你好');
  await writeFile(join(root, 'readme.md'), 'root');
  await symlink(root, join(root, 'loop')).catch(() => undefined);
  const listed = await listWorkspace(root);
  expect(listed.map(item => item.name)).toEqual(['docs', 'readme.md']);
  expect(await readWorkspaceText(root, 'docs/说明.txt')).toEqual({ text: '你好' });
  await expect(listWorkspace(root, '../')).rejects.toThrow('无权浏览该目录');
});