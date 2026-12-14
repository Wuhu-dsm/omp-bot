import { describe, expect, it } from "vitest";
import type {
  ExtensionUIRequest,
  OperationLedgerRecord,
  UiCommand,
  UiCommandIngressContext,
  UiProjectedEvent,
  UiReconnectSnapshot,
} from "../index.js";
import {
  UI_ERROR_CODES,
  validateUiCommandEnvelope,
  validateUiCommandIngress,
  validateUiErrorEnvelope,
  validateUiEventEnvelope,
  validateUiReconnectSnapshot,
} from "../index.js";

const lease = {
  sessionId: "gui",
  leaseEpoch: 2,
  workerInstanceId: "worker",
  requestId: "ui-request",
};
const request = {
  ...lease,
  primitive: "input",
  title: "输入名称",
  secret: true,
} satisfies ExtensionUIRequest;
const unknown = {
  sessionId: lease.sessionId,
  leaseEpoch: 1,
  operationId: "uncertain-op",
  clientRequestId: "earlier-request",
  operationKind: { type: "write", hasSideEffect: true },
  targetSummary: "会话配置",
  status: "outcome_unknown",
  reason: "执行器意外退出",
  autoRetryForbidden: true,
} satisfies OperationLedgerRecord;
const answer = {
  ...lease,
  primitive: "input",
  result: { kind: "submit", value: "待保存值" },
} as const;
const commandEnvelope = { clientRequestId: "client-request", sessionId: lease.sessionId };
const eventEnvelope = {
  sessionId: lease.sessionId,
  eventCursor: 0,
  emittedAt: "2026-12-14T12:30:00.000Z",
};

const commands = [
  [{ type: "send_prompt", text: "提问" }, { text: undefined }],
  [{ type: "steer", text: "插话" }, { text: 1 }],
  [{ type: "follow_up", text: "追问" }, { text: "" }],
  [{ type: "abort" }, { payload: {} }],
  [
    { type: "respond_ui", requestId: lease.requestId, response: answer },
    { response: { ...answer, result: { kind: "submit" } } },
  ],
  [{ type: "sync_ui_state", editorText: "", toolsExpanded: false }, { toolsExpanded: "否" }],
  [
    { type: "reconcile_outcome", operationId: unknown.operationId, decision: "accept_receipt" },
    { decision: "auto_retry" },
  ],
  [{ type: "switch_branch", entryId: "branch-entry" }, { entryId: "" }],
  [{ type: "rewind", entryId: "earlier-entry", restoreFiles: false }, { restoreFiles: undefined }],
  [{ type: "fork", entryId: "fork-point" }, { entryId: 42 }],
] satisfies readonly (readonly [UiCommand, Record<string, unknown>])[];

const events = [
  [{ type: "session_event", event: { type: "turn_start" } }, { event: { type: "queue_update" } }],
  [{ type: "ui_request", request }, { request: { ...request, secret: "是" } }],
  [
    { type: "ui_cancel", cancel: { ...lease, reason: "操作已结束" } },
    { cancel: { ...lease, reason: false } },
  ],
  [
    { type: "ui_signal", signal: { type: "setWidget", key: "notes", lines: ["已完成"] } },
    { signal: { type: "setWidget", key: "notes", lines: [{ kind: "jsx" }] } },
  ],
  [
    { type: "operation_ledger", record: unknown },
    { record: { ...unknown, autoRetryForbidden: false } },
  ],
  [
    {
      type: "worker_state",
      snapshot: {
        state: "hot",
        exitConfirmed: false,
        lockReleased: false,
        isolationState: "normal",
        pinReasons: ["paused_session"],
      },
    },
    { snapshot: { state: "invalid" } },
  ],
] satisfies readonly (readonly [UiProjectedEvent, Record<string, unknown>])[];

