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

it("文件许可只标识写操作，作者、相对目标及轮次不可由许可帧改写", () => {
  const writeId = "24311ea4-f894-464a-a20b-f823faef1113";
  const permit = { ...lease, seq: 2, type: "file_permit", writeId };
  expect(validateManagedDown(permit).ok).toBe(true);
  expect(validateManagedDown({ ...permit, path: "a" }).ok).toBe(false);
  const frame = {
    ...permit,
    direction: "worker_to_daemon",
    type: "file_intent",
    actor: `task:${writeId}`,
    turnId: "turn",
    callId: "call",
    path: "目录/文件",
  };
  expect(validateManagedUp(frame).ok).toBe(true);
  for (const change of [
    { path: "x/../a" },
    { path: "d:/a" },
    { actor: "task:child" },
    { writeId: "none" },
    { turnId: "" },
    { callId: "x".repeat(257) },
    { content: "不应透传" },
  ])
    expect(validateManagedUp({ ...frame, ...change }).ok).toBe(false);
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
