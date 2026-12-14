/** 共享配置预检通过后才能调用：上游会在模块求值时主动合并 dotenv。 */
import { dirname, join, relative } from "node:path";
import type { ManagedSession } from "@omp-bot/contracts";
import { configDirectoryExists } from "./preflight-files.js";
import { runtimeRoot } from "./runtime-check.js";
import { PINNED_OMP_VERSION } from "./runtime-manifest.js";

/** 每进程只初始化一次。目录求值时不把项目 dotenv 当成加载器配置。 */
export async function initializeSdkEnvironment(session: ManagedSession): Promise<void> {
  const natives = join(dirname(session.guiRoot), "natives");
  configDirectoryExists(join(natives, PINNED_OMP_VERSION));
  process.env.PI_NATIVES_DIR = natives;
  process.env.PI_CONFIG_DIR = ".omp";
  // --no-env-file 不会禁用 SDK 自己的 launchProjectDir/.env。先在受管根捕获启动目录，
  // 再用上游公开入口同步真实项目目录与 OS cwd，最后才允许构造会话、注册工具。
  process.chdir(runtimeRoot);
  try {
    await import("@oh-my-pi/pi-utils/env");
    const { setProjectDir, getAgentDir, getNativesDir } = await import("@oh-my-pi/pi-utils/dirs");
    setProjectDir(session.cwd);
    if (relative(getAgentDir(), session.agentDir) || relative(getNativesDir(), natives))
      throw new Error("上游目录与受管授权不符");
  } finally {
    if (process.cwd() !== session.cwd) process.chdir(session.cwd);
  }
}
