import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import type {
  ArtifactChannel,
  ArtifactRef,
  GuiSessionMeta,
  OperationIdentity,
  OperationLedgerRecord,
  ProjectedSessionEvent,
  SessionCommand,
  ValidationResult,
  WorkerLifecycleSnapshot,
  WorkerLifecycleState,
  WorkerPinReason,
  WorkerToDaemonFrame,
} from "../index.js";
import {
  ARTIFACT_SPILL_THRESHOLD_BYTES,
  adjudicateDisconnectOutcomes,
  canRedispatchCommand,
  checkFileRestoreEligibility,
  IPC_MAX_CONTROL_FRAME_BYTES,
  IPC_MAX_TOOL_SPILLED_FRAME_BYTES,
  isSideEffectSessionCommand,
  measureJsonUtf8Bytes,
  measureUtf8Bytes,
  reconcileLateOutcome,
  SequenceTracker,
  shouldAutoActivateInheritedSchedules,
  trimPreviewToJsonFrameBudget,
  truncateUtf8Safe,
  validateArtifactRef,
  validateDaemonToWorkerFrame,
  validateGuiSessionMeta,
  validateLeaseHeader,
  validateOperationLedgerRecord,
  validateProjectedSessionEvent,
  validateUiEventEnvelope,
  validateWireFrameBudget,
  validateWorkerToDaemonFrame,
  validateWorkerTransition,
  WORKER_PIN_REASONS,
} from "../index.js";

const lease = { sessionId: "gui", leaseEpoch: 1, workerInstanceId: "worker-1" } as const;
const down = { ...lease, direction: "daemon_to_worker", seq: 0 } as const;
const up = { ...lease, direction: "worker_to_daemon", seq: 0 } as const;
const identity = {
  sessionId: lease.sessionId,
  leaseEpoch: lease.leaseEpoch,
  operationId: "op",
  clientRequestId: "client",
  operationKind: { type: "deliver_scheduled_prompt", hasSideEffect: true },
  targetSummary: "定时提示投递",
} satisfies OperationIdentity;

