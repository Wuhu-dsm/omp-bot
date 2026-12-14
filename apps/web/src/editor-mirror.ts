import type { DesktopBridge, MirroredUiState } from "@omp-bot/contracts";
import { commandFrame } from "./command-frame.js";
import { saveMirror } from "./preferences.js";
import type { SessionView } from "./session-model.js";

/** 欢迎页普通草稿与已登记会话采用不同的存储作用域。 */
export const welcomeEditorId = "@welcome";

/** 及时保留本地草稿，并合并同一会话连续输入造成的镜像更新。 */
export class EditorMirror {
  readonly #bridge: DesktopBridge;
  readonly #read: (id: string) => SessionView | undefined;
  readonly #pending = new Set<string>();
  readonly #synced = new Map<string, MirroredUiState>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(bridge: DesktopBridge, read: (id: string) => SessionView | undefined) {
    this.#bridge = bridge;
    this.#read = read;
  }

  /** 用户输入及 Worker 信号均更新同一镜像。 */
  update(id: string, force = false): void {
    if (force) this.#synced.delete(id);
    this.#pending.add(id);
    this.#timer ??= setTimeout(this.flush, 100);
  }

  /** 在卸载前同步保存；只对有合格写租约的会话转发。 */
  readonly flush = (): void => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    for (const id of this.#pending) {
      const view = this.#read(id);
      if (!view) continue;
      const { mirror, worker, phase } = view;
      saveMirror(id, mirror);
      if (
        id === welcomeEditorId ||
        phase !== "ready" ||
        worker?.state !== "hot" ||
        worker.isolationState !== "normal" ||
        this.#synced.get(id) === mirror
      )
        continue;
      this.#synced.set(id, mirror);
      try {
        const request = commandFrame(id, { type: "sync_ui_state", ...mirror });
        void this.#bridge.request(request).catch(() => this.#forget(id, mirror));
      } catch {
        // 草稿可以保留长文本，但不能超限发送镜像。
        this.#forget(id, mirror);
      }
    }
    this.#pending.clear();
  };

  #forget(id: string, mirror: MirroredUiState): void {
    if (this.#synced.get(id) === mirror) this.#synced.delete(id);
  }
}
