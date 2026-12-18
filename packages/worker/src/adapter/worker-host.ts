import type * as WorkerThreads from "node:worker_threads";
import {
  AUTO_UPDATE_WORKER_ARG,
  COMPUTER_WORKER_ARG,
  JUDGMENT_CACHE_WORKER_ARG,
  MNEMOPI_STORE_WORKER_ARG,
  PARENT_WATCHDOG_WORKER_ARG,
  SESSION_LEASE_WORKER_ARG,
  STATS_ACTIVITY_WORKER_ARG,
  SUBAGENT_WORKER_ARG,
  TRANSCRIPT_INDEX_WORKER_ARG,
} from "@oh-my-pi/pi-coding-agent/cli/worker-selectors";
import { DAEMON_WORKER_ARG } from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import {
  SHELL_PROCESS_SELECTOR,
  declareWorkerHostEntry,
  installWorkerInbox,
  isWorkerHostSelector,
} from "@oh-my-pi/pi-utils/worker-host";
import type * as TinyWorker from "@omp-bot/worker-native-tiny";
import type * as TtsWorker from "@omp-bot/worker-native-tts";
import { runJsEvalProcess } from "./worker-ipc.ts";
import { resolveWorkerNativeSource } from "./worker-native-build.ts";

/**
 * 对照锁定版 cli.ts 登记内部入口，不影响工具准入。
 * 运行时只加载选中的模块：线程模块在加载时即接管端口，不能在桌面启动时静态执行。
 */
const workerEntries = new Map<string, () => Promise<unknown>>([
  // 已支持：Shell 入口单独转交命令行，其余由线程收件箱接收初始化帧。
  [SESSION_LEASE_WORKER_ARG, () => import("@oh-my-pi/pi-coding-agent/session/lease-worker")],
  [TRANSCRIPT_INDEX_WORKER_ARG, () => import("@oh-my-pi/pi-coding-agent/session/transcript-index-worker")],
  ["__omp_worker_js_eval", () => import("@oh-my-pi/pi-coding-agent/eval/js/worker-entry")],
  // 本期新增：守护进程、缓存和 Eval 进程属于底座；Computer 和子代理仍只验收内部入口。
  [DAEMON_WORKER_ARG, async () => {
    const { startDaemonFromEnvironment } = await import("@oh-my-pi/pi-coding-agent/daemon/server");
    await startDaemonFromEnvironment();
  }],
  [JUDGMENT_CACHE_WORKER_ARG, () => import("@oh-my-pi/pi-coding-agent/judgment/cache-worker")],
  [PARENT_WATCHDOG_WORKER_ARG, () => import("@oh-my-pi/pi-coding-agent/subprocess/parent-watchdog-worker")],
  ["__omp_worker_js_eval_process", runJsEvalProcess],
  [COMPUTER_WORKER_ARG, async () => {
    const { startComputerWorker } = await import("@oh-my-pi/pi-coding-agent/tools/computer/worker-entry");
    startComputerWorker();
  }],
  [SUBAGENT_WORKER_ARG, () => import("@oh-my-pi/pi-coding-agent/thread/subagent-worker-entry")],
  // 条件可达：PDF 页图、已配置的本地标题/判断模型、Shell 内置 say。
  ["__omp_worker_tab", async () => {
    // inbox.bind 会在返回退订函数前回放首帧。同步加载，避免首帧 close 重入 WorkerCore 构造器。
    if (process.env.PI_COMPILED === "true") require("@omp-bot/worker-native-tab");
    else require(resolveWorkerNativeSource("@omp-bot/worker-native-tab"));
  }],
  ["__omp_worker_tiny_inference", async () => {
    const { startTinyWorkerFromEnvironment }: typeof TinyWorker =
      process.env.PI_COMPILED === "true"
        ? await import("@omp-bot/worker-native-tiny")
        : await import(resolveWorkerNativeSource("@omp-bot/worker-native-tiny"));
    await startTinyWorkerFromEnvironment();
  }],
  ["__omp_worker_tts", async () => {
    const { runTtsWorker }: typeof TtsWorker =
      process.env.PI_COMPILED === "true"
        ? await import("@omp-bot/worker-native-tts")
        : await import(resolveWorkerNativeSource("@omp-bot/worker-native-tts"));
    await runTtsWorker();
  }],
]);

/** 明确不接入：记忆留待 M4；统计、语音输入和更新来自 CLI/TUI，不启动对应模块。 */
const excludedWorkerEntries: ReadonlySet<string> = new Set([
  MNEMOPI_STORE_WORKER_ARG,
  "__omp_worker_mnemopi_embed",
  "__omp_worker_stt",
  STATS_ACTIVITY_WORKER_ARG,
  "__omp_worker_stats_sync",
  "__omp_worker_stats_spotlight",
  AUTO_UPDATE_WORKER_ARG,
]);

/** 内置 Shell 子进程保留完整命令行，不经过桌面参数解析。 */
async function runShellProcessEntry(argv: readonly string[]): Promise<void> {
  const { runShellProcess } = await import("@oh-my-pi/pi-coding-agent/exec/shell-process-worker");
  await runShellProcess(argv.slice(1));
}

/**
 * 在入口同步前缀登记自身并按真实选择器派发；无选择器时由桌面入口接管。
 * 必须在首个 await 前挂好收件箱，否则 Bun 可能丢掉父线程预投递的首帧。
 */
export function maybeDispatchInternalWorker(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> | null {
  declareWorkerHostEntry();
  const selector = argv[0];
  if (!isWorkerHostSelector(selector)) return null;
  if (selector === SHELL_PROCESS_SELECTOR) return runShellProcessEntry(argv);

  const run = workerEntries.get(selector);
  if (!run) {
    const reason = excludedWorkerEntries.has(selector) ? "桌面未接入" : "未知";
    return Promise.reject(new Error(`${reason}的 OMP 内部 Worker 选择器：${selector}`));
  }
  if (!Bun.isMainThread) {
    const { parentPort } = require("node:worker_threads") as typeof WorkerThreads;
    if (parentPort) installWorkerInbox(parentPort);
  }
  return run().then(() => undefined);
}
