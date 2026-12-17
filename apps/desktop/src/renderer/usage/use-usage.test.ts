import { expect, test } from 'bun:test';
import type { ProviderScope, ProviderUsage, ProviderUsageSnapshot } from '@omp-bot/protocol';
import { createUsageController, usageScopeKey } from './use-usage';

const google: ProviderUsage = {
  id: 'google-ai-ultra',
  name: 'Google AI Ultra',
  accounts: [{ label: '账号 1', updatedAt: 1_000, limits: [{ label: '月度额度', remainingPercent: 80 }] }],
};

test('同项目切聊天不清空旧行且不重查，onChange 与瞬时失败均保留旧值，仅手动刷新置位 refreshing', async () => {
  let changeListener: (() => void) | undefined;
  const calls: { scope: ProviderScope; manual: boolean }[] = [];
  let resolver: ((snapshot: ProviderUsageSnapshot) => void) | undefined;
  let rejector: ((error: Error) => void) | undefined;

  const api = {
    usage: (scope: ProviderScope, manual = false) => {
      calls.push({ scope, manual });
      return new Promise<ProviderUsageSnapshot>((resolve, reject) => {
        resolver = resolve;
        rejector = reject;
      });
    },
    onChange: (cb: () => void) => {
      changeListener = cb;
      return () => { changeListener = undefined; };
    },
  };

  const snapshots: Array<{ rows: ProviderUsage[]; busy: boolean; refreshing: boolean; failed: boolean }> = [];
  const controller = createUsageController(api, {
    initialScope: { cwd: '/repo/a', tabId: 'tab-1', sessionPath: '/repo/a/s1.jsonl' },
    isForeground: () => true,
    onState: state => snapshots.push({ ...state, rows: [...state.rows] }),
  });

  // 首次后台加载：refreshing 必须为 false（不旋转底栏刷新按钮）。
  expect(calls).toHaveLength(1);
  expect(calls[0].manual).toBe(false);
  expect(controller.getState().refreshing).toBe(false);

  resolver!({ providers: [google], intervalMs: 300_000 });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState()).toEqual({ rows: [google], busy: false, refreshing: false, failed: false });

  // 同项目内切换聊天或新建会话：scopeKey 不变，不清空 rows，不触发重复查询。
  expect(usageScopeKey({ cwd: '/repo/a', tabId: 'tab-1' })).toBe(usageScopeKey({ cwd: '/repo/a', tabId: 'tab-2' }));
  controller.setScope({ cwd: '/repo/a', tabId: 'tab-2', sessionPath: '/repo/a/s2.jsonl' });
  controller.setScope({ cwd: '/repo/a' });
  expect(calls).toHaveLength(1);
  expect(controller.getState().rows).toEqual([google]);

  // providers:change 广播：保留旧 rows（stale-while-revalidate），且不置位 refreshing。
  changeListener!();
  expect(calls).toHaveLength(2);
  expect(controller.getState().rows).toEqual([google]);
  expect(controller.getState().refreshing).toBe(false);
  expect(controller.getState().busy).toBe(false);

  // 瞬时查询失败：保留旧 rows，标记 failed，且不置位 refreshing。
  rejector!(new Error('network error'));
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState()).toEqual({ rows: [google], busy: false, refreshing: false, failed: true });

  // 显式手动刷新：置位 refreshing=true，完成后恢复 false。
  controller.refresh();
  expect(calls).toHaveLength(3);
  expect(calls[2].manual).toBe(true);
  expect(controller.getState().refreshing).toBe(true);
  expect(controller.getState().rows).toEqual([google]);

  resolver!({ providers: [google], intervalMs: 300_000 });
  await Promise.resolve();
  await Promise.resolve();
  expect(controller.getState()).toEqual({ rows: [google], busy: false, refreshing: false, failed: false });

  controller.dispose();
});
