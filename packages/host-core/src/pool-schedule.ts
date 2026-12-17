/** 跨休眠定时提示唤醒闹钟管理器：由 Host-Core 统一托管最早触发点，到期自动唤醒沉睡会话。 */
import type { ScheduledPromptItem } from "@omp-bot/protocol";

const MAX_TIMER_MS = 2_147_483_647;

/** 维护全池待触发定时提示并在到期时唤醒对应休眠 Tab。 */
export class PoolScheduleManager {
  private readonly schedulesByTab = new Map<string, ScheduledPromptItem[]>();
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  public constructor(private readonly onWakeDueTab: (tabId: string) => Promise<void>) {}

  /** 更新指定 Tab 的待触发定时列表并重算全池最早闹钟。 */
  public sync(tabId: string, items: readonly ScheduledPromptItem[]): void {
    if (this.disposed) return;
    if (items.length === 0) {
      this.schedulesByTab.delete(tabId);
    } else {
      const sorted = [...items].sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
      this.schedulesByTab.set(tabId, sorted);
    }
    this.rearm();
  }

  /** 移除指定 Tab 的全部闹钟（仅在 closeTab/dispose 调用，休眠时不清除）。 */
  public clearTab(tabId: string): void {
    if (this.schedulesByTab.delete(tabId)) this.rearm();
  }

  /** 查询指定 Tab 当前托管的待触发定时项。 */
  public list(tabId: string): ScheduledPromptItem[] {
    return this.schedulesByTab.get(tabId) ?? [];
  }

  /** 清理定时器与状态。 */
  public dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.schedulesByTab.clear();
  }

  private rearm(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.disposed) return;
    let earliest: { tabId: string; dueAt: number } | undefined;
    for (const [tabId, items] of this.schedulesByTab) {
      const head = items[0];
      if (!head) continue;
      if (!earliest || head.dueAt < earliest.dueAt) earliest = { tabId, dueAt: head.dueAt };
    }
    if (!earliest) return;
    const delay = Math.max(0, earliest.dueAt - Date.now());
    const clamped = Math.min(delay, MAX_TIMER_MS);
    const targetTabId = earliest.tabId;
    const targetDueAt = earliest.dueAt;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.disposed) return;
      if (targetDueAt > Date.now()) {
        this.rearm();
        return;
      }
      void this.trigger(targetTabId);
    }, clamped);
    this.timer.unref?.();
  }

  private async trigger(tabId: string): Promise<void> {
    try {
      await this.onWakeDueTab(tabId);
    } catch {
      // 唤醒失败时避免死循环刷屏，留待下次状态更新或用户手动打开处理。
    } finally {
      if (!this.disposed) this.rearm();
    }
  }
}
