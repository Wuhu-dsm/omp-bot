import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { quotas, policies, oauthQuotas, type QuotaAccess, type ProviderSDK, type AccountScope, type OAuthUsageScope } from "./usage-provider.ts";
import type { guardedOAuthRefresh } from "./personal-oauth.ts";
import { confirmedAnswer, completeType } from "./history.ts";
import { publicUsage, advisorId } from "./usage.ts";
import { advisorJournal, current, scan, sessionPath, stamp, type Binding } from "./journal.ts";

type Point = { day: string; requests: number; cost: number };
type Calendar = {
  cells: (number | null)[][];
  start: Date;
  today: Date;
  totalRequests: number;
  totalCost: number;
};
type Sample = {
  stopReason?: string;
  provider?: string;
  model?: string;
  timestamp?: number;
  role?: string;
  errorInternal?: boolean;
  errorFromAgentLoop?: boolean;
  usage?: {
    input: number; output: number; cacheRead: number; cacheWrite: number;
    totalTokens?: number; tokensMissing?: boolean; cost?: { total: number };
  };
};
type Entry = {
  parentId?: string | null; activeLeafId?: string | null; parentSession?: string; data?: { side?: unknown };
  id: string; type: string; customType?: string; timestamp?: string; purpose?: string; message?: Sample;
} & Omit<Sample, "timestamp">;
export type DashboardSDK = ProviderSDK & {
  COMPOSER_PREDICTION_USAGE_PURPOSE: string;
  advisorTranscriptFilename(slug: string): string;
  parseAllSessionEntries(bytes: Uint8Array): Entry[];
  parseSessionFile(file: string): Promise<{ newOffset: number; stats: { entryId: string }[] }>;
  resolveUsageTotal(usage: Sample["usage"]): number;
  localIso(date: Date): string;
  addDays(date: Date, count: number): Date;
  buildCalendar(points: Point[], weeks: number, now: number): Calendar;
  activityFigures(points: Point[], calendar: Calendar): {
    activeDays: number; longestStreak: number; monthRequests: number; monthCost: number; priced: boolean;
    busiest?: { date: Date };
  };
};

type Model = {
  provider: string; model: string; requests: number; input: number; output: number;
  cacheRead: number; cacheWrite: number; total: number; cost: number; missing: number;
};
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;

const tokenFields = ["input", "output", "cacheRead", "cacheWrite"] as const;
type Attribution = Partial<Pick<Model, typeof tokenFields[number]>> & {
  provider: string; account: string; model: string; requests: number; tokens?: number; cost?: number;
};

type Journal = Awaited<ReturnType<typeof scan>>;

// parseSessionFile owns reset-fork accounting. It takes a path only. On
// macOS /dev/fd pins the exact checked file while the SDK opens its reader.
async function forkRequests(sdk: DashboardSDK, path: string, journal: Journal) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (stamp(await handle.stat({ bigint: true })) !== journal.version) throw Error("history_changed");
    const parsed = await sdk.parseSessionFile("/dev/fd/" + handle.fd);
    if (parsed.newOffset !== journal.bytes.length || current(path) !== journal.version) throw Error("history_changed");
    return new Set(parsed.stats.map(row => row.entryId));
  } finally { await handle.close(); }
}

// A completed native aside appends the user and a display copy of the
// final reply immediately after the SDK's settled requests. Only the exact
// receipt and its own branch can join that copy to the final request.
function receipts(source: Binding, journal: Journal, rows: Entry[], attributed: boolean) {
  const accounts = new Map<string, string | undefined>();
  const displays = new Set<string>();
  for (const row of rows) {
    if (row.type !== "custom" || row.customType !== completeType || !attributed && !row.data?.side) continue;
    const proof = confirmedAnswer(source, journal, row.id);
    if (!proof) continue;
    if (proof.side?.answer === proof.answer) displays.add(proof.answer);
    const account = publicUsage(proof.usage)?.account;
    accounts.set(proof.answer, accounts.has(proof.answer) ? undefined : account);
  }
  if (displays.size) {
    for (const [i, row] of rows.entries()) {
      if (!displays.has(row.id)) continue;
      const user = rows[i - 1], request = rows[i - 2];
      if (request?.type !== "model_usage" || user?.message?.role !== "user" || row.parentId !== user.id ||
          user.parentId !== (request.activeLeafId ?? request.id) || request.stopReason !== row.message?.stopReason ||
          request.provider !== row.message?.provider || request.model !== row.message?.model) {
        // A failed SDK journal write may leave the reply as the only evidence.
        displays.delete(row.id);
        continue;
      }
      accounts.set(request.id, accounts.get(row.id));
    }
  }
  return { accounts, displays };
}

