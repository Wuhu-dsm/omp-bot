import type {
  DesktopRendererState,
  OwnedWriteCommand,
  RuntimeBundleManifest,
  SlotSummary,
} from "@omp-bot/protocol";

export interface DesktopSecurityDiagnostics {
  readonly sandbox: true;
  readonly contextIsolation: true;
  readonly nodeIntegration: false;
}

export interface DesktopDiagnostics {
  readonly windowId: string;
  readonly utilityPid: number | null;
  readonly runtimeVerified: boolean;
  readonly runtimeError: string | null;
  readonly activePids: readonly number[];
  readonly security: DesktopSecurityDiagnostics;
}

export interface VerifyRuntimeRequest {
  readonly bundleDir?: string;
  readonly expectedVersion?: string;
  readonly expectedCommit?: string;
}

export interface VerifyRuntimeResponse {
  readonly ok: boolean;
  readonly manifest?: RuntimeBundleManifest;
  readonly error?: string;
}

export interface OpenSlotRequest {
  readonly rootId: string;
  readonly cwd: string;
  readonly resumeSessionId?: string;
}

export interface CloseSlotRequest {
  readonly rootId: string;
  readonly keepSurface?: boolean;
}

export interface SwitchRootRequest {
  readonly nextRootId: string;
}

export interface HandoverWriteRequest {
  readonly rootId: string;
}

export interface RegisterApprovalRequest {
  readonly rootId: string;
  readonly approvalId: string;
  readonly nodePath: string;
}

export interface SlotActionResponse {
  readonly ok: boolean;
  readonly slot?: SlotSummary;
  readonly error?: string;
}

export interface WriteCommandResponse {
  readonly ok: boolean;
  readonly rootId: string;
  readonly reason?: string;
  readonly message?: string;
  readonly epoch?: number;
  readonly approvalId?: string;
}

export interface OmpDesktopApi {
  getState(): Promise<DesktopRendererState>;
  getDiagnostics(): Promise<DesktopDiagnostics>;
  verifyRuntime(input?: VerifyRuntimeRequest): Promise<VerifyRuntimeResponse>;
  openSlot(input: OpenSlotRequest): Promise<SlotActionResponse>;
  closeSlot(input: CloseSlotRequest): Promise<SlotActionResponse>;
  switchRoot(input: SwitchRootRequest): Promise<SlotActionResponse>;
  handoverWrite(input: HandoverWriteRequest): Promise<SlotActionResponse>;
  beginRefresh(): Promise<SlotActionResponse>;
  completeRefresh(): Promise<SlotActionResponse>;
  registerApproval(input: RegisterApprovalRequest): Promise<SlotActionResponse>;
  submitWrite(command: OwnedWriteCommand): Promise<WriteCommandResponse>;
  onStateChanged(listener: (state: DesktopRendererState) => void): () => void;
}

declare global {
  interface Window {
    readonly ompDesktop?: OmpDesktopApi;
  }
}
