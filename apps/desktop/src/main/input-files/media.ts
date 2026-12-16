/** 分类能实际投递的原始媒体；浏览器只接收检查过的栅格图片。 */
import { extname } from 'node:path';
import type { InputMediaKind } from '@omp-bot/protocol';
import { openPinned, verifyPath, type PinnedPath } from './paths';

const formats: Record<string, InputMediaKind> = {
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image',
  '.mp3': 'audio', '.wav': 'audio', '.m4a': 'audio', '.ogg': 'audio', '.opus': 'audio',
  '.flac': 'audio', '.aac': 'audio', '.aiff': 'audio', '.aif': 'audio', '.wma': 'audio',
  '.mp4': 'video', '.mov': 'video', '.mkv': 'video', '.webm': 'video', '.m4v': 'video',
  '.avi': 'video', '.wmv': 'video',
};
const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};
const clipboardExtensions: Record<string, string> = {
  'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a',
  'audio/ogg': '.ogg', 'audio/opus': '.opus', 'audio/flac': '.flac', 'audio/aac': '.aac',
  'audio/aiff': '.aiff', 'audio/x-aiff': '.aiff', 'audio/x-ms-wma': '.wma', 'audio/webm': '.webm',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv', 'video/webm': '.webm',
  'video/x-m4v': '.m4v', 'video/x-msvideo': '.avi', 'video/x-ms-wmv': '.wmv',
};
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const imageExtensions = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' } as const;

/** 单图保证不超过 SDK 上限；其他媒体保留转码空间但限制本机临时占用。 */
export const imageLimit = 20 * 1024 * 1024;
/** 栅格缩略图只就地解码有限的小原图。 */
export const thumbnailLimit = 2 * 1024 * 1024;
/** 每批媒体或粘贴字节的上限。 */
export const mediaLimit = 256 * 1024 * 1024;

/** 普通文件不按原件处理；WebM 由 Worker 的原生媒体探测区分轨道。 */
export function fileKind(path: string): InputMediaKind | 'file' {
  return formats[extname(path).toLowerCase()] ?? 'file';
}

/** 按栅格头识别确切类型，不根据渲染器声明制造图片 URL。 */
export function imageMime(bytes: Buffer): keyof typeof imageExtensions | undefined {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(png) && bytes.toString('ascii', 12, 16) === 'IHDR') return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
}

/** 粘贴的栅格按实际格式写入；其他媒体保留给原生探测，不能以声明冒充图片。 */
export function pastedExtension(name: string, mime: string, bytes: Buffer): string {
  const image = imageMime(bytes);
  if (image) return imageExtensions[image];
  const extension = extname(name).toLowerCase();
  if (mime.startsWith('image/') || imageTypes[extension]) throw new Error('粘贴的图片格式不受支持或内容不匹配');
  return Object.hasOwn(clipboardExtensions, mime) ? clipboardExtensions[mime]! : extension;
}

/** 复核大小并用经过授权的句柄读取有确定上限的字节。 */
export async function picture(pin: PinnedPath, headerOnly = false): Promise<Buffer> {
  if (pin.info.size > BigInt(imageLimit)) throw new Error('图片过大，不能超过 20 MiB');
  const handle = await openPinned(pin);
  const size = Number(pin.info.size);
  const bytes = Buffer.allocUnsafe(headerOnly ? Math.min(32, size) : size);
  try {
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('图片内容已改变，请重新选择');
      offset += bytesRead;
    }
    if (imageMime(bytes) !== imageTypes[extname(pin.path).toLowerCase()]) throw new Error('图片格式不受支持或内容不匹配');
    await verifyPath(pin);
    return bytes;
  } finally { await handle.close(); }
}

/** 只生成静态可显示、没有远程依赖的图片地址。 */
export function imageUrl(bytes: Buffer): string {
  const mime = imageMime(bytes);
  if (!mime) throw new Error('图片格式不受支持或内容不匹配');
  return `data:${mime};base64,${bytes.toString('base64')}`;
}