import type {
  ExtensionUIResponse,
  SessionLeaseIdentity,
  WorkerToDaemonFrame,
} from "@omp-bot/contracts";
import { describe, expect, it } from "vitest";
import { PendingUi } from "../pending-ui.js";

const lease = { sessionId: "one", leaseEpoch: 1, workerInstanceId: "worker-1" };

function open(identity: SessionLeaseIdentity = lease): WorkerToDaemonFrame & {
  type: "extension_ui_request";
} {
  return {
    ...identity,
    direction: "worker_to_daemon",
    seq: 1,
    type: "extension_ui_request",
    request: {
      ...identity,
      requestId: "question",
      primitive: "confirm",
      title: "继续？",
      message: "继续执行",
    },
  };
}

function cancel(identity: SessionLeaseIdentity = lease): WorkerToDaemonFrame {
  return {
    ...identity,
    direction: "worker_to_daemon",
    seq: 2,
    type: "extension_ui_cancel",
    cancel: { ...identity, requestId: "question", reason: "超时" },
  };
}

function answer(identity: SessionLeaseIdentity = lease): ExtensionUIResponse {
  return {
    ...identity,
    requestId: "question",
    primitive: "confirm",
    result: { kind: "submit", confirmed: true },
  };
}

describe("待答交互", () => {
  it("仅匹配活跃原请求才能消费；已取得的验证上下文仍可用于发送", () => {
    const pending = new PendingUi();
    pending.accept(open());
    const context = pending.context("one", "question");
    expect(context.activeUiRequest).toEqual(open().request);
    expect(() => pending.consume("two", answer())).toThrow();
    expect(() =>
      pending.consume("one", answer({ ...lease, workerInstanceId: "forged" })),
    ).toThrow();
    pending.consume("one", answer());
    expect(pending.list("one")).toEqual([]);
    expect(context.consumedRequestIds?.has("question")).toBe(false);
    expect(pending.accept(cancel())).toBe(false);
    expect(pending.context("one", "question").activeUiRequest).toBeUndefined();
    expect(pending.context("one", "question").consumedRequestIds?.has("question")).toBe(true);
    expect(() => pending.consume("one", answer())).toThrow();
    expect(() => pending.accept(open())).toThrow();
  });

  it("撤销后拒绝旧响应和重复撤销；重置不允许旧租约重新开口", () => {
    const pending = new PendingUi();
    const next = { ...lease, leaseEpoch: 2, workerInstanceId: "worker-2" };
    pending.accept(open());
    expect(() => pending.accept(open(next))).toThrow();
    expect(() => pending.accept(cancel(next))).toThrow();
    pending.accept(cancel());
    expect(() => pending.consume("one", answer())).toThrow();
    expect(() => pending.accept(cancel())).toThrow();
    pending.reset("one");
    expect(() => pending.accept(open())).toThrow();
    expect(() =>
      pending.accept(open({ ...next, workerInstanceId: lease.workerInstanceId })),
    ).toThrow();
    pending.accept(open(next));
    expect(() => pending.consume("one", answer())).toThrow();
    pending.consume("one", answer(next));
  });
});
