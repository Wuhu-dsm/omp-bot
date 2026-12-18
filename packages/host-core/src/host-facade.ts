import type {
  HostJobRef,
  ModelSummary,
  SessionCancelJobResult,
  SessionCapabilitiesSnapshot,
  SessionInitParams,
  SessionJobInspectionResult,
  SessionJobsListResult,
  SessionListJobsParams,
  SessionPromptParams,
  SessionStateSnapshot,
  UiResponseBody,
} from "@omp-bot/protocol";
import { ColdReadService } from "./cold-read.ts";
import { SessionProcessPool } from "./session-pool.ts";
import type {
  ColdSearchHit,
  ColdSessionQuery,
  ColdSessionSummary,
  ColdTranscriptEntry,
  HostControlEvent,
  HostControlFacade,
  RegisterTabInput,
  TabDescriptor,
  WorkerLaunchConfig,
} from "./types.ts";

/**
 * 创建统一控制面门面实例，聚合多会话进程池与冷态只读服务。
 * 该接口本身即为传输边界，供 Electron IPC 或未来 WebSocket 传输直接调用。
 */
export function createHostControlFacade(
  config: WorkerLaunchConfig,
): HostControlFacade {
  const pool = new SessionProcessPool(config);
  const coldRead = new ColdReadService(config.agentDir);

  return {
    registerTab(input: RegisterTabInput): TabDescriptor {
      return pool.registerTab(input);
    },
    activateTab(tabId: string): Promise<TabDescriptor> {
      return pool.activateTab(tabId);
    },
    sleepTab(tabId: string): Promise<void> {
      return pool.sleepTab(tabId);
    },
    closeTab(tabId: string): Promise<void> {
      return pool.closeTab(tabId);
    },
    listTabs(): TabDescriptor[] {
      return pool.listTabs();
    },
    getActiveWorkerCount(): number {
      return pool.getActiveWorkerCount();
    },
    initSession(
      tabId: string,
      params: SessionInitParams,
    ): Promise<SessionStateSnapshot> {
      return pool.initSession(tabId, params);
    },
    sendPrompt(
      tabId: string,
      params: SessionPromptParams,
    ): Promise<{
      /** 该轮对话是否完成。 */
      completed: boolean;
    }> {
      return pool.sendPrompt(tabId, params);
    },
    abortSession(tabId: string): Promise<{
      /** 是否触发中断。 */
      aborted: boolean;
    }> {
      return pool.abortSession(tabId);
    },
    getSessionState(tabId: string): Promise<SessionStateSnapshot> {
      return pool.getSessionState(tabId);
    },
    listModels(tabId: string): Promise<ModelSummary[]> {
      return pool.listModels(tabId);
    },
    invalidateModels: (cwd, trustedProviders) => pool.invalidateModels(cwd, trustedProviders),
    reloadAdvisors: (params, tabId) => pool.reloadAdvisors(params, tabId),
    previewContext: (tabId, query) => pool.previewContext(tabId, query),
    getSessionCapabilities(tabId: string): Promise<SessionCapabilitiesSnapshot> {
      return pool.getSessionCapabilities(tabId);
    },
    listSessionJobs(
      tabId: string,
      params?: SessionListJobsParams,
    ): Promise<SessionJobsListResult> {
      return pool.listSessionJobs(tabId, params);
    },
    inspectSessionJob(ref: HostJobRef): Promise<SessionJobInspectionResult> {
      return pool.inspectSessionJob(ref);
    },
    cancelSessionJob(ref: HostJobRef): Promise<SessionCancelJobResult> {
      return pool.cancelSessionJob(ref);
    },
    setComputer: value => pool.setComputer(value),
    listProjectServices: (id, epoch) => pool.listProjectServices(id, epoch),
    stopProjectService: (id, epoch, item) => pool.stopProjectService(id, epoch, item),
    readProjectServiceLogs: (id, epoch, params) => pool.readProjectServiceLogs(id, epoch, params),
    terminalWrite: (id, epoch, params) => pool.terminalWrite(id, epoch, params),
    terminalResize: (id, epoch, params) => pool.terminalResize(id, epoch, params),
    terminalKill: (id, epoch, params) => pool.terminalKill(id, epoch, params),
    controlSubagent: (id, epoch, command) => pool.controlSubagent(id, epoch, command),
    cloneBranch: (id, epoch, params) => pool.cloneBranch(id, epoch, params),
    planEnter: (id, params) => pool.planEnter(id, params),
    planExit: id => pool.planExit(id),
    planUpdateDraft: (id, params) => pool.planUpdateDraft(id, params),
    planReviewResolve: (id, params) => pool.planReviewResolve(id, params),
    planSave: (id, params) => pool.planSave(id, params),
    preciseToggle: (id, params) => pool.preciseToggle(id, params),
    goalAction: (id, params) => pool.goalAction(id, params),
    pauseSet: (id, params) => pool.pauseSet(id, params),
    scheduleList: id => pool.scheduleList(id),
    scheduleAdd: (id, params) => pool.scheduleAdd(id, params),
    scheduleCancel: (id, params) => pool.scheduleCancel(id, params),
    scheduleRunNow: (id, params) => pool.scheduleRunNow(id, params),
    respondUi(requestId: string, response: UiResponseBody): boolean {
      return pool.respondUi(requestId, response);
    },
    listColdSessions(query?: ColdSessionQuery): Promise<ColdSessionSummary[]> {
      return coldRead.listSessions(query);
    },
    searchColdSessions(query: string, limit?: number): Promise<ColdSearchHit[]> {
      return coldRead.searchSessions(query, limit);
    },
    readColdTranscript(
      sessionPath: string,
      limit?: number,
    ): Promise<ColdTranscriptEntry[]> {
      return coldRead.readTranscript(sessionPath, limit);
    },
    subscribe(listener: (event: HostControlEvent) => void): () => void {
      return pool.subscribe(listener);
    },
    dispose(): Promise<void> {
      return pool.dispose();
    },
  };
}
