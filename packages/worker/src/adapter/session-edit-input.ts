/** 改发只重建原生用户条目上的现有媒体，不接收渲染器的路径或资产。 */
import type { ImageContent } from "@oh-my-pi/pi-ai";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { richTextToPlainCopy } from "@oh-my-pi/pi-coding-agent/atoms";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls";
import { loadImageInput } from "@oh-my-pi/pi-coding-agent/utils/image-loading";
import { imageAttachmentSource, tagImageAttachmentSource } from "@oh-my-pi/pi-coding-agent/utils/image-source";
import { isInputOffset, type InputReceipt } from "@omp-bot/protocol";
import type { PreparedInput } from "./input-media.ts";
import {
  attachmentSeparator, imageReferencePart, inputImageRef, isAttachmentSeparator, positionedDocument,
  type ImagePart, type NativeUser, type UserPart,
} from "./positioned-user-input.ts";

const mediaLabels = { image: "图片", audio: "音频", video: "视频" } as const;

/** 优先使用原生边界；旧版字符串会合并，只从原附件尾部的实际原子/引用恢复分隔符。 */
function legacyTail(parts: readonly UserPart[], receipts: readonly InputReceipt[] | undefined): UserPart[] {
  const separator = parts.findIndex(isAttachmentSeparator);
  if (separator >= 0) return parts.slice(separator);
  const first = receipts?.[0];
  if ((!first && !parts.some(part => typeof part !== "string" && ["image", "video", "audio", "paste"].includes(part.type))) ||
      !parts.length) return [];
  const legacyRef = first?.ref && (first.kind === "paste" ? first.ref : first.kind in mediaLabels
    ? `附件（${mediaLabels[first.kind as keyof typeof mediaLabels]}）：${first.ref}` : undefined);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (typeof part !== "string") continue;
    const next = parts[i + 1];
    const namedAttachment = next && typeof next !== "string" &&
      (next.type === "image" || next.type === "video" || next.type === "audio" || next.type === "paste" ||
        (next.type === "md" && (first?.kind === "file" || first?.kind === "folder")));
    const textStart = legacyRef ? part.lastIndexOf(`\n\n${legacyRef}`) : -1;
    const boundary = textStart >= 0 ? textStart : part.endsWith("\n\n") && namedAttachment ? part.length - 2 : -1;
    if (boundary >= 0) {
      const suffix = part.slice(boundary + 2);
      return [attachmentSeparator, ...(suffix ? [suffix] : []), ...parts.slice(i + 1)];
    }
  }
  // 旧稿可能由 SDK 展开后没有分界，不能把插在原正文中的字串误当成附件。
  const native = parts.filter(part => typeof part !== "string" &&
    (part.type === "image" || part.type === "video" || part.type === "audio" || part.type === "paste"));
  return native.length ? [attachmentSeparator, ...native] : [];
}

/** 从该会话原有制品解析，不创建副本、不跟随跨会话路径。 */
async function loadOwnedImage(session: AgentSession, ref: string): Promise<ImageContent> {
  const manager = session.sessionManager;
  if (!inputImageRef(ref)) throw new Error("原图片不属于当前会话附件");
  const path = await InternalUrlRouter.instance().locate(ref, { localProtocolOptions: {
    getArtifactsDir: () => manager.getArtifactsDir(), getSessionId: () => manager.getSessionId(),
  } });
  const image = path && await loadImageInput({ path, resolvedPath: path, cwd: manager.getCwd(), autoResize: false });
  if (!image) throw new Error("当前会话的原图片已无法读取");
  return tagImageAttachmentSource({ type: "image", data: image.data, mimeType: image.mimeType }, ref, "image");
}

/** 不传新位置时保留旧偏移；正文缩短时只把越界锚点收至合法边界。 */
function editOffsets(text: string, expected: number[], supplied: number[] | undefined): number[] {
  if (supplied !== undefined) {
    if (!Array.isArray(supplied) || supplied.length !== expected.length) throw new Error("改发不能添加或删除原图片");
    let previous = 0;
    for (const offset of supplied) {
      if (!isInputOffset(text, offset) || offset < previous) throw new Error("改发的图片位置无效");
      previous = offset;
    }
    return supplied;
  }
  return expected.map(offset => {
    const bounded = Math.min(offset, text.length);
    return isInputOffset(text, bounded) ? bounded : bounded - 1;
  });
}

type NativeDraft = Pick<Awaited<ReturnType<AgentSession["navigateTree"]>>, "editorImages" | "editorRichText">;

interface EditInputSelection {
  /** 经过旧回执验证的原生图片原子索引、尾部边界。 */
  doc?: ReturnType<typeof positionedDocument>;
  /** 已验证的新正文偏移。 */
  offsets: number[];
}

