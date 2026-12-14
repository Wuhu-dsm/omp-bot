import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import type {
  ExtensionApprovalAnswer,
  ExtensionUIRequest,
  ExtensionUIResponse,
  ExtensionUIResponseContext,
  OperationLedgerRecord,
  OperationOutcomePayload,
  RendererSafeUiResponse,
  UiCommand,
  UiCommandIngressContext,
  UiProjectedEvent,
  UiReconcileOutcomeCommand,
  UiReconnectSnapshot,
} from "../index.js";
import {
  isRendererSafeUiResponse,
  shouldApplyEditorRevision,
  UI_ERROR_CODES,
  validateDaemonToWorkerFrame,
  validateExtensionUISignal,
  validateMirroredUiState,
  validateReconcileOutcomeAgainstLedger,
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

const ingress = {
  token: "testing-token",
  expectedToken: "testing-token",
  origin: "http://127.0.0.1:4200",
  allowedOrigins: new Set(["http://127.0.0.1:4200"]),
  seenClientRequestIds: new Set<string>(),
} satisfies UiCommandIngressContext;

const acceptReceipt = {
  type: "reconcile_outcome",
  operationId: unknown.operationId,
  decision: "accept_receipt",
  receiptSummary: "已完成配置写入",
} as const satisfies UiReconcileOutcomeCommand;

const commands = [
  [{ type: "send_prompt", text: "提问" }, { text: undefined }],
  [{ type: "steer", text: "插话" }, { text: 1 }],
  [{ type: "follow_up", text: "追问" }, { text: "" }],
  [{ type: "abort" }, { payload: {} }],
  [
    { type: "respond_ui", requestId: lease.requestId, response: answer },
    { response: { ...answer, result: { kind: "submit" } } },
  ],
  [{ type: "sync_ui_state", editorText: "", toolsExpanded: false, revision: 0 }, { revision: -1 }],
  [acceptReceipt, { receiptSummary: " " }],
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

  it("阻止界面伪造定时提示或未开放的历史操作", () => {
    for (const command of [
      {
        type: "deliver_scheduled_prompt",
        scheduledPromptId: "schedule",
        deliveryEpoch: 1,
        text: "伪造调度",
      },
      { type: "switch_branch", entryId: "branch-entry" },
      { type: "rewind", entryId: "earlier-entry", restoreFiles: false },
      { type: "fork", entryId: "fork-point" },
    ]) {
      expect(validateUiCommandIngress({ ...commandEnvelope, command }, ingress)).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
    }
  });

  it("拒绝跨请求或跨会话响应", () => {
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
    const envelope = { ...commandEnvelope, command: { type: "abort" } };
    expect(validateUiCommandIngress(envelope, ingress)).toEqual({ ok: true, value: envelope });
    expect(validateUiCommandIngress(envelope)).toMatchObject({
      ok: false,
      error: { code: "unauthorized_token" },
    });
    const { token: _token, ...noToken } = ingress;
    expect(validateUiCommandIngress(envelope, noToken)).toMatchObject({
      ok: false,
      error: { code: "unauthorized_token" },
    });
    expect(validateUiCommandIngress(envelope, { ...ingress, token: "wrong" })).toMatchObject({
      ok: false,
      error: { code: "unauthorized_token" },
    });
    expect(
      validateUiCommandIngress(envelope, { ...ingress, origin: "http://127.0.0.1:4200.example" }),
    ).toMatchObject({ ok: false, error: { code: "invalid_origin" } });
    expect(
      validateUiCommandIngress(envelope, {
        ...ingress,
        seenClientRequestIds: new Set([envelope.clientRequestId]),
      }),
    ).toMatchObject({ ok: false, error: { code: "duplicate_client_request" } });
  });
  it("对账必须关联同一会话的未知操作；采纳回执还须有匹配的终态证据和摘要", () => {
    const keep = {
      type: "reconcile_outcome",
      operationId: unknown.operationId,
      decision: "keep_unknown",
    } as const;
    const lateReceipt = {
      sessionId: unknown.sessionId,
      operationId: unknown.operationId,
      leaseEpoch: unknown.leaseEpoch,
      status: "completed",
    } satisfies OperationOutcomePayload;
    const blocked = { ok: false, error: { code: "outcome_unknown_blocked" } };
    for (const command of [keep, acceptReceipt]) {
      const envelope = { ...commandEnvelope, command };
      expect(validateUiCommandIngress(envelope, ingress)).toMatchObject(blocked);
      expect(
        validateUiCommandIngress(envelope, {
          ...ingress,
          reconciliationContext: {
            ledgerRecord: unknown,
            ...(command.decision === "accept_receipt" ? { lateReceipt } : {}),
          },
        }),
      ).toEqual({ ok: true, value: envelope });
      for (const ledgerRecord of [
        { ...unknown, sessionId: "other-session" },
        { ...unknown, operationId: "different" },
        { ...unknown, status: "completed" as const },
      ]) {
        expect(
          validateUiCommandIngress(envelope, {
            ...ingress,
            reconciliationContext: { ledgerRecord, lateReceipt },
          }),
        ).toMatchObject(blocked);
      }
      expect(validateReconcileOutcomeAgainstLedger(command, unknown)).toEqual({
        ok: true,
        value: command,
      });
      expect(
        validateReconcileOutcomeAgainstLedger(command, {
          ...unknown,
          operationId: "different",
        }),
      ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
      expect(
        validateReconcileOutcomeAgainstLedger(command, {
          ...unknown,
          status: "completed",
        }),
      ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    }
    const acceptEnvelope = { ...commandEnvelope, command: acceptReceipt };
    for (const invalidEvidence of [
      {},
      { lateReceipt: { ...lateReceipt, sessionId: "other-session" } },
      { lateReceipt: { ...lateReceipt, operationId: "different" } },
      { lateReceipt: { ...lateReceipt, leaseEpoch: unknown.leaseEpoch + 1 } },
      {
        lateReceipt: {
          ...lateReceipt,
          status: "outcome_unknown" as unknown as OperationOutcomePayload["status"],
        },
      },
    ]) {
      expect(
        validateUiCommandIngress(acceptEnvelope, {
          ...ingress,
          reconciliationContext: { ledgerRecord: unknown, ...invalidEvidence },
        }),
      ).toMatchObject(blocked);
    }
    expect(
      validateUiCommandIngress(
        {
          ...commandEnvelope,
          command: { ...keep, decision: "accept_receipt" },
        },
        ingress,
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });
});

describe("交互响应的线上入口", () => {
  const { requestId: _requestId, ...frameLease } = lease;
  const frame = {
    ...frameLease,
    direction: "daemon_to_worker",
    seq: 0,
    type: "extension_ui_response",
  } as const;
  const approval = {
    ...lease,
    primitive: "approve",
    prompt: {
      full: "允许写入该目录？",
      compact: "审批",
      session: "会话批准",
      grants: [{ scope: "folder", label: "目录批准", alwaysLabel: "始终批准目录" }],
    },
  } as const satisfies ExtensionUIRequest;

  const unconsumed = { activeUiRequest: approval, consumedRequestIds: new Set<string>() };

  it("Loopback 单次审批必须对应活跃请求", () => {
    const envelope = {
      ...commandEnvelope,
      command: {
        type: "respond_ui",
        requestId: approval.requestId,
        response: { ...lease, primitive: "approve", result: { kind: "submit", answer: "once" } },
      },
    };
    expect(validateUiCommandIngress(envelope, ingress)).toMatchObject({
      ok: false,
      error: { code: "lease_conflict", approvalAnswer: "deny" },
    });
    expect(
      validateUiCommandIngress(envelope, { ...ingress, activeUiRequest: approval }),
    ).toMatchObject({
      ok: false,
      error: { code: "lease_conflict", approvalAnswer: "deny" },
    });
    expect(validateUiCommandIngress(envelope, { ...ingress, ...unconsumed })).toEqual({
      ok: true,
      value: envelope,
    });
  });

  it("渲染进程可提交普通响应和单次审批，但不能授予持久权限", () => {
    const safeResponses = [
      { ...lease, primitive: "select", result: { kind: "submit", value: "选项" } },
      { ...lease, primitive: "confirm", result: { kind: "submit", confirmed: true } },
      answer,
      { ...lease, primitive: "askDialog", result: { kind: "chat" } },
      { ...lease, primitive: "formDialog", result: { kind: "submit", data: {} } },
      { ...lease, primitive: "declinableFormDialog", result: { kind: "declined" } },
      { ...lease, primitive: "editor", result: { kind: "submit", value: "草稿" } },
      { ...lease, primitive: "approve", result: { kind: "cancelled" } },
      { ...lease, primitive: "approve", result: { kind: "submit", answer: "once" } },
      { ...lease, primitive: "approve", result: { kind: "submit", answer: "deny" } },
    ] as const satisfies readonly RendererSafeUiResponse[];
    for (const response of safeResponses) expect(isRendererSafeUiResponse(response)).toBe(true);

    for (const result of [
      { kind: "submit", answer: "session" },
      { kind: "submit", answer: { grant: "folder", always: true } },
      { kind: "submit", answer: { grant: "target", always: false } },
      { kind: "cancelled", answer: "session" },
      { kind: "submit" },
    ]) {
      expect(isRendererSafeUiResponse({ ...lease, primitive: "approve", result })).toBe(false);
    }
    expect(isRendererSafeUiResponse({ ...answer, requestId: undefined })).toBe(false);
  });

  const transports = [
    [
      "Loopback",
      (response: ExtensionUIResponse, context?: ExtensionUIResponseContext) =>
        validateUiCommandIngress(
          {
            ...commandEnvelope,
            command: { type: "respond_ui", requestId: response.requestId, response },
          },
          { ...ingress, ...context },
        ),
      (response: ExtensionUIResponse) => ({ command: { response } }),
    ],
    [
      "Worker",
      (response: ExtensionUIResponse, context?: ExtensionUIResponseContext) =>
        validateDaemonToWorkerFrame({ ...frame, response }, context),
      (response: ExtensionUIResponse) => ({ response }),
    ],
  ] as const;

  it.each(transports)(
    "%s 核对记忆授权、原始租约和已消费请求，并规范化取消",
    (_label, validate, wrapped) => {
      const approvedResponse = (answer: ExtensionApprovalAnswer): ExtensionUIResponse => ({
        ...lease,
        primitive: "approve",
        result: { kind: "submit", answer },
      });
      for (const answer of [
        "session",
        { grant: "folder", always: false },
        { grant: "folder", always: true },
      ] as const) {
        const response = approvedResponse(answer);
        for (const context of [
          undefined,
          { consumedRequestIds: unconsumed.consumedRequestIds },
          { activeUiRequest: approval },
        ]) {
          expect(validate(response, context)).toMatchObject({
            ok: false,
            error: { code: "lease_conflict", approvalAnswer: "deny" },
          });
        }
        expect(
          validate(response, {
            ...unconsumed,
            activeUiRequest: { ...approval, prompt: { full: "只允许一次", compact: "审批" } },
          }),
        ).toMatchObject({
          ok: false,
          error: { code: "approval_scope_forbidden", approvalAnswer: "deny" },
        });
        expect(validate(response, unconsumed)).toMatchObject({
          ok: true,
          value: wrapped(response),
        });
      }
      expect(
        validate(approvedResponse("session"), {
          ...unconsumed,
          activeUiRequest: { ...approval, leaseEpoch: 1 },
        }),
      ).toMatchObject({ ok: false, error: { code: "lease_conflict" } });
      expect(
        validate(approvedResponse("once"), { consumedRequestIds: new Set([lease.requestId]) }),
      ).toMatchObject({
        ok: false,
        error: { code: "ui_request_consumed", approvalAnswer: "deny" },
      });
      expect(
        validate(approvedResponse("once"), {
          activeUiRequest: approval,
          consumedRequestIds: new Set([lease.requestId]),
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "ui_request_consumed", approvalAnswer: "deny" },
      });
      const cancelled = { ...lease, primitive: "approve", result: { kind: "cancelled" } } as const;
      for (const response of [approvedResponse("deny"), cancelled]) {
        expect(validate(response)).toMatchObject({
          ok: false,
          error: { code: "lease_conflict", approvalAnswer: "deny" },
        });
        expect(validate(response, unconsumed)).toMatchObject({
          ok: true,
          value: wrapped(approvedResponse("deny")),
        });
      }
      expect(
        validate(
          { ...lease, primitive: "confirm", result: { kind: "cancelled" } },
          {
            activeUiRequest: { ...lease, primitive: "confirm", title: "确认", message: "继续？" },
          },
        ),
      ).toMatchObject({
        ok: true,
        value: wrapped({
          ...lease,
          primitive: "confirm",
          result: { kind: "submit", confirmed: false },
        }),
      });
    },
  );
});

describe("UI 信封字节预算", () => {
  it("常规事件及入口命令允许 65536 字节，拒绝 65537 字节", () => {
    const buildEvent = (message: string) => ({
      ...eventEnvelope,
      payload: { type: "session_event", event: { type: "notice", level: "info", message } },
    });
    const buildCommand = (text: string) => ({
      ...commandEnvelope,
      command: { type: "send_prompt", text },
    });
    for (const [build, validate] of [
      [buildEvent, validateUiEventEnvelope],
      [buildCommand, (value: unknown) => validateUiCommandIngress(value, ingress)],
    ] as const) {
      const overhead = Buffer.byteLength(JSON.stringify(build("中")));
      const text = `中${"x".repeat(65536 - overhead)}`;
      const edge = build(text);
      const overflow = build(`${text}x`);
      expect(Buffer.byteLength(JSON.stringify(edge))).toBe(65536);
      expect(Buffer.byteLength(JSON.stringify(overflow))).toBe(65537);
      expect(validate(edge).ok).toBe(true);
      expect(validate(overflow)).toMatchObject({ ok: false, error: { code: "frame_too_large" } });
    }
  });
});

describe("Loopback 界面事件及重连", () => {
  it("只应用有效且比当前草稿更新的编辑器版本", () => {
    expect(shouldApplyEditorRevision(0, 1)).toBe(true);
    expect(shouldApplyEditorRevision(2, 5)).toBe(true);
    for (const [current, incoming] of [
      [2, 2],
      [2, 1],
      [-1, 2],
      [0, -1],
      [0.5, 2],
      [0, 1.5],
      [0, Number.MAX_SAFE_INTEGER + 1],
    ] as const) {
      expect(shouldApplyEditorRevision(current, incoming)).toBe(false);
    }
  });

  it("草稿镜像与替换或粘贴信号必须携带非负整数版本", () => {
    const state = { editorText: "草稿", toolsExpanded: false, revision: 2 };
    expect(validateMirroredUiState(state)).toEqual({ ok: true, value: state });
    for (const type of ["setEditorText", "pasteToEditor"] as const) {
      const signal = { type, text: "新草稿", revision: 2 };
      expect(validateExtensionUISignal(signal)).toEqual({ ok: true, value: signal });
      for (const revision of [undefined, -1, 0.5, "2"]) {
        expect(validateExtensionUISignal({ ...signal, revision }).ok).toBe(false);
        expect(validateMirroredUiState({ ...state, revision }).ok).toBe(false);
      }
    }
  });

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
    for (const emittedAt of ["未到", "2026-02-30T00:00:00Z"]) {
      expect(validateUiEventEnvelope({ ...envelope, emittedAt }).ok).toBe(false);
    }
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

  const expectedErrorCodes = [
    "unauthorized_token",
    "invalid_origin",
    "duplicate_client_request",
    "lease_conflict",
    "invalid_payload",
    "outcome_unknown_blocked",
    "session_readonly_quarantined",
    "incompatible_session_readonly",
  ] as const;

  it("只公开约定的固定界面错误码", () => {
    expect(UI_ERROR_CODES).toEqual(expectedErrorCodes);
  });

  it.each(expectedErrorCodes)("校验标准错误码 %s", (code) => {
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
