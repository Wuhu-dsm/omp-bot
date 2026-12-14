import type {
  ManagedDown,
  ManagedUp,
  UiCommandEnvelope,
  UiErrorEnvelope,
  UiEventEnvelope,
  UiReconnectSnapshot,
} from "@omp-bot/contracts";

export { ControlPlane, type RuntimeOptions } from "./control.js";
/** 本地控制面的宿主描述。 */
export const DAEMON_DESCRIPTOR = {
  /** 本地控制面进程名。 */
  executable: "omp-botd",
  /** 本地控制面的运行时。 */
  runtime: "node",
  /** 本地控制面要求的最低 Node 主版本。 */
  minimumNodeMajor: 24,
} as const;

/** 控制面从 UI 或受管 Worker 接收的消息。 */
export type DaemonInboundMessage = UiCommandEnvelope | ManagedUp;

/** 控制面向 UI 或受管 Worker 发出的消息。 */
export type DaemonOutboundMessage =
  UiEventEnvelope | UiErrorEnvelope | UiReconnectSnapshot | ManagedDown;
