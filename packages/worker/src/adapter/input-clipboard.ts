/** 桌面剪贴内容只在隔离 Worker 内转换；原生 OMP 实体从不变成本机读取权限。 */
import {
  decodeRichTextClipboardHtml, decodeRichTextJson, encodeRichTextClipboard, richTextToPlainCopy,
  type DecodedRichTextClipboard,
} from '@oh-my-pi/pi-coding-agent/atoms';
import { detectPastedSecrets } from '@oh-my-pi/pi-coding-agent/secrets/detect';
import { htmlToPaste } from '@oh-my-pi/pi-coding-agent/utils/html-paste';
import type { ImageContent } from '@oh-my-pi/pi-ai';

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
} | {
  /** 非位图没有通用可移植媒体实体，只复制路径引用。 */ kind: 'reference';
  /** 通过主进程资产授权复核的引用。 */ path: string;
} | {
  /** 保留原生折叠粘贴实体。 */ kind: 'paste';
  /** 原始粘贴文本。 */ text: string;
  /** 原生 XML 包裹标志。 */ wrapped?: boolean;
};

const replacement = '[REDACTED]';

/** 仅输出可信文本投影，不把 SDK 匹配出的原值用在提示或标记中。 */
function mask(text: string): string {
  let result = '';
  let cursor = 0;
  for (const span of detectPastedSecrets(text)) {
    result += text.slice(cursor, span.start) + replacement;
    cursor = span.end;
  }
  return cursor ? result + text.slice(cursor) : text;
}

function isList(rich: Rich): rich is readonly Rich[] {
  return Array.isArray(rich);
}

/** 只投影编辑器能安全接受的文字和真实位图；链接与旧会话的秘密引用不引发动作。 */
function projectRich(value: Rich, bitmaps: readonly (ImageContent | undefined)[], images: ImageContent[]): string {
  if (typeof value === 'string') return value;
  if (isList(value)) return value.map(part => projectRich(part, bitmaps, images)).join('');
  switch (value.type) {
    case 'secret': return '';
    case 'paste': return projectRich(value.content, bitmaps, images);
    case 'image':
    case 'video': {
      const bitmap = bitmaps[value.n - 1];
      if (bitmap) {
        images.push(bitmap);
        if (value.type === 'image') return '';
        return value.link ? `[视频预览帧] ${value.link}` : '[剪贴板只提供视频预览帧]';
      }
      return value.link ?? (value.type === 'image' ? '[未提供图片原件]' : '[未提供视频原件]');
    }
    default: return richTextToPlainCopy(value);
  }
}

/** 优先使用 OMP MIME，再使用内嵌 OMP 实体或原生 HTML 转换，最后回退纯文字。 */
export function decodeInputClipboard(source: ClipboardTextSource): {
  /** 转为普通编辑文本，发现秘密时只留下脱敏投影。 */ text: string;
  /** 按粘贴出现顺序排列的内嵌位图。 */ images: ImageContent[];
  /** 用户需要明确接受脱敏结果。 */ sensitive: boolean;
} {
  const images: ImageContent[] = [];
  const structured = source.rich ? decodeRichTextJson(source.rich) : undefined;
  let text: string | undefined;
  if (structured !== undefined) {
    const html = source.html ? decodeRichTextClipboardHtml(source.html) : undefined;
    text = projectRich(structured, html?.images ?? [], images);
  } else if (source.html) {
    const parts = htmlToPaste(source.html);
    if (parts?.richText !== undefined) text = projectRich(parts.richText, parts.images ?? [], images);
    else if (parts) {
      text = '';
      for (const part of parts) {
        if (typeof part === 'string') text += part;
        else images.push(part);
      }
    }
  }
  const plain = (source.text ?? '').replace(/\r\n?/g, '\n');
  const raw = text === undefined ? plain : text.replace(/\r\n?/g, '\n');
  // HTML 样式可能将同一个密钥拆成多个 Markdown 标记；此时选择脱敏的普通表示。
  if (plain && raw !== plain) {
    const maskedPlain = mask(plain);
    if (maskedPlain !== plain) return { text: maskedPlain, images, sensitive: true };
  }
  const masked = mask(raw);
  return { text: masked, images, sensitive: masked !== raw };
}

/** 通过 SDK 生成完全一致的纯文字、HTML 和 OMP 表示。 */
export function encodeInputClipboard(text: string, attachments: readonly ClipboardCopyPart[]) {
  const parts: Part[] = [mask(text)];
  const images: ImageContent[] = [];
  for (const attachment of attachments) {
    switch (attachment.kind) {
      case 'image':
        parts.push({ type: 'image', n: images.push(attachment.image) });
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
