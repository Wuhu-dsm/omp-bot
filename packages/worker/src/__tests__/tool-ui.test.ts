import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

function probe(file: string): void {
  const { cwd, env, args, cleanup } = createSandbox();
  try {
    execFileSync(managedBun(), [...args, join(import.meta.dirname, file)], {
      cwd,
      env,
      timeout: 10_000,
    });
  } finally {
    cleanup();
  }
}

it("在隔离 Bun 中保持八类卡片语义并拒绝过期、越权及损毁的审批", () => {
  probe("tool-ui-probe.ts");
});

it("真实原生 ask 拒绝整张含密码表单，手动和超时均不能污染会话历史", () => {
  probe("tool-ui-form-probe.ts");
});
