import * as crypto from "node:crypto";
import * as net from "node:net";
import {
  FrameDecoder,
  LOCKED_OMP_VERSION,
  M2_S15_REQUIRED_CAPABILITIES,
  M2_S2_REQUIRED_CAPABILITIES,
  PROTOCOL_VERSION,
  encodeFrame,
  type AcceptedBody,
  type DecodedFrame,
  type EventBody,
  type HelloAckBody,
  type ResultBody,
  type UiRequestBody,
  type UiResponseBody,
  type WorkerCommandName,
} from "@omp-bot/protocol";
import { HostError } from "./types.ts";

/** 交付清单锁定的 SDK 版本（与 @omp-bot/protocol 单一真相源同步）。 */
const S15_OMP_VERSION = LOCKED_OMP_VERSION;

/** 在途命令等待句柄。 */
interface PendingCall {
  /** 命令名称。 */
  command: WorkerCommandName;
  /** Worker 是否已回传 accepted 受理帧。 */
  accepted: boolean;
  /** 终态完成回调（按帧顺序应用快照后再完成命令）。 */
  resolve: (result: ResultBody) => void;
  /** 异常拒绝回调。 */
  reject: (err: Error) => void;
}

/** 客户端连接构造回调配置。 */
export interface PipeClientCallbacks {
  /** 归属 Tab 标识（用于填充结构化 HostError）。 */
  tabId: string;
  /** 当前运行时纪元号。 */
  runtimeEpoch: number;
  /** 是否按 M2-S1.5 候选契约核对握手与后续帧。 */
  requireS15?: boolean;
  /** 新工作台还要求委派控制能力。 */
  requireS2?: boolean;
  /** 收到实时会话事件时的回调。 */
  onEvent: (event: EventBody) => void;
  /** 收到双向 UI 请求时的回调。 */
  onUiRequest: (requestId: string, request: UiRequestBody) => void;
  /** 底层连接意外断开或关闭时的回调。 */
  onClose: (reason: string) => void;
}

/**
 * 生产级跨平台 Named Pipe / UDS 二进制协议客户端。
 * 跟踪两阶段回执的 accepted 标记：断连时已受理命令以 WORKER_CRASHED_UNKNOWN_OUTCOME 拒绝，
 * 未受理命令以 WORKER_DISCONNECTED 拒绝。
 */
export class WorkerPipeClient {
  /** 底层套接字。 */
  private readonly socket: net.Socket;
  /** 客户端上下文回调。 */
  private readonly callbacks: PipeClientCallbacks;
  /** 二进制帧流解码器。 */
  private readonly decoder = new FrameDecoder();
  /** 在途命令映射表。 */
  private readonly pending = new Map<string, PendingCall>();
  /** 握手确认负载。 */
  public helloAck: HelloAckBody | null = null;
  /** 握手阶段临时拦截器。 */
  private onHandshakeFrame: ((frame: DecodedFrame) => void) | null = null;
  /** 握手期间断连时立即完成握手失败。 */
  private onHandshakeClose: ((reason: string) => void) | null = null;
  /** 当前纪元已接收的最大事件序号。 */
  private eventSeq = 0;
  /** 已主动关闭或已通知断连，不再路由帧。 */
  private closed = false;

  private constructor(socket: net.Socket, callbacks: PipeClientCallbacks) {
    this.socket = socket;
    this.callbacks = callbacks;
    socket.on("data", (chunk: Buffer) => this.handleChunk(chunk));
    socket.on("end", () => {
      this.handleSocketClose("Worker 已关闭管道写端");
      socket.destroy();
    });
    socket.on("close", () => this.handleSocketClose("底层通信管道已断开"));
    socket.on("error", (err: Error) => {
      this.handleSocketClose(`管道错误：${err.message}`);
    });
  }

