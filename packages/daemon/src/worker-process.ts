import type { WorkerRun } from "./supervisor-state.js";
import { leaseFailure } from "./supervisor-state.js";
import { readWorkerLines } from "./worker-ipc.js";

const READY_MS = 15_000;
const STOP_MS = 5_000;

/** 热进程须响应心跳；超时仅能裁决失联，回收仍须等实际退出。 */
export function heartbeat(run: WorkerRun): boolean {
  if (run.lost || run.exited || !run.begun || run.child.stdin.destroyed) return true;
  if (run.snapshot.state === "hot" && performance.now() - run.lastSeen >= 15_000) return false;
  try {
    run.pipe.send(run.child.stdin, { type: "heartbeat" });
    return true;
  } catch {
    return false;
  }
}
/** 将子进程的实际退出与管道关闭分别报告给租约治理。 */
export function watchWorker(
  run: WorkerRun,
  receive: (value: unknown) => void,
  lose: (failure?: Error) => void,
  finish: () => void,
): void {
  const { child } = run;
  // 管道事件携带 Node 自有参数，不能转成显式只读失败。
  const disconnected = () => lose();
  readWorkerLines(child.stdout, receive, disconnected);
  child.stdout.on("end", disconnected);
  child.stdout.on("close", disconnected);
  child.stdout.on("error", disconnected);
  const inputLost = () => {
    // 启动拒绝可能先于 stdout 排空关闭 stdin；此时没有业务可派发。
    if (run.snapshot.state !== "starting") lose();
  };
  child.stdin.on("error", inputLost);
  child.stdin.on("close", inputLost);
  child.on("error", () =>
    lose(child.pid === undefined ? leaseFailure("session_readonly_quarantined") : undefined),
  );
  child.once("exit", (code) => {
    run.exited = true;
    // Worker 明确报告 dispose 失败或写入围栏破坏；普通崩溃仍须等待关闭并补扫。
    run.quarantined ||= code === 71 || code === 72;
    if (run.snapshot.state !== "starting") lose();
  });
  child.once("close", finish);
  run.timeout = setTimeout(disconnected, READY_MS).unref();
}

/** 清理超时只终止本控制面持有句柄的直接子进程，绝不按历史 PID 强杀。 */
export function armWorkerStop(run: WorkerRun, lose: () => void): void {
  clearTimeout(run.timeout);
  if (run.exited || run.child.pid === undefined) return;
  run.timeout = setTimeout(() => {
    lose();
    if (!run.exited) run.child.kill("SIGKILL");
  }, STOP_MS).unref();
}
