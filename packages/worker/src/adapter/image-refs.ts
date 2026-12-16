import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { parseBlobRef } from "@oh-my-pi/pi-ai/utils/blob-ref";
import { parseImageMetadata, SUPPORTED_IMAGE_MIME_TYPES } from "@oh-my-pi/pi-utils";
import type { ToolImageRef } from "@omp-bot/protocol";

/** 按 SDK 图片块顺序返回内容引用，不从工具摘要或临时路径取图。 */
export function imageRefs(content: unknown, session: AgentSession | undefined): ToolImageRef[] | undefined {
  if (!Array.isArray(content)) return;
  let images: ToolImageRef[] | undefined;
  for (const block of content) {
    if (block?.type !== "image" || typeof block.data !== "string") continue;
    if (parseBlobRef(block.data)) {
      if (SUPPORTED_IMAGE_MIME_TYPES.has(block.mimeType)) {
        (images ??= []).push({ ref: block.data, mimeType: block.mimeType });
      }
      continue;
    }
    if (!session) continue;
    const bytes = Buffer.from(block.data, "base64");
    const metadata = parseImageMetadata(bytes);
    if (!metadata) continue;
    try {
      const { ref } = session.sessionManager.putBlobSync(bytes);
      (images ??= []).push({ ref, mimeType: metadata.mimeType });
    } catch {
      // 快照保存失败不能中断已完成的工具调用。
    }
  }
  return images;
}
