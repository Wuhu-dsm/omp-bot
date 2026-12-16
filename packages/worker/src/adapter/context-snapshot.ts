/** 只在整轮结算时采样一次，实时与冷读共用同一份统计。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { buildSessionContextView } from "@oh-my-pi/pi-coding-agent/session/context-view";
import type { ContextViewData } from "@oh-my-pi/pi-coding-agent/session/context-view-model";
import type { CacheUsage, ContextCategory, ContextSnapshot } from "@omp-bot/protocol";
import { createContextPreview } from "./context-preview.ts";

/** 与 /context 一样按最大余数法分摊已用量；不引入终端面板及其渲染依赖。 */
function allocate(categories: ContextViewData["categories"], used: number) {
  const weight = categories.reduce((sum, item) => sum + item.tokens, 0);
  if (!weight) return;
  const counts: Partial<Record<ContextCategory, number>> = {};
  let remaining = used;
  const shares = categories.map(({ id, tokens }) => {
    const exact = tokens * used / weight;
    const whole = Math.floor(exact);
    counts[id] = whole;
    remaining -= whole;
    return { id, remainder: exact - whole };
  });
  shares.sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < remaining; i++) counts[shares[i].id]!++;
  return counts;
}

/** 只统计当前分支的助手输入；SDK 状态栏的缓存计数会在压缩时清零，不能充当全会话累计。 */
function cacheUsage(session: AgentSession, anchorId: string) {
  let read = 0, total = 0;
  let current = false;
  let lastCache: CacheUsage | undefined;
  for (const entry of session.sessionManager.getBranchView()) {
    if (entry.id === anchorId) current = true;
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const usage = entry.message.usage;
    if (current) lastCache = undefined;
    if (!usage || usage.tokensMissing) continue;
    const input = usage.input + usage.cacheRead + usage.cacheWrite;
    read += usage.cacheRead;
    total += input;
    if (current && input > 0) lastCache = { read: usage.cacheRead, total: input };
  }
  return { lastCache, sessionCache: total > 0 ? { read, total } : undefined };
}

/** 只采样一次，结算统计与内核内的预览使用同一份视图。 */
export function contextSnapshot(session: AgentSession, anchorId: string) {
  const model = session.model;
  if (!model) return;
  const { breakdown, categories } = buildSessionContextView(session);
  const context: ContextSnapshot = {
    provider: model.provider, modelId: model.id, tokens: breakdown.usedTokens, contextWindow: breakdown.contextWindow,
    categories: allocate(categories, breakdown.usedTokens), reserve: breakdown.autoCompactBufferTokens,
    compactions: session.sessionManager.getCompactionCount(), ...cacheUsage(session, anchorId),
  };
  return { context, preview: createContextPreview(anchorId, categories, session) };
}
