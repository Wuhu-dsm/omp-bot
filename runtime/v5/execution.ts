import type { Binding } from "@omp-bot/omp-adapter/history";
import type { ApprovalGrant, LocalCatalog, SessionAction, Decision, End, PredictionUsage, PromptChip, ToolProgress, ToolSnapshot } from "./protocol.ts";

export const parallelism = 4;
export type Key = { id: string; attempt: string };
export type Result = { state: End; joined?: string[]; consumed?: string[]; rejected?: string[]; receipt?: string; reason?: string };

export type PromptImage = { type: "image"; data: string; mimeType: string };
export type Prepare = Key & {
  account?: string;
  edit?: { model: string; effort?: string; account?: string; session?: import("./model-center.ts").Draft; role?: string };
  model?: string;
  effort?: string;
  parent?: Key;
  taskModel?: string;
  working?: true;
  aside?: { conversation: string; binding: Binding | null };
  mode?: "steer" | "followUp";
  conversation: string;
  input: string;
  images?: PromptImage[];
  chips?: PromptChip[];
  replaced?: ("image" | "paste")[][];
  binding: Binding | null;
  checkout?: { target: string; version: string; summarize?: boolean };
  action?: SessionAction;
  rewind?: string;
  retryVersion?: string;
};
export type Pending = { call: string; description: string; expires: number; toolCallId?: string; session?: true;
  grants?: ApprovalGrant[];
};
export function offeredDecision(prompt: Pending, decision: Decision) {
  if (decision === "once" || decision === "deny") return true;
  if (decision === "session") return prompt.session === true;
  return prompt.grants?.some(row => row.decision === decision || row.alwaysDecision === decision) ?? false;
}
export type Snapshot = Key & {
  phase: "preparing" | "ready" | "executing" | "ended";
  binding?: Binding;
  checkpoint?: string;
  pending?: Pending;
  tools?: ToolSnapshot;
  hint?: string;
  result?: Result;
};
export type McpRequest =
  | { action: "catalog" }
  | { action: "reconnect"; generation: string; server: string }
  | { action: "prompt"; generation: string; server: string; prompt: string; tokens: string[] };
export type McpReply = { op: "mcp"; id: string; result?: LocalCatalog | { text: string }; error?: "busy" | "forbidden" };
export type Command =
  | { op: "mcp"; conversation: string; id: string; request: McpRequest }
  | { op: "revoke"; conversation: string; id: string; preparing?: Key }
  | { op: "sentence"; id: string; conversation: string; turn: string }
  | { op: "attach"; version: 1; token: string; epoch: number }
  | ({ op: "images"; data: string; offset: number } & Key)
  | { op: "prepare"; job: Prepare; mediaBytes?: number }
  | ({ op: "execute" } & Key)
  | ({ op: "abort" | "ack" } & Key)
  | ({ op: "decision"; call: string; decision: Decision } & Key)
  | { op: "release" };
export type Prediction = { text?: string; usage?: PredictionUsage };
export type Notice =
  | McpReply
  | { op: "revoked"; id: string }
  | ({ op: "tool"; progress: ToolProgress } & Key)
  | { op: "sentence"; id: string; result?: Prediction }
  | ({ op: "steer_queued"; parent: Key } & Key)
  | { op: "attached"; worker: string; pid: number; epoch: number; resident: number; jobs: Snapshot[] }
  | { op: "update"; job: Snapshot; resident: number }
  | ({ op: "delta"; text: string; seq: number; kind?: "summary" | "replace"; replaceBytes?: number } & Key)
  | { op: "offsets"; sdk: string; hint: string }
  | { op: "closing" };
