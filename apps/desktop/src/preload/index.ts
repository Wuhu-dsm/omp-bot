import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopRendererState, OwnedWriteCommand } from "@omp-bot/protocol";
import {
  IPC_CHANNELS,
  type CloseSlotRequest,
  type DesktopDiagnostics,
  type HandoverWriteRequest,
  type OmpDesktopApi,
  type OpenSlotRequest,
  type RegisterApprovalRequest,
  type SlotActionResponse,
  type SwitchRootRequest,
  type VerifyRuntimeRequest,
  type VerifyRuntimeResponse,
  type WriteCommandResponse,
} from "../shared";

const desktopApi: OmpDesktopApi = Object.freeze({
  getState(): Promise<DesktopRendererState> {
    return ipcRenderer.invoke(IPC_CHANNELS.getState);
  },

  getDiagnostics(): Promise<DesktopDiagnostics> {
    return ipcRenderer.invoke(IPC_CHANNELS.getDiagnostics);
  },

  verifyRuntime(input?: VerifyRuntimeRequest): Promise<VerifyRuntimeResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.verifyRuntime, input);
  },

  openSlot(input: OpenSlotRequest): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.openSlot, input);
  },

  closeSlot(input: CloseSlotRequest): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.closeSlot, input);
  },

  switchRoot(input: SwitchRootRequest): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.switchRoot, input);
  },

  handoverWrite(input: HandoverWriteRequest): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.handoverWrite, input);
  },

  beginRefresh(): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.beginRefresh);
  },

  completeRefresh(): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.completeRefresh);
  },

  registerApproval(input: RegisterApprovalRequest): Promise<SlotActionResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.registerApproval, input);
  },

  submitWrite(command: OwnedWriteCommand): Promise<WriteCommandResponse> {
    return ipcRenderer.invoke(IPC_CHANNELS.submitWrite, command);
  },

  onStateChanged(listener: (state: DesktopRendererState) => void): () => void {
    const handler = (_event: IpcRendererEvent, state: DesktopRendererState): void => {
      listener(state);
    };
    ipcRenderer.on(IPC_CHANNELS.stateChanged, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.stateChanged, handler);
    };
  },
});

contextBridge.exposeInMainWorld("ompDesktop", desktopApi);
