import type { EventEmitter } from "node:events";
import type { Session } from "electron";
import { expect, it, vi } from "vitest";
import type { DesktopIpc } from "../main/desktop-ipc.js";
import { WorkbenchWindow } from "../main/workbench-window.js";

const { shown, focus } = vi.hoisted(() => ({ shown: vi.fn(), focus: vi.fn() }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
      isDestroyed = () => false;
      isMinimized = () => false;
      show = vi.fn();
      focus = focus;
    },
    Tray: class extends EventEmitter {
      setToolTip = vi.fn();
      setContextMenu = vi.fn();
      destroy = vi.fn();
    },
    Menu: { buildFromTemplate: vi.fn() },
    nativeImage: { createFromDataURL: vi.fn() },
    Notification: class extends EventEmitter {
      static isSupported = () => true;
      show() {
        shown(this);
      }
      close() {
        this.emit("close");
      }
    },
  };
});

it("后台请求不抢焦点，点击只定位对应会话；退出后旧提醒失效", () => {
  const shell = new WorkbenchWindow("preload.cjs", {} as Session, vi.fn());
  const publish = vi.fn();
  shell.connect({ publish } as unknown as DesktopIpc);
  shell.notify("甲");
  shell.notify("乙");
  shell.notify("乙");
  expect(shown).toHaveBeenCalledTimes(2);
  expect(focus).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  const [first, second] = shown.mock.calls.map(([item]) => item as EventEmitter);
  second?.emit("click");
  expect(focus).toHaveBeenCalledOnce();
  expect(publish.mock.calls).toEqual([[{ type: "focus", sessionId: "乙" }]]);
  shell.stop();
  first?.emit("click");
  expect(focus).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
});
