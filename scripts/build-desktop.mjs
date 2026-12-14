/** Electron 主进程、沙箱和控制面分别构建，禁止将受管 SDK 打进 Node 或浏览器。 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** 只在隔离验收脚本生成单独的离线入口，绝不覆盖正常启动产物。 */
export async function buildDesktop(test = false) {
  const host = { bundle: true, platform: "node", target: "node24", external: ["electron"] };
  const prefix = test ? "test-" : "";
  const utility = `${prefix}utility.mjs`;
  await Promise.all([
    build({
      ...host,
      entryPoints: ["apps/desktop/src/main/index.ts"],
      outfile: `apps/desktop/dist/${prefix}main.cjs`,
      format: "cjs",
      define: { DAEMON_FILENAME: JSON.stringify(utility) },
    }),
    build({
      ...host,
      entryPoints: ["packages/daemon/src/utility.ts"],
      outfile: `packages/daemon/dist/${utility}`,
      format: "esm",
      external: ["drizzle-orm", "koffi"],
      define: {
        TEST_WORKER_ENTRY: JSON.stringify(
          test ? resolve("packages/worker/src/__tests__/workbench-worker.ts") : null,
        ),
      },
    }),
    !test &&
      build({
        bundle: true,
        platform: "browser",
        entryPoints: ["apps/desktop/src/preload/index.ts"],
        outfile: "apps/desktop/dist/preload.cjs",
        format: "iife",
        banner: { js: 'const sandboxElectron = require("electron");' },
      }),
  ]);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await buildDesktop();
