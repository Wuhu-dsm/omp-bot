import { z } from "zod";
import { count, model, name, positive, providerHandle } from "./public-values.ts";

const cost = z.number().nonnegative();
const daily = z.strictObject({
  day: z.string().date(), level: count.max(4), requests: count, cost,
});
const quotaWindow = z.strictObject({
  label: z.string().min(1).max(100), windowTag: z.string().max(40).optional(),
  status: z.enum(["ok", "warning", "exhausted", "unknown"]).optional(),
  fraction: z.number().nonnegative().optional(), resetAt: positive.optional(), amount: z.string().max(100).optional(),
});
const quotaLimit = z.strictObject({
  label: quotaWindow.shape.label, status: quotaWindow.shape.status,
  unit: z.enum(["percent", "tokens", "requests", "credits", "usd", "kwh", "minutes", "bytes", "unknown"]),
  used: z.number().optional(), limit: z.number().optional(), remaining: z.number().optional(),
  usedFraction: z.number().optional(), remainingFraction: z.number().optional(),
  durationMs: positive.optional(), resetAt: positive.optional(),
});
const percent = z.number().min(0).max(100);
const modelTotals = z.array(z.strictObject({
    provider: z.string().max(96), model: z.string().max(128), requests: count, input: count, output: count,
    cacheRead: count, cacheWrite: count, total: count, cost, missing: count,
  })).max(512);
const quota = z.strictObject({
  provider: name, fetchedAt: positive, limits: z.array(quotaLimit).max(64),
  resetCredits: z.strictObject({ bankedCount: count, redeemableCount: count, expiresAt: positive.optional() }).optional(),
});
const accountQuota = z.strictObject({
  provider: providerHandle, account: providerHandle, report: quota.optional(),
}).refine(row => !row.report || row.report.provider === row.provider);
const usageDetails = z.strictObject({
  advisors: modelTotals.optional(),
  timeZone: z.string().regex(/^[A-Za-z0-9_+./-]{1,96}$/),
  quota: quota.optional(),
  accountQuotas: z.array(accountQuota).refine(rows =>
    new Set(rows.map(row => row.provider + ":" + row.account)).size === rows.length).optional(),
  policy: z.strictObject({
    defaultReservePct: percent,
    accounts: z.array(z.strictObject({
      provider: name, id: providerHandle, expiresAt: positive.optional(), priority: z.number().optional(),
      reservePct: percent.optional(), reclaimAbovePct: percent.optional(),
    })).max(32),
  }).optional(),
  attribution: z.array(z.strictObject({
    provider: name, account: providerHandle, model, requests: positive, tokens: count.optional(), cost: cost.optional(),
    input: count.optional(), output: count.optional(), cacheRead: count.optional(), cacheWrite: count.optional(),
  })).max(512).optional(),
  budgets: z.array(z.strictObject({
    model, limit: count, remaining: count, unit: z.literal("turns"), paused: z.boolean(),
  }).refine(row => row.remaining <= row.limit && row.paused === (row.remaining === 0))).max(64).optional(),
});
export const dashboard = z.strictObject({
  details: usageDetails.optional(),
  generatedAt: positive, partial: z.boolean(), priced: z.boolean(),
  quotaStatus: z.enum(["available", "unsupported", "unavailable"]),
  providers: z.array(z.strictObject({
    provider: name, name: z.string().max(100), windows: z.array(quotaWindow).max(64),
  })),
  days: z.array(daily).min(365).max(371), busiest: daily.optional(),
  totalRequests: count, monthRequests: count, totalCost: cost, monthCost: cost, activeDays: count, longestStreak: count,
  models: modelTotals,
});
