/** 本地用量统计与年度回顾适配器：封装 @oh-my-pi/omp-stats，按 agentDir 隔离或共享 ~/.omp/stats.db。 */
import * as os from "node:os";
import * as path from "node:path";
import { getDashboardStats, getTimeRangeConfig, syncAllSessions } from "@oh-my-pi/omp-stats/aggregator";
import { closeDb, currentDb, getDailyActivity, initDb } from "@oh-my-pi/omp-stats/db";
import { computeWrappedReport } from "@oh-my-pi/omp-stats/wrapped";
import { getAgentDir, getConfigRootDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import type {
  UsageDailyPoint,
  UsageModelRow,
  UsageOverviewSnapshot,
  UsageProjectRow,
  UsageStatsRange,
  UsageStatsRequest,
  UsageTodaySummary,
  UsageWrappedSnapshot,
} from "@omp-bot/protocol";

const VALID_RANGES = new Set<UsageStatsRange>(["24h", "7d", "30d", "90d", "all"]);
const HEATMAP_LOOKBACK_DAYS = 372;
const TOP_LIST_LIMIT = 30;

/** 本地日期格式化为 YYYY-MM-DD（优先与 SQLite localtime 保持一致，避免测试运行时 JS/C 时区漂移）。 */
function localIsoDay(date = new Date()): string {
  const db = currentDb();
  if (db) {
    try {
      const row = db.query("SELECT date(?, 'unixepoch', 'localtime') AS day").get(Math.floor(date.getTime() / 1000)) as { day: string | null } | null;
      if (row?.day) return row.day;
    } catch {}
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** 将 OMP 编码或路径形式的目录标识整理为易读项目名。 */
function formatFolderName(folder: string): string {
  const trimmed = folder.replace(/[\\/]+$/, "").trim();
  if (!trimmed) return "未归类工作区";
  const normalized = trimmed.replaceAll("\\", "/");
  const slashIdx = normalized.lastIndexOf("/");
  if (slashIdx >= 0 && slashIdx < normalized.length - 1) {
    return normalized.slice(slashIdx + 1);
  }
  const stripped = normalized.replace(/^-+|-+$/g, "");
  return stripped || trimmed;
}

const INITIAL_DEFAULT_AGENT_DIR = path.resolve(path.join(os.homedir(), ".omp", "agent"));
const INITIAL_HOME = process.env.HOME;
const INITIAL_USERPROFILE = process.env.USERPROFILE;
const INITIAL_PI_CONFIG_DIR = process.env.PI_CONFIG_DIR;

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function restoreEnv(key: "HOME" | "USERPROFILE" | "PI_CONFIG_DIR", value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/** 确保上游目录解析器指向宿主传入的 agentDir，避免测试隔离目录误读真实 ~/.omp/stats.db。 */
async function prepareStatsContext(agentDir: string, sync: boolean): Promise<void> {
  const target = path.resolve(agentDir);
  const isolated = !samePath(target, INITIAL_DEFAULT_AGENT_DIR);
  const expectedConfigRoot = isolated
    ? path.join(path.dirname(target), ".omp")
    : path.join(os.homedir(), INITIAL_PI_CONFIG_DIR || ".omp");
  if (!samePath(getAgentDir(), target) || !samePath(getConfigRootDir(), expectedConfigRoot)) {
    closeDb();
    if (isolated) {
      const isolatedHome = path.dirname(target);
      process.env.HOME = isolatedHome;
      process.env.USERPROFILE = isolatedHome;
      const relativeConfig = path.relative(os.homedir(), expectedConfigRoot);
      if (relativeConfig && !path.isAbsolute(relativeConfig)) {
        process.env.PI_CONFIG_DIR = relativeConfig;
      }
    } else {
      restoreEnv("HOME", INITIAL_HOME);
      restoreEnv("USERPROFILE", INITIAL_USERPROFILE);
      restoreEnv("PI_CONFIG_DIR", INITIAL_PI_CONFIG_DIR);
    }
    setAgentDir(target);
  }
  await initDb();
  if (sync) {
    // 单文件编译 Worker 中强制 inline 同步，避免再派生二级子 Worker。
    await syncAllSessions({ workers: 1 });
  }
}

/** 从已打开的 stats.db 补充近 53 周每日细分词元、失败数与主力模型。 */
function readDailyDetails(sinceMs: number): Map<string, Omit<UsageDailyPoint, "day">> {
  const db = currentDb();
  const result = new Map<string, Omit<UsageDailyPoint, "day">>();
  if (!db) return result;
  try {
    const rows = db
      .query(
        `SELECT
          date(timestamp / 1000, 'unixepoch', 'localtime') AS day,
          COUNT(*) AS requests,
          SUM(CASE WHEN stop_reason = 'error' THEN 1 ELSE 0 END) AS errors,
          SUM(input_tokens) AS input_tokens,
          SUM(output_tokens) AS output_tokens,
          SUM(cache_read_tokens) AS cache_read_tokens,
          SUM(cache_write_tokens) AS cache_write_tokens,
          SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) AS total_tokens,
          TOTAL(cost_total) AS cost
        FROM messages
        WHERE timestamp >= ?
        GROUP BY day
        ORDER BY day ASC`,
      )
      .all(sinceMs) as Array<{
      day: string | null;
      requests: number;
      errors: number;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      total_tokens: number;
      cost: number;
    }>;

    const topModels = db
      .query(
        `SELECT day, model FROM (
          SELECT
            date(timestamp / 1000, 'unixepoch', 'localtime') AS day,
            model,
            COUNT(*) AS cnt,
            ROW_NUMBER() OVER (
              PARTITION BY date(timestamp / 1000, 'unixepoch', 'localtime')
              ORDER BY COUNT(*) DESC, SUM(total_tokens) DESC
            ) AS rn
          FROM messages
          WHERE timestamp >= ? AND model IS NOT NULL AND model != ''
          GROUP BY day, model
        ) WHERE rn = 1`,
      )
      .all(sinceMs) as Array<{ day: string | null; model: string }>;

    const modelByDay = new Map<string, string>();
    for (const row of topModels) {
      if (row.day && row.model) modelByDay.set(row.day, row.model);
    }

    for (const row of rows) {
      if (!row.day) continue;
      result.set(row.day, {
        requests: Number(row.requests) || 0,
        errors: Number(row.errors) || 0,
        inputTokens: Number(row.input_tokens) || 0,
        outputTokens: Number(row.output_tokens) || 0,
        cacheReadTokens: Number(row.cache_read_tokens) || 0,
        cacheWriteTokens: Number(row.cache_write_tokens) || 0,
        totalTokens: Number(row.total_tokens) || 0,
        cost: Number(row.cost) || 0,
        topModel: modelByDay.get(row.day),
      });
    }
  } catch {
    // 兼容旧版或初始化中的表结构，回退使用 getDailyActivity 的基础汇总。
  }
  return result;
}

/** 查询用量总览、时间趋势与 53 周每日热力数据。 */
async function readOverview(range: UsageStatsRange): Promise<UsageOverviewSnapshot> {
  const safeRange: UsageStatsRange = VALID_RANGES.has(range) ? range : "30d";
  const dashboard = await getDashboardStats(safeRange);
  const windowConfig = getTimeRangeConfig(safeRange);
  const { overall } = dashboard;
  const totalTokens =
    overall.totalInputTokens +
    overall.totalOutputTokens +
    overall.totalCacheReadTokens +
    overall.totalCacheWriteTokens;

  const sinceMs = Date.now() - HEATMAP_LOOKBACK_DAYS * 86_400_000;
  const baseDaily = await getDailyActivity();
  const detailMap = readDailyDetails(sinceMs);
  const dayKeys = new Set<string>();
  for (const item of baseDaily) dayKeys.add(item.day);
  for (const day of detailMap.keys()) dayKeys.add(day);

  const baseByDay = new Map(baseDaily.map(item => [item.day, item]));
  const daily: UsageDailyPoint[] = [...dayKeys]
    .sort()
    .slice(-HEATMAP_LOOKBACK_DAYS)
    .map(day => {
      const detail = detailMap.get(day);
      const base = baseByDay.get(day);
      if (detail) return { day, ...detail };
      return {
        day,
        requests: base?.requests ?? 0,
        errors: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: base?.totalTokens ?? 0,
        cost: base?.cost ?? 0,
      };
    });

  const today = localIsoDay();
  const todayPoint = daily.find(item => item.day === today);

  const byModel: UsageModelRow[] = dashboard.byModel
    .map(item => {
      const tokens =
        item.totalInputTokens +
        item.totalOutputTokens +
        item.totalCacheReadTokens +
        item.totalCacheWriteTokens;
      return {
        model: item.model,
        provider: item.provider,
        requests: item.totalRequests,
        failedRequests: item.failedRequests,
        totalTokens: tokens,
        share: totalTokens > 0 ? tokens / totalTokens : 0,
        cacheRate: item.cacheRate,
        avgTokensPerSecond: item.avgTokensPerSecond,
        cost: item.totalCost,
        unpricedRequests: item.unpricedRequests,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests)
    .slice(0, TOP_LIST_LIMIT);

  const byProject: UsageProjectRow[] = dashboard.byFolder
    .map(item => {
      const tokens =
        item.totalInputTokens +
        item.totalOutputTokens +
        item.totalCacheReadTokens +
        item.totalCacheWriteTokens;
      return {
        name: formatFolderName(item.folder),
        folder: item.folder,
        requests: item.totalRequests,
        totalTokens: tokens,
        share: totalTokens > 0 ? tokens / totalTokens : 0,
        cost: item.totalCost,
        unpricedRequests: item.unpricedRequests,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests)
    .slice(0, TOP_LIST_LIMIT);

  return {
    range: safeRange,
    bucketMs: windowConfig.bucketMs,
    syncedAt: Date.now(),
    totals: {
      requests: overall.totalRequests,
      successfulRequests: overall.successfulRequests,
      failedRequests: overall.failedRequests,
      errorRate: overall.errorRate,
      inputTokens: overall.totalInputTokens,
      outputTokens: overall.totalOutputTokens,
      cacheReadTokens: overall.totalCacheReadTokens,
      cacheWriteTokens: overall.totalCacheWriteTokens,
      totalTokens,
      cacheRate: overall.cacheRate,
      cacheSavings: overall.cacheSavings,
      totalCost: overall.totalCost,
      unpricedRequests: overall.unpricedRequests,
      avgTokensPerSecond: overall.avgTokensPerSecond,
      avgTtftMs: overall.avgTtft,
    },
    series: dashboard.timeSeries.map(point => ({
      timestamp: point.timestamp,
      requests: point.requests,
      errors: point.errors,
      tokens: point.tokens,
      cost: point.cost,
    })),
    daily,
    byModel,
    byProject,
    todayTokens: todayPoint?.totalTokens ?? 0,
    todayRequests: todayPoint?.requests ?? 0,
  };
}

/** 查询指定年份的年度回顾（对齐 omp /wrapped）。 */
async function readWrapped(year?: number): Promise<UsageWrappedSnapshot> {
  const targetYear =
    typeof year === "number" && Number.isInteger(year) && year >= 2020 && year <= 2100
      ? year
      : new Date().getFullYear();
  const report = await computeWrappedReport(targetYear);
  if (!report) {
    return {
      year: targetYear, hours: 0, activeDays: 0, longestStreak: 0, currentStreak: 0,
      prompts: 0, typedWords: 0, pastedChars: 0, requests: 0, apiCost: 0, cacheSaved: 0,
      cacheHitRate: 0, latestNight: null, topModel: null, topProject: null,
      hoursByMonth: Array<number>(12).fill(0), peakHour: null, toolCalls: 0, subagents: 0, syncedAt: Date.now(),
    };
  }
  const topProjectEntry = report.projects.top[0] ?? null;

  let peakHour: number | null = null;
  let peakPrompts = 0;
  for (let h = 0; h < report.time.promptsByHour.length; h++) {
    const count = report.time.promptsByHour[h] ?? 0;
    if (count > peakPrompts) {
      peakPrompts = count;
      peakHour = h;
    }
  }

  return {
    year: report.year,
    hours: Math.round(report.time.hours * 10) / 10,
    activeDays: report.time.activeDays,
    longestStreak: report.time.longestStreak?.days ?? 0,
    currentStreak: report.time.currentStreak?.days ?? 0,
    prompts: report.voice.prompts,
    typedWords: report.voice.typedWords,
    pastedChars: report.voice.pastedChars,
    requests: report.models.requests,
    apiCost: report.models.apiCost,
    cacheSaved: report.models.cacheSaved,
    cacheHitRate: report.models.cacheHitRate,
    latestNight: report.time.latestNight,
    topModel: report.models.top
      ? {
          model: report.models.top.model,
          share: report.models.top.share,
          prompts: report.models.top.prompts,
        }
      : null,
    topProject: topProjectEntry
      ? {
          name: formatFolderName(topProjectEntry.name),
          days: topProjectEntry.days,
          share: report.projects.topShare,
        }
      : null,
    hoursByMonth: report.time.hoursByMonth.map(value => Math.round(value * 10) / 10),
    peakHour,
    toolCalls: report.agent.toolCalls,
    subagents: report.agent.subagents,
    syncedAt: Date.now(),
  };
}

/** 查询今日轻量汇总（用于底部状态栏快速展示）。 */
async function readToday(): Promise<UsageTodaySummary> {
  const today = localIsoDay();
  const daily = await getDailyActivity();
  const hit = daily.find(item => item.day === today);
  return {
    day: today,
    totalTokens: hit?.totalTokens ?? 0,
    requests: hit?.requests ?? 0,
    cost: hit?.cost ?? 0,
    syncedAt: Date.now(),
  };
}

/** 执行一次受控用量统计请求。 */
export async function queryUsageStats(
  agentDir: string,
  request: UsageStatsRequest,
): Promise<UsageOverviewSnapshot | UsageWrappedSnapshot | UsageTodaySummary> {
  const shouldSync = request.sync !== false;
  await prepareStatsContext(agentDir, shouldSync);
  if (request.kind === "overview") return readOverview(request.range);
  if (request.kind === "wrapped") return readWrapped(request.year);
  return readToday();
}
