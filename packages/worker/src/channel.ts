/** 独占标准管道。只有已绑定、按序并且处于心跳有效期的租约可以写入。 */
import { performance } from "node:perf_hooks";
import {
  type ExtensionUIResponseContext,
  type FileIntent,
  IPC_MAX_CONTROL_FRAME_BYTES,
  isRecord,
  type ManagedDown,
  type ManagedUp,
  type ReportedOperationStatus,
  SequenceTracker,
  type SessionLeaseHeader,
  type SessionLeaseIdentity,
  validateExtensionUIResponsePayload,
  validateLeaseHeader,
  validateManagedDown,
  validateManagedUp,
  validateWireFrameBudget,
} from "@omp-bot/contracts";

type WithoutHeader<T> = T extends SessionLeaseHeader ? Omit<T, keyof SessionLeaseHeader> : never;
export type UpBody = WithoutHeader<ManagedUp>;

/** 与提示、入队和调度回执分账的文件操作租约。 */
export interface ManagedWriteChannel {
  /** 当前许可的纪元，也写入冷态证据。 */
  readonly leaseEpoch: number;
  /** 等待控制面持久化独立写入意图。 */
  requestPermit(intent: FileIntent): Promise<void>;
  /** 仅可报告同租约已领取许可的操作终态。 */
  report(writeId: string, status: ReportedOperationStatus): void;
  /** 落笔后失去证据时必须断联，不能作为工具普通错误返回。 */
  disconnect(): never;
}

type Permit = {
  /** 已领取许可时为空，允许一次真实终态。 */
  grant?: () => void;
};

function staleUiHeader(value: unknown): SessionLeaseHeader | undefined {
  if (!isRecord(value) || value.type !== "extension_ui_response") return undefined;
  const header = validateLeaseHeader(value);
  const response = validateExtensionUIResponsePayload(value.response);
  if (!header.ok || !response.ok || !validateWireFrameBudget(value).ok) return undefined;
  const { sessionId, workerInstanceId, leaseEpoch, direction } = header.value;
  const identity = response.value;
  return direction === "daemon_to_worker" &&
    sessionId === identity.sessionId &&
    workerInstanceId === identity.workerInstanceId &&
    leaseEpoch === identity.leaseEpoch
    ? header.value
    : undefined;
}

/** 以字节为界切帧，避免流中半个多字节字符或无限长行。 */
export function decodeLines(receive: (value: unknown) => void) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let tail: Buffer = Buffer.alloc(0);
  return (chunk: Buffer): void => {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      if (tail.length + part.length > IPC_MAX_CONTROL_FRAME_BYTES) throw new Error("控制帧超限");
      const line = tail.length ? Buffer.concat([tail, part]) : part;
      if (end === -1) {
        tail = line;
        return;
      }
      tail = Buffer.alloc(0);
      receive(JSON.parse(decoder.decode(line)));
      start = end + 1;
    }
  };
}

/** 先停止授权再关闭进程。父管道关闭不能借由人的交互或 SDK 清理延迟失效。 */
export class WorkerChannel implements ManagedWriteChannel {
  readonly #permits = new Map<string, Permit>();
  #tracker = SequenceTracker.empty();
  #lease?: SessionLeaseIdentity;
  #next = 0;
  #deadline = performance.now() + 15_000;
  #fenced = false;

