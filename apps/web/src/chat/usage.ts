/** 用未舍入的真实占用触发阈值；未知窗口或缓存分母不补成零。 */
import type { WorkbenchUsage } from "@omp-bot/contracts";

const count = new Intl.NumberFormat("zh-CN");
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

/** 使用整数分组显示令牌，区分零与缺失。 */
export function tokenLabel(value?: number): string {
  return value === undefined ? "未上报" : count.format(value);
}

/** 保留小额真实美元用量，避免把非零会话显示为零。 */
export function costLabel(value?: number): string {
  return value === undefined
    ? "未上报"
    : value > 0 && value < 0.000001
      ? `<${usd.format(0.000001)}`
      : usd.format(value);
}

/** 上下文占用可超过 100%，但窗口为零时占用未知。 */
export function contextRatio(usage?: WorkbenchUsage): number | undefined {
  return usage && usage.contextLimit > 0 ? usage.contextTokens / usage.contextLimit : undefined;
}

/** 在精确的 70% 和 85% 处分别切换警戒色。 */
export function contextTone(ratio?: number): "unknown" | "normal" | "warning" | "danger" {
  return ratio === undefined
    ? "unknown"
    : ratio >= 0.85
      ? "danger"
      : ratio >= 0.7
        ? "warning"
        : "normal";
}

/** 只有缓存读写及未缓存输入都有上报时才计算命中率。 */
export function cacheRatio(usage?: WorkbenchUsage): number | undefined {
  const { input, cacheRead, cacheWrite } = usage ?? {};
  if (input === undefined || cacheRead === undefined || cacheWrite === undefined) return;
  const total = input + cacheRead + cacheWrite;
  return total > 0 ? cacheRead / total : undefined;
}

/** 精确占用或缓存比例的文案。 */
export function ratioLabel(value?: number): string {
  return value === undefined ? "未上报" : percent.format(value);
}
