import { type DesktopNotice, isDesktopRequest } from "@omp-bot/contracts";
import { type BrowserWindow, type IpcMainInvokeEvent, ipcMain } from "electron";
import {
  CHANNEL,
  DESKTOP_ERROR,
  isReplyCursor,
  type ReplyChunk,
  safeErrorMessage,
} from "../transport/protocol.js";
import type { NativeRequests } from "./native-requests.js";
import { ReplyStream } from "./reply-stream.js";
import { WORKBENCH_URL } from "./workbench-origin.js";

interface DocumentState {
  /** 当前文档未读完的分页响应。 */
  readonly streams: Map<number, ReplyStream>;
  /** 文档仍在等待 Main 处理的业务请求数。 */
  active: number;
  /** 页面已安装通知监听器。 */
  listening: boolean;
}

const MAX_IN_FLIGHT_REQUESTS = 64;

/** 只绑定这一个工作台窗口和它实际已提交的顶层文档。 */
export class DesktopIpc {
  readonly #window: BrowserWindow;
  readonly #requests: NativeRequests;
  #document: DocumentState | undefined;
  #next = 1;
  #stopped = false;
  #disconnected = false;
  #controlGeneration = 0;
  #pendingFocus: Extract<DesktopNotice, { type: "focus" }> | undefined;

  constructor(window: BrowserWindow, requests: NativeRequests) {
    this.#window = window;
    this.#requests = requests;
    const contents = window.webContents;
    contents.on("render-process-gone", () => this.#invalidate());
    contents.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame) => {
      if (!isMainFrame) return;
      this.#invalidate();
      if (!this.#stopped && url === WORKBENCH_URL) {
        this.#document = { streams: new Map(), active: 0, listening: false };
      }
    });
    ipcMain.handle(CHANNEL.request, (event, ...args: unknown[]) =>
      args.length === 1 ? this.#dispatch(event, args[0]) : null,
    );
    ipcMain.handle(CHANNEL.more, (event, ...args: unknown[]) =>
      args.length === 1 ? this.#continue(event, args[0]) : null,
    );
    ipcMain.handle(CHANNEL.listen, (event, ...args: unknown[]) =>
      args.length === 0 ? this.#listen(event) : false,
    );
  }

  /** 停止接入；异步原生对话框在返回后也不能再提交。 */
  stop(): void {
    this.#stopped = true;
    this.#invalidate();
    // 关停阶段可能还有 pagehide 发出的镜像；保留只拒绝请求的通道直到窗口销毁。
    this.#window.webContents.once("destroyed", () => {
      ipcMain.removeHandler(CHANNEL.request);
      ipcMain.removeHandler(CHANNEL.more);
      ipcMain.removeHandler(CHANNEL.listen);
    });
  }

  /** 新控制面已就绪；页面沿原有 list 重试恢复，不引入新通知。 */
  controlRecovered(): void {
    this.#disconnected = false;
  }

  /** 普通事件靠快照补齐；只有通知点击和控制面失联需要跨文档保留。 */
  publish(notice: DesktopNotice): void {
    if (this.#stopped || this.#window.isDestroyed()) return;
    if (!("payload" in notice)) {
      if (notice.type === "disconnected") {
        if (!this.#disconnected) {
          this.#disconnected = true;
          this.#controlGeneration += 1;
          this.#document?.streams.clear();
        }
      } else {
        this.#pendingFocus = notice;
      }
    }
    const contents = this.#window.webContents;
    if (
      !this.#document?.listening ||
      contents.isDestroyed() ||
      contents.isCrashed() ||
      contents.mainFrame.url !== WORKBENCH_URL
    )
      return;
    contents.send(CHANNEL.notice, notice);
    if (!("payload" in notice) && notice.type === "focus") this.#pendingFocus = undefined;
  }

  #invalidate(): void {
    this.#document?.streams.clear();
    this.#document = undefined;
  }

  #verifiedDocument(event: IpcMainInvokeEvent): DocumentState | undefined {
    if (!this.#document || this.#window.isDestroyed()) return;
    const contents = this.#window.webContents;
    if (contents.isDestroyed() || contents.isCrashed()) return;
    const frame = event.senderFrame;
    if (
      event.sender !== contents ||
      !frame ||
      frame !== contents.mainFrame ||
      frame.parent !== null ||
      frame.url !== WORKBENCH_URL
    )
      return;
    return this.#document;
  }

  #currentDocument(document: DocumentState): boolean {
    return (
      this.#document === document &&
      !this.#window.isDestroyed() &&
      !this.#window.webContents.isCrashed()
    );
  }

  #listen(event: IpcMainInvokeEvent): boolean {
    const document = this.#verifiedDocument(event);
    if (!document) return false;
    if (!document.listening) {
      document.listening = true;
      if (this.#pendingFocus) this.publish(this.#pendingFocus);
      if (this.#disconnected) this.publish({ type: "disconnected" });
    }
    return true;
  }

  async #dispatch(event: IpcMainInvokeEvent, request: unknown): Promise<ReplyChunk | null> {
    const document = this.#verifiedDocument(event);
    if (!document) return null;
    const id = this.#next++;
    if (!isDesktopRequest(request)) return failure(id, DESKTOP_ERROR.invalid);
    if (document.active + document.streams.size >= MAX_IN_FLIGHT_REQUESTS) {
      return failure(id, DESKTOP_ERROR.request);
    }
    // 异步返回时不再读取 senderFrame；原生确认同时绑定文档和控制面代次。
    const generation = this.#controlGeneration;
    const current = () => generation === this.#controlGeneration && this.#currentDocument(document);
    document.active += 1;
    try {
      const value = await this.#requests.run(request, current);
      if (!this.#currentDocument(document)) return null;
      if (generation !== this.#controlGeneration) return failure(id, DESKTOP_ERROR.disconnected);
      const stream = new ReplyStream(id, JSON.stringify({ ok: true, value }));
      const chunk = stream.take();
      if (chunk && !chunk.last) document.streams.set(id, stream);
      return chunk;
    } catch (error) {
      if (!this.#currentDocument(document)) return null;
      return failure(
        id,
        generation === this.#controlGeneration
          ? safeErrorMessage(error)
          : DESKTOP_ERROR.disconnected,
      );
    } finally {
      document.active -= 1;
    }
  }

  #continue(event: IpcMainInvokeEvent, cursor: unknown): ReplyChunk | null {
    const document = this.#verifiedDocument(event);
    if (!document || !isReplyCursor(cursor)) return null;
    const stream = document.streams.get(cursor.id);
    if (!stream) return null;
    const chunk = stream.take(cursor);
    if (chunk?.last) document.streams.delete(cursor.id);
    return chunk;
  }
}

function failure(id: number, message: string): ReplyChunk | null {
  return new ReplyStream(id, JSON.stringify({ ok: false, message })).take();
}
