/** 同时绑定原生工具上下文和 ExtensionRunner 的审批接点。 */
import type { ExtensionUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";

/** 原生 Ask、审批和受管自定义工具使用同一个租约 UI。 */
export async function bindSdkUi(
  result: CreateAgentSessionResult,
  ui: ExtensionUIContext,
  hasUI: boolean,
): Promise<void> {
  const { session } = result;
  result.setToolUIContext(ui, hasUI);
  await initializeExtensions(session, {
    mode: "rpc",
    ...(hasUI && { uiContext: ui }),
    reportSendError: () => session.emitNotice("error", "受管会话扩展发送失败"),
    reportRuntimeError: () => session.emitNotice("error", "受管会话扩展运行失败"),
  });
}
