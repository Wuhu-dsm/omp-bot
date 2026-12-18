import * as crypto from "node:crypto";
import {
  isComputerPreferences, isPlanReviewResolveParams, isServiceTarget, isSessionReadServiceLogsParams,
  isSubagentCommand, isTerminalKillParams, isTerminalResizeParams, isTerminalWriteParams,
} from "@omp-bot/protocol";
import type {
  AcceptedBody, AdvisorReloadRequest, EventBody, FrameKind, RequestBody, ResultBody, RuntimeSleepIfIdleParams, RuntimeSleepIfIdleResult,
  SessionCancelJobParams, SessionCloneBranchParams, SessionInitParams, SessionInspectJobParams, SessionListJobsParams,
  SessionPlanEnterParams, SessionPlanSaveParams, SessionPlanUpdateDraftParams, SessionPromptParams,
  UiRequestBody, UiResponseBody, WorkerCommandName,
} from "@omp-bot/protocol";
import { EditResultUnknown, type SdkSessionController } from "../adapter/sdk-types.ts";
import { dispatchWorkflowCommand, WORKFLOW_MODE_COMMANDS } from "./workflow-dispatch.ts";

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
  /** 所在进程的运行纪元，条件休眠不得跨纪元。 */
  runtimeEpoch?: number;
  /** 会话控制器实例（由 SdkAdapter 实现）。 */
  controller: SdkSessionController;
  /** 发送协议帧的回调。 */
  sendFrame: FrameSender;
  /** 请求关闭整个 Worker 进程的回调。 */
  onShutdown: () => Promise<void>;
}

