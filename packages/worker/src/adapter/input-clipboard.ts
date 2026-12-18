/** 桌面剪贴内容只在隔离 Worker 内转换；原生 OMP 实体从不变成本机读取权限。 */
import {
  decodeRichTextClipboardHtml, decodeRichTextJson, encodeRichTextClipboard, richTextToPlainCopy,
  type DecodedRichTextClipboard,
} from '@oh-my-pi/pi-coding-agent/atoms';
import { detectPastedSecrets } from '@oh-my-pi/pi-coding-agent/secrets/detect';
import { htmlToPaste } from '@oh-my-pi/pi-coding-agent/utils/html-paste';
import type { ImageContent } from '@oh-my-pi/pi-ai';
import { isInputOffset } from '@omp-bot/protocol';

type Rich = Parameters<typeof richTextToPlainCopy>[0];
type Part = DecodedRichTextClipboard['richText'][number];

export interface ClipboardTextSource {
  /** 系统纯文本表示。 */ text?: string;
  /** 系统 HTML 表示，可包含内嵌位图。 */ html?: string;
  /** 原生 OMP 富文本 JSON。 */ rich?: string;
}

export type ClipboardCopyPart = {
  /** 按原生 OMP 位图实体复制。 */ kind: 'image';
  /** 已获授权的原始位图。 */ image: ImageContent;
  /** 正文中原始 UTF-16 位置；旧附件不带位置。 */ offset?: number;
} | {
  /** 非位图没有通用可移植媒体实体，只复制路径引用。 */ kind: 'reference';
  /** 通过主进程资产授权复核的引用。 */ path: string;
} | {
  /** 保留原生折叠粘贴实体。 */ kind: 'paste';
  /** 原始粘贴文本。 */ text: string;
  /** 原生 XML 包裹标志。 */ wrapped?: boolean;
};

const replacement = '[REDACTED]';

function rewrite(text: string, spans: Iterable<{ start: number; end: number }>, insert: string, offsets?: number[]): string {
  let result = '';
  let cursor = 0;
  let next = 0;
  for (const { start, end } of spans) {
    const shift = result.length - cursor;
    while (offsets && next < offsets.length && offsets[next]! <= start) offsets[next++]! += shift;
    result += text.slice(cursor, start) + insert;
    // 一个图片原本位于被替换的字符之间时，移至替换后的右边界。
    while (offsets && next < offsets.length && offsets[next]! < end) offsets[next++] = result.length;
    cursor = end;
  }
  if (!cursor) return text;
  const shift = result.length - cursor;
  while (offsets && next < offsets.length) offsets[next++]! += shift;
  return result + text.slice(cursor);
}

function normalize(text: string, offsets?: number[]): string {
  if (!offsets?.length) return text.replace(/\r\n?/g, '\n');
  function* breaks() {
    for (const match of text.matchAll(/\r\n?/g)) yield { start: match.index, end: match.index + match[0].length };
  }
  return rewrite(text, breaks(), '\n', offsets);
}

/** 仅输出可信文本投影，不把 SDK 匹配出的原值用在提示或标记中。 */
function mask(text: string, offsets?: number[]): string {
  return rewrite(text, detectPastedSecrets(text), replacement, offsets);
}

/** 脱敏需要采用纯文本时，对齐富文本中多出的样式字符。 */
function alignPlainOffsets(rich: string, plain: string, offsets: readonly number[]): number[] {
  const mapped: number[] = [];
  let cursor = 0;
  let next = 0;
  let index = 0;
  for (; next < offsets.length && index < plain.length; index++) {
    const at = rich.indexOf(plain[index]!, cursor);
    if (at === -1) break;
    while (next < offsets.length && offsets[next]! <= at) {
      mapped.push(index);
      next++;
    }
    cursor = at + 1;
  }
  // 两种表示可能不是同一文本；此时只对齐剩余的共同后缀。
  let richEnd = rich.length;
  let plainEnd = plain.length;
  if (next < offsets.length) {
    while (richEnd > cursor && plainEnd > index && rich[richEnd - 1] === plain[plainEnd - 1]) {
      richEnd--;
      plainEnd--;
    }
    for (; next < offsets.length; next++) mapped.push(plainEnd + Math.max(0, offsets[next]! - richEnd));
  }
  return mapped;
}

function isList(rich: Rich): rich is readonly Rich[] {
  return Array.isArray(rich);
}

