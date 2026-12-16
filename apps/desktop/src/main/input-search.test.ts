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
