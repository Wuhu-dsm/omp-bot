/** 会话级命名服务租约状态机：通过 SDK 极薄钩子接管 open/重连/启动保护，不将业务状态写入补丁。 */
import type { ToolSession } from "@oh-my-pi/pi-coding-agent";
import { DaemonTimeoutError, daemonClient } from "@oh-my-pi/pi-coding-agent/daemon/client";
import {
  scopeKey,
  type DaemonClient,
  type DaemonOp,
  type DaemonResult,
  type OpenRequest,
  type OpenResult,
  type UnitSnapshot,
} from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import { serviceLeaseHooks } from "@oh-my-pi/pi-coding-agent/launch/services";
import { ToolError } from "@oh-my-pi/pi-coding-agent/tools/tool-errors";
import { untilAborted } from "@oh-my-pi/pi-utils";
import type { ServiceStopResult, SessionServicesSummary } from "@omp-bot/protocol";

const SERVICE_KIND = "proc";
const TERMINAL_STATES: Partial<Record<UnitSnapshot["state"], true>> = { exited: true, failed: true };

/** SDK launch/services.ts 暴露的极薄租约钩子接口。 */
export interface ServiceLeaseHook {
  /** 守护进程重连后刷新本会话租约。 */
  onReconnect(): void;
  /** 启动前登记在途计数，退出作用域时自动释放。 */
  start(): Disposable;
  /** 接管 open 请求并记录本会话持有的 leaseId。 */
  open(
    session: ToolSession,
    op: OpenRequest,
    signal: AbortSignal | undefined,
    subscribe: (client: DaemonClient) => void,
  ): Promise<OpenResult>;
}

// 上游发布包 dist/types 未声明本仓极薄钩子导出；仅在此单一适配模块内补充类型。
declare module "@oh-my-pi/pi-coding-agent/launch/services" {
  /** 按真实 AgentSession 或 ToolSession 对象挂载的租约钩子表。 */
  const serviceLeaseHooks: WeakMap<object, ServiceLeaseHook>;
}

/** 含本仓原子停止扩展字段的守护进程客户端视图。 */
interface LeasedDaemonClient extends DaemonClient {
  /** 底层连接当前仍在线（只读，不触发重连）。 */
  readonly connected?: boolean;
  /** 扩展握手欢迎负载。 */
  readonly welcome: DaemonClient["welcome"] & {
    /** 守护进程支持按连接租约、代次与共享租约数原子停止。 */
    stopLeasedProc?: true;
  };
}

/** 单条已跟踪或待核对的命名服务租约记录。 */
interface TrackedLease {
  /** 用于描述和重连续租的服务引用。 */
  ref: OpenRequest;
  /** 已确认的守护进程单元 ID。 */
  id?: string;
  /** 当前连接持有的租约令牌。 */
  lease?: string;
  /** 超时或断连后尚未重新核对完成。 */
  unknown?: boolean;
}

const monitors = new WeakMap<object, SessionServiceLeases>();
const slot = (u: Pick<OpenRequest, "scope" | "key">) => `${scopeKey(u.scope)}:${u.key}`;
const held = (u: UnitSnapshot) => u.policy.hold === "leases" && (!TERMINAL_STATES[u.state] || u.exitReason === "restarting");

/** 宿主按会话显式订阅：只保存本连接取得的租约，不从项目服务总数猜测归属。 */
export class SessionServiceLeases implements ServiceLeaseHook {
  readonly #leases = new Map<string, TrackedLease>();
  readonly #pending = new Map<string, Set<string>>();
  #starting = 0;
  /** 冻结后续新启动（进入条件休眠或退出前设为 true）。 */
  public frozen = false;
  #off?: () => void;
  #drained?: { /** 排空通知期约。 */ promise: Promise<void>; /** 解除等待回调。 */ resolve: () => void };
  #client?: LeasedDaemonClient;

  constructor(
    session: object,
    private readonly changed: () => void,
  ) {
    monitors.set(session, this);
    serviceLeaseHooks.set(session, this);
  }

  /** 仅按同一真实会话对象读取租约观测器，不创建连接或按项目推断归属。 */
  public static forSession(session: object): SessionServiceLeases | undefined {
    return monitors.get(session);
  }

