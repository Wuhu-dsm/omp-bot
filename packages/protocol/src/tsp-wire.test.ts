import { describe, expect, it } from "vitest";
import {
  TSP_APC_ID,
  TSP_DEFAULT_APC_LIMIT,
  TSP_DEFAULT_CREDITS,
  TSP_KINDS,
  TSP_REGION_IDS,
  TSP_STANDARD_FEATURES,
  TSP_TEXT_KINDS,
  TSP_VERSION,
  TspStreamDecoder,
  buildHelloReply,
  encodeTspApc,
  encodeTspJson,
  encodeTspOsc877,
  stringifyTspJson,
  utf8ByteLength,
  type TspFrame,
  type TspOp,
} from "./tsp-wire";

const encoder = new TextEncoder();

describe("tsp-wire constants and handshake helpers", () => {
  it("matches upstream OMP v19.8.9 wire constants and all 52 component kinds", () => {
    expect(TSP_VERSION).toBe(1);
    expect(TSP_APC_ID).toBe("tsp");
    expect(TSP_DEFAULT_APC_LIMIT).toBe(65_536);
    expect(TSP_DEFAULT_CREDITS).toBe(2);
    expect(TSP_REGION_IDS).toEqual({ main: "main", dock: "dock", layer: "layer" });
    expect(TSP_KINDS).toHaveLength(52);
    expect(new Set(TSP_KINDS).size).toBe(52);
    expect(TSP_KINDS[0]).toBe("col");
    expect(TSP_KINDS[51]).toBe("el");
    expect(TSP_TEXT_KINDS).toEqual([
      "text",
      "md",
      "code",
      "ansi",
      "math",
      "editor",
      "input",
      "shimmer",
      "doc",
    ]);
  });

  it("builds a valid hello reply advertising all 52 kinds and standard features", () => {
    const reply = buildHelloReply({ term: "omp-bot-desktop", cols: 120, dark: true });
    expect(reply.r).toBe("hello");
    expect(reply.v).toBe(1);
    expect(reply.term).toBe("omp-bot-desktop");
    expect(reply.kinds).toEqual([...TSP_KINDS]);
    expect(reply.features).toEqual([...TSP_STANDARD_FEATURES]);
    expect(reply.apc).toBe(TSP_DEFAULT_APC_LIMIT);
    expect(reply.credits).toBe(TSP_DEFAULT_CREDITS);
    expect(reply.cols).toBe(120);
    expect(reply.dark).toBe(true);
  });
});

describe("stringifyTspJson surrogate sanitization", () => {
  it("replaces lone UTF-16 surrogates with U+FFFD while preserving valid emoji and escaped literals", () => {
    const payload = {
      loneHigh: `a\uD800b`,
      loneLow: `c\uDC00d`,
      validEmoji: "hello 😀🚀 中文",
      mixed: `x\uD83D😀\uDE00y`,
      literalEscape: "\\ud800",
      doubleBackslashThenLone: `\\\uD800`,
    };

    const json = stringifyTspJson(payload);
    expect(json).not.toMatch(/(?<!\\)\\ud[89a-f][0-9a-f]{2}/i);

    const parsed = JSON.parse(json) as typeof payload;
    expect(parsed.loneHigh).toBe("a\ufffdb");
    expect(parsed.loneLow).toBe("c\ufffdd");
    expect(parsed.validEmoji).toBe("hello 😀🚀 中文");
    expect(parsed.mixed).toBe("x\ufffd😀\ufffdy");
    expect(parsed.literalEscape).toBe("\\ud800");
    expect(parsed.doubleBackslashThenLone).toBe("\\\ufffd");
  });
});

describe("OSC 877 encode/decode round-trip", () => {
  it("round-trips BEL-terminated and ST-terminated OSC 877 replies and events", () => {
    const hello = buildHelloReply({ term: "omp-bot", cols: 100, dark: true });
    const wireHello = encodeTspOsc877("r", hello);
    expect(wireHello.startsWith("\x1b]877;tsp;r;")).toBe(true);
    expect(wireHello.endsWith("\x07")).toBe(true);

    const sendEvent = { ev: "send", sf: "s:1", id: "dock/composer/input", text: "你好 😀" } as const;
    const wireEvent = encodeTspOsc877("e", sendEvent);
    const stTerminatedAck = `\x1b]877;tsp;e;${stringifyTspJson({ ev: "ack", sf: "s:1", s: 7 })}\x1b\\`;

    const decoder = new TspStreamDecoder();
    const outputs = decoder.feed(wireHello + wireEvent + stTerminatedAck);

    expect(outputs).toHaveLength(3);
    expect(outputs[0]).toMatchObject({
      kind: "message",
      framing: "osc877",
      message: { verb: "r", payload: hello },
    });
    expect(outputs[1]).toMatchObject({
      kind: "message",
      framing: "osc877",
      message: { verb: "e", payload: sendEvent },
    });
    expect(outputs[2]).toMatchObject({
      kind: "message",
      framing: "osc877",
      message: { verb: "e", payload: { ev: "ack", sf: "s:1", s: 7 } },
    });
  });
});

