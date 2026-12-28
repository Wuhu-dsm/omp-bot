/** Numeric-only projections, except for the model ID. Never persist SDK objects, paths or prompts. */
export type Usage = {
  model: string;
  capacity: number;
  threshold?: number;
  used: number;
  categories: number[];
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
export type ContextMeter = (session: MeteredSession) => {
  contextWindow: number;
  usedTokens: number;
  thresholdTokens?: number;
  categories: { id: string; tokens: number }[];
};

// Stable presentation order even when the SDK changes the order of its list.
const groups = ["systemPrompt", "systemTools", "systemContext", "instructionFiles", "skills", "messages"];
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function publicUsage(value?: Usage): Usage | undefined {
  if (!value || typeof value.model !== "string" || !/^[\w.:/-]{1,128}$/.test(value.model)) return;
  const { model, capacity, threshold, used, categories, input, output, cacheRead, cacheWrite, total, cost, missing } = value;
  if (!Array.isArray(categories) || categories.length !== groups.length || !categories.every(count) ||
      ![capacity, used, input, output, cacheRead, cacheWrite, total, missing].every(count) ||
      !capacity || (threshold !== undefined && (!count(threshold) || !threshold || threshold > capacity)) ||
      !Number.isFinite(cost) || cost < 0) return;
  return { model, capacity, threshold, used, categories, input, output, cacheRead, cacheWrite, total, cost, missing };
}

export function measure(session: MeteredSession, meter: ContextMeter) {
  try {
    const { tokens, cost, tokensMissingCalls } = session.getSessionStatsWithoutAiu();
    const context = meter(session);
    return publicUsage({
      ...tokens, cost, missing: tokensMissingCalls ?? 0, model: session.model?.id ?? "",
      capacity: context.contextWindow, threshold: context.thresholdTokens, used: context.usedTokens,
      categories: groups.map(key => context.categories.find(group => group.id === key)?.tokens ?? 0),
    });
  } catch {
    // A reporting failure must never turn a completed answer into an ambiguous delivery.
    return undefined;
  }
}
