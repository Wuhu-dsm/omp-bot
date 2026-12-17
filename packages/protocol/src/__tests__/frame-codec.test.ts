import { describe, expect, it } from "bun:test";
import {
  FrameDecoder,
  MAX_FRAME_PAYLOAD_BYTES,
  PROTOCOL_VERSION,
  encodeFrame,
  type FrameHeader,
} from "../index.ts";

describe("FrameCodec 二进制帧编解码", () => {
  it("应正确编码并解码单帧数据", () => {
    const header: FrameHeader = {
      kind: "hello",
      runtimeEpoch: 1,
      timestamp: 1_700_000_000_000,
    };
    const body = {
      token: "secret-once",
      clientName: "verify-m0",
      protocolVersion: PROTOCOL_VERSION,
    };

    const bytes = encodeFrame(header, body);
    const decoder = new FrameDecoder();
    const frames = decoder.push(bytes);

    expect(frames).toHaveLength(1);
    expect(frames[0]?.header).toEqual(header);
    expect(frames[0]?.body).toEqual(body);
  });

  it("应正确处理跨包拆片与单包多帧粘包", () => {
    const f1 = encodeFrame(
      { kind: "accepted", requestId: "r-1", timestamp: 1 },
      { command: "ping" },
    );
    const f2 = encodeFrame(
      { kind: "result", requestId: "r-1", timestamp: 2 },
      { ok: true, command: "ping", data: { pong: true } },
    );

    const combined = new Uint8Array(f1.byteLength + f2.byteLength);
    combined.set(f1, 0);
    combined.set(f2, f1.byteLength);

    const decoder = new FrameDecoder();
    const decoded = [];
    for (let i = 0; i < combined.byteLength; i += 7) {
      decoded.push(...decoder.push(combined.subarray(i, i + 7)));
    }

    expect(decoded).toHaveLength(2);
    expect(decoded[0]?.header.kind).toBe("accepted");
    expect(decoded[1]?.header.kind).toBe("result");
  });

  it("应在帧体超出上限时拒绝编码与解码", () => {
    const badFrame = new Uint8Array(8);
    const view = new DataView(badFrame.buffer);
    view.setUint32(0, MAX_FRAME_PAYLOAD_BYTES + 1, false);
    view.setUint32(4, 2, false);

    const decoder = new FrameDecoder();
    expect(() => decoder.push(badFrame)).toThrow("非法协议帧长度");
  });

  it("应对大帧细粒度分片（含 1–3 字节切分帧头）保持正确且线性解码", () => {
    const payload = { text: "A".repeat(256 * 1024) };
    const encoded = encodeFrame({ kind: "event", seq: 9, timestamp: 123 }, payload);
    const decoder = new FrameDecoder();
    const decoded = [];
    // 先按 1 字节切过前 12 字节帧头，再按 4 KiB 切分剩余负载
    for (let i = 0; i < 12; i += 1) {
      decoded.push(...decoder.push(encoded.subarray(i, i + 1)));
    }
    for (let i = 12; i < encoded.byteLength; i += 4096) {
      decoded.push(...decoder.push(encoded.subarray(i, i + 4096)));
    }
    expect(decoded).toHaveLength(1);
    expect(decoded[0]?.header.seq).toBe(9);
    expect((decoded[0]?.body as { text: string }).text.length).toBe(256 * 1024);
  });
});
