import { describe, expect, it } from 'bun:test';
import { formatCnDay, formatCompact, formatCost, formatPercent, publishTodaySummary } from './format';

describe('usage-stats 格式化工具', () => {
  it('按量级紧凑格式化词元数与费用', () => {
    expect(formatCompact(0)).toBe('0');
    expect(formatCompact(850)).toBe('850');
    expect(formatCompact(12_400)).toBe('12.4K');
    expect(formatCompact(47_400_000)).toBe('47.4M');
    expect(formatCompact(1_270_000_000)).toBe('1.27B');

    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(0, 3)).toBe('未定价');
    expect(formatCost(0.0042)).toBe('$0.0042');
    expect(formatCost(12.345)).toBe('$12.35');
    expect(formatCost(618.9)).toBe('$618.9');

    expect(formatPercent(0.9672)).toBe('96.7%');
  });

  it('正确格式化中文日期并支持更新今日摘要广播', () => {
    expect(formatCnDay('2026-12-17')).toBe('2026 年 12 月 17 日 · 周四');
    expect(() =>
      publishTodaySummary({ day: '2026-12-17', totalTokens: 2_900_000, requests: 25, cost: 1.3, syncedAt: Date.now() }),
    ).not.toThrow();
  });
});
