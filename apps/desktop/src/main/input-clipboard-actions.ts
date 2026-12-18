/** 剪贴板只投递当前工作区凭据，剪贴格式中的路径永远只是编辑文字。 */
import { extname } from 'node:path';
import { isInputOffset, type ImageAnchor, type InputAttachment, type ProviderScope } from '@omp-bot/protocol';
import type { InputApi, InputFile, PastedData, PasteResult } from '../shared/input';
import type { ClipboardCodec, ClipboardCopyPart, ClipboardEncoded, ClipboardTextSource } from './input-clipboard-worker';

export interface NativePaste {
  /** 仅预加载层可信 paste 事件的真实 File 路径。 */ paths?: string[];
  /** 本次明确粘贴授权读取系统 OMP 表示。 */ readRich?: boolean;
}

export interface ClipboardAssetAccess {
  /** 将 IPC 会话范围解析为本窗口已知项目。 */ resolveWorkspace(scope: ProviderScope): Promise<string>;
  /** 导入系统提供的多条拖放或粘贴路径，不接受格式里的路径。 */ adopt(scope: ProviderScope, paths: readonly string[]): Promise<InputFile[]>;
  /** 暂存本次剪贴板携带的原件字节。 */ stage(scope: ProviderScope, files: NonNullable<PastedData['files']>): Promise<InputFile[]>;
  /** 按不透明凭据安全复核实际附件，仅位图加载字节。 */ read(scope: ProviderScope, id: string): Promise<{
    /** 已验证的本地文件或目录。 */ attachment: Exclude<InputAttachment, { kind: 'paste' }>;
    /** 位图的原始字节。 */ bytes?: Uint8Array;
  }>;
}

interface ClipboardServices extends ClipboardAssetAccess {
  /** 锁定版 Worker 编解码。 */ codec: ClipboardCodec;
  /** 从系统剪贴板补齐原生 OMP 数据。 */ readRich(source: ClipboardTextSource): Promise<string | undefined>;
  /** 单独提交纯文本。 */ writeText(text: string): Promise<void>;
  /** 原子提交纯文本、HTML、OMP 表示。 */ writeRich(data: ClipboardEncoded): Promise<void>;
}

export type ClipboardActions = Pick<InputApi, 'copy'> & {
  /** 第三个参数受信任，只能来自隔离预加载层。 */ paste(scope: ProviderScope, data: PastedData, native?: NativePaste): Promise<PasteResult>;
};

const limit = 64 * 1024 * 1024;
const bitmapFormats: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
};
const bitmapExtensions: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};

function checkedText(value?: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error('剪贴板文字格式无效。');
  if (Buffer.byteLength(value) > limit) throw new Error('剪贴板内容超过 64 MB。');
  return value;
}

function copyAnchorIndices(text: string, anchors?: readonly ImageAnchor[]): Map<string, number[]> | undefined {
  if (anchors !== undefined && !Array.isArray(anchors)) throw new Error('待复制的图片位置无效。');
  if (!anchors?.length) return;
  const indices = new Map<string, number[]>();
  let previous = 0;
  for (let index = 0; index < anchors.length; index++) {
    const anchor = anchors[index];
    if (!anchor || typeof anchor.assetId !== 'string' || !anchor.assetId ||
      !isInputOffset(text, anchor.offset) || anchor.offset < previous) {
      throw new Error('待复制的图片位置无效。');
    }
    previous = anchor.offset;
    const matches = indices.get(anchor.assetId);
    if (matches) matches.push(index);
    else indices.set(anchor.assetId, [index]);
  }
  return indices;
}

