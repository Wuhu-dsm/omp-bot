/** 预览只经已就绪的原内核读取，不启动、恢复或续命。 */
import type { ContextCategory, ContextPreviewPage, ContextPreviewQuery } from "@omp-bot/protocol";
import type { TabSlot } from "./pool-guards.ts";
import { HostError } from "./types.ts";

const categories: Record<ContextCategory, true> = {
  "system-prompt": true, "instruction-files": true, skills: true, "built-in-tools": true, "custom-tools": true,
  "user-messages": true, "assistant-messages": true, "assistant-thinking": true, "tool-calls": true, "tool-output": true,
};

/** 白名单校验并绑定原 Tab 的快照锚点；内核或结算变化时不交付迟到的页面。 */
export async function readLiveContextPreview(slot: TabSlot | undefined,
  query: ContextPreviewQuery): Promise<ContextPreviewPage | null> {
  if (!slot?.worker || slot.status !== "ready" || slot.closing || slot.sleeping || slot.initializing ||
      !query || typeof query !== "object") return null;
  const worker = slot.worker;
  const { anchorId, category, offset, entry } = query;
  if (typeof anchorId !== "string" || !anchorId || slot.previewAnchor !== anchorId ||
      typeof category !== "string" || !Object.hasOwn(categories, category) ||
      !Number.isSafeInteger(offset) || offset < 0 ||
      (entry !== undefined && (!Number.isSafeInteger(entry) || entry < 0))) return null;
  try {
    const page = await worker.client.call<ContextPreviewPage | null>("session.context_preview", { anchorId, category, offset, entry });
    return slot.worker === worker && slot.status === "ready" && slot.previewAnchor === anchorId &&
      !slot.closing && !slot.sleeping && !slot.initializing
      ? page : null;
  } catch (error) {
    // 查询没有写入副作用，断线时不出现「结果未知」核对流程。
    if (error instanceof HostError &&
        (error.code === "WORKER_DISCONNECTED" || error.code === "WORKER_CRASHED_UNKNOWN_OUTCOME")) return null;
    throw error;
  }
}
