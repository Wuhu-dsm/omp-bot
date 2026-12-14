import { EventEmitter } from "node:events";
import type { UtilityProcess } from "electron";
import { describe, expect, it, vi } from "vitest";
import { ControlHost } from "../main/control-host.js";
import { DESKTOP_ERROR } from "../transport/protocol.js";

class UtilityPort extends EventEmitter {
  readonly postMessage = vi.fn();
}

async function readyHost() {
  const ports: UtilityPort[] = [];
  const host = new ControlHost(() => {
    const port = new UtilityPort();
    ports.push(port);
    return port as unknown as UtilityProcess;
  });
  function spawned(index: number) {
    const port = ports[index];
    if (!port) throw new Error("缺少控制面进程");
    return port;
  }
  const port = spawned(0);
  port.emit("spawn");
  port.emit("message", { type: "ready" });
  await host.ready;
  const connection = host.connection;
  if (!connection) throw new Error("缺少已连接的控制面");
  return { host, port, connection, ports, spawned };
}

const command = {
  type: "command",
  envelope: {
    sessionId: "会话",
    clientRequestId: "请求",
    command: { type: "abort" },
  },
} as const;

function reply(port: UtilityPort, id: number, value: unknown) {
  port.emit("message", { id, chunk: JSON.stringify({ ok: true, value }), last: true });
}

describe("桌面控制面退出", () => {
  it("先停止接入，等待实际退出，不重新发出未应答操作", async () => {
    const { host, port, connection, ports } = await readyHost();
    const waiting = connection.request(command);
    const closed = vi.fn();
    const exiting = host.close().then(closed);
    await expect(waiting).rejects.toThrow(DESKTOP_ERROR.disconnected);
    await expect(connection.request({ type: "list" })).rejects.toThrow(DESKTOP_ERROR.disconnected);
    expect(host.connection).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
    expect(port.postMessage.mock.calls).toEqual([
      [{ id: 1, request: command }],
      [{ type: "shutdown" }],
    ]);
    port.emit("exit", 0);
    await exiting;
    expect(closed).toHaveBeenCalledOnce();
    expect(ports).toHaveLength(1);
  });

  it("拒绝超限响应，不把任意 Utility 错误字符串交给界面", async () => {
    const { connection, port } = await readyHost();
    const tooLarge = connection.request({ type: "list" });
    port.emit("message", { id: 1, chunk: "汉".repeat(22_000), last: true });
    await expect(tooLarge).rejects.toThrow(DESKTOP_ERROR.control);
    const privateFailure = connection.request({ type: "list" });
    port.emit("message", { id: 2, chunk: '{"ok":false,"message":"私有异常"}', last: true });
    await expect(privateFailure).rejects.toThrow(DESKTOP_ERROR.control);
  });

  it("确认旧进程退出后恢复一次，迟到回复不能冒充新代响应", async () => {
    const { host, port, connection, ports, spawned } = await readyHost();
    const notice = vi.fn();
    const recovered = vi.fn();
    host.onNotice(notice, recovered);
    const waiting = expect(connection.request(command)).rejects.toThrow(DESKTOP_ERROR.disconnected);
    port.emit("error", new Error("尚未确认退出"));
    expect(ports).toHaveLength(1);
    expect(host.connection).toBe(connection);

    port.emit("exit", 1);
    await waiting;
    expect(notice.mock.calls).toEqual([[{ type: "disconnected" }]]);
    expect(host.connection).toBeUndefined();
    await expect(connection.request(command)).rejects.toThrow(DESKTOP_ERROR.disconnected);
    const replacement = spawned(1);
    replacement.emit("spawn");
    expect(replacement.postMessage).not.toHaveBeenCalled();
    expect(recovered).not.toHaveBeenCalled();

    replacement.emit("message", { type: "ready" });
    const restored = host.connection;
    if (!restored) throw new Error("控制面未恢复");
    expect(recovered).toHaveBeenCalledOnce();
    const list = restored.request({ type: "list" });
    reply(port, 1, { sessions: [{ sessionId: "旧会话" }] });
    const current = {
      project: { cwd: "C:/隔离夹具", branch: null, worktrees: [] },
      sessions: [],
      activeWorkers: 0,
      maxActiveWorkers: 2,
    };
    reply(replacement, 1, current);
    await expect(list).resolves.toEqual(current);
    expect(replacement.postMessage.mock.calls).toEqual([[{ id: 1, request: { type: "list" } }]]);

    replacement.emit("exit", 1);
    expect(notice).toHaveBeenCalledTimes(2);
    expect(host.connection).toBeUndefined();
    expect(ports).toHaveLength(2);
  });

  it("退出期间停止尚未就绪的替代进程，不得开放接入或再次重建", async () => {
    const { host, port, ports, spawned } = await readyHost();
    port.emit("exit", 1);
    const notice = vi.fn();
    const recovered = vi.fn();
    host.onNotice(notice, recovered);
    expect(notice.mock.calls).toEqual([[{ type: "disconnected" }]]);
    const replacement = spawned(1);
    const closed = vi.fn();
    const closing = host.close().then(closed);
    expect(replacement.postMessage).not.toHaveBeenCalled();
    replacement.emit("spawn");
    replacement.emit("message", { type: "ready" });
    expect(host.connection).toBeUndefined();
    expect(recovered).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(replacement.postMessage.mock.calls).toEqual([[{ type: "shutdown" }]]);

    replacement.emit("exit", 0);
    await closing;
    expect(closed).toHaveBeenCalledOnce();
    expect(ports).toHaveLength(2);
  });
});
