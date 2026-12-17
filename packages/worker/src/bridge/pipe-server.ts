import type { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import {
  FrameDecoder,
  M2_S15_REQUIRED_CAPABILITIES,
  PROMPT_EDIT_CAPABILITY,
  PROTOCOL_VERSION,
  encodeFrame,
  type DecodedFrame,
  type FrameKind,
  type HelloAckBody,
  type HelloRequestBody,
  type NativeRuntimeInfo,
  type RequestBody,
  type UiResponseBody,
} from "@omp-bot/protocol";
import { verifyOneTimeToken } from "./token-auth.ts";

/** PipeBridge 服务端构造配置。 */
export interface PipeServerOptions {
  /** 监听端点路径（Windows 为 \\.\pipe\...，POSIX 为 UDS 文件路径）。 */
  pipePath: string;
  /** 一次性认证令牌真值。 */
  expectedToken: string;
  /** 单调递增运行时纪元号。 */
  runtimeEpoch: number;
  /** 内嵌 OMP 版本号。 */
  ompVersion: string;
  /** Worker 工作目录。 */
  cwd: string;
  /** 原生插件探测结果。 */
  nativeInfo: NativeRuntimeInfo;
  /** 收到已鉴权命令请求帧时的回调。 */
  onRequest: (requestId: string, body: RequestBody) => void;
  /** 收到已鉴权 UI 响应帧时的回调。 */
  onUiResponse: (requestId: string, body: UiResponseBody) => void;
  /** 当前活跃客户端断开连接时的回调。 */
  onDisconnect: () => void;
  /** 初始握手超时未接入客户端时的回调（防止宿主崩溃导致 Worker 永驻）。 */
  onHandshakeTimeout?: () => void;
  /** 初始握手超时时长（毫秒，默认 20 秒；传入 0 禁用）。 */
  handshakeTimeoutMs?: number;
  /** 默认声明完整控制面能力；旧宿主启动的兼容实例显式声明 M1。 */
  capabilities?: readonly string[];
}

/**
 * 基于 Named Pipe / UDS 的长度前缀二进制帧通信服务端。
 * 严格强制首帧 hello 令牌鉴权通过后，才放行后续业务帧。
 */
export class WorkerPipeServer {
  /** 服务端配置。 */
  private readonly options: PipeServerOptions;
  /** 底层 net.Server 实例。 */
  private server: net.Server | null = null;
  /** 当前已通过鉴权的活跃宿主套接字。 */
  private activeSocket: net.Socket | null = null;
  /** 令牌是否已被首条合法连接消费。 */
  private tokenConsumed = false;
  /** 等待首个合法客户端完成握手的超时定时器。 */
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;

  public constructor(options: PipeServerOptions) {
    this.options = options;
  }

  /** 启动管道监听。 */
  public async start(): Promise<void> {
    if (process.platform !== "win32") {
      await fs.rm(this.options.pipePath, { force: true }).catch(() => {});
    }

    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((socket) => {
        this.handleConnection(socket);
      });
      // 某些 Node 类型版本丢失 net.Server 继承的监听器声明。
      const listeners = server as net.Server & Pick<EventEmitter, "once" | "off">;
      listeners.once("error", reject);
      server.listen(this.options.pipePath, () => {
        listeners.off("error", reject);
        this.server = server;
        resolve();
      });
    });

    if (process.platform !== "win32") {
      await fs.chmod(this.options.pipePath, 0o600).catch(() => {});
    }

    const timeoutMs = this.options.handshakeTimeoutMs ?? 20_000;
    if (timeoutMs > 0 && this.options.onHandshakeTimeout) {
      this.handshakeTimer = setTimeout(() => {
        if (!this.tokenConsumed) {
          this.options.onHandshakeTimeout?.();
        }
      }, timeoutMs);
    }
  }

  /** 向已鉴权的活跃客户端发送协议帧；单帧编码超限时降级发回受控提示，避免打断会话循环。 */
  public sendFrame(
    kind: FrameKind,
    body: unknown,
    extra?: {
      /** 关联请求 ID。 */
      requestId?: string;
      /** 事件序号。 */
      seq?: number;
    },
  ): void {
    const socket = this.activeSocket;
    if (!socket || socket.destroyed || !socket.writable) {
      return;
    }
    const header = {
      kind,
      requestId: extra?.requestId,
      runtimeEpoch: this.options.runtimeEpoch,
      seq: extra?.seq,
      timestamp: Date.now(),
    };
    try {
      socket.write(encodeFrame(header, body));
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[worker-pipe] 发送 ${kind} 帧失败：${reason}\n`);
      const fallback = kind === "result"
        ? {
            command: typeof (body as { command?: unknown })?.command === "string"
              ? (body as { command: string }).command : "unknown",
            ok: false,
            errorCode: "FRAME_TOO_LARGE",
            message: "响应内容超过协议单帧上限（16 MiB）",
          }
        : kind === "event"
          ? { type: "notice", message: "部分输出超过协议单帧上限（16 MiB），已省略该条明细" }
          : undefined;
      if (!fallback) return;
      try {
        socket.write(encodeFrame(header, fallback));
      } catch {
        // 连接已不可写时忽略
      }
    }
  }

  /** 优雅关闭活跃连接与监听管道。 */
  public async close(): Promise<void> {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.activeSocket && !this.activeSocket.destroyed) {
      await new Promise<void>((resolve) => {
        this.activeSocket?.end(() => resolve());
      });
      this.activeSocket = null;
    }

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }

    if (process.platform !== "win32") {
      await fs.rm(this.options.pipePath, { force: true }).catch(() => {});
    }
  }

  /** 处理单个接入连接：完成帧流解码与首帧鉴权门禁。 */
  private handleConnection(socket: net.Socket): void {
    const decoder = new FrameDecoder();
    let authenticated = false;

    socket.on("data", (chunk: Buffer) => {
      let frames: DecodedFrame[];
      try {
        frames = decoder.push(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
      } catch {
        socket.destroy();
        return;
      }

      for (const frame of frames) {
        if (!authenticated) {
          if (!this.tryAuthenticate(socket, frame)) {
            socket.destroy();
            return;
          }
          authenticated = true;
          continue;
        }
        this.routeAuthenticatedFrame(frame);
      }
    });

    socket.on("close", () => {
      if (this.activeSocket === socket) {
        this.activeSocket = null;
        this.options.onDisconnect();
      }
    });

    socket.on("error", () => {
      // 由 close 事件统一收尾
    });
  }

  /** 校验首帧 hello 令牌，并回复 hello_ack。 */
  private tryAuthenticate(socket: net.Socket, frame: DecodedFrame): boolean {
    if (this.tokenConsumed || frame.header.kind !== "hello") {
      return false;
    }
    const body = frame.body as Partial<HelloRequestBody> | null;
    if (
      !body ||
      body.protocolVersion !== PROTOCOL_VERSION ||
      (frame.header.runtimeEpoch !== undefined && frame.header.runtimeEpoch !== this.options.runtimeEpoch) ||
      typeof body.token !== "string" ||
      !verifyOneTimeToken(this.options.expectedToken, body.token)
    ) {
      return false;
    }

    this.tokenConsumed = true;
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    this.activeSocket = socket;

    const ack: HelloAckBody = {
      protocolVersion: PROTOCOL_VERSION,
      runtimeEpoch: this.options.runtimeEpoch,
      ompVersion: this.options.ompVersion,
      pid: process.pid,
      cwd: this.options.cwd,
      nativeInfo: this.options.nativeInfo,
      capabilities: this.options.capabilities ? [...this.options.capabilities]
        : [...M2_S15_REQUIRED_CAPABILITIES, PROMPT_EDIT_CAPABILITY],
    };
    this.sendFrame("hello_ack", ack);
    return true;
  }

  /** 路由已鉴权的业务请求或 UI 响应帧。 */
  private routeAuthenticatedFrame(frame: DecodedFrame): void {
    if (frame.header.runtimeEpoch !== undefined && frame.header.runtimeEpoch !== this.options.runtimeEpoch) return;
    const requestId = frame.header.requestId ?? "";
    if (frame.header.kind === "request" && requestId) {
      this.options.onRequest(requestId, frame.body as RequestBody);
      return;
    }
    if (frame.header.kind === "ui_response" && requestId) {
      this.options.onUiResponse(requestId, frame.body as UiResponseBody);
    }
  }
}
