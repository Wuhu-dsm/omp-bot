import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const probe = fileURLToPath(new URL("./sdk-probe.ts", import.meta.url));

test.each([
  ["tools", "原生只读工具、审批、流终态、MCP 和隔离密钥"],
  ["queue", "队列事件、钉住和追问落盘"],
  ["schedules", "定时持久化、准确匹配、抢占中止及严格续接"],
  ["refusal", "定时预检拒绝及传输失败均不能产生成功回执"],
  ["fence", "定时终态后租约丢失不能伪造已落盘回执"],
  ["route", "聚合模型保留上游路由，冷恢复不得退到未钉住的模型"],
])("%s：%s", (scenario) => {
  const sandbox = createSandbox();
  try {
    const result = spawnSync(managedBun(), [...sandbox.args, probe, scenario], {
      cwd: sandbox.cwd,
      env: { ...sandbox.env, NODE_ENV: "test" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      timeout: 12_000,
    });
    expect(result.error?.message, `${result.stderr}\n${result.stdout}`).toBeUndefined();
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
  } finally {
    sandbox.cleanup();
  }
});
