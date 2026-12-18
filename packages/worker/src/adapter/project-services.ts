/** 只读投影真实项目守护进程目录；控制权绑定当前会话的原生租约。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { TERMINAL_STATES } from "@oh-my-pi/pi-coding-agent/cli/ps-model";
import { canonicalProjectDir, probeDaemon } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { projectScope, type DaemonClient, type UnitSnapshot } from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import { cfgLaunchEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type {
  ServiceDirectory,
  ServiceItem,
  ServiceStopResult,
  SessionReadServiceLogsParams,
  SessionReadServiceLogsResult,
} from "@omp-bot/protocol";
import { redactSdkText } from "./session-events.ts";
import { SessionServiceLeases } from "./service-leases.ts";

interface StopAuthorization {
  /** 只保存会影响授权的已展示事实，不持有返回给调用方的对象。 */
  readonly confirmation: Readonly<Pick<ServiceItem, "generation" | "name" | "project" | "leases">>;
  /** 闭包消化原生租约，不经 IPC 传递凭据。 */
  readonly stop: (signal: AbortSignal) => Promise<ServiceStopResult>;
}

const listedStops = new WeakMap<AgentSession, Map<string, StopAuthorization>>();
const status: Record<UnitSnapshot["state"], ServiceItem["status"]> = {
  starting: "starting", running: "running", ready: "running", restarting: "starting",
  stopping: "unknown", exited: "stopped", failed: "failed",
};

type ProjectDirectory =
  | { /** 当前连接状态。 */ status: "inactive" | "unknown" }
  | {
    /** 已读到真实守护进程目录。 */ status: "ready";
    /** 守护进程采用的规范项目目录。 */ project: string;
    /** 已验证项目范围的进程服务。 */ units: UnitSnapshot[];
    /** 本次读到的守护进程实例。 */ daemon: DaemonClient["welcome"]["daemon"];
  };

// 历史状态不走这里；查询使用短连接，不启动、升级或续租守护进程。
async function readDirectory(session: AgentSession, monitor?: SessionServiceLeases): Promise<ProjectDirectory> {
  try {
    const project = await canonicalProjectDir(session.sessionManager.getCwd());
    const client = await probeDaemon({ strict: true });
    if (!client) {
      const local = monitor?.snapshot();
      return { status: local && (!local.known || local.starting > 0 || local.heldLeases > 0) ? "unknown" : "inactive" };
    }
    try {
      const { units } = await client.request({ op: "list", scope: projectScope(project), kind: "proc" }, AbortSignal.timeout(2_000));
      return {
        status: "ready", project, daemon: client.welcome.daemon, units,
      };
    } finally {
      client.close();
    }
  } catch {
    return { status: "unknown" };
  }
}

/** 仅列出当前会话正在启动或仍持有有效租约的项目服务，并标记可停止项。 */
export async function listProjectServices(session: AgentSession): Promise<ServiceDirectory> {
  if (!cfgLaunchEnabled.get(session.settings)) {
    listedStops.delete(session);
    return { status: "disabled", items: [] };
  }
  const monitor = SessionServiceLeases.forSession(session);
  const directory = await readDirectory(session, monitor);
  if (directory.status !== "ready") {
    listedStops.delete(session);
    return { status: directory.status, items: [] };
  }
  const { project, units, daemon } = directory;
  let authorized: Map<string, StopAuthorization> | undefined;
  const items: ServiceItem[] = [];
  for (const unit of units) {
    if (unit.kind !== "proc" || unit.scope.kind !== "project" || unit.scope.dir !== project) continue;
    if (!monitor?.tracksUnit(unit)) continue;
    const { id, generation, key: name, leases, startedAt, exitCode } = unit;
    const item: ServiceItem = { id, generation, name, project, leases, status: status[unit.state] };
    if (startedAt > 0) item.startedAt = startedAt;
    if (exitCode !== undefined && TERMINAL_STATES[unit.state]) item.exitCode = exitCode;
    const stop = monitor?.stopCapability(unit, daemon);
    if (stop) {
      item.canStop = true;
      (authorized ??= new Map()).set(id, { confirmation: { generation, name, project, leases }, stop });
    }
    items.push(item);
  }
  if (authorized) listedStops.set(session, authorized);
  else listedStops.delete(session);
  return { status: "ready", items };
}