  get lease(): SessionLeaseIdentity {
    if (!this.#lease) throw new Error("尚未绑定租约");
    return this.#lease;
  }

  get header(): SessionLeaseHeader {
    return { ...this.lease, direction: "worker_to_daemon", seq: this.#next };
  }

  /** 源自实际控制管道而不是环境变量或 PID 的写入授权。 */
  assertLive = (): void => {
    if (this.#fenced || performance.now() >= this.#deadline) this.stop(73);
  };

  /** 终止路径不得再通过 SDK 执行持久化操作。 */
  stop(code: number): never {
    this.#fenced = true;
    process.exit(code);
  }

  /** 当前文件操作只承诺本管道绑定的纪元。 */
  get leaseEpoch(): number {
    return this.lease.leaseEpoch;
  }

  /** 单次发出独立意图；许可丢失时断联并由控制面核对。 */
  async requestPermit(intent: FileIntent): Promise<void> {
    if (this.#permits.has(intent.writeId)) this.disconnect();
    const permit = Promise.withResolvers<void>();
    this.#permits.set(intent.writeId, { grant: permit.resolve });
    const timeout = setTimeout(() => this.disconnect(), 15_000);
    try {
      this.send(intent);
      await permit.promise;
    } catch {
      this.disconnect();
    } finally {
      clearTimeout(timeout);
    }
  }

  /** 校验本租约的许可只被领取一次。 */
  grantPermit(writeId: string): void {
    const pending = this.#permits.get(writeId);
    if (!pending?.grant) this.disconnect();
    const grant = pending.grant;
    delete pending.grant;
    grant();
  }

  /** 回执只能结算当前租约已获许可的写入；发送失败不合成终态。 */
  report(writeId: string, status: ReportedOperationStatus): void {
    const pending = this.#permits.get(writeId);
    if (!pending || pending.grant) this.disconnect();
    this.#permits.delete(writeId);
    const { sessionId, leaseEpoch } = this.lease;
    try {
      this.send({
        type: "operation_outcome",
        outcome: { sessionId, leaseEpoch, operationId: writeId, status },
      });
    } catch {
      this.disconnect();
    }
  }

  /** 立即终止持有写权的内核。 */
  disconnect(): never {
    return this.stop(73);
  }

  /** 校验下行包并续期；合法迟到的撤销交互响应仅消费序号。 */
  receive(value: unknown, context?: ExtensionUIResponseContext): ManagedDown | undefined {
    this.assertLive();
    if (!context?.activeUiRequest) {
      const stale = staleUiHeader(value);
      if (stale) {
        this.#accept(stale);
        return undefined;
      }
    }
    const check = validateManagedDown(value, context);
    if (!check.ok) throw new Error(check.error.message);
    const frame = check.value;
    if (!this.#lease) {
      if (frame.type !== "initialize") throw new Error("首帧必须绑定租约");
      const { sessionId, workerInstanceId, leaseEpoch } = frame;
      this.#lease = { sessionId, workerInstanceId, leaseEpoch };
      const result = this.#tracker.registerLease(this.lease);
      if (!result.ok) throw new Error(result.error.message);
      this.#tracker = result.value;
    }
    this.#accept(frame);
    if (frame.type === "heartbeat") this.#deadline = performance.now() + 15_000;
    return frame;
  }

  #accept(frame: SessionLeaseHeader): void {
    const result = this.#tracker.accept(frame);
    if (!result.ok) throw new Error(result.error.message);
    this.#tracker = result.value;
  }

  /** 拒绝不合法上行帧；写端长时间阻塞时切断而不囤积无界输出。 */
  send = (body: UpBody, exitAfterFlush?: number): void => {
    this.assertLive();
    const frame = { ...body, ...this.header };
    const checked = validateManagedUp(frame);
    if (!checked.ok) throw new Error(checked.error.message);
    if (process.stdout.writableLength > 16 * IPC_MAX_CONTROL_FRAME_BYTES) this.stop(73);
    this.#next++;
    const line = `${JSON.stringify(frame)}\n`;
    if (exitAfterFlush === undefined) {
      process.stdout.write(line);
      return;
    }
    this.#fenced = true;
    process.stdout.write(line, () => this.stop(exitAfterFlush));
  };
}

/** 只提取待查询的键；完整载荷须经当前租约和原请求二次校验。 */
export function responseKey(value: unknown): string | undefined {
  return isRecord(value) &&
    value.type === "extension_ui_response" &&
    isRecord(value.response) &&
    typeof value.response.requestId === "string"
    ? value.response.requestId
    : undefined;
}
