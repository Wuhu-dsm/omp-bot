/** 宿主测试仅启动隔离的受管 Bun，不加载共享配置或 SDK。 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const exec = promisify(execFile);
const probe = fileURLToPath(new URL("./guarded-native.bun.ts", import.meta.url));

it.skipIf(process.platform !== "win32" || process.arch !== "x64")(
  "受管文件操作在实际 NTFS 上拒绝物理别名、并发与越界",
  async () => {
    const { cwd, env, cleanup } = createSandbox();
    try {
      const options = { cwd, env, timeout: 6000 };
      await exec(managedBun(), ["test", "--no-install", "--no-env-file", probe], options);
      await exec(managedBun(), ["test", "--no-install", "--no-env-file", probe], {
        ...options,
        env: { ...env, OMP_TEST_GUARD_UNSUPPORTED: "1" },
      });
    } finally {
      cleanup();
    }
  },
  8000,
);
