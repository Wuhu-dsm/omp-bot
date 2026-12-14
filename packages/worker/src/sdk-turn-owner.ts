/** 区分 SDK 的真实用户投递与提示入队、合成消息或提供方实时采纳。 */
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import { isUserAuthoredMessage } from "@oh-my-pi/pi-coding-agent/session/messages";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { TurnOwner } from "@omp-bot/contracts";
import type { SdkPromptInput } from "./sdk-prompt-input.js";

/** 用于原提示命令终态，而非后续文件写入归属。 */
export interface PromptEvidence {
  /** SDK 拒绝时通知的原始提交正文。 */
  readonly text: string;
  /** 进入原生设置阶段或队列。 */
  admitted: boolean;
  /** 仅入队不表示已经运行。 */
  queued: boolean;
  /** 已观察到以此次提交时间标识的原生用户消息。 */
  delivered: boolean;
  /** SDK 已通知明确的预检拒绝。 */
  dropped: boolean;
  /** Worker 收到针对未结束轮次的中止指令。 */
  aborted: boolean;
  /** 对应原生回合最后一个助手答复的停止原因。 */
  stop: AssistantMessage["stopReason"] | undefined;
  /** 该回合所属的原生 run 已真正结束。 */
  terminal: boolean;
}

/** 归属变化由 SDK 用户事件推动，与 M1 的短命操作回执没有共享状态。 */
export class NativeTurnOwners {
  readonly #admitted = new Set<number>();
  #timestamp: number | undefined;
  #owner: TurnOwner | undefined;

  /** 排队回执之后仍保留本次真正提交的身份。 */
  admitted(timestamp: number): void {
    this.#admitted.add(timestamp);
  }

  /** joinActiveTurn 不接收 submittedAt；只接纳同步入队时 SDK 实际生成的用户时间。 */
  async join(
    session: CreateAgentSessionResult["session"],
    input: SdkPromptInput,
    steer: boolean,
  ): Promise<boolean> {
    const { agent } = session;
    const stop = agent.onQueueChange(() => {
      const last = (steer ? agent.peekSteeringQueue() : agent.peekFollowUpQueue()).at(-1);
      if (last?.role === "user" && last.attribution === "user" && !last.synthetic)
        this.admitted(last.timestamp);
    });
    try {
      return await session.joinActiveTurn(input.text, input.images, {
        queue: steer ? "steering" : "followUp",
      });
    } finally {
      stop();
    }
  }

  /** 未获准进入队列的提交不能成为轮次。 */
  discard(timestamp: number): void {
    this.#admitted.delete(timestamp);
  }

  /** SDK 确认丢弃所有排队消息时释放未投递的提交。 */
  clearQueue(): void {
    this.#admitted.clear();
  }

  /** 只有实际开始投递的用户消息才能替换当前候选。 */
  delivered(timestamp: number): void {
    this.#timestamp = this.#admitted.delete(timestamp) ? timestamp : undefined;
    this.#owner = undefined;
  }

  /** 当前 SDK run 结束后不使用已经结束的轮次。 */
  endRun(): void {
    this.#timestamp = undefined;
    this.#owner = undefined;
  }

  /** 原生分支必须有唯一、最新的实际用户节点，不能猜测尚未落节点的实时插话。 */
  bind(
    session: CreateAgentSessionResult["session"],
    manager: SessionManager,
  ): TurnOwner | undefined {
    const timestamp = this.#timestamp;
    if (timestamp === undefined || session.agent.peekLiveSteeredMessages().length !== 0)
      return undefined;
    if (this.#owner) return this.#owner;
    let latest: string | undefined;
    let matches = 0;
    const branch = manager.getBranch();
    for (let index = branch.length - 1; index >= 0; index--) {
      const item = branch[index];
      if (
        item?.type !== "message" ||
        item.message.role !== "user" ||
        !isUserAuthoredMessage(item.message)
      )
        continue;
      if (latest === undefined) {
        if (item.message.timestamp !== timestamp) return undefined;
        latest = item.id;
      }
      if (item.message.timestamp === timestamp) matches++;
    }
    if (matches !== 1 || !latest || latest.length > 256) return undefined;
    this.#owner = { turnId: latest, userTimestamp: timestamp };
    return this.#owner;
  }
}
