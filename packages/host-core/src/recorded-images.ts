/** 旧桌面回看条目只存了文字；从同轮 SDK 工具消息取回已保存的图片引用，不读取工作文件。 */
import type { RecordedTurn, ToolEventPayload } from "@omp-bot/protocol";

type Image = NonNullable<ToolEventPayload["image"]>;

/** 不跨轮复用工具 ID，不转发工具的原始内容或参数。 */
export class RecordedImages {
  private readonly images = new Map<string, Image>();

  /** 只接收 SDK 已外置的图片，不保留内联二进制。 */
  observe(message: unknown) {
    const msg = message as { toolName?: string; toolCallId?: string; isError?: boolean; content?: unknown };
    if (msg.toolName !== "read" || !msg.toolCallId || msg.isError || !Array.isArray(msg.content)) return;
    const image = msg.content.find(item => item?.type === "image" && typeof item.data === "string" &&
      item.data.startsWith("blob:sha256:") && typeof item.mimeType === "string");
    if (image) this.images.set(msg.toolCallId, { ref: image.data, mimeType: image.mimeType });
  }

  /** 只给没有图片或完整文本快照的成功调用补图。 */
  restore(record: RecordedTurn) {
    if (!this.images.size) return;
    for (const { event } of record.activities) {
      if (event?.type !== "tool_end" || event.toolName !== "read" || !event.toolCallId || event.isError) continue;
      const image = this.images.get(event.toolCallId);
      const payload = event.payload as ToolEventPayload | undefined;
      if (image && payload && !payload.denied && !payload.snapshot && !payload.image) payload.image = image;
    }
    this.images.clear();
  }
}
