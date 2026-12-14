import type { ExtensionUIRequest, RendererSafeUiResponse } from "@omp-bot/contracts";
import { sameRequest } from "./session-reducer.js";

/** 只有已展示且具有原始超时的问答与表单在后台继续计时。 */
export function isTimedCard(request: ExtensionUIRequest): boolean {
  return (
    request.timeoutMs !== undefined &&
    (request.primitive === "askDialog" ||
      request.primitive === "formDialog" ||
      request.primitive === "declinableFormDialog")
  );
}

/** 可见卡只允许回应当前身份；隐藏卡仅保留实际的定时提交。 */
export function checkDialogResponse(
  request: ExtensionUIRequest | undefined,
  response: RendererSafeUiResponse,
  selected: string | null,
  shown: boolean,
): void {
  if (!request || request.primitive !== response.primitive || !sameRequest(request, response)) {
    throw new Error("当前请求已撤销或失效。");
  }
  if (selected === request.sessionId) return;
  if (
    !shown ||
    !isTimedCard(request) ||
    response.result.kind !== "submit" ||
    !("timedOut" in response.result) ||
    response.result.timedOut !== true
  ) {
    throw new Error("不能答复其他会话的请求。");
  }
}
