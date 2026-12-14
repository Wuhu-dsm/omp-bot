/** 在独立的受管 Bun 进程中隔离两种队列的中止与恢复。 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const probe = fileURLToPath(new URL("./queue-compaction-probe.ts", import.meta.url));

test.each([
  ["steer", "插话只在中止后首次投递，并可唤醒同一租约中的下一轮"],
  ["follow_up", "纯追问不自行复跑，用户明确恢复后只投递一次"],
])("续跑压缩中止：%s（%s）", (kind) => {
  const sandbox = createSandbox();
  try {
    const result = spawnSync(managedBun(), [...sandbox.args, probe, kind], {
      cwd: sandbox.cwd,
      env: sandbox.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 12_000,
    });
    const output = `${result.stderr}\n${result.stdout}`;
    expect(result.error?.message, output).toBeUndefined();
    expect(result.status, output).toBe(0);
  } finally {
    sandbox.cleanup();
  }
});
