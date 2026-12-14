/** 使用真实端口、WAL、进程管道和 SDK 原生日志；只有模型传输在隔离 Worker 中替换。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { ControlPlane } from "../control.js";
import { approveOnce } from "./approval-streams.js";

const root = process.env.USERPROFILE;
const bun = process.env.OMP_BOT_BUN;
assert(bun && root && root === process.env.HOME && process.env.NODE_ENV === "test");
const cwd = join(root, "project");
const dataDir = join(root, "data");
const agentDir = join(root, "agent");
mkdirSync(cwd);
mkdirSync(agentDir);
writeFileSync(join(cwd, "sample.txt"), "控制面审批样本。");
writeFileSync(join(agentDir, "config.yml"), "tools:\n  approval:\n    read: prompt\n");
const redirect = join(cwd, "untrusted-native").replaceAll("\\\\", "/");
writeFileSync(
  join(cwd, ".env"),
  `OMP_BOT_PROJECT_INJECTION=unexpected\nPI_NATIVES_DIR=${redirect}\nOMP_PROFILE=shadow\n`,
);
const options = {
  dataDir,
  agentDir,
  bun,
  entry: resolve("packages/worker/src/__tests__/interrupted-worker.ts"),
};
let plane = new ControlPlane(options);
const id = plane.register(cwd);
const db = new DatabaseSync(join(dataDir, "omp-bot.sqlite"), { readOnly: true });
const states = db.prepare(
  "SELECT kind, scheduled_prompt_id AS target, status, lease_epoch AS epoch FROM runtime_operations WHERE session_id=? ORDER BY rowid",
);
const records = () => states.all(id);
async function until(condition: () => boolean) {
  const deadline = performance.now() + 20_000;
  while (!condition()) {
    if (performance.now() > deadline)
      assert.fail(
        JSON.stringify({
          operations: records(),
          snapshot: plane.snapshot(id),
          workers: plane.activeWorkers,
        }),
      );
    await delay(40);
  }
}
async function submit() {
  const server = await plane.listen();
  const requestId = randomUUID();
  // 界面命令仍在 64 KiB 内，补充租约和操作身份之后必须转入工件。
  const text = "a".repeat(65300);
  const body = JSON.stringify({
    sessionId: id,
    clientRequestId: requestId,
    command: { type: "send_prompt", text },
  });
  const send = () =>
    fetch(`${server.origin}/commands`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: server.origin,
        Authorization: `Bearer ${server.token}`,
      },
      body,
    });
  try {
    const first = await send();
    assert.equal(first.status, 200, await first.text());
    const duplicate = await send();
    assert.equal(duplicate.ok, false);
    assert.match(await duplicate.text(), /duplicate_client_request/);
    await until(() => records()[0]?.status !== "dispatched");
    assert.equal(
      records()[0]?.status,
      "completed",
      JSON.stringify({ records: records(), snapshot: plane.snapshot(id) }),
    );
    assert.ok(JSON.stringify(plane.history(id)).includes(text), "超限正文应逐字还原");
    assert.equal(records().length, 1);
  } finally {
    await server.close();
  }
}
async function schedule(text: string, dueAt: number) {
  const result = await plane.schedule(id, randomUUID(), { type: "add_schedule", text, dueAt });
  assert.equal(result.status, "completed");
}
async function exercise() {
  assert.throws(() => new ControlPlane(options));
  assert.deepEqual(plane.history(id).entries, []);
  assert.deepEqual(plane.turnDiffs(id, "cold"), []);
  assert.equal(plane.activeWorkers, 0);
  await submit();
  assert.equal(existsSync(redirect), false);
  await approveOnce(plane, id);
  await schedule("等待后取消", Date.now() + 120_000);
  assert.equal(records()[0]?.epoch, records().at(-1)?.epoch, "新增定时复用热租约");
  await until(() => plane.activeWorkers === 0);
  assert.ok(plane.history(id).entries.some((entry) => entry.type === "message"));
  assert.equal(plane.activeWorkers, 0);
  const cancel = await plane.schedule(id, randomUUID(), {
    type: "cancel_schedule",
    scheduledPromptId: "1",
  });
  assert.equal(cancel.status, "completed");
  const due = Date.now() + 1800;
  for (const text of ["第一条正常投递", "第二条投递中断", "第三条继续执行"])
    await schedule(text, due);
  await plane.close();
  plane = new ControlPlane(options);
  const deliveries = () => records().filter((row) => row.kind === "deliver_scheduled_prompt");
  // 定时投递先到：热租约正在处理第一条实际 SDK 请求，期间插话、追问均不消费请求。
  await until(() => existsSync(join(cwd, "entered")));
  try {
    for (const type of ["steer", "follow_up"] as const) {
      await assert.rejects(
        plane.execute({
          sessionId: id,
          clientRequestId: randomUUID(),
          command: { type, text: "不可抢占" },
        }),
        { code: "lease_conflict", retryable: true },
      );
    }
  } finally {
    writeFileSync(join(cwd, "release"), "");
  }
  await until(
    () =>
      deliveries().length === 3 &&
      records().filter((row) => row.kind === "clear_delivered" && row.status === "completed")
        .length === 2 &&
      plane.activeWorkers === 0,
  );
  assert.deepEqual(
    deliveries().map((row) => [row.target, row.status]),
    [
      [2, "completed"],
      [3, "outcome_unknown"],
      [4, "completed"],
    ],
  );
  const unknown = plane.snapshot(id).pendingOutcomeUnknown;
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0]?.autoRetryForbidden, true);
  await plane.close();
  plane = new ControlPlane(options);
  assert.equal(plane.activeWorkers, 0);
  assert.deepEqual(plane.snapshot(id).pendingOutcomeUnknown, unknown);
  assert.equal(deliveries().length, 3);
  assert.match(JSON.stringify(plane.history(id)), /第三条继续执行/);
  // 用户输入先到：跨过一次调度周期，确认没有提前落下不可重试的投递意图。
  unlinkSync(join(cwd, "entered"));
  unlinkSync(join(cwd, "release"));
  await schedule("必须等插话完成", Date.now() + 500);
  for (const type of ["steer", "follow_up"] as const) {
    await assert.rejects(
      plane.execute({
        sessionId: id,
        clientRequestId: randomUUID(),
        command: { type, text: "不能在空闲热租约执行" },
      }),
      { code: "lease_conflict" },
    );
  }
  await plane.execute({
    sessionId: id,
    clientRequestId: randomUUID(),
    command: { type: "send_prompt", text: "插话占用槽位" },
  });
  await until(() => existsSync(join(cwd, "entered")));
  try {
    await plane.execute({
      sessionId: id,
      clientRequestId: randomUUID(),
      command: { type: "steer", text: "在原回合内插话" },
    });
    await delay(1600);
    assert.equal(deliveries().length, 3);
  } finally {
    writeFileSync(join(cwd, "release"), "");
  }
  await until(() => deliveries().length === 4 && plane.activeWorkers === 0);
  assert.equal(deliveries()[3]?.status, "completed");
  writeFileSync(join(cwd, "break-storage"), "");
  await plane.execute({
    sessionId: id,
    clientRequestId: randomUUID(),
    command: { type: "send_prompt", text: "中".repeat(30000) },
  });
  await until(() => plane.activeWorkers === 0);
  assert.ok(existsSync(join(dataDir, "artifacts", `${id}-unavailable`)));
  assert.equal(records().at(-1)?.status, "outcome_unknown", "SDK 吞掉订阅异常时也不得回成功");
}
try {
  await exercise();
} finally {
  db.close();
  await plane.close();
}
