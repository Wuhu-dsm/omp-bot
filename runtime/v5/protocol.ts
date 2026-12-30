import { z } from "zod";

export type End = "completed" | "failed" | "cancelled" | "uncertain";
export type State = z.infer<typeof state>;
export type PromptChip = z.infer<typeof promptChip>;
export type Submit = { conversation: string; request: string } & (
  { text: string; version?: string; images?: string[]; mode?: "steer" | "followUp"; retryOf?: string; chips?: PromptChip[] }
  | { target: string; version: string }
);
export type Resolution = {
  id: string;
  request: string;
  token: string;
  action: "confirm" | "abandon" | "retry";
  acceptReplayRisk?: boolean;
};
const decision = z.enum(["once", "deny"]);
export type Decision = z.infer<typeof decision>;

const name = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const entry = z.string().min(1).max(256);
const version = z.string().min(1).max(256);
const page = {
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};
const part = {
  conversation: name,
  leaf: entry.optional(),
  version,
  id: entry,
  offset: z.number().int().nonnegative().optional(),
};
const rpcId = z.union([name, z.number().int().nonnegative()]);
const envelope = { jsonrpc: z.literal("2.0"), id: rpcId };
function request<T extends string, U extends z.ZodRawShape>(method: T, params: U) {
  return z.strictObject({ ...envelope, method: z.literal(method), params: z.strictObject(params) });
}
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const scope = z.enum(["file", "m", "chat", "git", "int", "ssh", "s"]);
const mention = z.strictObject({
  kind: scope, title: z.string().min(1).max(512), detail: z.string().max(512),
  facts: z.strictObject({ context: z.string().max(48), price: z.string().max(48) }).optional(),
  value: z.string().min(1).max(1024), replacement: z.string().min(1).max(1025), directory: z.boolean(),
});
const promptChip = z.strictObject({
  offset: z.number().int().min(0).max(32768),
  length: z.number().int().min(0).max(32768),
  label: z.string().regex(/^〔(?:图片|文档|粘贴|引用) #[1-9][0-9]{0,8}〕$/u),
  imageIndex: z.number().int().min(0).max(15).optional(),
  reference: z.strictObject({
    kind: scope,
    title: z.string().min(1).max(64).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u),
  }).optional(),
});
const chips = z.array(promptChip).min(1).max(64).optional();
const deliveryMode = z.enum(["steer", "followUp"]);
const submitParams = {
    images: z.array(sha256).min(1).max(16).optional(),
    request: name,
    conversation: name,
    text: z.string().max(32768),
    model: z.string().min(1).max(128).optional(),
    version: version.optional(),
    chips,
};
const topic = {
  conversation: name, id: z.string().regex(/^side-[a-fA-F0-9-]{36}$/),
  note: z.string().max(1800), title: z.string().max(96), branch: z.boolean(),
};
const methods = z.discriminatedUnion("method", [
  request("hello", {
    version: z.literal(1),
    token: z.string().length(64),
    capabilities: z.array(name).max(16).optional(),
  }),
  request("attachments.put", {
    conversation: name,
    request: name,
    index: z.number().int().min(0).max(15),
    offset: z.number().int().min(0),
    total: z.number().int().positive().max(20 * 1024 * 1024),
    sha256,
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
    data: z.string().min(1).max(174764).base64(),
  }),
  request("runs.submit", submitParams),
  request("runs.retry", { conversation: name, id: name, request: name, version: version.optional() }),
  request("queue.list", { conversation: name }),
  request("queue.add", { ...submitParams, mode: deliveryMode }),
  request("queue.edit", {
    conversation: name, id: name, request: name, text: submitParams.text, images: submitParams.images, chips,
    keepImages: z.array(z.number().int().min(0).max(15)).max(16).optional(),
  }),
  request("queue.remove", { conversation: name, id: name }),
  request("queue.advance", { conversation: name, id: name }),
  request("runs.review", { id: name }),
  request("runs.resolve", {
    id: name,
    request: name,
    token: z.string().uuid(),
    action: z.enum(["confirm", "abandon", "retry"]),
    acceptReplayRisk: z.boolean().optional(),
  }),
  request("sessions.checkout", { request: name, conversation: name, target: entry, version }),
  request("runs.list", {
    conversation: name.optional(),
    before: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  request("runs.lookup", { request: name }),
  request("runs.forget", { id: name }),
  request("runs.get", { id: name }),
  request("runs.cancel", { id: name }),
  request("approvals.focus", { conversation: name.nullable() }),
  request("sessions.list", {}),
  request("sessions.page", page),
  request("sessions.edit", { conversation: name.nullable(), takeover: z.boolean().optional() }),
  request("sessions.snapshot", { conversation: name }),
  request("sessions.history", { ...page, conversation: name, leaf: entry.optional() }),
  request("sessions.search", {
    ...page,
    conversation: name.optional(),
    leaf: entry.optional(),
    query: z.string().min(1).max(512),
  }),
  request("sessions.branches", { ...page, conversation: name }),
  request("sessions.detail", part),
  request("attachments.read", { ...part, index: z.number().int().nonnegative() }),
  request("asides.list", { before: z.number().int().positive().optional() }),
  request("asides.save", topic),
  request("editor.complete", { scope: z.enum(["file", "git", "chat"]), query: z.string().max(512) }),
  request("editor.mentions", {
    token: z.string().startsWith("@").max(512), scope: scope.optional(),
    aliases: z.array(z.string().max(64)).max(128), protectAlias: z.string().max(64).optional(),
    sessions: z.array(z.strictObject({ conversation: name, title: z.string().min(1).max(256) })).max(128),
  }),
  request("editor.predict", { before: z.string().max(20000), prefix: z.string().min(1).max(96) }),
  request("editor.sentence", { conversation: name, turn: name, allowCharge: z.literal(true) }),
  request("editor.feedback", { ticket: z.string().uuid(), accepted: z.boolean() }),
  request("usage.dashboard", { refresh: z.boolean() }),
  request("service.info", {}),
  request("service.stop", {}),
  request("service.status", {}),
  request("runner.release", {}),
]).refine(req => {
  if (req.method !== "queue.edit" && req.method !== "queue.add" && req.method !== "runs.submit") return true;
  const { text, images } = req.params;
  return text.length > 0 || !!images?.length ||
    (req.method === "queue.edit" && req.params.chips?.some(c => c.imageIndex !== undefined) === true);
});
export const api = z.union([
  methods,
  z.strictObject({
    ...envelope,
    id: z.string().uuid(),
    result: z.strictObject({ decision }),
  }),
]);
export type Request = z.infer<typeof api>;

const count = z.number().int().nonnegative();
const positive = z.number().int().positive();
const uuid = z.string().uuid();
const state = z.enum([
  "resolved",
  "queued",
  "preparing",
  "running",
  "waiting",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
  "uncertain",
]);
const task = z.strictObject({
  id: name,
  conversation: name,
  state,
  seq: positive,
  reason: z.string().nullable(),
});
const admitted = task.extend({ duplicate: z.boolean() });
const conversation = name.nullable();
const category = z.enum([
  "MarkdownText",
  "Thinking",
  "FileRead",
  "FileEdit",
  "ShellExec",
  "WebAndSearch",
  "AgentAndPlan",
  "MemoryAndMeta",
]);
const publicPart = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), text: z.string() }),
  z.strictObject({ type: z.literal("toolCall"), id: z.string(), name: z.string(), arguments: z.unknown() }),
  z.strictObject({
    type: z.literal("attachment"),
    index: count,
    media: z.enum(["image", "audio", "artifact"]),
    mimeType: z.string(),
  }),
  z.strictObject({ type: z.literal("video"), hasPreview: z.boolean(), originalStored: z.literal(false) }),
  z.strictObject({ type: z.literal("unsupported") }),
]);
const predictionUsage = z.strictObject({
  input: count, output: count, cacheRead: count, cacheWrite: count, total: positive, cost: z.number().nonnegative().optional(),
});
export type PredictionUsage = z.infer<typeof predictionUsage>;
const usage = z.strictObject({
  model: z.string().min(1).max(128), capacity: positive, threshold: positive.optional(), used: count,
  context: z.strictObject({ tokens: z.array(count).length(10), free: count, reserve: count }).optional(),
  categories: z.array(count).length(6), input: count, output: count, cacheRead: count, cacheWrite: count,
  total: count, cost: z.number().nonnegative(), missing: count,
});
const message = z.strictObject({
  thinking: z.string().optional(),
  id: entry,
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  truncated: z.literal(true).optional(),
  chips,
});

