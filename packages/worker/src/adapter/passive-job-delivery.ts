/** 在 SDK 的注入入口核对仅观察的 Shell 作业是否仍属于当前桌面轮次。 */
import { CLOSED_ASYNC_DELIVERY, type AsyncJobManagerApi, type JobNotify } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import type { AsyncResultEntry } from "@oh-my-pi/pi-coding-agent/session/async-job-delivery";
import type { YieldQueue } from "@oh-my-pi/pi-coding-agent/session/yield-queue";
import type { JobHistory } from "./job-history.ts";

/** 父作业退出时才发布的子作业可越过 SDK 结算时的代次上限，仍须沿用原父作业的轮次。 */
export function scopePassiveJobDelivery(queue: YieldQueue, manager: AsyncJobManagerApi, history: JobHistory): () => void {
  const { enqueue, enqueueWithReceipt } = queue;
  queue.enqueue = (kind, entry) => {
    if (kind === "passive-job-notify") {
      const { id, generation } = entry as JobNotify;
      const job = manager.getJob(id);
      if (job?.generation === generation && job.origin === "shellChild" && !history.owns(job)) return;
    }
    enqueue.call(queue, kind, entry);
  };
  queue.enqueueWithReceipt = (kind, entry) => {
    if (kind === "passive-job-result") {
      const { job } = entry as AsyncResultEntry;
      if (job?.origin === "shellChild" && !history.owns(job)) {
        // 用 SDK 的闭域拒收语义：不确认、不重试，结果仍可经 proc:// 查询。
        return Promise.reject(new Error(CLOSED_ASYNC_DELIVERY));
      }
    }
    return enqueueWithReceipt.call(queue, kind, entry);
  };
  return () => {
    queue.enqueue = enqueue;
    queue.enqueueWithReceipt = enqueueWithReceipt;
  };
}
