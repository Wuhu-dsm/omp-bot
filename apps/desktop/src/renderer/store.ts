import { create } from "zustand";
import type { DesktopRendererState } from "@omp-bot/protocol";
import type { DesktopDiagnostics } from "../shared";

export interface DesktopShellStore {
  readonly desktopState: DesktopRendererState | null;
  readonly diagnostics: DesktopDiagnostics | null;
  readonly loading: boolean;
  readonly bridgeError: string | null;
  hydrate(): Promise<void>;
  applyDesktopState(nextState: DesktopRendererState): void;
  refreshDiagnostics(): Promise<void>;
  retryVerifyRuntime(): Promise<void>;
}

export const useDesktopShellStore = create<DesktopShellStore>((set) => ({
  desktopState: null,
  diagnostics: null,
  loading: true,
  bridgeError: null,

  async hydrate(): Promise<void> {
    const api = window.ompDesktop;
    if (!api) {
      set({
        loading: false,
        bridgeError: "未检测到 window.ompDesktop preload 白名单桥接接口",
      });
      return;
    }

    try {
      const [desktopState, diagnostics] = await Promise.all([
        api.getState(),
        api.getDiagnostics(),
      ]);
      set({
        desktopState,
        diagnostics,
        loading: false,
        bridgeError: null,
      });
    } catch (err) {
      set({
        loading: false,
        bridgeError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  applyDesktopState(nextState: DesktopRendererState): void {
    set({ desktopState: nextState, loading: false, bridgeError: null });
  },

  async refreshDiagnostics(): Promise<void> {
    const api = window.ompDesktop;
    if (!api) {
      return;
    }
    try {
      const diagnostics = await api.getDiagnostics();
      set({ diagnostics });
    } catch {
      // Keep previous diagnostics snapshot on transient IPC failure.
    }
  },

  async retryVerifyRuntime(): Promise<void> {
    const api = window.ompDesktop;
    if (!api) {
      return;
    }
    set({ loading: true });
    try {
      await api.verifyRuntime();
      const [desktopState, diagnostics] = await Promise.all([
        api.getState(),
        api.getDiagnostics(),
      ]);
      set({
        desktopState,
        diagnostics,
        loading: false,
        bridgeError: null,
      });
    } catch (err) {
      set({
        loading: false,
        bridgeError: err instanceof Error ? err.message : String(err),
      });
    }
  },
}));
