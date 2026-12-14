import * as crypto from "node:crypto";
import * as net from "node:net";
import {
  FrameDecoder,
  PROTOCOL_VERSION,
  encodeFrame,
  type DecodedFrame,
  type EventBody,
  type HelloAckBody,
  type ResultBody,
  type UiRequestBody,
  type WorkerCommandName,
} from "@omp-bot/protocol";

/** 单条命令等待中的句柄。 */
interface PendingCall {
  /** 是否已收到两阶段中的 accepted 回执。 */
  accepted: boolean;
  /** 收到终态 result 时的完成回调。 */
  resolve: (result: ResultBody) => void;
  /** 发生连接中断或超时时的拒绝回调。 */
  reject: (err: Error) => void;
}

/** 面向 M0 验收脚本的 Named Pipe 二进制协议客户端。 */
export class M0PipeClient {
  /** 底层 TCP/Named Pipe 套接字。 */
  private readonly socket: net.Socket;
  /** 流式二进制帧解码器。 */
  private readonly decoder = new FrameDecoder();
  /** 在途请求映射表。 */
  private readonly pending = new Map<string, PendingCall>();
  /** 实时事件监听集合。 */
  private readonly eventListeners = new Set<(event: EventBody) => void>();
  /** 握手成功后的确认体。 */
  public helloAck: HelloAckBody | null = null;

  private constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.handleChunk(chunk));
    socket.on("close", () => this.rejectAllPending("与 Worker 的管道连接已关闭"));
  }

  /** 连接指定管道端点并完成一次性令牌握手。 */
  public static async connect(
    pipePath: string,
    token: string,
    timeoutMs = 15_000,
  ): Promise<M0PipeClient> {
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`连接管道超时（${timeoutMs} ms）：${pipePath}`)),
        timeoutMs,
      );
      const sock = net.createConnection(pipePath, () => {
        clearTimeout(timer);
        resolve(sock);
      });
      sock.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const client = new M0PipeClient(socket);
    await client.handshake(token, timeoutMs);
    return client;
  }

  /** 注册实时事件回调，返回取消订阅函数。 */
  public onEvent(listener: (event: EventBody) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /** 发送业务命令并等待两阶段回执终态。 */
  public async call<TData = unknown>(
    command: WorkerCommandName,
    params?: Record<string, unknown>,
    timeoutMs = 120_000,
  ): Promise<{
    /** 是否收到 accepted 第一阶段回执。 */
    accepted: boolean;
    /** 命令终态返回体。 */
    result: ResultBody<TData>;
  }> {
    const requestId = `req-${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`命令 ${command} 执行超时（${timeoutMs} ms）`));
      }, timeoutMs);

      const entry: PendingCall = {
        accepted: false,
        resolve: (result) => {
          clearTimeout(timer);
          resolve({
            accepted: entry.accepted,
            result: result as ResultBody<TData>,
          });
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };

      this.pending.set(requestId, entry);
      this.socket.write(
        encodeFrame(
          { kind: "request", requestId, timestamp: Date.now() },
          { command, params },
        ),
      );
    });
  }

  /** 关闭客户端连接。 */
  public close(): void {
    if (!this.socket.destroyed) {
      this.socket.end();
    }
  }

  /** 执行 hello -> hello_ack 握手。 */
  private handshake(token: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`等待 hello_ack 握手超时（${timeoutMs} ms）`)),
        timeoutMs,
      );

      const onHelloAck = (frame: DecodedFrame): void => {
        if (frame.header.kind !== "hello_ack") {
          return;
        }
        clearTimeout(timer);
        this.helloAck = frame.body as HelloAckBody;
        this.onRawFrame = null;
        resolve();
      };

      this.onRawFrame = onHelloAck;
      this.socket.write(
        encodeFrame(
          { kind: "hello", timestamp: Date.now() },
          { token, clientName: "verify-m0", protocolVersion: PROTOCOL_VERSION },
        ),
      );
    });
  }

  /** 握手阶段的原始帧拦截器。 */
  private onRawFrame: ((frame: DecodedFrame) => void) | null = null;

  /** 处理套接字收到的二进制块。 */
  private handleChunk(chunk: Buffer): void {
    const frames = this.decoder.push(
      new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
    );
    for (const frame of frames) {
      if (this.onRawFrame) {
        this.onRawFrame(frame);
        continue;
      }
      this.dispatchFrame(frame);
    }
  }

  /** 派发已握手帧至对应等待者或事件监听器。 */
  private dispatchFrame(frame: DecodedFrame): void {
    const reqId = frame.header.requestId ?? "";
    if (frame.header.kind === "accepted") {
      const item = this.pending.get(reqId);
      if (item) {
        item.accepted = true;
      }
      return;
    }
    if (frame.header.kind === "result") {
      const item = this.pending.get(reqId);
      if (item) {
        this.pending.delete(reqId);
        item.resolve(frame.body as ResultBody);
      }
      return;
    }
    if (frame.header.kind === "event") {
      const body = frame.body as EventBody;
      for (const listener of this.eventListeners) {
        listener(body);
      }
      return;
    }
    if (frame.header.kind === "ui_request" && reqId) {
      const req = frame.body as UiRequestBody;
      if (req.fireAndForget) {
        return;
      }
      // M0 验收脚本自动放行非破坏性只读确认或选择第一项
      const value =
        req.method === "confirm"
          ? true
          : req.method === "select"
            ? req.options?.[0]
            : undefined;
      this.socket.write(
        encodeFrame(
          { kind: "ui_response", requestId: reqId, timestamp: Date.now() },
          { cancelled: false, value },
        ),
      );
    }
  }

  /** 断连时拒绝全部在途命令。 */
  private rejectAllPending(reason: string): void {
    for (const [reqId, item] of this.pending) {
      this.pending.delete(reqId);
      item.reject(new Error(reason));
    }
  }
}
