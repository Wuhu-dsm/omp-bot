import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const probe = fileURLToPath(new URL("./sdk-probe.ts", import.meta.url));

test.each([
  ["workspace-live", "实时采纳未落节点拒写，真实投递后绑定正确轮次"],
  ["workspace-break", "宽松策略仍逐次批准，外写断链与许可内替换不落笔"],
  ["workspace-child", "可用异模预设不改变子模型、审批、父轮次或后续父分支"],
  ["workspace-auto", "自动等级已按父轮选为高时，合成委托不会退回模型默认等级"],
  ["workspace-inherit", "历史显式继承不指定等级，子任务不得重选模型默认等级"],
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
