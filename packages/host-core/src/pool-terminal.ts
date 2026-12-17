/** M3-S3 宿主控制面交互终端与只读服务日志路由模块（不唤醒冷会话、核验纪元与能力位）。 */
import {
  TERMINAL_PTY_CAPABILITY,
  type SessionReadServiceLogsParams,
  type SessionReadServiceLogsResult,
  type TerminalKillParams,
  type TerminalResizeParams,
  type TerminalWriteParams,
} from "@omp-bot/protocol";
import type { TabSlot } from "./pool-guards.ts";
import { waitForSleepDecision } from "./pool-lifecycle.ts";
import type { RunningWorker } from "./process-tree.ts";
import { HostError } from "./types.ts";

/** 获取当前已就绪且匹配纪元与 terminal.pty 能力位的 Worker；不满足时返回 null 或抛版本不匹配。 */
async function resolveTerminalWorker(slot: TabSlot, epoch: number): Promise<RunningWorker | null> {
  if (slot.sleeping) await waitForSleepDecision(slot);
  if (!slot.worker || slot.status !== "ready" || slot.closing || slot.runtimeEpoch !== epoch) {
    return null;
  }
  const caps = slot.worker.client.helloAck?.capabilities ?? [];
  if (!caps.includes(TERMINAL_PTY_CAPABILITY)) {
    throw new HostError(
      "VERSION_MISMATCH",
      `当前会话内核未声明 ${TERMINAL_PTY_CAPABILITY} 能力，无法连接交互终端`,
      { tabId: slot.tabId, runtimeEpoch: slot.runtimeEpoch },
    );
  }
  return slot.worker;
}

/** 向活跃 Agent 交互式 PTY 写入用户输入。 */
export async function executeTerminalWrite(
  slot: TabSlot,
  epoch: number,
  params: TerminalWriteParams,
): Promise<boolean> {
  const worker = await resolveTerminalWorker(slot, epoch);
  if (!worker) return false;
  slot.lastActiveAt = Date.now();
  const result = await worker.client.call<{ accepted?: boolean }>(
    "terminal.write",
    params as unknown as Record<string, unknown>,
  );
  return result?.accepted === true;
}

/** 调整活跃 Agent 交互式 PTY 尺寸。 */
export async function executeTerminalResize(
  slot: TabSlot,
  epoch: number,
  params: TerminalResizeParams,
): Promise<boolean> {
  const worker = await resolveTerminalWorker(slot, epoch);
  if (!worker) return false;
  const result = await worker.client.call<{ resized?: boolean }>(
    "terminal.resize",
    params as unknown as Record<string, unknown>,
  );
  return result?.resized === true;
}

/** 仅终止指定 Agent 交互式 PTY 命令（不中断整轮对话）。 */
export async function executeTerminalKill(
  slot: TabSlot,
  epoch: number,
  params: TerminalKillParams,
): Promise<boolean> {
  const worker = await resolveTerminalWorker(slot, epoch);
  if (!worker) return false;
  slot.lastActiveAt = Date.now();
  const result = await worker.client.call<{ killed?: boolean }>(
    "terminal.kill",
    params as unknown as Record<string, unknown>,
  );
  return result?.killed === true;
}

/** 只读拉取后台项目服务日志（不唤醒冷会话、不续租）。 */
export async function queryProjectServiceLogs(
  slot: TabSlot,
  epoch: number,
  params: SessionReadServiceLogsParams,
): Promise<SessionReadServiceLogsResult> {
  const worker = await resolveTerminalWorker(slot, epoch);
  if (!worker) return { status: "inactive" };
  return worker.client.call<SessionReadServiceLogsResult>(
    "session.read_service_logs",
    params as unknown as Record<string, unknown>,
  );
}
