/** 在受管 Bun 中运行预检，Vitest 进程本身不加载 SQLite 或 SDK。 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

it.each([
  ["配置、工程和缓存兼容矩阵保持原目录不变", "preflight-matrix.ts"],
  ["原生 SDK 生成的 agentDir 可通过，变更版本或坏页则只读拒绝", "preflight-native.ts"],
])(
  "%s",
  (_title, file) => {
    const { cwd, env, args, cleanup } = createSandbox();
    try {
      execFileSync(managedBun(), [...args, join(import.meta.dirname, file)], {
        cwd,
        env,
        timeout: 12_000,
      });
    } finally {
      cleanup();
    }
  },
  15_000,
);