/** 结束交互并释放当前请求关联。 */
type FinishUiRequest = (response: UiResponseBody) => void;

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
  private readonly pendingUi = new Map<string, FinishUiRequest>();
  /** 串行命令队列尾指针（abort 与 ping 绕过该队列）。 */
  private serialQueue: Promise<void> = Promise.resolve();
  /** 单调递增事件序号。 */
  private eventSeq = 0;
  /** 已经受理停机后不再派发其他命令。 */
  private shuttingDown = false;
  /** 包含刚受理但尚未进入串行队列的命令，防止休眠越过初始化或投递。 */
  private inFlight = 0;
  /** 已受理但可能仍在等待入口的写请求。改发不得排在任何一个写请求之后。 */
  private pendingWrites = 0;
  /** 新路径落盘前，不接纳同会话其他输入。 */
  private editing = false;
  /** SDK 冻结期间不并发执行新命令；宿主在得到裁决后才发下一条。 */
  private deciding = false;
  private readonly runtimeEpoch?: number;

  public constructor(options: DispatcherOptions) {
    this.controller = options.controller;
    this.runtimeEpoch = options.runtimeEpoch;
    this.sendFrame = options.sendFrame;
    this.onShutdown = options.onShutdown;
  }

  /** 推送一条实时事件给宿主。 */
  public emitEvent(event: EventBody): void {
    if (event.type === "edit_committed") this.editing = false;
    this.eventSeq += 1;
    this.sendFrame("event", event, { seq: this.eventSeq });
  }

  /** 发起一条 UI 交互请求并等待宿主回复（fireAndForget 直接返回）。 */
  public requestUi(request: UiRequestBody, signal?: AbortSignal): Promise<UiResponseBody> {
    if (signal?.aborted || this.shuttingDown || this.deciding) return Promise.resolve({ cancelled: true });
    const requestId = `ui-${crypto.randomUUID()}`;
    if (request.fireAndForget) {
      this.sendFrame("ui_request", request, { requestId });
      return Promise.resolve({ cancelled: false });
    }

    const { promise, resolve, reject } = Promise.withResolvers<UiResponseBody>();
    const cleanup = () => {
      signal?.removeEventListener("abort", cancel);
      this.pendingUi.delete(requestId);
    };
    const finish = (response: UiResponseBody) => {
      cleanup();
      resolve(response);
    };
    const cancel = () => {
      finish({ cancelled: true });
      this.emitEvent({ type: "ui_cancelled", requestId });
    };
    this.pendingUi.set(requestId, finish);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      this.sendFrame("ui_request", request, { requestId });
    } catch (error) {
      cleanup();
      reject(error);
    }
    return promise;
  }

  /** 处理宿主回传的 UI 交互响应帧。 */
  public handleUiResponse(requestId: string, body: UiResponseBody): void {
    this.pendingUi.get(requestId)?.(body);
  }

  /** 当连接断开时自动取消全部未决 UI 请求，防止会话永久挂起。 */
  public cancelAllPendingUi(notify = false): void {
    for (const [requestId, finish] of this.pendingUi) {
      finish({ cancelled: true });
      if (notify) this.emitEvent({ type: "ui_cancelled", requestId });
    }
  }

  /** 受理并调度宿主下发的命令请求帧。 */
  public handleRequest(requestId: string, body: RequestBody): void {
    const command = body.command;
    const accepted: AcceptedBody = { command };
    this.sendFrame("accepted", accepted, { requestId });
    if (this.shuttingDown) {
      this.sendFrame("result", { command, ok: false, errorCode: "WORKER_SHUTTING_DOWN", message: "工作进程正在关闭" } satisfies ResultBody, { requestId });
      return;
    }
    if (command === "runtime.sleep_if_idle") {
      const expected = body.params?.expectedRuntimeEpoch;
      if (expected !== undefined && expected !== this.runtimeEpoch) {
        this.sendFrame("result", { command, ok: false, errorCode: "STALE_EPOCH", message: "会话进程已更换" } satisfies ResultBody, { requestId });
        return;
      }
      if (this.pendingUi.size || this.inFlight || this.deciding) {
        const data: RuntimeSleepIfIdleResult = { outcome: "busy", reasons: [this.pendingUi.size ? "pending_ui" : "pending_command"] };
        this.sendFrame("result", { command, ok: true, data } satisfies ResultBody, { requestId });
        return;
      }
      this.deciding = true;
    } else if (this.deciding) {
      this.sendFrame("result", { command, ok: false, errorCode: "TAB_BUSY", message: "正在判定会话能否休眠" } satisfies ResultBody, { requestId });
      return;
    }
    const edit = command === "session.prompt" && body.params?.editTarget !== undefined;
    const writes = command === "session.init" || command === "session.prompt" || command === "session.abort";
    if (edit && body.params?.streamingBehavior !== undefined) {
      this.sendFrame("result", { command, ok: false, errorCode: "COMMAND_FAILED", message: "改发不能用于插话或排队" } satisfies ResultBody, { requestId });
      return;
    }
    if ((edit && (this.pendingWrites || this.pendingUi.size)) ||
        (this.editing && (command === "session.prompt" || command === "session.init"))) {
      this.sendFrame("result", { command, ok: false, errorCode: "TAB_BUSY", message: "会话正在运行，不能接纳这次改发或投递" } satisfies ResultBody, { requestId });
      return;
    }
    if (command === "runtime.shutdown") this.shuttingDown = true;
    if (edit) this.editing = true;
    if (writes) this.pendingWrites++;
    this.inFlight++;

    // 探活、只读查询、作业控制、条件休眠、中断以及带流式投递策略的 steer/followUp 不进串行阻塞队列
    const isStreamingPrompt =
      command === "session.prompt" &&
      typeof body.params?.streamingBehavior === "string";
    if (
      command === "ping" ||
      command === "session.get_state" ||
      command === "session.list_models" ||
      command === "session.invalidate_models" || command === "session.reload_advisors" ||
      command === "session.context_preview" ||
      command === "session.get_capabilities" ||
      command === "session.list_jobs" ||
      command === "session.inspect_job" ||
      command === "session.cancel_job" ||
      command === "session.set_computer" ||
      command === "session.list_services" ||
      command === "session.stop_service" ||
      command === "session.read_service_logs" ||
      command === "session.control_subagent" ||
      command === "session.clone_branch" ||
      command === "session.plan_enter" ||
      command === "session.plan_exit" ||
      command === "session.plan_update_draft" ||
      command === "session.plan_review_resolve" ||
      command === "session.plan_save" ||
      WORKFLOW_MODE_COMMANDS.has(command) ||
      command === "terminal.write" ||
      command === "terminal.resize" ||
      command === "terminal.kill" ||
      command === "session.abort" ||
      command === "runtime.sleep_if_idle" ||
      command === "runtime.shutdown" ||
      isStreamingPrompt || edit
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
      if (this.shuttingDown && command !== "runtime.shutdown") {
        throw new Error("工作进程正在关闭");
      }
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
          data = { completed: await this.controller.prompt(promptParams) };
          break;
        }
        case "session.abort": {
          const abort = this.controller.abort();
          this.cancelAllPendingUi(true);
          data = { aborted: await abort };
          break;
        }
        case "session.get_state":
          data = this.controller.getState();
          break;
        case "session.list_models":
          data = await this.controller.listModels();
          break;
        case "session.invalidate_models":
          this.controller.invalidateModels();
          break;
        case "session.reload_advisors":
          data = await this.controller.reloadAdvisors(params as unknown as AdvisorReloadRequest);
          break;
        case "session.context_preview":
          data = this.controller.previewContext(params);
          break;
        case "session.get_capabilities":
          data = this.controller.getCapabilities();
          break;
        case "session.list_jobs":
          data = this.controller.listJobs(params as SessionListJobsParams | undefined);
          break;
        case "session.inspect_job": {
          const inspectParams = params as unknown as SessionInspectJobParams;
          if (!inspectParams?.ref) throw new Error("session.inspect_job 缺少作业引用 ref");
          data = await this.controller.inspectJob(inspectParams);
          break;
        }
        case "session.set_computer":
          if (!isComputerPreferences(params)) throw new Error("电脑操作设置无效");
          await this.controller.setComputer(params);
          break;
        case "session.list_services":
          data = await this.controller.listProjectServices();
          break;
        case "session.stop_service":
          if (!isServiceTarget(params?.item)) throw new Error("停止服务需要明确的实例和租约信息");
          data = await this.controller.stopProjectService(params.item);
          break;
        case "session.read_service_logs":
          if (!isSessionReadServiceLogsParams(params)) throw new Error("读取服务日志参数无效");
          data = await this.controller.readProjectServiceLogs(params);
          break;
        case "terminal.write":
          if (!isTerminalWriteParams(params)) throw new Error("terminal.write 参数无效");
          data = { accepted: this.controller.terminalWrite(params) };
          break;
        case "terminal.resize":
          if (!isTerminalResizeParams(params)) throw new Error("terminal.resize 参数无效");
          data = { resized: this.controller.terminalResize(params) };
          break;
        case "terminal.kill":
          if (!isTerminalKillParams(params)) throw new Error("terminal.kill 参数无效");
          data = { killed: this.controller.terminalKill(params) };
          break;
        case "session.control_subagent":
          data = isSubagentCommand(params) && await this.controller.controlSubagent(params);
          break;
        case "session.clone_branch": {
          const cloneParams = params as unknown as SessionCloneBranchParams;
          if (!cloneParams || typeof cloneParams.anchorId !== "string" || typeof cloneParams.title !== "string") {
            throw new Error("session.clone_branch 缺少有效的分支定位参数");
          }
          data = await this.controller.cloneBranch(cloneParams);
          break;
        }
        case "session.plan_enter":
          data = await this.controller.planEnter(params as SessionPlanEnterParams | undefined);
          break;
        case "session.plan_exit":
          data = await this.controller.planExit();
          break;
        case "session.plan_update_draft": {
          const draft = params as unknown as SessionPlanUpdateDraftParams;
          if (!draft || typeof draft.content !== "string") throw new Error("session.plan_update_draft 缺少正文参数 content");
          data = await this.controller.planUpdateDraft(draft);
          break;
        }
        case "session.plan_review_resolve":
          if (!isPlanReviewResolveParams(params)) throw new Error("session.plan_review_resolve 参数无效");
          data = await this.controller.planReviewResolve(params);
          break;
        case "session.plan_save":
          data = await this.controller.planSave(params as SessionPlanSaveParams | undefined);
          break;
        case "session.cancel_job": {
          const cancelParams = params as unknown as SessionCancelJobParams;
          if (!cancelParams?.ref) throw new Error("session.cancel_job 缺少作业引用 ref");
          data = this.controller.cancelJob(cancelParams);
          break;
        }
        case "runtime.sleep_if_idle": {
          const decision = await this.controller.trySleepIfIdle(
            params as RuntimeSleepIfIdleParams | undefined,
          );
          if (decision.outcome !== "sleeping") {
            data = decision;
            break;
          }
          this.shuttingDown = true;
          this.sendFrame("result", { ok: true, command, data: decision } satisfies ResultBody, { requestId });
          await this.onShutdown();
          return;
        }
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
        default: {
          const workflow = await dispatchWorkflowCommand(this.controller, command, params);
          if (!workflow.handled) throw new Error(`不支持的命令：${String(command)}`);
          data = workflow.data;
          break;
        }
      }

      const result: ResultBody = { ok: true, command, data };
      this.sendFrame("result", result, { requestId });
    } catch (err) {
      // 上游脱敏或预览失败的异常不应携带正在检查的源文。
      const message = command === "session.context_preview" ? "无法读取上下文预览"
        : err instanceof Error ? err.message : String(err);
      const result: ResultBody = {
        ok: false,
        command,
        errorCode: err instanceof EditResultUnknown ? "EDIT_RESULT_UNKNOWN" : "COMMAND_FAILED",
        message,
      };
      this.sendFrame("result", result, { requestId });
    } finally {
      this.inFlight--;
      if (command === "session.init" || command === "session.prompt" || command === "session.abort") this.pendingWrites--;
      if (command === "session.prompt" && params?.editTarget !== undefined) this.editing = false;
      if (command === "runtime.sleep_if_idle") this.deciding = false;
    }
  }
}
