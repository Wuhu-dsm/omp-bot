import type { ChildProcessByStdio } from "node:child_process";
import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type {
  ExtensionUIResponseContext,
  ManagedDown,
  ManagedSession,
  ManagedUp,
  SessionLeaseHeader,
  SessionLeaseIdentity,
} from "@omp-bot/contracts";
import {
  IPC_MAX_CONTROL_FRAME_BYTES,
  SequenceTracker,
  validateManagedDown,
  validateManagedUp,
} from "@omp-bot/contracts";

/** 保留判别联合，去掉每项由控制面填入的租约头。 */
export type DownBody = WithoutHeader<ManagedDown>;
type WithoutHeader<T> = T extends SessionLeaseHeader ? Omit<T, keyof SessionLeaseHeader> : never;

/** 只暴露两个私有协议管道；标准错误不进入协议且不积压。 */
export type WorkerChild = ChildProcessByStdio<Writable, Readable, null>;

const launchOverrides = {
  BUN_OPTIONS: true,
  NODE_OPTIONS: true,
  NODE_PATH: true,
  OMP_PROFILE: true,
  PI_PROFILE: true,
  PI_CONFIG_DIR: true,
  PI_CODING_AGENT_DIR: true,
  PI_NATIVES_DIR: true,
  PI_COMPILED: true,
  OMP_COMPILED: true,
  OMP_CODING_AGENT_DIR: true,
  OMP_NATIVES_DIR: true,
  OMP_CONFIG_DIR: true,
};

/** 受管配置与目录只由可信主进程选择，不从继承的配置或预加载替换。 */
export function spawnWorker(
  bun: string,
  args: readonly string[],
  entry: string,
  session: ManagedSession,
): WorkerChild {
  const env: NodeJS.ProcessEnv = {};
  for (const key of Object.keys(process.env)) {
    if (!Object.hasOwn(launchOverrides, key.toUpperCase())) env[key] = process.env[key];
  }
  env.PI_CODING_AGENT_DIR = session.agentDir;
  return spawn(bun, [...args, entry], {
    cwd: session.cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    // 让 Windows 上的父进程异常退出也经过管道围栏；保持引用及退出监听，不放任孤儿写入。
    detached: process.platform === "win32",
    windowsHide: true,
  });
}

/** 单个物理连接的两向水位；逻辑断连仍可核验其排空期间的上行序号。 */
export class LeasePipe {
  #tracker: SequenceTracker;
  #nextOut = 0;
  readonly #operations = new Set<string>();

  public constructor(
    private readonly identity: SessionLeaseIdentity,
    private readonly watermark: (head: SessionLeaseHeader) => void,
  ) {
    const tracker = SequenceTracker.empty().registerLease(identity);
    if (!tracker.ok) throw new Error(tracker.error.message);
    this.#tracker = tracker.value;
  }

  /** 校验整帧及实际租约，成功持久化后才推进本地水位。 */
  receive(value: unknown): ManagedUp | undefined {
    const frame = validateManagedUp(value);
    if (!frame.ok || !this.#accept(frame.value)) return undefined;
    return frame.value;
  }

  /** 校验并写出下行帧；持久化水位和操作追踪均早于管道写入。 */
  send(input: Writable, body: DownBody, context?: ExtensionUIResponseContext): void {
    const frame = validateManagedDown(
      {
        ...body,
        ...this.identity,
        direction: "daemon_to_worker",
        seq: this.#nextOut,
      },
      context,
    );
    if (!frame.ok) throw new Error(frame.error.message);
    const line = `${JSON.stringify(frame.value)}\n`;
    if (
      input.destroyed ||
      input.writableEnded ||
      input.writableLength + Buffer.byteLength(line) > 4 * (IPC_MAX_CONTROL_FRAME_BYTES + 1)
    ) {
      throw new Error("Worker 输入管道不可用或积压超限");
    }
    if (!this.#accept(frame.value)) throw new Error("Worker 下行序号无效");
    this.#nextOut++;
    if (frame.value.type === "session_command" || frame.value.type === "schedule_mutation") {
      this.#operations.add(frame.value.operationId);
    } else if (frame.value.type === "file_permit") {
      this.#operations.add(frame.value.writeId);
    }
    input.write(line);
  }

  /** 仅原连接实际派发且尚未收妥终态的操作可以提供迟到证据。 */
  hasOperation(id: string): boolean {
    return this.#operations.has(id);
  }

  /** 终态交给控制面持久化成功后不再接纳该操作的第二份回执。 */
  finishOperation(id: string): void {
    this.#operations.delete(id);
  }

  /** 未决操作自动钉住租约，避免过早回收。 */
  get pending(): boolean {
    return this.#operations.size > 0;
  }

  #accept(frame: ManagedUp | ManagedDown): boolean {
    const next = this.#tracker.accept(frame);
    if (!next.ok) return false;
    const { sessionId, leaseEpoch, workerInstanceId, direction, seq } = frame;
    this.watermark({ sessionId, leaseEpoch, workerInstanceId, direction, seq });
    this.#tracker = next.value;
    return true;
  }
}

/** 在解析前执行 UTF-8 字节上限；坏行不破坏后续完整行的边界。 */
export function readWorkerLines(
  output: Readable,
  receive: (value: unknown) => void,
  invalid: () => void,
): void {
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let pending: Buffer | undefined;
  let count = 0;
  let discarding = false;
  output.on("data", (chunk: Buffer) => {
    for (let start = 0; start < chunk.length; ) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      const length = end - start;
      if (!discarding && count + length > IPC_MAX_CONTROL_FRAME_BYTES) {
        discarding = true;
        invalid();
      }
      if (!discarding && newline !== -1 && count === 0) {
        decode(chunk.subarray(start, end));
      } else if (!discarding) {
        pending ??= Buffer.allocUnsafe(IPC_MAX_CONTROL_FRAME_BYTES);
        chunk.copy(pending, count, start, end);
        count += length;
        if (newline !== -1) decode(pending.subarray(0, count));
      }
      if (newline === -1) return;
      count = 0;
      discarding = false;
      start = end + 1;
    }
  });
  output.on("end", () => {
    if (count !== 0 && !discarding) invalid();
  });

  function decode(bytes: Buffer): void {
    let result: unknown;
    try {
      result = JSON.parse(utf8.decode(bytes));
    } catch {
      invalid();
      return;
    }
    receive(result);
  }
}
