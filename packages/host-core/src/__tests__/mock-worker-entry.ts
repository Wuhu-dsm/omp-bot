import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import {
  FrameDecoder,
  PROTOCOL_VERSION,
  encodeFrame,
  type DecodedFrame,
  type HelloRequestBody,
  type RequestBody,
  type SessionInitParams,
  type SessionStateSnapshot,
  type UiResponseBody,
} from "@omp-bot/protocol";

/**
 * 供 session-pool.test.ts 使用的轻量协议模拟 Worker。
 * 真实走 Named Pipe / UDS 二进制帧协议，支持模拟慢命令、UI 交互与持久化落盘行为。
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i]?.startsWith("--") && argv[i + 1]) {
      map.set(argv[i]!, argv[i + 1]!);
    }
  }
  const pipePath = map.get("--pipe")!;
  const tokenFile = map.get("--token-file")!;
  const cwd = path.resolve(map.get("--cwd") ?? process.cwd());
  const epoch = Number.parseInt(map.get("--runtime-epoch") ?? "1", 10);
  const expectedToken = (await fs.readFile(tokenFile, "utf-8")).trim();
  await fs.rm(tokenFile, { force: true }).catch(() => {});

  let sessionFile: string | null = null;
  let sessionId: string | null = null;
  let initialized = false;
  let isStreaming = false;
  let preview: { anchorId: string; text: string } | undefined;
  let releasePreview: (() => void) | undefined;
  const pendingUi = new Map<string, (res: UiResponseBody) => void>();

  let activeSocket: net.Socket | null = null;
  const send = (kind: string, body: unknown, requestId?: string): void => {
    if (!activeSocket || activeSocket.destroyed) {
      return;
    }
    activeSocket.write(
      encodeFrame(
        { kind: kind as never, requestId, runtimeEpoch: epoch, timestamp: Date.now() },
        body,
      ),
    );
  };

  const server = net.createServer((socket) => {
    const decoder = new FrameDecoder();
    let authed = false;
    socket.on("data", (chunk: Buffer) => {
      const frames: DecodedFrame[] = decoder.push(
        new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      );
      for (const frame of frames) {
        if (!authed) {
          const hello = frame.body as HelloRequestBody;
          if (frame.header.kind !== "hello" || hello.token !== expectedToken) {
            socket.destroy();
            return;
          }
          authed = true;
          activeSocket = socket;
          send("hello_ack", {
            protocolVersion: PROTOCOL_VERSION,
            runtimeEpoch: epoch,
            ompVersion: "19.6.1-mock",
            pid: process.pid,
            cwd,
            nativeInfo: { loaded: true, nativesDir: null, detail: "mock" },
            capabilities: ["ping", "session.init", "session.prompt", "session.abort", "session.get_state",
              "session.list_models", "session.context_preview", "runtime.shutdown"],
          });
          continue;
        }

        const reqId = frame.header.requestId ?? "";
        if (frame.header.kind === "ui_response" && reqId) {
          const resolver = pendingUi.get(reqId);
          pendingUi.delete(reqId);
          resolver?.(frame.body as UiResponseBody);
          continue;
        }
        if (frame.header.kind !== "request") {
          continue;
        }

        const req = frame.body as RequestBody;
        send("accepted", { command: req.command }, reqId);

        if (req.command === "ping") {
          send("result", { ok: true, command: req.command, data: { pong: true } }, reqId);
        } else if (req.command === "session.init") {
          const params = (req.params ?? {}) as SessionInitParams;
          initialized = true;
          preview = undefined;
          sessionId = "mock-sess";
          sessionFile = params.sessionPath ?? (params.ephemeral === false ? path.join(cwd, `lazy-${crypto.randomUUID().slice(0, 6)}.jsonl`) : null);
          const snap: SessionStateSnapshot = {
            initialized,
            sessionId,
            sessionFile,
            provider: params.provider ?? "mock",
            modelId: params.modelId ?? "mock-1",
            isStreaming,
            eventCount: 0,
          };
          send("result", { ok: true, command: req.command, data: snap }, reqId);
        } else if (req.command === "session.prompt") {
          const msg = String(req.params?.message ?? "");
          if (msg === "TRIGGER_UI") {
            const uiReqId = `ui-${crypto.randomUUID().slice(0, 8)}`;
            const waitUi = new Promise<UiResponseBody>((resolve) => {
              pendingUi.set(uiReqId, resolve);
            });
            send("ui_request", { method: "confirm", title: "确认操作", message: "继续？" }, uiReqId);
            void waitUi.then((uiRes) => {
              send("result", { ok: true, command: req.command, data: { completed: !uiRes.cancelled } }, reqId);
            });
          } else if (msg === "HOLD_FOREVER") {
            isStreaming = true;
            send("event", { type: "agent_start" });
          } else {
            send("event", { type: "agent_start" });
            send("event", { type: "message_delta", role: "assistant", deltaKind: "text", delta: `echo:${msg}` });
            const started = req.params?.startedAt;
            if (typeof started === "number") {
              preview = { anchorId: `settled-${msg}`, text: msg };
              send("event", { type: "agent_end", settlement: { anchorId: preview.anchorId, started, ended: Date.now() } });
              releasePreview?.();
              releasePreview = undefined;
            } else send("event", { type: "agent_end" });
            send("result", { ok: true, command: req.command, data: { completed: true } }, reqId);
          }
        } else if (req.command === "session.get_state") {
          send("result", {
            ok: true,
            command: req.command,
            data: { initialized, sessionId, sessionFile, provider: "mock", modelId: "mock-1", isStreaming, eventCount: 0 },
          }, reqId);
        } else if (req.command === "session.list_models") {
          send("result", {
            ok: true,
            command: req.command,
            data: [{ provider: "mock", id: "mock-1", name: "Mock 1", reasoning: false,
              efforts: [], speeds: [], contextWindow: 128000 }],
          }, reqId);
        } else if (req.command === "session.context_preview") {
          const data = preview && req.params?.anchorId === preview.anchorId ? { text: preview.text } : null;
          const reply = () => send("result", { ok: true, command: req.command, data }, reqId);
          // 允许测试明确地把旧查询的回执推迟到下一次结算之后。
          if (req.params?.offset === 1) releasePreview = reply;
          else reply();
        } else if (req.command === "runtime.shutdown") {
          send("result", { ok: true, command: req.command, data: { shuttingDown: true } }, reqId);
          server.close(() => process.exit(0));
        }
      }
    });
  });

  if (process.platform !== "win32") {
    await fs.rm(pipePath, { force: true }).catch(() => {});
  }
  await new Promise<void>((resolve) => server.listen(pipePath, resolve));
  process.stdout.write(`${JSON.stringify({ ready: true, pid: process.pid })}\n`);
}

await main();
