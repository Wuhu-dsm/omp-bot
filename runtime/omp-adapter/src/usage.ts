/** Only model identifiers, selectors and counters. Never persist SDK objects, paths or prompts. */
export function publicAccount(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value);
}

export const advisorId = "review";

export type Usage = {
  account?: string;
  model: string;
  capacity: number;
  threshold?: number;
  used: number;
  categories: number[];
  context?: { tokens: number[]; free: number; reserve: number };
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  cost: number;
  missing: number;
  budget?: { total: number | null; spent: number; hard: boolean };
  selectedEffort?: string;
  resolvedEffort?: string;
};
export type MeteredSession = {
  model?: { id: string };
  sessionManager?: { getTurnBudget(): NonNullable<Usage["budget"]> };
  configuredThinkingLevel?(): string | undefined;
  autoResolvedThinkingLevel?(): string | undefined;
  thinkingLevel?: string;
  getSessionStatsWithoutAiu(): {
    tokens: Pick<Usage, "input" | "output" | "total" | "cacheRead" | "cacheWrite">;
    cost: number;
    tokensMissingCalls?: number;
  };
};
type Breakdown = {
  contextWindow: number;
  usedTokens: number;
  thresholdTokens?: number;
  freeTokens: number;
  autoCompactBufferTokens: number;
  categories: readonly { tokens: number }[];
};

export type ContextMeter = {
  computeSessionContextBreakdown(session: MeteredSession): Breakdown;
  buildSessionContextView(session: MeteredSession, breakdown: Breakdown): { categories: readonly object[] };
  allocateUsage(categories: readonly object[], used: number): ReadonlyMap<object, number> | undefined;
};

// The SDK view contains private entry text. Only its allocated numeric totals leave the adapter.
function detail(session: MeteredSession, meter: ContextMeter, breakdown: Breakdown): Usage["context"] {
  try {
    const { categories } = meter.buildSessionContextView(session, breakdown);
    const allocated = meter.allocateUsage(categories, breakdown.usedTokens);
    if (!allocated) return;
    const tokens = categories.map(category => allocated.get(category));
    if (!tokens.every(value => value !== undefined)) return;
    return { tokens, free: breakdown.freeTokens, reserve: breakdown.autoCompactBufferTokens };
  } catch {
    // A missing attribution must not erase a valid provider report.
    return undefined;
  }
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
type TokenCounts = Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite">;
export type PredictionUsage = TokenCounts & { total: number; cost?: number };
export type SideUsage = TokenCounts & { totalTokens: number; tokensMissing?: boolean; cost?: { total?: number } };

// Failed transports can report an all-zero placeholder. Never present it as a measured call.
export function predictionUsage(value?: SideUsage): PredictionUsage | undefined {
  if (!value || value.tokensMissing) return;
  const { input, output, cacheRead, cacheWrite, totalTokens: total } = value;
  if (!total || ![input, output, cacheRead, cacheWrite, total].every(count)) return;
  const cost = value.cost?.total;
  return { input, output, cacheRead, cacheWrite, total,
    ...(cost !== undefined && Number.isFinite(cost) && cost >= 0 ? { cost } : {}) };
}

export function publicUsage(value?: Usage): Usage | undefined {
  if (!value || typeof value.model !== "string" || !/^[\w.:/-]{1,128}$/.test(value.model)) return;
  const { model, capacity, threshold, used, categories, input, output, cacheRead, cacheWrite, total, cost, missing } = value;
  if (!Array.isArray(categories) || categories.length !== 6 || !categories.every(count) ||
      ![capacity, used, input, output, cacheRead, cacheWrite, total, missing].every(count) ||
      !capacity || (threshold !== undefined && (!count(threshold) || !threshold || threshold > capacity)) ||
      !Number.isFinite(cost) || cost < 0) return;
  const result: Usage = { model, capacity, threshold, used, categories, input, output, cacheRead, cacheWrite, total, cost, missing };
  if (publicAccount(value.account)) result.account = value.account;
  if (value.budget) {
    const { total, spent, hard } = value.budget;
    if ((total === null || count(total)) && count(spent) && typeof hard === "boolean")
      result.budget = { total, spent, hard };
  }
  for (const key of ["selectedEffort", "resolvedEffort"] as const) {
    const level = value[key];
    if (typeof level === "string" && /^[a-z][a-z_-]{0,31}$/.test(level)) result[key] = level;
  }
  if (value.context) {
    const { tokens, free, reserve } = value.context;
    if (Array.isArray(tokens) && tokens.length === 10 && tokens.every(count) &&
        tokens.reduce((sum, amount) => sum + amount, 0) === used &&
        count(free) && count(reserve) && free + reserve === Math.max(0, capacity - used)) {
      result.context = { tokens, free, reserve };
    }
  }
  return result;
}

export function measure(session: MeteredSession, meter: ContextMeter, completed = false, account?: string) {
  try {
    const { tokens, cost, tokensMissingCalls } = session.getSessionStatsWithoutAiu();
    const context = meter.computeSessionContextBreakdown(session);
    return publicUsage({
      ...tokens, cost, missing: tokensMissingCalls ?? 0, model: session.model?.id ?? "",
      ...(completed && { account, budget: session.sessionManager?.getTurnBudget(),
        selectedEffort: session.configuredThinkingLevel?.(),
        resolvedEffort: session.autoResolvedThinkingLevel?.() ?? session.thinkingLevel }),
      capacity: context.contextWindow, threshold: context.thresholdTokens, used: context.usedTokens,
      context: detail(session, meter, context),
      categories: context.categories.map(group => group.tokens),
    });
  } catch {
    // A reporting failure must never turn a completed answer into an ambiguous delivery.
    return undefined;
  }
}