function unwrap<T>(result: ValidationResult<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function ref<Channel extends ArtifactChannel>(
  channel: Channel,
  byteLength: number,
  previewText = "",
): ArtifactRef & { channel: Channel } {
  return {
    artifactId: `artifact-${channel}`,
    sha256: "a".repeat(64),
    byteLength,
    channel,
    truncated: true,
    previewText,
  };
}

function eventFrame(event: ProjectedSessionEvent, seq = 0) {
  return { ...up, seq, type: "session_event", event } as const;
}

describe("定向租约与传输", () => {
  it("首帧必须从 0 开始，两个方向各自递增", () => {
    let tracker = unwrap(SequenceTracker.empty().registerLease(lease));
    expect(tracker.accept({ ...up, seq: 1 })).toMatchObject({
      ok: false,
      error: { code: "seq_gap" },
    });
    tracker = unwrap(tracker.accept(up));
    tracker = unwrap(tracker.accept(down));
    tracker = unwrap(tracker.accept({ ...up, seq: 1 }));
    expect(tracker.accept(up)).toMatchObject({ ok: false, error: { code: "duplicate_seq" } });
    expect(tracker.accept({ ...down, seq: 2 })).toMatchObject({
      ok: false,
      error: { code: "seq_gap" },
    });
    expect(tracker.accept({ ...down, seq: 1 }).ok).toBe(true);
    expect(tracker.accept({ ...up, workerInstanceId: "other", seq: 2 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
  });

  it("断连后仅允许用递增纪元、新实例和序号 0 重建", () => {
    let tracker = unwrap(SequenceTracker.empty().registerLease(lease));
    tracker = unwrap(tracker.accept(up));
    tracker = unwrap(tracker.disconnect(lease));
    expect(tracker.accept({ ...up, seq: 1 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    expect(tracker.registerLease({ ...lease, workerInstanceId: "worker-2" })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    expect(tracker.registerLease({ ...lease, leaseEpoch: 2 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    const next = { ...up, leaseEpoch: 2, workerInstanceId: "worker-2" };
    tracker = unwrap(tracker.registerLease(next));
    expect(tracker.registerLease({ ...lease, leaseEpoch: 3 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    tracker = unwrap(tracker.accept(next));
    expect(tracker.accept({ ...up, seq: 2 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    expect(tracker.disconnect(lease).ok).toBe(false);
    expect(tracker.accept({ ...next, seq: 1 }).ok).toBe(true);
    for (const leaseEpoch of [undefined, 0, -1, 0.5]) {
      expect(validateLeaseHeader({ ...up, leaseEpoch })).toMatchObject({
        ok: false,
        error: { code: "invalid_lease_header" },
      });
    }
  });

  it("默认恢复使旧租约失效；显式保留连接时继续核对原序号", () => {
    const retired = { ...lease, sessionId: "retired" };
    const current = { ...lease, leaseEpoch: 2, workerInstanceId: "worker-2" };
    const incoming = { ...up, ...current };
    const outgoing = { ...down, ...current };
    let tracker = unwrap(SequenceTracker.empty().registerLease(lease));
    tracker = unwrap(tracker.registerLease(current));
    tracker = unwrap(tracker.accept(incoming));
    tracker = unwrap(tracker.accept({ ...incoming, seq: 1 }));
    tracker = unwrap(tracker.accept(outgoing));
    tracker = unwrap(tracker.registerLease(retired));
    tracker = unwrap(tracker.disconnect(retired));

    const snapshot: unknown = JSON.parse(JSON.stringify(tracker.exportState()));
    const restored = SequenceTracker.fromState(snapshot);
    expect(restored.accept({ ...incoming, seq: 2 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    expect(restored.accept({ ...outgoing, seq: 1 })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    const next = { ...incoming, leaseEpoch: 3, workerInstanceId: "worker-3" };
    for (const invalid of [
      { ...next, leaseEpoch: current.leaseEpoch },
      { ...next, workerInstanceId: current.workerInstanceId },
      { ...next, workerInstanceId: lease.workerInstanceId },
    ]) {
      expect(restored.registerLease(invalid)).toMatchObject({
        ok: false,
        error: { code: "stale_lease" },
      });
    }
    const reconnected = unwrap(restored.registerLease(next));
    expect(reconnected.accept({ ...next, seq: 1 })).toMatchObject({
      ok: false,
      error: { code: "seq_gap" },
    });
    expect(reconnected.accept(next).ok).toBe(true);

    const live = SequenceTracker.fromState(snapshot, { invalidateActiveLeases: false });
    expect(live.accept({ ...incoming, seq: 1 })).toMatchObject({
      ok: false,
      error: { code: "duplicate_seq" },
    });
    expect(live.accept({ ...incoming, seq: 3 })).toMatchObject({
      ok: false,
      error: { code: "seq_gap" },
    });
    expect(live.accept({ ...incoming, seq: 2 }).ok).toBe(true);
    expect(live.accept({ ...outgoing, seq: 1 }).ok).toBe(true);
    expect(live.accept({ ...up, ...retired })).toMatchObject({
      ok: false,
      error: { code: "stale_lease" },
    });
    expect(() =>
      SequenceTracker.fromState({
        leases: [{ ...current, disconnected: false, usedWorkerInstances: [], lastSeq: {} }],
      }),
    ).toThrow(TypeError);
  });

  it("扩展事件接受新增可选字段，不打断连续传输序号", () => {
    const events = [
      { type: "advisor_cost_changed", estimatedTokens: 256 },
      { type: "model_changed", providerAlias: "local" },
      { type: "notice", level: "warning", message: "请稍候", canDismiss: true },
      { type: "turn_start" },
    ] as const;
    let tracker = unwrap(SequenceTracker.empty().registerLease(lease));
    for (const [seq, event] of events.entries()) {
      const checked = unwrap(validateWorkerToDaemonFrame(eventFrame(event, seq)));
      expect(checked).toMatchObject({ event });
      tracker = unwrap(tracker.accept(checked));
    }
  });

  it("Worker 单次审批必须对应活跃请求", () => {
    const request = {
      ...lease,
      requestId: "approval",
      primitive: "approve",
      prompt: { full: "允许写入？", compact: "审批" },
    } as const;
    const frame = {
      ...down,
      type: "extension_ui_response",
      response: {
        ...lease,
        requestId: request.requestId,
        primitive: "approve",
        result: { kind: "submit", answer: "once" },
      },
    };
    expect(validateDaemonToWorkerFrame(frame)).toMatchObject({
      ok: false,
      error: { code: "lease_conflict", approvalAnswer: "deny" },
    });
    expect(validateDaemonToWorkerFrame(frame, { activeUiRequest: request })).toMatchObject({
      ok: false,
      error: { code: "lease_conflict", approvalAnswer: "deny" },
    });
    const context = { activeUiRequest: request, consumedRequestIds: new Set<string>() };
    expect(validateDaemonToWorkerFrame(frame, context)).toEqual({ ok: true, value: frame });
  });

  it("定时投递由控制面凭持久化意图派发，且 UI 镜像有专用帧", () => {
    const frame = {
      ...down,
      ...identity,
      type: "session_command",
      command: {
        type: "deliver_scheduled_prompt",
        scheduledPromptId: "schedule",
        deliveryEpoch: 1,
        text: "定时提醒",
      },
    };
    expect(validateDaemonToWorkerFrame(frame)).toEqual({ ok: true, value: frame });
    expect(validateDaemonToWorkerFrame({ ...frame, operationId: undefined }).ok).toBe(false);
    expect(
      validateDaemonToWorkerFrame({ ...frame, command: { ...frame.command, deliveryEpoch: 0 } }).ok,
    ).toBe(false);
    expect(validateDaemonToWorkerFrame({ ...frame, direction: "worker_to_daemon" }).ok).toBe(false);
    expect(
      validateDaemonToWorkerFrame({
        ...down,
        type: "ui_state_sync",
        state: { editorText: "", toolsExpanded: false, revision: 0 },
      }).ok,
    ).toBe(true);
    expect(
      validateDaemonToWorkerFrame({
        ...down,
        type: "ui_state_sync",
        state: { editorText: "", toolsExpanded: false, revision: -1 },
      }).ok,
    ).toBe(false);
  });
});

const sessionCommands = [
  { type: "send_prompt", text: "提问" },
  { type: "steer", text: "插话" },
  { type: "follow_up", text: "追问" },
  {
    type: "deliver_scheduled_prompt",
    scheduledPromptId: "schedule",
    deliveryEpoch: 1,
    text: "提醒",
  },
  { type: "abort" },
] as const satisfies readonly SessionCommand[];

describe("派发命令权限", () => {
  it.each(sessionCommands)("对 $type 强制使用固定的副作用标记", (command) => {
    const expected = command.type !== "abort";
    const frame = {
      ...down,
      ...identity,
      type: "session_command",
      operationKind: { type: command.type, hasSideEffect: expected },
      command,
    };
    expect(isSideEffectSessionCommand(command)).toBe(expected);
    expect(validateDaemonToWorkerFrame(frame).ok).toBe(true);
    expect(
      validateDaemonToWorkerFrame({
        ...frame,
        operationKind: { ...frame.operationKind, hasSideEffect: !expected },
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });

  it.each([
    { type: "fork", entryId: "start" },
    { type: "rewind", entryId: "start", restoreFiles: false },
    { type: "switch_branch", entryId: "start" },
  ])("Worker 拒绝尚未开放的 $type", (command) => {
    expect(
      validateDaemonToWorkerFrame({ ...down, ...identity, type: "session_command", command }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });

  it("未知操作默认只阻止本会话同一操作重派；可选阻止整个会话，但允许中止", () => {
    const unresolved = {
      ...identity,
      status: "outcome_unknown",
      autoRetryForbidden: true,
      reason: "断连",
    } satisfies OperationLedgerRecord;
    const otherSession = { ...unresolved, sessionId: "other" };
    const pendingUnknown = [
      unresolved,
      otherSession,
      { ...unresolved, operationId: "also-pending" },
      { ...identity, operationId: "done", status: "completed" },
    ] as const satisfies readonly OperationLedgerRecord[];
    const input = {
      sessionId: identity.sessionId,
      operationId: identity.operationId,
      command: { type: "send_prompt", text: "提问" },
      pendingUnknown,
    } as const;
    const allowed = { allowed: true, blockingOperationIds: [] };
    expect(canRedispatchCommand({ ...input, pendingUnknown: [otherSession] })).toEqual(allowed);
    expect(
      canRedispatchCommand({
        ...input,
        pendingUnknown: [otherSession],
        blockWholeSessionOnUnknown: true,
      }),
    ).toEqual(allowed);
    expect(canRedispatchCommand(input)).toEqual({
      allowed: false,
      blockingOperationIds: [identity.operationId],
    });
    expect(canRedispatchCommand({ ...input, operationId: "new" })).toEqual(allowed);
    expect(canRedispatchCommand({ ...input, operationId: "done" })).toEqual(allowed);
    expect(
      canRedispatchCommand({ ...input, operationId: "new", blockWholeSessionOnUnknown: true }),
    ).toEqual({ allowed: false, blockingOperationIds: [identity.operationId, "also-pending"] });
    expect(
      canRedispatchCommand({
        ...input,
        command: { type: "abort" },
        blockWholeSessionOnUnknown: true,
      }),
    ).toEqual(allowed);
  });
});

describe("工件引用与最终 JSON 预算", () => {
  it("固定开放的线上字节预算", () => {
    expect(ARTIFACT_SPILL_THRESHOLD_BYTES).toBe(262144);
    expect(IPC_MAX_TOOL_SPILLED_FRAME_BYTES).toBe(4096);
    expect(IPC_MAX_CONTROL_FRAME_BYTES).toBe(65536);
  });

  it.each(["tool_execution_end", "tool_execution_update"] as const)(
    "%s 外置结果在两种信封中分别允许 4096 字节，拒绝 4097 字节",
    (type) => {
      function event(preview: string): ProjectedSessionEvent {
        const fields = {
          toolCallId: "call",
          toolName: "tool",
          artifacts: [ref("content", 300_000, preview)],
        };
        return type === "tool_execution_end" ? { ...fields, type } : { ...fields, type, args: {} };
      }
      const buildWorker = (preview: string) => eventFrame(event(preview));
      const buildUi = (preview: string) => ({
        sessionId: lease.sessionId,
        eventCursor: 0,
        emittedAt: "2026-12-14T00:00:00.000Z",
        payload: { type: "session_event", event: event(preview) },
      });
      for (const [build, validate] of [
        [buildWorker, validateWorkerToDaemonFrame],
        [buildUi, validateUiEventEnvelope],
      ] as const) {
        const overhead = Buffer.byteLength(JSON.stringify(build("中")));
        const preview = `中${"x".repeat(4096 - overhead)}`;
        const edge = build(preview);
        const overflow = build(`${preview}x`);
        expect(Buffer.byteLength(JSON.stringify(edge))).toBe(4096);
        expect(Buffer.byteLength(JSON.stringify(overflow))).toBe(4097);
        expect(validate(edge).ok).toBe(true);
        expect(validate(overflow)).toMatchObject({ ok: false, error: { code: "frame_too_large" } });
      }
    },
  );

  it.each(["tool_execution_end", "tool_execution_update"] as const)(
    "%s 拒收非结果通道以及重复通道",
    (type) => {
      const event = {
        type,
        toolCallId: "call",
        toolName: "tool",
        ...(type === "tool_execution_update" ? { args: {} } : {}),
      };
      expect(
        validateProjectedSessionEvent({
          ...event,
          artifacts: [ref("content", 8), ref("details", 9)],
        }).ok,
      ).toBe(true);
      for (const artifacts of [
        [ref("queue_payload", 8)],
        [ref("content", 8), { ...ref("content", 9), artifactId: "other" }],
        [ref("details", 8), { ...ref("details", 9), artifactId: "other" }],
      ]) {
        expect(validateProjectedSessionEvent({ ...event, artifacts })).toMatchObject({
          ok: false,
          error: { code: "invalid_payload" },
        });
      }
    },
  );
  it("不拆 UTF-16 代理对并按 UTF-8 字节裁剪", () => {
    expect(truncateUtf8Safe("中😀后", 6)).toBe("中");
    expect(truncateUtf8Safe("中😀后", 7)).toBe("中😀");
    const build = (previewText: string) => ({ previewText });
    const overhead = measureJsonUtf8Bytes(build(""));
    expect(trimPreviewToJsonFrameBudget(build, "😀后", overhead + 3)).toBe("");
    expect(trimPreviewToJsonFrameBudget(build, "😀后", overhead + 4)).toBe("😀");
    expect(() => trimPreviewToJsonFrameBudget(build, "😀后", overhead - 1)).toThrow(
      "空预览帧已超过字节预算",
    );
  });

  it("双 30 MiB 落盘后残余 40,037 B 正文也遵守 4 KiB 整帧预算", () => {
    const residuum = "a".repeat(40_037);
    const contentBytes = 31_457_280;
    const detailsBytes = 31_457_280;
    const build = (previewText: string) =>
      eventFrame({
        type: "tool_execution_end",
        toolCallId: "call",
        toolName: "tool",
        result: { content: previewText },
        artifacts: [ref("content", contentBytes), ref("details", detailsBytes, "详情已外置")],
      });
    expect(validateWireFrameBudget(build(residuum))).toMatchObject({
      ok: false,
      error: { code: "frame_too_large" },
    });
    const preview = trimPreviewToJsonFrameBudget(build, residuum, 4096);
    const frame = build(preview);
    expect(validateWorkerToDaemonFrame(frame).ok).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(frame))).toBe(4096);
    expect(frame.event).toMatchObject({
      artifacts: [
        { channel: "content", byteLength: 31_457_280 },
        { channel: "details", byteLength: 31_457_280 },
      ],
    });
  });

  it("1536 个控制字符按 JSON 转义膨胀精确裁剪", () => {
    const controls = "\u0000".repeat(1536);
    const build = (previewText: string) =>
      eventFrame({
        type: "tool_execution_end",
        toolCallId: "call",
        toolName: "tool",
        artifacts: [ref("content", 31_457_280, previewText)],
      });
    expect(measureJsonUtf8Bytes(build(controls)) - measureJsonUtf8Bytes(build(""))).toBe(1536 * 6);
    expect(validateWireFrameBudget(build(controls)).ok).toBe(false);
    const preview = trimPreviewToJsonFrameBudget(build, controls, 4096);
    expect(preview.length).toBe(
      Math.floor((4096 - Buffer.byteLength(JSON.stringify(build("")))) / 6),
    );
    expect(validateWorkerToDaemonFrame(build(preview)).ok).toBe(true);
    expect(validateWireFrameBudget(build(`${preview}\u0000`)).ok).toBe(false);
  });

  it("队列、长回复、消息集、图片与审批详情可外置且维持连续序号", () => {
    const queued = "q".repeat(5 * 1024);
    const oversized = "中".repeat(25 * 1024);
    const oversizedBytes = measureUtf8Bytes(oversized);
    const queueLength = 16;
    const deltas = {
      type: "message_update",
      messageId: "m",
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: oversized },
    } as const;
    expect(validateWireFrameBudget(eventFrame(deltas)).ok).toBe(false);
    expect(
      validateWireFrameBudget(
        eventFrame({
          type: "queue_update",
          steering: Array<string>(queueLength).fill(queued),
          followUp: [],
          liveSteered: 1,
        }),
      ).ok,
    ).toBe(false);
    const oversizedApproval = {
      ...up,
      seq: 5,
      type: "extension_ui_request",
      request: {
        ...lease,
        primitive: "approve",
        requestId: "req",
        prompt: { full: oversized, compact: "审批" },
      },
    } as const;
    expect(validateWireFrameBudget(oversizedApproval).ok).toBe(false);

    const frames: readonly WorkerToDaemonFrame[] = [
      eventFrame({ type: "queue_update", steering: [queued], followUp: [], liveSteered: 1 }, 0),
      eventFrame(
        {
          type: "queue_update",
          steering: ["排队提示"],
          followUp: [],
          liveSteered: 1,
          payloadRef: ref("queue_payload", queueLength * 5120),
        },
        1,
      ),
      eventFrame(
        {
          ...deltas,
          assistantMessageEvent: {
            ...deltas.assistantMessageEvent,
            delta: "预览",
            payloadRef: ref("message_payload", oversizedBytes),
          },
        },
        2,
      ),
      eventFrame({ type: "agent_end", messagesRef: ref("message_payload", oversizedBytes) }, 3),
      eventFrame(
        {
          type: "message_update",
          messageId: "m",
          assistantMessageEvent: {
            type: "image_end",
            contentIndex: 1,
            imageRef: ref("image_payload", oversizedBytes),
          },
        },
        4,
      ),
      {
        ...oversizedApproval,
        request: {
          ...oversizedApproval.request,
          prompt: { full: "详情已外置", compact: "审批" },
          promptRef: ref("ui_prompt", oversizedBytes),
        },
      },
    ];
    let tracker = unwrap(SequenceTracker.empty().registerLease(lease));
    for (const frame of frames) {
      expect(unwrap(validateWireFrameBudget(frame))).toBeLessThanOrEqual(65536);
      const validated = unwrap(validateWorkerToDaemonFrame(frame));
      tracker = unwrap(tracker.accept(validated));
    }
    expect(tracker.accept({ ...up, seq: 6 }).ok).toBe(true);
  });

  it("拒绝无效工件引用和不能编码的帧", () => {
    const artifact = ref("content", 2);
    expect(validateArtifactRef(artifact).ok).toBe(true);
    for (const patch of [
      { byteLength: 0 },
      { sha256: "A".repeat(64) },
      { sha256: "a".repeat(63) },
      { channel: "unknown" },
      { previewText: 1 },
    ]) {
      expect(validateArtifactRef({ ...artifact, ...patch }).ok).toBe(false);
    }
    const frame = { self: {} };
    frame.self = frame;
    expect(validateWireFrameBudget(frame)).toMatchObject({
      ok: false,
      error: { code: "invalid_payload" },
    });
  });
});

describe("失联裁决与会话隔离", () => {
  it("派发后回执前失联，副作用裁决为未知且只读操作取消", () => {
    const write = { ...identity, status: "dispatched" } satisfies OperationLedgerRecord;
    const read = {
      ...write,
      operationId: "read",
      operationKind: { type: "read", hasSideEffect: false },
    };
    const done = { ...write, operationId: "done", status: "completed" } as const;
    const [unknown, cancelled, unchanged] = adjudicateDisconnectOutcomes(
      [write, read, done],
      "Worker 意外断连",
    );
    expect(unknown).toMatchObject({
      operationId: "op",
      status: "outcome_unknown",
      reason: "Worker 意外断连",
      autoRetryForbidden: true,
    });
    expect(cancelled).toMatchObject({ operationId: "read", status: "cancelled" });
    expect(unchanged).toBe(done);
    expect(write.status).toBe("dispatched");
    const checked = unwrap(validateOperationLedgerRecord(unknown));
    const late = {
      operationId: "op",
      sessionId: lease.sessionId,
      leaseEpoch: lease.leaseEpoch,
      status: "completed",
    } as const;
    expect(reconcileLateOutcome(checked, late)).toEqual({
      ok: true,
      value: { existing: unknown, lateReceipt: late, requiresManualConfirmation: true },
    });
    for (const mismatch of [{ operationId: "other" }, { sessionId: "other" }, { leaseEpoch: 2 }]) {
      expect(reconcileLateOutcome(checked, { ...late, ...mismatch }).ok).toBe(false);
    }
    expect(checked.status).toBe("outcome_unknown");
    for (const invalid of [
      { operationId: undefined },
      { targetSummary: "" },
      { reason: undefined },
      { autoRetryForbidden: false },
    ]) {
      expect(validateOperationLedgerRecord({ ...checked, ...invalid }).ok).toBe(false);
    }
  });

  const states = ["cold", "starting", "hot", "draining"] as const;
  function snapshot(state: WorkerLifecycleState): WorkerLifecycleSnapshot {
    return {
      state,
      exitConfirmed: state === "cold",
      lockReleased: state === "cold",
      isolationState: "normal",
      pinReasons: [],
    };
  }

  it("验证四态迁移全矩阵", () => {
    const allowed = {
      cold: ["starting"],
      starting: ["hot", "draining"],
      hot: ["draining"],
      draining: ["cold"],
    };
    for (const from of states)
      for (const to of states) {
        const result = validateWorkerTransition(snapshot(from), snapshot(to));
        expect(result.ok, `${from} → ${to}`).toBe(allowed[from].includes(to));
      }
  });

  const expectedPinReasons = [
    "streaming",
    "queued_input",
    "active_subagent",
    "parked_subagent",
    "active_async_job",
    "awaiting_human_ui",
    "paused_session",
    "active_loop_controller",
    "retry_backoff",
    "ephemeral_state",
  ] as const satisfies readonly WorkerPinReason[];

  it("只公开约定的固定回收阻止原因", () => {
    expect(WORKER_PIN_REASONS).toEqual(expectedPinReasons);
  });

  it.each(expectedPinReasons)("%s 阻止空闲回收但不阻止强制回收", (pin) => {
    const hot = { ...snapshot("hot"), pinReasons: [pin] };
    expect(validateWorkerTransition(hot, snapshot("draining"))).toMatchObject({
      ok: false,
      error: { code: "worker_pinned" },
    });
    expect(validateWorkerTransition(hot, snapshot("draining"), "forced")).toMatchObject({
      ok: true,
      value: { isolationState: "readonly_quarantined" },
    });
  });

  it("异常退出及清理失败后必须隔离，退出和写锁均确认后才可转冷", () => {
    const draining = unwrap(
      validateWorkerTransition(snapshot("hot"), snapshot("draining"), "crash"),
    );
    expect(draining.isolationState).toBe("readonly_quarantined");
    for (const [exitConfirmed, lockReleased] of [
      [false, false],
      [false, true],
      [true, false],
    ] as const) {
      expect(
        validateWorkerTransition(draining, { ...snapshot("cold"), exitConfirmed, lockReleased }),
      ).toMatchObject({
        ok: false,
        error: { snapshot: { state: "draining", isolationState: "readonly_quarantined" } },
      });
    }
    expect(validateWorkerTransition(draining, snapshot("cold"), "dispose_failed").ok).toBe(false);
    expect(validateWorkerTransition(draining, snapshot("cold"))).toEqual({
      ok: true,
      value: snapshot("cold"),
    });
  });

  it("导入边界及更早记录不能还原文件，导入和分叉的继承定时任务默认停用", () => {
    const base = {
      sessionId: "gui",
      canonicalCwd: "D:/project",
      encodedDirName: "--D-project--",
      modelId: null,
      inheritedSchedulesPolicy: "disabled_until_reconfirmed",
    } as const;
    const imported = {
      ...base,
      sourceKind: "imported_from_tui",
      importBoundaryEntryId: "boundary",
    } satisfies GuiSessionMeta;
    const forked = { ...base, sourceKind: "forked_from_gui" } satisfies GuiSessionMeta;
    expect(validateGuiSessionMeta(imported).ok).toBe(true);
    for (const invalid of [
      { importBoundaryEntryId: undefined },
      { canonicalCwd: undefined },
      { encodedDirName: "" },
      { modelId: undefined },
      { schedulesReconfirmedAt: true },
    ]) {
      expect(validateGuiSessionMeta({ ...imported, ...invalid }).ok).toBe(false);
    }
    expect(
      checkFileRestoreEligibility({
        atOrBeforeImportBoundary: true,
        hasSnapshot: true,
        isolationState: "normal",
      }),
    ).toEqual({ allowed: false, reason: "pre_import_no_snapshot" });
    expect(
      checkFileRestoreEligibility({
        atOrBeforeImportBoundary: false,
        hasSnapshot: false,
        isolationState: "normal",
      }),
    ).toEqual({ allowed: false, reason: "missing_snapshot" });
    expect(
      checkFileRestoreEligibility({
        atOrBeforeImportBoundary: false,
        hasSnapshot: true,
        isolationState: "readonly_quarantined",
      }),
    ).toEqual({ allowed: false, reason: "session_readonly_quarantined" });
    expect(
      checkFileRestoreEligibility({
        atOrBeforeImportBoundary: false,
        hasSnapshot: true,
        isolationState: "normal",
      }),
    ).toEqual({ allowed: true });
    for (const meta of [imported, forked]) {
      expect(shouldAutoActivateInheritedSchedules(meta)).toBe(false);
      expect(shouldAutoActivateInheritedSchedules({ ...meta, schedulesReconfirmedAt: null })).toBe(
        false,
      );
      for (const schedulesReconfirmedAt of [
        "false",
        "2026-12-14",
        "2026-13-14T15:30:00Z",
        "2026-02-29T00:00:00Z",
        "2026-02-30T00:00:00Z",
        "2024-02-30T00:00:00+08:00",
        "2100-02-29T23:00:00-03:00",
        "2026-04-31T12:00:00Z",
      ]) {
        const invalid = { ...meta, schedulesReconfirmedAt };
        expect(validateGuiSessionMeta(invalid)).toMatchObject({
          ok: false,
          error: { code: "invalid_payload" },
        });
        expect(shouldAutoActivateInheritedSchedules(invalid)).toBe(false);
      }
      for (const schedulesReconfirmedAt of [
        "2026-12-14T15:30:00Z",
        "2026-12-14T15:30:00.5+08:00",
        "2024-02-29T00:00:00+08:00",
        "2000-02-29T23:59:59-03:00",
      ]) {
        const confirmed = { ...meta, schedulesReconfirmedAt };
        const reloaded = unwrap(validateGuiSessionMeta(JSON.parse(JSON.stringify(confirmed))));
        expect(shouldAutoActivateInheritedSchedules(reloaded)).toBe(true);
      }
    }
    expect(shouldAutoActivateInheritedSchedules({ ...base, sourceKind: "gui_native" })).toBe(true);
  });
});
