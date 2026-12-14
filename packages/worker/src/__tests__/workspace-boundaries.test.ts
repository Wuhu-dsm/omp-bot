import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const probe = fileURLToPath(new URL("./workspace-boundaries-bun.ts", import.meta.url));

function runBoundary(...scenario: string[]) {
  const sandbox = createSandbox();
  try {
    const result = spawnSync(managedBun(), [...sandbox.args, probe, ...scenario], {
      cwd: sandbox.cwd,
      env: sandbox.env,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      timeout: 12_000,
    });
    expect(result.error?.message, `${result.stderr}\n${result.stdout}`).toBeUndefined();
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
  } finally {
    sandbox.cleanup();
  }
}

test("真实 SDK 不得把父密钥交给委托、写删审批或提示工件，代理不能生成授权", () =>
  runBoundary("secrets"));

test.each([
  ["main", "before"],
  ["main", "approval"],
  ["main", "permit"],
  ["main", "invalid"],
  ["child", "before"],
  ["child", "approval"],
  ["child", "permit"],
  ["child", "invalid"],
])("%s：%s 阶段的撤销或不可核验均不得落笔", runBoundary);
