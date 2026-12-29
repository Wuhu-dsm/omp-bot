import type { Binding } from "./journal.ts";
import type { PromptImage } from "./model.ts";
import type { PromptChip } from "./prompt-chips.ts";
import type { composeTurn, User } from "./rich-input.ts";
export type QueueAgent = {
  state: { isStreaming: boolean; messages: { role: string; timestamp?: number }[] };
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
  conversation: string;
  aside?: { conversation: string; binding: Binding | null };
  input: string;
  images?: PromptImage[];
  chips?: PromptChip[];
  mode?: Mode;
  id: string;
  attempt: string;
  checkout?: { target: string };
  rewind?: string;
};
export type DeliverySession = {
  agent: QueueAgent;
  clearQueue(options: { forInterrupt: true }): void;
  prompt(text: string, options: { runCommands: false; expandPromptTemplates: false; throwOnDrop: true }): Promise<void>;
};
export type Chat = (text: string, cancelled: () => boolean, steering: Steering, images?: PromptImage[],
  mode?: Mode, chips?: PromptChip[]) => Promise<"cancelled" | undefined>;

export async function dispatch(task: DeliveryTask, session: DeliverySession, chat: Chat | undefined,
  steering: Steering, cancelled: () => boolean) {
  if (chat) return chat(task.input, cancelled, steering, task.images, task.mode, task.chips);
  if (cancelled()) return "cancelled" as const;
  if (task.images || task.mode || task.chips || task.aside) await prompt(session.agent, steering, task.input, task.images, task.mode, task.chips);
  else await session.prompt(task.input, { throwOnDrop: true, runCommands: false, expandPromptTemplates: false });
}

export class Steering {
  private pending = new Map<string, User>();
  private permits = new Set<User>();
  constructor(private agent: QueueAgent, readonly user: ReturnType<typeof composeTurn>) {}

  join(id: string, input: string, images?: PromptImage[], chips?: PromptChip[]) {
    if (!this.agent.state.isStreaming || this.pending.has(id)) return false;
    const message = this.user(input, images, chips);
    const previous = this.agent.state.messages.at(-1)?.timestamp ?? 0;
    message.timestamp = Math.max(message.timestamp, previous + 1, ...Array.from(this.pending.values(), m => m.timestamp + 1));
    this.pending.set(id, message);
    this.permits.add(message);
    this.agent.steer(message);
    return true;
  }

  // One new transport authorization per explicit user message the SDK actually adopted.
  // Provider retries, extra tool requests and unrelated user messages get no authorization.
  get authorized() { return this.permits.size > 0 }
  consume(context: unknown) {
    const latest = (context as { messages?: User[] }).messages?.at(-1);
    if (latest?.role !== "user") return false;
    for (const message of this.permits) {
      if (message.timestamp === latest.timestamp) return this.permits.delete(message);
    }
    return false;
  }

  confirmed(messages: { message?: { role: string } }[]) {
    if (this.pending.size && messages.filter(row => row.message?.role === "user").length !== this.pending.size + 1)
      throw Error("unconfirmed_steer");
    return Array.from(this.pending.keys());
  }
}