describe("Loopback 界面命令", () => {
  it.each(commands)("校验 $type 的载荷", (command, invalid) => {
    const envelope = { ...commandEnvelope, command };
    expect(validateUiCommandEnvelope(envelope)).toEqual({ ok: true, value: envelope });
    expect(
      validateUiCommandEnvelope({ ...envelope, command: { ...command, ...invalid } }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });

  it("阻止界面伪造定时提示及跨请求或跨会话响应", () => {
    const fake = {
      type: "deliver_scheduled_prompt",
      scheduledPromptId: "schedule",
      deliveryEpoch: 1,
      text: "伪造调度",
    };
    expect(validateUiCommandEnvelope({ ...commandEnvelope, command: fake }).ok).toBe(false);
    const command = { type: "respond_ui", requestId: lease.requestId, response: answer };
    expect(
      validateUiCommandEnvelope({
        ...commandEnvelope,
        command: { ...command, requestId: "other" },
      }),
    ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
    expect(
      validateUiCommandEnvelope({ ...commandEnvelope, sessionId: "other", command }),
    ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
  });

  it("拒绝缺令牌、坏 Origin 和重复的客户端请求键", () => {
    const context = {
      token: "testing-token",
      expectedToken: "testing-token",
      origin: "http://127.0.0.1:4200",
      allowedOrigins: new Set(["http://127.0.0.1:4200"]),
      seenClientRequestIds: new Set<string>(),
    } satisfies UiCommandIngressContext;
    const envelope = { ...commandEnvelope, command: { type: "abort" } };
    expect(validateUiCommandIngress(envelope, context)).toEqual({ ok: true, value: envelope });
    const { token: _token, ...noToken } = context;
    expect(validateUiCommandIngress(envelope, noToken)).toMatchObject({
      ok: false,
      error: { code: "unauthorized_token" },
    });
    expect(validateUiCommandIngress(envelope, { ...context, token: "wrong" })).toMatchObject({
      ok: false,
      error: { code: "unauthorized_token" },
    });
    expect(
      validateUiCommandIngress(envelope, { ...context, origin: "http://127.0.0.1:4200.example" }),
    ).toMatchObject({ ok: false, error: { code: "invalid_origin" } });
    expect(
      validateUiCommandIngress(envelope, {
        ...context,
        seenClientRequestIds: new Set([envelope.clientRequestId]),
      }),
    ).toMatchObject({ ok: false, error: { code: "duplicate_client_request" } });
  });
});

describe("Loopback 界面事件及重连", () => {
  it.each(events)("校验 $type 的载荷", (payload, invalid) => {
    const envelope = { ...eventEnvelope, payload };
    expect(validateUiEventEnvelope(envelope)).toEqual({ ok: true, value: envelope });
    expect(
      validateUiEventEnvelope({ ...envelope, payload: { ...payload, ...invalid } }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });

  it("拒绝非法游标、未知事件和错误会话归属", () => {
    const envelope = { ...eventEnvelope, payload: { type: "ui_request", request } };
    for (const eventCursor of [-1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
      expect(validateUiEventEnvelope({ ...envelope, eventCursor })).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
    }
    expect(validateUiEventEnvelope({ ...envelope, emittedAt: "未到" }).ok).toBe(false);
    expect(
      validateUiEventEnvelope({ ...envelope, payload: { type: "worker_raw", request } }).ok,
    ).toBe(false);
    expect(validateUiEventEnvelope({ ...envelope, sessionId: "other" })).toMatchObject({
      ok: false,
      error: { code: "lease_conflict" },
    });
  });

  it("恢复待处理交互、未知结果和只读状态，不容许过期租约混入同一快照", () => {
    const snapshot = {
      sessionId: lease.sessionId,
      latestCursor: 11,
      isolationState: "readonly_quarantined",
      pendingUiRequests: [request],
      pendingOutcomeUnknown: [unknown],
    } satisfies UiReconnectSnapshot;
    expect(validateUiReconnectSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual({
      ok: true,
      value: snapshot,
    });
    expect(validateUiReconnectSnapshot({ ...snapshot, latestCursor: -1 }).ok).toBe(false);
    expect(
      validateUiReconnectSnapshot({ ...snapshot, pendingUiRequests: [request, request] }).ok,
    ).toBe(false);
    expect(
      validateUiReconnectSnapshot({
        ...snapshot,
        pendingUiRequests: [request, { ...request, requestId: "stale", leaseEpoch: 1 }],
      }),
    ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
    expect(
      validateUiReconnectSnapshot({
        ...snapshot,
        pendingOutcomeUnknown: [{ ...unknown, status: "completed" }],
      }).ok,
    ).toBe(false);
    expect(
      validateUiReconnectSnapshot({
        ...snapshot,
        pendingOutcomeUnknown: [{ ...unknown, sessionId: "other" }],
      }),
    ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
  });

  it.each(UI_ERROR_CODES)("校验标准错误码 %s", (code) => {
    const envelope = {
      ok: false,
      code,
      message: "请求未受理",
      clientRequestId: "request",
      retryable: false,
    };
    expect(validateUiErrorEnvelope(envelope)).toEqual({ ok: true, value: envelope });
    expect(validateUiErrorEnvelope({ ...envelope, retryable: 0 }).ok).toBe(false);
    expect(validateUiErrorEnvelope({ ...envelope, code: "not_a_ui_error" }).ok).toBe(false);
  });
});
