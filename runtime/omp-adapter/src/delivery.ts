import { PreflightRefusal, submitProject, type Scope, type InputSession } from "./submission.ts";
import type { Binding } from "./journal.ts";
import type { PromptImage } from "./model.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { draft, type composeTurn, type RichSDK, type User } from "./rich-input.ts";
export type QueueAgent = {
  addBeforeModelCallHook(hook: (signal: AbortSignal | undefined, context: {messages: object[]}) => void): () => void;
  steer(message: User): void;
  followUp(message: User): void;
  continue(signal: undefined, options: { queuedOnly: true }): Promise<void>;
  prompt(text: string | User, images?: PromptImage[]): Promise<void>;
};
export type Mode = "steer" | "followUp";

// A follow-up remains editable on the server until it holds the conversation lease.
// queuedOnly prevents an empty queue from starting an unrelated continuation.
export async function prompt(agent: QueueAgent, steering: Steering, text: string, images?: PromptImage[], mode?: Mode, chips?: PromptChip[]) {
  if (!mode) return agent.prompt(steering.user(text, images, chips));
  agent[mode](steering.user(text, images, chips));
  await agent.continue(undefined, { queuedOnly: true });
}

export type DeliveryTask = {
  account?: string;
  edit?: { model: string; effort?: string; account?: string; session?: import("./configuration.ts").Preset | null; role?: string };
  grants?: import("./protected-input.ts").Grants;
  secrets?: Map<string, import("./protected-input.ts").Secret>;
  model?: string;
  effort?: string;
  conversation: string;
  taskModel?: string;
  working?: true;
  aside?: { conversation: string; binding: Binding | null };
  input: string;
  images?: PromptImage[];
  chips?: PromptChip[];
  replaced?: ("image" | "paste")[][];
  mode?: Mode;
  id: string;
  attempt: string;
  checkout?: { target: string; summarize?: boolean };
  action?: { operation: string; argument: string; version: string };
  rewind?: string;
};
// Keep the exact objects published by the session. A queue_update is a display
// snapshot: the SDK can deliver two indistinguishable strings in either batch.
export type Queued = { role: string; customType?: string; steering?: true; ompBotPromptChips?: PromptChip[] };
type Joined = { group: readonly Queued[]; user: Queued; reached: boolean; persisted: boolean };
type QueuedOptions = {
  richText?: ReturnType<typeof draft>["richText"];
  onPromptQueued: (group: readonly Queued[]) => void;
};
type PromptOptions = Partial<QueuedOptions> & {
  runCommands: boolean;
  expandPromptTemplates: boolean;
  throwOnDrop: true;
  typedText?: string;
  images?: PromptImage[];
  streamingBehavior?: Mode;
  onPromptAdmitted?: () => void;
  onPromptReachedAgent?: () => void;
};
export type DeliverySession = InputSession & {
  agent: QueueAgent;
  isRunActive: boolean;
  isStreaming: boolean;
  steer(text: string, images: PromptImage[] | undefined, options: QueuedOptions): Promise<void>;
  dropQueuedMessages(group: readonly Queued[]): void;
  getQueuedMessages(): { steering: string[]; followUp: string[]; liveSteered: number };
  prompt(text: string, options: PromptOptions): Promise<boolean>;
};
export type Chat = (text: string, cancelled: () => boolean, steering: Steering, images?: PromptImage[],
  mode?: Mode, chips?: PromptChip[]) => Promise<"cancelled" | undefined>;

export async function dispatch(task: DeliveryTask, session: DeliverySession, chat: Chat | undefined,
  steering: Steering, cancelled: () => boolean) {
  if (chat) return chat(task.input, cancelled, steering, task.images, task.mode, task.chips);
  if (cancelled()) return "cancelled" as const;
  if (steering.scope && !task.aside) {
    if (!await steering.start(task, cancelled)) return "cancelled" as const;
    return;
  }
  if (task.images || task.mode || task.chips || task.aside) await prompt(session.agent, steering, task.input, task.images, task.mode, task.chips);
  else if (!await session.prompt(task.input, { throwOnDrop: true, runCommands: false, expandPromptTemplates: false }))
    throw Error("unexpected_local_command");
}

export class Steering {
  private pending = new Map<string, Joined>();
  private consumed = new Set<string>();
  private rejected = new Set<string>();
  private preparing = new Map<string, Promise<boolean>>();
  private closed = false;
  private failed = false;
  private permit = false;
  private detach: () => void;
  private primary?: PromptChip[];
  constructor(private session: DeliverySession, readonly user: ReturnType<typeof composeTurn>,
    private sdk: RichSDK, readonly scope?: Scope) {
    // The agent invokes this before provider conversion, which clones messages
    // and applies the upstream steering envelope. Never derive authorization
    // from a timestamp or from a trailing string on the provider request.
    this.detach = session.agent.addBeforeModelCallHook((signal, context) => {
      this.permit = false;
      if (this.closed || signal?.aborted) return;
      for (const item of this.pending.values()) {
        if (item.reached || !context.messages.includes(item.user)) continue;
        item.reached = true;
        this.permit = true;
      }
    });
  }

