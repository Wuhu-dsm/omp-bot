import * as fs from "node:fs/promises";
import type { SessionInitParams } from "@omp-bot/protocol";
import { normalizeLockPath, type RunningWorker } from "./process-tree.ts";
import { HostError, type TabDescriptor, type TabStatus } from "./types.ts";

/** 内部 Tab 槽位完整状态。 */
export interface TabSlot {
  /** Tab 唯一标识。 */
  tabId: string;
  /** 绑定的目标工作区绝对路径。 */
  cwd: string;
  /** 当前生命周期状态。 */
  status: TabStatus;
  /** 单调递增运行时纪元。 */
  runtimeEpoch: number;
  /** 本内核最近一次已广播的结算锚点，不保留预览内容。 */
  previewAnchor?: string;
  /** 当前绑定的持久化会话路径（未落盘或内存态时可为 null）。 */
  sessionPath: string | null;
  /** 是否为显式内存会话。 */
  ephemeral: boolean;
  /** 是否已经发生过至少一轮对话（防止误休眠有内容的内存会话）。 */
  hasMemoryContent: boolean;
  /** 最近一次 initSession 的参数（供休眠唤醒后重建未落盘会话）。 */
  lastInitParams: SessionInitParams | null;
  /** 是否正在流式输出。 */
  isStreaming: boolean;
  /** 最近一次交互时间戳（毫秒）。 */
  lastActiveAt: number;
  /** 底层活跃 Worker 实例。 */
  worker: RunningWorker | null;
  /** 进行中的启动 Promise（防重入并发 spawn）。 */
  startingPromise: Promise<RunningWorker> | null;
  /** 当前是否处于主动休眠/关闭流程。 */
  stoppingExplicitly: boolean;
}

/** UI 请求归属记录（F-UI-ORIGIN）。 */
export interface UiOriginEntry {
  /** 来源 Tab ID。 */
  tabId: string;
  /** 发出请求时的运行时纪元号。 */
  runtimeEpoch: number;
}

/** 将内部 TabSlot 转换为对外只读 TabDescriptor 快照。 */
export function toTabDescriptor(slot: TabSlot): TabDescriptor {
  return {
    tabId: slot.tabId,
    cwd: slot.cwd,
    status: slot.status,
    runtimeEpoch: slot.runtimeEpoch,
    pid: slot.worker?.pid ?? null,
    sessionPath: slot.sessionPath,
    isStreaming: slot.isStreaming,
    lastActiveAt: slot.lastActiveAt,
  };
}

/**
 * 进程池内部协调器：统一封装 F-OWN 会话写者独占锁与 F-UI-ORIGIN 跨 Tab UI 回源表。
 */
export class PoolCoordinationState {
  /** F-OWN：归一化会话文件路径 -> 占有 Tab ID（同步抢占）。 */
  private readonly sessionOwners = new Map<string, string>();
  /** F-UI-ORIGIN：uiRequestId -> 来源 Tab 与纪元。 */
  private readonly uiOrigins = new Map<string, UiOriginEntry>();

  /** 同步抢占会话文件写者锁，若被其他 Tab 占有立即抛出 SESSION_LOCKED。 */
  public claimSessionOwner(tabId: string, sessionPath: string): void {
    const key = normalizeLockPath(sessionPath);
    const existing = this.sessionOwners.get(key);
    if (existing && existing !== tabId) {
      throw new HostError(
        "SESSION_LOCKED",
        `会话文件已被其他标签页（${existing}）占用：${sessionPath}`,
        { tabId },
      );
    }
    this.releaseTabSessionOwner(tabId);
    this.sessionOwners.set(key, tabId);
  }

  /** 释放指定 Tab 持有的全部会话文件锁。 */
  public releaseTabSessionOwner(tabId: string): void {
    for (const [key, owner] of this.sessionOwners) {
      if (owner === tabId) {
        this.sessionOwners.delete(key);
      }
    }
  }

