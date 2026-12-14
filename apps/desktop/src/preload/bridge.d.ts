import type {
  MirroredUiState,
  RendererChatCommand,
  RendererSafeUiResponse,
  UiEventEnvelope,
  UiReconnectSnapshot,
} from "@omp-bot/contracts";

/** 工作台启动所需的非敏感宿主信息。 */
export interface DesktopBootstrapInfo {
  /** 桌面应用运行的平台。 */
  readonly platform: "win32" | "darwin" | "linux";
}

/** 沙箱预加载所需的窄宿主桥接声明。 */
export interface NarrowContextBridge {
  /** 以指定名称把桥接接口发布到渲染侧主世界。 */
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

/** 桌面工作台可用的最小桥接接口，不接受特权命令。 */
export interface OmpDesktopBridge {
  /** 读取初始化工作台所需的非敏感宿主信息。 */
  getBootstrapInfo(): DesktopBootstrapInfo;
  /** 提交普通会话命令。 */
  sendChatCommand(request: {
    /** 客户端为此请求生成的幂等标识。 */
    readonly clientRequestId: string;
    /** 要操作的 GUI 会话标识。 */
    readonly sessionId: string;
    /** 发送提示、插话、追问或中止。 */
    readonly command: RendererChatCommand;
  }): Promise<void>;
  /** 提交不授予会话或持久权限的界面对话框响应。 */
  submitUiDialogResponse(request: {
    /** 客户端为此请求生成的幂等标识。 */
    readonly clientRequestId: string;
    /** 对话框所属的 GUI 会话标识。 */
    readonly sessionId: string;
    /** 要响应的对话框请求标识。 */
    readonly requestId: string;
    /** 不包含会话或持久授权的对话框响应。 */
    readonly response: RendererSafeUiResponse;
  }): Promise<void>;
  /** 同步工作台当前的编辑器草稿和工具展开状态。 */
  syncUiState(request: {
    /** 客户端为此请求生成的幂等标识。 */
    readonly clientRequestId: string;
    /** 状态所属的 GUI 会话标识。 */
    readonly sessionId: string;
    /** 带修订号的界面镜像状态。 */
    readonly state: MirroredUiState;
  }): Promise<void>;
  /** 订阅会话事件，返回取消订阅的函数。 */
  subscribeSessionEvents(listener: (event: UiEventEnvelope) => void): () => void;
  /** 读取指定会话断线重连时的恢复快照。 */
  getReconnectSnapshot(sessionId: string): Promise<UiReconnectSnapshot>;
}