/** 仅沿用由原附件原子指向的会话内来源，不把旧绝对路径带进新分支。 */
function ownedSource(image: ImageContent, ref?: string, kind: "image" | "video" = "image"): ImageContent {
  const source = imageAttachmentSource(image);
  if (inputImageRef(ref) || (kind === "video" && ref && /^local:\/\/attached-video-[a-z0-9.-]+$/iu.test(ref))) {
    const keptPath = kind === "video" ? ref : undefined;
    if (source?.path === ref && source.kind === kind && source.keptPath === keptPath) return image;
    return tagImageAttachmentSource(image, ref, kind, {
      keptPath, videoId: source?.kind === kind && (source.path === ref || source.keptPath === ref) ? source.videoId : undefined,
    });
  }
  // 原生导航还会从旧隐藏消息回收来源；未获该条目的会话内授权时只沿用图像内容。
  return source ? { type: "image", data: image.data, mimeType: image.mimeType } : image;
}

/** 在改写叶之前校验用户提交的位置，避免非法偏移触发导航或写入。 */
export function editInputSelection(user: NativeUser, receipts: InputReceipt[] | undefined, text: string, supplied?: number[]): EditInputSelection {
  const positioned = receipts?.filter(item => item.kind === "image" && item.offset !== undefined);
  const doc = positioned?.length && receipts ? positionedDocument(user, receipts) : undefined;
  if (positioned?.length && !doc) throw new Error("无法核对改发消息的原图片");
  const offsets = editOffsets(text, positioned?.map(item => item.offset!) ?? [], supplied);
  if (!text.trim() && !offsets.length) throw new Error("消息不能为空");
  return { doc, offsets };
}

/** 复用导航回收的图文；只重建新正文、尾部与其本轮媒体编号。 */
export async function prepareEditedInput(session: AgentSession, user: NativeUser, receipts: InputReceipt[] | undefined,
  text: string, { doc, offsets }: EditInputSelection, draft: NativeDraft): Promise<PreparedInput> {
  const originalImages = draft.editorImages ?? [];
  const audios = Array.isArray(user.content) ? user.content.filter(part => part.type === "audio") : [];
  const vision = session.model?.input.includes("image") === true;
  // 导航目标限定为用户条目，原生 readMessageRichText 只返回平坦原子列表。定位图片沿用核过回执的同一文档。
  const rawTail = doc ? doc.parts.slice(doc.end) : legacyTail(Array.isArray(draft.editorRichText) ? draft.editorRichText : [], receipts);
  const oldSuffix = doc ? undefined : richTextToPlainCopy(rawTail).trimEnd();
  // 旧版气泡显示附件的文本尾部；原样从编辑器带回时，不再次把它当作者正文。
  if (oldSuffix && text.endsWith(oldSuffix)) text = text.slice(0, -oldSuffix.length);
  const richText: UserPart[] = [];
  const images: ImageContent[] = [];
  const indexed = new Map<number | string, number>();
  const mappedReceipts = receipts?.map(item => !vision && item.kind === "image" && item.delivery === "original"
    ? { ...item, delivery: "reference" as const } : item);
  async function imagePart(part: ImagePart | undefined, ref: string): Promise<UserPart> {
    if (!vision) return imageReferencePart(ref);
    const key = part?.n ?? ref;
    let n = indexed.get(key);
    if (n === undefined) {
      const original = part && originalImages[part.n - 1];
      const image = original ? ownedSource(original, ref) : await loadOwnedImage(session, ref);
      n = images.push(image);
      indexed.set(key, n);
    }
    return { type: "image", n, link: ref, ...(part?.dims && { dims: part.dims }) };
  }
  let start = 0;
  for (let i = 0; i < offsets.length; i++) {
    const offset = offsets[i]!;
    const hit = doc!.positions[i]!;
    const part = doc!.parts[hit.index]!;
    if (offset > start) richText.push(text.slice(start, offset));
    richText.push(await imagePart(typeof part !== "string" && part.type === "image" ? part : undefined, hit.receipt.ref!));
    const receiptIndex = mappedReceipts!.indexOf(hit.receipt);
    const sourceIndex = receiptIndex >= 0 ? receiptIndex : receipts!.indexOf(hit.receipt);
    mappedReceipts![sourceIndex] = { ...hit.receipt, offset, delivery: vision ? "original" : "reference" };
    start = offset;
  }
  if (start < text.length) richText.push(text.slice(start));

  for (const part of rawTail) {
    if (typeof part === "string") { richText.push(part); continue; }
    if (part.type === "image" && !vision) {
      richText.push(inputImageRef(part.link) ? imageReferencePart(part.link)
        : { type: "md", data: "附件（图片）：当前模型不支持图片" });
      continue;
    }
    if (part.type === "video" || part.type === "image") {
      let n = indexed.get(part.n);
      const original = originalImages[part.n - 1];
      if (n === undefined && original && (part.type === "video" || vision)) {
        n = images.push(ownedSource(original, part.link, part.type));
        indexed.set(part.n, n);
      }
      const { ref: _ref, ...unbound } = part;
      richText.push(n === undefined ? unbound : { ...unbound, n });
      continue;
    }
    if (part.type === "audio" || part.type === "paste") {
      const { ref: _ref, ...unbound } = part;
      richText.push(unbound);
    } else richText.push(part);
  }
  if (!doc && vision) for (let i = 0; i < originalImages.length; i++) {
    if (!indexed.has(i + 1)) images.push(ownedSource(originalImages[i]!));
  }
  return { message: text.trim() ? text : "请查看所附内容。", options: { richText,
    ...(images.length && { images }), ...(audios.length && { audios }) }, receipts: mappedReceipts };
}
