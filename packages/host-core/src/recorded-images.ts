/** 旧桌面回看条目只存了文字；从同轮 SDK 工具消息取回已保存的图片引用，不读取工作文件。 */
import type { RecordedTurn, ToolEventPayload } from "@omp-bot/protocol";

type Image = NonNullable<ToolEventPayload["image"]>;

interface ImageEvidence {
  /** SDK 已外置的图片引用。 */
  image: Image;
  /** 当时已经写入的可见消息数量。 */
  after: number;
}

/** 不跨轮复用工具 ID，不转发工具的原始内容或参数。 */
export class RecordedImages {
  private readonly images = new Map<string, ImageEvidence>();

  /** 只接收 SDK 已外置的图片，不保留内联二进制。 */
  observe(message: unknown, after: number) {
    const msg = message as {
      toolName?: string; toolCallId?: string; isError?: boolean; content?: unknown;
      details?: { displayReadTargets?: unknown };
    };
    if (msg.toolName !== "read" || !msg.toolCallId || msg.isError || !Array.isArray(msg.content)) return;
    // 批量读取即使只有一项返回图片，也不能把它作为整个调用的结果。
    if (Array.isArray(msg.details?.displayReadTargets)) return;
    let image: Image | undefined;
    for (const item of msg.content) {
      if (item?.type !== "image") continue;
      if (image || typeof item.data !== "string" || !/^blob:sha256:[0-9a-f]{64}$/.test(item.data) ||
        typeof item.mimeType !== "string") return;
      image = { ref: item.data, mimeType: item.mimeType };
    }
    if (image) this.images.set(msg.toolCallId, { image, after });
  }

  /** 只从锚点之后补旧记录；新记录以当次 Worker 写入的结果为准。 */
  restore(record: RecordedTurn, anchor: number) {
    if (!this.images.size) return;
    for (const { event } of record.activities) {
      if (event?.type !== "tool_end" || event.toolName !== "read" || !event.toolCallId || event.isError) continue;
      const evidence = this.images.get(event.toolCallId);
      const payload = event.payload as ToolEventPayload | undefined;
      if (evidence && evidence.after > anchor && payload && !payload.read && !payload.denied &&
        !payload.snapshot && !payload.image) payload.image = evidence.image;
    }
    this.images.clear();
  }
}
