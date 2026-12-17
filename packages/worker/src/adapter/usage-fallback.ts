/** 将 SDK 额度预留回退确认映射为桌面 Dock 编号确认卡，绝不静默切换模型。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { UiRequestBody, UiResponseBody } from "@omp-bot/protocol";

const OPTION_SWITCH = "本轮切换到备用模型继续";
const OPTION_KEEP = "保持原模型继续";
const OPTION_STOP = "停止本轮";

/** 绑定原生 UsageFallbackConfirmer；用户明确批准才返回 true。 */
export function bindUsageFallbackConfirmer(
  session: AgentSession,
  sendRequest: (request: UiRequestBody, signal?: AbortSignal) => Promise<UiResponseBody>,
  sanitize: (text: string) => string,
  onStop: () => void,
): void {
  session.setUsageFallbackConfirmer(async (confirmation, signal) => {
    if (signal?.aborted) return false;
    const from = sanitize(confirmation.from);
    const to = sanitize(confirmation.to);
    const reason = typeof confirmation.remainingPercent === "number" && Number.isFinite(confirmation.remainingPercent)
      ? `当前账号剩余可用额度约 ${Math.max(0, Math.round(confirmation.remainingPercent))}%，已触及预留阈值`
      : "当前账号用量已触及预留阈值";
    const response = await sendRequest({
      method: "select",
      title: "当前模型额度已触及预留阈值，是否切换备用模型？",
      options: [OPTION_SWITCH, OPTION_KEEP, OPTION_STOP],
      meta: {
        kind: "usage_fallback",
        sourceLabel: "模型额度保护 · 确认切换",
        usageFallback: { reason, currentModel: from, fallbackModel: to },
      },
    }, signal);
    if (response.cancelled || signal?.aborted) return false;
    if (response.value === OPTION_STOP) {
      onStop();
      return false;
    }
    return response.value === OPTION_SWITCH;
  });
}