  /** 建立管道连接并完成一次性令牌握手。 */
  public static async connect(
    pipePath: string,
    token: string,
    callbacks: PipeClientCallbacks,
    timeoutMs = 15_000,
  ): Promise<WorkerPipeClient> {
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.destroy();
        reject(
          new HostError(
            "WORKER_START_FAILED",
            `连接 Worker 管道超时（${timeoutMs} ms）：${pipePath}`,
            { tabId: callbacks.tabId, runtimeEpoch: callbacks.runtimeEpoch },
          ),
        );
      }, timeoutMs);

      const sock = net.createConnection(pipePath, () => {
        clearTimeout(timer);
        resolve(sock);
      });
      sock.once("error", (err) => {
        clearTimeout(timer);
        reject(
          new HostError(
            "WORKER_START_FAILED",
            `连接 Worker 管道失败：${err.message}`,
            { tabId: callbacks.tabId, runtimeEpoch: callbacks.runtimeEpoch },
          ),
        );
      });
    });

    const client = new WorkerPipeClient(socket, callbacks);
    try {
      await client.performHandshake(token, timeoutMs);
      return client;
    } catch (err) {
      client.close();
      throw err;
    }
  }

  /** 返回当前尚未结束的在途命令数量。 */
  public get pendingCount(): number {
    return this.pending.size;
  }

  /** 当前管道仍可发送命令。 */
  public get connected(): boolean {
    return !this.closed && !this.socket.destroyed && this.socket.writable;
  }

  /** 发送命令并等待终态结果，失败或断连时抛出结构化 HostError。 */
  public async call<TData = unknown>(
    command: WorkerCommandName,
    params?: Record<string, unknown>,
    // 对话包含工具与人工停驻，完成、停止或断连才是终态。
    timeoutMs = command === "session.prompt" ? 0 : 120_000,
    onSuccess?: (data: TData) => void,
  ): Promise<TData> {
    if (!this.connected) {
      throw new HostError("WORKER_DISCONNECTED", `管道已关闭，无法发送 ${command}`, {
        tabId: this.callbacks.tabId,
        runtimeEpoch: this.callbacks.runtimeEpoch,
      });
    }

    const requestId = `req-${crypto.randomUUID()}`;
    const bytes = encodeFrame(
      { kind: "request", requestId, runtimeEpoch: this.callbacks.runtimeEpoch, timestamp: Date.now() },
      { command, params },
    );
    const result = await new Promise<ResultBody>((resolve, reject) => {
      const timer = timeoutMs > 0 ? setTimeout(() => {
        const item = this.pending.get(requestId);
        this.pending.delete(requestId);
        reject(
          new HostError(
            "COMMAND_TIMEOUT",
            `命令 ${command} 执行超时（${timeoutMs} ms，accepted=${Boolean(item?.accepted)}）`,
            { tabId: this.callbacks.tabId, runtimeEpoch: this.callbacks.runtimeEpoch },
          ),
        );
      }, timeoutMs) : undefined;

      const entry: PendingCall = {
        command,
        accepted: false,
        resolve: (res) => {
          clearTimeout(timer);
          if (res.ok && onSuccess) {
            try {
              onSuccess(res.data as TData);
            } catch (err) {
              reject(err);
              return;
            }
          }
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };

      this.pending.set(requestId, entry);
      this.socket.write(bytes);
    });

    if (!result.ok) {
      throw new HostError(
        result.errorCode === "EDIT_RESULT_UNKNOWN" ? "EDIT_RESULT_UNKNOWN" : "COMMAND_FAILED",
        result.message ?? `命令 ${command} 执行失败`,
        { tabId: this.callbacks.tabId, runtimeEpoch: this.callbacks.runtimeEpoch },
      );
    }
    return result.data as TData;
  }

  /** 回传 UI 交互结果帧给 Worker。 */
  public sendUiResponse(requestId: string, response: UiResponseBody): boolean {
    if (!this.connected) {
      return false;
    }
    this.socket.write(
      encodeFrame(
        {
          kind: "ui_response",
          requestId,
          runtimeEpoch: this.callbacks.runtimeEpoch,
          timestamp: Date.now(),
        },
        response,
      ),
    );
    return true;
  }

  /** 主动关闭连接（不触发意外崩溃回调）。 */
  public close(): void {
    this.handleSocketClose("宿主已关闭管道", false);
    this.socket.destroy();
  }

  /** 发送 hello 帧并等待 hello_ack。 */
  private performHandshake(token: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const context = { tabId: this.callbacks.tabId, runtimeEpoch: this.callbacks.runtimeEpoch };
      const timer = setTimeout(() => fail(`等待 hello_ack 握手超时（${timeoutMs} ms）`), timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.onHandshakeFrame = null;
        this.onHandshakeClose = null;
      };
      const fail = (reason: string) => {
        cleanup();
        reject(new HostError("WORKER_START_FAILED", reason, context));
      };
      this.onHandshakeClose = fail;
      this.onHandshakeFrame = (frame) => {
        cleanup();
        const ack = frame.body as Partial<HelloAckBody> | null;
        const candidate = this.callbacks.requireS15 || this.callbacks.requireS2;
        const required = this.callbacks.requireS2 ? M2_S2_REQUIRED_CAPABILITIES : M2_S15_REQUIRED_CAPABILITIES;
        const missing = candidate ? required.filter(
          (command) => !Array.isArray(ack?.capabilities) || !ack.capabilities.includes(command),
        ) : [];
        let mismatch: string | undefined;
        if (frame.header.kind !== "hello_ack" || ack?.protocolVersion !== PROTOCOL_VERSION) {
          mismatch = `协议版本应为 ${PROTOCOL_VERSION}`;
        } else if (ack.runtimeEpoch !== context.runtimeEpoch || !this.matchesEpoch(frame)) {
          mismatch = "运行纪元不一致";
        } else if (candidate && ack.ompVersion !== S15_OMP_VERSION) {
          mismatch = `SDK 版本应为 ${S15_OMP_VERSION}`;
        } else if (missing.length) {
          mismatch = `缺少必需命令：${missing.join("、")}`;
        }
        if (mismatch) {
          this.closed = true;
          this.socket.destroy();
          reject(new HostError("VERSION_MISMATCH", `Worker 握手不匹配：${mismatch}`, context));
          return;
        }
        this.helloAck = ack as HelloAckBody;
        resolve();
      };

      this.socket.write(
        encodeFrame(
          {
            kind: "hello",
            runtimeEpoch: this.callbacks.runtimeEpoch,
            timestamp: Date.now(),
          },
          { token, clientName: "host-core", protocolVersion: PROTOCOL_VERSION },
        ),
      );
    });
  }

  /** 流式解码收到的字节块并路由帧。 */
  private handleChunk(chunk: Buffer): void {
    let frames: DecodedFrame[];
    try {
      frames = this.decoder.push(
        new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.socket.destroy();
      this.handleSocketClose(`协议解码异常：${msg}`);
      return;
    }

    for (const frame of frames) {
      if (this.closed) break;
      if (this.onHandshakeFrame) {
        this.onHandshakeFrame(frame);
        continue;
      }
      if (this.matchesEpoch(frame)) this.dispatchFrame(frame);
    }
  }

  /** 仅纯 M1 兼容省略帧头纪元；显式写错的纪元始终拒绝。 */
  private matchesEpoch(frame: DecodedFrame): boolean {
    return frame.header.runtimeEpoch === this.callbacks.runtimeEpoch ||
      (!this.callbacks.requireS15 && frame.header.runtimeEpoch === undefined);
  }

  /** 路由已握手的协议帧。 */
  private dispatchFrame(frame: DecodedFrame): void {
    const reqId = frame.header.requestId ?? "";
    switch (frame.header.kind) {
      case "accepted": {
        const entry = this.pending.get(reqId);
        if (entry && entry.command === (frame.body as AcceptedBody).command) {
          entry.accepted = true;
        }
        break;
      }
      case "result": {
        const entry = this.pending.get(reqId);
        const result = frame.body as ResultBody;
        if (entry && entry.command === result.command) {
          this.pending.delete(reqId);
          entry.resolve(result);
        }
        break;
      }
      case "event": {
        const { seq } = frame.header;
        if (seq === undefined) {
          if (this.callbacks.requireS15) break;
        } else {
          if (seq <= this.eventSeq) break;
          this.eventSeq = seq;
        }
        this.callbacks.onEvent(frame.body as EventBody);
        break;
      }
      case "ui_request":
        if (reqId) {
          this.callbacks.onUiRequest(reqId, frame.body as UiRequestBody);
        }
        break;
      default:
        break;
    }
  }

  /** 统一收尾断开事件，按 accepted 状态区分错误码。 */
  private handleSocketClose(reason: string, unexpected = true): void {
    if (this.closed) return;
    this.closed = true;
    const duringHandshake = this.onHandshakeClose;
    duringHandshake?.(reason);
    if (this.pending.size > 0) {
      for (const [reqId, entry] of this.pending) {
        this.pending.delete(reqId);
        const code = entry.accepted
          ? "WORKER_CRASHED_UNKNOWN_OUTCOME"
          : "WORKER_DISCONNECTED";
        entry.reject(
          new HostError(
            code,
            `命令 ${entry.command} 在执行期间中断（${reason}）`,
            {
              tabId: this.callbacks.tabId,
              runtimeEpoch: this.callbacks.runtimeEpoch,
            },
          ),
        );
      }
    }

    if (unexpected && !duringHandshake) this.callbacks.onClose(reason);
  }
}
