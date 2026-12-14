/** 使用隔离的受管 Bun 运行 Windows x64 真实存证回归。 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { it } from "vitest";
import { createSandbox, managedBun } from "./managed-bun.js";

const exec = promisify(execFile);
const probe = fileURLToPath(new URL("./write-evidence.bun.ts", import.meta.url));

it.skipIf(process.platform !== "win32" || process.arch !== "x64")(
  "文件许可、原始证据和封存在物理 NTFS 上保持一致",
  async () => {
    const { cwd, env, args, cleanup } = createSandbox();
    try {
      // 八个原生场景共用一个进程；外层含并行套件启动和实际 ACL 操作，不替代单例超时。
      await exec(managedBun(), ["test", ...args, probe], { cwd, env, timeout: 12_000 });
    } finally {
      cleanup();
    }
  },
);
