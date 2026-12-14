// 独立假 Worker 仅发协议测试帧，不导入 SDK 或访问个人配置。
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin });
let identity;
let mode;
let seq = 0;

function frame(type, payload = {}) {
  return `${JSON.stringify({ ...identity, direction: "worker_to_daemon", seq: seq++, type, ...payload })}\n`;
}

function ready(session) {
  identity = {
    sessionId: session.sessionId,
    leaseEpoch: session.leaseEpoch,
    workerInstanceId: session.workerInstanceId,
  };
  mode = session.session.modelId;
  const { agentDir, cwd } = session.session;
  const overrides = [
    "BUN_OPTIONS",
    "NODE_OPTIONS",
    "NODE_PATH",
    "OMP_PROFILE",
    "PI_PROFILE",
    "PI_CONFIG_DIR",
    "PI_NATIVES_DIR",
  ];
  if (
    mode === "fixture/reject" ||
    resolve(process.cwd()) !== resolve(cwd) ||
    process.env.PI_CODING_AGENT_DIR !== agentDir ||
    overrides.some((key) => process.env[key] !== undefined)
  ) {
    process.stdout.write(frame("startup_failed", { code: "incompatible_session_readonly" }), () =>
      process.exit(0),
    );
    return;
  }
  process.stdout.write(frame("ready", { sessionFile: join(cwd, "fake.jsonl"), modelId: mode }));
}

function command(input) {
  if (input.command.text === "hold") {
    process.stdout.write(
      frame("worker_state", {
        snapshot: {
          state: "cold",
          exitConfirmed: true,
          lockReleased: true,
          isolationState: "normal",
          pinReasons: ["streaming"],
        },
      }),
    );
    return;
  }
  const outcome = {
    sessionId: identity.sessionId,
    leaseEpoch: identity.leaseEpoch,
    operationId: input.operationId,
    status: "completed",
  };
  if (input.command.text === "hold-open") {
    // 即使父管道关闭仍在短时间内存活，供测试实际退出证明。
    setTimeout(() => process.exit(0), 2500);
    process.stdout.write("invalid\n");
    return;
  }
  if (input.command.text === "callback-failure") {
    process.stdout.write(frame("schedules_changed") + frame("operation_outcome", { outcome }));
  }
  if (input.command.text === "late") {
    // 失联之后，同一物理管道仍可排空；中间夹入越界租约、普通帧和无关回执。
    const invalid = "中".repeat(21846);
    process.stdout.write(
      `${invalid}\n${frame("schedules_changed", { workerInstanceId: "foreign", seq })}`,
    );
    seq--;
    process.stdout.write(
      frame("schedules_changed") +
        frame("operation_outcome", { outcome: { ...outcome, operationId: "not-dispatched" } }) +
        frame("operation_outcome", { outcome }),
    );
  }
}

lines.on("line", (line) => {
  const input = JSON.parse(line);
  switch (input.type) {
    case "initialize":
      ready(input);
      break;
    case "session_command":
      command(input);
      break;
    case "drain_request":
      process.exit(mode === "fixture/dispose-fails" ? 71 : 0);
      break;
  }
});
