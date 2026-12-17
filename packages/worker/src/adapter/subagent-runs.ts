/** 工作台子代理事实由本会话树的 SDK 事件产生，原生名字不进入桌面控制协议。 */
import type { AgentSession, AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { AgentRegistry, type AgentRef } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { AgentLifecycleManager } from "@oh-my-pi/pi-coding-agent/registry/agent-lifecycle";
import { agentRunOf } from "@oh-my-pi/pi-coding-agent/async/job-control";
import { stopObservedAgentRun } from "./subagent-stop.ts";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import {
  TASK_SUBAGENT_LIFECYCLE_CHANNEL, TASK_SUBAGENT_PROGRESS_CHANNEL,
  type EventBusLike, type SubagentLifecyclePayload, type SubagentProgressPayload,
} from "@oh-my-pi/pi-coding-agent/task/session-observer-registry";
import { TASK_SUBAGENT_EVENT_CHANNEL } from "@oh-my-pi/pi-coding-agent/task/types";
import type { EventBody, SubagentCommand, SubagentEvent, UiRequestBody } from "@omp-bot/protocol";
import { redactContextText } from "./context-privacy.ts";
import { SessionEvents } from "./session-events.ts";
import {
  displayAssignment, displayOutcome, isDurableSubagentStream, outcomeStatus, peerMessage, projectChildEvidence,
  sanitizeSubagentStream, taskDisplayItems, taskPreflightError,
  type PeerMessage, type RetryEvidence, type SubagentOutcome, type TaskDisplayItem,
} from "./subagent-evidence.ts";

interface Turn {
  /** 本轮在桌面协议中的身份。 */
  id: string;
  /** 原生调用与批次组合只在此轮内复用。 */
  batches: Map<string, string>;
  /** 只从当前轮的实例 ID 寻址。 */
  runs: Map<string, Run>;
  /** 结算以后仍能观察结果，但不再接受控制。 */
  closed?: true;
}

interface DispatchCall {
  /** 发起工具对应的主轮。 */ turn: Turn;
  /** 按原生派发项保留展示线索；不用于授权或控制。 */ items?: (TaskDisplayItem | undefined)[];
}

interface NativeIdentity {
  /** SDK 注册名只用于进程内查询。 */ id: string;
  /** 复用注册名时也绝不会复用此代次。 */ generation: number;
  /** SDK 父级作业所有者。 */ parentId: string;
  /** 本实例原生会话键。 */ instanceKey: string;
  /** 上级发起派发时的实例键。 */ parentSessionKey?: string;
}

interface Run extends RetryEvidence {
  /** 当前派发或父调用所属轮次。 */ turn: Turn;
  /** 交给桌面的不透明实例身份。 */ id: string;
  /** 只保存注册身份，不延长原生会话对象的寿命。 */ native?: NativeIdentity;
  /** 本次派发批次的身份。 */ batchId: string;
  /** SDK 发起调用身份，用于区分保活代理多次执行。 */ call?: string;
  /** SDK 在同一个 Eval 调用内发出的独立工作池批次。 */ batchKey?: string;
  /** SDK 发起方和执行器共享的本次派发身份。 */ outcomeId?: string;
  /** 同时可见的原生父实例。 */ parentId?: string;
  /** 挂在主对话中的根工具调用。 */ toolCallId?: string;
  /** 脱敏展示名。 */ name: string;
  /** 脱敏定义名。 */ role: string;
  /** 整个实例历史共享头像。 */ avatar: number;
  /** 该次执行进入原生观察的时间。 */ startedAt: number;
  /** 最近一次实际生效的模型。 */ model?: string;
  /** SDK 报告的实际思考等级。 */ effort?: string;
  /** 独立子会话流式事件投影器。 */ projector?: SessionEvents;
  /** 不让持续输出的任务占满持久记录；终态不受限。 */ detailCount: number;
  /** 已投影的可持久化流式边界条数。 */ durableStreams: number;
  /** 已投影的实时增量条数。 */ liveStreams: number;
  /** 已有 executor 生命周期终态，不再投递控制。 */ ended?: true;
  /** 已投影提交结果。 */ finished?: true;
  /** 已有真实 stop 请求尚待 SDK 终态。 */ stopping?: true;
}

type Lifecycle = SubagentLifecyclePayload & { assignment?: string; observation?: { outcomeId: string; batchKey?: string } };
type ChildFrame = { id: string; event: AgentSessionEvent };
type Origin = NonNullable<UiRequestBody["meta"]>["subagent"];
const observers = new WeakMap<AgentSession, SubagentRuns>();

/** 返回真实注册实例的 UI 来源；没有当前轮归属时不打标。 */
export function subagentOrigin(session: AgentSession, id: string): Origin {
  return observers.get(session)?.origin(id);
}

/** Desktop 每个根会话独占观察器；界面只使用其投影，不持有原生会话。 */
export class SubagentRuns {
  private readonly registry = AgentRegistry.global();
  private readonly native = new Map<string, Run>();
  private readonly calls = new Map<string, DispatchCall>();
  private readonly avatars: number[] = [];
  private readonly unsubscribe: (() => void)[];
  private readonly deliveries = new Set<string>();
  private readonly childFrames = new WeakSet<AgentSessionEvent>();
  private readonly outcomes = new Set<string>();
  private readonly reportedCalls = new Set<string>();
  private readonly launched = new Map<string, Run>();
  private current?: Turn;

  constructor(private readonly session: AgentSession, private readonly emit: (event: EventBody) => void, bus: EventBusLike,
    private readonly hooks?: { onStart?: (id: string, turnId: string, at: number) => void; onFinish?: (id: string, turnId: string, at: number) => void }) {
    observers.set(session, this);
    this.unsubscribe = [
      bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, data => this.lifecycle(data as Lifecycle)),
      bus.on(TASK_SUBAGENT_PROGRESS_CHANNEL, data => this.progress(data as SubagentProgressPayload)),
      bus.on(TASK_SUBAGENT_EVENT_CHANNEL, data => this.childEvent(data as ChildFrame)),
      bus.on("task:subagent:outcome", data => this.outcome(data as SubagentOutcome)),
    ];
  }

  /** 轮次由根请求开启，不因插话、重试和原生 pause 重开。 */
  public begin(): string {
    this.settle();
    this.current = { id: crypto.randomUUID(), batches: new Map(), runs: new Map() };
    return this.current.id;
  }

  /** 在根事件投影前捕获调用身份，迟到派发仍回到发起轮。 */
  public observe(event: AgentSessionEvent): void {
    if (this.current && event.type === "tool_execution_start") {
      this.trackCall(event.toolName, event.toolCallId, this.current, event.args);
    } else if (this.current && event.type === "message_update") {
      // 批量 task 可能在参数仍流式到达时就已开始执行。
      const delta = event.assistantMessageEvent;
      if (delta.type === "toolcall_start") {
        const call = delta.partial.content[delta.contentIndex];
        if (call?.type === "toolCall") this.trackCall(call.name, call.id, this.current);
      }
    }
    const root = this.session.getAgentId();
    const message = peerMessage(event);
    if (message) this.delivered(root, message);
    else if (root) this.committedTaskError(root, event);
  }

  /** 送达和单停都要求当前桌面轮、原生代次、父级作业归属一致。 */
  public async control(command: SubagentCommand): Promise<boolean> {
    const turn = this.current;
    if (!turn || turn.closed || command.turnId !== turn.id) return false;
    const run = turn.runs.get(command.agentId);
    const native = run?.native;
    if (!run || !native || run.ended || run.finished || run.stopping || this.native.get(native.id) !== run) return false;
    const ref = this.registry.get(native.id);
    const live = ref?.session;
    if (ref?.generation !== native.generation || ref.status !== "running" || !live || ref.parentId !== native.parentId) return false;
    const manager = this.session.asyncJobManager;
    let jobId: string | undefined;
    for (const job of manager?.getRunningJobs() ?? []) {
      const poolBatch = job.type === "task" && job.agentId === ref.id && job.label === run.batchKey;
      if (!poolBatch && agentRunOf(job) !== ref.id) continue;
      if (job.ownerId !== native.parentId) return false;
      if (poolBatch) jobId = job.id;
    }
    if (command.action === "send") {
      const { text } = command;
      // 受管子会话在同线程。原生接口只向仍开放的轮接纳，不会复活刚结束的代理。
      if (text.length > 8192 || !/\S/.test(text) || !("joinActiveTurn" in live)) return false;
      try { return await (live as AgentSession).joinActiveTurn(text); }
      catch { return false; }
    }
    run.stopping = true;
    const outcome = await stopObservedAgentRun({ agentRegistry: this.registry, agentLifecycle: () => AgentLifecycleManager.global() },
      manager, ref.id, USER_INTERRUPT_LABEL, { generation: ref.generation, ownerId: native.parentId, jobId });
    if (outcome.status === "cancelled") {
      if (!run.finished) this.publish(run, { kind: "stopping", canControl: false });
      return true;
    }
    run.stopping = undefined;
    return false;
  }

  /** 主轮停止只撤销控制，取消与子级清理由原生主会话处理。 */
  public stopTurn(): void { this.settle(); }

  /** 根轮结算不会假定仍运行的子级已停止。 */
  public settle(): void {
    const turn = this.current;
    if (!turn || turn.closed) return;
    turn.closed = true;
    for (const run of turn.runs.values()) {
      if (!run.finished && !run.ended && !run.stopping) this.publish(run, { kind: "update", canControl: false });
    }
    turn.runs.clear();
  }

  /** 只使用仍与此 SDK 注册代次对应的已知实例。 */
  public origin(id: string): Origin {
    const run = this.native.get(id);
    if (!run?.native || run.ended || run.finished || run.stopping || run.turn !== this.current ||
        run.turn.closed || this.registry.get(id)?.generation !== run.native.generation) return undefined;
    return { agentId: run.id, turnId: run.turn.id, name: run.name };
  }

  /** 解除 SDK 订阅，不在关闭时补写虚假的终态。 */
  public dispose(): void {
    for (const off of this.unsubscribe) off();
    observers.delete(this.session);
  }

  private trackCall(name: string, id: string, turn: Turn, args?: unknown, parent?: Run): void {
    if (name !== "task" && name !== "eval") return;
    const key = parent ? `${parent.id}\0${id}` : id;
    let dispatch = this.calls.get(key);
    if (!dispatch) {
      if (this.calls.size >= 4096) this.calls.delete(this.calls.keys().next().value!);
      this.calls.set(key, dispatch = { turn });
    }
    if (name === "task" && args !== undefined) dispatch.items = taskDisplayItems(args, label => this.clean(label, 512, parent));
  }

  private lifecycle(frame: Lifecycle): void {
    const observation = frame.observation;
    if (frame.status !== "started") {
      const run = observation ? this.launched.get(observation.outcomeId) : this.native.get(frame.id);
      if (!run || run.ended || run.finished || run.call !== frame.parentToolCallId) return;
      run.ended = true;
      // 执行已不可控，终态仍由发起方在合并、校验及清理后结算。
      if (!observation && !run.outcomeId) this.finish(run, outcomeStatus[frame.status]);
      else if (!run.turn.closed) this.publish(run, { kind: "update", canControl: false });
      return;
    }
    const ref = this.registry.get(frame.id);
    if (!ref || ref.kind !== "sub" || !ref.parentId || !ref.session) return;
    const direct = ref.parentId === this.session.getAgentId();
    const parent = direct ? undefined : this.native.get(ref.parentId);
    if (ref.parentSessionKey !== (direct ? this.session.instanceKey : parent?.native?.instanceKey) || (!direct && !parent)) return;
    const call = frame.parentToolCallId;
    const dispatch = call ? this.calls.get(parent ? `${parent.id}\0${call}` : call) : undefined;
    const turn = parent?.turn ?? dispatch?.turn;
    if (!turn) return;
    const prior = this.native.get(ref.id);
    if (observation
      ? this.launched.has(observation.outcomeId) || this.outcomes.has(observation.outcomeId)
      : prior?.native?.generation === ref.generation && prior.turn === turn && prior.call === call) return;
    const item = dispatch?.items?.[frame.index];
    const run = this.createRun(turn, call, observation?.batchKey, parent, ref, frame.agent, item?.name);
    run.outcomeId = observation?.outcomeId;
    if (prior) this.native.delete(ref.id);
    this.native.set(ref.id, run);
    if (this.native.size > 4096) {
      for (const [id, item] of this.native) {
        if (item.finished) { this.native.delete(id); break; }
      }
    }
    if (!turn.closed) turn.runs.set(run.id, run);
    if (run.outcomeId) this.launched.set(run.outcomeId, run);
    if (call) this.remember(this.reportedCalls, `${ref.parentId}\0${call}`);
    const assignment = frame.assignment && displayAssignment(frame.assignment, item?.steps);
    this.publish(run, { kind: "start", from: "parent", text: assignment && this.clean(assignment, 8192, run),
      canControl: !turn.closed });
    this.hooks?.onStart?.(ref.id, turn.id, run.startedAt);
  }

  private createRun(turn: Turn, call?: string, batchKey?: string, parent?: Run, ref?: AgentRef, role?: string, label?: string): Run {
    const key = `${parent?.id ?? ""}\0${call ?? ref?.id ?? crypto.randomUUID()}\0${batchKey ?? ""}`;
    let batchId = turn.batches.get(key);
    if (!batchId) turn.batches.set(key, batchId = crypto.randomUUID());
    return {
      turn, id: crypto.randomUUID(), batchId, call, batchKey, parentId: parent?.id,
      native: ref?.session && ref.parentId ? { id: ref.id, generation: ref.generation, parentId: ref.parentId,
        instanceKey: ref.session.instanceKey, parentSessionKey: ref.parentSessionKey } : undefined,
      toolCallId: parent ? parent.toolCallId : call, name: label ?? this.clean(ref?.displayName ?? role ?? "子代理", 512),
      role: this.clean(role ?? "子代理", 128), avatar: this.avatar(), startedAt: Date.now(), detailCount: 0, durableStreams: 0, liveStreams: 0,
    };
  }

  private progress(frame: SubagentProgressPayload): void {
    const { progress, parentToolCallId } = frame;
    const run = this.native.get(progress.id);
    if (!run || run.ended || run.finished || run.call !== parentToolCallId) return;
    const model = progress.resolvedModelIdentity ?? progress.resolvedModel;
    const effort = progress.resolvedThinkingLevel;
    const nextModel = model ? this.clean(model, 256, run) : run.model;
    const nextEffort = effort ? this.clean(effort, 64, run) : run.effort;
    if (run.model === nextModel && run.effort === nextEffort) return;
    run.model = nextModel;
    run.effort = nextEffort;
    this.publish(run, { kind: "update", model: nextModel, effort: nextEffort });
  }

  private childEvent({ id, event }: ChildFrame): void {
    if (this.childFrames.has(event)) return;
    this.childFrames.add(event);
    const message = peerMessage(event);
    if (message) { this.delivered(id, message); return; }
    const run = this.native.get(id);
    if (!run?.native || run.finished || this.registry.get(id)?.generation !== run.native.generation) return;
    if (event.type === "tool_execution_start") this.trackCall(event.toolName, event.toolCallId, run.turn, event.args, run);
    this.committedTaskError(id, event);
    const detail = projectChildEvidence(event, run);
    if (detail) this.detail(run, detail);
    this.projectStream(run, event);
  }

  private projectStream(run: Run, event: AgentSessionEvent): void {
    const projector = run.projector ??= new SessionEvents(this.session.sessionManager?.getCwd?.() ?? "", this.childSession(run));
    const mapped = projector.map(event);
    if (!mapped) return;
    const stream = sanitizeSubagentStream(mapped, (text, limit) => this.clean(text, limit, run));
    if (!stream) return;
    const durable = isDurableSubagentStream(stream);
    if (run.turn.closed && !durable) return;
    if (durable ? run.durableStreams >= 512 : run.liveStreams >= 8192) return;
    if (durable) run.durableStreams++; else run.liveStreams++;
    this.publish(run, { kind: "stream", stream });
  }

  private committedTaskError(parentId: string, event: AgentSessionEvent): void {
    if (event.type !== "tool_execution_end" || this.reportedCalls.has(`${parentId}\0${event.toolCallId}`)) return;
    const text = taskPreflightError(event);
    if (text) this.outcome({ parentId, parentToolCallId: event.toolCallId, status: "failed", error: text });
  }

  private delivered(to: string | undefined, message: PeerMessage): void {
    const sender = this.native.get(message.from);
    const receiver = to ? this.native.get(to) : undefined;
    const fromParent = receiver?.native?.parentId === message.from;
    const fromChild = sender?.native?.parentId === to;
    const run = fromParent ? receiver : fromChild ? sender : undefined;
    if (!run || message.at < run.startedAt || this.deliveries.has(message.id)) return;
    this.remember(this.deliveries, message.id);
    this.detail(run, { kind: "message", from: fromParent ? "parent" : "child", text: message.text, at: message.at });
  }

  private outcome(frame: SubagentOutcome): void {
    if (frame.outcomeId && this.outcomes.has(frame.outcomeId)) return;
    const parentIsRoot = frame.parentId === this.session.getAgentId();
    const parent = parentIsRoot ? undefined : this.native.get(frame.parentId);
    const call = frame.parentToolCallId;
    const existing = frame.outcomeId ? this.launched.get(frame.outcomeId) : frame.id ? this.native.get(frame.id) : undefined;
    const run = existing?.call === call && existing?.batchKey === frame.batchKey ? existing : undefined;
    if (run) {
      if (run.finished || run.native?.parentId !== frame.parentId ||
          (frame.parentSessionKey && run.native.parentSessionKey !== frame.parentSessionKey)) return;
    } else if ((!parentIsRoot && !parent) ||
        (frame.parentSessionKey && frame.parentSessionKey !== (parentIsRoot ? this.session.instanceKey : parent?.native?.instanceKey))) return;
    if (frame.outcomeId) this.remember(this.outcomes, frame.outcomeId);
    if (call) this.remember(this.reportedCalls, `${frame.parentId}\0${call}`);
    const text = displayOutcome(frame);
    if (run) {
      if (run.outcomeId) this.launched.delete(run.outcomeId);
      for (const job of frame.handedOffJobs?.slice(0, 32) ?? []) {
        this.publish(run, { kind: "handoff", text: this.clean(job.label, 512, run) });
      }
      this.finish(run, outcomeStatus[frame.status], text);
    } else if (frame.status !== "completed") {
      const dispatch = call ? this.calls.get(parent ? `${parent.id}\0${call}` : call) : undefined;
      const turn = parent?.turn ?? dispatch?.turn;
      if (!turn) return;
      const label = frame.index !== undefined ? dispatch?.items?.[frame.index]?.name : undefined;
      const refused = this.createRun(turn, call, frame.batchKey, parent, undefined, frame.agent, label);
      this.finish(refused, outcomeStatus[frame.status], text, true);
    }
  }

  private finish(run: Run, status: NonNullable<SubagentEvent["status"]>, text?: string, beforeStart?: true): void {
    run.finished = true;
    run.turn.runs.delete(run.id);
    this.publish(run, { kind: "finish", status, text: text ? this.clean(text, 8192, run) : undefined, beforeStart, canControl: false });
    if (run.native) this.hooks?.onFinish?.(run.native.id, run.turn.id, Date.now());
  }

  private detail(run: Run, event: Pick<SubagentEvent, "kind"> & Partial<SubagentEvent>): void {
    if (run.detailCount >= 256) return;
    run.detailCount++;
    this.publish(run, { ...event, toolName: event.toolName && this.clean(event.toolName, 128, run),
      text: event.text && this.clean(event.text, 8192, run) });
  }

  private remember(set: Set<string>, id: string): void {
    if (set.size >= 4096) set.delete(set.values().next().value!);
    set.add(id);
  }

  private avatar(): number {
    if (!this.avatars.length) {
      for (let i = 0; i < 10; i++) {
        const target = Math.floor(Math.random() * (i + 1));
        this.avatars[i] = this.avatars[target];
        this.avatars[target] = i;
      }
    }
    return this.avatars.pop()!;
  }

  private childSession(run?: Run): AgentSession | undefined {
    const ref = run?.native ? this.registry.get(run.native.id) : undefined;
    const session = ref?.generation === run?.native?.generation ? ref?.session : undefined;
    return session && "obfuscator" in session ? session as AgentSession : undefined;
  }

  private clean(text: string, limit: number, run?: Run): string {
    const value = this.childSession(run)?.obfuscator?.obfuscate(text) ?? text;
    return redactContextText(value, this.session).slice(0, limit);
  }

  private publish(run: Run, event: Pick<SubagentEvent, "kind"> & Partial<SubagentEvent>): void {
    this.emit({ type: "subagent", subagent: {
      ...event, id: crypto.randomUUID(), at: event.at ?? Date.now(), agentId: run.id, turnId: run.turn.id,
      batchId: run.batchId, parentId: run.parentId, toolCallId: run.toolCallId,
      name: run.name, role: run.role, avatar: run.avatar,
    } });
  }
}
