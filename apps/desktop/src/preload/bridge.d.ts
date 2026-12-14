import type { DesktopBridge } from "@omp-bot/contracts";
import type { CHANNEL } from "../transport/protocol.js";

/** 沙箱预加载所需的窄宿主桥接声明。 */
export interface NarrowContextBridge {
  /** 以指定名称把桥接接口发布到渲染侧主世界。 */
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

/** 桌面工作台可用的最小桥接接口，不接受特权命令。 */
export type OmpDesktopBridge = DesktopBridge;

/** 预加载只使用本桥的私有通道，不持有可公开的 Electron IPC 对象。 */
export interface NarrowIpcRenderer {
  /** 发起桥接请求、取下一分片或登记订阅。 */
  invoke(
    channel: typeof CHANNEL.request | typeof CHANNEL.more | typeof CHANNEL.listen,
    value?: unknown,
  ): Promise<unknown>;
  /** 接收宿主通知，首个参数为不传入网页的原生事件。 */
  on(channel: typeof CHANNEL.notice, listener: (event: unknown, value: unknown) => void): void;
}

/** 构建时由 Electron 沙箱提供的窄能力。 */
export interface SandboxElectron {
  /** 发布经过封装的安全桥。 */
  readonly contextBridge: NarrowContextBridge;
  /** 连接桌面主进程的私有通道。 */
  readonly ipcRenderer: NarrowIpcRenderer;
}
