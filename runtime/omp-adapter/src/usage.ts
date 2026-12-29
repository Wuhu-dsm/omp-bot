/** Numeric-only projections, except for the model ID. Never persist SDK objects, paths or prompts. */
export type Usage = {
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
};
export type MeteredSession = {
  model?: { id: string };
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
  categories: { id: string; tokens: number }[];
};

type Category = { id: string };
export type ContextMeter = {
  computeSessionContextBreakdown(session: MeteredSession): Breakdown;
  buildSessionContextView(session: MeteredSession, breakdown: Breakdown): { categories: Category[] };
  allocateUsage(categories: Category[], used: number): Map<Category, number> | undefined;
};

const detailIds = [
  "system-prompt", "instruction-files", "skills", "built-in-tools", "custom-tools",
  "user-messages", "assistant-messages", "assistant-thinking", "tool-calls", "tool-output",
];

// The SDK view contains private entry text. Only its allocated numeric totals leave the adapter.
function detail(session: MeteredSession, meter: ContextMeter, breakdown: Breakdown): Usage["context"] {
  try {
    const { categories } = meter.buildSessionContextView(session, breakdown);
    const allocated = meter.allocateUsage(categories, breakdown.usedTokens);
    if (!allocated) return;
    const tokens: number[] = [];
    for (const id of detailIds) {
      const category = categories.find(row => row.id === id);
      const value = category && allocated.get(category);
      if (value === undefined) return;
      tokens.push(value);
    }
    return { tokens, free: breakdown.freeTokens, reserve: breakdown.autoCompactBufferTokens };
  } catch {
    // A missing attribution must not erase a valid provider report.
    return undefined;
  }
}

// Stable presentation order even when the SDK changes the order of its list.
const groups = ["systemPrompt", "systemTools", "systemContext", "instructionFiles", "skills", "messages"];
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
  if (!Array.isArray(categories) || categories.length !== groups.length || !categories.every(count) ||
      ![capacity, used, input, output, cacheRead, cacheWrite, total, missing].every(count) ||
      !capacity || (threshold !== undefined && (!count(threshold) || !threshold || threshold > capacity)) ||
      !Number.isFinite(cost) || cost < 0) return;
  const result: Usage = { model, capacity, threshold, used, categories, input, output, cacheRead, cacheWrite, total, cost, missing };
  if (value.context) {
    const { tokens, free, reserve } = value.context;
    if (Array.isArray(tokens) && tokens.length === detailIds.length && tokens.every(count) &&
        tokens.reduce((sum, amount) => sum + amount, 0) === used &&
        count(free) && count(reserve) && free + reserve === Math.max(0, capacity - used)) {
      result.context = { tokens, free, reserve };
    }
  }
  return result;
}

export function measure(session: MeteredSession, meter: ContextMeter) {
  try {
    const { tokens, cost, tokensMissingCalls } = session.getSessionStatsWithoutAiu();
    const context = meter.computeSessionContextBreakdown(session);
    return publicUsage({
      ...tokens, cost, missing: tokensMissingCalls ?? 0, model: session.model?.id ?? "",
      capacity: context.contextWindow, threshold: context.thresholdTokens, used: context.usedTokens,
      context: detail(session, meter, context),
      categories: groups.map(key => context.categories.find(group => group.id === key)?.tokens ?? 0),
    });
  } catch {
    // A reporting failure must never turn a completed answer into an ambiguous delivery.
    return undefined;
  }
}
