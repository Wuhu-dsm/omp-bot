/** 本地用量统计、活跃热力图与年度回顾的进程间协议类型。 */

/** 统计查询支持的时间范围。 */
export type UsageStatsRange = "24h" | "7d" | "30d" | "90d" | "all";

/** 统计查询请求参数。 */
export type UsageStatsRequest =
  | {
      /** 查询用量总览、时间序列与 53 周热力图。 */ kind: "overview";
      /** 时间范围。 */ range: UsageStatsRange;
      /** 是否先增量同步本地会话日志。 */ sync?: boolean;
    }
  | {
      /** 查询指定年份的年度回顾报告。 */ kind: "wrapped";
      /** 公历年份（省略时默认当前年份）。 */ year?: number;
      /** 是否先增量同步本地会话日志。 */ sync?: boolean;
    }
  | {
      /** 查询今日轻量汇总（用于底部状态栏常驻显示）。 */ kind: "today";
      /** 是否先增量同步本地会话日志。 */ sync?: boolean;
    };

/** 指定时间范围内的汇总指标。 */
export interface UsageStatsTotals {
  /** 总请求次数。 */ requests: number;
  /** 成功请求次数。 */ successfulRequests: number;
  /** 失败请求次数。 */ failedRequests: number;
  /** 失败率（0–1）。 */ errorRate: number;
  /** 非缓存输入词元数。 */ inputTokens: number;
  /** 模型输出词元数。 */ outputTokens: number;
  /** 缓存读取词元数。 */ cacheReadTokens: number;
  /** 缓存写入词元数。 */ cacheWriteTokens: number;
  /** 总对话词元数（输入 + 输出 + 缓存读 + 缓存写）。 */ totalTokens: number;
  /** 提示词缓存命中率（0–1）。 */ cacheRate: number;
  /** 提示词缓存节省比例（0–1）。 */ cacheSavings: number;
  /** 按公开 API 费率折算的参考估值（美元，非订阅实付账单）。 */ totalCost: number;
  /** 无公开价目表的请求数。 */ unpricedRequests: number;
  /** 平均输出吞吐（tokens/s），无样本时为空。 */ avgTokensPerSecond: number | null;
  /** 平均首字延迟（毫秒），无样本时为空。 */ avgTtftMs: number | null;
}

/** 单日活跃热力与明细点。 */
export interface UsageDailyPoint {
  /** 本地日期（YYYY-MM-DD）。 */ day: string;
  /** 当日请求次数。 */ requests: number;
  /** 当日失败请求次数。 */ errors: number;
  /** 当日非缓存输入词元数。 */ inputTokens: number;
  /** 当日输出词元数。 */ outputTokens: number;
  /** 当日缓存读取词元数。 */ cacheReadTokens: number;
  /** 当日缓存写入词元数。 */ cacheWriteTokens: number;
  /** 当日总对话词元数。 */ totalTokens: number;
  /** 当日 API 等价估算费用（美元）。 */ cost: number;
  /** 当日调用最多的模型标识。 */ topModel?: string;
}

/** 趋势图单个时间桶（24h 按小时，7d/30d/90d/all 按天）。 */
export interface UsageSeriesPoint {
  /** 时间桶起点时间戳（毫秒）。 */ timestamp: number;
  /** 桶内请求次数。 */ requests: number;
  /** 桶内失败次数。 */ errors: number;
  /** 桶内总对话词元数。 */ tokens: number;
  /** 桶内 API 等价估算费用（美元）。 */ cost: number;
}

/** 按模型汇总明细行。 */
export interface UsageModelRow {
  /** 模型标识。 */ model: string;
  /** 供应商标识。 */ provider: string;
  /** 请求次数。 */ requests: number;
  /** 失败次数。 */ failedRequests: number;
  /** 总对话词元数。 */ totalTokens: number;
  /** 占当前范围总词元比例（0–1）。 */ share: number;
  /** 缓存命中率（0–1）。 */ cacheRate: number;
  /** 平均输出速度（tokens/s），无样本时为空。 */ avgTokensPerSecond: number | null;
  /** API 等价估算费用（美元）。 */ cost: number;
  /** 无公开价目表请求数。 */ unpricedRequests: number;
}

