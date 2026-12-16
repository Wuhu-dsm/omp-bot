/** 从当前所有者的 SDK 作业与当前项目的守护进程目录解析停止目标。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { canonicalProjectDir, daemonClient } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { projectScope } from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import { cfgLaunchEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";

interface JobTarget {
  /** 区分 SDK 作业和项目服务。 */ readonly kind: "job";
  /** SDK 内可读名称。 */ readonly id: string;
  /** 此作业登记时的代次。 */ readonly generation: number;
  /** 当前拥有该作业的 SDK 代理。 */ readonly owner: string;
}
interface ServiceTarget {
  /** 区分 SDK 作业和项目服务。 */ readonly kind: "service";
  /** 守护进程分配的实例 ID，不是可复用的服务名。 */ readonly id: string;
  /** 进程每次重新启动时改变。 */ readonly generation: string;
  /** 服务在项目中的名称。 */ readonly name: string;
  /** 守护进程使用的规范项目目录。 */ readonly project: string;
  /** 用户批准前所见的租约数，不当作所有权。 */ readonly leases: number;
}

/** 用户确认期间保留的精确停止目标。 */
export type ProcStopTarget = JobTarget | ServiceTarget;

/** 在实际地址上捕获实例，不从 PID、展示摘要或当前 Tab 猜测所有权。 */
export async function findProcStopTarget(session: AgentSession, name: string, signal?: AbortSignal): Promise<ProcStopTarget> {
  let service: ServiceTarget | undefined;
  if (cfgLaunchEnabled.get(session.settings)) {
    const project = await canonicalProjectDir(session.sessionManager.getCwd());
    signal?.throwIfAborted();
    const client = await daemonClient();
    const { units } = await client.request({ op: "list", scope: projectScope(project), kind: "proc" }, signal);
    const unit = units.find(unit => unit.key === name);
    if (unit) service = { kind: "service", id: unit.id, generation: unit.generation, name, project, leases: unit.leases };
  }
  const owner = session.getAgentId();
  const row = session.asyncJobManager?.getJob(name);
  const job = owner && row?.ownerId === owner;
  if (job && service) throw new Error(`进程地址有歧义：${name} 同时是作业和项目服务`);
  if (service) return service;
  if (job && (row.type === "bash" || row.type === "eval")) {
    return { kind: "job", id: row.id, generation: row.generation, owner };
  }
  throw new Error(`未找到当前会话可停止的作业或项目服务：${name}`);
}

/** 复核同一地址与代次；作业无异步间隙，守护进程再用代次原子比对。 */
export async function stopProcTarget(
  session: AgentSession,
  name: string,
  approved: ProcStopTarget,
  live: () => boolean,
  signal?: AbortSignal,
): Promise<string> {
  const changed = `进程实例已变更，未停止：${name}`;
  // 先取得连接再复核，避免本地比对和守护进程请求之间多一个连接等待点。
  const client = approved.kind === "service" ? await daemonClient() : undefined;
  const current = await findProcStopTarget(session, name, signal);
  signal?.throwIfAborted();
  if (!live() || current.kind !== approved.kind || current.id !== approved.id || current.generation !== approved.generation) {
    throw new Error(changed);
  }
  if (approved.kind === "job" && current.kind === "job") {
    // 异步查询返回到执行栈后，再同步检查 SDK 当前所有者与代次，不对回收后复用的 ID 发出取消。
    const row = session.asyncJobManager?.getJob(current.id);
    if (current.owner !== approved.owner || session.getAgentId() !== approved.owner ||
        row?.ownerId !== approved.owner || row.generation !== approved.generation) throw new Error(changed);
    return session.cancelAsyncJob(approved.id) ? `已请求取消作业：${name}` : `作业已经结束：${name}`;
  }
  if (!client || approved.kind !== "service" || current.kind !== "service" || current.project !== approved.project) {
    throw new Error(changed);
  }
  const { unit } = await client.request({ op: "stop", unit: approved.id, generation: approved.generation, timeoutMs: 5_000 }, signal);
  if (unit.id !== approved.id || unit.generation !== approved.generation) throw new Error(changed);
  return `已停止项目服务：${name}`;
}
