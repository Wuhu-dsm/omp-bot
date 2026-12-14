import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

it("受管搜索助手用真实租约卡翻页、筛选、选择，防止迟到答复和超预算帧", () => {
  const { cwd, env, args, cleanup } = createSandbox();
  try {
    execFileSync(managedBun(), [...args, join(import.meta.dirname, "search-select-bun.ts")], {
      cwd,
      env,
      timeout: 5_000,
    });
  } finally {
    cleanup();
  }
});