/** 按项目工作区汇总明细行。 */
export interface UsageProjectRow {
  /** 工作区可读名称。 */ name: string;
  /** 原始目录键或路径。 */ folder: string;
  /** 请求次数。 */ requests: number;
  /** 总对话词元数。 */ totalTokens: number;
  /** 占当前范围总词元比例（0–1）。 */ share: number;
  /** API 等价估算费用（美元）。 */ cost: number;
  /** 无公开价目表请求数。 */ unpricedRequests: number;
}

/** 用量总览只读快照。 */
export interface UsageOverviewSnapshot {
  /** 当前统计范围。 */ range: UsageStatsRange;
  /** 时间序列桶宽度（毫秒）。 */ bucketMs: number;
  /** 最近同步完成时间戳（毫秒）。 */ syncedAt: number;
  /** 汇总指标。 */ totals: UsageStatsTotals;
  /** 趋势时间序列。 */ series: UsageSeriesPoint[];
  /** 近 53 周每日活跃数据。 */ daily: UsageDailyPoint[];
  /** 按模型明细列表。 */ byModel: UsageModelRow[];
  /** 按项目明细列表。 */ byProject: UsageProjectRow[];
  /** 今日累计总对话词元数。 */ todayTokens: number;
  /** 今日累计请求数。 */ todayRequests: number;
}

/** 年度回顾（Wrapped）只读快照。 */
export interface UsageWrappedSnapshot {
  /** 统计年份。 */ year: number;
  /** 全年累计协作时长（小时）。 */ hours: number;
  /** 累计活跃天数。 */ activeDays: number;
  /** 最长连续活跃天数。 */ longestStreak: number;
  /** 当前连续活跃天数。 */ currentStreak: number;
  /** 全年人工指令总数。 */ prompts: number;
  /** 手打输入词数（不含长文粘贴）。 */ typedWords: number;
  /** 长文粘贴字符数。 */ pastedChars: number;
  /** 全年总请求次数。 */ requests: number;
  /** 全年 API 等价估算费用（美元）。 */ apiCost: number;
  /** 全年缓存节省费用估值（美元）。 */ cacheSaved: number;
  /** 全年缓存命中率（0–1）。 */ cacheHitRate: number;
  /** 最晚一次深夜会话记录，不存在时为空。 */ latestNight: {
    /** 开始时间戳（毫秒）。 */ start: number;
    /** 结束时间戳（毫秒）。 */ end: number;
    /** 当夜指令数。 */ prompts: number;
  } | null;
  /** 年度主力模型，不存在时为空。 */ topModel: {
    /** 模型名称。 */ model: string;
    /** 指令占比（0–1）。 */ share: number;
    /** 回答指令数。 */ prompts: number;
  } | null;
  /** 最常驻项目，不存在时为空。 */ topProject: {
    /** 项目名称。 */ name: string;
    /** 活跃天数。 */ days: number;
    /** 占比（0–1）。 */ share: number;
  } | null;
  /** 12 个月协作小时数分布（1 月至 12 月）。 */ hoursByMonth: number[];
  /** 最活跃的本地小时段（0–23），无数据时为空。 */ peakHour: number | null;
  /** 累计工具调用次数。 */ toolCalls: number;
  /** 累计派发子代理数。 */ subagents: number;
  /** 最近同步完成时间戳（毫秒）。 */ syncedAt: number;
}

/** 底栏常驻「今日用量」轻量摘要。 */
export interface UsageTodaySummary {
  /** 今日日期（YYYY-MM-DD）。 */ day: string;
  /** 今日总对话词元数。 */ totalTokens: number;
  /** 今日请求次数。 */ requests: number;
  /** 今日 API 等价估算费用（美元）。 */ cost: number;
  /** 最近同步时间戳（毫秒）。 */ syncedAt: number;
}

/** 单次用量统计 Worker 的 JSON 回复封套。 */
export type UsageStatsReply =
  | { /** 执行成功标记。 */ ok: true; /** 查询结果负载。 */ data: UsageOverviewSnapshot | UsageWrappedSnapshot | UsageTodaySummary }
  | { /** 执行失败标记。 */ ok: false; /** 面向用户的简体中文错误提示。 */ error: string };
