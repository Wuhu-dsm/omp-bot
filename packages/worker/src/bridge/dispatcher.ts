import * as crypto from "node:crypto";
import type {
  AcceptedBody,
  EventBody,
  FrameKind,
  RequestBody,
  ResultBody,
  SessionInitParams,
  SessionPromptParams,
  UiRequestBody,
  UiResponseBody,
  WorkerCommandName,
} from "@omp-bot/protocol";
import type { SdkSessionController } from "../adapter/sdk-types.ts";

/** 向当前活跃连接发送协议帧的底层回调。 */
export type FrameSender = (
  kind: FrameKind,
  body: unknown,
  options?: {
    /** 关联请求 ID。 */
    requestId?: string;
    /** 递增事件序号。 */
    seq?: number;
  },
) => void;

/** 调度器依赖注入参数。 */
export interface DispatcherOptions {
  /** 会话控制器实例（由 SdkAdapter 实现）。 */
  controller: SdkSessionController;
  /** 发送协议帧的回调。 */
  sendFrame: FrameSender;
  /** 请求关闭整个 Worker 进程的回调。 */
  onShutdown: () => Promise<void>;
}

/** 待决 UI 交互 Promise 句柄。 */
interface PendingUiRequest {
  /** 收到宿主响应时的完成回调。 */
  resolve: (response: UiResponseBody) => void;
}

/**
 * 负责命令两阶段回执（accepted -> result）、UI 请求关联与事件推送调度。
 */
export class WorkerDispatcher {
  /** 业务会话控制器。 */
  private readonly controller: SdkSessionController;
  /** 协议帧发送函数。 */
  private readonly sendFrame: FrameSender;
  /** 优雅停机回调。 */
  private readonly onShutdown: () => Promise<void>;
  /** 在途 UI 请求映射表（requestId -> Promise 回调）。 */
  private readonly pendingUi = new Map<string, PendingUiRequest>();
  /** 串行命令队列尾指针（abort 与 ping 绕过该队列）。 */
  private serialQueue: Promise<void> = Promise.resolve();
  /** 单调递增事件序号。 */
  private eventSeq = 0;

  public constructor(options: DispatcherOptions) {
    this.controller = options.controller;
    this.sendFrame = options.sendFrame;
    this.onShutdown = options.onShutdown;
  }

  /** 推送一条实时事件给宿主。 */
  public emitEvent(event: EventBody): void {
    this.eventSeq += 1;
    this.sendFrame("event", event, { seq: this.eventSeq });
  }

  /** 发起一条 UI 交互请求并等待宿主回复（fireAndForget 直接返回）。 */
  public requestUi(request: UiRequestBody): Promise<UiResponseBody> {
    const requestId = `ui-${crypto.randomUUID()}`;
    if (request.fireAndForget) {
      this.sendFrame("ui_request", request, { requestId });
      return Promise.resolve({ cancelled: false });
    }

    return new Promise<UiResponseBody>((resolve) => {
      this.pendingUi.set(requestId, { resolve });
      this.sendFrame("ui_request", request, { requestId });
    });
  }

  /** 处理宿主回传的 UI 交互响应帧。 */
  public handleUiResponse(requestId: string, body: UiResponseBody): void {
    const pending = this.pendingUi.get(requestId);
    if (!pending) {
      return;
    }
    this.pendingUi.delete(requestId);
    pending.resolve(body);
  }

  /** 当连接断开时自动取消全部未决 UI 请求，防止会话永久挂起。 */
  public cancelAllPendingUi(): void {
    for (const [requestId, pending] of this.pendingUi) {
      this.pendingUi.delete(requestId);
      pending.resolve({ cancelled: true });
    }
  }

  /** 受理并调度宿主下发的命令请求帧。 */
  public handleRequest(requestId: string, body: RequestBody): void {
    const command = body.command;
    const accepted: AcceptedBody = { command };
    this.sendFrame("accepted", accepted, { requestId });

    // 探活、只读查询、中断以及带流式投递策略的 steer/followUp 不进串行阻塞队列
    const isStreamingPrompt =
      command === "session.prompt" &&
      typeof body.params?.streamingBehavior === "string";
    if (
      command === "ping" ||
      command === "session.get_state" ||
      command === "session.list_models" ||
      command === "session.abort" ||
      isStreamingPrompt
    ) {
      void this.executeCommand(requestId, command, body.params);
      return;
    }

    this.serialQueue = this.serialQueue
      .then(() => this.executeCommand(requestId, command, body.params))
      .catch(() => {
        // 异常已在 executeCommand 内转化为 result 错误帧
      });
  }

  /** 执行具体命令并下发终态 result 帧。 */
  private async executeCommand(
    requestId: string,
    command: WorkerCommandName,
    params?: Record<string, unknown>,
  ): Promise<void> {
    try {
      let data: unknown;
      switch (command) {
        case "ping":
          data = { pong: true, pid: process.pid };
          break;
        case "session.init":
          data = await this.controller.initSession(
            (params ?? {}) as SessionInitParams,
          );
          break;
        case "session.prompt": {
          const promptParams = params as unknown as SessionPromptParams;
          if (!promptParams || typeof promptParams.message !== "string") {
            throw new Error("session.prompt 缺少字符串参数 message");
          }
          await this.controller.prompt(promptParams);
          data = { completed: true };
          break;
        }
        case "session.abort":
          await this.controller.abort();
          data = { aborted: true };
          break;
        case "session.get_state":
          data = this.controller.getState();
          break;
        case "session.list_models":
          data = await this.controller.listModels();
          break;
        case "runtime.shutdown": {
          const okResult: ResultBody = {
            ok: true,
            command,
            data: { shuttingDown: true },
          };
          this.sendFrame("result", okResult, { requestId });
          await this.onShutdown();
          return;
        }
        default:
          throw new Error(`不支持的命令：${String(command)}`);
      }

      const result: ResultBody = { ok: true, command, data };
      this.sendFrame("result", result, { requestId });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result: ResultBody = {
        ok: false,
        command,
        errorCode: "COMMAND_FAILED",
        message,
      };
      this.sendFrame("result", result, { requestId });
    }
  }
}
