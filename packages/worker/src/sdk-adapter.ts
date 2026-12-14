/** 受管 Worker 的 OMP SDK 边界：持久回执仅来自原生执行与落盘。 */
import { AgentBusyError } from "@oh-my-pi/pi-agent-core";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";
import { type CreateAgentSessionResult, createAgentSession } from "@oh-my-pi/pi-coding-agent/sdk";
import {
  type AgentSessionEvent,
  PromptDroppedError,
} from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";
import { SessionModelRestoreError } from "@oh-my-pi/pi-coding-agent/session/model-restore-error";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type {
  ManagedSession,
  ReportedOperationStatus,
  ScheduleMutation,
  SessionCommand,
  WorkerPinReason,
} from "@omp-bot/contracts";
import { openManagedSession } from "./managed-storage.js";
import { nativeScheduleId, readPromptInput, type SdkPromptInput } from "./sdk-prompt-input.js";
import { prepareSdkSession, type SdkStreamInjection, sdkModelId } from "./sdk-session-options.js";
import { guardManagedTool } from "./sdk-tool-policy.js";

type Session = CreateAgentSessionResult["session"];
type Prompt = Exclude<SessionCommand, { type: "abort" }>;
type SetToolUIContext = CreateAgentSessionResult["setToolUIContext"];

interface PromptEvidence {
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

/** 每个绑定会话只持有一个原生 SDK 实例及其受守卫的写者。 */
export class ManagedAgent {
  readonly #pending = new Map<number, PromptEvidence>();
  readonly #unsubscribe: () => void;
  #lastTimestamp = 0;
  #owner: PromptEvidence | undefined;
  #approvalWaits = 0;
  #disposed = false;

