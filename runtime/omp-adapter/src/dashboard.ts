import { scan, type Binding } from "./journal.ts";

type Point = { day: string; requests: number; cost: number };
type Calendar = {
  cells: (number | null)[][];
  start: Date;
  today: Date;
  totalRequests: number;
  totalCost: number;
};
type Sample = {
  provider?: string;
  model?: string;
  timestamp?: number;
  role?: string;
  usage?: {
    input: number; output: number; cacheRead: number; cacheWrite: number;
    totalTokens?: number; tokensMissing?: boolean; cost?: { total: number };
  };
};
type Entry = { type: string; timestamp?: string; purpose?: string; message?: Sample } & Omit<Sample, "timestamp">;
type Window = { label: string; fraction?: number; windowTag?: string; status?: string; resetMs?: number; amount?: string };
export type DashboardSDK = {
  COMPOSER_PREDICTION_USAGE_PURPOSE: string;
  parseAllSessionEntries(bytes: Uint8Array): Entry[];
  resolveUsageTotal(usage: Sample["usage"]): number;
  localIso(date: Date): string;
  addDays(date: Date, count: number): Date;
  buildCalendar(points: Point[], weeks: number, now: number): Calendar;
  activityFigures(points: Point[], calendar: Calendar): {
    activeDays: number; longestStreak: number; monthRequests: number; monthCost: number; priced: boolean;
    busiest?: { date: Date };
  };
  buildProviderCards(reports: object[], now: number): { provider: string; name: string; windows: Window[] }[];
  kimiUsageProvider: {
    fetchUsage(params: {
      provider: "kimi-code"; credential: { type: "api_key"; apiKey: string }; signal: AbortSignal;
    }, context: { fetch(url: string, init: RequestInit): Promise<Response> }): Promise<object | null>;
  };
};

// The provider's default headers also include a machine name and device id.
// Only the bearer for this read-only endpoint is allowed past this boundary.
async function quotas(sdk: DashboardSDK, key: () => string) {
  const apiKey = key();
  const signal = AbortSignal.timeout(4800);
  let requested = false;
  const report = await sdk.kimiUsageProvider.fetchUsage({
    provider: "kimi-code", credential: { type: "api_key", apiKey }, signal,
  }, {
    async fetch(url, init) {
      const authorization = new Headers(init.headers).get("authorization");
      if (requested || url !== "https://api.kimi.com/coding/v1/usages" || (init.method ?? "GET") !== "GET" ||
          init.body != null || authorization !== "Bearer " + apiKey) throw Error("unexpected_dispatch");
      requested = true;
      return globalThis.fetch(url, { method: "GET", headers: { authorization }, redirect: "error", signal });
    },
  });
  if (!report) return [];
  const now = Date.now();
  const cards = sdk.buildProviderCards([report], now).map(({ provider, name, windows }) => ({
    provider, name,
    windows: windows.map(({ label, windowTag, fraction, status, resetMs, amount }) => {
      const reset = resetMs === undefined ? undefined : now + resetMs;
      if (!/^[\p{L}\p{N} #.()_+-]{1,100}$/u.test(label)) throw Error("invalid_label");
      return { label, windowTag, fraction, status, amount,
        resetAt: reset && Number.isSafeInteger(reset) && reset > now ? reset : undefined };
    }),
  }));
  if (JSON.stringify(cards).includes(apiKey)) return [];
  return cards;
}

type Model = {
  provider: string; model: string; requests: number; input: number; output: number;
  cacheRead: number; cacheWrite: number; total: number; cost: number; missing: number;
};
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;

// TUI syncAllSessions owns a writable, installation-wide stats database.
// Read only the SDK files bound by this product. Count physical requests once,
// including those on older branches, never cumulative display receipts.
async function activity(sdk: DashboardSDK, directory: string, sources: Binding[], now: number) {
  const range = sdk.buildCalendar([], 53, now);
  const start = sdk.localIso(range.start), end = sdk.localIso(range.today);
  const points = new Map<string, Point>(), models = new Map<string, Model>();
  let partial = false;
  for (const source of sources) {
    try {
      const { bytes } = await scan(directory, source);
      for (const row of sdk.parseAllSessionEntries(bytes)) {
        if (row.type === "model_usage" && row.purpose === sdk.COMPOSER_PREDICTION_USAGE_PURPOSE) continue;
        const sample = row.type === "model_usage" ? row : row.type === "message" && row.message?.role === "assistant"
          ? row.message : undefined;
        if (!sample) continue;
        const { provider, model, usage } = sample;
        const time = typeof sample.timestamp === "number" ? sample.timestamp : Date.parse(row.timestamp ?? "");
        if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) { partial = true; continue; }
        const day = sdk.localIso(new Date(time));
        if (day < start || day > end) continue;
        if (!provider || !model || !/^[\w.-]{1,96}$/.test(provider) || !/^[\w.-][\w.:/-]{0,127}$/.test(model)) {
          partial = true;
          continue;
        }
        const id = provider + "\0" + model;
        const group = models.get(id) ?? { provider, model, requests: 0, input: 0, output: 0, cacheRead: 0,
          cacheWrite: 0, total: 0, cost: 0, missing: 0 };
        const point = points.get(day) ?? { day, requests: 0, cost: 0 };
        group.requests++;
        point.requests++;
        models.set(id, group);
        points.set(day, point);
        const cost = usage?.cost?.total;
        if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) {
          group.cost += cost;
          point.cost += cost;
        } else partial = true;
        const total = sdk.resolveUsageTotal(usage);
        if (!usage || usage.tokensMissing || !total ||
            ![usage.input, usage.output, usage.cacheRead, usage.cacheWrite, total].every(valid)) {
          group.missing++;
          partial = true;
          continue;
        }
        group.input += usage.input;
        group.output += usage.output;
        group.cacheRead += usage.cacheRead;
        group.cacheWrite += usage.cacheWrite;
        group.total += total;
      }
    } catch { partial = true; }
  }
  const series = [...points.values()];
  const calendar = sdk.buildCalendar(series, 53, now);
  const figures = sdk.activityFigures(series, calendar);
  const days = [];
  for (let i = 0; i < 53 * 7; i++) {
    const level = calendar.cells[i % 7]![Math.floor(i / 7)];
    if (level == null) break;
    const day = sdk.localIso(sdk.addDays(calendar.start, i));
    const point = points.get(day);
    days.push({ day, level, requests: point?.requests ?? 0, cost: point?.cost ?? 0 });
  }
  const busiest = figures.busiest && sdk.localIso(figures.busiest.date);
  return {
    days, partial, busiest: days.find(d => d.day === busiest),
    models: [...models.values()].sort((a, b) => b.requests - a.requests || a.model.localeCompare(b.model)),
    totalRequests: calendar.totalRequests, totalCost: calendar.totalCost, priced: figures.priced,
    activeDays: figures.activeDays, longestStreak: figures.longestStreak,
    monthRequests: figures.monthRequests, monthCost: figures.monthCost,
  };
}

export async function dashboard(sdk: DashboardSDK, directory: string, sources: Binding[], key?: () => string) {
  const generatedAt = Date.now();
  const [local, providers] = await Promise.all([
    activity(sdk, directory, sources, generatedAt),
    key ? quotas(sdk, key).catch(() => []) : [],
  ]);
  return { generatedAt, ...local, providers,
    quotaStatus: providers.length ? "available" : key ? "unavailable" : "unsupported" };
}