/** 只投影编辑器能安全接受的文字和真实位图；链接与旧会话的秘密引用不引发动作。 */
function projectRich(value: Rich, bitmaps: readonly (ImageContent | undefined)[], append: (part: string | ImageContent) => void): void {
  if (typeof value === 'string') return append(value);
  if (isList(value)) {
    for (const part of value) projectRich(part, bitmaps, append);
    return;
  }
  switch (value.type) {
    case 'secret': return;
    case 'paste': return projectRich(value.content, bitmaps, append);
    case 'image':
    case 'video': {
      const bitmap = bitmaps[value.n - 1];
      if (bitmap) {
        append(bitmap);
        if (value.type === 'image') return;
        return append(value.link ? `[视频预览帧] ${value.link}` : '[剪贴板只提供视频预览帧]');
      }
      return append(value.link ?? (value.type === 'image' ? '[未提供图片原件]' : '[未提供视频原件]'));
    }
    default: return append(richTextToPlainCopy(value));
  }
}

/** 优先使用 OMP MIME，再使用内嵌 OMP 实体或原生 HTML 转换，最后回退纯文字。 */
export function decodeInputClipboard(source: ClipboardTextSource): {
  /** 转为普通编辑文本，发现秘密时只留下脱敏投影。 */ text: string;
  /** 按粘贴出现顺序排列的内嵌位图。 */ images: ImageContent[];
  /** 与位图逐一对应的正文 UTF-16 偏移。 */ imageOffsets?: number[];
  /** 用户需要明确接受脱敏结果。 */ sensitive: boolean;
} {
  const images: ImageContent[] = [];
  let imageOffsets: number[] | undefined;
  let text = '';
  const append = (part: string | ImageContent) => {
    if (typeof part === 'string') text += part;
    else {
      images.push(part);
      (imageOffsets ??= []).push(text.length);
    }
  };
  const structured = source.rich ? decodeRichTextJson(source.rich) : undefined;
  const plain = normalize(source.text ?? '');
  if (structured !== undefined) {
    const html = source.html ? decodeRichTextClipboardHtml(source.html) : undefined;
    projectRich(structured, html?.images ?? [], append);
  } else {
    const parts = source.html ? htmlToPaste(source.html) : undefined;
    if (parts?.richText !== undefined) projectRich(parts.richText, parts.images ?? [], append);
    else if (parts) for (const part of parts) append(part);
    else text = plain;
  }
  const raw = normalize(text, imageOffsets);
  // HTML 样式可能将同一个密钥拆成多个 Markdown 标记；此时选择脱敏的普通表示。
  if (plain && raw !== plain) {
    const spans = detectPastedSecrets(plain);
    if (spans.length) {
      if (imageOffsets) imageOffsets = alignPlainOffsets(raw, plain, imageOffsets);
      text = rewrite(plain, spans, replacement, imageOffsets);
      return { text, images, sensitive: true, ...(imageOffsets && { imageOffsets }) };
    }
  }
  text = mask(raw, imageOffsets);
  return { text, images, sensitive: text !== raw, ...(imageOffsets && { imageOffsets }) };
}

/** 通过 SDK 生成完全一致的纯文字、HTML 和 OMP 表示。 */
export function encodeInputClipboard(text: string, attachments: readonly ClipboardCopyPart[]) {
  let offsets: number[] | undefined;
  for (const part of attachments) {
    if (part.kind !== 'image' || part.offset === undefined) continue;
    const { offset } = part;
    if (!isInputOffset(text, offset) || offset < (offsets?.at(-1) ?? 0)) {
      throw new Error('图片位置无效。');
    }
    (offsets ??= []).push(offset);
  }
  // 在完整正文上脱敏，不能让图片位置把密钥拆成多个片段绕过检测。
  const body = mask(offsets ? normalize(text, offsets) : text, offsets);
  const parts: Part[] = [];
  const images: ImageContent[] = [];
  let cursor = 0;
  let index = 0;
  if (offsets) for (const attachment of attachments) {
    if (attachment.kind !== 'image' || attachment.offset === undefined) continue;
    const offset = offsets[index++]!;
    if (cursor < offset) parts.push(body.slice(cursor, offset));
    parts.push({ type: 'image', n: images.push(attachment.image) });
    cursor = offset;
  }
  parts.push(body.slice(cursor));
  for (const attachment of attachments) {
    switch (attachment.kind) {
      case 'image':
        if (attachment.offset === undefined) parts.push({ type: 'image', n: images.push(attachment.image) });
        break;
      case 'reference':
        parts.push(`\n${mask(attachment.path)}`);
        break;
      case 'paste':
        parts.push('\n', { type: 'paste', n: parts.length, content: mask(attachment.text), wrapped: attachment.wrapped });
        break;
    }
  }
  return encodeRichTextClipboard(parts, images);
}
