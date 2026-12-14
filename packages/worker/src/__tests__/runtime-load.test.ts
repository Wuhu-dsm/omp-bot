import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

it("在任意工作目录按锁定声明加载原生 SDK，并在退出后立即释放句柄", () => {
  const { cwd, env, args, cleanup } = createSandbox();
  try {
    const output = execFileSync(managedBun(), [...args, join(import.meta.dirname, "load-sdk.ts")], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 25_000,
    });
    expect(JSON.parse(output).bucket).toBe(join(cwd, "gui", "-tmp"));
  } finally {
    cleanup();
  }
});
