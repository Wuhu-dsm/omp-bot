import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import {
  FrameDecoder,
  PROTOCOL_VERSION,
  encodeFrame,
  type DecodedFrame,
  type SessionStateSnapshot,
} from "@omp-bot/protocol";
import type { SdkSessionController } from "../adapter/sdk-types.ts";
import { WorkerDispatcher } from "../bridge/dispatcher.ts";
import { WorkerPipeServer } from "../bridge/pipe-server.ts";
import { consumeOneTimeToken, verifyOneTimeToken } from "../bridge/token-auth.ts";

/** 用于测试桥接层的模拟会话控制器。 */
function createMockController(): SdkSessionController {
  let state: SessionStateSnapshot = {
    initialized: false,
    sessionId: null,
    sessionFile: null,
    provider: null,
    modelId: null,
    isStreaming: false,
    eventCount: 0,
  };
  return {
    async initSession(params) {
      state = {
        ...state,
        initialized: true,
        sessionId: "mock-session-1",
        provider: params.provider ?? "mock",
        modelId: params.modelId ?? "mock-model",
      };
      return state;
    },
    async prompt() { return true; },
    async abort() { return false; },
    getState() {
      return state;
    },
    async listModels() {
      return [];
    },
    previewContext: () => null,
    async dispose() {},
  };
}

describe("Worker 桥接与鉴权单元验证", () => {
  it("应一次性读取并删除令牌文件且恒定时间校验通过", async () => {
    const tmpFile = path.join(os.tmpdir(), `omp-m0-tok-${crypto.randomUUID()}.txt`);
    await fs.writeFile(tmpFile, "tok-abc-123\n", "utf-8");

    const loaded = await consumeOneTimeToken(tmpFile);
    expect(loaded).toBe("tok-abc-123");
    expect(verifyOneTimeToken(loaded, "tok-abc-123")).toBe(true);
    expect(verifyOneTimeToken(loaded, "tok-wrong")).toBe(false);
    await expect(fs.access(tmpFile)).rejects.toThrow();
  });

  it("有待答问卷时仍可预览已结算内容、停止本轮，迟到回复不会答到下一题", async () => {
    const asked = Promise.withResolvers<string>();
    const preview = Promise.withResolvers<unknown>();
    const completed = Promise.withResolvers<unknown>();
    const api: WorkerDispatcher = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        async prompt() {
          const result = await api.requestUi({ method: "form" });
          return !result.cancelled;
        },
        async abort() { return true; },
        previewContext: query => query?.anchorId === "settled" ? { text: "上一轮" } : null,
      },
      sendFrame(kind, body, extra) {
        if (kind === "ui_request") asked.resolve(extra!.requestId!);
        if (kind === "result" && extra?.requestId === "preview") preview.resolve(body);
        if (kind === "result" && extra?.requestId === "prompt") {
          completed.resolve(body);
        }
      },
      onShutdown: async () => {},
    });
    api.handleRequest("prompt", { command: "session.prompt", params: { message: "开始" } });
    const id = await asked.promise;
    api.handleRequest("preview", { command: "session.context_preview", params: {
      anchorId: "settled", category: "assistant-messages", entry: 0, offset: 0,
    } });
    expect(await preview.promise).toMatchObject({ ok: true, data: { text: "上一轮" } });
    api.handleRequest("stop", { command: "session.abort" });
    api.handleUiResponse(id, { cancelled: false, value: { answers: [["接受"]] } });
    expect(await completed.promise).toMatchObject({ ok: true, data: { completed: false } });
  });

  it("应在 Named Pipe / UDS 上完成握手与两阶段命令回执", async () => {
    const id = crypto.randomUUID();
    const pipePath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\omp-bot-test-${id}`
        : path.join(os.tmpdir(), `omp-bot-test-${id}.sock`);
    const token = crypto.randomBytes(16).toString("hex");

    let dispatcher: WorkerDispatcher | null = null;
    const server = new WorkerPipeServer({
      pipePath,
      expectedToken: token,
      runtimeEpoch: 1,
      ompVersion: "19.6.1-test",
      cwd: process.cwd(),
      nativeInfo: { loaded: true, nativesDir: null, detail: "mock" },
      onRequest: (reqId, body) => dispatcher?.handleRequest(reqId, body),
      onUiResponse: (reqId, body) => dispatcher?.handleUiResponse(reqId, body),
      onDisconnect: () => {},
    });
    dispatcher = new WorkerDispatcher({
      controller: createMockController(),
      sendFrame: (kind, body, extra) => server.sendFrame(kind, body, extra),
      onShutdown: async () => {
        await server.close();
      },
    });

    await server.start();
    const received: DecodedFrame[] = [];

    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection(pipePath, () => {
        socket.write(
          encodeFrame(
            { kind: "hello", timestamp: Date.now() },
            { token, clientName: "unit-test", protocolVersion: PROTOCOL_VERSION },
          ),
        );
      });

      const decoder = new FrameDecoder();
      socket.on("data", (chunk: Buffer) => {
        const frames = decoder.push(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
        for (const frame of frames) {
          received.push(frame);
          if (frame.header.kind === "hello_ack") {
            socket.write(
              encodeFrame(
                { kind: "request", requestId: "req-ping", timestamp: Date.now() },
                { command: "ping" },
              ),
            );
          }
          if (frame.header.kind === "result" && frame.header.requestId === "req-ping") {
            socket.end();
            resolve();
          }
        }
      });
      socket.on("error", reject);
    });

    await server.close();
    expect(received.map((f) => f.header.kind)).toEqual([
      "hello_ack",
      "accepted",
      "result",
    ]);
  });
});