  /** 登记一条等待答复的跨 Tab UI 请求。 */
  public registerUiOrigin(
    requestId: string,
    tabId: string,
    runtimeEpoch: number,
  ): void {
    this.uiOrigins.set(requestId, { tabId, runtimeEpoch });
  }

  /** 消费并取出指定 UI 请求的归属信息。 */
  public takeUiOrigin(requestId: string): UiOriginEntry | null {
    const origin = this.uiOrigins.get(requestId) ?? null;
    if (origin) {
      this.uiOrigins.delete(requestId);
    }
    return origin;
  }

  /** 判断指定 Tab 是否仍有未答复的挂起 UI 请求。 */
  public hasPendingUi(tabId: string): boolean {
    for (const origin of this.uiOrigins.values()) {
      if (origin.tabId === tabId) {
        return true;
      }
    }
    return false;
  }

  /** 清理指定 Tab 的全部挂起 UI 归属条目。 */
  public clearTabUiOrigins(tabId: string): void {
    for (const [reqId, origin] of this.uiOrigins) {
      if (origin.tabId === tabId) {
        this.uiOrigins.delete(reqId);
      }
    }
  }

  /** 清空全部锁与 UI 路由状态。 */
  public clearAll(): void {
    this.sessionOwners.clear();
    this.uiOrigins.clear();
  }
}

/** 判断某 Tab 当前是否处于可安全自动休眠的完全空闲状态。 */
export function isSlotSafeToAutoSleep(
  slot: TabSlot,
  guards: PoolCoordinationState,
): boolean {
  if (!slot.worker || slot.status !== "ready" || slot.isStreaming) {
    return false;
  }
  if (slot.worker.client.pendingCount > 0) {
    return false;
  }
  if (slot.ephemeral && slot.hasMemoryContent) {
    return false;
  }
  return !guards.hasPendingUi(slot.tabId);
}

/** 从活跃 Tab 中挑选最久未活动的完全空闲淘汰候选；若全忙返回 null（软放行）。 */
export function pickLruIdleCandidate(
  tabs: Iterable<TabSlot>,
  excludeTabId: string,
  guards: PoolCoordinationState,
): TabSlot | null {
  let candidate: TabSlot | null = null;
  for (const slot of tabs) {
    if (slot.tabId === excludeTabId || !isSlotSafeToAutoSleep(slot, guards)) {
      continue;
    }
    if (!candidate || slot.lastActiveAt < candidate.lastActiveAt) {
      candidate = slot;
    }
  }
  return candidate;
}

/** 唤醒休眠 Tab 前按懒落盘校验构造会话恢复参数（防止对未落盘空会话误调用 open）。 */
export async function resolveWakeInitParams(
  slot: TabSlot,
  guards: PoolCoordinationState,
): Promise<SessionInitParams> {
  const base: SessionInitParams = slot.lastInitParams
    ? { ...slot.lastInitParams }
    : { ephemeral: false };

  if (!slot.sessionPath) {
    return base;
  }
  const existsOnDisk = await fs
    .access(slot.sessionPath)
    .then(() => true)
    .catch(() => false);
  if (existsOnDisk) {
    guards.claimSessionOwner(slot.tabId, slot.sessionPath);
    return { ...base, sessionPath: slot.sessionPath, ephemeral: false };
  }
  delete base.sessionPath;
  return base;
}

/** 构造新注册 Tab 的初始内部槽位对象。 */
export function createInitialTabSlot(
  tabId: string,
  cwd: string,
  sessionPath: string | null,
): TabSlot {
  return {
    tabId,
    cwd,
    status: "asleep",
    runtimeEpoch: 0,
    sessionPath,
    ephemeral: sessionPath === null,
    hasMemoryContent: false,
    lastInitParams: sessionPath ? { sessionPath, ephemeral: false } : null,
    isStreaming: false,
    lastActiveAt: Date.now(),
    worker: null,
    startingPromise: null,
    stoppingExplicitly: false,
  };
}
