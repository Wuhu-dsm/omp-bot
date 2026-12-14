import type { DaemonToWorkerFrame, WorkerToDaemonFrame } from "@omp-bot/contracts";

export * from "./runtime-manifest.js";
export * from "./session-dir-guard.js";

/** 受管 Worker 的跨进程协议版本。 */
export const WORKER_PROTOCOL_VERSION = 1;

/** 控制面与受管 Worker 之间的双向租约帧。 */
export type WorkerIpcFrame = DaemonToWorkerFrame | WorkerToDaemonFrame;
