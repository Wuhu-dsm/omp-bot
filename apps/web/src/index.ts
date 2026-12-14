import type { DesktopBridge } from "@omp-bot/contracts";

declare global {
  interface Window {
    /** 仅由 Electron 沙箱 Preload 注入的工作台接口。 */
    readonly ompDesktop: DesktopBridge;
  }
}

export type { WorkbenchConnection, WorkbenchState } from "./connection.js";