describe("TspStreamDecoder incremental UTF-8 streaming and chunk reassembly", () => {
  it("decodes interleaved ANSI, split escape sequences, and split 4-byte UTF-8 emoji 1 byte at a time", () => {
    const openWire = encodeTspJson("o", { id: "s:1", mode: "inline", title: "会话 😀" });
    const framePayload: TspFrame = {
      sf: "s:1",
      s: 1,
      ops: [
        ["add", "m1", "main", null, { id: "m1", k: "md", p: { text: "边界验证 🚀 中文\n第二行" } }],
        ["focus", "m1"],
      ],
    };
    const frameWire = encodeTspJson("f", framePayload);
    const oscEvent = encodeTspOsc877("e", { ev: "ack", sf: "s:1", s: 1 });
    const stream = `\x1b[?25l\x1b]11;?\x1b\\plain text\r\n${openWire}\x1b[32mnoise\x1b[0m${frameWire}\x1b${oscEvent}`;

    const bytes = encoder.encode(stream);
    const decoder = new TspStreamDecoder();
    const collected = [];
    for (let i = 0; i < bytes.length; i++) {
      collected.push(...decoder.feed(bytes.subarray(i, i + 1)));
    }

    expect(decoder.pendingChunkCount()).toBe(0);
    expect(collected).toHaveLength(3);
    expect(collected[0]).toMatchObject({
      kind: "message",
      framing: "apc",
      message: { verb: "o", payload: { id: "s:1", mode: "inline", title: "会话 😀" } },
    });
    expect(collected[1]).toMatchObject({
      kind: "message",
      framing: "apc",
      message: { verb: "f", payload: framePayload },
    });
    expect(collected[2]).toMatchObject({
      kind: "message",
      framing: "osc877",
      message: { verb: "e", payload: { ev: "ack", sf: "s:1", s: 1 } },
    });
  });

  it("reassembles >15 KiB chunked frames with parameter-like text and multi-byte UTF-8 without splitting code points", () => {
    const lines: string[] = [];
    for (let i = 0; i < 420; i++) {
      lines.push(`+${String(i).padStart(4, "0")} key_${i}=value_${i}; 中文验证 😀 marker_${i}`);
    }
    const bigText = lines.join("\n");
    const ops: TspOp[] = [["add", "diff-1", "main", null, { id: "diff-1", k: "diff", p: { text: bigText } }]];
    const frame: TspFrame = { sf: "s:1", s: 1, ops };

    const limit = 15_360;
    const wire = encodeTspApc("f", stringifyTspJson(frame), undefined, limit);
    const rawSequences = wire.split("\x1b\\").filter((part) => part.length > 0);
    expect(rawSequences.length).toBeGreaterThanOrEqual(2);
    for (const seq of rawSequences) {
      expect(seq.startsWith("\x1b_tsp;f;c=")).toBe(true);
      const bodyStart = seq.indexOf(";", seq.indexOf("c=")) + 1;
      const afterC = seq.slice(bodyStart);
      const body = afterC.startsWith("m=1;") ? afterC.slice(4) : afterC;
      expect(utf8ByteLength(body)).toBeLessThanOrEqual(limit);
      expect(/^[A-Za-z0-9_]+=[^;]*;/.test(body)).toBe(false);
    }

    const decoder = new TspStreamDecoder();
    const firstChunk = `${rawSequences[0]}\x1b\\`;
    expect(decoder.feed(firstChunk)).toEqual([]);
    expect(decoder.pendingChunkCount()).toBe(1);

    const remaining = rawSequences.slice(1).map((s) => `${s}\x1b\\`).join("");
    const outputs = decoder.feed(encoder.encode(remaining));
    expect(decoder.pendingChunkCount()).toBe(0);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({
      kind: "message",
      framing: "apc",
      message: { verb: "f", payload: frame },
    });
  });

  it("reassembles >44 KiB chunked base64 blobs preserving id and mime parameters", () => {
    const blobBase64 = "iVBORw0KGgoAAAANSUhEUgAA".repeat(2_200);
    expect(blobBase64.length).toBeGreaterThan(44_000);
    const wire = encodeTspApc(
      "b",
      blobBase64,
      { id: "ff3162314407942bf330abdff19fe92dbf97168fd8140e359e222fdaa9af60b1", mime: "image/png" },
      15_360,
    );

    const bytes = encoder.encode(wire);
    const decoder = new TspStreamDecoder();
    const outputs = [];
    for (let offset = 0; offset < bytes.length; offset += 4_099) {
      outputs.push(...decoder.feed(bytes.subarray(offset, offset + 4_099)));
    }

    expect(decoder.pendingChunkCount()).toBe(0);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({
      kind: "message",
      framing: "apc",
      message: {
        verb: "b",
        payload: {
          id: "ff3162314407942bf330abdff19fe92dbf97168fd8140e359e222fdaa9af60b1",
          mime: "image/png",
          dataBase64: blobBase64,
        },
      },
    });
  });

  it("reports explicit malformed reasons for invalid headers, invalid JSON, invalid shapes, and bounded overflows", () => {
    const decoder = new TspStreamDecoder({
      maxPendingChunks: 2,
      maxPendingBytes: 64,
      maxSequenceBytes: 128,
    });

    const malformed = decoder.feed(
      "\x1b_tsp;badheader\x1b\\" +
        "\x1b_tsp;f;{not-json\x1b\\" +
        '\x1b_tsp;f;{"sf":"s:1","s":0,"ops":[]}\x1b\\' +
        "\x1b_tsp;b;AAAA\x1b\\" +
        '\x1b_tsp;e;{"ev":"toggle","sf":"s:1","id":"n1","collapsed":true,"open":"invalid"}\x1b\\' +
        '\x1b_tsp;z;{"future":1}\x1b\\',
    );

    expect(malformed.map((m) => (m.kind === "malformed" ? m.reason : m.kind))).toEqual([
      "invalid-header",
      "invalid-json",
      "invalid-message",
      "invalid-message",
      "invalid-message",
      "unknown",
    ]);

    // Chunk verb mismatch drops the pending sequence cleanly.
    const mismatch = decoder.feed("\x1b_tsp;f;c=v1;m=1;{\"sf\":\x1b\\\x1b_tsp;o;c=v1;\"s:1\"}\x1b\\");
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]).toMatchObject({ kind: "malformed", reason: "chunk-verb-mismatch" });
    expect(decoder.pendingChunkCount()).toBe(0);

    // Chunk count limit overflow.
    expect(decoder.feed("\x1b_tsp;f;c=a;m=1;1234\x1b\\")).toEqual([]);
    expect(decoder.feed("\x1b_tsp;f;c=b;m=1;1234\x1b\\")).toEqual([]);
    expect(decoder.pendingChunkCount()).toBe(2);
    const countOverflow = decoder.feed("\x1b_tsp;f;c=c;m=1;1234\x1b\\");
    expect(countOverflow).toHaveLength(1);
    expect(countOverflow[0]).toMatchObject({ kind: "malformed", reason: "chunk-limit-exceeded" });

    decoder.reset();
    expect(decoder.pendingChunkCount()).toBe(0);

    // Chunk byte limit overflow.
    expect(decoder.feed(`\x1b_tsp;f;c=big;m=1;${"a".repeat(40)}\x1b\\`)).toEqual([]);
    const bytesOverflow = decoder.feed(`\x1b_tsp;f;c=big;${"b".repeat(40)}\x1b\\`);
    expect(bytesOverflow).toHaveLength(1);
    expect(bytesOverflow[0]).toMatchObject({ kind: "malformed", reason: "chunk-bytes-exceeded" });
    expect(decoder.pendingChunkCount()).toBe(0);

    // Single sequence byte limit overflow still allows subsequent valid messages to parse.
    const seqOverflow = decoder.feed(
      `\x1b_tsp;f;${"x".repeat(200)}\x1b\\` +
        encodeTspJson("x", { id: "s:1", keep: false }),
    );
    expect(seqOverflow).toHaveLength(2);
    expect(seqOverflow[0]).toMatchObject({ kind: "malformed", reason: "sequence-bytes-exceeded" });
    expect(seqOverflow[1]).toMatchObject({
      kind: "message",
      message: { verb: "x", payload: { id: "s:1", keep: false } },
    });
  });

  it("never splits UTF-8 code points or emits parameter-like chunk prefixes under tight limits and preserves unknown fields", () => {
    const tightBody = stringifyTspJson({
      id: "s:1",
      mode: "inline",
      title: "😀🚀中文foo=bar;baz=1;end",
      futureExt: { v: 2 },
    });
    const wire = encodeTspApc("o", tightBody, undefined, 10);
    const chunks = wire.split("\x1b\\").filter((part) => part.length > 0);
    expect(chunks.length).toBeGreaterThan(4);
    for (const chunk of chunks) {
      expect(chunk).not.toContain("\ufffd");
    }

    const decoder = new TspStreamDecoder();
    const outputs = decoder.feed(wire);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({
      kind: "message",
      framing: "apc",
      message: {
        verb: "o",
        payload: {
          id: "s:1",
          mode: "inline",
          title: "😀🚀中文foo=bar;baz=1;end",
          futureExt: { v: 2 },
        },
      },
    });
  });
});