/** 将剪贴板表示组合为会话草稿的文字与附件，不暴露系统剪贴板通用读写接口。 */
export function createClipboardActions(services: ClipboardServices): ClipboardActions {
  return {
    async paste(scope, data, native) {
      const source: ClipboardTextSource = { text: checkedText(data.text), html: checkedText(data.html), rich: checkedText(data.rich) };
      // 先读取系统快照，再做异步工作区解析，缩小来源剪贴板发生变化的窗口。
      if (!source.rich && native?.readRich) source.rich = checkedText(await services.readRich(source));
      const inline = data.files ?? [];
      if (!Array.isArray(inline)) throw new Error('剪贴板附件格式无效。');
      let size = 0;
      for (const file of inline) {
        if (!(file?.bytes instanceof Uint8Array)) throw new Error('剪贴板附件格式无效。');
        size += file.bytes.byteLength;
      }
      if (size > limit) throw new Error('剪贴板附件超过 64 MB。');
      const cwd = await services.resolveWorkspace(scope);
      const { images, imageOffsets, text, sensitive, threshold } = await services.codec.decode(cwd, source);
      if (images.length !== (imageOffsets?.length ?? 0)) throw new Error('无法还原剪贴板图片位置。');
      const embedded = images.map((image, index) => {
        const extension = bitmapFormats[image.mimeType];
        if (!extension) throw new Error('剪贴板中的图片格式不受支持。');
        const bytes = Buffer.from(image.data, 'base64');
        return { name: `剪贴板图片-${index + 1}.${extension}`, mime: image.mimeType, bytes };
      });
      // Chromium 可能为同一图同时提供 HTML 和 File；配对后仍保留两边的独立出现次数。
      const binary: NonNullable<PastedData['files']> = embedded.slice();
      const matched = new Set<number>();
      for (const file of inline) {
        const duplicate = embedded.findIndex((image, index) => !matched.has(index) && image.bytes.equals(file.bytes));
        if (duplicate < 0) binary.push(file);
        else matched.add(duplicate);
      }
      if (binary.reduce((sum, file) => sum + file.bytes.byteLength, 0) > limit) throw new Error('剪贴板附件超过 64 MB。');
      const adopted = native?.paths?.length ? await services.adopt(scope, native.paths) : [];
      const staged = binary.length ? await services.stage(scope, binary) : [];
      if (staged.length !== binary.length) throw new Error('无法还原剪贴板附件。');
      const imageAnchors: ImageAnchor[] = [];
      for (let index = 0; index < embedded.length; index++) {
        const file = staged[index]!;
        if (file.kind !== 'image') throw new Error('无法还原剪贴板图片位置。');
        imageAnchors.push({ assetId: file.id, offset: imageOffsets![index]! });
      }
      const files = adopted.concat(staged);
      for (let index = 0; index < files.length; index++) {
        if (index >= adopted.length && index < adopted.length + embedded.length) continue;
        const file = files[index]!;
        if (file.kind === 'image') imageAnchors.push({ assetId: file.id, offset: text.length });
      }
      return { text, files, sensitive, threshold, ...(imageAnchors.length > 0 && { imageAnchors }) };
    },
    async copy(scope, text, files, imageAnchors) {
      if (typeof text !== 'string' || !Array.isArray(files)) throw new Error('待复制内容无效。');
      checkedText(text);
      const anchorIndices = copyAnchorIndices(text, imageAnchors);
      const cwd = await services.resolveWorkspace(scope);
      const attachments = new Array<ClipboardCopyPart>(imageAnchors?.length ?? 0);
      let size = Buffer.byteLength(text);
      let missing = attachments.length;
      for (const file of files) {
        if (!file || typeof file.id !== 'string' || !file.id) throw new Error('待复制附件无效。');
        if (file.kind === 'paste') {
          checkedText(file.text);
          size += Buffer.byteLength(file.text);
          if (size > limit) throw new Error('待复制内容超过 64 MB。');
          attachments.push({ kind: 'paste', text: file.text, wrapped: file.mode === 'xml' });
          continue;
        }
        const positions = anchorIndices?.get(file.id);
        if (positions && attachments[positions[0]!]) continue;
        const { attachment, bytes } = await services.read(scope, file.id);
        if (attachment.kind !== 'image') {
          if (positions) throw new Error('待复制的图片位置没有对应的图片附件。');
          attachments.push({ kind: 'reference', path: attachment.path });
          continue;
        }
        const mimeType = bitmapExtensions[extname(attachment.path).toLowerCase()];
        if (!mimeType || !bytes) throw new Error('无法复制图片原件。');
        size += bytes.byteLength * (positions?.length ?? 1);
        if (size > limit) throw new Error('待复制内容超过 64 MB。');
        const image = { type: 'image' as const, mimeType,
          data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') };
        if (positions) {
          for (const index of positions) attachments[index] = { kind: 'image', image, offset: imageAnchors![index]!.offset };
          missing -= positions.length;
        } else attachments.push({ kind: 'image', image });
      }
      if (missing) throw new Error('待复制的图片位置没有对应的图片附件。');
      const encoded = await services.codec.encode(cwd, text, attachments);
      if (attachments.length) await services.writeRich(encoded);
      else await services.writeText(encoded.text);
    },
  };
}
