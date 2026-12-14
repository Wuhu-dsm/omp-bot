import type { DesktopBridge, DesktopNotice, UiEventEnvelope } from "@omp-bot/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { createStore, type StoreApi } from "zustand/vanilla";
import { EditorMirror, welcomeEditorId } from "./editor-mirror.js";
import { readMirror, readPreference, writePreference } from "./preferences.js";
import { desktopListKey } from "./read-models.js";
import {
  type ComposerMode,
  createSessionView,
  type EditorSelection,
  type SessionView,
} from "./session-model.js";
import { applyEvents, applySignal, applySnapshot } from "./session-reducer.js";

/** 工作区会话状态供界面按选择器订阅。 */
export interface WorkbenchState {
  /** 当前打开的会话；空值显示欢迎页。 */
  readonly selected: string | null;
  /** 是否处于断线恢复中。 */
  readonly offline: boolean;
  /** 原生通知发出的最新定位请求。 */
  readonly focus:
    | {
        /** 需要定位的会话。 */ readonly id: string /** 本次定位的唯一标识。 */;
        readonly serial: number;
      }
    | undefined;
  /** 各会话独立的热态。 */
  readonly views: ReadonlyMap<string, SessionView>;
}

/** 让事件、快照和编辑状态只有一个会话作用域的入口。 */
export class WorkbenchConnection {
  readonly store: StoreApi<WorkbenchState>;
  readonly bridge: DesktopBridge;
  readonly queries: QueryClient;
  readonly #mirror: EditorMirror;
  readonly #buffers = new Map<string, UiEventEnvelope[]>();
  readonly #signalCursors = new Map<string, number>();
  readonly #selection = new Map<string, EditorSelection>();
  readonly #loads = new Map<string, Promise<boolean>>();
  readonly #overflows = new Set<string>();
  #unsubscribe: (() => void) | undefined;
  #frame: number | undefined;
  #reconnect: ReturnType<typeof setTimeout> | undefined;
  #generation = 0;
  #focusSerial = 0;
  #listDirty = false;

  constructor(bridge: DesktopBridge, queries: QueryClient) {
    this.bridge = bridge;
    this.queries = queries;
    this.store = createStore<WorkbenchState>(() => ({
      selected: readPreference("selected", null),
      offline: false,
      focus: undefined,
      views: new Map([[welcomeEditorId, createSessionView(readMirror(welcomeEditorId))]]),
    }));
    this.#mirror = new EditorMirror(bridge, (id) => this.store.getState().views.get(id));
  }