/** 消费已展示的停止确认，重新核对实时实例和影响；守护进程再原子验证租约。 */
export async function stopProjectService(session: AgentSession, item: ServiceItem): Promise<ServiceStopResult> {
  if (!cfgLaunchEnabled.get(session.settings)) {
    listedStops.delete(session);
    return { outcome: "inactive" };
  }
  const authorized = listedStops.get(session);
  const { id, generation, name, project, leases, canStop } = item;
  if (!authorized || canStop !== true) return { outcome: "changed" };
  const approval = authorized.get(id);
  if (!approval) return { outcome: "changed" };
  const confirmed = approval.confirmation;
  if (confirmed.generation !== generation || confirmed.name !== name ||
      confirmed.project !== project || confirmed.leases !== leases) return { outcome: "changed" };
  authorized.delete(id);

  const monitor = SessionServiceLeases.forSession(session);
  const directory = await readDirectory(session, monitor);
  if (!cfgLaunchEnabled.get(session.settings)) return { outcome: "inactive" };
  if (directory.status !== "ready") return { outcome: directory.status === "inactive" ? "inactive" : "failed" };
  const current = directory.units.find(unit => unit.id === id);
  if (!current || directory.project !== project || current.kind !== "proc" ||
      current.scope.kind !== "project" || current.scope.dir !== project ||
      current.generation !== generation || current.key !== name || current.leases !== leases) {
    return { outcome: "changed" };
  }
  try {
    return await approval.stop(AbortSignal.timeout(12_000));
  } catch {
    return { outcome: "failed" };
  }
}

/** 只读获取本会话托管服务当前代次的脱敏日志尾窗，不接管写入或续租。 */
export async function readProjectServiceLogs(
  session: AgentSession,
  params: SessionReadServiceLogsParams,
): Promise<SessionReadServiceLogsResult> {
  if (!cfgLaunchEnabled.get(session.settings)) return { status: "inactive" };
  const monitor = SessionServiceLeases.forSession(session);
  try {
    const project = await canonicalProjectDir(session.sessionManager.getCwd());
    const client = await probeDaemon({ strict: true });
    if (!client) return { status: "inactive" };
    try {
      const { units } = await client.request({ op: "list", scope: projectScope(project), kind: "proc" }, AbortSignal.timeout(2_000));
      const listed = units.find((u) => u.id === params.serviceId);
      if (!listed || listed.kind !== "proc" || listed.scope.kind !== "project" || listed.scope.dir !== project) {
        return { status: "not_found" };
      }
      if (!monitor?.tracksUnit(listed) && !TERMINAL_STATES[listed.state]) {
        return { status: "not_found" };
      }
      if (listed.generation !== params.generation) return { status: "changed" };
      const logs = await client.request(
        {
          op: "logs",
          unit: listed.id,
          lines: params.lines ?? 400,
          head: false,
          follow: false,
          ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
          timeoutMs: 2_000,
        },
        AbortSignal.timeout(3_000),
      );
      // 列目录与读日志之间，同一单元可在原标识下重启并换代。
      const { unit } = logs;
      if (unit.id !== listed.id || unit.generation !== listed.generation) return { status: "changed" };
      const rawCmd = unit.command?.replace(/^.*__omp_worker_shell_process\b[\s\S]*?\s+--\s+/, "");
      const command = rawCmd ? redactSdkText(rawCmd, session) : undefined;
      const item: ServiceItem = {
        id: unit.id,
        generation: unit.generation,
        name: unit.key,
        project,
        leases: unit.leases,
        status: status[unit.state],
        ...(unit.startedAt > 0 ? { startedAt: unit.startedAt } : {}),
        ...(unit.exitCode !== undefined && TERMINAL_STATES[unit.state] ? { exitCode: unit.exitCode } : {}),
        ...(monitor?.stopCapability(unit, client.welcome.daemon) ? { canStop: true as const } : {}),
      };
      const styled = logs.terminalOutput;
      // SGR 可紧贴或拆开敏感词；在同一尾窗的可见字符上脱敏，未命中时保留原色。
      const visible = styled ? Bun.stripANSI(styled) : logs.text;
      const redacted = visible ? redactSdkText(visible, session) : "";
      return {
        status: "ready",
        text: styled && redacted === visible ? styled : redacted,
        cursor: logs.cursor,
        command,
        service: item,
      };
    } finally {
      client.close();
    }
  } catch {
    return { status: "unknown" };
  }
}
