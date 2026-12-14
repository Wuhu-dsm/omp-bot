/** 同一叶柄上的字节读取、状态核验、覆盖、截断与删除。 */
import { TURN_IMAGE_MAX_BYTES } from "@omp-bot/contracts";
import { type NativeHandle, nativeFiles, winFailure } from "./guarded-native.js";

const blockSize = 1024 * 1024;

function readChunk(handle: NativeHandle, to: Buffer, count: Uint32Array): number {
  const { win } = nativeFiles();
  if (!win.ReadFile(handle, to, to.length, count, null)) throw winFailure("读取真实文件字节失败");
  const read = count[0] ?? 0;
  if (!read) throw new Error("文件在读完前已经结束");
  return read;
}

/** 捕获准确的前像字节（无编码转换或换行转换）。 */
export function readFileImage(handle: NativeHandle, size: bigint): Buffer {
  if (size < 0n || size > BigInt(TURN_IMAGE_MAX_BYTES)) {
    throw new Error("文件超过受管证据镜像上限");
  }
  const bytes = Buffer.allocUnsafe(Number(size));
  const count = new Uint32Array(1);
  for (let offset = 0; offset < bytes.length; ) {
    offset += readChunk(handle, bytes.subarray(offset, offset + blockSize), count);
  }
  return bytes;
}

function rewind(handle: NativeHandle): void {
  const { win } = nativeFiles();
  if (!win.SetFilePointerEx(handle, 0n, null, 0)) throw winFailure("定位安全文件句柄失败");
}

/** 比较整个前像或后像，不为校验再分配与文件等长的缓冲区。 */
export function matchesFileImage(
  handle: NativeHandle,
  size: bigint,
  expected: Uint8Array,
): boolean {
  if (size !== BigInt(expected.byteLength)) return false;
  rewind(handle);
  const bytes = Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength);
  const chunk = Buffer.allocUnsafe(Math.min(bytes.length, blockSize));
  const count = new Uint32Array(1);
  for (let offset = 0; offset < bytes.length; ) {
    const read = readChunk(
      handle,
      chunk.subarray(0, Math.min(chunk.length, bytes.length - offset)),
      count,
    );
    if (!chunk.subarray(0, read).equals(bytes.subarray(offset, offset + read))) return false;
    offset += read;
  }
  return true;
}

/** 在已锁定并查验的同一叶柄覆盖数据，按字节截断，随后冲洗。 */
export function writeFileImage(handle: NativeHandle, size: bigint, bytes: Uint8Array): void {
  const { win } = nativeFiles();
  rewind(handle);
  const count = new Uint32Array(1);
  for (let offset = 0; offset < bytes.byteLength; ) {
    const chunk = bytes.subarray(offset, offset + blockSize);
    if (!win.WriteFile(handle, chunk, chunk.byteLength, count, null))
      throw winFailure("写入文件字节失败");
    const written = count[0] ?? 0;
    if (!written) throw new Error("写入文件字节未取得进展");
    offset += written;
  }
  if (size !== BigInt(bytes.byteLength) && !win.SetEndOfFile(handle)) {
    throw winFailure("截断或扩展文件失败");
  }
  if (!win.FlushFileBuffers(handle)) throw winFailure("冲洗文件字节失败");
}

/** TxF 支持常规句柄删除；关柄后再提交，最后还须相对父柄证实名称消失。 */
export function markFileDeleted(handle: NativeHandle): void {
  const { win } = nativeFiles();
  // FileDispositionInfo 接受一个 BOOLEAN；不要请求覆盖只读属性或 POSIX 替换语义。
  if (!win.SetFileInformationByHandle(handle, 4, Buffer.from([1]), 1)) {
    throw winFailure("无法在安全文件句柄上标记删除");
  }
}
