import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchInputs } from './input-search';

let fixture: string;
afterEach(async () => { if (fixture) await rm(fixture, { recursive: true, force: true }); });

test('冷搜索只列当前项目的相对路径，匹配子目录、空格和中文而不跟随链接', async () => {
  fixture = await mkdtemp(join(tmpdir(), 'omp-input-search-'));
  const root = join(fixture, '项目');
  const other = join(fixture, '对照');
  await mkdir(join(root, '源 目录'), { recursive: true });
  await mkdir(other);
  await writeFile(join(root, '源 目录', '设计 甲.md'), '');
  await writeFile(join(root, '普通.txt'), '');
  await writeFile(join(other, '设计 乙.md'), '');
  await symlink(other, join(root, '越界'), 'junction');

  expect(await searchInputs(root, '设计')).toEqual(['源 目录/设计 甲.md']);
  expect(await searchInputs(root, '源 目录\\设计 甲')).toEqual(['源 目录/设计 甲.md']);
  expect(await searchInputs(root, './源 目录/')).toEqual(['源 目录/设计 甲.md']);
  expect(await searchInputs(other, '设计')).toEqual(['设计 乙.md']);
  expect(await searchInputs(root, '越界')).toEqual([]);
  expect(await searchInputs(root, '../对照/设计')).toEqual([]);
  expect(await searchInputs(root, '/设计')).toEqual([]);
  expect(await searchInputs(root, 'D:\\设计')).toEqual([]);
});

test('默认跳过 node_modules 与产物目录，显式目录前缀允许进入，并遵守扫描上限与取消信号', async () => {
  fixture = await mkdtemp(join(tmpdir(), 'omp-input-search-guard-'));
  const root = join(fixture, 'repo');
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
  await mkdir(join(root, 'out', 'bundle'), { recursive: true });
  await mkdir(join(root, '.git', 'refs'), { recursive: true });
  await writeFile(join(root, 'src', 'app.ts'), '');
  await writeFile(join(root, 'node_modules', 'pkg', 'app.ts'), '');
  await writeFile(join(root, 'out', 'bundle', 'app.js'), '');
  await writeFile(join(root, '.git', 'refs', 'app'), '');

  expect(await searchInputs(root, 'app')).toEqual(['src/app.ts']);
  expect(await searchInputs(root, 'out/')).toEqual(['out/bundle/app.js']);
  expect(await searchInputs(root, '.git/')).toEqual([]);

  const controller = new AbortController();
  controller.abort();
  expect(await searchInputs(root, 'app', { signal: controller.signal })).toEqual([]);
  expect(await searchInputs(root, 'app', { maxEntries: 1 })).toEqual([]);
});
