import type { UiCommandEnvelope, UiErrorEnvelope } from "@omp-bot/contracts";

/** 沙箱预加载所需的窄宿主桥接声明。 */
export interface NarrowContextBridge {
  /** 以指定名称把桥接接口发布到渲染侧主世界。 */
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

/** 桌面工作台可用的最小桥接接口。 */
export interface OmpDesktopBridge {
  /** 提交工作台命令，遭到控制面拒绝时返回错误信封。 */
  sendCommand(command: UiCommandEnvelope): Promise<UiErrorEnvelope | undefined>;
}
