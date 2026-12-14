/** 受管 Worker 的 OMP SDK 边界：持久回执仅来自原生执行与落盘。 */
import { AgentBusyError } from "@oh-my-pi/pi-agent-core";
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
import type { ManagedWriteChannel } from "./channel.js";
import { openManagedSession } from "./managed-storage.js";
import { projectionContext } from "./projection-context.js";
import { nativeScheduleId, readPromptInput, type SdkPromptInput } from "./sdk-prompt-input.js";
import { prepareSdkSession, type SdkStreamInjection, sdkModelId } from "./sdk-session-options.js";
import { NativeTurnOwners, type PromptEvidence } from "./sdk-turn-owner.js";
import { bindSdkUi } from "./sdk-ui.js";
import { workspaceTaskRunner } from "./sdk-workspace-task.js";
import { WorkspaceToolScope, workspaceTools } from "./sdk-workspace-tools.js";
import { WorkspaceWrites } from "./workspace-writes.js";

type Session = CreateAgentSessionResult["session"];
type Prompt = Exclude<SessionCommand, { type: "abort" }>;
type SetToolUIContext = CreateAgentSessionResult["setToolUIContext"];

async function flushSession(manager: SessionManager, assertLive: () => void): Promise<void> {
  assertLive();
  await manager.ensureOnDisk();
  await manager.flush();
  assertLive();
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
    private readonly turns: NativeTurnOwners,
    private readonly tools: WorkspaceToolScope,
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
    await bindSdkUi(this.result, tracked, hasUI);
  };

  /** 热事件的唤醒计数及用量以真实原生会话为准。 */
  projectionContext() {
    return projectionContext(this.result);
  }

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
        if (!this.#session.queuedMessageCount && !this.#session.hasQueuedSteering()) {
          this.turns.clearQueue();
        }
        await flushSession(this.manager, this.assertLive);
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
      await flushSession(this.manager, this.assertLive);
    } finally {
      try {
        await this.#session.dispose();
      } finally {
        this.closeAuth();
      }
    }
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
    await flushSession(this.manager, this.assertLive);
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
    if (event.type === "turn_end" || event.type === "agent_end") this.tools.endTurn();
    if (event.type === "message_start" && event.message.role === "user") {
      this.turns.delivered(event.message.timestamp);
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
      this.turns.endRun();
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
    if (command.type === "steer" || command.type === "follow_up") {
      const queued = await this.turns.join(this.#session, input, command.type === "steer");
      return queued ? "completed" : "failed";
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
        onPromptQueued: () => {
          evidence.queued = true;
        },
        onPromptAdmitted: () => {
          evidence.admitted = true;
          this.turns.admitted(submittedAt);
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
      await flushSession(this.manager, this.assertLive);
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
      if (!evidence.queued) this.turns.discard(submittedAt);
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
  channel: ManagedWriteChannel,
): Promise<ManagedAgent> {
  return openSdkAgent(config, assertLive, onEvent, onSchedules, undefined, channel);
}

/** 创建同一原生适配器；调用方可在隔离测试中提供 SDK 流替身。 */
export async function openSdkAgent(
  config: ManagedSession,
  assertLive: () => void,
  onEvent: (event: AgentSessionEvent) => void,
  onSchedules: () => void,
  injection?: SdkStreamInjection,
  channel?: ManagedWriteChannel,
): Promise<ManagedAgent> {
  let result: CreateAgentSessionResult | undefined;
  let manager: SessionManager | undefined;
  let closeAuth = () => injection?.authStorage.close();
  try {
    const opened = await openManagedSession(config, assertLive);
    manager = opened;
    const prepared = await prepareSdkSession(config, opened, assertLive, injection);
    closeAuth = prepared.closeAuth;
    assertLive();
    const turns = new NativeTurnOwners();
    const scope = new WorkspaceToolScope(() => result && turns.bind(result.session, opened));
    if (channel) {
      const writes = new WorkspaceWrites(config, channel, assertLive);
      const flushOwner = () => flushSession(opened, assertLive);
      const delegate = workspaceTaskRunner(
        prepared.options,
        () => {
          if (!result) throw new Error("父会话尚未绑定");
          return result;
        },
        writes,
        flushOwner,
        injection?.streamFn,
      );
      Object.assign(prepared.options, workspaceTools(scope, writes, flushOwner, delegate));
    }
    result = await createAgentSession(prepared.options);
    const { session } = result;
    const actual = sdkModelId(session.model);
    if (prepared.expectedModelId !== undefined && actual !== prepared.expectedModelId) {
      throw new SessionModelRestoreError(prepared.expectedModelId);
    }
    scope.attach(result);
    if (injection) {
      session.agent.streamFn = injection.streamFn;
      injection.inspect?.(result);
    }
    session.disableStopTimeTodoReminders();
    await flushSession(opened, assertLive);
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
      turns,
      scope,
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
