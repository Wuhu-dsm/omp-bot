/** 把 SDK 主会话及其真实后代的事件汇入一条桌面时间线。 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { EventBody, MessageEndPayload, ToolEventPayload } from "@omp-bot/protocol";
import type { DesktopRecording } from "./desktop-history.ts";
import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import type { EventBusLike } from "@oh-my-pi/pi-coding-agent/task/session-observer-registry";
import { redactSdkText, SessionEvents } from "./session-events.ts";
import type { ComputerTrace } from "./computer-trace.ts";
import type { SessionRuntime } from "./session-runtime.ts";
import { SubagentRuns } from "./subagent-runs.ts";
import { redactContextText } from "./context-privacy.ts";
import { TurnDiffTracker } from "./turn-diff-tracker.ts";
import { WriteDraft } from "./write-draft.ts";
import { AdvisorActivity } from "./advisor-activity.ts";
import { observeScheduledUser } from "./schedule-prompt.ts";

/** 实时控制由当前根轮拥有；迟到事件按原始身份投递，不加入新轮改发缓冲。 */
export class DesktopStream extends SessionEvents {
  /** 只在协商委派协议成功后创建，代次按 SDK 注册对象核对。 */
  readonly agents?: SubagentRuns;
  /** 基于 OMP 原生 ChangeJournal 追踪每轮主代理与递归子代理的净文件改动。 */
  readonly diffs: TurnDiffTracker;
  /** 独立于主请求的原生顾问状态与已交付意见。 */
  readonly advisors: AdvisorActivity;
  /** 本次没有客户端请求的主轮确实由 SDK 顾问启动。 */
  public advisorContinuation = false;
  /** 桌面主请求的活动记录，插话和问答与同一主轮关联。 */
  recording?: DesktopRecording;
  private readonly runtime: SessionRuntime;
  private readonly send: (event: EventBody) => void;
  private readonly forward: (event: EventBody) => void;
  private readonly unsubscribe: () => void;
  private turnId?: string;
  private recorded?: Set<string>;
  private scheduledUsers?: WeakMap<AgentMessage, number>;

  /** 只标记内核本次实际排入的用户消息，不占用普通插话票据。 */
  markScheduledQueue(messages: readonly AgentMessage[], id: number): void {
    const user = messages.find(message => message.role === "user");
    if (user) (this.scheduledUsers ??= new WeakMap()).set(user, id);
  }

  private rawObserver?: (raw: AgentSessionEvent) => void;

  /** 注册底层原始 SDK 事件旁路观察者（如 goal_updated）。 */
  setRawObserver(observer: ((raw: AgentSessionEvent) => void) | undefined): void {
    this.rawObserver = observer;
  }

