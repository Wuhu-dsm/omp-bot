/** 将桌面草稿的附件准备为当前会话的原生提示。 */
import { writeFile } from 'node:fs/promises';
import { isInputOffset, type InputReceipt, type SessionPromptParams } from '@omp-bot/protocol';
import type { AgentSession } from '@oh-my-pi/pi-coding-agent';
import type { PromptOptions } from '@oh-my-pi/pi-coding-agent/session/agent-session-types';
import { detectPastedSecrets } from '@oh-my-pi/pi-coding-agent/secrets/detect';
import { locateInputArtifact, prepareMedia } from './input-media-files.ts';
import { attachmentSeparator, imageReferencePart, type UserPart } from './positioned-user-input.ts';

export interface PreparedInput {
  /** SDK 的路由文本，附件的实际文本和媒体由 options 传递。 */
  message: string;
  /** 交给 SDK 写入原生用户消息的富文本和媒体。 */
  options: Pick<PromptOptions, 'richText' | 'images' | 'audios' | 'expandPromptTemplates'>;
  /** 与提交顺序相同的投递回执，不含原文、媒体字节或机器绝对路径。 */
  receipts?: InputReceipt[];
}

const kindLabel = { image: '图片', audio: '音频', video: '视频', file: '文件', folder: '目录' } as const;

interface PositionedImage {
  /** 内核原生图片原子，或不支持视觉时的原件路径说明。 */ part: UserPart;
  /** 对应已核验原件的实际交付方式。 */ receipt: InputReceipt;
}

async function positionedImage(session: AgentSession, path: string, name: string, options: PreparedInput['options']): Promise<PositionedImage> {
  const { ref, delivery, image } = await prepareMedia(session, 'image', path);
  const receipt = { kind: 'image' as const, name: safeName(name, 'image'), delivery, ref };
  if (!image) return { part: imageReferencePart(ref), receipt };
  let dims: { /** 像素宽度。 */ w: number; /** 像素高度。 */ h: number } | undefined;
  try {
    const { width, height } = await new Bun.Image(Bun.file(path)).metadata();
    if (width && height) dims = { w: width, h: height };
  } catch {
    // SDK 尺寸是可选元数据，原图已通过媒体管线检查。
  }
  const n = (options.images ??= []).push(image);
  return { part: { type: 'image', n, link: ref, ...(dims && { dims }) }, receipt };
}


function safeName(name: string, kind: keyof typeof kindLabel): string {
  const leaf = name.split(/[\\/]/).at(-1)?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!leaf || detectPastedSecrets(leaf).length > 0) return kindLabel[kind];
  return leaf.length > 120 ? `${leaf.slice(0, 117)}…` : leaf;
}

async function keepPaste(session: AgentSession, text: string): Promise<string> {
  const url = `local://paste-${crypto.randomUUID()}.md`;
  try {
    await writeFile(await locateInputArtifact(session, url), text, { flag: 'wx' });
    return url;
  } catch {
    throw new Error('无法保存粘贴的会话文件，请保留草稿后重试');
  }
}

/** 对普通输入不做改写；结构化粘贴沿用 SDK 的富文本、密钥检测及 local:// 路由。 */
export async function prepareInput(session: AgentSession, params: SessionPromptParams): Promise<PreparedInput> {
  const { message, attachments, imagePositions } = params;
  if (imagePositions !== undefined) {
    if (!Array.isArray(imagePositions)) throw new Error('图片位置无效');
    let previous = 0;
    for (const item of imagePositions) {
      if (!Number.isSafeInteger(item?.index) || attachments?.[item.index]?.kind !== 'image' ||
          !isInputOffset(message, item.offset) || item.offset < previous) throw new Error('图片位置没有对应的附件或超出正文');
      previous = item.offset;
    }
  }
  if (!attachments?.length) return { message, options: {} };
  if (attachments.some(asset => asset.kind === 'paste' && detectPastedSecrets(asset.text).length > 0)) {
    throw new Error('粘贴包含疑似秘密，请脱敏后再发送');
  }
  const body = message.trim() ? message : '请查看所附内容。';
  const richText: UserPart[] = [];
  const options: PreparedInput['options'] = { richText, expandPromptTemplates: false };
  const receipts: InputReceipt[] = [];
  let placed: Map<number, PositionedImage> | undefined;
  if (imagePositions?.length) {
    placed = new Map();
    let start = 0;
    for (const { index, offset } of imagePositions) {
      if (offset > start) richText.push(message.slice(start, offset));
      let result = placed.get(index);
      if (!result) {
        const asset = attachments[index]!;
        if (asset.kind !== 'image') throw new Error('图片位置没有对应的附件');
        result = await positionedImage(session, asset.path, asset.name, options);
        placed.set(index, result);
      }
      richText.push(result.part);
      receipts.push({ ...result.receipt, offset });
      start = offset;
    }
    if (start < message.length) richText.push(message.slice(start));
  } else {
    richText.push(body);
  }
  let pastes = 0;
  for (let index = 0; index < attachments.length; index++) {
    if (placed?.has(index)) continue;
    const asset = attachments[index]!;
    richText.push(attachmentSeparator);
    if (asset.kind === 'paste') {
      if (asset.mode === 'file') {
        const ref = await keepPaste(session, asset.text);
        richText.push(ref);
        receipts.push({ kind: 'paste', name: '粘贴文本', delivery: 'reference', ref });
      } else {
        richText.push({ type: 'paste', n: ++pastes, content: asset.text, ...(asset.mode === 'xml' && { wrapped: true }) });
        receipts.push({ kind: 'paste', name: '粘贴文本', delivery: 'inline' });
      }
      continue;
    }
    if (asset.kind === 'file' || asset.kind === 'folder') {
      const { kind } = asset;
      // 普通路径是引用而非 @ 读取请求，目录不枚举子项。
      richText.push({ type: 'md', data: `附件（${kindLabel[kind]}）：${asset.path}` });
      receipts.push({ kind, name: safeName(asset.name, kind), delivery: 'reference' });
      continue;
    }
    const { kind, ref, delivery, image, audio, note } = await prepareMedia(session, asset.kind, asset.path);
    receipts.push({ kind, name: safeName(asset.name, kind), delivery, ref });
    if (image) {
      const n = (options.images ??= []).push(image);
      richText.push({ type: kind === 'video' ? 'video' : 'image', n, link: ref });
    } else if (audio) {
      const n = (options.audios ??= []).push(audio);
      const duration = audio.durationSeconds;
      richText.push({ type: 'audio', n, link: ref, ...(duration !== undefined && { duration }) });
    } else {
      richText.push(`附件（${kindLabel[kind]}）：${ref}`);
    }
    if (note) richText.push(`（${note}）`);
  }
  return { message: body, options, receipts };
}
