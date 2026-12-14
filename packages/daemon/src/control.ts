/** Node 控制面拥有租约和定时触发权，仅通过只读索引访问会话文件。 */
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type {
  ManagedUp,
  OperationLedgerRecord,
  SessionLeaseIdentity,
  UiCommandEnvelope,
  UiEventEnvelope,
  UiReconnectSnapshot,
} from "@omp-bot/contracts";
import { EventFeed, listenLoopback } from "./loopback.js";
import { Operations } from "./operations.js";
import { PendingUi } from "./pending-ui.js";
import {
  bindSession,
  findMaterialized,
  prepareRoots,
  workerArgs,
  workerEntry,
} from "./runtime-paths.js";
import { SessionScheduler } from "./scheduler.js";
import {
  type RegisterCopyInput,
  RuntimeStore,
  readNativeSession,
  type SessionRow,
} from "./store.js";
import { acquireLock, isConfirmedDead, Supervisor } from "./supervisor.js";
import { indexTurnEvidence } from "./turn-evidence.js";

/** 仅交由可信宿主设置；不允许经由界面命令传进程或目录选项。 */
export interface RuntimeOptions {
  /** 私有数据根。 */
  dataDir: string;
  /** 外部个人配置根。 */
  agentDir: string;
  /** 受管 Bun 绝对路径。 */
  bun: string;
  /** 并发上限。 */
  maxActiveWorkers?: number;
  /** 由宿主指定的打包或测试入口。 */
  entry?: string;
  /** 同源事件接收端，禁止二次分配水位。 */
  onEvent?: (event: UiEventEnvelope) => void;
  /** 宿主在启动前与实际投递前复查工作目录共享确认。 */
  checkAdmission?: (value: UiCommandEnvelope) => void;
}

/** 生命周期限定到单个数据根。未获取主锁的进程不能恢复账本或运行调度器。 */
export class ControlPlane {
  readonly #roots;
  readonly #store: RuntimeStore;
  readonly #pool: Supervisor;
  readonly #scheduler: SessionScheduler;
  readonly #operations: Operations;
  readonly #ui = new PendingUi();
  readonly #events: EventFeed;
  readonly #orphans = new Map<string, number>();
  readonly #blocked = new Set<string>();
  readonly #unlock: () => void;
  readonly #timer: NodeJS.Timeout;
  #closing = false;
  readonly #checkAdmission: RuntimeOptions["checkAdmission"];

