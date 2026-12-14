/** 所有 SDK 子进程在独立的工作区、配置和临时目录内运行。 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const runtime = join(root, "runtime/bun-worker");

/** 由调用者显式提供受管 Bun，绝不静默回退系统 PATH。 */
export function managedBun(): string {
  const exe = process.env.OMP_BOT_BUN;
  if (!exe) throw new Error("请用 OMP_BOT_BUN 指定受管 Bun 可执行文件");
  return resolve(exe);
}

/** 不继承外部模型凭据、命名配置或预加载参数。 */
export function createSandbox() {
  const temp = join(root, "attachments/.tmp");
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, "worker-"));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    NODE_ENV: "test",
    HOME: cwd,
    USERPROFILE: cwd,
    APPDATA: cwd,
    LOCALAPPDATA: cwd,
    PI_CODING_AGENT_DIR: join(cwd, ".omp/agent"),
    OMP_DAEMON_DIR: join(cwd, ".omp/daemon"),
    TEMP: cwd,
    TMP: cwd,
    TMPDIR: cwd,
  };
  const args = [
    "--no-install",
    "--no-env-file",
    `--config=${join(runtime, "bunfig.toml")}`,
    `--tsconfig-override=${join(runtime, "tsconfig.json")}`,
  ];
  return {
    cwd,
    env,
    args,
    cleanup: () => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}