  constructor(
    private readonly config: ManagedSession,
    private readonly result: CreateAgentSessionResult,
    private readonly manager: SessionManager,
    private readonly assertLive: () => void,
    private readonly closeAuth: () => void,
    onEvent: (event: AgentSessionEvent) => void,
    private readonly onSchedules: () => void,
    /** Worker 对应的原生 JSONL 文件。 */
    readonly sessionFile: string,
    /** 已恢复或选择的精确模型标识。 */
    readonly modelId: string | null,
  ) {
    this.#unsubscribe = this.#session.subscribe((event) => {
      this.#observe(event);
      onEvent(event);
    });
    this.#session.setPromptDropped(({ text }) => {
      let dropped: PromptEvidence | undefined;
      for (const prompt of this.#pending.values()) {
        if (prompt.text !== text || prompt.delivered) continue;
        if (dropped) return;
        dropped = prompt;
      }
      if (dropped) dropped.dropped = true;
    });
  }

  get #session(): Session {
    return this.result.session;
  }

  /** 设置原生工具界面，并在 SDK 等待人工审批期间阻止回收。 */
  readonly setToolUIContext = async (
    ui: Parameters<SetToolUIContext>[0],
    hasUI: boolean,
  ): Promise<void> => {
    this.assertLive();
    const approve = ui.approve;
    let tracked = ui;
    if (approve) {
      const trackedApprove: typeof approve = async (...args) => {
        this.#approvalWaits++;
        try {
          return await approve.apply(ui, args);
        } finally {
          this.#approvalWaits--;
        }
      };
      tracked = new Proxy(ui, {
        get: (target, prop, receiver) =>
          prop === "approve" ? trackedApprove : Reflect.get(target, prop, receiver),
      });
    }
    this.result.setToolUIContext(tracked, hasUI);
    // SDK 的原生 ApprovalBroker 另从 ExtensionRunner 取得 UI，不能只更新工具上下文。
    await initializeExtensions(this.#session, {
      mode: "rpc",
      ...(hasUI && { uiContext: tracked }),
      reportSendError: () => this.#session.emitNotice("error", "受管会话扩展发送失败"),
      reportRuntimeError: () => this.#session.emitNotice("error", "受管会话扩展运行失败"),
    });
  };

  /** 原生运行、队列、暂停、重试及人工等待均不是可回收的空闲会话。 */
  pins(): WorkerPinReason[] {
    const native = this.#session;
    const pins: WorkerPinReason[] = [];
    if (
      native.isStreaming ||
      native.isAborting ||
      native.hasAdmittedSubmission ||
      this.#pending.size
    )
      pins.push("streaming");
    if (native.queuedMessageCount || native.hasQueuedSteering()) pins.push("queued_input");
    if (native.isRunActive && !native.isStreaming) pins.push("paused_session");
    if (native.isRetrying) pins.push("retry_backoff");
    if (native.isCompacting || native.hasPostPromptWork) pins.push("ephemeral_state");
    if (native.wakeSources?.jobs.length) pins.push("active_async_job");
    if (native.wakeSources?.agents.length) pins.push("active_subagent");
    if (this.#approvalWaits) pins.push("awaiting_human_ui");
    return pins;
  }

  /** 执行真实 SDK 命令；无法证明执行结局时抛出，由控制面裁决。 */
  async execute(command: SessionCommand | ScheduleMutation): Promise<ReportedOperationStatus> {
    this.assertLive();
    if (this.#disposed) throw new Error("受管会话已关闭");
    switch (command.type) {
      case "abort":
        for (const prompt of this.#pending.values()) {
          if (!prompt.terminal) prompt.aborted = true;
        }
        await this.#session.abort({ reason: USER_INTERRUPT_LABEL });
        await this.#flush();
        return "completed";
      case "add_schedule":
      case "cancel_schedule":
      case "clear_delivered":
        return this.#mutateSchedule(command);
      default:
        return this.#prompt(command);
    }
  }

  /** 刷完原生写者并释放 SDK 资源；失败不能被视为空闲。 */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#unsubscribe();
    this.#session.setPromptDropped(undefined);
    try {
      await this.#session.waitForIdle();
      await this.#flush();
    } finally {
      try {
        await this.#session.dispose();
      } finally {
        this.closeAuth();
      }
    }
  }

  async #flush(): Promise<void> {
    this.assertLive();
    await this.manager.ensureOnDisk();
    await this.manager.flush();
    this.assertLive();
  }

  async #mutateSchedule(command: ScheduleMutation): Promise<ReportedOperationStatus> {
    const scheduler = this.#session.scheduledPrompts;
    if (command.type === "add_schedule") {
      scheduler.add(command.text, command.dueAt);
    } else {
      const id = nativeScheduleId(command.scheduledPromptId);
      if (id === undefined) return "failed";
      if (!scheduler.cancel(id)) return command.type === "clear_delivered" ? "completed" : "failed";
    }
    await this.#flush();
    this.onSchedules();
    return "completed";
  }

  #canDeliver(
    command: Extract<Prompt, { type: "deliver_scheduled_prompt" }>,
    input: SdkPromptInput,
  ): boolean {
    const native = this.#session;
    if (
      native.isRunActive ||
      native.isStreaming ||
      native.isCompacting ||
      native.hasAdmittedSubmission ||
      native.queuedMessageCount
    ) {
      return false;
    }
    const id = nativeScheduleId(command.scheduledPromptId);
    const definition = native.scheduledPrompts.prompts.find((item) => item.id === id);
    return (
      definition !== undefined &&
      definition.text === input.text &&
      definition.dueAt <= Date.now() &&
      !input.images?.length
    );
  }

  #observe(event: AgentSessionEvent): void {
    if (event.type === "message_start" && event.message.role === "user") {
      this.#owner = this.#pending.get(event.message.timestamp);
      if (this.#owner?.admitted) {
        this.#owner.delivered = true;
        this.#owner.stop = undefined;
      }
    } else if (
      event.type === "turn_end" &&
      this.#owner?.delivered &&
      event.message.role === "assistant"
    ) {
      const { stopReason, content } = event.message;
      this.#owner.stop =
        stopReason === "stop" && content.some((block) => block.type === "toolCall")
          ? "toolUse"
          : stopReason;
    } else if (event.type === "agent_end") {
      for (const prompt of this.#pending.values()) {
        if (prompt.delivered) prompt.terminal = true;
      }
      this.#owner = undefined;
    }
  }

  async #prompt(command: Prompt): Promise<ReportedOperationStatus> {
    const scheduled = command.type === "deliver_scheduled_prompt";
    let input: SdkPromptInput;
    try {
      input = readPromptInput(this.config.artifactDir, command);
    } catch {
      // 工件校验在接触原生提示队列前失败，可明确证明没有投递。
      return "failed";
    }
    if (scheduled && (this.#pending.size || !this.#canDeliver(command, input))) return "failed";
    const submittedAt = Math.max(Date.now(), this.#lastTimestamp + 1);
    this.#lastTimestamp = submittedAt;
    const evidence: PromptEvidence = {
      text: input.text,
      admitted: false,
      queued: false,
      delivered: false,
      dropped: false,
      aborted: false,
      stop: undefined,
      terminal: false,
    };
    this.#pending.set(submittedAt, evidence);
    try {
      const accepted = await this.#session.prompt(input.text, {
        submittedAt,
        userInitiated: true,
        throwOnDrop: true,
        expandPromptTemplates: false,
        runCommands: false,
        ...(input.images && { images: input.images }),
        ...(command.type === "steer" && { streamingBehavior: "steer" }),
        ...(command.type === "follow_up" && { streamingBehavior: "followUp" }),
        onPromptQueued: () => {
          evidence.queued = true;
        },
        onPromptAdmitted: () => {
          evidence.admitted = true;
        },
      });
      if (!accepted || !evidence.admitted) return "failed";
      // 插话与追问可以回执 SDK 已入队；定时投递不允许这个成功路径。
      if (evidence.queued) {
        if (scheduled) throw new Error("定时提示仅入队，无法证明投递结果");
        return evidence.aborted ? "cancelled" : "completed";
      }
      await this.#session.waitForIdle();
      if (evidence.delivered) await this.#session.waitForRunEnd();
      await this.#flush();
      if (evidence.aborted || evidence.stop === "aborted") return "cancelled";
      if (!evidence.delivered || !evidence.terminal || !evidence.stop) {
        throw new Error("缺少对应的原生提示或回合终态，无法证明投递结果");
      }
      return evidence.stop === "stop" ? "completed" : "failed";
    } catch (error) {
      if (
        !evidence.delivered &&
        (evidence.dropped || error instanceof PromptDroppedError || error instanceof AgentBusyError)
      ) {
        return evidence.aborted ? "cancelled" : "failed";
      }
      throw error;
    } finally {
      this.#pending.delete(submittedAt);
    }
  }
}

