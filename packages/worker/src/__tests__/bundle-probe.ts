/** Bun 单入口打包后没有相邻 lease-worker.ts；按上游 CLI 的入口协议分派线程。 */
import { parentPort } from "node:worker_threads";
import { SESSION_LEASE_WORKER_ARG } from "@oh-my-pi/pi-coding-agent/cli/worker-selectors";
import { declareWorkerHostEntry, installWorkerInbox } from "@oh-my-pi/pi-utils/worker-host";

declareWorkerHostEntry();
if (Bun.isMainThread) {
  await import("./memory-probe.js");
} else if (parentPort && Bun.argv.includes(SESSION_LEASE_WORKER_ARG)) {
  installWorkerInbox(parentPort);
  await import("@oh-my-pi/pi-coding-agent/session/lease-worker");
} else {
  throw new Error("未支持的原生线程入口");
}
