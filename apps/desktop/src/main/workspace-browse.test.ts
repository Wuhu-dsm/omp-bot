import { mkdir, mkdtemp, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'bun:test';
import { listWorkspace, readWorkspaceText } from './workspace-browse';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

test('只列出工作区内部，拒绝越界并跳过符号链接，按格式返回文本与媒体预览', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-browse-'));
  roots.push(root);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', '说明.txt'), '你好');
  await writeFile(join(root, 'readme.md'), '# 标题\n\n正文');
  await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>');
  await writeFile(join(root, 'pixel.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  await writeFile(join(root, 'raw.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
  await symlink(root, join(root, 'loop')).catch(() => undefined);

  const listed = await listWorkspace(root);
  expect(listed.map(item => item.name)).toEqual(['docs', 'icon.svg', 'pixel.png', 'raw.bin', 'readme.md']);

  expect(await readWorkspaceText(root, 'docs/说明.txt')).toMatchObject({ kind: 'text', text: '你好', size: 6 });

  const svg = await readWorkspaceText(root, 'icon.svg');
  expect(svg.kind).toBe('image');
  expect(svg.src?.startsWith('data:image/svg+xml;base64,')).toBe(true);
  expect(svg.text).toContain('<svg');

  const png = await readWorkspaceText(root, 'pixel.png');
  expect(png.kind).toBe('image');
  expect(png.src?.startsWith('data:image/png;base64,')).toBe(true);

  const bin = await readWorkspaceText(root, 'raw.bin');
  expect(bin).toMatchObject({ kind: 'binary', binary: true, size: 4 });

  await expect(listWorkspace(root, '../')).rejects.toThrow('无权浏览该目录');
});
