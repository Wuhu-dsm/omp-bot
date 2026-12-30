import { ask, transfer, type History, type SideState } from "./aside.ts";
import { dispatch, Steering, type DeliveryTask, type Chat } from "./delivery.ts";
import { checkoutType, completeType, project, current, maintenanceType, sessionPath, type Binding, type ReceiptDetails } from "./history.ts";
import { maintain, type MaintenanceAPI } from "./maintenance.ts";
import type { bindPrediction } from "./model.ts";
import type { LocalMcp } from "./project-mcp.ts";
import { recallDuring } from "./project-memory.ts";
import { classify, summaryPermit } from "./project-network.ts";
import type { guardProjectTools } from "./project-tools.ts";
import { bindProtected } from "./protected-input.ts";
import { publicReplies, type ReplyDelta } from "./replies.ts";
import { composeTurn, mainContext, type AsideView, type RichSDK as InputSDK } from "./rich-input.ts";
import type { Agent, Store } from "./session-types.ts";
import { InputRefused, type Scope } from "./submission.ts";
import { toolEvents, type Progress } from "./tool-events.ts";
import { measure, type ContextMeter } from "./usage.ts";

type Approval = (description: string, toolCallId?: string, signal?: AbortSignal,
  session?: boolean) => Promise<"once" | "deny" | "session">;

export type RichSDK = InputSDK & {
  BtwHistoryStore: { open: (artifacts: string, scope: string) => Promise<import("./aside.ts").History> };
};
export type Opened = SideState & {
  releaseModels(): void;
  serving?(): string | undefined;
  pendingTiers?: Agent["serviceTierByFamily"];
  controls?: ReturnType<typeof import("./selection.ts").modelControls>;
  recall?: string;
  selected: string;
  revision?: string;
  advisor?: (cancelled: () => boolean) => () => void;
  classification?: Parameters<typeof classify>[0];
  summary?: Parameters<typeof summaryPermit>[0];
  rich: RichSDK;
  view: AsideView;
  meter: ContextMeter;
  session: Agent;
  steering?: Steering;
  scope?: Scope;
  chat?: Chat;
  suggestible?: string;
  predict: ReturnType<typeof bindPrediction>;
  store: Store;
  binding: Binding;
  approve?: Approval;
  project?: ReturnType<typeof guardProjectTools>;
  mcp?: LocalMcp;
  invalid: boolean;
  busy: boolean;
  issued: boolean;
  version: string;
};

export type TurnEvents = {
  delta: ReplyDelta;
  approve: Approval;
  cancelled: () => boolean;
  progress?: (event: Progress) => void;
  pause?: (event: string) => void;
};

// The adapter owns session lookup, disk handles and retirement.
// This scope owns the subscription and permits of just one accepted attempt.
type Host = {
  sessions: string;
  revision?: () => string;
  protectedInput(): boolean;
  maintenance?: () => Promise<MaintenanceAPI>;
  parent(): Opened | undefined;
  history(artifacts: string): Promise<History>;
  offsets(sdk: string, hint: string): void;
  retire(): Promise<void>;
};