// TUI syncAllSessions owns a writable, installation-wide stats database.
// Count the SDK's request records on all branches of bound sessions.
// Provider retries within a record and display copies add no extra row.
async function activity(sdk: DashboardSDK, directory: string, sources: Binding[], now: number, attributed: boolean) {
  const range = sdk.buildCalendar([], 53, now);
  const start = sdk.localIso(range.start), end = sdk.localIso(range.today);
  const points = new Map<string, Point>(), models = new Map<string, Model>();
  const totals = new Map<string, Attribution>(), advisors = new Map<string, Model>();
  let partial = false;
  for (const source of sources) {
    try {
      const journal = await scan(directory, source);
      const rows = sdk.parseAllSessionEntries(journal.bytes);
      const { accounts, displays } = receipts(source, journal, rows, attributed);
      const own = rows.some(row => row.type === "session" && row.parentSession)
        ? await forkRequests(sdk, sessionPath(directory, source), journal) : undefined;
      let review: Entry[] = [];
      try {
        const extra = await advisorJournal(directory, source, sdk.advisorTranscriptFilename(advisorId));
        if (extra) review = sdk.parseAllSessionEntries(extra.bytes);
      } catch { partial = true; }
      const related = new Set(review);
      for (const row of review.length ? rows.concat(review) : rows) {
        const advisor = related.has(row);
        if (!advisor && (displays.has(row.id) || own && !own.has(row.id))) continue;
        if (row.type === "model_usage" && row.purpose === sdk.COMPOSER_PREDICTION_USAGE_PURPOSE) continue;
        const sample = row.type === "model_usage" ? row : row.type === "message" && row.message?.role === "assistant"
          ? row.message : undefined;
        if (!sample) continue;
        const { provider, model, usage } = sample;
        const total = sdk.resolveUsageTotal(usage);
        // A local gate can leave an empty assistant error without a provider
        // request. Preserve measured partial replies and upstream errors.
        if ((sample.errorInternal || sample.errorFromAgentLoop) && !total && !usage?.cost?.total) continue;
        const time = typeof sample.timestamp === "number" ? sample.timestamp : Date.parse(row.timestamp ?? "");
        if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) { partial = true; continue; }
        const day = sdk.localIso(new Date(time));
        if (day < start || day > end) continue;
        if (!provider || !model || !/^[\w.-]{1,96}$/.test(provider) || !/^[\w.-][\w.:/-]{0,127}$/.test(model)) {
          partial = true;
          continue;
        }
        const id = provider + "\0" + model;
        const point = points.get(day) ?? { day, requests: 0, cost: 0 };
        point.requests++;
        points.set(day, point);
        const cost = usage?.cost?.total;
        const priced = typeof cost === "number" && Number.isFinite(cost) && cost >= 0;
        if (priced) {
          point.cost += cost;
        } else partial = true;
        const measured = usage && !usage.tokensMissing && total > 0 &&
          [usage.input, usage.output, usage.cacheRead, usage.cacheWrite, total].every(valid);
        for (const table of advisor ? [models, advisors] : [models]) {
          const group = table.get(id) ?? { provider, model, requests: 0, input: 0, output: 0, cacheRead: 0,
            cacheWrite: 0, total: 0, cost: 0, missing: 0 };
          group.requests++;
          table.set(id, group);
          if (priced) group.cost += cost;
          if (usage && measured) {
            group.input += usage.input;
            group.output += usage.output;
            group.cacheRead += usage.cacheRead;
            group.cacheWrite += usage.cacheWrite;
            group.total += total;
          } else { group.missing++; partial = true; }
        }
        const account = advisor ? undefined : accounts.get(row.id);
        if (account) {
          const key = account + "\0" + id;
          const entry = totals.get(key) ?? { provider, account, model, requests: 0, tokens: 0, cost: 0,
            input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
          entry.requests++;
          entry.tokens = measured && entry.tokens !== undefined ? entry.tokens + total : undefined;
          entry.cost = measured && priced && entry.cost !== undefined ? entry.cost + cost : undefined;
          for (const field of tokenFields) {
            const prior = entry[field];
            entry[field] = usage && measured && prior !== undefined ? prior + usage[field] : undefined;
          }
          totals.set(key, entry);
        }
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
    totals, advisors: advisors.size ? [...advisors.values()] : undefined, days, partial, busiest: days.find(d => d.day === busiest),
    models: [...models.values()].sort((a, b) => b.requests - a.requests || a.model.localeCompare(b.model)),
    totalRequests: calendar.totalRequests, totalCost: calendar.totalCost, priced: figures.priced,
    activeDays: figures.activeDays, longestStreak: figures.longestStreak,
    monthRequests: figures.monthRequests, monthCost: figures.monthCost,
  };
}

export async function dashboard(sdk: DashboardSDK, directory: string, sources: Binding[],
  access?: QuotaAccess, scope?: AccountScope, oauth?: OAuthUsageScope, authorization?: ReturnType<typeof guardedOAuthRefresh>) {
  const generatedAt = Date.now();
  const [local, remote, policy, personal] = await Promise.all([
    activity(sdk, directory, sources, generatedAt, !!(scope?.accounts.length || oauth)),
    access ? quotas(sdk, access).catch(() => null) : undefined,
    scope ? policies(sdk, scope) : undefined,
    oauth ? oauthQuotas(sdk, oauth, authorization).catch(() => null) : undefined,
  ]);
  const { totals, advisors, ...summary } = local;
  if (policy) policy.accounts = policy.accounts.filter(a => a.expiresAt === undefined || a.expiresAt > Date.now());
  const attribution = policy ? [...totals.values()].filter(row =>
    policy.accounts.some(a => a.id === row.account && a.provider === row.provider)) : personal?.accountQuotas &&
    [...totals.values()].filter(row => personal.accountQuotas.some(a => a.account === row.account && a.provider === row.provider));
  const quotaStatus = personal === null ? "unavailable" : personal
    ? !personal.reportable ? "unsupported" : personal.accountQuotas.some(row => row.report) ? "available" : "unavailable"
    : remote === undefined ? "unsupported" : remote === null ? "unavailable" : "available";
  return { generatedAt, ...summary, providers: personal?.providers ?? remote?.providers ?? [], quotaStatus,
    details: { advisors, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, quota: remote?.quota, policy,
      attribution, accountQuotas: personal?.accountQuotas },
  };
}
