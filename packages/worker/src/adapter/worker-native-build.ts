import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 锁定版未导出或仅支持 import 的原生入口；不接受选择器作为路径。 */
const nativeSources = {
  "@omp-bot/worker-native-tab": "tools/browser/tab-worker-entry.ts",
  "@omp-bot/worker-native-tiny": "tiny/worker.ts",
  "@omp-bot/worker-native-tts": "tts/tts-worker.ts",
  "@omp-bot/worker-native-js-eval": "eval/js/process-entry.ts",
} as const;

/** 源码态按当前锁定包位置解析；不会把上游源码拉入桌面 TypeScript 项目。 */
export function resolveWorkerNativeSource(alias: keyof typeof nativeSources): string {
  const selectors = fileURLToPath(import.meta.resolve("@oh-my-pi/pi-coding-agent/cli/worker-selectors"));
  return join(dirname(selectors), "..", nativeSources[alias]);
}

/** 编译时把已登记的内部入口静态打入单文件镜像；保持 SDK 源码相对依赖解析。 */
export function createWorkerNativeBuildPlugin(): Bun.BunPlugin {
  return {
    name: "omp-bot-native-worker-entries",
    setup(build) {
      build.onResolve({ filter: /^@omp-bot\/worker-native-(tab|tiny|tts|js-eval)$/ }, ({ path }) => ({
        path: resolveWorkerNativeSource(path as keyof typeof nativeSources),
      }));
    },
  };
}
