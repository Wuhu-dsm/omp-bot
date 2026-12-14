import {
  type DesktopHistory,
  type DesktopNotice,
  type DesktopRequest,
  IPC_MAX_CONTROL_FRAME_BYTES,
  IPC_MAX_TOOL_SPILLED_FRAME_BYTES,
  measureJsonUtf8Bytes,
  type UiEventEnvelope,
} from "@omp-bot/contracts";
import { describe, expect, it, vi } from "vitest";
import { ReplyStream } from "../main/reply-stream.js";
import type { NarrowIpcRenderer, OmpDesktopBridge } from "../preload/bridge.js";
import { exposeWorkbench } from "../preload/workbench.js";
import { CHANNEL, DESKTOP_ERROR, type ReplyCursor } from "../transport/protocol.js";

function sandbox(invoke: NarrowIpcRenderer["invoke"]) {
  let api: OmpDesktopBridge | undefined;
  let receive: ((event: unknown, value: unknown) => void) | undefined;
  exposeWorkbench(
    {
      exposeInMainWorld: (_key, value) => {
        api = value as OmpDesktopBridge;
      },
    },
    {
      invoke,
      on: (_channel, listener) => {
        receive = listener;
      },
    },
  );
  if (!api || !receive) throw new Error("未建立沙箱桥接");
  return { api, receive };
}

describe("沙箱桥接", () => {
  it("按最终 JSON 字节分片，保留转义、代理对和大历史内容", async () => {
    const history: DesktopHistory = { messages: [], next: '中😀"\\\n\u0000'.repeat(18_000) };
    const stream = new ReplyStream(27, JSON.stringify({ ok: true, value: history }));
    const invoke = vi.fn<NarrowIpcRenderer["invoke"]>(async (channel, value) => {
      const frame = stream.take(channel === CHANNEL.more ? (value as ReplyCursor) : undefined);
      expect(frame).not.toBeNull();
      expect(measureJsonUtf8Bytes(frame)).toBeLessThanOrEqual(IPC_MAX_CONTROL_FRAME_BYTES);
      return frame;
    });
    const { api } = sandbox(invoke);
    await expect(api.request({ type: "history", sessionId: "会话" })).resolves.toEqual(history);
  });

  it("拒绝来自另一调用的尾片和超过整帧预算的片段", async () => {
    const invoke = vi
      .fn<NarrowIpcRenderer["invoke"]>()
      .mockResolvedValueOnce({ id: 1, index: 0, chunk: '{"ok":true,', last: false })
      .mockResolvedValueOnce({ id: 2, index: 1, chunk: '"value":null}', last: true })
      .mockResolvedValueOnce({ id: 3, index: 0, chunk: "中".repeat(22_000), last: true });
    const { api } = sandbox(invoke);
    await expect(api.request({ type: "pick" })).rejects.toThrow(DESKTOP_ERROR.request);
    await expect(api.request({ type: "pick" })).rejects.toThrow(DESKTOP_ERROR.request);
  });

  it("不转发直接对账，也不泄漏 Electron 异常里的内部资源", async () => {
    const invoke = vi
      .fn<NarrowIpcRenderer["invoke"]>()
      .mockRejectedValue(new Error("内部磁盘信息"));
    const { api } = sandbox(invoke);
    const forged = {
      type: "decide",
      sessionId: "会话",
      operationId: "操作",
      decision: "accept_receipt",
    };
    await expect(api.request(forged as unknown as DesktopRequest)).rejects.toThrow(
      DESKTOP_ERROR.invalid,
    );
    expect(invoke).not.toHaveBeenCalled();
    await expect(api.request({ type: "list" })).rejects.toThrow(DESKTOP_ERROR.request);
  });

  it("外置工具事件按整份通知的 4 KiB 上限交付", () => {
    const { api, receive } = sandbox(vi.fn<NarrowIpcRenderer["invoke"]>().mockResolvedValue(true));
    const listener = vi.fn();
    api.subscribe(listener);
    const event = (previewText: string): UiEventEnvelope => ({
      eventCursor: 9,
      sessionId: "会话",
      emittedAt: "2026-01-01T00:00:00Z",
      payload: {
        type: "session_event",
        event: {
          type: "tool_execution_end",
          toolCallId: "调用",
          toolName: "Read",
          artifacts: [
            {
              artifactId: "b803edef-b4b3-4f87-ac6d-064e187e3883",
              channel: "content",
              byteLength: 300_000,
              sha256: "a".repeat(64),
              truncated: true,
              previewText,
            },
          ],
        },
      },
    });
    const preview = "x".repeat(IPC_MAX_TOOL_SPILLED_FRAME_BYTES - measureJsonUtf8Bytes(event("")));
    const edge = event(preview);
    receive(undefined, edge);
    receive(undefined, event(`${preview}x`));
    expect(listener.mock.calls).toEqual([[edge]]);
  });

  it("定位通知只交付会话身份，不暴露原生发送器或携带审批", () => {
    const invoke = vi.fn<NarrowIpcRenderer["invoke"]>().mockResolvedValue(true);
    const { api, receive } = sandbox(invoke);
    const listener = vi.fn<(notice: DesktopNotice) => void>();
    const unsubscribe = api.subscribe(listener);
    receive({ privilegedSender: true }, { type: "focus", sessionId: "甲", result: "once" });
    receive({ privilegedSender: true }, { type: "focus", sessionId: "乙" });
    unsubscribe();
    receive({ privilegedSender: true }, { type: "focus", sessionId: "丙" });
    expect(listener.mock.calls).toEqual([[{ type: "focus", sessionId: "乙" }]]);
    const next = vi.fn();
    api.subscribe(next);
    expect(next.mock.calls).toEqual([[{ type: "focus", sessionId: "丙" }]]);
    expect(invoke.mock.calls).toEqual([[CHANNEL.listen]]);
  });
});
