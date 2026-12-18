/** 加载中的资源与在场资源分开持有。丢弃旧请求时不会清空当前完整画面。 */
interface Resource {
  /** 释放当前批次拥有的资源。 */ dispose(): void;
}

/** 新选择或销毁使旧批次失效；即便解码器不能中止也不允许其上屏。 */
export class SceneSlot<T extends Resource> {
  private pending?: AbortController;
  private current?: T;

  /** 仅最后一次仍有效的结果可以交接；失败不影响原有画面。 */
  async replace(create: (signal: AbortSignal) => Promise<T>, install: (next: T) => void) {
    this.pending?.abort();
    const request = this.pending = new AbortController();
    let next: T;
    try {
      next = await create(request.signal);
    } catch (error) {
      if (request.signal.aborted) return;
      request.abort();
      throw error;
    }
    if (request.signal.aborted) { next.dispose(); return; }
    this.pending = undefined;
    const previous = this.current;
    install(next);
    this.current = next;
    previous?.dispose();
  }

  /** 窗口关闭后没有迟到资源可以重新挂载。 */
  dispose() {
    this.pending?.abort();
    this.current?.dispose();
    this.current = undefined;
  }
}
