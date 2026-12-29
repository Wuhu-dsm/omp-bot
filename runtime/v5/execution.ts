import type { Binding } from "@omp-bot/omp-adapter/history";
import type { Decision, End, PredictionUsage, PromptChip } from "./protocol.ts";

export const parallelism = 4;
export type Key = { id: string; attempt: string };
export type Result = { state: End; joined?: string[]; receipt?: string; reason?: string };

export type PromptImage = { type: "image"; data: string; mimeType: string };
export type Prepare = Key & {
  parent?: Key;
  aside?: { conversation: string; binding: Binding | null };
  mode?: "steer" | "followUp";
  conversation: string;
  input: string;
  images?: PromptImage[];
  chips?: PromptChip[];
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
  | { op: "sentence"; id: string; conversation: string; turn: string }
  | { op: "attach"; version: 1; token: string; epoch: number }
  | ({ op: "images"; data: string; offset: number } & Key)
  | { op: "prepare"; job: Prepare; mediaBytes?: number }
  | ({ op: "execute" | "abort" | "ack" } & Key)
  | ({ op: "decision"; call: string; decision: Decision } & Key)
  | { op: "release" };
export type Prediction = { text?: string; usage?: PredictionUsage };
export type Notice =
  | { op: "sentence"; id: string; result?: Prediction }
  | ({ op: "steer_queued"; parent: Key } & Key)
  | { op: "attached"; worker: string; pid: number; epoch: number; resident: number; jobs: Snapshot[] }
  | { op: "update"; job: Snapshot; resident: number }
  | ({ op: "delta"; text: string; seq: number } & Key)
  | { op: "offsets"; sdk: string; hint: string }
  | { op: "closing" };
