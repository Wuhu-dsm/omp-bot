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
 */
export class FrameDecoder {
  /** 尚未消费完成的字节缓冲区。 */
  private buffer: Uint8Array = new Uint8Array(0);

  /**
   * 写入一段原始字节流，并立即解析出其中全部完整协议帧。
   */
  public push(chunk: Uint8Array): DecodedFrame[] {
    if (chunk.byteLength === 0) {
      return [];
    }

    const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.byteLength);

    const frames: DecodedFrame[] = [];
    let offset = 0;

    while (merged.byteLength - offset >= 4) {
      const view = new DataView(
        merged.buffer,
        merged.byteOffset + offset,
        merged.byteLength - offset,
      );
      const totalPayloadLen = view.getUint32(0, false);

      if (totalPayloadLen < 4 || totalPayloadLen > MAX_FRAME_PAYLOAD_BYTES) {
        this.buffer = new Uint8Array(0);
        throw new Error(`非法协议帧长度：${totalPayloadLen}`);
      }

      const fullFrameBytes = 4 + totalPayloadLen;
      if (merged.byteLength - offset < fullFrameBytes) {
        break;
      }

      const headerLen = view.getUint32(4, false);
      if (headerLen === 0 || 4 + headerLen > totalPayloadLen) {
        this.buffer = new Uint8Array(0);
        throw new Error(`非法帧头长度：${headerLen}（总负载 ${totalPayloadLen}）`);
      }

      const headerStart = offset + PREFIX_BYTES;
      const bodyStart = headerStart + headerLen;
      const frameEnd = offset + fullFrameBytes;

      const headerJson = textDecoder.decode(merged.subarray(headerStart, bodyStart));
      const bodyJson = textDecoder.decode(merged.subarray(bodyStart, frameEnd));

      const header = JSON.parse(headerJson) as FrameHeader;
      const body = JSON.parse(bodyJson) as unknown;
      frames.push({ header, body });
      offset = frameEnd;
    }

    this.buffer = offset === 0 ? merged : merged.slice(offset);
    return frames;
  }

  /** 清空内部残留字节缓存。 */
  public reset(): void {
    this.buffer = new Uint8Array(0);
  }
}
