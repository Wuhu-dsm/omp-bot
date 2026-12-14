import type { UiErrorEnvelope, UiEventEnvelope, UiReconnectSnapshot } from "@omp-bot/contracts";

/** 工作台客户端的宿主描述。 */
export const WEB_WORKBENCH_DESCRIPTOR = {
  /** 工作台运行在浏览器环境。 */
  runtime: "browser",
  /** 工作台通过回环连接访问本地控制面。 */
  controlPlane: "loopback",
} as const;

/** 工作台从本地控制面接收的事件、错误或重连快照。 */
export type WorkbenchUpdate = UiEventEnvelope | UiErrorEnvelope | UiReconnectSnapshot;
