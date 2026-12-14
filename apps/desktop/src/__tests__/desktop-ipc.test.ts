import { EventEmitter } from "node:events";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { DesktopIpc } from "../main/desktop-ipc.js";
import type { NativeRequests } from "../main/native-requests.js";
import { WORKBENCH_URL } from "../main/workbench-origin.js";
import { CHANNEL, DESKTOP_ERROR, isReplyChunk } from "../transport/protocol.js";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
      handlers.set(name, callback),
    removeHandler: (name: string) => handlers.delete(name),
  },
  net: {},
}));

function windowFixture() {
  handlers.clear();
  const frame = { url: WORKBENCH_URL, parent: null };
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: frame,
    send: vi.fn(),
    isDestroyed: () => false,
    isCrashed: () => false,
  });
  const window = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow;
  const run = vi.fn<NativeRequests["run"]>();
  const ipc = new DesktopIpc(window, { run } as unknown as NativeRequests);
  contents.emit("did-frame-navigate", {}, WORKBENCH_URL, 200, "OK", true);
  const event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  return { contents, event, frame, run, ipc };
}

describe("Electron IPC 首部隔离", () => {
  it("即便请求字段合法也拒绝子帧、其他窗口和不符的文档", async () => {
    const { event, frame, run, ipc } = windowFixture();
    const request = handlers.get(CHANNEL.request);
    if (!request) throw new Error("缺少业务通道");
    const command = { type: "snapshot", sessionId: "会话" };
    await expect(
      request({ ...event, senderFrame: { ...frame, parent: frame } as never }, command),
    ).resolves.toBeNull();
    await expect(request({ ...event, sender: {} as never }, command)).resolves.toBeNull();
    frame.url = "https://example.invalid/";
    await expect(request(event, command)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    ipc.stop();
  });

  it("渲染崩溃丢弃旧文档的结果，定位待新文档订阅才交付", async () => {
    const { contents, event, run, ipc } = windowFixture();
    const reply = Promise.withResolvers<null>();
    run.mockReturnValue(reply.promise);
    const pending = handlers.get(CHANNEL.request)?.(event, { type: "pick" });
    Object.defineProperty(event, "senderFrame", {
      get() {
        throw new Error("原渲染帧已经释放");
      },
    });
    contents.emit("render-process-gone");
    ipc.publish({ type: "focus", sessionId: "原会话" });
    expect(contents.send).not.toHaveBeenCalled();
    contents.emit("did-frame-navigate", {}, WORKBENCH_URL, 200, "OK", true);
    handlers.get(CHANNEL.listen)?.({
      sender: contents,
      senderFrame: contents.mainFrame,
    } as unknown as IpcMainInvokeEvent);
    expect(contents.send.mock.calls).toEqual([
      [CHANNEL.notice, { type: "focus", sessionId: "原会话" }],
    ]);
    reply.resolve(null);
    await expect(pending).resolves.toBeNull();
    ipc.stop();
  });

  it("丢弃失联前发出的迟到应答和已缓存分片，恢复后刷新不再收到旧断线通知", async () => {
    const { contents, event, run, ipc } = windowFixture();
    const request = handlers.get(CHANNEL.request);
    const more = handlers.get(CHANNEL.more);
    const listen = handlers.get(CHANNEL.listen);
    if (!request || !more || !listen) throw new Error("缺少桌面通道");
    listen(event);
    const project = { cwd: "C:/隔离夹具", branch: null, worktrees: [] };
    run.mockResolvedValueOnce({
      ...project,
      worktrees: Array.from({ length: 2000 }, (_, i) => ({
        cwd: `C:/隔离夹具/${i}`,
        branch: `分支-${i}`,
      })),
    });
    const first = await request(event, { type: "project", cwd: project.cwd });
    if (!isReplyChunk(first, 0) || first.last) throw new Error("夹具未生成后续分片");
    const delayed = Promise.withResolvers<typeof project>();
    run.mockReturnValueOnce(delayed.promise);
    const pending = request(event, { type: "pick" });

    ipc.publish({ type: "disconnected" });
    ipc.controlRecovered();
    delayed.resolve(project);
    await expect(pending).resolves.toMatchObject({
      chunk: JSON.stringify({ ok: false, message: DESKTOP_ERROR.disconnected }),
    });
    expect(more(event, { id: first.id, index: 1 })).toBeNull();

    contents.emit("did-frame-navigate", {}, WORKBENCH_URL, 200, "OK", true);
    listen(event);
    expect(contents.send.mock.calls).toEqual([[CHANNEL.notice, { type: "disconnected" }]]);
    ipc.stop();
  });
});
