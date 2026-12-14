import { validateWireFrameBudget } from "./artifacts.js";
import type { ProjectedSessionEvent } from "./events.js";
import { validateProjectedSessionEvent } from "./events.js";
import type {
  ExtensionUICancel,
  ExtensionUIRequest,
  ExtensionUIResponse,
  ExtensionUIResponseContext,
  ExtensionUISignal,
  MirroredUiState,
} from "./extension-ui.js";
import {
  validateExtensionUICancel,
  validateExtensionUIRequest,
  validateExtensionUIResponse,
  validateExtensionUIResponsePayload,
  validateExtensionUISignal,
  validateMirroredUiState,
} from "./extension-ui.js";
import { requiresActiveUiRequest } from "./extension-ui-validators.js";
import type { SessionLeaseHeader } from "./lease-header.js";
import { matchesSessionLease, validateLeaseHeader } from "./lease-header.js";
import type { OperationIdentity, OperationOutcomePayload } from "./outcomes.js";
import { isOperationIdentity, validateOperationOutcome } from "./outcomes.js";
import type { SessionCommand } from "./session-commands.js";
import { isSideEffectSessionCommand, validateSessionCommand } from "./session-commands.js";
import type { ValidationResult } from "./validators.js";
import { fail, hasOnlyKeys, isRecord, ok } from "./validators.js";
import type { WorkerLifecycleSnapshot } from "./worker-lifecycle.js";
import { validateWorkerLifecycleSnapshot } from "./worker-lifecycle.js";

export type {
  FrameDirection,
  SequenceTrackerState,
  SessionLeaseHeader,
  SessionLeaseIdentity,
} from "./lease-header.js";
export { SequenceTracker, validateLeaseHeader } from "./lease-header.js";
export type { DeliverScheduledPromptCommand } from "./session-commands.js";
export { validateSessionCommand as validateWorkerSessionCommand } from "./session-commands.js";

/** 受管 Worker 发送给控制面的各类租约帧。 */
export type WorkerToDaemonFrame = SessionLeaseHeader & {
  /** 帧由 Worker 发往控制面。 */
  readonly direction: "worker_to_daemon";
} & (
    | {
        /** 投影会话事件。 */
        readonly type: "session_event";
        /** 已投影的会话事件。 */
        readonly event: ProjectedSessionEvent;
      }
    | {
        /** 发起扩展界面请求。 */
        readonly type: "extension_ui_request";
        /** 阻塞式交互请求。 */
        readonly request: ExtensionUIRequest;
      }
    | {
        /** 撤销扩展界面请求。 */
        readonly type: "extension_ui_cancel";
        /** 撤销信息及其关联租约。 */
        readonly cancel: ExtensionUICancel;
      }
    | {
        /** 发送扩展单向信号。 */
        readonly type: "extension_ui_signal";
        /** 通知、标题等界面变更。 */
        readonly signal: ExtensionUISignal;
      }
    | {
        /** 回报操作结果。 */
        readonly type: "operation_outcome";
        /** 操作的明确终态回执。 */
        readonly outcome: OperationOutcomePayload;
      }
    | {
        /** 报告 Worker 当前的状态。 */
        readonly type: "worker_state";
        /** 生命周期和写入隔离的快照。 */
        readonly snapshot: WorkerLifecycleSnapshot;
      }
  );

/** 受管 Worker 可执行的会话命令。 */
export type WorkerSessionCommand = SessionCommand;

/** 控制面发送给 Worker 的各类租约帧。 */
export type DaemonToWorkerFrame = SessionLeaseHeader & {
  /** 帧由控制面发往 Worker。 */
  readonly direction: "daemon_to_worker";
} & (
    | (OperationIdentity & {
        /** 派发已记录意图的会话命令。 */
        readonly type: "session_command";
        /** Worker 应执行的会话命令。 */
        readonly command: WorkerSessionCommand;
      })
    | {
        /** 回复扩展界面请求。 */
        readonly type: "extension_ui_response";
        /** 需要与原请求关联的界面结果。 */
        readonly response: ExtensionUIResponse;
      }
    | {
        /** 将当前草稿和工具折叠态同步给 Worker。 */
        readonly type: "ui_state_sync";
        /** 供同步扩展方法读取的镜像内容。 */
        readonly state: MirroredUiState;
      }
    | {
        /** 请求 Worker 清理并退出。 */
        readonly type: "drain_request";
        /** 触发退出的控制面原因。 */
        readonly reason: "idle" | "shutdown" | "forced";
      }
    | {
        /** 确认租约传输仍然存活，无附加载荷。 */
        readonly type: "heartbeat";
      }
  );

