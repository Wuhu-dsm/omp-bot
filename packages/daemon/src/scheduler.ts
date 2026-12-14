/** 以逐条已提交意图为边界；不会把一次扫描到的一组到期任务当作一次操作。 */
import { randomUUID } from "node:crypto";
import type {
  ManagedSession,
  OperationLedgerRecord,
  ScheduleMutation,
  SessionCommand,
  SessionLeaseIdentity,
} from "@omp-bot/contracts";
import { busy, type Operations } from "./operations.js";
import type { DuePrompt, RuntimeStore } from "./store.js";
import type { Supervisor } from "./supervisor.js";

type Task = SessionCommand | ScheduleMutation;
type Work = { command: Task; delivery?: DuePrompt; checkAdmission?: () => void };

/** 工作区首次唤醒、定时增删、清理和新回合共享同一会话临界区。 */
export class SessionScheduler {
  readonly #reserved = new Map<string, Task["type"]>();
  readonly #store: RuntimeStore;
  readonly #pool: Supervisor;
  readonly #operations: Operations;
  readonly #session: (id: string) => ManagedSession;
  readonly #clearing = new Set<string>();
  readonly #waitingOnly = new Set<string>();
  #closed = false;

  constructor(
    store: RuntimeStore,
    pool: Supervisor,
    operations: Operations,
    session: (id: string) => ManagedSession,
  ) {
    this.#store = store;
    this.#pool = pool;
    this.#operations = operations;
    this.#session = session;
  }

  /** 包含尚在申请槽位的操作，但不把空闲热槽误判为执行中。 */
  running(id: string): boolean {
    return this.#reserved.has(id) || this.#pool.snapshot(id).pinReasons.length > 0;
  }

  /** 仅停止新唤醒，既有在途操作仍由控制面裁决。 */
  close(): void {
    this.#closed = true;
  }

  /** 仅原生成功后安排清理；崩溃后的相同快照通过相同路径清理。 */
  refresh(id: string): void {
    this.#store.reindex(id);
    this.updateCleanup(id);
  }

  /** 人工采纳迟到成功回执后，原写者可能已经退役，不能再等原生通知。 */
  updateCleanup(id: string): void {
    if (this.#store.toClear(id).length) this.#clearing.add(id);
    else this.#clearing.delete(id);
  }

  /** 只从控制面可信接口接受用户对定义的增删。 */
  async change(
    id: string,
    requestId: string,
    command:
      | Extract<ScheduleMutation, { type: "add_schedule" }>
      | { type: "cancel_schedule"; scheduledPromptId: string },
  ): Promise<OperationLedgerRecord> {
    if (command.type !== "add_schedule" && command.type !== "cancel_schedule")
      throw new Error("投递清理由调度器执行");
    const task = await this.dispatch(id, requestId, { command });
    return task.settled;
  }

  /** 插话及中止只能送给当前活进程，不能意外冷启或抢占唤醒意图。 */
  async dispatch(id: string, requestId: string, work: Work) {
    if (this.#closed) throw busy();
    const { command, delivery } = work;
    this.#operations.checkUnused(requestId);
    const running = this.#reserved.get(id);
    const queuedInput = command.type === "steer" || command.type === "follow_up";
    // 用户回合允许插话，定时投递从等待租约到证明终态都不可被其他输入抢占。
    // 空闲热租约不是可加入的用户回合，不能借插话绕过新提示的共享目录确认。
    if (queuedInput && running !== "send_prompt") throw busy();
    if (command.type === "abort" || queuedInput) {
      const live = this.#pool.current(id);
      if (!live) throw busy();
      const op = this.#operations.dispatch(live, requestId, command);
      // 排队期间运行可先结束；原生确认入队后界面才能清空提交时的草稿。
      if (queuedInput && (await op.settled).status !== "completed")
        throw Object.assign(new Error("原回合未接受输入"), { code: "lease_conflict" });
      return op;
    }
    if (running) throw busy();
    work.checkAdmission?.();
    this.#reserved.set(id, command.type);
    this.#waitingOnly.delete(id);
    try {
      const session = this.#session(id);
      const lease = await this.#pool.acquire(session);
      if (this.#closed || this.#pool.current(id)?.workerInstanceId !== lease.workerInstanceId)
        throw busy();
      if (delivery || command.type === "clear_delivered") {
        if (this.#pool.snapshot(id).pinReasons.length) throw busy();
        // 冷启动可能跨越取消或恢复，落意图前必须再读最新原生快照。
        this.refresh(id);
      }
      // 热槽切换和冷启动均可能让出事件循环，不能复用先前的确认集合。
      work.checkAdmission?.();
      const operation = this.#operations.dispatch(lease, requestId, command, delivery);
      void operation.settled.then((record) => this.#complete(lease, work, record));
      return operation;
    } catch (error) {
      this.#reserved.delete(id);
      throw error;
    }
  }

  #complete(lease: SessionLeaseIdentity, work: Work, record: OperationLedgerRecord): void {
    const id = lease.sessionId;
    this.#reserved.delete(id);
    if (this.#closed || record.status !== "completed") return;
    if (work.delivery) this.#clearing.add(id);
    if (
      work.command.type === "add_schedule" ||
      work.command.type === "clear_delivered" ||
      work.command.type === "cancel_schedule"
    )
      this.#waitingOnly.add(id);
    if (work.command.type === "clear_delivered" && !this.#store.toClear(id).length)
      this.#clearing.delete(id);
  }

  /** 单次至多为每个空闲会话申请一个槽；并列提醒分别提交，忙或隔离不产生意图。 */
  tick(
    now: number,
    onError: (id: string, error: unknown) => void,
    blocked: (id: string) => boolean,
  ): void {
    if (this.#closed) return;
    const submit = (id: string, work: Work) => {
      if (blocked(id) || this.#reserved.has(id) || this.#pool.snapshot(id).pinReasons.length)
        return;
      void this.dispatch(id, randomUUID(), work).catch((error) => onError(id, error));
    };
    for (const id of this.#clearing) {
      const first = this.#store.toClear(id)[0];
      if (!first) this.#clearing.delete(id);
      else submit(id, { command: { type: "clear_delivered", scheduledPromptId: first } });
    }
    for (const delivery of this.#store.due(now)) {
      const { sessionId, scheduledPromptId, deliveryEpoch, text } = delivery;
      submit(sessionId, {
        command: { type: "deliver_scheduled_prompt", scheduledPromptId, deliveryEpoch, text },
        delivery,
      });
    }
    for (const id of this.#waitingOnly) {
      if (this.#reserved.has(id) || this.#pool.snapshot(id).pinReasons.length) continue;
      this.#waitingOnly.delete(id);
      this.#pool.drain(id);
    }
  }
}
