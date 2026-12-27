import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { computeSessionContextBreakdownWithSavings } from "@oh-my-pi/pi-coding-agent/session/context-usage-runtime";

// Only numerical usage and model names cross the boundary. The raw model,
// provider report, account scope, provider headers and notes stay in the SDK.
export async function sessionFigures(session: AgentSession, context: boolean) {
	const stats = session.getSessionStatsWithoutAiu();
	const result = {
		...stats.tokens,
		costMicros: Math.round(stats.cost * 1_000_000),
		missing: stats.tokensMissingCalls ?? 0,
	};
	if (context) {
		const b = await computeSessionContextBreakdownWithSavings(session);
		return {
			...result,
			breakdown: {
				used: b.usedTokens,
				window: b.contextWindow,
				threshold: b.thresholdTokens,
				free: b.freeTokens,
				reserve: b.autoCompactBufferTokens,
				categories: b.categories.map(({ id, tokens }) => ({ id, tokens })),
			},
		};
	}
	const models = new Map<
		string,
		{ model: string; input: number; output: number; cached: number; calls: number; costMicros: number }
	>();
	for (const message of session.messages) {
		if (message.role !== "assistant" || !message.usage) continue;
		const model = message.provider + "/" + message.model;
		const row = models.get(model) ?? { model, input: 0, output: 0, cached: 0, calls: 0, costMicros: 0 };
		row.input += message.usage.input + message.usage.cacheRead + message.usage.cacheWrite;
		row.output += message.usage.output;
		row.cached += message.usage.cacheRead;
		row.costMicros += Math.round((message.usage.cost?.total ?? 0) * 1_000_000);
		row.calls++;
		models.set(model, row);
	}
	const model = session.model;
	let reports = session.cachedUsageReports;
	if (model && session.modelRegistry.isUsingOAuth(model)) {
		reports = (await session.fetchUsageReports(AbortSignal.timeout(4000)).catch(() => null)) ?? reports;
	}
	const limits = reports
		?.filter(r => r.provider === model?.provider)
		.flatMap(r =>
			r.limits.map(limit => {
				const a = limit.amount;
				const fraction =
					a.usedFraction ??
					(a.remainingFraction !== undefined
						? 1 - a.remainingFraction
						: a.limit && a.used !== undefined
							? a.used / a.limit
							: undefined);
				return {
					label: limit.scope.modelId ?? model?.id,
					window: limit.window?.id,
					fraction,
					unit: a.unit,
					used: a.used,
					limit: a.limit,
					remaining: a.remaining,
					reset: limit.window?.resetsAt,
				};
			}),
		)
		.slice(0, 24);
	return { ...result, limits, models: [...models.values()] };
}