  /** 打开页面即订阅，绝不在加载快照之后才监听。 */
  start(): () => void {
    this.#unsubscribe = this.bridge.subscribe(this.#onNotice);
    const { selected } = this.store.getState();
    if (selected) void this.open(selected);
    window.addEventListener("pagehide", this.#mirror.flush);
    return () => {
      this.#unsubscribe?.();
      this.#generation += 1;
      this.#loads.clear();
      if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
      clearTimeout(this.#reconnect);
      window.removeEventListener("pagehide", this.#mirror.flush);
      this.#mirror.flush();
    };
  }

  /** 只读定位，不会发送任何聊天命令或启动内核。 */
  select(id: string | null, notification = false): void {
    this.store.setState({
      selected: id,
      focus: notification && id ? { id, serial: ++this.#focusSerial } : undefined,
    });
    writePreference("selected", id);
    if (id) void this.open(id, notification);
  }

  /** 新登记会话先建立快照水位再发送首条消息；已有会话可请求重新核对。 */
  open(id: string, force = false): Promise<boolean> {
    const current = this.#view(id);
    const pending = this.#loads.get(id);
    if (pending && !force) return pending;
    if (current.phase === "ready" && !force) return Promise.resolve(true);
    this.#set(id, { ...current, phase: "loading", error: undefined });
    const generation = this.#generation;
    const read: Promise<boolean> = this.bridge.request({ type: "snapshot", sessionId: id }).then(
      (snapshot) => {
        if (generation !== this.#generation || this.#loads.get(id) !== read) return false;
        this.#loads.delete(id);
        const view = applySnapshot(this.#view(id), snapshot);
        const pendingEvents = this.#buffers.get(id);
        const refresh: string[] = [];
        const settled = pendingEvents
          ? (this.#flushSession(id, view, pendingEvents, refresh) ?? view)
          : view;
        if (refresh.length) return this.open(id, true);
        this.#set(id, settled);
        this.#mirror.update(id, true);
        if (this.#listDirty) this.#schedule();
        return true;
      },
      (error: unknown) => {
        if (generation !== this.#generation || this.#loads.get(id) !== read) return false;
        this.#loads.delete(id);
        this.#set(id, {
          ...this.#view(id),
          phase: "error",
          error: error instanceof Error ? error.message : "无法读取会话状态。",
        });
        return false;
      },
    );
    this.#loads.set(id, read);
    return read;
  }

  /** 写入普通编辑框或更改工具展开态，绝不接受对话卡输入。 */
  edit(
    id: string,
    change: Partial<Pick<SessionView["mirror"], "editorText" | "toolsExpanded">>,
  ): void {
    const current = this.#view(id);
    const mirror = { ...current.mirror, ...change, revision: current.mirror.revision + 1 };
    this.#set(id, { ...current, mirror });
    this.#mirror.update(id);
  }

  /** 还原同会话模拟粘贴后的光标位置，不抢其他会话焦点。 */
  editorSelection(id: string): EditorSelection | undefined {
    return this.#selection.get(id);
  }

  /** 只保存当前会话的文本选区，不移动焦点。 */
  trackSelection(id: string, selection: EditorSelection): void {
    this.#selection.set(id, selection);
  }

  /** 选择编辑框使用实际支持的发送方式。 */
  setMode(id: string, mode: ComposerMode): void {
    const current = this.#view(id);
    if (current.mode !== mode) this.#set(id, { ...current, mode });
  }

  /** 关闭仅在会话内可见的扩展提示。 */
  dismissNotice(id: string): void {
    const view = this.#view(id);
    this.#set(id, { ...view, notice: undefined });
  }

  readonly #onNotice = (notice: DesktopNotice): void => {
    if (!("payload" in notice)) {
      if (notice.type === "focus") this.select(notice.sessionId, true);
      else this.#disconnect();
      return;
    }
    const { sessionId } = notice;
    let buffer = this.#buffers.get(sessionId);
    if (!buffer) {
      buffer = [];
      this.#buffers.set(sessionId, buffer);
    }
    if (buffer.length === 512) {
      this.#overflows.add(sessionId);
      buffer.splice(0, 256);
    }
    buffer.push(notice);
    this.#schedule();
  };

  #schedule(): void {
    this.#frame ??= requestAnimationFrame(this.#flush);
  }

  readonly #flush = (): void => {
    this.#frame = undefined;
    let views: Map<string, SessionView> | undefined;
    const refresh: string[] = [];
    for (const [id, batch] of this.#buffers) {
      const current = this.store.getState().views.get(id);
      const view = this.#flushSession(id, current, batch, refresh);
      if (view && view !== current) {
        views ??= new Map(this.store.getState().views);
        views.set(id, view);
      }
    }
    if (views) this.store.setState({ views });
    for (const id of refresh) void this.open(id, true);
    if (this.#listDirty) {
      this.#listDirty = false;
      const filter = { queryKey: desktopListKey };
      void this.queries.cancelQueries(filter).then(() => this.queries.invalidateQueries(filter));
    }
  };

  #flushSession(
    id: string,
    current: SessionView | undefined,
    batch: UiEventEnvelope[],
    refresh: string[],
  ): SessionView | undefined {
    batch.sort((a, b) => a.eventCursor - b.eventCursor);
    let view = current;
    let signalCursor = this.#signalCursors.get(id) ?? 0;
    for (const { payload, eventCursor } of batch) {
      if (eventCursor <= signalCursor) continue;
      signalCursor = eventCursor;
      if (payload.type === "ui_signal") {
        view ??= this.#view(id);
        const { signal } = payload;
        const selection = this.#selection.get(id);
        const next = applySignal(view, signal, eventCursor, selection);
        if (next.mirror !== view.mirror) {
          this.#mirror.update(id);
          if (signal.type === "setEditorText" || signal.type === "pasteToEditor") {
            const caret =
              signal.type === "pasteToEditor" && selection
                ? selection[0] + signal.text.length
                : next.mirror.editorText.length;
            this.#selection.set(id, [caret, caret]);
          }
        }
        view = next;
      }
      this.#listDirty ||= affectsIndex(payload);
    }
    this.#signalCursors.set(id, signalCursor);
    if (view?.phase === "loading") return view;
    this.#buffers.delete(id);
    const overflow = this.#overflows.delete(id);
    if (view?.phase !== "ready") return view;
    const result = applyEvents(view, batch);
    if (overflow || result.gap || result.interrupted) {
      refresh.push(id);
      return { ...result.view, phase: "loading" };
    }
    if (result.view.worker !== current?.worker)
      this.#mirror.update(id, current?.worker?.state !== "hot");
    return result.view;
  }

  #disconnect(): void {
    this.#generation += 1;
    this.#loads.clear();
    this.#buffers.clear();
    this.#overflows.clear();
    const views = new Map(this.store.getState().views);
    for (const [id, view] of views) {
      if (view.phase !== "unloaded") views.set(id, { ...view, phase: "unloaded" });
    }
    this.store.setState({ views, offline: true });
    this.#reconnect ??= setTimeout(this.#recover, 250);
  }

  readonly #recover = (): void => {
    this.#reconnect = undefined;
    const generation = this.#generation;
    void this.bridge.request({ type: "list" }).then(
      (list) => {
        if (generation !== this.#generation) return;
        this.queries.setQueryData(desktopListKey, list);
        this.store.setState({ offline: false });
        const { selected } = this.store.getState();
        if (selected) void this.open(selected, true);
      },
      () => {
        if (generation === this.#generation) this.#reconnect ??= setTimeout(this.#recover, 1500);
      },
    );
  };

  #view(id: string): SessionView {
    return this.store.getState().views.get(id) ?? createSessionView(readMirror(id));
  }

  #set(id: string, view: SessionView): void {
    const views = new Map(this.store.getState().views);
    views.set(id, view);
    this.store.setState({ views });
  }
}

function affectsIndex(payload: UiEventEnvelope["payload"]): boolean {
  if (payload.type === "session_event")
    return (
      payload.event.type === "agent_start" ||
      payload.event.type === "agent_pause" ||
      payload.event.type === "agent_end" ||
      payload.event.type === "model_changed"
    );
  if (payload.type === "ui_signal") return payload.signal.type === "setTitle";
  return true;
}
