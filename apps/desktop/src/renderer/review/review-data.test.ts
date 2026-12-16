import { expect, test } from 'bun:test';
import type { Block, Snapshot, Tool, Turn } from '../model';
import { reviewTarget, sessionReview } from './review-data';

function operation(id: string, started: number, snapshot?: Snapshot, overrides: Partial<Tool> = {}): Block {
  return { kind: 'tool', tool: {
    id, name: 'write', args: {}, output: '', status: 'success', started, ended: started + 1, snapshot, ...overrides,
  } };
}

function turn(id: string, blocks: Block[], replayed?: true): Turn {
  return { id, started: 0, ended: 20, user: '核对会话改动', blocks, replayed };
}

test('批量补丁优先定位该次调用的目标段，合并与断续修改都不能跳到同名文件的最新段', () => {
  const path = 'C:/项目/b/code.ts';
  const view = sessionReview([turn('轮', [
    operation('首段', 1, { path, before: '0', text: '1' }),
    operation('补丁', 3, undefined, { name: 'apply_patch', snapshots: [
      { path: 'C:/项目/a/code.ts', before: 'a', text: 'b' }, { path, before: '1', text: '2' },
    ] }),
    operation('末段', 7, { path, before: '3', text: '4' }),
  ])], 'C:/项目');
  expect(view.files).toHaveLength(2);
  expect(reviewTarget(view, 'C:/项目', '补丁', 'b/code.ts')).toEqual({ file: view.files[0].key, version: '轮:首段' });
  expect(reviewTarget(view, 'C:/项目', '补丁', 'a/code.ts')).toEqual({ file: view.files[1].key, version: '轮:补丁:0' });
  expect(reviewTarget(view, 'C:/项目', '末段', path)).toEqual({ file: view.files[0].key, version: '轮:末段' });
  expect(reviewTarget(view, 'C:/项目', '无关调用', path)).toBeUndefined();
});

test('同一路径的连续写入以首尾快照计算净增删，同名的其他文件独立导航', () => {
  const first = 'C:\\项目\\左侧\\配置.ts';
  const second = 'C:/项目/右侧/配置.ts';
  const view = sessionReview([
    turn('冷历史', [operation('a', 1, { path: first, before: '原行\n保留\n', text: '中间行\n保留\n' })], true),
    turn('当前', [
      operation('b', 4, { path: second, before: '', text: '另一个文件\n' }),
      operation('c', 6, { path: 'c:/项目/左侧/配置.ts', before: '中间行\n保留\n', text: '保留\n末行\n新行\n' }),
    ]),
  ], 'C:/项目');
  expect(view.files.map(file => file.path)).toEqual([first, second]);
  expect(view.totals).toEqual({ added: 3, removed: 1 });
  expect(view.files[0].versions).toMatchObject([{ snapshot: { before: '原行\n保留\n', text: '保留\n末行\n新行\n' } }]);
  expect(view.files[1].versions).toMatchObject([{ snapshot: { before: '', text: '另一个文件\n' } }]);
});

test('断续写入分别显示保留的快照，不把外部改动或未知基线计入增删', () => {
  const path = 'C:/项目/记录.txt';
  const view = sessionReview([turn('当前', [
    operation('首段', 1, { path, before: '', text: '会话第一行\n' }),
    operation('第二段', 4, { path, before: '外部插入\n', text: '外部插入\n会话第二行\n' }),
    operation('仅有写后文本', 7, { path, text: '来源不明的版本\n' }),
    operation('只有调用', 9, undefined, { args: { path: '.\\记录.txt' } }),
    operation('末段', 11, { path, before: '外部另一个版本\n', text: '' }),
  ])], 'C:/项目');
  expect(view.files.map(file => file.path)).toEqual([path]);
  expect(view.totals).toEqual({ added: 2, removed: 1 });
  expect(view.partial).toBe(true);
  expect(view.files[0].versions.map(version => [version.snapshot?.text, version.counts, version.gap])).toEqual([
    ['会话第一行\n', { added: 1, removed: 0 }, undefined],
    ['外部插入\n会话第二行\n', { added: 1, removed: 0 }, 'different'],
    ['来源不明的版本\n', undefined, 'missing'],
    [undefined, undefined, 'missing'],
    ['', { added: 0, removed: 1 }, 'missing'],
  ]);
});

test('单次批量 Edit 的各个文件均可审阅，重叠写入即使快照碰巧相同也不拼接', () => {
  const left = '/项目/左.ts';
  const right = '/项目/右.ts';
  const pending = { path: '/项目/未完成.ts', before: '', text: '未完成\n' };
  const failed = { path: '/项目/失败.ts', before: '', text: '失败\n' };
  const view = sessionReview([turn('当前', [
    operation('后完成', 3, { path: left, before: '中间内容\n', text: '起始内容\n' }, { ended: 8, completion: 2 }),
    operation('先完成', 4, undefined, { ended: 6, completion: 1, name: 'edit', snapshots: [
      { path: left, before: '起始内容\n', text: '中间内容\n' },
      { path: right, before: '', text: '新建文件\n' },
    ] }),
    operation('只读', 7, { path: '/项目/只读.ts', text: '只读\n' }, { name: 'read' }),
    operation('失败', 9, failed, { status: 'error' }),
    operation('未结算', 10, pending, { status: 'running' }),
  ])], '/项目');
  expect(view.files.map(file => file.path)).toEqual([left, right]);
  expect(view.files[0].versions.map(version => [version.snapshot?.text, version.gap])).toEqual([
    ['中间内容\n', undefined], ['起始内容\n', 'overlap'],
  ]);
  expect(view.totals).toEqual({ added: 3, removed: 2 });
});