/** 校验 Worker 到控制面的方向、载荷与整帧预算。 */
export function validateWorkerToDaemonFrame(value: unknown): ValidationResult<WorkerToDaemonFrame> {
  const header = validateLeaseHeader(value);
  if (!header.ok) return header;
  if (
    !isRecord(value) ||
    header.value.direction !== "worker_to_daemon" ||
    !isWorkerPayload(header.value, value)
  ) {
    return fail("invalid_payload", "Worker 上行帧方向或载荷无效");
  }
  const budget = validateWireFrameBudget(value);
  return budget.ok ? ok(value as unknown as WorkerToDaemonFrame) : budget;
}

function isWorkerPayload(header: SessionLeaseHeader, frame: Record<string, unknown>): boolean {
  switch (frame.type) {
    case "session_event":
      return validateProjectedSessionEvent(frame.event).ok;
    case "extension_ui_request": {
      const result = validateExtensionUIRequest(frame.request);
      return result.ok && matchesSessionLease(header, result.value);
    }
    case "extension_ui_cancel": {
      const result = validateExtensionUICancel(frame.cancel);
      return result.ok && matchesSessionLease(header, result.value);
    }
    case "extension_ui_signal":
      return validateExtensionUISignal(frame.signal).ok;
    case "operation_outcome": {
      const result = validateOperationOutcome(frame.outcome);
      return (
        result.ok &&
        header.sessionId === result.value.sessionId &&
        header.leaseEpoch === result.value.leaseEpoch
      );
    }
    case "worker_state":
      return validateWorkerLifecycleSnapshot(frame.snapshot).ok;
    default:
      return false;
  }
}

/** 校验控制面到 Worker 的方向、载荷与整帧预算；审批响应必须核对原请求。 */
export function validateDaemonToWorkerFrame(
  value: unknown,
  context?: ExtensionUIResponseContext,
): ValidationResult<DaemonToWorkerFrame> {
  const header = validateLeaseHeader(value);
  if (!header.ok) return header;
  if (!isRecord(value) || header.value.direction !== "daemon_to_worker") {
    return fail("invalid_payload", "Worker 下行帧方向或载荷无效");
  }
  if (value.type === "extension_ui_response") {
    return validateDaemonResponseFrame(header.value, value, context);
  }
  if (!isDaemonPayload(value)) return fail("invalid_payload", "Worker 下行帧载荷无效");
  const budget = validateWireFrameBudget(value);
  return budget.ok ? ok(value as unknown as DaemonToWorkerFrame) : budget;
}

function validateDaemonResponseFrame(
  header: SessionLeaseHeader,
  frame: Record<string, unknown>,
  context: ExtensionUIResponseContext | undefined,
): ValidationResult<DaemonToWorkerFrame> {
  const response = validateExtensionUIResponsePayload(frame.response);
  if (!response.ok) return response;
  if (!matchesSessionLease(header, response.value)) {
    return fail("lease_conflict", "交互响应与 Worker 帧租约不匹配");
  }
  const budget = validateWireFrameBudget(frame);
  if (!budget.ok) return budget;
  if (
    !context?.activeUiRequest &&
    !requiresActiveUiRequest(response.value) &&
    !context?.consumedRequestIds?.has(response.value.requestId)
  ) {
    return ok(frame as unknown as DaemonToWorkerFrame);
  }
  const verified = validateExtensionUIResponse(
    context?.activeUiRequest,
    response.value,
    context?.consumedRequestIds,
  );
  if (!verified.ok) return verified;
  if (verified.value === response.value) return ok(frame as unknown as DaemonToWorkerFrame);
  const normalized = { ...frame, response: verified.value };
  const normalizedBudget = validateWireFrameBudget(normalized);
  return normalizedBudget.ok ? ok(normalized as unknown as DaemonToWorkerFrame) : normalizedBudget;
}

function isDaemonPayload(frame: Record<string, unknown>): boolean {
  switch (frame.type) {
    case "session_command": {
      const command = validateSessionCommand(frame.command);
      return (
        isOperationIdentity(frame) &&
        command.ok &&
        frame.operationKind.hasSideEffect === isSideEffectSessionCommand(command.value)
      );
    }
    case "ui_state_sync":
      return validateMirroredUiState(frame.state).ok;
    case "drain_request":
      return frame.reason === "idle" || frame.reason === "shutdown" || frame.reason === "forced";
    case "heartbeat":
      return hasOnlyKeys(
        frame,
        "sessionId",
        "leaseEpoch",
        "workerInstanceId",
        "direction",
        "seq",
        "type",
      );
    default:
      return false;
  }
}
