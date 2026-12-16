/** 桌面仅接入 SDK 的原生生图能力；模型选择、参考图处理及取消仍由 SDK 执行。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { parseBlobRef } from "@oh-my-pi/pi-ai/utils/blob-ref";
import { imageGenTool } from "@oh-my-pi/pi-coding-agent/tools/image-gen";
import { cfgGenerateImageEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { parseImageMetadata, SUPPORTED_IMAGE_MIME_TYPES } from "@oh-my-pi/pi-utils";
import type { ToolEventPayload } from "@omp-bot/protocol";

/** 暴露给聊天模型的 SDK 工具名。 */
export const IMAGE_TOOL_NAME = imageGenTool.name;
/** 桌面活动只报告失败状态，不透传供应商响应体。 */
export const IMAGE_GENERATION_FAILED = "生成图片失败，请检查图片模型配置或稍后重试";

/** 独立注册这一个工具，保留 SDK 的参数声明、用法说明和写入级审批。 */
export function desktopImageTool(settings: AgentSession["settings"]): typeof imageGenTool | undefined {
  if (cfgGenerateImageEnabled.isConfigured(settings) && !cfgGenerateImageEnabled.get(settings)) return;
  return {
    ...imageGenTool,
    loadMode: "essential",
    execute(id, params, update, context, signal) {
      // SDK 的 customTools 转接未带入会话设置；保留原始结果供模型用 input.path 接续编辑。
      return imageGenTool.execute(id, params, update, { ...context, settings }, signal);
    },
  };
}

/** 只允许 SDK 接受的画幅和尺寸进入显示字段，不透传提示词、参考图和意图。 */
export function imageDimensions(args: unknown): {
  /** SDK 接受的宽高比。 */ aspect_ratio?: string;
  /** SDK 接受的像素尺寸。 */ image_size?: string;
} {
  const { aspect_ratio, image_size } = (args ?? {}) as Record<string, unknown>;
  return {
    ...(typeof aspect_ratio === "string" && /^(?:1:1|3:4|4:3|9:16|16:9|3:2|2:3)$/.test(aspect_ratio) && { aspect_ratio }),
    ...(typeof image_size === "string" && /^(?:1024x1024|1536x1024|1024x1536)$/.test(image_size) && { image_size }),
  };
}

/** 按结果原顺序保存图片，不从工具摘要或临时文件路径回填。 */
export function generatedImageRefs(content: unknown, session: AgentSession | undefined): ToolEventPayload["generatedImages"] {
  if (!Array.isArray(content)) return;
  let images: ToolEventPayload["generatedImages"];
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
      // 生成已经完成，存储失败只意味着桌面缺少快照，不能中断本轮会话。
    }
  }
  return images;
}
