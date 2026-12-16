/** 剪贴板只投递当前工作区凭据，剪贴格式中的路径永远只是编辑文字。 */
import { extname } from 'node:path';
import type { InputAttachment, ProviderScope } from '@omp-bot/protocol';
import type { ComposerAsset, InputApi, InputFile, PastedData, PasteResult } from '../shared/input';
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
      const { images, text, sensitive, threshold } = await services.codec.decode(cwd, source);
      const embedded = images.map((image, index) => {
        const extension = bitmapFormats[image.mimeType];
        if (!extension) throw new Error('剪贴板中的图片格式不受支持。');
        const bytes = Buffer.from(image.data, 'base64');
        return { name: `剪贴板图片-${index + 1}.${extension}`, mime: image.mimeType, bytes };
      });
      // Chromium 可能为同一图同时提供 HTML 和 File，只对跨表示的重复项去重。
      const binary = [...embedded, ...inline.filter(file => !embedded.some(image =>
        image.mime === file.mime && image.bytes.equals(file.bytes)))];
      if (binary.reduce((sum, file) => sum + file.bytes.byteLength, 0) > limit) throw new Error('剪贴板附件超过 64 MB。');
      const files: ComposerAsset[] = native?.paths?.length ? await services.adopt(scope, native.paths) : [];
      if (binary.length) files.push(...await services.stage(scope, binary));
      return { text, files, sensitive, threshold };
    },
    async copy(scope, text, files) {
      if (typeof text !== 'string' || !Array.isArray(files)) throw new Error('待复制内容无效。');
      checkedText(text);
      const cwd = await services.resolveWorkspace(scope);
      const attachments: ClipboardCopyPart[] = [];
      let size = Buffer.byteLength(text);
      for (const file of files) {
        if (file.kind === 'paste') {
          checkedText(file.text);
          size += Buffer.byteLength(file.text);
          if (size > limit) throw new Error('待复制内容超过 64 MB。');
          attachments.push({ kind: 'paste', text: file.text, wrapped: file.mode === 'xml' });
          continue;
        }
        const { attachment, bytes } = await services.read(scope, file.id);
        if (attachment.kind !== 'image') {
          attachments.push({ kind: 'reference', path: attachment.path });
          continue;
        }
        const mimeType = bitmapExtensions[extname(attachment.path).toLowerCase()];
        if (!mimeType || !bytes) throw new Error('无法复制图片原件。');
        size += bytes.byteLength;
        if (size > limit) throw new Error('待复制内容超过 64 MB。');
        attachments.push({ kind: 'image', image: { type: 'image', mimeType,
          data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') } });
      }
      const encoded = await services.codec.encode(cwd, text, attachments);
      if (attachments.length) await services.writeRich(encoded);
      else await services.writeText(encoded.text);
    },
  };
}
