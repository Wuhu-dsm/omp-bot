import {
  type DesktopNotice,
  type HostRequest,
  type HostResult,
  isHostCall,
  isRecord,
  type UiEventEnvelope,
  validateUiEventEnvelope,
} from "@omp-bot/contracts";
import type { UtilityProcess } from "electron";
import { DESKTOP_ERROR, DesktopError, decodeReply, isHostChunk } from "../transport/protocol.js";

interface Waiting {
  /** 按私有端口收到的顺序暂存响应片段。 */
  readonly parts: string[];
  /** 接受完整响应，不在发出命令后自动重试。 */
  readonly resolve: (value: unknown) => void;
  /** 失败或失联时结束当前调用。 */
  readonly reject: (error: unknown) => void;
}

/** 一代已就绪控制面的私有入口；捕获后不会自动改投新进程。 */
export interface ControlConnection {
  /** 只向本代控制面提交一次请求。 */
  request<R extends HostRequest>(request: R): Promise<HostResult<R>>;
}

type ControlSignal = UiEventEnvelope | "ready" | "exited";

/** Main 管理单一控制面；进程退出后至多尝试恢复一次，不重放请求。 */
export class ControlHost {
  readonly #fork: () => UtilityProcess;
  #process: ControlProcess;
  #closing = false;
  #recoveryAttempted = false;
  #listener: ((notice: DesktopNotice) => void) | undefined;
  #recovered: (() => void) | undefined;

  constructor(fork: () => UtilityProcess) {
    this.#fork = fork;
    this.#process = this.#start();
  }

  /** 只有控制面报告就绪才打开页面。 */
  get ready(): Promise<void> {
    return this.#process.ready;
  }

  /** 未就绪或正在关闭时不接入；调用者可用此句柄判断确认是否仍属本代。 */
  get connection(): ControlConnection | undefined {
    return this.#process.available ? this.#process : undefined;
  }

  /** 失联仍使用既有通知，恢复只清除宿主待转发的失联标记。 */
  onNotice(listener: (notice: DesktopNotice) => void, recovered: () => void): void {
    this.#listener = listener;
    this.#recovered = recovered;
    if (!this.#closing && this.#recoveryAttempted && !this.connection)
      listener({ type: "disconnected" });
  }

  /** 禁止再次启动，等待当前进程完成关停。 */
  close(): Promise<void> {
    this.#closing = true;
    return this.#process.close();
  }

  #start(): ControlProcess {
    return new ControlProcess(this.#fork(), this.#observe);
  }

  readonly #observe = (signal: ControlSignal): void => {
    if (signal === "ready") {
      if (this.#recoveryAttempted) this.#recovered?.();
      return;
    }
    if (signal !== "exited") {
      this.#listener?.(signal);
      return;
    }
    if (this.#closing) return;
    this.#listener?.({ type: "disconnected" });
    if (this.#closing || this.#recoveryAttempted) return;
    this.#recoveryAttempted = true;
    try {
      // 只在 Electron 证实进程退出后启动，锁与旧写者仍由控制面复核。
      this.#process = this.#start();
    } catch {
      // 进程未启动，保持断线，不向页面透传运行环境。
      return;
    }
    void this.#process.ready.catch(() => {
      // 替代进程未就绪即退出时保持断线，不再重启。
    });
  };
}

/** 私有端口、请求号和分片仅在单个 UtilityProcess 生命周期内有效。 */
class ControlProcess implements ControlConnection {
  readonly #child: UtilityProcess;
  readonly #waiting = new Map<number, Waiting>();
  readonly #ready = Promise.withResolvers<void>();
  readonly #exited = Promise.withResolvers<void>();
  #state: "starting" | "ready" | "closing" | "exited" = "starting";
  #spawned = false;
  #next = 1;
  readonly #observe: (signal: ControlSignal) => void;

  constructor(child: UtilityProcess, observe: (signal: ControlSignal) => void) {
    this.#child = child;
    this.#observe = observe;
    child.on("message", (message: unknown) => this.#receive(message));
    child.once("spawn", () => {
      this.#spawned = true;
      if (this.#state === "closing") child.postMessage({ type: "shutdown" });
    });
    child.once("exit", () => {
      const wasReady = this.#state === "ready";
      this.#state = "exited";
      const error = new DesktopError(DESKTOP_ERROR.disconnected);
      this.#ready.reject(error);
      this.#failWaiting(error);
      this.#exited.resolve();
      if (wasReady) observe("exited");
    });
    // V8 失败细节可能含环境信息；退出事件才是有效的退出证据。
    child.on("error", () => {});
  }

  /** 只有服务端报告就绪才打开页面。 */
  get ready(): Promise<void> {
    return this.#ready.promise;
  }

  /** 连接仅在本进程实际就绪且尚未关停时可用。 */
  get available(): boolean {
    return this.#state === "ready";
  }

  /** 验证最终信封，包括包入控制面端口后的字节开销。 */
  async request<R extends HostRequest>(request: R): Promise<HostResult<R>> {
    if (this.#state !== "ready") throw new DesktopError(DESKTOP_ERROR.disconnected);
    const call = { id: this.#next++, request };
    if (!isHostCall(call)) throw new DesktopError(DESKTOP_ERROR.invalid);
    const waiting = Promise.withResolvers<unknown>();
    this.#waiting.set(call.id, { parts: [], resolve: waiting.resolve, reject: waiting.reject });
    try {
      this.#child.postMessage(call);
    } catch {
      this.#waiting.delete(call.id);
      throw new DesktopError(DESKTOP_ERROR.disconnected);
    }
    return (await waiting.promise) as HostResult<R>;
  }

  /** 停止接入，并等待 Utility 完成关停后真正退出。 */
  close(): Promise<void> {
    if (this.#state === "starting" || this.#state === "ready") {
      this.#state = "closing";
      this.#failWaiting(new DesktopError(DESKTOP_ERROR.disconnected));
      if (this.#spawned) this.#child.postMessage({ type: "shutdown" });
    }
    return this.#exited.promise;
  }

  #receive(value: unknown): void {
    if (!isRecord(value)) return;
    if (this.#state === "starting" && value.type === "ready" && Object.keys(value).length === 1) {
      this.#state = "ready";
      this.#ready.resolve();
      this.#observe("ready");
      return;
    }
    if (this.#state !== "ready") return;
    if ("id" in value) {
      this.#receiveChunk(value);
    } else if ("eventCursor" in value) {
      const event = validateUiEventEnvelope(value);
      if (event.ok) this.#observe(event.value);
    }
  }

  #receiveChunk(value: Record<string, unknown>): void {
    if (typeof value.id !== "number") return;
    const waiting = this.#waiting.get(value.id);
    if (!waiting) return;
    if (!isHostChunk(value)) {
      this.#waiting.delete(value.id);
      waiting.reject(new DesktopError(DESKTOP_ERROR.control));
      return;
    }
    waiting.parts.push(value.chunk);
    if (!value.last) return;
    this.#waiting.delete(value.id);
    try {
      waiting.resolve(decodeReply(waiting.parts.join(""), "host"));
    } catch (error) {
      waiting.reject(
        error instanceof DesktopError ? error : new DesktopError(DESKTOP_ERROR.control),
      );
    }
  }

  #failWaiting(error: DesktopError): void {
    for (const waiting of this.#waiting.values()) waiting.reject(error);
    this.#waiting.clear();
  }
}
