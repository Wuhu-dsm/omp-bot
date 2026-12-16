/** 桌面仅接入 SDK 的原生生图能力；模型选择、参考图处理及取消仍由 SDK 执行。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { imageGenTool } from "@oh-my-pi/pi-coding-agent/tools/image-gen";
import { cfgGenerateImageEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";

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
