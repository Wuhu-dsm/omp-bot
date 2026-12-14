import type { ProjectedSessionEvent } from "./events.js";
import type {
  ExtensionUICancel,
  ExtensionUIRequest,
  ExtensionUIResponse,
  ExtensionUIResponseContext,
  ExtensionUISignal,
  MirroredUiState,
} from "./extension-ui.js";
import type {
  OperationLedgerRecord,
  OperationOutcomePayload,
  UnknownOperationLedgerRecord,
} from "./outcomes.js";
import type { RendererChatCommand } from "./session-commands.js";
import type { UiErrorCode } from "./ui-protocol-validators.js";
import type { WorkerIsolationState, WorkerLifecycleSnapshot } from "./worker-lifecycle.js";

/** 用户选择如何处理迟到回执，不包含自动重试行为。 */
export type UiReconciliationDecision = "accept_receipt" | "keep_unknown";

/** 用户对一项失联操作作出的对账决定。 */
export type UiReconcileOutcomeCommand = {
  /** 提交一次人工对账决定。 */
  readonly type: "reconcile_outcome";
  /** 需要核对的操作标识。 */
  readonly operationId: string;
} & (
  | {
      /** 采纳迟到回执。 */
      readonly decision: "accept_receipt";
      /** 人工确认的回执摘要。 */
      readonly receiptSummary: string;
    }
  | {
      /** 保留未知结果，不采纳回执。 */
      readonly decision: "keep_unknown";
    }
);

/** 界面允许发出的判别命令。 */
export type UiCommand =
  | RendererChatCommand
  | {
      /** 提交阻塞交互的答复。 */
      readonly type: "respond_ui";
      /** 当前交互请求的标识。 */
      readonly requestId: string;
      /** 对应交互原语的响应。 */
      readonly response: ExtensionUIResponse;
    }
  | (MirroredUiState & {
      /** 同步编辑草稿和折叠状态。 */
      readonly type: "sync_ui_state";
    })
  | UiReconcileOutcomeCommand;

/** 界面发送给本地控制面的命令信封。 */
export interface UiCommandEnvelope {
  /** 客户端生成的请求幂等标识。 */
  readonly clientRequestId: string;
  /** 命令要操作的 GUI 会话标识。 */
  readonly sessionId: string;
  /** 已按类型投影的命令。 */
  readonly command: UiCommand;
}

/** 由控制面转发给界面的事件载荷。 */
export type UiProjectedEvent =
  | {
      /** 会话运行事件。 */
      readonly type: "session_event";
      /** 已投影的会话事件。 */
      readonly event: ProjectedSessionEvent;
    }
  | {
      /** 显示阻塞式交互。 */
      readonly type: "ui_request";
      /** 原语请求及其有效租约。 */
      readonly request: ExtensionUIRequest;
    }
  | {
      /** 关闭指定阻塞式交互。 */
      readonly type: "ui_cancel";
      /** 需要撤销的请求。 */
      readonly cancel: ExtensionUICancel;
    }
  | {
      /** 更新界面状态而不等待结果。 */
      readonly type: "ui_signal";
      /** 要应用的单向信号。 */
      readonly signal: ExtensionUISignal;
    }
  | {
      /** 操作账本的一条状态变更。 */
      readonly type: "operation_ledger";
      /** 更新后的账本记录。 */
      readonly record: OperationLedgerRecord;
    }
  | {
      /** Worker 的生命周期状态事件。 */
      readonly type: "worker_state";
      /** 当前生命周期及隔离状态。 */
      readonly snapshot: WorkerLifecycleSnapshot;
    };

/** 用游标重放的界面事件信封。 */
export interface UiEventEnvelope {
  /** 事件在持久化事件流中的非负游标。 */
  readonly eventCursor: number;
  /** 事件所属会话。 */
  readonly sessionId: string;
  /** 事件发出时间的 ISO 8601 表示。 */
  readonly emittedAt: string;
  /** 当前事件的判别载荷。 */
  readonly payload: UiProjectedEvent;
}

export type { UiErrorCode } from "./ui-protocol-validators.js";

/** 控制面向界面返回的标准化错误。 */
export interface UiErrorEnvelope {
  /** 表示命令或信封校验失败。 */
  readonly ok: false;
  /** 可由客户端识别的稳定错误码。 */
  readonly code: UiErrorCode;
  /** 简体中文错误说明。 */
  readonly message: string;
  /** 对应的客户端请求标识。 */
  readonly clientRequestId?: string;
  /** 当前请求是否可以安全地重试。 */
  readonly retryable: boolean;
}

/** 客户端断线重连时恢复的待处理状态。 */
export interface UiReconnectSnapshot {
  /** 快照所属会话。 */
  readonly sessionId: string;
  /** 快照覆盖的最新事件游标。 */
  readonly latestCursor: number;
  /** 会话当前是否处于只读隔离。 */
  readonly isolationState: WorkerIsolationState;
  /** 当前租约内尚未消费的交互请求。 */
  readonly pendingUiRequests: readonly ExtensionUIRequest[];
  /** 尚未完成人工对账的未知操作。 */
  readonly pendingOutcomeUnknown: readonly UnknownOperationLedgerRecord[];
}

/** 控制面在解析命令之前检查的 Loopback 入口信息。 */
export interface UiCommandIngressContext extends ExtensionUIResponseContext {
  /** 从请求读出的认证令牌。 */
  readonly token?: string;
  /** 控制面预期的认证令牌。 */
  readonly expectedToken: string;
  /** 从请求读出的来源。 */
  readonly origin?: string;
  /** 允许访问的完整来源列表。 */
  readonly allowedOrigins: ReadonlySet<string>;
  /** 已受理、不可再次接收的请求标识。 */
  readonly seenClientRequestIds: ReadonlySet<string>;
  /** 控制面从会话账本查询的对账依据；人工对账命令必须提供。 */
  readonly reconciliationContext?: {
    /** 待对账操作的持久化记录。 */
    readonly ledgerRecord: OperationLedgerRecord;
    /** 可供用户确认的迟到终态回执；采纳回执时必须提供。 */
    readonly lateReceipt?: OperationOutcomePayload;
  };
}

export {
  UI_ERROR_CODES,
  validateReconcileOutcomeAgainstLedger,
  validateUiCommand,
  validateUiCommandEnvelope,
  validateUiCommandIngress,
  validateUiErrorEnvelope,
  validateUiEventEnvelope,
  validateUiProjectedEvent,
  validateUiReconnectSnapshot,
} from "./ui-protocol-validators.js";
