import { randomUUID } from "node:crypto";
import { offeredDecision, type Pending } from "../execution.ts";
import type { ApprovalGrant, Decision } from "../protocol.ts";

type Waiting = {
  prompt: Pending;
  present(): void;
  settle(decision: Decision): void;
};

export class ApprovalQueue {
  private requests: Waiting[] = [];
  private closed = false;

  constructor(private timeout: number, private notify: (head?: Pending) => void) {}

  get pending() { return this.requests[0]?.prompt; }

  ask(description: string, toolCallId?: string, signal?: AbortSignal, session?: boolean,
    grants?: ApprovalGrant[]): Promise<Decision> {
    if (this.closed || signal?.aborted || this.requests.length >= 64 || Buffer.byteLength(description) > 8192 ||
        toolCallId && this.requests.some(r => r.prompt.toolCallId === toolCallId))
      return Promise.resolve("deny");
    const prompt: Pending = {
      call: randomUUID(), description, expires: 0, ...(toolCallId && { toolCallId }), ...(session && { session: true }),
      ...(grants?.length && { grants }),
    };
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => request.settle("deny");
      const request: Waiting = {
        prompt,
        present: () => {
          prompt.expires = Date.now() + this.timeout;
          timer = setTimeout(cancel, this.timeout);
          this.notify(prompt);
        },
        settle: decision => {
          const index = this.requests.indexOf(request);
          if (index < 0) return;
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          this.requests.splice(index, 1);
          const live = !this.closed && index === 0 && !signal?.aborted && Date.now() < prompt.expires;
          if (!index) {
            const next = this.requests[0];
            if (next) next.present();
            else this.notify();
          }
          resolve(live ? decision : "deny");
        },
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.requests.push(request);
      if (this.requests.length === 1) request.present();
    });
  }

  decide(call: string, decision: Decision) {
    const request = this.requests[0];
    if (!request || request.prompt.call !== call || !offeredDecision(request.prompt, decision)) return false;
    const current = Date.now() < request.prompt.expires;
    request.settle(current ? decision : "deny");
    return current;
  }

  close() {
    this.closed = true;
    // Remove queued callbacks from the tail so cancelling a run never presents another prompt.
    for (const request of [...this.requests].reverse()) request.settle("deny");
  }
}
