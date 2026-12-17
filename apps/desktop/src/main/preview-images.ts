/** 只接受已投递给本窗口的图片引用，永不按页面传入的路径读取文件。 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { EventBody, ToolEventPayload, ToolImageRef } from '@omp-bot/protocol';
import type { EvalImageScope } from '../shared/desktop';

const referencePrefix = 'blob:sha256:';
const maxImageBytes = 20 * 1024 * 1024;

interface ImageFormat {
  /** 允许的扩展名，第一个用于另存为的默认文件名。 */
  extensions: readonly string[];
  /** 不解码图片，只核对实际媒体格式的文件标识。 */
  matches(bytes: Buffer): boolean;
}

interface ImageGrant {
  /** 授权事件声明的媒体类型。 */
  mime: string;
  /** 允许的格式及扩展名。 */
  format: ImageFormat;
  /** 只有生成工具授予另存为权限。 */
  generated: boolean;
}

function signature(value: string, offset = 0) {
  const header = Buffer.from(value, 'latin1');
  const end = offset + header.length;
  return (bytes: Buffer) => bytes.length >= end && bytes.compare(header, 0, header.length, offset, end) === 0;
}

const gif87 = signature('GIF87a');
const gif89 = signature('GIF89a');
const riff = signature('RIFF');
const webp = signature('WEBP', 8);
const fileTypeBox = signature('ftyp', 4);
function isAvif(bytes: Buffer) {
  if (bytes.length < 16 || !fileTypeBox(bytes)) return false;
  const boxSize = bytes.readUInt32BE(0);
  if (boxSize < 16 || boxSize > bytes.length) return false;
  const isBrand = (offset: number) => {
    const brand = bytes.readUInt32BE(offset);
    return brand === 0x61766966 || brand === 0x61766973; // avif 或 avis
  };
  if (isBrand(8)) return true;
  for (let offset = 16; offset + 4 <= boxSize; offset += 4) if (isBrand(offset)) return true;
  return false;
}

const formats: Record<string, ImageFormat> = {
  'image/png': { extensions: ['png'], matches: signature('\x89PNG\r\n\x1a\n') },
  'image/jpeg': { extensions: ['jpg', 'jpeg'], matches: signature('\xff\xd8\xff') },
  'image/gif': { extensions: ['gif'], matches: bytes => gif89(bytes) || gif87(bytes) },
  'image/webp': { extensions: ['webp'], matches: bytes => riff(bytes) && webp(bytes) },
  'image/avif': { extensions: ['avif'], matches: isAvif },
  'image/bmp': { extensions: ['bmp'], matches: signature('BM') },
};

/** 与窗口同寿命；只索引授权和类型，不缓存图像内容。 */
export class PreviewImages {
  private readonly grants = new Map<string, ImageGrant>();
  private readonly evalGrants = new Map<string, Map<string, Map<string, ImageGrant>>>();

  constructor(private readonly agentDir: string) {}

  /** 实时事件和冷读记录经过同一授权边界。 */
  record(event: EventBody, session?: string) {
    if (event.type !== 'tool_end' || event.isError) return;
    const payload = event.payload as ToolEventPayload | undefined;
    if (!payload || payload.denied) return;
    if (event.toolName === 'read') {
      const { read } = payload;
      // 图片引用与磁盘文件权限独立；批量的单张图不代表整个结果。
      if (read?.source === 'batch' || read?.result === 'batch' || read?.result === 'error') return;
      this.grant(payload.image, false);
    } else if (event.toolName === 'generate_image' && Array.isArray(payload.generatedImages)) {
      for (const image of payload.generatedImages) this.grant(image, true);
    } else if (event.toolName === 'eval' && session && event.toolCallId && Array.isArray(payload.evalImages) &&
      !(Array.isArray(payload.computer) && payload.computer.some(activity => activity?.capture === 'protected'))) {
      let calls = this.evalGrants.get(session);
      if (!calls) this.evalGrants.set(session, calls = new Map());
      const allowed = new Map<string, ImageGrant>();
      for (const image of payload.evalImages) this.grant(image, false, allowed);
      calls.set(event.toolCallId, allowed);
    }
  }

  /** 删除会话后不保留其 Eval 授权。 */
  clearEval(session: string): void { this.evalGrants.delete(session); }

  private grant(image: ToolImageRef | undefined, generated: boolean, target = this.grants) {
    if (typeof image?.ref !== 'string' || !/^blob:sha256:[0-9a-f]{64}$/.test(image.ref)) return;
    if (typeof image.mimeType !== 'string' || !Object.hasOwn(formats, image.mimeType)) return;
    if (generated || !target.get(image.ref)?.generated) {
      target.set(image.ref, { mime: image.mimeType, format: formats[image.mimeType], generated });
    }
  }

  /** 缺失、替换、超出 SDK 图片上限的快照均不可用，不回退到工作文件。 */
  async load(ref: string, scope?: EvalImageScope): Promise<string | null> {
    const grant = scope === undefined ? this.grants.get(ref)
      : scope && this.evalGrants.get(scope.session)?.get(scope.callId)?.get(ref);
    if (!grant) return null;
    const bytes = await this.readVerified(ref, grant.format);
    return bytes ? `data:${grant.mime};base64,${bytes.toString('base64')}` : null;
  }

  /** 验证本窗口的生成快照后，才让用户选择文件名；保存时复用验证过的字节。 */
  async save(ref: string, choosePath: (extensions: readonly string[]) => Promise<string | null>): Promise<boolean> {
    const grant = this.grants.get(ref);
    if (!grant?.generated) throw new Error('无权保存此图片');
    const bytes = await this.readVerified(ref, grant.format);
    if (!bytes) throw new Error('生成图片快照不可用');
    const target = await choosePath(grant.format.extensions);
    if (target === null) return false;
    if (!grant.format.extensions.includes(extname(target).slice(1).toLowerCase())) {
      throw new Error('文件扩展名与图片格式不符');
    }
    try {
      await writeFile(target, bytes);
      return true;
    } catch (error) {
      throw new Error('无法保存图片', { cause: error });
    }
  }

  /** 页面重载时清空全部图片授权，等待新页面按冷读或实时事件重新登记。 */
  clear() {
    this.grants.clear();
    this.evalGrants.clear();
  }

  private async readVerified(ref: string, format: ImageFormat): Promise<Buffer | null> {
    const hash = ref.slice(referencePrefix.length);
    const path = join(this.agentDir, 'blobs', hash);
    try {
      const entry = await lstat(path);
      if (!entry.isFile() || !entry.size || entry.size > maxImageBytes) return null;
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        // 在同一描述符上限制读取长度，路径被换成其他文件时也不读取。
        const info = await file.stat();
        if (!info.isFile() || info.dev !== entry.dev || info.ino !== entry.ino || info.size !== entry.size) return null;
        const bytes = Buffer.allocUnsafe(info.size);
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
          if (!bytesRead) return null;
          offset += bytesRead;
        }
        if (!format.matches(bytes) || createHash('sha256').update(bytes).digest('hex') !== hash) return null;
        return bytes;
      } finally {
        await file.close();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ELOOP') return null;
      throw new Error('无法读取图片快照', { cause: error });
    }
  }
}
