/** 派发和裁决共享一份关系账本。内存中的等待者只负责通知，不是恢复依据。 */
import { randomUUID } from "node:crypto";
import {
  type FileIntent,
  type ManagedDown,
  type OperationIdentity,
  type OperationLedgerRecord,
  type OperationOutcomePayload,
  type ScheduleMutation,
  type SessionCommand,
  type SessionLeaseIdentity,
  type UiCommand,
  type UiCommandEnvelope,
  type UiCommandIngressContext,
  validateManagedDown,
} from "@omp-bot/contracts";
import type { EventFeed } from "./loopback.js";
import type { PendingUi } from "./pending-ui.js";
import { spillPrompt } from "./prompt-artifact.js";
import type { DuePrompt, RuntimeStore } from "./store.js";
import type { Supervisor } from "./supervisor.js";

type Command = SessionCommand | ScheduleMutation;
type Settle = (record: OperationLedgerRecord) => void;

function isMutation(command: Command): command is ScheduleMutation {
  return (
    command.type === "add_schedule" ||
    command.type === "cancel_schedule" ||
    command.type === "clear_delivered"
  );
}

/** 控制面错误只暴露稳定错误码，不传出底层路径、数据库或配置详情。 */
export function busy() {
  return Object.assign(new Error("等待可用内核槽位"), { code: "lease_conflict", retryable: true });
}

/** 真实的消耗、回执及对账串行发生在 Node 主线程，不跨 await 持有审批资格。 */
export class Operations {
  readonly #store: RuntimeStore;
  readonly #events: EventFeed;
  readonly #ui: PendingUi;
  readonly #pool: Supervisor;
  readonly #artifactDir: (id: string) => string;
  readonly #waiting = new Map<string, Map<string, Settle>>();

  constructor(
    store: RuntimeStore,
    events: EventFeed,
    ui: PendingUi,
    pool: Supervisor,
    artifactDir: (id: string) => string,
  ) {
    this.#artifactDir = artifactDir;
    this.#store = store;
    this.#events = events;
    this.#ui = ui;
    this.#pool = pool;
  }

  /** 在准备提交时再次检查，防两个并发请求都通过 HTTP 预检。 */
  checkUnused(clientRequestId: string): void {
    if (this.#store.seen(clientRequestId)) {
      throw Object.assign(new Error("请求已受理"), { code: "duplicate_client_request" });
    }
  }

  /** 构造只基于控制面状态的校验依据。 */
  ingress = (
    id: string,
    requestId: string,
    command: UiCommand,
  ): Omit<UiCommandIngressContext, "token" | "expectedToken" | "origin" | "allowedOrigins"> => {
    const seenClientRequestIds = new Set<string>();
    if (this.#store.seen(requestId)) seenClientRequestIds.add(requestId);
    if (command.type === "respond_ui")
      return { seenClientRequestIds, ...this.#ui.context(id, command.requestId) };
    if (command.type === "reconcile_outcome") {
      const ledgerRecord = this.#store.operation(command.operationId);
      const lateReceipt = this.late(id, command.operationId);
      if (ledgerRecord?.sessionId === id)
        return {
          seenClientRequestIds,
          reconciliationContext: { ledgerRecord, ...(lateReceipt ? { lateReceipt } : {}) },
        };
    }
    return { seenClientRequestIds };
  };

  /** 证据仅对当前未核对的同会话操作可见。 */
  late = (id: string, operationId: string): OperationOutcomePayload | undefined => {
    const row = this.#store.operation(operationId);
    if (row?.status === "outcome_unknown" && row.sessionId === id)
      return this.#store.late(operationId);
  };

  /** 无需冷启动的控制消息和人工对账。 */
  handleLocal({ sessionId, clientRequestId, command }: UiCommandEnvelope): boolean {
    this.checkUnused(clientRequestId);
    if (command.type === "reconcile_outcome") {
      const record = this.#store.reconcile(sessionId, clientRequestId, command);
      this.#events.publish(sessionId, { type: "operation_ledger", record });
      return true;
    }
    if (command.type !== "respond_ui" && command.type !== "sync_ui_state") return false;
    const lease = this.#pool.current(sessionId);
    if (!lease) throw busy();
    if (command.type === "respond_ui") {
      const context = this.#ui.context(sessionId, command.requestId);
      const { response } = command;
      const body = { type: "extension_ui_response" as const, response };
      const valid = validateManagedDown(
        { ...lease, direction: "daemon_to_worker", seq: Number.MAX_SAFE_INTEGER, ...body },
        context,
      );
      if (!valid.ok || !context.activeUiRequest) throw new Error("请求已撤销或已消费");
      this.#store.consume(clientRequestId);
      this.#ui.consume(sessionId, response);
      this.#events.publish(sessionId, {
        type: "ui_cancel",
        cancel: { ...lease, requestId: command.requestId, reason: "已答复" },
      });
      this.#pool.send(lease, body, context);
    } else {
      const { revision, editorText, toolsExpanded } = command;
      const body = {
        type: "ui_state_sync" as const,
        state: { revision, editorText, toolsExpanded },
      };
      const valid = validateManagedDown({
        ...lease,
        direction: "daemon_to_worker",
        seq: Number.MAX_SAFE_INTEGER,
        ...body,
      });
      if (!valid.ok)
        throw Object.assign(new Error(valid.error.message), { code: valid.error.code });
      this.#store.consume(clientRequestId);
      this.#pool.send(lease, body);
    }
    return true;
  }

