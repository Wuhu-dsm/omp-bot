import {
  MAX_FRAME_PAYLOAD_BYTES,
  type DecodedFrame,
  type FrameHeader,
} from "./types.ts";

/** 二进制帧前置固定字节数：4 字节总长 + 4 字节头长。 */
const PREFIX_BYTES = 8;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/**
 * 将帧头与帧体编码为长度前缀二进制帧。
 * 布局：[4B totalPayloadLen][4B headerLen][UTF-8 JSON Header][UTF-8 JSON Body]
 */
export function encodeFrame<TBody>(header: FrameHeader, body: TBody): Uint8Array {
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const bodyBytes = textEncoder.encode(JSON.stringify(body ?? null));
  const totalPayloadLen = 4 + headerBytes.byteLength + bodyBytes.byteLength;

  if (totalPayloadLen > MAX_FRAME_PAYLOAD_BYTES) {
    throw new Error(
      `协议帧超出最大字节限制（${totalPayloadLen} > ${MAX_FRAME_PAYLOAD_BYTES}）`,
    );
  }

  const out = new Uint8Array(4 + totalPayloadLen);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, totalPayloadLen, false);
  view.setUint32(4, headerBytes.byteLength, false);
  out.set(headerBytes, PREFIX_BYTES);
  out.set(bodyBytes, PREFIX_BYTES + headerBytes.byteLength);
  return out;
}

/**
 * 流式二进制帧解码器，兼容任意字节切分与粘包输入。
 * 使用分片队列按帧消费字节，避免大帧多分片到达时全量重拷导致的 O(N^2) 退化。
 */
export class FrameDecoder {
  /** 尚未消费完成的分片队列。 */
  private chunks: Uint8Array[] = [];
  /** 队首分片的已消费字节偏移。 */
  private headOffset = 0;
  /** 当前缓存在队列中的总字节数。 */
  private bufferedBytes = 0;

  /** 读取从当前读指针起偏移 offset 处的无符号 32 位大端整数。 */
  private peekUint32(offset: number): number {
    let remaining = offset;
    let chunkIndex = 0;
    let pos = this.headOffset;
    while (chunkIndex < this.chunks.length) {
      const avail = this.chunks[chunkIndex]!.byteLength - pos;
      if (remaining < avail) break;
      remaining -= avail;
      chunkIndex += 1;
      pos = 0;
    }
    pos += remaining;
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      let chunk = this.chunks[chunkIndex]!;
      while (pos >= chunk.byteLength) {
        chunkIndex += 1;
        pos = 0;
        chunk = this.chunks[chunkIndex]!;
      }
      value = (value * 256) + chunk[pos]!;
      pos += 1;
    }
    return value;
  }

  /** 从队首精确消费 length 字节；单分片内直接零拷贝切片。 */
  private consume(length: number): Uint8Array {
    const first = this.chunks[0]!;
    const firstAvail = first.byteLength - this.headOffset;
    if (firstAvail >= length) {
      const slice = first.subarray(this.headOffset, this.headOffset + length);
      this.headOffset += length;
      this.bufferedBytes -= length;
      if (this.headOffset >= first.byteLength) {
        this.chunks.shift();
        this.headOffset = 0;
      }
      return slice;
    }

    const out = new Uint8Array(length);
    let written = 0;
    while (written < length) {
      const head = this.chunks[0]!;
      const avail = head.byteLength - this.headOffset;
      const take = Math.min(avail, length - written);
      out.set(head.subarray(this.headOffset, this.headOffset + take), written);
      written += take;
      this.headOffset += take;
      if (this.headOffset >= head.byteLength) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    this.bufferedBytes -= length;
    return out;
  }

  /**
   * 写入一段原始字节流，并立即解析出其中全部完整协议帧。
   */
  public push(chunk: Uint8Array): DecodedFrame[] {
    if (chunk.byteLength === 0) {
      return [];
    }

    this.chunks.push(chunk);
    this.bufferedBytes += chunk.byteLength;

    const frames: DecodedFrame[] = [];

    while (this.bufferedBytes >= 4) {
      const totalPayloadLen = this.peekUint32(0);

      if (totalPayloadLen < 4 || totalPayloadLen > MAX_FRAME_PAYLOAD_BYTES) {
        this.reset();
        throw new Error(`非法协议帧长度：${totalPayloadLen}`);
      }

      const fullFrameBytes = 4 + totalPayloadLen;
      if (this.bufferedBytes < fullFrameBytes) {
        break;
      }

      const headerLen = this.peekUint32(4);
      if (headerLen === 0 || 4 + headerLen > totalPayloadLen) {
        this.reset();
        throw new Error(`非法帧头长度：${headerLen}（总负载 ${totalPayloadLen}）`);
      }

      const raw = this.consume(fullFrameBytes);
      const bodyStart = PREFIX_BYTES + headerLen;
      const headerJson = textDecoder.decode(raw.subarray(PREFIX_BYTES, bodyStart));
      const bodyJson = textDecoder.decode(raw.subarray(bodyStart, fullFrameBytes));

      const header = JSON.parse(headerJson) as FrameHeader;
      const body = JSON.parse(bodyJson) as unknown;
      frames.push({ header, body });
    }

    return frames;
  }

  /** 清空内部残留字节缓存。 */
  public reset(): void {
    this.chunks = [];
    this.headOffset = 0;
    this.bufferedBytes = 0;
  }
}
