import type { UiCommandEnvelope, UiErrorEnvelope } from "@omp-bot/contracts";
import type { NarrowContextBridge, OmpDesktopBridge } from "./bridge.js";

/** 在沙箱中通过注入的窄桥接器发布工作台命令接口。 */
export function createOmpDesktopBridge(
  contextBridge: NarrowContextBridge,
  sendCommand: (command: UiCommandEnvelope) => Promise<UiErrorEnvelope | undefined>,
): OmpDesktopBridge {
  const api: OmpDesktopBridge = { sendCommand };
  contextBridge.exposeInMainWorld("ompDesktop", api);
  return api;
}
