import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { AgentBusyError, agentPauseGate } from "@oh-my-pi/pi-agent-core";
import { PromptDroppedError, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { EventBody, InputAttachment, InputImagePosition, ScheduledPromptItem, SessionPromptParams } from "@omp-bot/protocol";
import type { DesktopStream } from "./desktop-stream.ts";
import type { AdapterConfig } from "./sdk-types.ts";
import { localizeSdkError } from "./sdk-messages.ts";
import { redactSdkText } from "./session-events.ts";

/** Plan 与 Goal 沿用原来的异步派发，只有附件读取完毕才需要单独回执。 */
export type DispatchManagedTurn = (message: string, options?: {
  /** 发起时间。 */ startedAt?: number;
  /** 原生随轮排队策略。 */ streamingBehavior?: "followUp";
  /** 是否使用隐藏的开发者提示。 */ synthetic?: boolean;
  /** 附带的已核验附件。 */ attachments?: InputAttachment[];
  /** 已核验的图片位置。 */ imagePositions?: InputImagePosition[];
}) => Promise<void>;

/** 仅报告未完成的投递；接纳由同步回调单独报告。 */
export type ScheduleDelivery = "busy" | "cancelled" | { /** 确切未送达才允许退回。 */ rejected: boolean; /** 中文说明。 */ message: string } | undefined;

/** 投递者不修改原生定时列表；回执只交给发起本次投递的热态宿主。 */
export interface ScheduleReceipt {
  /** 原项仍属于本会话（未取消或换代）。 */ current(): boolean;
  /** 内核接纳；流中只代表入随轮队列。 */ admitted(queued: boolean): void;
  /** 空闲轮已有真实的用户消息，不再需要保留原项。 */ delivered(): void;
}

/** 定时项经现有提示入口投递，不用整个轮次的完成结果模拟接纳。 */
export type DispatchSchedule = (item: ScheduledPromptItem, receipt: ScheduleReceipt) => Promise<ScheduleDelivery>;
/** 原文经原会话回源；只有明确肯定答复才算移交。 */
export type ReturnSchedule = (item: ScheduledPromptItem, message: string, signal: AbortSignal) => Promise<boolean>;

type RunPrompt = (params: SessionPromptParams, synthetic: boolean, ready?: () => void, schedule?: SchedulePrompt) => Promise<boolean>;
type NativePromptOptions = NonNullable<Parameters<AgentSession["prompt"]>[1]>;
const scope = new AsyncLocalStorage<SchedulePrompt>();
class ScheduleCancelled extends Error {}

/** 使用 SDK 本次提示的异步上下文关联全局退回回调，不比较正文。 */
export function bindScheduledPromptDrops(session: AgentSession): () => void {
  session.setPromptDropped(dropped => {
    const active = scope.getStore();
    if (active?.session === session) active.dropped = dropped;
  });
  return () => session.setPromptDropped(undefined);
}

/** 原生用户消息事件在生成它的异步链中投影；只认所属空闲定时轮的首条。 */
export function observeScheduledUser(session: AgentSession): void {
  const active = scope.getStore();
  if (active?.session === session) active.deliver();
}

/** 同步事件回调触发普通发送时，也不继承原定时项的退回上下文。 */
export function promptWithoutScheduleScope(session: AgentSession, text: string, options: NativePromptOptions): Promise<boolean> {
  return scope.getStore() ? scope.exit(() => session.prompt(text, options)) : session.prompt(text, options);
}

function errorText(error: unknown, session: AgentSession): string {
  return localizeSdkError(redactSdkText(error instanceof Error ? error.message : String(error), session));
}

/** 单次原生投递的接纳与退回证据，不保存队列。 */
export class SchedulePrompt {
  public dropped?: { /** 内核明确拒绝的原因；中止时可能未提供。 */ reason?: string };
  private admission?: "idle" | "queued";
  /** 已交付用户消息的空闲轮才参与 Plan 与 Goal 的实际轮次结算。 */
  public deliveredTurn = false;
  private failure?: ScheduleDelivery;
  private endError?: string;

  constructor(public readonly session: AgentSession, private readonly id: number, private readonly receipt: ScheduleReceipt) {}

  /** 在宿主预处理前后、原生真正占用轮次前核对取消、暂停和压缩。 */
  check(): void {
    if (!this.receipt.current()) throw new ScheduleCancelled();
    if (agentPauseGate.paused || this.session.isCompacting || this.session.isAborting) throw new AgentBusyError();
  }

  /** 限定接纳分支，不允许已收尾的旧主轮被意外当成一个未录制的新轮。 */
  prompt(text: string, options: NativePromptOptions, queued: boolean, stream: DesktopStream): Promise<boolean> {
    this.check();
    let nativeQueued = false;
    return scope.run(this, () => this.session.prompt(text, {
      ...options,
      onPromptQueued: messages => {
        try {
          this.check();
          if (!queued) throw new AgentBusyError();
        } catch (error) {
          this.session.dropQueuedMessages(messages);
          throw error;
        }
        nativeQueued = true;
        stream.markScheduledQueue(messages, this.id);
      },
      onPromptAdmitted: () => {
        // followUp 在原生预处理期间可能失去原轮。占用新轮之前退出，稍后按空闲重试。
        if (!nativeQueued) this.check();
        if (queued && !nativeQueued) throw new AgentBusyError();
        this.admission = nativeQueued ? "queued" : "idle";
        options.onPromptAdmitted?.();
        this.receipt.admitted(nativeQueued);
      },
    }));
  }

  /** 已交付的正文属于 SDK；模型或工具失败不再返还原文。 */
  deliver(): void {
    if (this.admission !== "idle" || this.deliveredTurn) return;
    this.deliveredTurn = true;
    this.receipt.delivered();
  }

  /** 在 runPrompt 收尾前记录失败，供唯一的结束事件与退回结果共同使用。 */
  fail(error: unknown): void {
    if (this.failure || this.endError) return;
    if (error instanceof ScheduleCancelled) this.failure = "cancelled";
    else if (!this.admission && error instanceof AgentBusyError) this.failure = "busy";
    else {
      const reason = this.dropped?.reason ?? (error instanceof PromptDroppedError && !error.refusal ? "内核在派发前取消了消息" : error);
      const detail = typeof reason === "string" && /^Cost cap reached:/i.test(reason)
        ? "会话已达到费用上限，未发起模型请求" : errorText(reason, this.session);
      this.endError = `定时任务 #${this.id} 未能完成：${detail}`;
      if (!this.deliveredTurn && this.admission !== "queued") {
        this.failure = { rejected: !this.admission || this.dropped !== undefined || error instanceof PromptDroppedError, message: this.endError };
      }
    }
  }

  /** 录制失败也必须结算，但不能把已被内核领取的正文退回。 */
  end(event: EventBody | undefined, saveError?: string): EventBody | undefined {
    if (this.admission !== "idle") return;
    const message = this.endError ?? saveError ?? (!event ? "定时任务未收到内核结算" : undefined);
    return message ? { ...event, type: "agent_end", isError: true, message } : event;
  }

  /** 无回执的异常结果保留原项，不能重新投递。 */
  result(): ScheduleDelivery {
    if (this.failure) return this.failure;
    if (this.deliveredTurn || this.admission === "queued") return;
    return { rejected: false, message: this.endError ?? `定时任务 #${this.id} 未确认送达，已保留原文` };
  }
}

/** 由会话适配器提供同一权限、录制和预处理入口。 */
export function workflowPromptDispatch(session: AgentSession, permission: () => SessionPromptParams["permission"],
  run: RunPrompt, emit: (event: EventBody) => void, requestUi: AdapterConfig["onUiRequest"], idle: () => boolean) {
  const dispatchTurn: DispatchManagedTurn = async (message, opts) => {
    const ready = opts?.attachments?.length ? Promise.withResolvers<void>() : undefined;
    void run({ message, startedAt: opts?.startedAt ?? Date.now(), permission: permission(),
      streamingBehavior: opts?.streamingBehavior, attachments: opts?.attachments, imagePositions: opts?.imagePositions,
    }, opts?.synthetic === true, ready?.resolve).then(ready ? () => ready.resolve() : undefined, error => {
      ready?.resolve();
      emit({ type: "notice", message: errorText(error, session) });
      if (idle()) emit({ type: "agent_end" });
    });
    return ready?.promise;
  };
  const dispatchSchedule: DispatchSchedule = async (item, receipt) => {
    const schedule = new SchedulePrompt(session, item.id, receipt);
    try {
      await run({ message: item.text, startedAt: Date.now(), permission: permission(), streamingBehavior: "followUp" }, false, undefined, schedule);
    } catch (error) { schedule.fail(error); }
    return schedule.result();
  };
  const returnSchedule: ReturnSchedule = async (item, message, lifetime) => {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5_000)]);
    try {
      if (signal.aborted) return false;
      const aborted = once(signal, "abort").then(() => undefined);
      const response = await Promise.race([requestUi({ method: "schedule_return", scheduleReturn: item, message }, signal), aborted]);
      return response?.cancelled === false && response.value === true;
    } catch { return false; }
  };
  return { dispatchTurn, dispatchSchedule, returnSchedule };
}
