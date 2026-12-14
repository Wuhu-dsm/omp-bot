/** 将工作台提示工件还原成 SDK 的正文和图片，不信任预览。 */
import { Buffer } from "node:buffer";
import type { ImageContent } from "@oh-my-pi/pi-ai";
import type { SessionPrompt } from "@omp-bot/contracts";
import { readArtifact } from "./projection.js";

const textDecoder = new TextDecoder("utf-8", { fatal: true });

function imageMimeType(bytes: Uint8Array): string {
  const prefix = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 12));
  if (prefix.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (prefix.toString("hex", 0, 3) === "ffd8ff") return "image/jpeg";
  const gif = prefix.toString("latin1", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") return "image/gif";
  if (prefix.toString("latin1", 0, 4) === "RIFF" && prefix.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  throw new Error("不支持的图片工件格式");
}

/** 通过 SDK 提示选项传递的已解码工件。 */
export interface SdkPromptInput {
  /** 实际提交给 SDK 的正文。 */
  text: string;
  /** 编码为 SDK 图片输入的附件。 */
  images?: ImageContent[];
}

/** 读取会话作用域的原始提示工件，校验通道及图片标记。 */
export function readPromptInput(artifactDir: string, prompt: SessionPrompt): SdkPromptInput {
  if (prompt.payloadRef && prompt.payloadRef.channel !== "message_payload") {
    throw new Error("提示正文的工件通道无效");
  }
  const text = prompt.payloadRef
    ? textDecoder.decode(readArtifact(artifactDir, prompt.payloadRef))
    : prompt.text;
  if (!prompt.images?.length) return { text };
  const images = prompt.images.map((ref): ImageContent => {
    if (ref.channel !== "image_payload") throw new Error("图片的工件通道无效");
    const bytes = readArtifact(artifactDir, ref);
    const mimeType = imageMimeType(bytes);
    return {
      type: "image",
      mimeType,
      data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
    };
  });
  return { text, images };
}

/** 原生定时 ID 是十进制正整数，拒绝不同文本映射到同一条定义。 */
export function nativeScheduleId(id: string): number | undefined {
  const value = Number(id);
  return Number.isSafeInteger(value) && value > 0 && String(value) === id ? value : undefined;
}