/** 创建生产 SDK 适配器，使用 SDK 自身的模型传输。 */
export async function createManagedAgent(
  config: ManagedSession,
  assertLive: () => void,
  onEvent: (event: AgentSessionEvent) => void,
  onSchedules: () => void,
): Promise<ManagedAgent> {
  return openSdkAgent(config, assertLive, onEvent, onSchedules);
}

/** 创建同一原生适配器；调用方可在隔离测试中提供 SDK 流替身。 */
export async function openSdkAgent(
  config: ManagedSession,
  assertLive: () => void,
  onEvent: (event: AgentSessionEvent) => void,
  onSchedules: () => void,
  injection?: SdkStreamInjection,
): Promise<ManagedAgent> {
  let result: CreateAgentSessionResult | undefined;
  let manager: SessionManager | undefined;
  let closeAuth = () => injection?.authStorage.close();
  try {
    manager = await openManagedSession(config, assertLive);
    const prepared = await prepareSdkSession(config, manager, assertLive, injection);
    closeAuth = prepared.closeAuth;
    assertLive();
    result = await createAgentSession(prepared.options);
    const { session } = result;
    const actual = sdkModelId(session.model);
    if (prepared.expectedModelId !== undefined && actual !== prepared.expectedModelId) {
      throw new SessionModelRestoreError(prepared.expectedModelId);
    }
    const nativeToolGate = session.agent.beforeToolCall;
    session.agent.beforeToolCall = (context, signal) =>
      guardManagedTool(context) ?? nativeToolGate?.(context, signal);
    if (injection) {
      session.agent.streamFn = injection.streamFn;
      injection.inspect?.(result);
    }
    session.disableStopTimeTodoReminders();
    assertLive();
    await manager.ensureOnDisk();
    await manager.flush();
    assertLive();
    const file = manager.getSessionFile();
    if (!file) throw new Error("受管 SDK 会话没有 JSONL 文件");
    return new ManagedAgent(
      config,
      result,
      manager,
      assertLive,
      closeAuth,
      onEvent,
      onSchedules,
      file,
      actual,
    );
  } catch (error) {
    try {
      if (result) await result.session.dispose();
      else await manager?.close();
    } finally {
      closeAuth();
    }
    throw error;
  }
}
