/** 用量统计的数值、日期格式化与今日摘要共享通道。 */
import { useSyncExternalStore } from 'react';
import type { UsageTodaySummary } from '@omp-bot/protocol';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 将较大词元数格式化为紧凑等宽展示（如 1.27B / 47.4M / 12.3K）。 */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(Math.round(value));
}

/** 将 API 等价估算金额格式化为美元展示。 */
export function formatCost(value: number, unpricedRequests = 0): string {
  if (value <= 0 && unpricedRequests > 0) return '未定价';
  if (value <= 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value >= 100) return `$${value.toFixed(1)}`;
  return `$${value.toFixed(2)}`;
}

/** 将比例值（0–1）格式化为百分比字符串。 */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0.0%';
  return `${(ratio * 100).toFixed(1)}%`;
}

/** 格式化本地日期键（YYYY-MM-DD）。 */
export function localIsoDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 解析 YYYY-MM-DD 为本地日期对象。 */
export function parseIsoDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

/** 中文完整日期标签（如 2026 年 12 月 17 日 · 周四）。 */
export function formatCnDay(day: string): string {
  const date = parseIsoDay(day);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${WEEKDAYS[date.getDay()]}`;
}

/** 短日期标签（如 12/17）。 */
export function formatShortDay(day: string): string {
  const date = parseIsoDay(day);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** 格式化趋势图横轴刻度。 */
export function formatBucketTick(timestamp: number, bucketMs: number): string {
  const date = new Date(timestamp);
  if (bucketMs < 86_400_000) {
    return `${String(date.getHours()).padStart(2, '0')}:00`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** 格式化趋势图悬停标题。 */
export function formatBucketTitle(timestamp: number, bucketMs: number): string {
  const date = new Date(timestamp);
  if (bucketMs < 86_400_000) {
    const h = String(date.getHours()).padStart(2, '0');
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${h}:00 – ${h}:59`;
  }
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${WEEKDAYS[date.getDay()]}`;
}

/** 格式化同步时间相对提示。 */
export function formatSyncAge(syncedAt: number): string {
  const diff = Math.max(0, Date.now() - syncedAt);
  if (diff < 60_000) return '刚刚';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  return `${Math.floor(mins / 60)} 小时前`;
}

/** 底栏与设置页共用的今日摘要只读存储，避免双向重复查库。 */
let todaySummary: UsageTodaySummary | null = null;
const todayListeners = new Set<() => void>();

/** 更新并广播最新今日用量摘要。 */
export function publishTodaySummary(summary: UsageTodaySummary) {
  todaySummary = summary;
  for (const listener of todayListeners) listener();
}

/** 订阅当前已同步的今日用量摘要。 */
export function useTodaySummary(): UsageTodaySummary | null {
  return useSyncExternalStore(
    listener => {
      todayListeners.add(listener);
      return () => {
        todayListeners.delete(listener);
      };
    },
    () => todaySummary,
    () => todaySummary,
  );
}
