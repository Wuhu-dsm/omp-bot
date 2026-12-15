import type * as WorkerThreads from "node:worker_threads";
import {
  SESSION_LEASE_WORKER_ARG,
  TRANSCRIPT_INDEX_WORKER_ARG,
} from "@oh-my-pi/pi-coding-agent/cli/worker-selectors";
import {
  SHELL_PROCESS_SELECTOR,
  declareWorkerHostEntry,
  installWorkerInbox,
  isWorkerHostSelector,
} from "@oh-my-pi/pi-utils/worker-host";

/** JS 求值后台线程选择器（与上游 cli.ts 保持一致）。 */
const JS_EVAL_WORKER_ARG = "__omp_worker_js_eval";

/**
 * 同步获取当前 Worker 线程的 parentPort，避免在主线程启动阶段提前加载 node:worker_threads。
 */
function getWorkerParentPort(): WorkerThreads.MessagePort | null {
  const workerThreads = require("node:worker_threads") as typeof WorkerThreads;
  return workerThreads.parentPort;
}

/**
 * 派发 OMP 单文件二进制内嵌的后台 Worker 线程或壳进程选择器。
 *
 * 必须在进程入口模块的同步前缀中调用（首个 await 之前），以便在 Bun 冲刷
 * 父线程预投递的 init 消息前完成 installWorkerInbox 挂载。
 *
 * - 当当前进程/线程以隐藏选择器启动时，返回接管运行的 Promise；
 * - 当当前为正常 Worker 进程主入口时，声明自身为 workerHostEntry 并返回 null。
 */
export function maybeDispatchInternalWorker(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> | null {
  const selector = argv[0];

  if (selector === SHELL_PROCESS_SELECTOR) {
    return (async () => {
      const { runShellProcess } = await import(
        "@oh-my-pi/pi-coding-agent/exec/shell-process-worker"
      );
      await runShellProcess([...argv.slice(1)]);
    })();
  }

  if (isWorkerHostSelector(selector)) {
    if (!Bun.isMainThread) {
      declareWorkerHostEntry();
      const parentPort = getWorkerParentPort();
      if (parentPort) {
        installWorkerInbox(parentPort);
      }
    }

    if (selector === SESSION_LEASE_WORKER_ARG) {
      return import("@oh-my-pi/pi-coding-agent/session/lease-worker").then(
        () => undefined,
      );
    }
    if (selector === TRANSCRIPT_INDEX_WORKER_ARG) {
      return import(
        "@oh-my-pi/pi-coding-agent/session/transcript-index-worker"
      ).then(() => undefined);
    }
    if (selector === JS_EVAL_WORKER_ARG) {
      return import("@oh-my-pi/pi-coding-agent/eval/js/worker-entry").then(
        () => undefined,
      );
    }

    return Promise.reject(
      new Error(`未受支持的 OMP 内部 Worker 选择器：${selector}`),
    );
  }

  declareWorkerHostEntry();
  return null;
}
