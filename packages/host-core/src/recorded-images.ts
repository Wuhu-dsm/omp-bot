/** 将桌面图片清单与活动父链中的同轮 SDK 结果交叉核对；从不转发内联图或工作路径。 */
import { createHash } from "node:crypto";
import type { RecordedTurn, ToolEventPayload, ToolImageRef } from "@omp-bot/protocol";

interface ImageEvidence {
  /** 结果的实际工具名，避免其他工具碰撞同一调用标识。 */ tool: string;
  /** 同一 SDK 结果中实际存在的图片。 */ images: ToolImageRef[];
  /** 当时已经写入的可见消息数量。 */ after: number;
  /** 旧记录只可补回一张已外置的单图。 */ legacy?: ToolImageRef;
  /** 纯文本模型只收到元数据，本地快照由同一次桌面读取另存。 */ mediaPath?: string;
  /** 由原生元数据报告的实际图像类型。 */ mimeType?: string;
}

const blobRef = /^blob:sha256:[0-9a-f]{64}$/;
const largestInline = Math.ceil(20 * 1024 * 1024 / 3) * 4;

/** 只在当前轮的实际原生工具结果中寻找证据，不跨轮复用。 */
export class RecordedImages {
  private readonly evidence = new Map<string, ImageEvidence>();

  /** 图片仍内联时只计算用于核对的摘要，不持有其正文。 */
  observe(message: unknown, after: number) {
    const msg = message as {
      /** 原生工具名。 */ toolName?: string;
      /** 原生调用身份。 */ toolCallId?: string;
      /** 原生执行是否失败。 */ isError?: boolean;
      /** 原生内容块。 */ content?: unknown;
      /** 仅核对批量边界与原生本地媒体位置。 */ details?: {
        /** 显式批读清单。 */ displayReadTargets?: unknown;
        /** 完整本地媒体位置，不授予文件访问。 */ mediaPath?: unknown;
      };
    };
    const { toolName, toolCallId } = msg;
    if ((toolName !== "read" && toolName !== "eval" && toolName !== "generate_image") || !toolCallId) return;
    this.evidence.delete(toolCallId);
    if (msg.isError || !Array.isArray(msg.content) || toolName === "read" && Array.isArray(msg.details?.displayReadTargets)) return;
    let refs: ToolImageRef[] | undefined;
    let imageCount = 0;
    let externalized: ToolImageRef | undefined;
    for (const item of msg.content) {
      if (item?.type !== "image") continue;
      imageCount++;
      if (typeof item.data !== "string" || typeof item.mimeType !== "string") continue;
      const isExternalized = blobRef.test(item.data);
      if (!isExternalized && (item.data.length > largestInline || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data))) continue;
      const ref = isExternalized ? item.data : `blob:sha256:${createHash("sha256").update(item.data, "base64").digest("hex")}`;
      const image = { ref, mimeType: item.mimeType };
      if (isExternalized) externalized = image;
      (refs ??= []).push(image);
    }
    if (refs) this.evidence.set(toolCallId, { tool: toolName, images: refs, after, legacy: imageCount === 1 ? externalized : undefined });
    else if (toolName === "read" && imageCount === 0 && typeof msg.details?.mediaPath === "string") {
      const block = msg.content[0];
      const mimeType = block?.type === "text" && typeof block.text === "string" &&
        /^Image metadata:\r?\n- MIME: (image\/[\w.+-]+)\r?\n/.exec(block.text)?.[1];
      if (mimeType) this.evidence.set(toolCallId, { tool: toolName, images: [], after, mediaPath: msg.details.mediaPath, mimeType });
    }
  }

  /** 复核成功结果才能授权预览；只有旧 Read 单图允许从原生消息补齐。 */
  restore(record: RecordedTurn, anchor: number) {
    for (const { event } of record.activities) {
      if (event?.type !== "tool_end") continue;
      const payload = event.payload as ToolEventPayload | undefined;
      if (!payload) continue;
      const evidence = event.toolCallId ? this.evidence.get(event.toolCallId) : undefined;
      const fromResult = evidence && evidence.tool === event.toolName && evidence.after > anchor && !event.isError && !payload.denied
        ? evidence : undefined;
      const matches = (image: ToolImageRef) => fromResult?.images.some(item => item.ref === image?.ref && item.mimeType === image?.mimeType);
      if (event.toolName === "read") {
        if (payload.image) {
          // 文本模型不会返回图像块。只保留当次已登记的快照，不能据元数据或文件路径补图。
          const local = fromResult?.mediaPath && fromResult.mediaPath === payload.readPath &&
            payload.read?.source === "file" && payload.read.result === "imageInfo" && payload.read.target === fromResult.mediaPath &&
            fromResult.mimeType === payload.image.mimeType && blobRef.test(payload.image.ref);
          if (!local && !matches(payload.image)) delete payload.image;
        } else if (fromResult?.legacy && !payload.read && !payload.snapshot) payload.image = fromResult.legacy;
      } else if (event.toolName === "generate_image") {
        if (Array.isArray(payload.generatedImages)) payload.generatedImages = payload.generatedImages.filter(matches);
      } else if (event.toolName === "eval") {
        const protectedFrame = Array.isArray(payload.computer) && payload.computer.some(activity => activity?.capture === "protected");
        const refs = !protectedFrame && Array.isArray(payload.evalImages) ? payload.evalImages.filter(matches) : undefined;
        if (refs?.length) payload.evalImages = refs;
        else delete payload.evalImages;
        if (!Array.isArray(payload.computer)) continue;
        for (const activity of payload.computer) {
          if (!Array.isArray(activity?.images)) continue;
          const valid = activity.capture !== "protected" && refs?.filter(ref =>
            activity.images!.some(image => image?.ref === ref.ref && image.mimeType === ref.mimeType));
          if (valid && valid.length) activity.images = valid;
          else {
            delete activity.images;
            activity.capture ??= "not-returned";
          }
        }
      }
    }
    this.evidence.clear();
  }
}
