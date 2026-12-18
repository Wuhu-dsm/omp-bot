import type { TabSlot } from "./pool-guards.ts";

const MAX_TIMER_MS = 2_147_483_647;

/** 仅扫描可唤醒槽位的原生列表快照，不维护另一份待发队列。 */
export class PoolScheduleManager {
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  public constructor(
    private readonly tabs: ReadonlyMap<string, TabSlot>,
    private readonly wake: (slot: TabSlot) => Promise<unknown>,
  ) {}

  /** 生命周期交接后重选闹钟；已启动及失败槽由 Worker 或手动打开接管。 */
  public rearm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed) return;
    let next: TabSlot | undefined;
    let dueAt = Infinity;
    for (const slot of this.tabs.values()) {
      if (!slot.schedule || !canWake(slot)) continue;
      for (const item of slot.schedule.items) {
        if (item.dueAt >= dueAt) continue;
        next = slot;
        dueAt = item.dueAt;
      }
    }
    if (!next) return;
    const target = next;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (dueAt <= Date.now() && canWake(target)) {
        // 启动事务同步占位；无须等某个进程初始化完再为其他槽设闹钟。
        void this.wake(target).catch(() => {});
      }
      this.rearm();
    }, Math.min(Math.max(0, dueAt - Date.now()), MAX_TIMER_MS));
    this.timer.unref?.();
  }

  /** 停止全池跨休眠闹钟。 */
  public dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}

function canWake(slot: TabSlot): boolean {
  return slot.status === "asleep" && !slot.closing && !slot.startingPromise && !slot.agentPaused;
}
