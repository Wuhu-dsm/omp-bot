import { expect, it } from "vitest";
import { validateManagedDown, validateManagedUp, validateUiCommandEnvelope } from "../index.js";

const lease = {
  sessionId: "s",
  leaseEpoch: 1,
  workerInstanceId: "w",
  seq: 0,
  direction: "daemon_to_worker",
};
const session = {
  sessionId: "s",
  cwd: "/w",
  agentDir: "/a",
  guiRoot: "/g",
  artifactDir: "/p",
  modelId: null,
  sessionFile: null,
};

it("启动授权必须与首帧租约匹配，通知不夹带定时正文", () => {
  const start = { ...lease, type: "initialize", session };
  expect(validateManagedDown(start).ok).toBe(true);
  expect(validateManagedDown({ ...start, seq: 2 }).ok).toBe(false);
  expect(validateManagedDown({ ...start, session: { ...session, sessionId: "t" } }).ok).toBe(false);
  const notice = { ...lease, direction: "worker_to_daemon", type: "schedules_changed" };
  expect(validateManagedUp(notice).ok).toBe(true);
  expect(validateManagedUp({ ...notice, text: "不得传出" }).ok).toBe(false);
});

it.each([
  { type: "add_schedule", text: "检查", dueAt: 10 },
  { type: "cancel_schedule", scheduledPromptId: "1" },
  { type: "clear_delivered", scheduledPromptId: "1" },
])("只有控制面可派发有副作用的 $type", (command) => {
  const frame = {
    ...lease,
    seq: 1,
    type: "schedule_mutation",
    command,
    operationKind: { type: command.type, hasSideEffect: true },
    operationId: "o",
    clientRequestId: "r",
    targetSummary: "定时",
  };
  expect(validateManagedDown(frame).ok).toBe(true);
  expect(
    validateManagedDown({
      ...frame,
      operationKind: { ...frame.operationKind, hasSideEffect: false },
    }).ok,
  ).toBe(false);
  expect(
    validateManagedDown({ ...frame, command: { ...command, text: "大".repeat(30000) } }).ok,
  ).toBe(false);
  expect(validateUiCommandEnvelope({ command, clientRequestId: "r", sessionId: "s" }).ok).toBe(
    false,
  );
});
