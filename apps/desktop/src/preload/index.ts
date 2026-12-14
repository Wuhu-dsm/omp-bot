import { isRendererSafeUiResponse } from "@omp-bot/contracts";
import type { NarrowContextBridge, OmpDesktopBridge } from "./bridge.js";

/** 在沙箱中仅向渲染侧发布普通会话操作与状态读取接口。 */
export function createOmpDesktopBridge(
  contextBridge: NarrowContextBridge,
  transport: OmpDesktopBridge,
): OmpDesktopBridge {
  const api: OmpDesktopBridge = {
    getBootstrapInfo() {
      const { platform } = transport.getBootstrapInfo();
      return { platform };
    },
    async sendChatCommand({ clientRequestId, sessionId, command }) {
      // 渲染侧不受 TypeScript 类型约束，转发前必须核对命令类型。
      switch (command?.type) {
        case "send_prompt":
        case "steer":
        case "follow_up":
        case "abort":
          return transport.sendChatCommand({ clientRequestId, sessionId, command });
        default:
          throw new Error("渲染侧只能提交普通会话命令");
      }
    },
    async submitUiDialogResponse({ clientRequestId, sessionId, requestId, response }) {
      if (!isRendererSafeUiResponse(response)) {
        throw new Error("渲染侧只能提交非特权对话框响应");
      }
      return transport.submitUiDialogResponse({ clientRequestId, sessionId, requestId, response });
    },
    syncUiState({ clientRequestId, sessionId, state: { editorText, toolsExpanded, revision } }) {
      return transport.syncUiState({
        clientRequestId,
        sessionId,
        state: { editorText, toolsExpanded, revision },
      });
    },
    subscribeSessionEvents(listener) {
      return transport.subscribeSessionEvents(listener);
    },
    getReconnectSnapshot(sessionId) {
      return transport.getReconnectSnapshot(sessionId);
    },
  };
  contextBridge.exposeInMainWorld("ompDesktop", api);
  return api;
}
