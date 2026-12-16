export { ColdReadService } from "./cold-read.ts";
export { createHostControlFacade } from "./host-facade.ts";
export { WorkerPipeClient, type PipeClientCallbacks } from "./pipe-client.ts";
export {
  createPipeEndpoint,
  forceKillProcessTree,
  isProcessAlive,
  normalizeLockPath,
  spawnManagedWorker,
  reapManagedWorker,
  stopManagedWorker,
  type RunningWorker,
  type SpawnWorkerInput,
} from "./process-tree.ts";
export { SessionProcessPool } from "./session-pool.ts";
export {
  HostError,
  type ColdSearchHit,
  type ColdSessionQuery,
  type ColdSessionSummary,
  type ColdTranscriptEntry,
  type HostControlEvent,
  type HostControlFacade,
  type HostErrorCode,
  type RegisterTabInput,
  type TabDescriptor,
  type TabStatus,
  type WorkerLaunchConfig,
} from "./types.ts";