export async function runTurn(item: Opened, task: DeliveryTask, events: TurnEvents, host: Host) {
  const { store, session, binding } = item;
  // Restored tiers may predate the operator grant. Only a model request may
  // apply it: even a local command must keep its reviewed journal version.
  function applyTiers() {
    const tiers = item.pendingTiers;
    if (!tiers) return;
    for (const family of Object.keys({ ...session.serviceTierByFamily, ...tiers }))
      session.setServiceTierFamily(family, tiers[family]);
    item.pendingTiers = undefined;
  }

  // A bare navigateTree changes memory only. Appending through the same SessionManager
  // persists the selected path and gives a restarted Server a verifiable receipt.
  async function record(answer: string, type: string,
    { before, reason }: ReceiptDetails = {}) {
    const tip = store.getLeafId();
    const receipt = store.appendCustomEntry(type, {
      id: task.id,
      attempt: task.attempt,
      sdk: binding.sdk,
      answer,
      ...(task.model && { admitted: { model: task.model, effort: task.effort } }),
      ...(task.edit && { edit: task.edit.model ?
        { model: task.edit.model, effort: task.edit.effort, account: task.edit.account, role: task.edit.role } : null }),
      usage: measure(item.session, item.meter, !!item.project && type === completeType, item.serving?.()),
      ...(reason && { reason }),
      ...(tip && tip !== answer && (type === completeType || task.checkout?.summarize) ? { tip } : {}),
      ...(task.action && { operation: task.action.operation, before }),
      ...(task.aside && type === completeType && { side: transfer(item.rich, store, task, answer) }),
    });
    await item.controls?.restore();
    await store.flush();
    const saved = await project(host.sessions, binding);
    if (
      item.invalid ||
      binding.sdk !== store.getSessionId() ||
      saved.proof?.receipt !== receipt ||
      saved.proof.id !== task.id ||
      saved.proof.attempt !== task.attempt ||
      saved.proof.answer !== answer ||
      saved.proof.reason !== reason ||
      saved.proof.operation !== task.action?.operation || saved.proof.before !== before ||
      saved.proof.checkout !== (type === checkoutType)
    )
      throw Error("receipt_missing");
    item.version = saved.version;
    if (!task.aside && type === completeType) item.suggestible = task.id;
    if (saved.hint) host.offsets(binding.sdk, saved.hint);
    return { state: "completed", receipt, ...(reason && { reason }) } as const;
  }

  let stopAdvisor: (() => void) | undefined;
  item.suggestible = undefined;
  item.busy = true;
  item.issued = true;
  item.approve = events.approve;
  let ended = false, overflow = false;
  const protectedTurn = !!item.scope && !!task.chips?.some(chip => chip.reference?.kind === "s");
  const progress = item.project && events.progress ? toolEvents(events.progress, item.mcp?.has) : undefined;
  const permit = summaryPermit(item.summary, !!task.checkout?.summarize, events.cancelled, session.sessionId);
  const forward = publicReplies(events.delta);
  item.transport?.begin();
  const remove = session.subscribe((event) => {
    item.transport?.receive(event);
    permit.receive(event);
    if (event.type === "auto_compaction_start" && event.reason === "overflow") overflow = true;
    progress?.(event);
    if (event.type === "tool_execution_end" && event.toolCallId) item.project?.finished(event.toolCallId, !event.isError);
    if (item.project && ["agent_start", "agent_end", "agent_pause", "auto_retry_start", "auto_retry_end"].includes(event.type))
      events.pause?.(event.type);
    if (event.type === "agent_end") ended = true;
    if (event.type === "message_start" && event.message) item.steering?.started(event.message);
    if (event.type === "message_end" && event.message) item.steering?.end(event.message);
    forward(event);
  });
  try {
    if (current(sessionPath(host.sessions, binding)) !== item.version) throw Error("stale_session");
    if (protectedTurn) {
      const revision = task.grants?.revision;
      task.secrets = await bindProtected(session, item.rich, task, () => !events.cancelled() &&
        !!revision && host.revision?.() === revision && host.protectedInput());
    }
    const target = task.checkout?.target ?? task.rewind;
    if (target) {
      const summarize = !!task.checkout?.summarize;
      if (summarize && !item.summary) throw new InputRefused("local_command");
      if (summarize) applyTiers();
      const move = await permit.run(() => session.navigateTree(target, { summarize, requireIdle: true }));
      if (move.aborted && events.cancelled()) {
        await store.flush();
        item.version = current(sessionPath(host.sessions, binding));
        return { state: "cancelled" } as const;
      }
      if (move.cancelled || !store.getBranch().some((e) => e.id === target)) throw Error("branch_changed");
      if (task.checkout) return await record(target, checkoutType);
    }
    const before = store.getBranch().at(-1)?.id;
    if (task.action) {
      const action = task.action;
      const summarize = ["compact", "handoff"].includes(action.operation);
      if (!before || !item.project || !host.maintenance || action.version !== item.version ||
          (summarize && !item.summary))
        throw new InputRefused("local_command");
      const api = await host.maintenance();
      if (events.cancelled()) return { state: "cancelled" } as const;
      let reason: string;
      try {
        if (summarize) applyTiers();
        reason = await permit.run(() => maintain(session, api, action));
      } catch (error) {
        await store.flush();
        const after = current(sessionPath(host.sessions, binding));
        if (item.invalid || (after !== item.version && !events.cancelled())) throw error;
        item.version = after;
        if (events.cancelled()) return { state: "cancelled" } as const;
        throw new InputRefused("local_command");
      }
      const tip = store.getLeafId();
      if (!tip || session.isRunActive) throw Error("maintenance_incomplete");
      return { ...await record(tip, maintenanceType, { before }), reason };
    }
    applyTiers();
    if (task.aside && item.transport) {
      const artifacts = store.getArtifactsDir();
      if (!artifacts) throw Error("missing_artifacts");
      const history = await host.history(artifacts);
      const answer = await ask(item, host.sessions, task, events.delta, events.cancelled, history,
        host.parent());
      if (!answer) {
        await store.flush();
        item.version = current(sessionPath(host.sessions, binding));
        return { state: "cancelled" } as const;
      }
      return await record(answer, completeType);
    }
    if (task.aside) item.view.main = await mainContext(item.rich, host.sessions,
      task.aside.binding, host.parent());
    await item.controls?.begin();
    stopAdvisor = item.advisor?.(events.cancelled);
    const steering = item.steering = new Steering(session, composeTurn(item.rich, store, !!task.aside),
      item.rich, item.scope);
    const send = () => recallDuring(item.recall,
      () => !events.cancelled() && host.revision?.() === item.revision,
      () => dispatch(task, session, item.chat, steering, events.cancelled));
    const state = await permit.run(() => item.classification
      ? classify({ ...item.classification, session: session.sessionId }, send) : send());
    if (state) return { state };
    await session.waitForRunEnd();
    await item.project?.clear();
    await steering.close();
    await store.flush();
    if (!ended || session.isRunActive || item.invalid) throw Error("unconfirmed_turn");
    const branch = store.getBranch();
    const from = before ? branch.findIndex((e) => e.id === before) + 1 : 0;
    if (before && !from) throw Error("branch_changed");
    const answer = branch
      .slice(from)
      .findLast((e) => e.type === "message" && e.message?.role === "assistant");
    if (answer?.message?.stopReason === "aborted" && (events.cancelled() || !item.project)) {
      item.version = current(sessionPath(host.sessions, binding));
      return { state: "cancelled" } as const;
    }
    if (!answer || answer.message?.stopReason !== "stop") throw Error("unknown_stop");
    const delivery = steering.confirmed(branch.slice(from));
    const reason = item.transport?.switched ? "model_fallback" : overflow ? "context_recovered" : undefined;
    return { ...await record(answer.id, completeType, { reason }), ...delivery };
  } catch (error) {
    // An incomplete SDK turn may have appended a partial answer and changed
    // in-memory context. Retire its writer *before* offering a manual retry.
    item.invalid = true;
    if (item.transport?.rejected && !events.cancelled()) return { state: "failed", reason: "provider_rejected" } as const;
    if (error instanceof InputRefused) {
      if (events.cancelled() && error.reason === "prompt_dropped") return { state: "cancelled" } as const;
      return { state: "failed", reason: error.reason } as const;
    }
    throw error;
  } finally {
    stopAdvisor?.();
    permit.close();
    item.view.main = undefined;
    await item.steering?.close();
    item.steering = undefined;
    item.busy = false;
    item.approve = undefined;
    try {
      item.scope?.restoreFallbacks();
      await item.project?.clear();
    } finally {
      remove();
      if (item.invalid || protectedTurn || item.controls?.borrowed) await host.retire();
    }
  }
}
