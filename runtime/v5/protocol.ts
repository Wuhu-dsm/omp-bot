import { secretList, secretAction, secretTicket, secretChange } from "./secret-values.ts";
import { z } from "zod";
import { center, filter, modelChange, cycle } from "./model-center.ts";
import {
  settingsQuery, settingsEdit, settingsDecision, settingsPage, settingsTicket, settingsChange, shortcutQuery, shortcutMap,
} from "./preference-values.ts";
import {
  name, count, positive, uuid, effort, model, localServer, catalog, commands, settingList, providerList, providerHandle,
  scope, mention, chips, type PromptChip,
  toolCallId, progress, tools, localCatalog, loginGroups, loginChoice, signedIn, signedOut, authorizing, deviceStatus, signInAnswer,
} from "./public-values.ts";
import { dashboard } from "./usage-values.ts";
import { customProviderDirectory, customProviderRequest } from "./provider-config.ts";
export { dashboard };
export { catalog, commands, settingList, type Catalog, type ToolSnapshot, type ToolProgress,
  type LocalCatalog, type PromptChip } from "./public-values.ts";


export type End = "completed" | "failed" | "cancelled" | "uncertain";
export type State = z.infer<typeof state>;
const operation = z.enum(["fresh", "clear", "reload", "shake", "compact", "handoff", "extended-context"]);
export type SessionAction = { operation: z.infer<typeof operation>; argument: string; version: string };
export type Submit = { conversation: string; request: string } & (
  { text: string; taskModel?: string; working?: true; model?: string; effort?: string; version?: string; images?: string[]; mode?: "steer" | "followUp"; retryOf?: string; chips?: PromptChip[] }
  | { target: string; version: string; summarize?: boolean; model?: string; effort?: string }
  | (SessionAction & { model?: string; effort?: string })
);
export type Resolution = {
  id: string;
  request: string;
  token: string;
  action: "confirm" | "abandon" | "retry";
  acceptReplayRisk?: boolean;
};
const decision = z.enum(["once", "deny", "session"]);
export type Decision = z.infer<typeof decision>;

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
const deliveryMode = z.enum(["steer", "followUp"]);
const choice = { model: model.optional(), effort: effort.optional() };
const submitParams = {
    taskModel: model.optional(),
    images: z.array(sha256).min(1).max(16).optional(),
    request: name,
    conversation: name,
    text: z.string().max(32768),
    ...choice,
    version: version.optional(),
    chips,
};
const topic = {
  conversation: name, id: z.string().regex(/^side-[a-fA-F0-9-]{36}$/),
  note: z.string().max(1800), title: z.string().max(96), branch: z.boolean(),
};
const scopedServer = { conversation: name, server: localServer, generation: z.string().uuid() };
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
  request("commands.list", {}),
  request("settings.list", {}),
  request("secrets.list", { conversation: name }),
  request("secrets.stage", secretAction),
  request("secrets.finish", settingsDecision),
  request("settings.view", settingsQuery),
  request("settings.shortcuts", shortcutQuery),
  request("settings.stage", settingsEdit),
  request("settings.finish", settingsDecision),
  request("providers.methods", {}),
  request("providers.login", loginChoice),
  request("providers.logout", { ...loginChoice, scope: z.enum(["local", "remote"]) }),
  request("providers.cancel", { conversation: name, account: providerHandle, attempt: uuid.optional() }),
  request("providers.deviceStatus", { attempt: uuid }),
  request("providers.answer", signInAnswer),
  request("providers.list", { conversation: name.optional() }),
  request("providers.custom", {}),
  request("providers.configureCustom", customProviderRequest),
  request("providers.choose", { conversation: name, provider: providerHandle, account: providerHandle.optional(),
    model: model.optional() }),
  request("models.browse", filter),
  request("models.configure", { conversation: name, revision: settingsChange.shape.revision,
    confirm: z.boolean(), scope: z.enum(["session", "desktop"]).optional(), change: modelChange }),
  request("models.cycle", cycle),
  request("models.list", { conversation: name.optional() }),
  request("models.choose", { conversation: name, model, effort: effort.optional(), role: name.optional(),
    fromEffort: effort.optional() }),
  request("models.reset", { conversation: name }),
  request("runs.submit", { ...submitParams, working: z.literal(true).optional() }),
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
  request("sessions.checkout", { request: name, conversation: name, target: entry, version, summarize: z.boolean().optional() }),
  request("sessions.manage", { request: name, conversation: name, operation, argument: z.string().max(4096), version }),
  request("runs.list", {
    conversation: name.optional(),
    before: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  request("runs.lookup", { request: name }),
  request("runs.forget", { id: name }),
  request("runs.get", { id: name }),
  request("runs.cancel", { id: name }),
  request("mcp.catalog", { conversation: name }),
  request("mcp.reconnect", scopedServer),
  request("mcp.prompt", { ...scopedServer, prompt: name, tokens: z.array(z.string().max(96)).max(4) }),
  request("tools.revoke", { conversation: name }),
  request("tools.list", { conversation: name }),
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
  request("asides.routing", {}),
  request("asides.list", { before: z.number().int().positive().optional() }),
  request("asides.save", topic),
  request("editor.protect", {
    conversation: name, title: z.string().regex(/^[\p{L}\p{Nd}_-]{0,48}$/u).max(48),
    value: z.string().min(1).max(16384),
  }),
  request("editor.protected", { conversation: name.optional() }),
  request("editor.complete", { scope: z.enum(["file", "git", "chat"]), query: z.string().max(512) }),
  request("editor.mentions", {
    token: z.string().startsWith("@").max(512), scope: scope.optional(), conversation: name.optional(),
    aliases: z.array(z.string().max(64)).max(128), protectAlias: z.string().max(64).optional(),
    sessions: z.array(z.strictObject({ conversation: name, title: z.string().min(1).max(256) })).max(128),
  }),
  request("editor.predict", { before: z.string().max(20000), prefix: z.string().min(1).max(96) }),
  request("editor.sentence", { conversation: name, turn: name, allowCharge: z.literal(true) }),
  request("editor.feedback", { ticket: z.string().uuid(), accepted: z.boolean() }),
  request("usage.dashboard", { refresh: z.boolean(), details: z.literal(true).optional() }),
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
  ...choice,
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
  budget: z.strictObject({ total: count.nullable(), spent: count, hard: z.boolean() }).optional(),
  account: providerHandle.optional(), selectedEffort: effort.optional(), resolvedEffort: effort.optional(),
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
        .strictObject({ name: z.string().optional(), call: z.string().optional(), isError: z.boolean(), unavailable: z.literal(true).optional() })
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
  kind: z.enum(["prompt", "checkout", "maintenance"]),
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
  "unsupported_effort",
  "quota_exceeded",
  "stopping",
  "capability_required",
  "forbidden",
  "unavailable",
] as const;
export const failure = z.strictObject({
  ...envelope,
  error: z.strictObject({ code: z.literal(-32000), message: z.enum(errors) }),
});
const sessions = z.array(task.omit({ reason: true }).extend({ summaryState: state.optional() }));
const access = z.strictObject({ conversation, access: z.enum(["edit", "observe", "locked"]) });
export const desktopCapabilities = ["desktop", "serviceStop", "editor", "queue", "usageDashboard", "usageDetails", "tools", "models", "richReply", "sessionActions", "preferences", "providers", "namedSecrets", "modelCenter", "deviceAuthorization", "providerInput"] as const;
const queue = z.strictObject({
  items: z.array(z.strictObject({ ...choice, id: name, text: submitParams.text, images: count, mode: deliveryMode, chips })).max(32),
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
  "commands.list": commands,
  "settings.list": settingList,
  "secrets.list": secretList,
  "secrets.stage": secretTicket,
  "secrets.finish": secretChange,
  "settings.view": settingsPage,
  "settings.shortcuts": shortcutMap,
  "settings.stage": settingsTicket,
  "settings.finish": settingsChange,
  "providers.methods": z.strictObject({ revision: sha256, groups: loginGroups }),
  "providers.login": z.union([signedIn, authorizing]),
  "providers.logout": signedOut,
  "providers.cancel": z.strictObject({ cancelled: z.boolean() }),
  "providers.deviceStatus": deviceStatus,
  "providers.answer": z.strictObject({ accepted: z.literal(true) }),
  "providers.list": providerList,
  "providers.custom": customProviderDirectory,
  "providers.configureCustom": customProviderDirectory,
  "providers.choose": providerList,
  "models.browse": center,
  "models.configure": settingsChange,
  "models.cycle": catalog,
  "models.list": catalog,
  "models.choose": catalog,
  "models.reset": catalog,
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
  "mcp.catalog": localCatalog,
  "mcp.reconnect": localCatalog,
  "mcp.prompt": z.strictObject({ text: z.string().min(1).max(512) }),
  "tools.list": tools,
  "tools.revoke": z.strictObject({ revoked: z.literal(true) }),
  "approvals.focus": z.strictObject({ conversation }),
  "sessions.edit": access,
  "sessions.checkout": admitted,
  "sessions.manage": admitted,
  "sessions.list": sessions,
  "sessions.page": z.strictObject({ items: sessions, next: z.string().nullable(), revision: count }),
  "sessions.snapshot": z.strictObject({ items: z.array(message),
    side: z.strictObject({ answer: name, branch: z.boolean(), mode: z.enum(["answer", "blocked", "suggestion"]),
      text: z.string().min(1).max(16384).optional() }).optional(), usage: usage.optional(), version: version.nullable(), hasEarlier: z.literal(true).optional() }),
  "sessions.history": history,
  "sessions.search": history,
  "sessions.branches": history,
  "sessions.detail": chunk,
  "attachments.read": chunk,
  "attachments.put": z.strictObject({ next: positive }),
  "service.stop": z.strictObject({ stopping: z.literal(true), active: count }),
  "asides.routing": z.strictObject({ automatic: z.boolean(), files: z.array(z.string().max(160)).max(512) }),
  "asides.list": z.strictObject({ items: z.array(z.strictObject(topic)).max(32), next: positive.optional(), automatic: z.boolean() }),
  "asides.save": z.strictObject({ saved: z.literal(true) }),
  "editor.protect": z.strictObject({ title: z.string().max(48), grant: z.uuidv4() }),
  "editor.protected": z.strictObject({ enabled: z.boolean(), items: z.array(z.strictObject({ title: z.string().max(48), grant: z.uuidv4() })).max(32) }),
  "editor.complete": z.strictObject({ items: z.array(z.string().max(512)).max(60) }),
  "editor.mentions": z.strictObject({
    scope, typed: z.string().min(1).max(512).optional(), items: z.array(mention).max(60), generation: z.uuidv4().optional(),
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
    project: z.literal(true).optional(),
    workspace: z.string().max(4096).optional(),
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
  push("run.changed", { ...task.shape, sessionSummary: z.strictObject({ id: name, state }).optional() }),
  push("message.delta", { id: name, seq: positive, text: z.string(),
    kind: z.enum(["summary", "replace"]).optional(), replaceBytes: z.number().int().nonnegative().optional() }),
  push("tool.changed", progress.shape),
  push("approval.closed", { id: name, token: uuid }),
  push("approval.rejected", { token: uuid }),
  push("approval.request", {
    id: name,
    conversation: name,
    description: z.string(),
    expires: positive,
    toolCallId: toolCallId.optional(),
    session: z.literal(true).optional(),
  }).extend({ id: uuid }),
]);

export const notify = (method: string, params: unknown) => event.parse({ jsonrpc: "2.0", method, params });