  constructor(session: AgentSession, runtime: SessionRuntime, bus: EventBusLike | undefined,
    send: (event: EventBody) => void, forward: (event: EventBody) => void, computer?: ComputerTrace) {
    const { sessionManager } = session;
    super(sessionManager.getCwd(), session, computer);
    this.runtime = runtime;
    this.send = send;
    this.forward = forward;
    this.diffs = new TurnDiffTracker(session);
    this.advisors = new AdvisorActivity(session, text => redactSdkText(text, session), forward);
    const offComputer = computer?.bind(forward);
    runtime.history.setOnJobSettled(turnId => {
      if (turnId) void this.refreshDiff(turnId);
    });
    if (bus) {
      this.agents = new SubagentRuns(session, event => {
        const fact = event.subagent;
        if (fact && this.recording?.owns(fact.turnId)) {
          this.recording.observe(event);
        } else if (fact && this.recorded?.has(fact.turnId)) {
          runtime.history.appendSubagent(fact);
          send(event);
          return;
        }
        forward(event);
      }, bus, {
        onStart: (id, turnId, at) => this.diffs.registerAgent(id, turnId, at),
        onFinish: (id, turnId, at) => {
          this.diffs.finishAgent(id, at);
          void this.refreshDiff(turnId);
        },
      });
    }
    const draft = new WriteDraft();
    const off = session.subscribe(raw => {
      runtime.observe(raw);
      this.agents?.observe(raw);
      this.rawObserver?.(raw);
      const user = raw.type === "message_end" && raw.message.role === "user"
        ? this.recording?.projectUser(raw.message) : undefined;
      const event = draft.observe(raw) ?? this.map(raw, user);
      if (event?.advisorCard) {
        this.advisors.deliver(event.advisorCard, this.turnId);
        return;
      }
      this.advisors.observe(raw);
      if (!event) return;
      if (raw.type === "message_end" && raw.message.role === "user") {
        const scheduleId = this.scheduledUsers?.get(raw.message);
        if (scheduleId !== undefined) (event.payload as MessageEndPayload).scheduleId = scheduleId;
        else observeScheduledUser(session);
      }
      // 根 Task/Eval 预览可能重复携带子级正文，须与协作记录使用同一隐私边界。
      if (this.agents && (event.type === "tool_update" || event.type === "tool_end") &&
          (event.toolName === "task" || event.toolName === "eval")) {
        const payload = event.payload as ToolEventPayload | undefined;
        if (payload?.text) payload.text = redactContextText(payload.text, session);
      }
      if (event.type === "agent_start") {
        this.advisorContinuation = event.advisorContinuation === true && !this.recording;
        if (this.advisorContinuation) this.begin(false);
        if (this.turnId) event.turnId = this.turnId;
      }
      if (event.type === "agent_end") {
        this.advisorContinuation = false;
        this.agents?.settle();
      }
      this.recording?.observe(event);
      if (!this.recording || event.type !== "agent_end") forward(event);
      if (event.type === "message_end" && event.role === "assistant" && this.turnId) {
        const payload = event.payload as MessageEndPayload | undefined;
        if (payload?.toolUse === false && !payload.error && payload.text?.trim()) {
          void this.refreshDiff(this.turnId);
        }
      }
    });
    const offTitle = sessionManager.onSessionNameChanged(() => {
      const title = sessionManager.getSessionName();
      if (title) send({ type: "session_title", message: redactSdkText(title, session) });
    });
    this.unsubscribe = () => { offComputer?.(); offTitle(); off(); };
  }

  /** 将零补丁捕获的嵌套子工具事件按同一轮次录制并推往桌面。 */
  observeNested(event: EventBody): void {
    this.recording?.observe(event);
    this.forward(event);
  }

  /** 在 SDK 首帧前分配身份，不用等待第一个子工具启动。 */
  begin(record: boolean): string {
    this.turnId = this.agents?.begin() ?? crypto.randomUUID();
    this.runtime.history.bindTurnId(this.turnId);
    this.diffs.beginTurn(this.turnId);
    if (record) (this.recorded ??= new Set()).add(this.turnId);
    return this.turnId;
  }

  /** 仅匹配已发出开始事件且未结算的轮次；内部调用可直接捕获当前运行。 */
  steerTarget(turnId?: string): Promise<void> | undefined {
    return turnId === undefined || turnId === this.turnId ? this.settled : undefined;
  }

  /** 等待本轮 ChangeJournal 起始游标就绪。 */
  ready(): Promise<void> {
    return this.diffs.ready();
  }

  /** 解除所有后代观察，释放尚未完成的事件等待。 */
  dispose(): void {
    this.runtime.history.setOnJobSettled(undefined);
    this.diffs.dispose();
    this.unsubscribe();
    this.agents?.dispose();
    this.stopWaiting();
  }

  private refreshDiff(turnId: string): Promise<void> {
    const owned = Boolean(this.recording?.owns(turnId));
    const late = !owned && Boolean(this.recorded?.has(turnId));
    if (!owned && !late && turnId !== this.turnId) return Promise.resolve();
    return this.diffs.publishTurn(
      turnId,
      late ? this.send : this.forward,
      late ? diff => this.runtime.history.appendTurnDiff(diff) : undefined,
    );
  }
}