  async start(task: DeliveryTask, cancelled: () => boolean) {
    const value = this.user.rebind(draft(this.sdk, task.input, task.images, task.chips, false, task.secrets), task.replaced);
    return submitProject(this.session, this.sdk, this.scope!, {
      cancelled, onUser: chips => { this.primary = chips; },
    }, task.input, value, task.chips);
  }

  started(message: object) {
    const current = message as Queued;
    if (this.primary && current.role === "user" && !current.steering) {
      current.ompBotPromptChips = this.primary;
      this.primary = undefined;
    }
  }

  join(id: string, input: string, images?: PromptImage[], chips?: PromptChip[], replaced?: DeliveryTask["replaced"]) {
    const { session } = this;
    if (this.closed || this.preparing.has(id) || !(session.isStreaming || session.isRunActive)) return false;
    const entry = this.admit(id, input, images, chips, replaced).catch(error => {
      // Never turn missing evidence after SDK admission into a local failure.
      if (error instanceof PreflightRefusal && !this.pending.has(id)) this.rejected.add(id);
      else this.failed = true;
      return false;
    });
    this.preparing.set(id, entry);
    return entry;
  }

  private async admit(id: string, text: string, images?: PromptImage[], chips?: PromptChip[],
    replaced?: DeliveryTask["replaced"]) {
    const { session } = this;
    const value = this.scope ? this.user.rebind(draft(this.sdk, text, images, chips), replaced)
      : this.user.prepare(text, images, chips, true);
    let queued = false;
    const onPromptQueued = (group: readonly Queued[]) => {
      queued = true;
      const user = group.at(-1);
      if (this.closed || !(session.isStreaming || session.isRunActive)) {
        session.dropQueuedMessages(group);
        return;
      }
      if (!user || !(user.role === "user" && user.steering || user.role === "custom" && user.customType === "skill-prompt") ||
          this.pending.has(id)) {
        session.dropQueuedMessages(group);
        throw Error("unexpected_queue_delivery");
      }
      if (value.chips) user.ompBotPromptChips = value.chips;
      this.pending.set(id, { user, group, reached: false, persisted: false });
    };
    const options = { onPromptQueued, richText: value.richText };
    if (this.scope) {
      if (!session.isStreaming) return false;
      const admitted = await submitProject(session, this.sdk, this.scope, {
        cancelled: () => this.closed || !session.isStreaming, onPromptQueued,
      }, text, value, chips);
      // The input hook has already handled this submission. It must never
      // become a new prompt if the extension is disabled before we finish.
      if (!admitted) this.consumed.add(id);
      // Streaming can end during SDK preflight. A prompt that started its
      // own turn has no queued object and must never be dispatched again.
      else if (!queued) throw Error("unconfirmed_steer");
    } else {
      // A paused run may resume through the SDK's own idle drain. In the
      // private domain no project file commands or templates are registered.
      await session.steer(text, value.images, options);
    }
    return this.pending.has(id);
  }

  end(message: object) {
    for (const item of this.pending.values()) if (item.user === message) {
      if (item.persisted) this.failed = true;
      item.persisted = true;
    }
  }

  get authorized() { return this.permit; }
  consume() {
    const permitted = this.permit;
    this.permit = false;
    return permitted;
  }

  abort() {
    this.closed = true;
    this.permit = false;
    for (const item of this.pending.values()) {
      if (!item.persisted) this.session.dropQueuedMessages(item.group);
    }
  }

  async close() {
    this.closed = true;
    this.detach();
    await Promise.all(this.preparing.values());
  }

  confirmed(entries: { id: string; message?: { role: string } }[]) {
    const queue = this.session.getQueuedMessages();
    if (this.failed || queue.steering.length || queue.liveSteered) throw Error("unconfirmed_steer");
    const ids = new Set<string>();
    for (const item of this.pending.values()) {
      const entry = entries.find(row => row.message === item.user);
      if (!entry || !item.reached || !item.persisted || ids.has(entry.id)) throw Error("unconfirmed_steer");
      ids.add(entry.id);
    }
    const joined = Array.from(this.pending.keys());
    return { joined,
      ...(this.consumed.size && { consumed: [...this.consumed] }),
      ...(this.rejected.size && { rejected: [...this.rejected] }) };
  }
}
