import type { Pending, Key } from "../execution.ts";
import { unpack, type Uploads } from "./uploads.ts";
import { randomUUID } from "node:crypto";
import { current, project, sessionPath } from "@omp-bot/omp-adapter/history";
import type { Resolution } from "../protocol.ts";
import { type Ledger, receiptFor } from "./ledger.ts";
import type { Hooks } from "./main.ts";

type Ticket = {
  id: string;
  attempt: string;
  token: string;
  file: string;
  version: string;
  deadline: number;
  canRetry: boolean;
};
type Owner = { focus?: string | null; review?: Ticket };

export type Client = Owner & {
  desktop: boolean;
  prediction?: string;
  uploads?: Uploads;
  capabilities: string[];
  editing?: string;
  blocked?: string;
  send: (data: unknown) => boolean;
};
export type Route = {
  key: Key;
  conversation: string;
  prompt: Pending;
  owner?: Client;
  token?: string;
  visible?: number;
};

// One short-lived review per authenticated connection. No pending capability survives a
// focus change, disconnect or Server restart. The decision, once committed, is durable.
export class Reviews {
  constructor(
    private ledger: Ledger,
    private directory: string,
    private hooks: Hooks,
  ) {}

  private pending = 0;
  async open(owner: Owner, id: string) {
    delete owner.review;
    if (this.pending >= 2) throw Error("read_busy");
    this.pending++;
    try {
      return await this.inspect(owner, id);
    } finally {
      this.pending--;
    }
  }
  private async inspect(owner: Owner, id: string) {
    const task = this.ledger.get(id);
    if (!task || !task.attempt || task.state !== "uncertain") throw Error("not_uncertain");
    if (owner.focus !== undefined && owner.focus !== task.conversation) throw Error("stale_review");
    const binding = this.ledger.binding(task.conversation);
    if (!binding) throw Error("history_unavailable");
    const ticket: Ticket = {
      id,
      attempt: task.attempt,
      token: randomUUID(),
      file: sessionPath(this.directory, binding),
      version: "",
      deadline: performance.now() + 5 * 60 * 1000,
      canRetry: false,
    };
    owner.review = ticket;
    const page = await project(this.directory, binding, task.checkpoint).catch(() => {
      throw Error("history_unavailable");
    });
    const live = this.ledger.get(id);
    if (owner.review !== ticket || live?.state !== "uncertain" || live.attempt !== task.attempt)
      throw Error("stale_review");
    ticket.version = page.version;
    // Restoring a previously torn journal may bring back a valid completion.
    // Do not turn a read into a write, and do not authorize a new execution.
    const proof = page.proof;
    const olderReceipt = proof && !proof.checkout && proof.id === id && this.ledger.wasRetried(proof);
    const hasCompletionEvidence = Boolean(receiptFor(task, proof) || olderReceipt);
    ticket.canRetry = !hasCompletionEvidence && task.kind === "prompt" && !!page.checkpointFound;
    return {
      id,
      conversation: task.conversation,
      reason: task.reason,
      kind: task.kind,
      token: ticket.token,
      validForMs: Math.max(0, Math.floor(ticket.deadline - performance.now())),
      version: page.version,
      recentIds: page.items.map((i) => i.id),
      input: task.kind === "prompt" && task.input ? unpack(task.input).input : undefined,
      target: task.kind === "checkout" ? JSON.parse(task.input as string).target : undefined,
      ...this.ledger.audit(id, task.attempt),
      hasCompletionEvidence,
      canRetry: ticket.canRetry,
      replayMayRepeatEffects: true,
    };
  }

  decide(owner: Owner, cmd: Resolution) {
    // Lost replies are safe to query even on a new connection. Never publish a second action.
    const prior = this.ledger.resolution(cmd);
    if (prior) return prior;
    const ticket = owner.review;
    if (
      !ticket ||
      !ticket.version ||
      ticket.id !== cmd.id ||
      ticket.token !== cmd.token ||
      performance.now() >= ticket.deadline
    )
      throw Error("stale_review");
    let version: string;
    try {
      version = current(ticket.file);
    } catch {
      throw Error("history_unavailable");
    }
    if (version !== ticket.version) throw Error("stale_review");
    if (cmd.action === "retry" && !ticket.canRetry) throw Error("unsafe_retry");
    this.hooks.beforeResolution?.();
    const outcome = this.ledger.resolve(cmd, ticket.attempt, ticket.version, this.hooks.duringResolution);
    delete owner.review;
    this.hooks.afterResolution?.();
    return outcome;
  }
}
