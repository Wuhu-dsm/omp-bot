import type { UiReconnectSnapshot } from "@omp-bot/contracts";

/** 桌面主进程的宿主描述。 */
export const DESKTOP_MAIN_DESCRIPTOR = {
  /** 桌面壳运行在 Electron 主进程。 */
  runtime: "electron-main",
  /** 渲染侧使用沙箱预加载桥接。 */
  sandboxedPreload: true,
} as const;

/** 桌面端重连后使用的会话快照。 */
export type DesktopSessionSnapshot = UiReconnectSnapshot;