  constructor(options: RuntimeOptions) {
    if (
      !isAbsolute(options.bun) ||
      (options.maxActiveWorkers !== undefined &&
        (!Number.isSafeInteger(options.maxActiveWorkers) || options.maxActiveWorkers < 1))
    ) {
      throw new Error("受管 Bun 必须使用绝对路径，并发上限必须是正整数");
    }
    this.#roots = prepareRoots(options.dataDir, options.agentDir);
    this.#unlock = acquireLock(join(this.#roots.lockDir, "controller.sqlite"));
    let store: RuntimeStore | undefined;
    try {
      store = new RuntimeStore(this.#roots.database);
      this.#store = store;
      this.#store.adjudicate();
      this.#store.invalidateReplay();
      this.#events = new EventFeed((id) => this.#store.nextCursor(id), options.onEvent);
      this.#checkAdmission = options.checkAdmission;
      this.#pool = new Supervisor({
        bun: options.bun,
        entry: options.entry ?? workerEntry,
        args: workerArgs,
        lockDir: this.#roots.lockDir,
        maxActiveWorkers: options.maxActiveWorkers ?? 3,
        orphans: this.#orphans,
        writer: (id) => this.#row(id),
        begin: (lease, pid) => this.#store.beginLease(lease, pid),
        end: (lease) => this.#retire(lease),
        watermark: (head) => this.#store.watermark(head),
        onLost: (lease) => this.#operations.lost(lease),
        onFrame: (frame) => this.#receive(frame),
        onState: (id, snapshot) => this.#events.publish(id, { type: "worker_state", snapshot }),
      });
      this.#operations = new Operations(
        this.#store,
        this.#events,
        this.#ui,
        this.#pool,
        (id) => this.#authorized(id).artifactDir,
      );
      this.#scheduler = new SessionScheduler(this.#store, this.#pool, this.#operations, (id) =>
        this.#authorized(id),
      );
      for (const row of this.#store.sessions()) {
        if (row.writerPid !== null) this.#orphans.set(row.sessionId, row.writerPid);
        else this.#recover(row);
      }
      this.#timer = setInterval(() => this.#tick(), 1000);
      this.#tick();
    } catch (error) {
      store?.close();
      this.#unlock();
      throw error;
    }
  }

  /** 包含启动中与未确认退出的进程。 */
  get activeWorkers(): number {
    return this.#pool.size;
  }

  /** 仅供可信宿主投影，不将路径表直接交给页面。 */
  sessions() {
    return this.#store.sessions();
  }

  /** 同步采样运行状态及未结束操作，含冷启动申请保留位。 */
  activity(id: string) {
    const worker = this.#pool.snapshot(id);
    const orphan = this.#orphans.has(id);
    const running = orphan || this.#scheduler.running(id);
    return {
      worker:
        orphan || this.#blocked.has(id)
          ? { ...worker, isolationState: "readonly_quarantined" as const }
          : worker,
      running,
    };
  }

  /** 从本地绑定推导工件位置，不接受外来绝对路径。 */
  artifactRoot(id: string): string {
    return bindSession(this.#row(id), this.#roots).artifactDir;
  }

  /** 只允许读取同会话仍为未知的操作凭据。 */
  candidate(sessionId: string, operationId: string) {
    const record = this.#store.operation(operationId);
    if (record?.status !== "outcome_unknown" || record.sessionId !== sessionId)
      throw new Error("操作无需核对");
    const late = this.#operations.late(sessionId, operationId);
    return late ? { record, late } : { record };
  }

  /** 新建只登记意图，首次实际命令才允许 Worker 物化 JSONL。 */
  register(cwd: string, modelId: string | null = null): string {
    const sessionId = randomUUID();
    this.#store.register({
      sessionId,
      cwd: realpathSync.native(cwd),
      modelId,
      sessionFile: null,
      sourceKind: "gui_native",
      importBoundaryEntryId: null,
      inheritedThrough: 0,
      schedulesReconfirmedAt: null,
    });
    return sessionId;
  }

  /** 导入或分叉完成后，先永久标记继承边界，再读原生快照。 */
  registerCopy(row: RegisterCopyInput): void {
    if (row.sourceKind === "gui_native" || !row.sessionFile) throw new Error("缺少导入来源");
    const path = realpathSync.native(row.sessionFile);
    const candidate = findMaterialized(this.#roots.guiRoot, row.sessionId);
    if (!candidate || relative(candidate, path) !== "")
      throw new Error("导入副本不在工作台会话目录");
    const snapshot = readNativeSession(path, row);
    this.#store.register({
      ...row,
      sessionFile: path,
      inheritedThrough: snapshot.schedules.nextId - 1,
      schedulesReconfirmedAt: null,
    });
    this.#scheduler.refresh(row.sessionId);
  }

  /** 仅在可信宿主收到用户明确确认后调用。 */
  reconfirm(id: string): void {
    this.#authorized(id);
    this.#store.reconfirm(id, new Date().toISOString());
    this.#scheduler.refresh(id);
  }

  /** 管理原生定时定义；成功回执不是定时投递本身。 */
  schedule(
    id: string,
    requestId: string,
    command:
      | { type: "add_schedule"; text: string; dueAt: number }
      | { type: "cancel_schedule"; scheduledPromptId: string },
  ): Promise<OperationLedgerRecord> {
    return this.#scheduler.change(id, requestId, command);
  }

  /** 返回历史和轮次索引时不分配进程。 */
  history(id: string, afterEntryId?: string, limit?: number) {
    return this.#store.history(id, afterEntryId, limit);
  }

  /** 读取已采集的轮次变化，不执行 Git 命令或恢复会话。 */
  turnDiffs(id: string, turnId: string) {
    return this.#store.turnDiffs(id, turnId);
  }

  /** 读取原始请求对应的持久账本行，供可信宿主检查操作进度。 */
  operation(id: string) {
    return this.#store.operation(id);
  }

  /** 对热会话请求安全释放，钉住时由治理器拒绝。 */
  drain(id: string): void {
    this.#pool.drain(id);
  }

  /** 仅接入已通过认证和 M0 入口校验的命令。 */
  execute = async (value: UiCommandEnvelope): Promise<void> => {
    const { sessionId, clientRequestId, command } = value;
    this.#row(sessionId);
    if (Buffer.byteLength(clientRequestId) > 256) throw new Error("请求标识过长");
    if (this.#operations.handleLocal(value)) {
      if (command.type === "reconcile_outcome" && command.decision === "accept_receipt") {
        this.#scheduler.updateCleanup(sessionId);
        const record = this.#store.operation(command.operationId);
        if (record) this.#indexWrite(record);
      }
      return;
    }
    if (
      command.type === "abort" ||
      command.type === "follow_up" ||
      command.type === "steer" ||
      command.type === "send_prompt"
    ) {
      if (command.type === "send_prompt" && this.#checkAdmission) {
        await this.#scheduler.dispatch(sessionId, clientRequestId, {
          command,
          checkAdmission: () => this.#checkAdmission?.(value),
        });
      } else await this.#scheduler.dispatch(sessionId, clientRequestId, { command });
    }
  };

  /** 快照和待处理项均在同一事件循环切片取样。 */
  snapshot = (id: string): UiReconnectSnapshot => ({
    sessionId: id,
    latestCursor: this.#row(id).cursor,
    isolationState:
      this.#blocked.has(id) || this.#orphans.has(id)
        ? "readonly_quarantined"
        : this.#pool.snapshot(id).isolationState,
    pendingUiRequests: this.#ui.list(id),
    pendingOutcomeUnknown: this.#store.pending(id),
  });

  /** 开放认证的回环端口；端口和令牌只交回启动宿主。 */
  listen(allowedOrigins: ReadonlySet<string> = new Set<string>()) {
    return listenLoopback({
      allowedOrigins,
      ingress: this.#operations.ingress,
      execute: this.execute,
      snapshot: this.snapshot,
      events: this.#events,
      late: this.#operations.late,
    });
  }

  /** 主锁最后释放，未确认退出时不能让继任者覆盖写者证明。 */
  async close(): Promise<void> {
    this.#closing = true;
    clearInterval(this.#timer);
    this.#scheduler.close();
    await this.#pool.close();
    this.#store.close();
    this.#unlock();
  }

  #row(id: string): SessionRow {
    const row = this.#store.session(id);
    if (!row) throw new Error("未登记的工作台会话");
    return row;
  }

  #authorized(id: string) {
    if (this.#closing || this.#blocked.has(id) || this.#orphans.has(id)) {
      throw Object.assign(new Error("未能确认旧写者退出或会话安全"), {
        code: "session_readonly_quarantined",
      });
    }
    const session = bindSession(this.#row(id), this.#roots);
    mkdirSync(session.artifactDir, { recursive: true, mode: 0o700 });
    if (relative(session.artifactDir, realpathSync.native(session.artifactDir)) !== "")
      throw new Error("工件目录重定向");
    return session;
  }

  #tick(): void {
    for (const [id, pid] of this.#orphans) {
      if (!isConfirmedDead(pid)) continue;
      this.#store.retireOrphan(id, pid);
      this.#orphans.delete(id);
      this.#recover(this.#row(id));
      if (!this.#blocked.has(id))
        this.#events.publish(id, { type: "worker_state", snapshot: this.#pool.snapshot(id) });
    }
    this.#scheduler.tick(
      Date.now(),
      (id, error) => {
        if (error instanceof Error && "retryable" in error && error.retryable) return;
        this.#blocked.add(id);
      },
      (id) => this.#orphans.has(id) || this.#blocked.has(id),
    );
  }

  #retire(lease: SessionLeaseIdentity): void {
    this.#store.endLease(lease);
    this.#recover(this.#row(lease.sessionId));
  }

  #recover(row: SessionRow): void {
    try {
      if (!row.sessionFile && row.leaseEpoch > 0) {
        const file = findMaterialized(this.#roots.guiRoot, row.sessionId);
        if (file) {
          const { modelId } = readNativeSession(file, row);
          const identity = row.modelId !== null ? row.modelIdentity : null;
          this.#store.ready(row.sessionId, file, row.modelId ?? modelId, identity);
        }
      }
      const current = this.#row(row.sessionId);
      if (current.sessionFile) {
        this.#scheduler.refresh(row.sessionId);
        indexTurnEvidence(this.#store, bindSession(current, this.#roots));
      }
    } catch {
      // 唤醒索引不能建立时绝不使用旧索引派发，其他会话仍能继续。
      this.#blocked.add(row.sessionId);
    }
  }

  #indexWrite(record: OperationLedgerRecord): void {
    if (record.status !== "completed" || record.operationKind.type !== "file_write") return;
    const session = bindSession(this.#row(record.sessionId), this.#roots);
    indexTurnEvidence(this.#store, session, record.operationId);
  }

  #receive(frame: ManagedUp): void {
    const id = frame.sessionId;
    switch (frame.type) {
      case "ready":
        this.#store.ready(id, frame.sessionFile, frame.modelId, frame.modelIdentity ?? null);
        this.#scheduler.refresh(id);
        return;
      case "schedules_changed":
        this.#scheduler.refresh(id);
        return;
      case "startup_failed":
        this.#blocked.add(id);
        return;
      case "file_intent":
        this.#operations.permit(frame);
        return;
      case "operation_outcome":
        this.#indexWrite(this.#operations.receipt(frame.outcome));
        return;
      case "worker_state":
        return;
      case "session_event":
        this.#events.publish(id, { type: "session_event", event: frame.event });
        return;
      case "extension_ui_request":
        this.#ui.accept(frame);
        this.#events.publish(id, { type: "ui_request", request: frame.request });
        return;
      case "extension_ui_cancel":
        if (this.#ui.accept(frame))
          this.#events.publish(id, { type: "ui_cancel", cancel: frame.cancel });
        return;
      case "extension_ui_signal":
        this.#events.publish(id, { type: "ui_signal", signal: frame.signal });
    }
  }
}