  /** 只有已提交意图的帧可进入子进程的写管道。 */
  dispatch(
    lease: SessionLeaseIdentity,
    clientRequestId: string,
    command: Command,
    delivery?: DuePrompt,
  ) {
    this.checkUnused(clientRequestId);
    const { sessionId, leaseEpoch } = lease;
    const op: OperationIdentity = {
      sessionId,
      leaseEpoch,
      clientRequestId,
      operationId: randomUUID(),
      operationKind: { type: command.type, hasSideEffect: command.type !== "abort" },
      targetSummary: `会话 ${sessionId} 的${"scheduledPromptId" in command ? `定时提示 ${command.scheduledPromptId}` : "操作"}`,
    };
    let body = isMutation(command)
      ? { ...op, type: "schedule_mutation" as const, command }
      : { ...op, type: "session_command" as const, command };
    const frame: ManagedDown = {
      ...body,
      ...lease,
      seq: Number.MAX_SAFE_INTEGER,
      direction: "daemon_to_worker",
    };
    let valid = validateManagedDown(frame);
    if (!valid.ok && valid.error.code === "frame_too_large" && body.type === "session_command") {
      body = { ...body, command: spillPrompt(body.command, this.#artifactDir(sessionId)) };
      valid = validateManagedDown({ ...frame, ...body });
    }
    if (!valid.ok) throw new Error(valid.error.message);
    const mutationId =
      command.type === "cancel_schedule" || command.type === "clear_delivered"
        ? command.scheduledPromptId
        : undefined;
    this.#store.dispatch(op, delivery, mutationId);
    const { promise, resolve } = Promise.withResolvers<OperationLedgerRecord>();
    const pending = this.#waiting.get(sessionId) ?? new Map<string, Settle>();
    pending.set(op.operationId, resolve);
    this.#waiting.set(sessionId, pending);
    this.#pool.pin(sessionId, true);
    try {
      this.#events.publish(sessionId, {
        type: "operation_ledger",
        record: { ...op, status: "dispatched" },
      });
      this.#pool.send(lease, body);
    } catch (error) {
      this.lost(lease);
      throw error;
    }
    return { operationId: op.operationId, settled: promise };
  }

  /** 文件许可只在独立副作用意图落盘后发放，与提示入队或完成无关。 */
  permit({
    sessionId,
    leaseEpoch,
    workerInstanceId,
    writeId,
    turnId,
    path,
  }: FileIntent & SessionLeaseIdentity): void {
    const lease = { sessionId, leaseEpoch, workerInstanceId };
    const op: OperationIdentity = {
      sessionId,
      leaseEpoch,
      operationId: writeId,
      clientRequestId: randomUUID(),
      operationKind: { type: "file_write", hasSideEffect: true },
      targetSummary: `${turnId}:${path}`,
    };
    this.#store.dispatch(op);
    this.#events.publish(sessionId, {
      type: "operation_ledger",
      record: { ...op, status: "dispatched" },
    });
    this.#pool.send(lease, { type: "file_permit", writeId });
  }

  /** 迟到回执只允许存证；账本层拒绝不匹配的租约或操作。 */
  receipt(outcome: OperationOutcomePayload): OperationLedgerRecord {
    const record = this.#store.receipt(outcome);
    this.#settle(record);
    return record;
  }

  /** 必须先裁决未确认操作，再允许释放槽位。 */
  lost(lease: SessionLeaseIdentity): void {
    const pending = this.#ui.list(lease.sessionId);
    this.#ui.reset(lease.sessionId);
    for (const record of this.#store.adjudicate(lease)) this.#settle(record);
    for (const { requestId } of pending) {
      this.#events.publish(lease.sessionId, {
        type: "ui_cancel",
        cancel: { ...lease, requestId, reason: "内核连接已断开" },
      });
    }
  }

  #settle(record: OperationLedgerRecord): void {
    const { sessionId, operationId } = record;
    const pending = this.#waiting.get(sessionId);
    const resolve = pending?.get(operationId);
    if (pending && resolve) {
      pending.delete(operationId);
      if (!pending.size) {
        this.#waiting.delete(sessionId);
        this.#pool.pin(sessionId, false);
      }
      resolve(record);
    }
    this.#events.publish(sessionId, { type: "operation_ledger", record });
  }
}
