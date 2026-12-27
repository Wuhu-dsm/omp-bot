import { z } from "zod";
import type { Binding } from "@omp-bot/omp-adapter/history";

export const parallelism = 4;
export type End = "completed" | "failed" | "cancelled" | "uncertain";
export type State = "resolved" | "queued" | "preparing" | "running" | "waiting" | "cancelling" | End;
export type Submit = { conversation: string; request: string } & (
  | { text: string; version?: string }
  | { target: string; version: string }
);
export type Resolution = {
  id: string;
  request: string;
  token: string;
  action: "confirm" | "abandon" | "retry";
  acceptReplayRisk?: boolean;
};
export type Key = { id: string; attempt: string };
export type Decision = "once" | "deny";
export type Result = { state: End; receipt?: string; reason?: string };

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
const methods = z.discriminatedUnion("method", [
  request("hello", { version: z.literal(1), token: z.string().length(64) }),
  request("runs.submit", {
    request: name,
    conversation: name,
    text: z.string().min(1).max(32768),
    version: version.optional(),
  }),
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
  request("runs.get", { id: name }),
  request("runs.cancel", { id: name }),
  request("approvals.focus", { conversation: name.nullable() }),
  request("sessions.list", {}),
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
  request("service.status", {}),
  request("runner.release", {}),
]);
export const api = z.union([
  methods,
  z.strictObject({
    ...envelope,
    id: z.string().uuid(),
    result: z.strictObject({ decision: z.enum(["once", "deny"]) }),
  }),
]);
export type Request = z.infer<typeof api>;
export type Prepare = Key & {
  conversation: string;
  input: string;
  binding: Binding | null;
  checkout?: { target: string; version: string };
  rewind?: string;
  retryVersion?: string;
};
export type Pending = { call: string; description: string; expires: number };
export type Snapshot = Key & {
  phase: "preparing" | "ready" | "executing" | "ended";
  binding?: Binding;
  checkpoint?: string;
  pending?: Pending;
  hint?: string;
  result?: Result;
};
export type Command =
  | { op: "attach"; version: 1; token: string; epoch: number }
  | { op: "prepare"; job: Prepare }
  | ({ op: "execute" | "abort" | "ack" } & Key)
  | ({ op: "decision"; call: string; decision: Decision } & Key)
  | { op: "release" };
export type Notice =
  | { op: "attached"; worker: string; pid: number; epoch: number; resident: number; jobs: Snapshot[] }
  | { op: "update"; job: Snapshot; resident: number }
  | ({ op: "delta"; text: string; seq: number } & Key)
  | { op: "offsets"; sdk: string; hint: string }
  | { op: "closing" };
