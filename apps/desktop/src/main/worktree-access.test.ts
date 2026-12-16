import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { containsWorkspace, movedPreferences, WorktreeOperations } from './worktree-access';

test('冷历史、打开的子目录和目标本身占用工作树，但同前缀目录不算', () => {
  const tree = resolve('新工作树');
  expect(containsWorkspace(tree, tree)).toBe(true);
  expect(containsWorkspace(tree, resolve(tree, '文档', '导出'))).toBe(true);
  expect(containsWorkspace(tree, `${tree}-2`)).toBe(false);
  expect(containsWorkspace(tree, resolve(tree, '..'))).toBe(false);
});

test('删除重验和迁移窗口拒绝重新登记目标，失败也释放门闩，不阻断别的工作区', async () => {
  const operations = new WorktreeOperations();
  const cwd = resolve('正在清理');
  const elsewhere = resolve('其他');
  const { promise, reject } = Promise.withResolvers<void>();
  const deleting = operations.run(cwd, () => promise);
  expect(() => operations.assertAvailable(resolve(cwd, 'src'))).toThrow('工作树');
  operations.assertAvailable(elsewhere);
  await expect(operations.run(cwd, async () => '重复创建')).rejects.toThrow('工作树');
  reject(new Error('仍有占用'));
  await expect(deleting).rejects.toThrow('仍有占用');
  expect(await operations.run(cwd, async () => '重新选择')).toBe('重新选择');
});

test('会话移动同时重定位别名、置顶与未读，其他记录和原始快照不变', () => {
  const before = { titles: { a: '标题', b: '其他' }, pinned: ['b', 'a'], hidden: [], unread: ['a'] };
  expect(movedPreferences(before, 'a', 'c')).toEqual({ titles: { c: '标题', b: '其他' }, pinned: ['b', 'c'], hidden: [], unread: ['c'] });
  expect(before.titles.a).toBe('标题');
});
