import {
  type DesktopNotice,
  type DesktopRequest,
  type DesktopResult,
  isDesktopRequest,
} from "@omp-bot/contracts";
import {
  CHANNEL,
  DESKTOP_ERROR,
  DesktopError,
  decodeReply,
  isDesktopNotice,
  isReplyChunk,
  type ReplyChunk,
  rendererError,
} from "../transport/protocol.js";
import type { NarrowContextBridge, NarrowIpcRenderer, OmpDesktopBridge } from "./bridge.js";

/** 只暴露业务请求与通知，不把 Electron 对象带入网页。 */
export function exposeWorkbench(bridge: NarrowContextBridge, ipc: NarrowIpcRenderer): void {
  const listeners = new Set<(notice: DesktopNotice) => void>();
  let listening = false;
  let focus: Extract<DesktopNotice, { type: "focus" }> | undefined;
  let disconnected = false;

  ipc.on(CHANNEL.notice, (_sender, notice) => {
    if (!isDesktopNotice(notice)) return;
    if (!("payload" in notice)) {
      if (notice.type === "focus" && listeners.size === 0) focus = notice;
      if (notice.type === "disconnected") disconnected = true;
    }
    for (const listener of listeners) listener(notice);
  });

  const api: OmpDesktopBridge = {
    async request<R extends DesktopRequest>(request: R): Promise<DesktopResult<R>> {
      try {
        if (!isDesktopRequest(request)) throw new DesktopError(DESKTOP_ERROR.invalid);
        const first = await readChunk(ipc.invoke(CHANNEL.request, request), 0);
        if (first.last) return decodeReply(first.chunk, "desktop") as DesktopResult<R>;
        const parts = [first.chunk];
        let chunk = first;
        while (!chunk.last) {
          const index = chunk.index + 1;
          chunk = await readChunk(
            ipc.invoke(CHANNEL.more, { id: first.id, index }),
            index,
            first.id,
          );
          parts.push(chunk.chunk);
        }
        return decodeReply(parts.join(""), "desktop") as DesktopResult<R>;
      } catch (error) {
        throw rendererError(error);
      }
    },
    subscribe(listener) {
      if (typeof listener !== "function") throw new DesktopError(DESKTOP_ERROR.invalid);
      listeners.add(listener);
      // 先装好页面监听器，再让 Main 送出尚未交付的定位通知。
      if (!listening) {
        listening = true;
        void ipc.invoke(CHANNEL.listen).then(
          (accepted) => {
            listening = accepted === true;
          },
          () => {
            listening = false;
          },
        );
      }
      if (focus) {
        const pending = focus;
        focus = undefined;
        listener(pending);
      }
      if (disconnected) listener({ type: "disconnected" });
      return () => {
        listeners.delete(listener);
      };
    },
  };

  bridge.exposeInMainWorld("ompDesktop", api);
}

async function readChunk(value: Promise<unknown>, index: number, id?: number): Promise<ReplyChunk> {
  const chunk = await value;
  if (!isReplyChunk(chunk, index, id)) throw new DesktopError(DESKTOP_ERROR.request);
  return chunk;
}
