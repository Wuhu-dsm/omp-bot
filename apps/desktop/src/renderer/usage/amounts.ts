/** 底栏只取最紧张的一项，不跨账号、窗口或计量单位求和。 */
import type { ProviderUsage, ProviderUsageLimit } from '@omp-bot/protocol';

const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });

/** 小额余额不能因取整被误读成已经耗尽。 */
export function amount(value: number, unit?: string) {
  const text = value > 0 && value < 0.0001 ? '<0.0001' : numbers.format(value);
  return unit ? `${text} ${unit}` : text;
}

/** 百分数以百分之一为单位传输，只有精确的零显示为 0%。 */
export function percent(value: number) {
  if (value > 0 && value < 1) return '<1%';
  if (value > 99 && value < 100) return '>99%';
  return `${Math.round(value)}%`;
}

/** 原生报告可能只有余额或只有消耗，不给未知值补零或臆造上限。 */
export function reading(limit: ProviderUsageLimit, used: boolean) {
  const ratio = used ? limit.usedPercent : limit.remainingPercent;
  if (ratio !== undefined) return percent(ratio);
  const value = used ? limit.used : limit.remaining;
  if (value !== undefined) return amount(value, limit.unit);
  if (used && limit.remaining !== undefined) return `余 ${amount(limit.remaining, limit.unit)}`;
  if (!used && limit.used !== undefined) return `已用 ${amount(limit.used, limit.unit)}`;
  return '—';
}

/** 比例优先，单独的原生余额次之。只有消耗时留给详情，不在「剩余」后冒充余额。 */
export function tightest(provider: ProviderUsage) {
  let best: ProviderUsageLimit | undefined;
  for (const account of provider.accounts) for (const limit of account.limits) {
    if (limit.remainingPercent !== undefined) {
      if (limit.remainingPercent < (best?.remainingPercent ?? Infinity)) best = limit;
    } else if (!best && limit.remaining !== undefined) best = limit;
  }
  return best;
}

/** 重置时间到了不自行恢复额度，等待下一次原生报告。 */
export function resetTime(limit: ProviderUsageLimit, now: number) {
  const at = limit.restoresAt ?? limit.resetsAt ?? limit.expiresAt;
  if (at === undefined) return '';
  const minutes = Math.ceil((at - now) / 60_000);
  if (minutes <= 0) return '已到期，待刷新';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  const rest = minutes % 60;
  const duration = (days ? `${days} 天 ` : '') + (hours ? `${hours} 小时 ` : '') + (!days && rest ? `${rest} 分钟 ` : '');
  const action = limit.restoresAt !== undefined ? '恢复' : limit.resetsAt !== undefined ? '重置' : '到期';
  return `${duration.trimEnd()}后${action}`;
}
