import type { DesktopSession, WorkerLifecycleSnapshot } from "@omp-bot/contracts";
import type { SessionView } from "./session-model.js";

/** 保持原生路径不变，只抽取界面短名。 */
export function directoryName(cwd: string): string {
  return (
    cwd
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .at(-1) || cwd
  );
}

/** 会话若尚未命名，展示统一回退而不伪造内容。 */
export function sessionName(session: DesktopSession): string {
  return session.title || "未命名会话";
}

/** 在列表和当前会话使用一致的优先级展示告警。 */
export function sessionStatus(session?: DesktopSession, live?: SessionView) {
  const fresh = live?.phase === "ready" ? live : undefined;
  const worker = fresh?.worker ?? session?.worker;
  const pending = fresh ? fresh.pending.size : (session?.pendingCount ?? 0);
  const unknown = fresh ? fresh.unknown.size : (session?.unknownCount ?? 0);
  if (worker?.isolationState === "readonly_quarantined") return { label: "已隔离", tone: "danger" };
  if (unknown) return { label: `结果未知（${unknown}）`, tone: "danger" };
  if (pending) return { label: `待处理（${pending}）`, tone: "warning" };
  if (fresh?.pause || worker?.pinReasons.includes("paused_session"))
    return { label: "已暂停", tone: "muted" };
  if (fresh?.running ?? session?.running) return { label: "运行中", tone: "accent" };
  if (worker?.state === "starting") return { label: "启动中", tone: "accent" };
  if (worker?.state === "draining") return { label: "关闭中", tone: "muted" };
  return { label: "已完成", tone: "success" };
}

/** 生命周期与轮次完成不是同一个概念。 */
export function workerLabel(worker?: WorkerLifecycleSnapshot): string {
  if (!worker) return "尚未读取";
  return { cold: "未运行", starting: "启动中", hot: "已就绪", draining: "释放中" }[worker.state];
}

/** 在狭窄侧栏显示真实更新时间的相对短值。 */
export function relativeUpdated(updatedAt: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  return `${Math.floor(seconds / 86400)} 天前`;
}

/** 请求账本的用户可见操作名称。 */
export const operationLabels: Readonly<Record<string, string>> = {
  send_prompt: "发送提示",
  steer: "插话",
  follow_up: "排队追问",
  abort: "中止",
  file_write: "写入工作区文件",
  deliver_scheduled_prompt: "投递定时提示",
};
