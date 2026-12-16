import { expect, test } from 'bun:test';
import type { ProviderUsage } from '@omp-bot/protocol';
import { percent, reading, resetTime, tightest } from './amounts';

test('不同账号的日、周窗口只取最紧张的比例，保留零值和小额余额', () => {
  const provider: ProviderUsage = { id: 'gateway', name: '网关', accounts: [
    { label: '账号 1', updatedAt: 1, limits: [
      { label: '余额', remaining: 0.8, unit: '美元' },
      { label: '每日', remainingPercent: 22 },
    ] },
    { label: '账号 2', updatedAt: 2, limits: [
      { label: '每周', remainingPercent: 0, usedPercent: 100 },
      { label: '5 小时', remainingPercent: 87 },
    ] },
  ] };
  const limit = tightest(provider)!;
  expect(limit.label).toBe('每周');
  expect(reading(limit, false)).toBe('0%');
  expect(reading(limit, true)).toBe('100%');
  expect(percent(0.12)).toBe('<1%');
  expect(percent(99.99)).toBe('>99%');
});

test('无总量不伪造百分比，只有消耗时不在剩余栏冒充余额', () => {
  const spend = { label: '消费', used: 9.5, unit: '美元' };
  const provider: ProviderUsage = { id: 'gateway', name: '网关', accounts: [
    { label: '账号 1', updatedAt: 1, limits: [spend] },
  ] };
  expect(tightest(provider)).toBeUndefined();
  expect(reading(spend, false)).toBe('已用 9.5 美元');
  provider.accounts[0]!.limits.push({ label: '余额', remaining: 3.25, unit: '美元' });
  expect(reading(tightest(provider)!, false)).toBe('3.25 美元');
});

test('滚动恢复与固定重置分别标明，到期不冒充已恢复', () => {
  const now = 1_800_000_000_000;
  const minute = 60_000;
  expect(resetTime({ label: '每周', resetsAt: now + 140 * 60 * minute }, now)).toBe('5 天 20 小时后重置');
  expect(resetTime({ label: '资源', restoresAt: now + 30_001 }, now)).toBe('1 分钟后恢复');
  expect(resetTime({ label: '余额', expiresAt: now + 2 * minute }, now)).toBe('2 分钟后到期');
  expect(resetTime({ label: '资源', resetsAt: now }, now)).toBe('已到期，待刷新');
  expect(resetTime({ label: '余额' }, now)).toBe('');
});
