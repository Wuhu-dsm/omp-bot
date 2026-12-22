export const IPC_CHANNELS = {
  getState: "omp:getState",
  getDiagnostics: "omp:getDiagnostics",
  verifyRuntime: "omp:verifyRuntime",
  openSlot: "omp:openSlot",
  closeSlot: "omp:closeSlot",
  switchRoot: "omp:switchRoot",
  handoverWrite: "omp:handoverWrite",
  beginRefresh: "omp:beginRefresh",
  completeRefresh: "omp:completeRefresh",
  registerApproval: "omp:registerApproval",
  submitWrite: "omp:submitWrite",
  stateChanged: "omp:stateChanged",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