  /** 不连接守护进程的只读租约摘要。 */
  public snapshot(): SessionServicesSummary {
    return {
      known: !Array.from(this.#leases.values()).some((v) => v.unknown),
      starting: this.#starting,
      heldLeases: this.#leases.size,
    };
  }

  /** 判断守护进程单元是否属于当前会话正在启动或仍持有有效租约的服务。 */
  public tracksUnit(unit: UnitSnapshot): boolean {
    if (unit.kind !== SERVICE_KIND || !held(unit)) return false;
    const key = slot(unit);
    const row = this.#leases.get(key);
    if (row && row.ref.label === unit.label && (!row.id || row.id === unit.id)) return true;
    return typeof unit.label === "string" && this.#pending.get(key)?.has(unit.label) === true;
  }

  /** 绑定展示时的真实租约，续租、冻结或替换后旧确认自动失效。 */
  public stopCapability(
    unit: UnitSnapshot,
    daemon: DaemonClient["welcome"]["daemon"],
  ): ((signal: AbortSignal) => Promise<ServiceStopResult>) | undefined {
    const client = this.#client;
    const key = slot(unit);
    const row = this.#leases.get(key);
    const lease = row?.lease;
    if (
      !client?.connected ||
      !client.welcome.stopLeasedProc ||
      client.welcome.daemon.pid !== daemon.pid ||
      client.welcome.daemon.startedAt !== daemon.startedAt ||
      this.frozen ||
      !lease ||
      row?.unknown ||
      row?.id !== unit.id ||
      row.ref.label !== unit.label ||
      !held(unit) ||
      unit.leases < 1 ||
      unit.state === "stopping"
    ) {
      return;
    }
    const { id, generation, leases } = unit;
    return async (signal) => {
      const current = this.#leases.get(key);
      if (this.frozen || !client.connected || current?.lease !== lease || current.unknown) {
        return { outcome: "changed" };
      }
      const op = { op: "stop-leased-proc", unit: id, generation, leases, lease, timeoutMs: 5_000 } as unknown as DaemonOp;
      return (await client.request(op, signal)) as unknown as ServiceStopResult;
    };
  }

  /** 供 SDK onReconnect 调用：标记旧租约待核对并异步重新取租。 */
  public onReconnect(): void {
    void this.refresh(true);
  }

  /** 供 SDK startService 调用：保护在途启动不被休眠误回收。 */
  public start(): Disposable {
    if (this.frozen) throw new ToolError("Service starts are frozen");
    this.#starting++;
    this.changed();
    return {
      [Symbol.dispose]: () => {
        if (!--this.#starting) this.#drained?.resolve();
        this.changed();
      },
    };
  }

  /** 供 SDK request(op="open") 调用：附带本会话唯一标签并记录真实租约。 */
  public async open(
    _session: ToolSession,
    op: OpenRequest,
    signal: AbortSignal | undefined,
    subscribe: (client: DaemonClient) => void,
  ): Promise<OpenResult> {
    const client = (this.#client = (await untilAborted(signal, daemonClient)) as LeasedDaemonClient);
    subscribe(client);
    this.#off ??= client.onUnit(({ unit, removed }) => {
      if (unit.kind !== SERVICE_KIND || this.#leases.get(slot(unit))?.id !== unit.id) return;
      if (removed) {
        this.#leases.delete(slot(unit));
        this.changed();
      } else if (!held(unit)) {
        void this.refresh();
      }
    });
    if (op.lease === false) return client.open(op, signal);
    const { kind, scope, key, owner } = op;
    const label = `${key} · ${crypto.randomUUID()}`;
    const ref: OpenRequest = { kind, scope, key, owner, label, awaitReady: false };
    const slotId = slot(op);
    let pending = this.#pending.get(slotId);
    if (!pending) this.#pending.set(slotId, (pending = new Set()));
    pending.add(label);
    try {
      const result = await client.open({ ...op, label }, signal);
      if (result.lease && held(result.unit)) {
        this.#leases.set(slotId, { ref, id: result.unit.id, lease: result.lease });
      } else if (result.lease) {
        await client.release(result.lease);
      }
      return result;
    } catch (error) {
      if (error instanceof DaemonTimeoutError || (error instanceof Error && error.message === "Daemon connection closed")) {
        this.#leases.set(slotId, { ref, unknown: true });
      }
      throw error;
    } finally {
      pending.delete(label);
      if (pending.size === 0) this.#pending.delete(slotId);
      await this.refresh();
    }
  }

  /** 核对本会话全部租约条目；无法确认时保持 unknown=true 阻止休眠。 */
  public async refresh(reconnect = false): Promise<void> {
    await Promise.all(
      Array.from(this.#leases, async ([key, row]) => {
        if (reconnect) {
          row.lease = undefined;
          row.unknown = true;
          this.changed();
        }
        try {
          const client = await daemonClient();
          const { unit } = await client.request({ op: "describe", unit: row.ref }).catch(async (error) => {
            if (row.id) throw error;
            const listed = (await client.request({ op: "list", kind: SERVICE_KIND, scope: row.ref.scope })) as DaemonResult<"list">;
            return { unit: listed.units.find((u) => u.key === row.ref.key) };
          });
          if (this.#leases.get(key) !== row) return;
          if (!unit || !held(unit) || unit.label !== row.ref.label || (row.id && row.id !== unit.id)) {
            if (row.lease) await client.release(row.lease);
            if (this.#leases.get(key) === row) this.#leases.delete(key);
          } else if (!row.lease) {
            row.id = unit.id;
            const next = await client.open(row.ref);
            if (!row.lease && next.unit.id === row.id && this.#leases.get(key) === row && held(next.unit)) {
              row.lease = next.lease;
            } else if (next.lease) {
              await client.release(next.lease);
            }
          }
          row.unknown = !row.lease;
        } catch {
          row.unknown = true;
        }
        this.changed();
      }),
    );
  }

  /** 等待在途启动结束并只归还本会话取得的租约，不误伤其他客户端。 */
  public async releaseSessionServiceLeases(): Promise<void> {
    this.frozen = true;
    if (this.#starting) {
      if (!this.#drained) {
        let resolve!: () => void;
        const promise = new Promise<void>((done) => {
          resolve = done;
        });
        this.#drained = { promise, resolve };
      }
      await this.#drained.promise;
    }
    this.#off?.();
    const rows = [...this.#leases.values()];
    this.#leases.clear();
    this.changed();
    await Promise.all(
      rows.map(async (row) => {
        if (row.lease) await (await daemonClient()).release(row.lease);
      }),
    );
  }
}
