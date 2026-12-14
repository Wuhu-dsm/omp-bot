import { expect, it } from "vitest";
import { isDesktopRequest, isHostCall } from "../index.js";

const identity = { sessionId: "s", operationId: "o" };
const approval = {
  sessionId: "s",
  leaseEpoch: 1,
  workerInstanceId: "w",
  requestId: "r",
  primitive: "approve",
};
function call(command: object) {
  return { type: "command", envelope: { clientRequestId: "c", sessionId: "s", command } };
}

it("目录授权、核对决定、关停和真实投递不能从渲染器发起", () => {
  const decision = { type: "decide", ...identity, decision: "keep_unknown" };
  expect(isHostCall({ id: 5, request: decision })).toBe(true);
  expect(isDesktopRequest({ type: "review", ...identity })).toBe(true);
  for (const value of [
    decision,
    { ...decision, type: "review" },
    { type: "pick", cwd: "/x" },
    { type: "authorize", cwd: "/x" },
    { type: "shutdown" },
    call({ type: "reconcile_outcome", ...identity, decision: "keep_unknown" }),
    call({
      type: "deliver_scheduled_prompt",
      scheduledPromptId: "1",
      deliveryEpoch: 2,
      text: "提示",
    }),
  ])
    expect(isDesktopRequest(value)).toBe(false);
});

it("沙箱只能一次审批，拒绝跨会话与超限转发", () => {
  const respond = (answer: unknown, sessionId = "s") =>
    call({
      type: "respond_ui",
      requestId: "r",
      response: { ...approval, sessionId, result: { kind: "submit", answer } },
    });
  expect(isDesktopRequest(respond("once"))).toBe(true);
  expect(isDesktopRequest(respond("deny"))).toBe(true);
  expect(isDesktopRequest(respond("session"))).toBe(false);
  expect(isDesktopRequest(respond({ grant: "folder", always: true }))).toBe(false);
  expect(isDesktopRequest(respond("once", "other"))).toBe(false);
  expect(isDesktopRequest(call({ type: "steer", text: "中".repeat(22000) }))).toBe(false);
  expect(isDesktopRequest({ ...call({ type: "abort" }), confirmed: ["s"] })).toBe(false);
});
