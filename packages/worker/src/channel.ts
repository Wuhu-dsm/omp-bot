/** 独占标准管道。只有已绑定、按序并且处于心跳有效期的租约可以写入。 */
import { performance } from "node:perf_hooks";
import {
  type ExtensionUIResponseContext,
  IPC_MAX_CONTROL_FRAME_BYTES,
  isRecord,
  type ManagedDown,
  type ManagedUp,
  SequenceTracker,
  type SessionLeaseHeader,
  type SessionLeaseIdentity,
  validateManagedDown,
  validateManagedUp,
} from "@omp-bot/contracts";

type WithoutHeader<T> = T extends SessionLeaseHeader ? Omit<T, keyof SessionLeaseHeader> : never;
export type UpBody = WithoutHeader<ManagedUp>;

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
export class WorkerChannel {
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

  /** 校验下行包，并只在收到正确方向的连续心跳时续期。 */
  receive(value: unknown, context?: ExtensionUIResponseContext): ManagedDown {
    this.assertLive();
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
    const result = this.#tracker.accept(frame);
    if (!result.ok) throw new Error(result.error.message);
    this.#tracker = result.value;
    if (frame.type === "heartbeat") this.#deadline = performance.now() + 15_000;
    return frame;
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
