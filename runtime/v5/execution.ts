import type { Binding } from "@omp-bot/omp-adapter/history";
import type { Decision, End } from "./protocol.ts";

export const parallelism = 4;
export type Key = { id: string; attempt: string };
export type Result = { state: End; receipt?: string; reason?: string };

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
