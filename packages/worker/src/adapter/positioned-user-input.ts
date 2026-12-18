/** 原生富文本原子提供位置，只有已验证回执能授权投影。 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { PromptOptions } from "@oh-my-pi/pi-coding-agent/session/agent-session-types";
import { richTextToPlainCopy } from "@oh-my-pi/pi-coding-agent/atoms";
import type { InputReceipt, MessageEndPayload } from "@omp-bot/protocol";

export type NativeUser = Extract<AgentMessage, { role: "user" }>;
export type UserPart = NonNullable<PromptOptions["richText"]>[number];
export type ImagePart = Extract<UserPart, { type: "image" }>;

/** 非视觉模型的原件说明须与同一已核验回执完整匹配。 */
export function imageReferencePart(ref: string): Extract<UserPart, { type: "md" }> {
  return { type: "md", data: `附件（图片）：${ref}（当前模型不支持图片，仅保留原件引用）` };
}

/** 正文和自动附加内容之间的 SDK 原生分隔符，不会被合并到相邻字符串。 */
export const attachmentSeparator = { type: "md", data: "\n\n" } as const;
export function isAttachmentSeparator(part: UserPart): boolean {
  return typeof part !== "string" && part.type === "md" && part.data === attachmentSeparator.data;
}

/** 只允许本会话附件管线生成的原件名称，不允许选择器、外部文件或其他会话。 */
export function inputImageRef(ref: unknown): ref is string {
  return typeof ref === "string" && /^local:\/\/attached-image-[a-z0-9-]+\.(?:avif|bmp|gif|hei[cf]|ico|jpe?g|png|tiff?|webp)$/iu.test(ref);
}

/** 捕获原生文档中的图片发生位置；不检查字符串内的标签或手写引用。 */
export function positionedDocument(user: NativeUser, receipts: readonly InputReceipt[]) {
  const expected = receipts.filter(item => item.kind === "image" && Number.isSafeInteger(item.offset));
  if (!expected.length || !user.richText?.length) return;
  const parts = user.richText;
  const images = Array.isArray(user.content) ? user.content.filter(block => block.type === "image") : [];
  const positions: { /** 原子在富文本中的顺序。 */ index: number; /** 回执对应的原件。 */ receipt: InputReceipt }[] = [];
  let end = 0;
  for (; end < parts.length; end++) {
    const part = parts[end]!;
    if (isAttachmentSeparator(part)) break;
    const receipt = expected[positions.length];
    if (!receipt || !inputImageRef(receipt.ref) || typeof part === "string") continue;
    if (receipt.delivery === "reference" ? part.type === "md" && part.data === imageReferencePart(receipt.ref).data
      : receipt.delivery === "original" && part.type === "image" && part.link === receipt.ref && images[part.n - 1]) {
      positions.push({ index: end, receipt });
    }
  }
  if (positions.length !== expected.length) return;
  return { parts, positions, end };
}

/** 以通过 SDK 秘密处理后的正文段计算位置，额外脱敏也不能使锚点漂移。 */
export function projectPositionedUser(user: NativeUser, receipts: readonly InputReceipt[], sanitize: (text: string) => string): {
  /** 实时用户消息只包含正文与核验后的图片。 */ payload: MessageEndPayload;
  /** 原生文档未应用桌面附加脱敏前可复现的正文。 */ nativeText: string;
} | undefined {
  const doc = positionedDocument(user, receipts);
  if (!doc) return;
  const { parts, positions, end } = doc;
  const positionedInputs: InputReceipt[] = [];
  let text = "", nativeText = "", start = 0;
  for (const { index, receipt } of positions) {
    const segment = richTextToPlainCopy(parts.slice(start, index));
    nativeText += segment;
    text += sanitize(segment);
    positionedInputs.push({ ...receipt, offset: text.length });
    start = index + 1;
  }
  const suffix = richTextToPlainCopy(parts.slice(start, end));
  return { payload: { text: text + sanitize(suffix), positionedInputs }, nativeText: nativeText + suffix };
}