const chunk = z.strictObject({
  offset: count,
  total: positive,
  next: positive.nullable(),
  mimeType: z.string(),
  sha256,
  data: z.string().base64(),
});
const history = z.strictObject({
  items: z.array(
    z.strictObject({
      id: entry,
      role: z.string(),
      conversation: name,
      version,
      text: z.string(),
      canSelect: z.boolean(),
      active: z.boolean().optional(),
      parts: z.array(publicPart).optional(),
      chips,
      category,
      thinking: z.string().optional(),
      truncated: z.literal(true).optional(),
      bytes: positive.optional(),
      sha256: sha256.optional(),
      firstKeptEntryId: entry.optional(),
      stop: z.string().optional(),
      tool: z
        .strictObject({ name: z.string().optional(), call: z.string().optional(), isError: z.boolean() })
        .optional(),
      execution: z
        .strictObject({
          exitCode: z.number().optional(),
          cancelled: z.boolean().optional(),
          truncated: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
  next: z.string().nullable(),
  version,
});
const action = z.enum(["confirm", "abandon", "retry"]);
const review = z.strictObject({
  id: name,
  conversation: name,
  reason: z.string().nullable(),
  kind: z.enum(["prompt", "checkout"]),
  token: uuid,
  validForMs: count,
  version,
  recentIds: z.array(entry),
  input: z.string().optional(),
  target: entry.optional(),
  priorDecisionCount: count,
  retryCount: count,
  priorDecisions: z.array(z.strictObject({ decision, decided: positive, currentAttempt: z.boolean() })),
  hasCompletionEvidence: z.boolean(),
  canRetry: z.boolean(),
  replayMayRepeatEffects: z.literal(true),
});
export const errors = [
  "request_conflict",
  "already_connected",
  "busy",
  "not_found",
  "history_unavailable",
  "version_required",
  "not_uncertain",
  "stale_review",
  "unsafe_retry",
  "stale_cursor",
  "invalid_branch",
  "attachment_unavailable",
  "bad_offset",
  "stale_version",
  "read_busy",
  "invalid_query",
  "read_only",
  "runner_unavailable",
  "not_configured",
  "stopping",
  "capability_required",
  "forbidden",
  "unavailable",
] as const;
export const failure = z.strictObject({
  ...envelope,
  error: z.strictObject({ code: z.literal(-32000), message: z.enum(errors) }),
});
const sessions = z.array(task.omit({ reason: true }));
const access = z.strictObject({ conversation, access: z.enum(["edit", "observe", "locked"]) });
export const desktopCapabilities = ["desktop", "serviceStop", "editor", "queue", "usageDashboard"] as const;
const cost = z.number().nonnegative();
const daily = z.strictObject({
  day: z.string().date(), level: count.max(4), requests: count, cost,
});
const quotaWindow = z.strictObject({
  label: z.string().min(1).max(100), windowTag: z.string().max(40).optional(),
  status: z.enum(["ok", "warning", "exhausted", "unknown"]).optional(),
  fraction: z.number().nonnegative().optional(), resetAt: positive.optional(), amount: z.string().max(100).optional(),
});
export const dashboard = z.strictObject({
  generatedAt: positive, partial: z.boolean(), priced: z.boolean(),
  quotaStatus: z.enum(["available", "unsupported", "unavailable"]),
  providers: z.array(z.strictObject({
    provider: name, name: z.string().max(100), windows: z.array(quotaWindow).max(64),
  })).max(16),
  days: z.array(daily).min(365).max(371), busiest: daily.optional(),
  totalRequests: count, monthRequests: count, totalCost: cost, monthCost: cost, activeDays: count, longestStreak: count,
  models: z.array(z.strictObject({
    provider: z.string().max(96), model: z.string().max(128), requests: count, input: count, output: count,
    cacheRead: count, cacheWrite: count, total: count, cost, missing: count,
  })).max(512),
});
const queue = z.strictObject({
  items: z.array(z.strictObject({ id: name, text: submitParams.text, images: count, mode: deliveryMode, chips })).max(32),
  active: task.optional(),
});
const results = {
  hello: z.strictObject({
    version: z.literal(1),
    epoch: positive,
    capabilities: z.array(z.enum(desktopCapabilities)).optional(),
  }),
  "runs.submit": admitted,
  "runs.retry": admitted,
  "queue.list": queue,
  "queue.add": queue,
  "queue.edit": queue,
  "queue.remove": queue,
  "queue.advance": queue,
  "runs.review": review,
  "runs.resolve": z.strictObject({ id: name, request: name, action, duplicate: z.boolean() }),
  "runs.list": z.array(task),
  "runs.lookup": task.nullable(),
  "runs.forget": z.strictObject({ cleared: z.boolean() }),
  "runs.get": task,
  "runs.cancel": task,
  "approvals.focus": z.strictObject({ conversation }),
  "sessions.edit": access,
  "sessions.checkout": admitted,
  "sessions.list": sessions,
  "sessions.page": z.strictObject({ items: sessions, next: z.string().nullable(), revision: count }),
  "sessions.snapshot": z.strictObject({ items: z.array(message), usage: usage.optional(), version: version.nullable(), hasEarlier: z.literal(true).optional() }),
  "sessions.history": history,
  "sessions.search": history,
  "sessions.branches": history,
  "sessions.detail": chunk,
  "attachments.read": chunk,
  "attachments.put": z.strictObject({ next: positive }),
  "service.stop": z.strictObject({ stopping: z.literal(true), active: count }),
  "asides.list": z.strictObject({ items: z.array(z.strictObject(topic)).max(32), next: positive.optional(), automatic: z.boolean() }),
  "asides.save": z.strictObject({ saved: z.literal(true) }),
  "editor.complete": z.strictObject({ items: z.array(z.string().max(512)).max(60) }),
  "editor.mentions": z.strictObject({
    scope, typed: z.string().min(1).max(512).optional(), items: z.array(mention).max(60),
    protection: z.strictObject({ input: z.string().max(64), id: z.string().min(1).max(64) }).optional(),
  }),
  "editor.sentence": z.strictObject({
    ticket: z.string().uuid().optional(), suffix: z.string().max(512).optional(), usage: predictionUsage.optional(),
  }),
  "editor.predict": z.strictObject({ ticket: z.string().uuid().optional(), suffix: z.string().max(512).optional() }),
  "editor.feedback": z.strictObject({ saved: z.boolean() }),
  "usage.dashboard": dashboard,
  "service.info": z.strictObject({
    configured: z.boolean(),
    running: z.boolean(),
    stopping: z.boolean(),
    active: count,
    model: z.string().optional(),
    chatOnly: z.literal(true).optional(),
    vision: z.boolean().optional(),
    memoryMiB: count.optional(),
  }),
  "service.status": z.strictObject({
    epoch: positive,
    pid: positive,
    runnerPid: positive.nullable(),
    resident: count,
    indexHits: count,
    changes: count,
  }),
  "runner.release": z.strictObject({ requested: z.literal(true) }),
} satisfies Record<z.infer<typeof methods>["method"], z.ZodType>;

const response = z.strictObject({ ...envelope, result: z.unknown() });
export function success(method: keyof typeof results, value: unknown) {
  const frame = response.parse(value);
  return { ...frame, result: results[method].parse(frame.result) };
}

function push<T extends string, U extends z.ZodRawShape>(method: T, params: U) {
  return z.strictObject({
    jsonrpc: envelope.jsonrpc,
    method: z.literal(method),
    params: z.strictObject(params),
  });
}
export const event = z.discriminatedUnion("method", [
  push("service.stopping", { ...results["service.info"].shape, stopping: z.literal(true) }),
  push("sessions.access", access.shape),
  push("run.changed", task.shape),
  push("message.delta", { id: name, seq: positive, text: z.string() }),
  push("approval.closed", { id: name, token: uuid }),
  push("approval.rejected", { token: uuid }),
  push("approval.request", {
    id: name,
    conversation: name,
    description: z.string(),
    expires: positive,
  }).extend({ id: uuid }),
]);
