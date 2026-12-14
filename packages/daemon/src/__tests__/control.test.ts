/** 宿主和所有子进程只见临时 HOME；不继承开发机 SDK 配置、令牌及代理。 */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test } from "vitest";

test.each([
  ["startup", "生产入口在真实 SDK 导入前拒绝较新配置，保留共享目录原貌"],
  ["control", "回环请求与热增、零驻留、冷恢复并列定时的第二条崩溃及重启不重投"],
  ["orphan", "强杀主实例时旧写者尚存，先隔离、后自围栏退出、再重授"],
])(
  "%s：%s",
  async (scenario) => {
    const parent = resolve("attachments");
    mkdirSync(parent, { recursive: true });
    const root = mkdtempSync(join(parent, "control-"));
    const temporary = join(root, "tmp");
    mkdirSync(temporary);
    try {
      await promisify(execFile)(
        process.execPath,
        ["--import", "tsx", `packages/daemon/src/__tests__/${scenario}-probe.ts`],
        {
          env: {
            HOME: root,
            USERPROFILE: root,
            APPDATA: root,
            LOCALAPPDATA: root,
            OMP_BOT_BUN: process.env.OMP_BOT_BUN,
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            NODE_ENV: "test",
            PI_CODING_AGENT_DIR: join(root, "agent"),
            TEMP: temporary,
            TMP: temporary,
            TMPDIR: temporary,
            OMP_DAEMON_DIR: join(root, "daemons"),
          },
          windowsHide: true,
          timeout: 45000,
        },
      );
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    }
  },
  50_000,
);
